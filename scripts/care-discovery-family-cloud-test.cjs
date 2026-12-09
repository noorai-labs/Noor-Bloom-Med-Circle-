const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");

module.exports = async ({ db, request }) => {
  const futureDate = new Date(Date.now() + 365 * 86400000)
    .toISOString()
    .slice(0, 10);
  const pdf = "%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF";

  const reviewer = "cd_reviewer_" + randomUUID().slice(0, 8);
  const caregiverUser = "cd_caregiver_" + randomUUID().slice(0, 8);
  const mumbaiDoctor = "cd_doc_mumbai_" + randomUUID().slice(0, 8);
  const searcher = "cd_patient_" + randomUUID().slice(0, 8);

  await db
    .prepare(
      "INSERT OR REPLACE INTO verification_reviewers(user_id, active) VALUES (?, 1)",
    )
    .bind(reviewer)
    .run();

  // 1. Caregiver verification submission + discovery role filter
  const cgDoc = (
    await request(
      caregiverUser,
      "/v1/verification/documents?consent=1&name=cg-cert.pdf",
      "POST",
      pdf,
      "application/pdf",
    )
  ).data.id;

  const cgSubmit = await request(
    caregiverUser,
    "/v1/verification/submit",
    "POST",
    {
      kind: "Caregiver",
      revision: 0,
      details: {
        fullName: "Meera Nair",
        country: "India",
        authority: "",
        registrationNumber: "",
        qualification: "Certified Elder Caregiver",
        consent: true,
        specialty: "Elder & Mobility Care",
        languages: ["English", "Kannada"],
        modes: ["in-person"],
        city: "Bengaluru",
        latitude: 12.9716,
        longitude: 77.5946,
      },
      documents: [cgDoc],
    },
  );
  assert.equal(cgSubmit.status, 200, JSON.stringify(cgSubmit.data));

  // Unapproved caregiver must not appear in discovery
  const beforeApproveCg = await request(
    searcher,
    "/v1/providers?kind=Caregiver",
  );
  assert.equal(beforeApproveCg.status, 200);
  assert.ok(
    !beforeApproveCg.data.providers.some((p) => p.id === caregiverUser),
    "Unapproved caregiver must not appear in discovery",
  );

  const cgApprove = await request(
    reviewer,
    "/v1/verification/review",
    "POST",
    {
      id: cgSubmit.data.id,
      revision: 1,
      status: "Approved",
      reason: "Identity and caregiver training certificate verified",
      identityReference: "AADHAAR-CG-101",
      registrationReference: "",
      validUntil: futureDate,
    },
  );
  assert.equal(cgApprove.status, 200, JSON.stringify(cgApprove.data));

  const cgOnly = await request(searcher, "/v1/providers?kind=Caregiver");
  assert.equal(cgOnly.status, 200);
  const foundCg = cgOnly.data.providers.find((p) => p.id === caregiverUser);
  assert.ok(foundCg, "Approved caregiver must appear under kind=Caregiver");
  assert.equal(foundCg.kind, "Caregiver");
  assert.equal(foundCg.city, "Bengaluru");

  const docOnly = await request(searcher, "/v1/providers?kind=Doctor");
  assert.ok(!docOnly.data.providers.some((p) => p.id === caregiverUser));

  // 2. Proximity filtering, nearby & recommended results
  const docFile = (
    await request(
      mumbaiDoctor,
      "/v1/verification/documents?consent=1&name=doc-cert.pdf",
      "POST",
      pdf,
      "application/pdf",
    )
  ).data.id;
  const docSubmit = await request(
    mumbaiDoctor,
    "/v1/verification/submit",
    "POST",
    {
      kind: "Doctor",
      revision: 0,
      details: {
        fullName: "Dr. Rohan Kulkarni",
        country: "India",
        authority: "Maharashtra Medical Council",
        registrationNumber: "MMC-7721",
        qualification: "MBBS, MD",
        consent: true,
        specialty: "Cardiology",
        languages: ["English", "Marathi"],
        modes: ["video", "in-person"],
        city: "Mumbai",
        latitude: 19.076,
        longitude: 72.8777,
      },
      documents: [docFile],
    },
  );
  assert.equal(docSubmit.status, 200);
  await request(reviewer, "/v1/verification/review", "POST", {
    id: docSubmit.data.id,
    revision: 1,
    status: "Approved",
    reason: "MMC registration verified",
    identityReference: "AADHAAR-DOC-202",
    registrationReference: "MMC-7721-OK",
    validUntil: futureDate,
  });

  // Nearby Bengaluru query within 25km includes Bengaluru caregiver, excludes Mumbai doctor
  const nearbyBlr = await request(
    searcher,
    "/v1/providers?lat=12.9716&lng=77.5946&radiusKm=25&sort=nearby",
  );
  assert.equal(nearbyBlr.status, 200);
  assert.ok(nearbyBlr.data.providers.some((p) => p.id === caregiverUser));
  assert.ok(!nearbyBlr.data.providers.some((p) => p.id === mumbaiDoctor));
  assert.equal(
    nearbyBlr.data.providers.find((p) => p.id === caregiverUser).distanceKm,
    0,
  );
  assert.ok(nearbyBlr.data.nearby.some((p) => p.id === caregiverUser));

  // City filter
  const cityMumbai = await request(searcher, "/v1/providers?city=mumbai");
  assert.equal(cityMumbai.status, 200);
  assert.ok(cityMumbai.data.providers.some((p) => p.id === mumbaiDoctor));
  assert.ok(!cityMumbai.data.providers.some((p) => p.id === caregiverUser));

  // Recommended sort & array
  const recRes = await request(searcher, "/v1/providers?sort=recommended");
  assert.equal(recRes.status, 200);
  assert.ok(Array.isArray(recRes.data.recommended));
  assert.ok(recRes.data.recommended.length > 0);

  // Proximity/sort negative validation
  assert.equal(
    (await request(searcher, "/v1/providers?lat=12.97")).status,
    400,
  );
  assert.equal(
    (await request(searcher, "/v1/providers?lat=95&lng=77.5")).status,
    400,
  );
  assert.equal(
    (await request(searcher, "/v1/providers?radiusKm=0")).status,
    400,
  );
  assert.equal(
    (await request(searcher, "/v1/providers?sort=random")).status,
    400,
  );

  // 3. Cloud family invite, acceptance, consent gate & revocation
  const patientUser = "fam_patient_" + randomUUID().slice(0, 8);
  const familyUser = "fam_member_" + randomUUID().slice(0, 8);
  const outsiderUser = "fam_outsider_" + randomUUID().slice(0, 8);

  const patInit = (await request(patientUser, "/v1/state")).data;
  const patSpace = patInit.spaceId;

  // Patient creates invite
  const inviteRes = await request(patientUser, "/v1/family/invites", "POST", {
    familyEmail: "relative@example.com",
  });
  assert.equal(inviteRes.status, 200, JSON.stringify(inviteRes.data));
  const { id: inviteId, inviteCode } = inviteRes.data.invite;
  assert.match(inviteCode, /^MB-[A-Z0-9]{3}-[A-Z0-9]{3}$/);

  const listedInvites = await request(patientUser, "/v1/family/invites");
  assert.equal(listedInvites.status, 200);
  assert.ok(listedInvites.data.invites.some((i) => i.id === inviteId));

  // Patient cannot accept own invite
  assert.equal(
    (
      await request(patientUser, "/v1/family/invites/accept", "POST", {
        inviteCode,
      })
    ).status,
    400,
  );

  for (const recipient of [outsiderUser, "fam_unverified_" + randomUUID()]) {
    assert.equal(
      (await request(recipient, "/v1/family/invites/accept", "POST", { inviteCode })).status,
      403,
      "Only the intended verified email can redeem a targeted invite",
    );
  }

  // Family user accepts invite -> creates Family membership with recordsAccess=false
  const acceptRes = await request(
    familyUser,
    "/v1/family/invites/accept",
    "POST",
    { inviteCode },
  );
  assert.equal(acceptRes.status, 200);
  assert.equal(acceptRes.data.invite.status, "Accepted");
  assert.equal(acceptRes.data.invite.recordsAccess, false);

  // Re-accepting already accepted invite fails (409)
  assert.equal(
    (
      await request(outsiderUser, "/v1/family/invites/accept", "POST", {
        inviteCode,
      })
    ).status,
    409,
  );

  // BEFORE patient consent: family user gets 403 on care space state
  assert.equal(
    (await request(familyUser, "/v1/state?space=" + patSpace)).status,
    403,
    "Accepting invite must not grant access before patient consent",
  );

  // Patient enables family consent (profile.consent = true) AND adds a record; records_access is STILL 0
  const afterConsent = await request(
    patientUser,
    "/v1/actions?space=" + patSpace,
    "POST",
    {
      revision: patInit.revision,
      operationId: randomUUID(),
      action: {
        type: "profile",
        profile: {
          ...patInit.state.profile,
          name: "Patient With Family",
          age: "45",
          address: "Bengaluru",
          consent: true,
        },
      },
    },
  );
  assert.equal(afterConsent.status, 200);

  // Family user can now view basic space state, but recordsAccess is false and records are stripped
  const famStateBeforeGrant = await request(
    familyUser,
    "/v1/state?space=" + patSpace,
  );
  assert.equal(famStateBeforeGrant.status, 200);
  assert.equal(famStateBeforeGrant.data.recordsAccess, false);
  assert.equal(famStateBeforeGrant.data.state.records.length, 0);

  // Patient revokes family invite -> membership removed, all further access blocked (403)
  assert.equal(
    (
      await request(
        outsiderUser,
        `/v1/family/invites/${inviteId}/revoke`,
        "POST",
        {},
      )
    ).status,
    403,
  );
  const revokeRes = await request(
    patientUser,
    `/v1/family/invites/${inviteId}/revoke`,
    "POST",
    {},
  );
  assert.equal(revokeRes.status, 200);
  assert.equal(revokeRes.data.status, "Revoked");

  assert.equal(
    (await request(familyUser, "/v1/state?space=" + patSpace)).status,
    403,
    "Revoking family invite must block all further access",
  );

  await db.prepare(
    "INSERT INTO memberships(user_id, space_id, role, provider_id, records_access) VALUES (?, ?, 'Family', '', 1)",
  ).bind(familyUser, patSpace).run();
  const existingInvite = await request(patientUser, "/v1/family/invites", "POST", {});
  assert.equal(existingInvite.status, 200);
  const existing = existingInvite.data.invite;
  assert.equal((await request(familyUser, "/v1/family/invites/accept", "POST", {
    inviteCode: existing.inviteCode,
  })).status, 200);
  assert.equal((await request(patientUser, `/v1/family/invites/${existing.id}/revoke`, "POST")).status, 200);
  const preserved = await db.prepare(
    "SELECT role, records_access FROM memberships WHERE user_id=? AND space_id=?",
  ).bind(familyUser, patSpace).first();
  assert.deepEqual(preserved, { role: "Family", records_access: 1 });

  console.log(
    "Passed: caregiver discovery, proximity/nearby/recommended filtering, and cloud family invite, consent gate & revocation.",
  );
};
