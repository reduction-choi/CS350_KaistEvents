import { randomUUID } from 'node:crypto';
import { db, transaction, isDuplicate } from '../db/pool.js';
import { now } from '../lib/clock.js';
import { iso } from '../lib/time.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { isId, isString, parsePage } from '../lib/validate.js';
import { enqueueEmail } from './emailService.js';
import { imageUrl, locationText } from './eventCommon.js';
import { APP_BASE_URL } from '../config.js';

const PAGE = 50;
const pair = (a, b) => (a < b ? [a, b] : [b, a]);

/* ------------------------------------------------------------ relationship helpers */

export async function isBlockedEitherWay(tx, a, b) {
  const row = await tx.one(
    `SELECT 1 AS x FROM blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?) LIMIT 1`,
    [a, b, b, a],
  );
  return Boolean(row);
}

export async function areFriends(tx, a, b) {
  const [low, high] = pair(a, b);
  return Boolean(await tx.one('SELECT 1 AS x FROM friendships WHERE user_low = ? AND user_high = ?', [low, high]));
}

/**
 * SQL fragment selecting the ids of `?`'s accepted friends that are active and not blocked
 * in either direction (definition of Friend, Appendix A). Takes the viewer id 5 times.
 */
export const VISIBLE_FRIEND_IDS_SQL = `
  SELECT CASE WHEN f.user_low = ? THEN f.user_high ELSE f.user_low END AS fid
    FROM friendships f
   WHERE (f.user_low = ? OR f.user_high = ?)`;

async function visibleFriendIds(tx, userId) {
  const rows = await tx.q(
    `SELECT u.id FROM users u
      WHERE u.status = 'ACTIVE'
        AND u.id IN (${VISIBLE_FRIEND_IDS_SQL})
        AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = ? AND b.blocked_id = u.id) OR (b.blocker_id = u.id AND b.blocked_id = ?))`,
    [userId, userId, userId, userId, userId],
  );
  return rows.map((r) => r.id);
}

/** The visible profile user, or 404 for suspended, blocked or unknown accounts (REQ-SOC-04/11). */
async function loadVisibleUser(tx, viewerId, targetId) {
  if (!isId(targetId)) throw notFound();
  const user = await tx.one(
    `SELECT u.*, d.name AS department_name FROM users u LEFT JOIN organizations d ON d.id = u.department_id WHERE u.id = ?`,
    [targetId],
  );
  if (!user || user.status !== 'ACTIVE') throw notFound();
  if (viewerId !== targetId && (await isBlockedEitherWay(tx, viewerId, targetId))) throw notFound();
  return user;
}

const userCard = (u) => ({ id: u.id, name: u.name, email: u.email, pictureUrl: imageUrl(u.picture_image_id) });

async function relationship(tx, viewerId, targetId) {
  if (viewerId === targetId) return { relationship: 'SELF', requestId: null };
  if (await areFriends(tx, viewerId, targetId)) return { relationship: 'FRIEND', requestId: null };
  const pending = await tx.one(
    `SELECT id, sender_id FROM friend_requests WHERE status = 'PENDING'
      AND ((sender_id = ? AND recipient_id = ?) OR (sender_id = ? AND recipient_id = ?))`,
    [viewerId, targetId, targetId, viewerId],
  );
  if (pending) {
    return { relationship: pending.sender_id === viewerId ? 'REQUEST_SENT' : 'REQUEST_RECEIVED', requestId: pending.id };
  }
  return { relationship: 'NONE', requestId: null };
}

/** Upcoming Registered + Public enrollments of `ownerId` (REQ-SOC-13/16). */
async function publicUpcomingRegistrations(tx, ownerId) {
  const rows = await tx.q(
    `SELECT e.id, e.title, e.start_at, e.end_at, e.mode, e.venue, e.meeting_url, o.name AS organization_name
       FROM enrollments en JOIN events e ON e.id = en.event_id JOIN organizations o ON o.id = e.organization_id
      WHERE en.user_id = ? AND en.status = 'REGISTERED' AND en.visibility = 'PUBLIC'
        AND e.deleted_at IS NULL AND e.state IN ('PUBLISHED','REGISTRATION_CLOSED') AND e.end_at > ?
      ORDER BY e.start_at, e.id LIMIT 50`,
    [ownerId, now()],
  );
  return rows.map((e) => ({
    eventId: e.id, title: e.title, organizationName: e.organization_name,
    startAt: iso(e.start_at), endAt: iso(e.end_at), location: locationText(e),
  }));
}

