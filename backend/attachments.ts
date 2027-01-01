import { verificationDay } from "../src/verification-types";
import { HttpError } from "./http-error";
import { fileKey } from "./storage";
export type AttachmentEnv = {
  DB: D1Database;
  FILES: R2Bucket;
  FILES_PREFIX?: string;
  RECORD_UPLOADS_PER_DAY?: string;
  RECORD_SCANS_PER_DAY?: string;
};
// Counts the attempt in one statement, so parallel requests cannot pass the limit. Days follow Indian time.
export async function useDailyAllowance(
  env: AttachmentEnv,
  user: string,
  kind: "upload" | "scan",
) {
  const limit =
    Number(kind === "upload" ? env.RECORD_UPLOADS_PER_DAY : env.RECORD_SCANS_PER_DAY) || 30;
  const day = Number(verificationDay().replaceAll("-", ""));
  const bucket = "record-" + kind + ":" + user;
  const [, counted] = await env.DB.batch<{ count: number }>([
    env.DB.prepare(
      "DELETE FROM voice_rate_limits WHERE bucket=? AND window<?",
    ).bind(bucket, day),
    env.DB.prepare(
      "INSERT INTO voice_rate_limits(bucket,window,count) VALUES (?,?,1) ON CONFLICT(bucket,window) DO UPDATE SET count=count+1 RETURNING count",
    ).bind(bucket, day),
  ]);
  if (counted.results[0].count > limit)
    throw new HttpError(
      429,
      `You have reached today's limit of ${limit} record ${kind}s. Please try again tomorrow.`,
    );
}
export function reportPrefix(env: AttachmentEnv, space: string, fileId: string) {
  return fileKey(env, "record-reports/" + [space, fileId].map(encodeURIComponent).join("/") + "/");
}
export async function deleteAttachment(env: AttachmentEnv, space: string, fileId: string) {
  await env.FILES.delete(fileKey(env, space + "/" + fileId));
  const prefix = reportPrefix(env, space, fileId);
  let cursor: string | undefined;
  do {
    const page = await env.FILES.list({ prefix, cursor });
    if (page.objects.length) await env.FILES.delete(page.objects.map(({ key }) => key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  await env.DB.prepare("DELETE FROM attachments WHERE id=? AND space_id=?")
    .bind(fileId, space)
    .run();
}
// Any mention of the file, anywhere in its care space or record history, keeps it. So does state that is missing or unreadable.
const orphaned = `created_at<=datetime('now','-1 day')
  AND NOT EXISTS (SELECT 1 FROM record_versions v WHERE v.space_id=attachments.space_id AND instr(v.metadata,attachments.id)>0)
  AND EXISTS (SELECT 1 FROM care_spaces c WHERE c.id=attachments.space_id AND instr(c.state,attachments.id)=0
    AND CASE WHEN json_valid(c.state) THEN json_type(c.state,'$.records')='array' ELSE 0 END)`;
// A marked file belongs to a deleted record or an unfinished cleanup. The record history still names it, so the mark alone decides.
const removable = `(deleting=1 OR (${orphaned}))`;
export async function cleanupAttachments(env: AttachmentEnv) {
  const rows = (
    await env.DB.prepare(
      `SELECT id,space_id FROM attachments WHERE ${removable} ORDER BY created_at LIMIT 50`,
    ).all<{ id: string; space_id: string }>()
  ).results;
  let removed = 0,
    failed = 0;
  for (const row of rows)
    try {
      // Checks again and claims in one statement. Saving a record refuses a claimed file, so neither can slip past the other.
      const claim = await env.DB.prepare(
        `UPDATE attachments SET deleting=1 WHERE id=? AND ${removable}`,
      )
        .bind(row.id)
        .run();
      if (!claim.meta.changes) continue;
      await deleteAttachment(env, row.space_id, row.id);
      removed++;
    } catch {
      failed++;
    }
  if (rows.length)
    console.log(`Attachment cleanup: ${removed} removed, ${failed} will retry`);
}
