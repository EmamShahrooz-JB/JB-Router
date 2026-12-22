/**
 * Append-only audit trail for updates and rollbacks.
 *
 * There is deliberately no API to edit or delete entries. Old rows are trimmed
 * only by count, so the trail cannot be emptied through the dashboard.
 */
import { getAdapter } from "@/lib/db/driver.js";

const KEEP = 2000;
const SECRET_HINT = /(token|secret|password|authorization|cookie|api[-_]?key)/i;

/** Drops anything that looks like a credential before it is stored. */
export function scrub(value, depth = 0) {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return value.length > 600 ? `${value.slice(0, 600)}…` : value;
  if (typeof value !== "object") return value;
  if (depth > 4) return "[…]";
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => scrub(v, depth + 1));
  const out = {};
  for (const [key, v] of Object.entries(value)) {
    out[key] = SECRET_HINT.test(key) ? "[redacted]" : scrub(v, depth + 1);
  }
  return out;
}

/** Who is acting, taken from headers the edge Worker stamps (clients cannot set them). */
export function actorFromRequest(request) {
  if (!request) return { actor: "system", ip: null, userAgent: null };
  return {
    actor: "owner",
    ip: request.headers.get("x-jb-client-ip") || null,
    userAgent: (request.headers.get("user-agent") || "").slice(0, 200) || null,
  };
}

/**
 * @param {{ actor?: string, ip?: string|null, action: string, target?: string|null, outcome: "ok"|"denied"|"failed"|"info", data?: object }} entry
 */
export async function audit(entry) {
  try {
    const db = await getAdapter();
    db.run(`INSERT INTO auditLog(at, actor, action, target, outcome, ip, data) VALUES(?, ?, ?, ?, ?, ?, ?)`, [
      new Date().toISOString(),
      entry.actor || "system",
      String(entry.action).slice(0, 80),
      entry.target ? String(entry.target).slice(0, 200) : null,
      entry.outcome || "info",
      entry.ip || null,
      entry.data ? JSON.stringify(scrub(entry.data)) : null,
    ]);
    db.run(`DELETE FROM auditLog WHERE id <= (SELECT MAX(id) FROM auditLog) - ?`, [KEEP]);
    console.log(`[audit] ${entry.action} ${entry.outcome || "info"}${entry.target ? ` ${entry.target}` : ""} by ${entry.actor || "system"}`);
  } catch (error) {
    // The audit trail must never break the operation it describes, but a lost entry must be visible.
    console.error("[audit] could not record entry:", entry?.action, error?.message || "unknown error");
  }
}

export async function listAudit({ limit = 100, before = null } = {}) {
  const db = await getAdapter();
  const size = Math.min(Math.max(1, limit | 0), 500);
  const rows = before
    ? db.all(`SELECT * FROM auditLog WHERE id < ? ORDER BY id DESC LIMIT ?`, [Number(before), size])
    : db.all(`SELECT * FROM auditLog ORDER BY id DESC LIMIT ?`, [size]);
  return rows.map((row) => {
    let data = null;
    try {
      data = row.data ? JSON.parse(row.data) : null;
    } catch {}
    return { id: row.id, at: row.at, actor: row.actor, action: row.action, target: row.target, outcome: row.outcome, ip: row.ip, data };
  });
}