/* ------------------------------------------------------------ search & profiles */

export async function searchUsers(viewer, query) {
  const q = isString(query.q) ? query.q.trim() : '';
  if (!q) return { items: [], page: 1, pageSize: PAGE, total: 0, totalPages: 0 };
  const page = parsePage(query.page);
  const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const where = `u.status = 'ACTIVE' AND LOWER(u.name) LIKE LOWER(?)
    AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = ? AND b.blocked_id = u.id) OR (b.blocker_id = u.id AND b.blocked_id = ?))`;
  const params = [like, viewer.id, viewer.id];
  const total = Number((await db.one(`SELECT COUNT(*) AS n FROM users u WHERE ${where}`, params)).n);
  const rows = await db.q(
    `SELECT u.* FROM users u WHERE ${where} ORDER BY u.name, u.id LIMIT ? OFFSET ?`,
    [...params, PAGE, (page - 1) * PAGE],
  );
  const items = [];
  for (const row of rows) {
    items.push({ ...userCard(row), ...(await relationship(db, viewer.id, row.id)) });
  }
  return { items, page, pageSize: PAGE, total, totalPages: Math.ceil(total / PAGE) };
}

export async function getProfile(viewer, targetId) {
  const user = await loadVisibleUser(db, viewer.id, targetId);
  const rel = await relationship(db, viewer.id, user.id);
  const friendIds = await visibleFriendIds(db, user.id);
  // friend list limited to accounts the viewer can access (REQ-SOC-18)
  let friends = [];
  if (friendIds.length) {
    friends = await db.q(
      `SELECT u.* FROM users u WHERE u.id IN (?) AND u.status = 'ACTIVE'
         AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = ? AND b.blocked_id = u.id) OR (b.blocker_id = u.id AND b.blocked_id = ?))
       ORDER BY u.name, u.id`,
      [friendIds, viewer.id, viewer.id],
    );
  }
  const viewerFriends = new Set(await visibleFriendIds(db, viewer.id));
  const canSeeActivity = rel.relationship === 'FRIEND' || rel.relationship === 'SELF';
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    bio: user.bio,
    pictureUrl: imageUrl(user.picture_image_id),
    department: user.department_id ? { id: user.department_id, name: user.department_name } : null,
    ...rel,
    friends: friends.map(userCard),
    mutualFriendCount: rel.relationship === 'SELF' ? 0 : friends.filter((f) => viewerFriends.has(f.id)).length,
    publicUpcomingRegistrations: canSeeActivity ? await publicUpcomingRegistrations(db, user.id) : [],
  };
}

/* ------------------------------------------------------------ friends */

export async function listFriends(viewer) {
  const ids = await visibleFriendIds(db, viewer.id);
  if (!ids.length) return { items: [] };
  const rows = await db.q('SELECT * FROM users WHERE id IN (?) ORDER BY name, id', [ids]);
  return { items: rows.map(userCard) };
}

export async function listFriendRequests(viewer) {
  const rows = await db.q(
    `SELECT fr.*, s.name AS s_name, s.email AS s_email, s.picture_image_id AS s_pic, s.status AS s_status,
            r.name AS r_name, r.email AS r_email, r.picture_image_id AS r_pic, r.status AS r_status
       FROM friend_requests fr JOIN users s ON s.id = fr.sender_id JOIN users r ON r.id = fr.recipient_id
      WHERE fr.status = 'PENDING' AND (fr.sender_id = ? OR fr.recipient_id = ?)
      ORDER BY fr.created_at DESC`,
    [viewer.id, viewer.id],
  );
  const incoming = [];
  const outgoing = [];
  for (const r of rows) {
    if (r.s_status !== 'ACTIVE' || r.r_status !== 'ACTIVE') continue;
    if (r.recipient_id === viewer.id) {
      incoming.push({ id: r.id, createdAt: iso(r.created_at), user: { id: r.sender_id, name: r.s_name, email: r.s_email, pictureUrl: imageUrl(r.s_pic) } });
    } else {
      outgoing.push({ id: r.id, createdAt: iso(r.created_at), user: { id: r.recipient_id, name: r.r_name, email: r.r_email, pictureUrl: imageUrl(r.r_pic) } });
    }
  }
  return { incoming, outgoing };
}

