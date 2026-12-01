const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");

module.exports = async ({ db, request, raw }) => {
  const root = "/v1/verification";
  const pdf = "%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF";
  const futureDate = new Date(Date.now() + 365 * 86400000)
    .toISOString()
    .slice(0, 10);

  const doctorUser = "doc_approval_" + randomUUID().slice(0, 8);
  const outsiderUser = "doc_outsider_" + randomUUID().slice(0, 8);
  const reviewerUser = "doc_reviewer_" + randomUUID().slice(0, 8);

  await db
    .prepare(
      "INSERT OR REPLACE INTO verification_reviewers(user_id, active) VALUES (?, 1)",
    )
    .bind(reviewerUser)
    .run();

  // 1. Doctor uploads evidence document; non-owner / non-reviewer cannot read it
  const docUpload = await request(
    doctorUser,
    root + "/documents?consent=1&name=council-cert.pdf",
    "POST",
    pdf,
    "application/pdf",
  );
  assert.equal(docUpload.status, 200);
  const docId1 = docUpload.data.id;

  assert.equal(
    (await raw(outsiderUser, root + "/documents/" + docId1)).status,
    403,
    "Non-owner non-reviewer must not access uploaded doctor document",
  );
  assert.equal(
    (await raw(doctorUser, root + "/documents/" + docId1)).status,
    200,
    "Applicant must be able to access own uploaded document",
  );

  // 2. Doctor submits application with valid directory organization
  const submit1 = await request(doctorUser, root + "/submit", "POST", {
    kind: "Doctor",
    revision: 0,
    details: {
      fullName: "Dr. DayTwo Verification",
      country: "India",
      authority: "Karnataka Medical Council",
      registrationNumber: "KMC-D2-9001",
      qualification: "MBBS, MD",
      consent: true,
      organizationId: "org_bloom",
      specialty: "Internal Medicine",
      languages: ["English", "Hindi"],
      modes: ["video", "in-person"],
    },
    documents: [docId1],
  });
  assert.equal(submit1.status, 200);
  const appId = submit1.data.id;

  // 3. Queue and document authorization checks
  assert.equal(
    (await request(doctorUser, root + "/review")).status,
    403,
    "Non-reviewer doctor must not access review queue",
  );
  assert.equal(
    (await request(outsiderUser, root + "/review")).status,
    403,
    "Outsider must not access review queue",
  );
  const queueRes = await request(reviewerUser, root + "/review?status=Submitted");
  assert.equal(queueRes.status, 200);
  assert.ok(queueRes.data.applications.some((a) => a.id === appId));
  assert.equal(
    (await raw(reviewerUser, root + "/documents/" + docId1)).status,
    200,
    "Active reviewer must be able to inspect submitted doctor document",
  );

  // 4. Self-approval denial even if applicant is also marked as a reviewer
  await db
    .prepare(
      "INSERT OR REPLACE INTO verification_reviewers(user_id, active) VALUES (?, 1)",
    )
    .bind(doctorUser)
    .run();
  const selfReview = await request(doctorUser, root + "/review", "POST", {
    id: appId,
    revision: 1,
    status: "Approved",
    reason: "Attempting self approval",
    identityReference: "ID-SELF",
    registrationReference: "REG-SELF",
    validUntil: futureDate,
  });
  assert.equal(
    selfReview.status,
    403,
    "Self-approval of own doctor application must be denied",
  );
  await db
    .prepare("DELETE FROM verification_reviewers WHERE user_id=?")
    .bind(doctorUser)
    .run();

  // 5. Non-reviewer decision denial
  const outsiderDecision = await request(outsiderUser, root + "/review", "POST", {
    id: appId,
    revision: 1,
    status: "Approved",
    reason: "Unauthorized approval attempt",
    identityReference: "ID-OUT",
    registrationReference: "REG-OUT",
    validUntil: futureDate,
  });
  assert.equal(outsiderDecision.status, 403);

  // 6. Stale revision rejection on review decision
  const staleReview = await request(reviewerUser, root + "/review", "POST", {
    id: appId,
    revision: 99,
    status: "Needs information",
    reason: "Stale revision check",
  });
  assert.equal(staleReview.status, 409);

  // 7. Reviewer requests more information (Needs information) -> Doctor resubmits
  const needsInfoRes = await request(reviewerUser, root + "/review", "POST", {
    id: appId,
    revision: 1,
    status: "Needs information",
    reason: "Upload clearer registration certificate",
  });
  assert.equal(needsInfoRes.status, 200);

  // Doctor cannot access Doctor Dashboard while status is Needs information
  const preApprovalSpaces = await request(doctorUser, "/v1/spaces");
  assert.equal(preApprovalSpaces.status, 200);
  assert.ok(
    !preApprovalSpaces.data.some((s) => s.role === "Doctor"),
    "Doctor Dashboard must not be provisioned before approval",
  );

  // Doctor uploads new document and resubmits
  const docUpload2 = await request(
    doctorUser,
    root + "/documents?consent=1&name=clear-cert.pdf",
    "POST",
    pdf,
    "application/pdf",
  );
  assert.equal(docUpload2.status, 200);
  const docId2 = docUpload2.data.id;

  const resubmit = await request(doctorUser, root + "/submit", "POST", {
    kind: "Doctor",
    revision: 2,
    details: {
      fullName: "Dr. DayTwo Verification",
      country: "India",
      authority: "Karnataka Medical Council",
      registrationNumber: "KMC-D2-9001",
      qualification: "MBBS, MD",
      consent: true,
      organizationId: "org_bloom",
      specialty: "Internal Medicine",
      languages: ["English", "Hindi"],
      modes: ["video", "in-person"],
    },
    documents: [docId2],
  });
  assert.equal(resubmit.status, 200);
  assert.equal(resubmit.data.revision, 3);

  // 8. Reviewer approves resubmitted application -> Doctor Dashboard opens
  const approveRes = await request(reviewerUser, root + "/review", "POST", {
    id: appId,
    revision: 3,
    status: "Approved",
    reason: "Verified Karnataka Medical Council registration",
    identityReference: "AADHAAR-D2-OK",
    registrationReference: "KMC-D2-9001-OK",
    validUntil: futureDate,
  });
  assert.equal(approveRes.status, 200);

  // Verify audited decision trail in history endpoint and verification_events
  const historyRes = await request(doctorUser, `${root}/${appId}/history`);
  assert.equal(historyRes.status, 200);
  assert.deepEqual(
    historyRes.data.map((e) => e.action),
    ["Approved", "Submitted", "Needs information", "Submitted"],
  );
  assert.equal(
    (await request(outsiderUser, `${root}/${appId}/history`)).status,
    403,
    "Outsider must not read application audit history",
  );

  // 9. Approved Doctor can open Doctor Dashboard; expiry & suspension revoke dashboard access while preserving personal Patient space
  const spacesAfterApprove = await request(doctorUser, "/v1/spaces");
  assert.equal(spacesAfterApprove.status, 200);
  const dashboardSpace = spacesAfterApprove.data.find(
    (s) => s.id === "doctor_dashboard_" + doctorUser && s.role === "Doctor",
  );
  assert.ok(dashboardSpace, "Approved doctor must have Doctor Dashboard space");
  assert.equal(
    (await request(doctorUser, "/v1/state?space=" + dashboardSpace.id)).status,
    200,
  );

  // Expire approval -> Doctor Dashboard returns 403, personal Patient space stays 200
  await db
    .prepare(
      "UPDATE verification_applications SET valid_until='2000-01-01' WHERE id=?",
    )
    .bind(appId)
    .run();
  const expiredDashboard = await request(
    doctorUser,
    "/v1/state?space=" + dashboardSpace.id,
  );
  assert.equal(expiredDashboard.status, 403);
  assert.match(expiredDashboard.data.error, /pending, suspended or expired/i);
  assert.equal(
    (await request(doctorUser, "/v1/state")).status,
    200,
    "Personal Patient space must remain accessible when Doctor approval expires",
  );

  // Restore valid_until and test Suspension -> Doctor Dashboard returns 403
  await db
    .prepare(
      "UPDATE verification_applications SET valid_until=? WHERE id=?",
    )
    .bind(futureDate, appId)
    .run();
  const suspendRes = await request(reviewerUser, root + "/review", "POST", {
    id: appId,
    revision: 4,
    status: "Suspended",
    reason: "Temporary suspension for credential audit",
  });
  assert.equal(suspendRes.status, 200);
  assert.equal(
    (await request(doctorUser, "/v1/state?space=" + dashboardSpace.id)).status,
    403,
    "Suspended doctor must not access Doctor Dashboard",
  );

  console.log(
    "Passed: doctor approval authorization, queue/document isolation, self-approval denial, stale revisions, audited decisions, needs-info resubmission, and expiry/suspension dashboard gates.",
  );
};
