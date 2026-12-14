import { Router } from 'express';
import multer from 'multer';
import { ah, badRequest, notFound } from '../lib/errors.js';
import { MAX_IMAGE_BYTES } from '../lib/images.js';
import { parsePage } from '../lib/validate.js';
import { discover, eventDetail } from '../services/discoveryService.js';
import { cancelOwnEnrollment, register } from '../services/enrollmentService.js';
import * as social from '../services/socialService.js';
import { loadImage, storeImage } from '../services/accountService.js';
import { listDepartments, listOrganizations, applyForOrganizer, myApplications, withdrawApplication } from '../services/organizationService.js';
import {
  changeVisibilityInDb, getHistoricalEnrollmentFromDb, getMyEventDetailFromDb, listMyEventsFromDb,
} from '../services/myEventsDbAdapter.js';
import { CATEGORIES, LANGUAGES, MODES } from '../services/eventCommon.js';
import * as kaistFeed from '../services/kaistFeedService.js';
import { getEventAttachment, sendDownload } from '../services/eventAttachmentService.js';
import { translateEventContent } from '../services/translationService.js';

/** All routes here require an authenticated active account (mounted after requireAuth). */
export const studentRoutes = Router();

// ---- reference data
studentRoutes.get('/meta', (_req, res) => {
  res.json({ categories: CATEGORIES, languages: LANGUAGES, modes: MODES, timezone: 'Asia/Seoul (KST, UTC+09:00)' });
});
studentRoutes.get('/organizations', ah(async (_req, res) => res.json(await listOrganizations())));
studentRoutes.get('/departments', ah(async (_req, res) => res.json(await listDepartments())));

// ---- discovery & details (REQ-DISC)
studentRoutes.get('/events', ah(async (req, res) => res.json(await discover(req.query))));
studentRoutes.get('/events/:eventId', ah(async (req, res) => res.json(await eventDetail(req.user, req.params.eventId))));
studentRoutes.post('/events/:eventId/translate', ah(async (req, res) => {
  const targetLanguage = req.body?.targetLanguage;
  if (!['ENGLISH', 'KOREAN'].includes(targetLanguage)) {
    throw badRequest('Choose a supported translation language.', { targetLanguage: 'Choose English or Korean.' });
  }
  const event = await eventDetail(req.user, req.params.eventId);
  if (event.deleted) throw notFound();
  const providerLanguage = targetLanguage === 'ENGLISH' ? 'en' : 'ko';
  const [title, description] = await Promise.all([
    translateEventContent(event.title, providerLanguage),
    translateEventContent(event.description || '', providerLanguage),
  ]);
  res.json({ title, description, targetLanguage });
}));

// ---- registration (REQ-REG)
studentRoutes.post('/events/:eventId/registrations', ah(async (req, res) => {
  const result = await register(req.user, req.params.eventId, req.body);
  res.status(result.created ? 201 : 200).json(result);
}));
studentRoutes.post('/enrollments/:enrollmentId/cancel', ah(async (req, res) => {
  res.json(await cancelOwnEnrollment(req.user, req.params.enrollmentId));
}));

// ---- My Events (REQ-HIST) – same paths as the original in-memory implementation
studentRoutes.get('/my-events', ah(async (req, res) => {
  const tab = req.query.tab ?? 'upcoming';
  if (!['upcoming', 'past', 'cancelled'].includes(tab)) throw badRequest('Invalid tab or page.');
  res.json(await listMyEventsFromDb(req.user, tab, parsePage(req.query.page)));
}));
studentRoutes.get('/my-events/:enrollmentId', ah(async (req, res) => {
  const detail = await getMyEventDetailFromDb(req.user, req.params.enrollmentId);
  if (!detail) throw notFound();
  res.json(detail);
}));
studentRoutes.patch('/my-events/:enrollmentId/visibility', ah(async (req, res) => {
  if (!req.body || Object.keys(req.body).length !== 1 || !('visibility' in req.body)) {
    throw badRequest('Provide only a visibility value.');
  }
  const result = await changeVisibilityInDb(req.user, req.params.enrollmentId, req.body.visibility);
  if (result.kind === 'invalid') throw badRequest('Invalid visibility value.', { visibility: 'Choose Private or Public to friends.' });
  res.json(result.detail);
}));
studentRoutes.get('/history/enrollments/:enrollmentId', ah(async (req, res) => {
  const detail = await getHistoricalEnrollmentFromDb(req.user, req.params.enrollmentId);
  if (!detail) throw notFound();
  res.json(detail);
}));