export async function sendFriendRequest(viewer, body) {
  const targetId = body?.userId;
  if (!isId(targetId)) throw badRequest('Choose a student.', { userId: 'Choose a student.' });
  if (targetId === viewer.id) throw badRequest('You cannot send a request to yourself.');
  return transaction(async (tx) => {
    const target = await loadVisibleUser(tx, viewer.id, targetId);
    if (await areFriends(tx, viewer.id, target.id)) throw conflict('ALREADY_FRIENDS', 'You are already friends.');
    const existing = await tx.one(
      `SELECT * FROM friend_requests WHERE status = 'PENDING'
        AND ((sender_id = ? AND recipient_id = ?) OR (sender_id = ? AND recipient_id = ?)) FOR UPDATE`,
      [viewer.id, target.id, target.id, viewer.id],
    );
    if (existing) {
      // reciprocal request: show the existing one for acceptance (REQ-SOC-06)
      return {
        status: existing.sender_id === viewer.id ? 'ALREADY_SENT' : 'RECIPROCAL_PENDING',
        request: { id: existing.id, senderId: existing.sender_id, recipientId: existing.recipient_id },
      };
    }
    const id = randomUUID();
    try {
      await tx.q(
        `INSERT INTO friend_requests (id, sender_id, recipient_id, status, created_at) VALUES (?, ?, ?, 'PENDING', ?)`,
        [id, viewer.id, target.id, now()],
      );
    } catch (error) {
      if (isDuplicate(error)) throw conflict('REQUEST_EXISTS', 'A pending request already exists. Refresh the page.');
      throw error;
    }
    await enqueueEmail(tx, {
      to: target.email,
      userId: target.id,
      triggerId: `friend-request:${id}`,
      kind: 'FRIEND_REQUEST',
      refId: id,
      subject: `${viewer.name} sent you a friend request on KAIST Events`,
      text: `${viewer.name} wants to be friends on KAIST Events.\n\nReview the request: ${APP_BASE_URL}/friends`,
    });
    return { status: 'SENT', request: { id, senderId: viewer.id, recipientId: target.id } };
  });
}

async function loadPendingRequest(tx, id) {
  if (!isId(id)) throw notFound();
  const request = await tx.one('SELECT * FROM friend_requests WHERE id = ? FOR UPDATE', [id]);
  if (!request) throw notFound();
  if (request.status !== 'PENDING') throw conflict('REQUEST_NOT_PENDING', 'This request is no longer pending.');
  return request;
}

export async function respondToRequest(viewer, requestId, action) {
  return transaction(async (tx) => {
    const request = await loadPendingRequest(tx, requestId);
    const at = now();
    if (action === 'withdraw') {
      if (request.sender_id !== viewer.id) throw notFound(); // only the sender (REQ-SOC-07)
      await tx.q(`UPDATE friend_requests SET status = 'WITHDRAWN', decided_at = ? WHERE id = ?`, [at, request.id]);
      return { status: 'WITHDRAWN' };
    }
    if (request.recipient_id !== viewer.id) throw notFound(); // only the recipient
    if (action === 'reject') {
      await tx.q(`UPDATE friend_requests SET status = 'REJECTED', decided_at = ? WHERE id = ?`, [at, request.id]);
      return { status: 'REJECTED' };
    }
    const sender = await tx.one('SELECT status FROM users WHERE id = ?', [request.sender_id]);
    if (!sender || sender.status !== 'ACTIVE' || (await isBlockedEitherWay(tx, request.sender_id, viewer.id))) {
      throw conflict('REQUEST_NOT_ACTIONABLE', 'This request can no longer be accepted.');
    }
    const [low, high] = pair(request.sender_id, request.recipient_id);
    await tx.q(`UPDATE friend_requests SET status = 'ACCEPTED', decided_at = ? WHERE id = ?`, [at, request.id]);
    await tx.q('INSERT INTO friendships (user_low, user_high, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING', [low, high, at]);
    return { status: 'ACCEPTED' };
  });
}

