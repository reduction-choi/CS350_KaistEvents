import { db, transaction } from '../db/pool.js';
import { now } from '../lib/clock.js';
import { log } from '../lib/log.js';
import { completedSnapshot } from './eventCommon.js';
import { suppressReminders } from './emailService.js';

/**
 * Scheduled lifecycle transitions (REQ-EVENT-11/12, REQ-PERF-05). Request handlers also apply
 * the same time guards via effectiveState(), so correctness does not depend on this timer.
 */
export async function runLifecycle() {
  const at = now();
  const closed = await db.q(
    `UPDATE events SET state = 'REGISTRATION_CLOSED', updated_at = ?
      WHERE state = 'PUBLISHED' AND registration_deadline <= ? AND end_at > ?`,
    [at, at, at],
  );
  const due = await db.q(
    `SELECT e.id FROM events e WHERE e.state IN ('PUBLISHED','REGISTRATION_CLOSED') AND e.end_at <= ?`,
    [at],
  );
  for (const { id } of due) {
    await transaction(async (tx) => {
      const event = await tx.one(
        `SELECT e.*, o.name AS organization_name FROM events e JOIN organizations o ON o.id = e.organization_id
          WHERE e.id = ? FOR UPDATE OF e`,
        [id],
      );
      if (!event || !['PUBLISHED', 'REGISTRATION_CLOSED'].includes(event.state)) return;
      // completion keeps unpromoted waitlist entries as history (REQ-REG-23)
      await tx.q(
        `UPDATE events SET state = 'COMPLETED', completed_snapshot = COALESCE(completed_snapshot, ?), updated_at = ? WHERE id = ?`,
        [JSON.stringify(completedSnapshot(event)), at, id],
      );
      await suppressReminders(tx, { eventId: id });
    });
  }
  return { closed: closed.affectedRows, completed: due.length };
}

/** Retention clean-up (REQ-DATA-07): code secrets 24h after expiry, dispatch status 30 days. */
export async function runCleanup() {
  const at = now();
  await db.q('DELETE FROM verification_codes WHERE expires_at < ?', [new Date(at.getTime() - 86_400_000)]);
  await db.q(
    `DELETE FROM email_jobs WHERE status IN ('SENT','FAILED','SUPPRESSED','DISCARDED') AND updated_at < ?`,
    [new Date(at.getTime() - 30 * 86_400_000)],
  );
  await db.q('DELETE FROM login_failures WHERE created_at < ?', [new Date(at.getTime() - 86_400_000)]);
  await db.q('DELETE FROM sessions WHERE created_at < ?', [new Date(at.getTime() - 86_400_000)]);
}

/** Starts background timers. Returns a stop() function. */
export function startScheduler({ lifecycleMs, emailMs, processEmails }) {
  let running = { lifecycle: false, email: false };
  const guard = (key, fn) => async () => {
    if (running[key]) return;
    running[key] = true;
    try {
      await fn();
    } catch (error) {
      log('error', `scheduler.${key}.failed`, { error: error.message });
    } finally {
      running[key] = false;
    }
  };
  const lifecycle = guard('lifecycle', async () => {
    await runLifecycle();
    await runCleanup();
  });
  const email = guard('email', processEmails);
  const timers = [setInterval(lifecycle, lifecycleMs), setInterval(email, emailMs)];
  timers.forEach((timer) => timer.unref?.());
  lifecycle();
  email();
  return () => timers.forEach(clearInterval);
}
