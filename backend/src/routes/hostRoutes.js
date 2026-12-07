import { Router } from 'express';
import { ah, HttpError } from '../lib/errors.js';
import * as kaistFeed from '../services/kaistFeedService.js';
import { requireAdmin, requireFreshAuth } from '../middleware/auth.js';
import * as host from '../services/hostEventService.js';
import * as orgs from '../services/organizationService.js';
import * as accounts from '../services/accountService.js';
import { listEmailJobs, retryEmailJob } from '../services/emailService.js';
import { audit, searchAudit } from '../services/auditService.js';
import { db } from '../db/pool.js';

/* ================================================================ organizer */

export const organizerRoutes = Router();
const asOrganizer = (req) => ({ user: req.user, asAdmin: false });

organizerRoutes.get('/assignments', ah(async (req, res) => res.json({ items: await orgs.myAssignments(req.user) })));
organizerRoutes.get('/events', ah(async (req, res) => {
  res.json(await host.listOrganizationEvents(asOrganizer(req), req.query.organizationId));
}));
organizerRoutes.post('/events', ah(async (req, res) => res.status(201).json(await host.createDraft(asOrganizer(req), req.body))));
organizerRoutes.get('/events/:eventId', ah(async (req, res) => res.json(await host.getEventForHost(asOrganizer(req), req.params.eventId))));
organizerRoutes.patch('/events/:eventId', ah(async (req, res) => res.json(await host.updateEvent(asOrganizer(req), req.params.eventId, req.body))));
organizerRoutes.put('/events/:eventId/questions', ah(async (req, res) => res.json(await host.saveQuestions(asOrganizer(req), req.params.eventId, req.body))));
organizerRoutes.post('/events/:eventId/publish', ah(async (req, res) => res.json(await host.publish(asOrganizer(req), req.params.eventId, req.body))));
organizerRoutes.post('/events/:eventId/cancel', ah(async (req, res) => res.json(await host.cancelEvent(asOrganizer(req), req.params.eventId, req.body))));
organizerRoutes.delete('/events/:eventId', ah(async (req, res) => res.json(await host.deleteDraft(asOrganizer(req), req.params.eventId, req.body))));
organizerRoutes.get('/events/:eventId/participants', ah(async (req, res) => {
  res.json(await host.listParticipants(asOrganizer(req), req.params.eventId, req.query));
}));

/* ================================================================ admin */

export const adminRoutes = Router();
adminRoutes.use(requireAdmin);
const asAdmin = (req) => ({ user: req.user, asAdmin: true });

// organizations (REQ-ORG-01..04)
adminRoutes.get('/organizations', ah(async (_req, res) => res.json(await orgs.listOrganizations({ includeInactive: true }))));
adminRoutes.post('/organizations', ah(async (req, res) => res.status(201).json(await orgs.createOrganization(req.user, req.body))));
adminRoutes.patch('/organizations/:orgId', ah(async (req, res) => res.json(await orgs.updateOrganization(req.user, req.params.orgId, req.body))));
adminRoutes.post('/organizations/:orgId/deactivate', ah(async (req, res) => res.json(await orgs.setOrganizationActive(req.user, req.params.orgId, false, req.body?.reason))));
adminRoutes.post('/organizations/:orgId/reactivate', ah(async (req, res) => res.json(await orgs.setOrganizationActive(req.user, req.params.orgId, true, req.body?.reason))));

// applications & assignments (REQ-ORG-07..14)
adminRoutes.get('/applications', ah(async (req, res) => res.json(await orgs.listApplications(req.query))));
adminRoutes.post('/applications/:appId/approve', ah(async (req, res) => res.json(await orgs.decideApplication(req.user, req.params.appId, 'approve', req.body))));
adminRoutes.post('/applications/:appId/reject', ah(async (req, res) => res.json(await orgs.decideApplication(req.user, req.params.appId, 'reject', req.body))));
adminRoutes.get('/assignments', ah(async (_req, res) => res.json(await orgs.listAssignments())));
adminRoutes.post('/assignments/:assignmentId/suspend', ah(async (req, res) => res.json(await orgs.changeAssignment(req.user, req.params.assignmentId, 'suspend', req.body))));
adminRoutes.post('/assignments/:assignmentId/restore', ah(async (req, res) => res.json(await orgs.changeAssignment(req.user, req.params.assignmentId, 'restore', req.body))));
adminRoutes.post('/assignments/:assignmentId/revoke', requireFreshAuth, ah(async (req, res) => res.json(await orgs.changeAssignment(req.user, req.params.assignmentId, 'revoke', req.body))));

