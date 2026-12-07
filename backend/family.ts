export class FamilyError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

type Env = { DB: D1Database };

const clean = (value: unknown, max = 200) =>
  typeof value === "string" ? value.trim().slice(0, max) : "";

async function json(request: Request) {
  let raw = "";
  const reader = request.body?.getReader();
  if (reader) {
    const decoder = new TextDecoder();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        raw += decoder.decode(value, { stream: true });
        if (raw.length > 20000) {
          void reader.cancel().catch(() => {});
          throw new FamilyError(413, "Request is too large.");
        }
      }
      raw += decoder.decode();
    } finally {
      reader.releaseLock();
    }
  }
  try {
    const value = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new Error("Object required");
    return value as Record<string, unknown>;
  } catch {
    throw new FamilyError(400, "Invalid JSON.");
  }
}

function generateInviteCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let code = "MB-";
  for (let i = 0; i < 6; i++) {
    if (i === 3) code += "-";
    code += chars[bytes[i] % chars.length];
  }
  return code;
}

export async function familyRoute(
  request: Request,
  env: Env,
  user: string,
  personalSpace: string,
): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;

  // 1. Patient creates a family invite for their own personal care space
  if (path === "/v1/family/invites" && request.method === "POST") {
    const member = await env.DB.prepare(
      "SELECT role FROM memberships WHERE user_id=? AND space_id=?",
    )
      .bind(user, personalSpace)
      .first<{ role: string }>();
    if (!member || member.role !== "Patient") {
      throw new FamilyError(
        403,
        "Only the patient can create family invites.",
      );
    }

    const input = await json(request);
    const familyEmail = clean(input.familyEmail, 160).toLowerCase();
    const id = crypto.randomUUID();
    const inviteCode = generateInviteCode();
    const expiresAt = new Date(Date.now() + 7 * 86400000).toISOString();

    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO family_invites(id, patient_user_id, space_id, invite_code, family_email, status, expires_at) VALUES (?, ?, ?, ?, ?, 'Pending', ?)",
      ).bind(id, user, personalSpace, inviteCode, familyEmail, expiresAt),
      env.DB.prepare(
        "INSERT INTO security_audit(actor_id, space_id, action, target_id) VALUES (?, ?, 'family.invite.create', ?)",
      ).bind(user, personalSpace, id),
    ]);

    return Response.json({
      invite: {
        id,
        spaceId: personalSpace,
        inviteCode,
        familyEmail,
        status: "Pending",
        expiresAt,
      },
    });
  }

  // 2. Patient lists their own family invites
  if (path === "/v1/family/invites" && request.method === "GET") {
    const rows = await env.DB.prepare(
      `SELECT
        id,
        space_id AS spaceId,
        invite_code AS inviteCode,
        family_email AS familyEmail,
        family_user_id AS familyUserId,
        status,
        expires_at AS expiresAt,
        created_at AS createdAt,
        updated_at AS updatedAt
      FROM family_invites
      WHERE patient_user_id = ?
      ORDER BY created_at DESC, id ASC`,
    )
      .bind(user)
      .all();

    return Response.json({ invites: rows.results });
  }

  // 3. Family member accepts an invite code -> creates Family membership with records_access=0
  if (path === "/v1/family/invites/accept" && request.method === "POST") {
    const input = await json(request);
    const inviteCode = clean(input.inviteCode, 32).toUpperCase();
    if (!inviteCode) {
      throw new FamilyError(400, "Enter a valid family invite code.");
    }

    const invite = await env.DB.prepare(
      "SELECT id, patient_user_id, space_id, status, expires_at FROM family_invites WHERE invite_code=?",
    )
      .bind(inviteCode)
      .first<{
        id: string;
        patient_user_id: string;
        space_id: string;
        status: string;
        expires_at: string;
      }>();

    if (!invite) {
      throw new FamilyError(404, "Family invite not found.");
    }
    if (invite.patient_user_id === user) {
      throw new FamilyError(400, "You cannot accept your own family invite.");
    }
    if (invite.status !== "Pending") {
      throw new FamilyError(409, "This family invite is no longer active.");
    }
    if (invite.expires_at <= new Date().toISOString()) {
      await env.DB.prepare(
        "UPDATE family_invites SET status='Expired', updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='Pending'",
      )
        .bind(invite.id)
        .run();
      throw new FamilyError(410, "This family invite has expired.");
    }

    const res = await env.DB.batch([
      env.DB.prepare(
        "UPDATE family_invites SET status='Accepted', family_user_id=?, updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='Pending'",
      ).bind(user, invite.id),
      env.DB.prepare(
        "INSERT OR IGNORE INTO memberships(user_id, space_id, role, provider_id, records_access) SELECT ?, ?, 'Family', '', 0 WHERE changes()>0",
      ).bind(user, invite.space_id),
      env.DB.prepare(
        "INSERT INTO security_audit(actor_id, space_id, action, target_id) SELECT ?, ?, 'family.invite.accept', ? WHERE changes()>0",
      ).bind(user, invite.space_id, invite.id),
    ]);

    if (!res[0].meta.changes) {
      throw new FamilyError(409, "This family invite is no longer active.");
    }

    return Response.json({
      ok: true,
      invite: {
        id: invite.id,
        spaceId: invite.space_id,
        status: "Accepted",
        recordsAccess: false,
      },
    });
  }

  // 4. Patient revokes a family invite & removes Family membership
  const revokeMatch = path.match(/^\/v1\/family\/invites\/([^/]+)\/revoke$/);
  if (revokeMatch && request.method === "POST") {
    const inviteId = decodeURIComponent(revokeMatch[1]);
    const invite = await env.DB.prepare(
      "SELECT id, patient_user_id, space_id, family_user_id, status FROM family_invites WHERE id=?",
    )
      .bind(inviteId)
      .first<{
        id: string;
        patient_user_id: string;
        space_id: string;
        family_user_id: string;
        status: string;
      }>();

    if (!invite) {
      throw new FamilyError(404, "Family invite not found.");
    }
    if (invite.patient_user_id !== user) {
      throw new FamilyError(
        403,
        "Only the patient can revoke their family invite.",
      );
    }
    if (!["Pending", "Accepted"].includes(invite.status)) {
      throw new FamilyError(409, "This family invite is already inactive.");
    }

    const statements: D1PreparedStatement[] = [
      env.DB.prepare(
        "UPDATE family_invites SET status='Revoked', updated_at=CURRENT_TIMESTAMP WHERE id=? AND patient_user_id=? AND status IN ('Pending','Accepted')",
      ).bind(invite.id, user),
      env.DB.prepare(
        "INSERT INTO security_audit(actor_id, space_id, action, target_id) SELECT ?, ?, 'family.invite.revoke', ? WHERE changes()>0",
      ).bind(user, invite.space_id, invite.id),
    ];

    if (invite.family_user_id) {
      statements.push(
        env.DB.prepare(
          "DELETE FROM memberships WHERE user_id=? AND space_id=? AND role='Family'",
        ).bind(invite.family_user_id, invite.space_id),
      );
    }

    const res = await env.DB.batch(statements);
    if (!res[0].meta.changes) {
      throw new FamilyError(409, "This family invite is already inactive.");
    }

    return Response.json({ ok: true, id: invite.id, status: "Revoked" });
  }

  throw new FamilyError(404, "Family endpoint not found.");
}