// ---- social (REQ-SOC)
studentRoutes.get('/users/search', ah(async (req, res) => res.json(await social.searchUsers(req.user, req.query))));
studentRoutes.get('/users/:userId', ah(async (req, res) => res.json(await social.getProfile(req.user, req.params.userId))));
studentRoutes.get('/friends', ah(async (req, res) => res.json(await social.listFriends(req.user))));
studentRoutes.get('/friends/activity', ah(async (req, res) => res.json(await social.friendActivity(req.user))));
studentRoutes.delete('/friends/:userId', ah(async (req, res) => res.json(await social.unfriend(req.user, req.params.userId))));
studentRoutes.get('/friend-requests', ah(async (req, res) => res.json(await social.listFriendRequests(req.user))));
studentRoutes.post('/friend-requests', ah(async (req, res) => res.json(await social.sendFriendRequest(req.user, req.body))));
for (const action of ['accept', 'reject', 'withdraw']) {
  studentRoutes.post(`/friend-requests/:requestId/${action}`, ah(async (req, res) => {
    res.json(await social.respondToRequest(req.user, req.params.requestId, action));
  }));
}
studentRoutes.get('/blocks', ah(async (req, res) => res.json(await social.listMyBlocks(req.user))));
studentRoutes.post('/blocks', ah(async (req, res) => res.json(await social.block(req.user, req.body))));
studentRoutes.delete('/blocks/:userId', ah(async (req, res) => res.json(await social.unblock(req.user, req.params.userId))));

// ---- organizer applications (REQ-ORG-05/06/11)
studentRoutes.get('/organizer-applications/mine', ah(async (req, res) => res.json(await myApplications(req.user))));
studentRoutes.post('/organizer-applications', ah(async (req, res) => res.status(201).json(await applyForOrganizer(req.user, req.body))));
studentRoutes.post('/organizer-applications/:applicationId/withdraw', ah(async (req, res) => {
  res.json(await withdrawApplication(req.user, req.params.applicationId));
}));

// ---- images (REQ-SEC-06/07)
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_IMAGE_BYTES, files: 1 } });
studentRoutes.post('/images', (req, res, next) => {
  upload.single('file')(req, res, (error) => {
    if (error) return next(badRequest(error.code === 'LIMIT_FILE_SIZE' ? 'Images must be 5 MiB or smaller.' : 'Upload failed.', { file: 'Images must be 5 MiB or smaller JPEG or PNG files.' }));
    return storeImage(req.user, req.file).then((image) => res.status(201).json(image)).catch(next);
  });
});
studentRoutes.get('/images/:imageId', ah(async (req, res) => {
  const image = await loadImage(req.params.imageId);
  res.set('Content-Type', image.mime_type);
  res.set('Cache-Control', 'private, max-age=3600');
  res.set('Content-Disposition', 'inline');
  res.send(image.data);
}));

// ---- KAIST portal notices + KAIST email feed (read-only for students)
studentRoutes.get('/kaist-feed', ah(async (req, res) => res.json(await kaistFeed.listFeed(req.user, req.query))));
studentRoutes.get('/kaist-feed/preferences', ah(async (req, res) => res.json(await kaistFeed.getPreferences(req.user))));
studentRoutes.put('/kaist-feed/preferences', ah(async (req, res) => res.json(await kaistFeed.savePreferences(req.user, req.body))));
studentRoutes.get('/kaist-feed/:itemId', ah(async (req, res) => res.json(await kaistFeed.getItem(req.params.itemId))));

// ---- downloads: event attachments and KAIST email attachments
studentRoutes.get('/events/:eventId/attachments/:attachmentId', ah(async (req, res) => {
  sendDownload(res, await getEventAttachment(req.user, req.params.eventId, req.params.attachmentId));
}));
studentRoutes.get('/kaist-feed/:itemId/attachments/:attachmentId', ah(async (req, res) => {
  sendDownload(res, await kaistFeed.getAttachment(req.params.itemId, req.params.attachmentId));
}));