export async function unfriend(viewer, otherId) {
  if (!isId(otherId)) throw notFound();
  const [low, high] = pair(viewer.id, otherId);
  const result = await db.q('DELETE FROM friendships WHERE user_low = ? AND user_high = ?', [low, high]);
  if (result.affectedRows === 0) throw notFound('You are not friends with this user.');
  return { status: 'REMOVED' };
}

/* ------------------------------------------------------------ blocks */

export async function block(viewer, body) {
  const targetId = body?.userId;
  if (!isId(targetId) || targetId === viewer.id) throw badRequest('Choose another student to block.');
  return transaction(async (tx) => {
    const target = await tx.one('SELECT id FROM users WHERE id = ?', [targetId]);
    if (!target) throw notFound();
    const at = now();
    const [low, high] = pair(viewer.id, targetId);
    // blocking removes friendship and pending requests in both directions (REQ-SOC-10)
    await tx.q('INSERT INTO blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING', [viewer.id, targetId, at]);
    await tx.q('DELETE FROM friendships WHERE user_low = ? AND user_high = ?', [low, high]);
    await tx.q(
      `UPDATE friend_requests SET status = 'CLEARED', decided_at = ? WHERE status = 'PENDING'
        AND ((sender_id = ? AND recipient_id = ?) OR (sender_id = ? AND recipient_id = ?))`,
      [at, viewer.id, targetId, targetId, viewer.id],
    );
    return { status: 'BLOCKED' };
  });
}

export async function unblock(viewer, targetId) {
  if (!isId(targetId)) throw notFound();
  // unblocking never restores the previous friendship (REQ-SOC-11)
  const result = await db.q('DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?', [viewer.id, targetId]);
  if (result.affectedRows === 0) throw notFound();
  return { status: 'UNBLOCKED' };
}

/** Only the viewer's own block list is ever returned (REQ-SOC-18). */
export async function listMyBlocks(viewer) {
  const rows = await db.q(
    `SELECT u.id, u.name, u.email, b.created_at FROM blocks b JOIN users u ON u.id = b.blocked_id
      WHERE b.blocker_id = ? ORDER BY b.created_at DESC`,
    [viewer.id],
  );
  return { items: rows.map((r) => ({ id: r.id, name: r.name, email: r.email, blockedAt: iso(r.created_at) })) };
}

/* ------------------------------------------------------------ activity */

/** Friends' public upcoming registrations; private enrollments never appear (REQ-SOC-13..16). */
export async function friendActivity(viewer) {
  const ids = await visibleFriendIds(db, viewer.id);
  if (!ids.length) return { items: [] };
  const rows = await db.q(
    `SELECT u.id AS user_id, u.name AS user_name, e.id AS event_id, e.title, e.start_at, e.end_at, e.mode, e.venue,
            e.meeting_url, o.name AS organization_name
       FROM enrollments en JOIN users u ON u.id = en.user_id JOIN events e ON e.id = en.event_id
       JOIN organizations o ON o.id = e.organization_id
      WHERE en.user_id IN (?) AND en.status = 'REGISTERED' AND en.visibility = 'PUBLIC'
        AND e.deleted_at IS NULL AND e.state IN ('PUBLISHED','REGISTRATION_CLOSED') AND e.end_at > ?
      ORDER BY e.start_at, e.id, u.name LIMIT 100`,
    [ids, now()],
  );
  return {
    items: rows.map((r) => ({
      friend: { id: r.user_id, name: r.user_name },
      event: {
        id: r.event_id, title: r.title, organizationName: r.organization_name,
        startAt: iso(r.start_at), endAt: iso(r.end_at), location: locationText(r),
      },
    })),
  };
}

/** Eligible public friends attending an event (REQ-DISC-16). */
export async function friendsAttending(tx, viewerId, eventId) {
  const ids = await visibleFriendIds(tx, viewerId);
  if (!ids.length) return [];
  const rows = await tx.q(
    `SELECT u.id, u.name, u.picture_image_id FROM enrollments en JOIN users u ON u.id = en.user_id
      WHERE en.event_id = ? AND en.status = 'REGISTERED' AND en.visibility = 'PUBLIC' AND en.user_id IN (?)
      ORDER BY u.name, u.id`,
    [eventId, ids],
  );
  return rows.map((r) => ({ id: r.id, name: r.name, pictureUrl: imageUrl(r.picture_image_id) }));
}

export const assertNotSelf = (viewer, id) => {
  if (viewer.id === id) throw forbidden();
};