// accounts (REQ-ADMIN-02..05, 17)
adminRoutes.get('/users', ah(async (req, res) => res.json(await accounts.searchAccounts(req.query))));
adminRoutes.post('/users/:userId/suspend', requireFreshAuth, ah(async (req, res) => res.json(await accounts.setAccountSuspended(req.user, req.params.userId, true, req.body))));
adminRoutes.post('/users/:userId/restore', ah(async (req, res) => res.json(await accounts.setAccountSuspended(req.user, req.params.userId, false, req.body))));

// events (REQ-ADMIN-07..13)
adminRoutes.get('/events', ah(async (req, res) => res.json(await host.listAllEvents(req.query))));
adminRoutes.get('/events/:eventId', ah(async (req, res) => res.json(await host.getEventForHost(asAdmin(req), req.params.eventId))));
adminRoutes.patch('/events/:eventId', ah(async (req, res) => res.json(await host.updateEvent(asAdmin(req), req.params.eventId, req.body))));
adminRoutes.put('/events/:eventId/questions', ah(async (req, res) => res.json(await host.saveQuestions(asAdmin(req), req.params.eventId, req.body))));
adminRoutes.post('/events/:eventId/cancel', ah(async (req, res) => res.json(await host.cancelEvent(asAdmin(req), req.params.eventId, req.body))));
adminRoutes.post('/events/:eventId/delete', requireFreshAuth, ah(async (req, res) => res.json(await host.adminDeleteEvent(req.user, req.params.eventId, req.body))));
adminRoutes.get('/events/:eventId/participants', ah(async (req, res) => res.json(await host.listParticipants(asAdmin(req), req.params.eventId, req.query))));

// announcements (REQ-ADMIN-14, REQ-MAIL-15)
adminRoutes.get('/announcements', ah(async (_req, res) => res.json(await accounts.listAnnouncements())));
adminRoutes.post('/announcements/preview', ah(async (req, res) => res.json(await accounts.previewAnnouncement(req.body))));
adminRoutes.post('/announcements', requireFreshAuth, ah(async (req, res) => res.json(await accounts.sendAnnouncement(req.user, req.body))));

// email dispatch status (REQ-MAIL-12)
adminRoutes.get('/email-jobs', ah(async (req, res) => res.json(await listEmailJobs(req.query))));
adminRoutes.post('/email-jobs/:jobId/retry', ah(async (req, res) => {
  const job = await retryEmailJob(req.params.jobId);
  await audit(db, {
    actorId: req.user.id, action: 'EMAIL_RETRY', targetType: 'EMAIL_JOB', targetId: job.id,
  });
  res.json({ status: 'PENDING' });
}));

// audit (REQ-ADMIN-16): read-only, no edit/delete endpoints exist
adminRoutes.get('/audit', ah(async (req, res) => res.json(await searchAudit(req.query))));

// KAIST portal / email sync (Admin manual update, status, blocklist)
adminRoutes.get('/kaist-sync', ah(async (_req, res) => res.json(await kaistFeed.syncStatus())));
adminRoutes.post('/kaist-sync/:source', ah(async (req, res) => {
  const map = { email: ['email'], portal: ['portal'], all: ['email', 'portal'] };
  const sources = map[req.params.source];
  if (!sources) throw new HttpError(404, 'NOT_FOUND', 'Unknown source.');
  res.status(202).json(await kaistFeed.startSync({ sources, trigger: 'MANUAL', actorId: req.user.id }));
}));
adminRoutes.get('/email-blocklist', ah(async (_req, res) => res.json(await kaistFeed.listBlocklist())));
adminRoutes.post('/email-blocklist', ah(async (req, res) => res.status(201).json(await kaistFeed.addBlockPattern(req.user, req.body))));
adminRoutes.delete('/email-blocklist/:id', ah(async (req, res) => res.json(await kaistFeed.removeBlockPattern(req.user, req.params.id))));
adminRoutes.delete('/kaist-feed/:itemId', ah(async (req, res) => res.json(await kaistFeed.removeItem(req.user, req.params.itemId))));
