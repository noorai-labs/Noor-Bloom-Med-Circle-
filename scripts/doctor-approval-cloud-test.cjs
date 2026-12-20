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

  const staleReview = await request(reviewerUser, root + "/review", "POST", {
    id: appId,
    revision: 99,
    status: "Needs information",
    reason: "Stale revision check",
  });
  assert.equal(staleReview.status, 409);

  const needsInfoRes = await request(reviewerUser, root + "/review", "POST", {
    id: appId,
    revision: 1,
    status: "Needs information",
    reason: "Upload clearer registration certificate",
  });
  assert.equal(needsInfoRes.status, 200);

  const preApprovalSpaces = await request(doctorUser, "/v1/spaces");
  assert.equal(preApprovalSpaces.status, 200);
  assert.ok(
    !preApprovalSpaces.data.some((s) => s.role === "Doctor"),
    "Doctor Dashboard must not be provisioned before approval",
  );

  const docUpload2 = await request(
    doctorUser,
    root + "/documents?consent=1&name=clear-cert.pdf",
    "POST",
    pdf,
    "application/pdf",
  );
  assert.equal(docUpload2.status, 200);
  const docId2 = docUpload2.data.id;

  const badOrgResubmit = await request(doctorUser, root + "/submit", "POST", {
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
      organizationName: "Wrong Hospital Name",
    },
    documents: [docId2],
  });
  assert.equal(badOrgResubmit.status, 400);
  assert.equal(
    badOrgResubmit.data.error,
    "Selected organization details do not match the directory.",
  );
  const unchangedAfterBadOrg = (await request(doctorUser, root)).data
    .applications[0];
  assert.equal(unchangedAfterBadOrg.status, "Needs information");
  assert.equal(unchangedAfterBadOrg.revision, 2);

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
      organizationId: "  org_bloom  ",
      organizationName: "  medbloom health network  ",
      specialty: "Internal Medicine",
      yearsExperience: "12",
      patientsSeen: "2400",
      reportedRating: "4.9",
      languages: ["English", "Hindi"],
      modes: ["video", "in-person"],
    },
    documents: [docId2],
  });
  assert.equal(resubmit.status, 200);
  assert.equal(resubmit.data.revision, 3);
  const normalizedApp = (await request(doctorUser, root)).data.applications[0];
  assert.equal(normalizedApp.details.organizationId, "org_bloom");
  assert.equal(
    normalizedApp.details.organizationName,
    "MedBloom Health Network",
  );

  const profilePath = "/v1/providers/" + doctorUser;
  assert.equal((await request(outsiderUser, profilePath)).status, 404);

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
  const profile = await request(outsiderUser, profilePath);
  assert.equal(profile.status, 200);
  assert.equal(profile.data.provider.experienceYears, 12);
  assert.equal(profile.data.provider.patientsSeen, 2400);
  assert.equal(profile.data.provider.reportedRating, 4.9);
  console.log("Doctor profile statistics published after approval");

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

  const freshDoc = "doc_fresh_approved_" + randomUUID().slice(0, 8);
  const orgAdminUser = "ws_org_admin_" + randomUUID().slice(0, 8);
  const patientOwner = "pat_record_owner_" + randomUUID().slice(0, 8);

  await db
    .prepare(
      "INSERT OR REPLACE INTO organization_admins(user_id, organization_id, active) VALUES (?, 'org_bloom', 1)",
    )
    .bind(orgAdminUser)
    .run();

  const patSnapshot = (await request(patientOwner, "/v1/state")).data;
  const patSpace = patSnapshot.spaceId;
  const orgWsSpace = "ws_org_independent_" + randomUUID().slice(0, 8);
  await db.batch([
    db
      .prepare("INSERT INTO care_spaces(id, state) VALUES (?, ?)")
      .bind(
        orgWsSpace,
        JSON.stringify({
          ...patSnapshot.state,
          records: [
            {
              id: "rec_private_1",
              name: "Private Lab Report",
              category: "Lab",
              date: "2026-12-01",
              detail: "CONFIDENTIAL_RECORD",
            },
          ],
        }),
      ),
    db
      .prepare(
        "INSERT INTO workspace_organizations(space_id, organization_id, name) VALUES (?, 'org_bloom', 'Independent Review Clinic')",
      )
      .bind(orgWsSpace),
  ]);

  const freshDocFile = (
    await request(
      freshDoc,
      root + "/documents?consent=1&name=fresh-doc.pdf",
      "POST",
      pdf,
      "application/pdf",
    )
  ).data.id;
  const freshSubmit = await request(freshDoc, root + "/submit", "POST", {
    kind: "Doctor",
    revision: 0,
    details: {
      fullName: "Dr. Freshly Approved",
      country: "India",
      authority: "State Medical Council",
      registrationNumber: "SMC-D3-101",
      qualification: "MBBS",
      consent: true,
      organizationId: "org_bloom",
    },
    documents: [freshDocFile],
  });
  assert.equal(freshSubmit.status, 200);

  assert.equal(
    (await request(orgAdminUser, root + "/review")).status,
    403,
    "Organization admin must not access credential verification queue",
  );
  assert.equal(
    (
      await request(orgAdminUser, root + "/review", "POST", {
        id: freshSubmit.data.id,
        revision: 1,
        status: "Approved",
        reason: "Org admin attempting credential approval",
        identityReference: "ID-1",
        registrationReference: "REG-1",
        validUntil: futureDate,
      })
    ).status,
    403,
    "Organization admin must not approve doctor credentials",
  );

  const freshApprove = await request(reviewerUser, root + "/review", "POST", {
    id: freshSubmit.data.id,
    revision: 1,
    status: "Approved",
    reason: "Credentials verified by board",
    identityReference: "AADHAAR-D3",
    registrationReference: "SMC-D3-101",
    validUntil: futureDate,
  });
  assert.equal(freshApprove.status, 200);

  const freshSpaces = await request(freshDoc, "/v1/spaces");
  assert.equal(freshSpaces.status, 200);
  assert.ok(
    !freshSpaces.data.some((s) => s.id === patSpace || s.id === orgWsSpace),
    "Credential approval alone must not grant membership in patient or org workspaces",
  );
  assert.equal(
    (await request(freshDoc, "/v1/state?space=" + patSpace)).status,
    403,
    "Credential approval alone must not grant patient care space access",
  );
  assert.equal(
    (
      await request(
        freshDoc,
        "/v1/records/rec_private_1/history?space=" + orgWsSpace,
      )
    ).status,
    403,
    "Credential approval alone must not grant patient-record history access",
  );

  const joinReq = await request(freshDoc, "/v1/workspaces/join", "POST", {
    spaceId: orgWsSpace,
  });
  assert.equal(joinReq.status, 200);

  assert.equal(
    (await request(reviewerUser, "/v1/workspaces/admin/requests")).status,
    403,
    "Verification reviewer must not access organization workspace review queue",
  );
  assert.equal(
    (
      await request(reviewerUser, "/v1/workspaces/admin/review", "POST", {
        requestId: joinReq.data.request.id,
        decision: "Approved",
        attempt: 1,
      })
    ).status,
    403,
    "Verification reviewer must not approve workspace membership requests",
  );

  const adminQueue = await request(
    orgAdminUser,
    "/v1/workspaces/admin/requests?status=Pending",
  );
  assert.equal(adminQueue.status, 200);
  const pendingItem = adminQueue.data.requests.find(
    (r) => r.id === joinReq.data.request.id,
  );
  assert.ok(pendingItem);

  const orgApprove = await request(
    orgAdminUser,
    "/v1/workspaces/admin/review",
    "POST",
    {
      requestId: pendingItem.id,
      decision: "Approved",
      attempt: pendingItem.attempt,
    },
  );
  assert.equal(orgApprove.status, 200);

  assert.equal(
    (
      await request(
        freshDoc,
        "/v1/records/rec_private_1/history?space=" + orgWsSpace,
      )
    ).status,
    403,
    "Workspace approval must keep records_access off until explicit patient grant",
  );

  console.log(
    "Passed: doctor approval authorization, queue/document isolation, self-approval denial, stale revisions, audited decisions, needs-info resubmission, and expiry/suspension dashboard gates.",
  );
};
