import { db } from '../db/pool.js';
import { now } from '../lib/clock.js';
import { iso, isCalendarDate, kstMidnight } from '../lib/time.js';
import { parsePage } from '../lib/validate.js';

/** Append-only audit record (REQ-ADMIN-15). `tx` may be a transaction or the pool. */
export async function audit(tx, { actorId, action, targetType, targetId, reason = null, metadata = null }) {
  await tx.q(
    `INSERT INTO audit_records (actor_id, action, target_type, target_id, reason, metadata, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [actorId ?? null, action, targetType, targetId ?? null, reason, metadata ? JSON.stringify(metadata) : null, now()],
  );
}

/** Read-only audit search by actor, action, target and KST date range (REQ-ADMIN-16). */
export async function searchAudit(query) {
  const where = [];
  const params = [];
  if (query.actor) {
    where.push('(a.actor_id = ? OR u.email = ?)');
    params.push(String(query.actor), String(query.actor).toLowerCase());
  }
  if (query.action) { where.push('a.action = ?'); params.push(String(query.action)); }
  if (query.target) { where.push('a.target_id = ?'); params.push(String(query.target)); }
  if (query.targetType) { where.push('a.target_type = ?'); params.push(String(query.targetType)); }
  if (query.from && isCalendarDate(query.from)) { where.push('a.created_at >= ?'); params.push(kstMidnight(query.from)); }
  if (query.to && isCalendarDate(query.to)) {
    where.push('a.created_at < ?');
    params.push(new Date(kstMidnight(query.to).getTime() + 86_400_000));
  }
  const page = parsePage(query.page);
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = (await db.one(
    `SELECT COUNT(*) AS n FROM audit_records a LEFT JOIN users u ON u.id = a.actor_id ${clause}`, params,
  )).n;
  const rows = await db.q(
    `SELECT a.*, u.email AS actor_email, u.name AS actor_name
       FROM audit_records a LEFT JOIN users u ON u.id = a.actor_id
       ${clause} ORDER BY a.created_at DESC, a.id DESC LIMIT 50 OFFSET ?`,
    [...params, (page - 1) * 50],
  );
  return {
    items: rows.map((r) => ({
      id: Number(r.id),
      actor: r.actor_id ? { id: r.actor_id, email: r.actor_email, name: r.actor_name } : null,
      action: r.action,
      targetType: r.target_type,
      targetId: r.target_id,
      reason: r.reason,
      metadata: typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata,
      createdAt: iso(r.created_at),
    })),
    page,
    pageSize: 50,
    total: Number(total),
    totalPages: Math.ceil(Number(total) / 50),
  };
}
