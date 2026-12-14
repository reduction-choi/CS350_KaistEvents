# Backend API

[← README](../README.md)

## Common rules

- **Base URL**: `/api` (in development, `http://localhost:5173/api` → Vite forwards to `http://localhost:4000/api`)
- **Body**: `Content-Type: application/json` (UTF-8). Only image and attachment uploads use `multipart/form-data`.
- **Auth**: signing in or completing sign-up sets the `ke_sid` HttpOnly cookie. Use `fetch` with `credentials: 'same-origin'` (`'include'` for another origin). Sessions expire after 30 minutes without use or 24 hours after login.
- **CSRF**: every request other than `GET` needs the header `X-Requested-With: KAISTEvents` (otherwise `403 CSRF_REJECTED`).
- **Time**: ISO-8601 strings with a time zone (`2026-10-20T07:00:00.000Z`); only years 2000–2100 are accepted. Only the date filters (`from`, `to`) use KST dates `YYYY-MM-DD`.
- **IDs**: UUID strings.
- **Text**: a null character (U+0000) anywhere in the body, query or path is rejected with `400 INVALID_CHARACTERS`.
- **Pagination**: `?page=1` and up. Responses are `{ items, page, pageSize, total, totalPages }` (20 events; 50 users or participants).
- **Cache**: every `/api` response has `Cache-Control: no-store, private`.

Error format:

```json
{ "message": "Human-readable message", "code": "VALIDATION_ERROR", "fieldErrors": { "title": "Title must be 1 to 160 characters." } }
```

| HTTP | Typical code | Meaning |
|---|---|---|
| 400 | `VALIDATION_ERROR`, `INVALID_CHARACTERS`, `BAD_REQUEST` | Invalid input (`fieldErrors` has a message per field) |
| 401 | `UNAUTHENTICATED`, `INVALID_CREDENTIALS` | Login required / wrong email or password (whether the account exists is not revealed) |
| 403 | `FORBIDDEN`, `ACCOUNT_SUSPENDED`, `ASSIGNMENT_SUSPENDED`, `ORGANIZATION_INACTIVE`, `REAUTH_REQUIRED`, `CSRF_REJECTED` | No permission / suspended / password re-check needed |
| 404 | `NOT_FOUND` | Missing or not accessible (data you may not see is reported as missing) |
| 409 | see below | State conflict |
| 429 | `RATE_LIMITED` | Code requests at most once per 60 seconds and 5 times per hour; login locks after 5 failures in 15 minutes (`retryAfterSeconds`) |
| 503 | `SERVICE_UNAVAILABLE` | DB or other outage (nothing partially saved; safe to retry) |

Main 409 codes: `CONFLICT_ACK_REQUIRED` (overlaps a Registered or Waitlisted event; includes `conflicts[].status`), `CUTOFF_ACK_REQUIRED` (confirmation needed to register after the cancellation cutoff), `CUTOFF_PASSED`, `REGISTRATION_CLOSED`, `STALE_REVISION` (includes `currentRevision`), `FORM_LOCKED`, `READ_ONLY`, `EVENT_STARTED`, `VACANCY_CONFLICT`, `APPLICATION_PENDING`, `ALREADY_FRIENDS`.

Enumerations:
- Category `ACADEMIC, CAREER, CLUB, SPORTS, CULTURE, SOCIAL, SEMINAR, WORKSHOP, COMPETITION, OTHER`
- Language `ENGLISH, KOREAN, ENGLISH_KOREAN, OTHER` (+`languageLabel`) / Mode `IN_PERSON, ONLINE, HYBRID`
- Event state `DRAFT, PUBLISHED, REGISTRATION_CLOSED, COMPLETED, CANCELLED` / Availability `OPEN, FULL, REGISTRATION_CLOSED, COMPLETED, CANCELLED`
- Enrollment status `REGISTERED, WAITLISTED, STUDENT_CANCELLED, EVENT_CANCELLED` / Visibility `PRIVATE, PUBLIC`

curl examples:

```bash
# Log in (save the cookie)
curl -c ck.txt -H "X-Requested-With: KAISTEvents" -H "Content-Type: application/json" \
     -d '{"email":"student1@kaist.ac.kr","password":"demo-password-1234"}' http://localhost:4000/api/auth/login
# Discover
curl -b ck.txt "http://localhost:4000/api/events?language=ENGLISH,KOREAN&freeOnly=true"
# Register
curl -b ck.txt -H "X-Requested-With: KAISTEvents" -H "Content-Type: application/json" \
     -d '{"visibility":"PUBLIC","answers":{}}' http://localhost:4000/api/events/<eventId>/registrations
```

## Auth and account (`/api/auth`)

Sign-up, login and recovery are called without logging in.

| Method | Path | Body | Response / notes |
|---|---|---|---|
| POST | `/auth/signup/request-code` | `{ name, email }` | `{ email, expiresAt, resendAfterSeconds }`. `@kaist.ac.kr` only; the code is valid for 10 minutes |
| POST | `/auth/signup/verify-code` | `{ email, code }` | `{ valid, name, expiresAt }`. Checks only (does not consume); invalid after 5 wrong tries |
| POST | `/auth/signup/complete` | `{ email, code, password, consent: true, name? }` | `201 { user: Me }` + cookie. Password 10–128 characters |
| POST | `/auth/login` | `{ email, password }` | `{ user: Me }` + cookie. Suspended accounts get `403 ACCOUNT_SUSPENDED` |
| POST | `/auth/logout` | – | `{ ok: true }` |
| POST | `/auth/recovery/request-code` | `{ email }` | Always the same message |
| POST | `/auth/recovery/reset` | `{ email, code, password }` | Ends every session |
| GET | `/auth/me` | – | `Me` |
| PATCH | `/auth/me` | `{ name?, bio?, departmentId?, defaultVisibility?, pictureImageId? }` | `Me` (email and roles cannot change) |
| DELETE | `/auth/me` | `{ password, confirm: true }` | Deletes the account (anonymized; enrollments in events not yet ended are cancelled and waitlists promoted; the same email can sign up again; the last Admin gets `403`) |
| POST | `/auth/password` | `{ currentPassword, newPassword }` | Ends other sessions |
| POST | `/auth/reauth` | `{ password }` | 10-minute re-authentication for sensitive Admin actions |

`Me` = `{ id, email, name, bio, pictureUrl, pictureImageId, department, defaultVisibility, status, isAdmin, organizerAssignments: [{ id, status, organization: { id, name, type, active } }], createdAt }`

## Discovery, event detail and registration (login required)

| Method | Path | Query / Body | Response / notes |
|---|---|---|---|
| GET | `/meta` | – | Lists of categories, languages and modes |
| GET | `/organizations` · `/departments` | – | Active organizations / active departments |
| GET | `/events` | `q, from, to, category, language, organizationId, departmentId, location, freeOnly, page` | `Paged<EventCard>`. Comma-separated multi-select (OR within a filter, AND across filters), ordered by start time |
| GET | `/events/:eventId` | – | `EventDetail` (questions, `myEnrollment`, `friendsAttending`, `cancellationCutoff`, `registerAction`). A deleted event returns `{ deleted: true, title, organization, startAt, endAt }` |
| POST | `/events/:eventId/translate` | `{ targetLanguage: "ENGLISH" \| "KOREAN" }` | `{ title, description, targetLanguage }`. Translates only event title and description without changing database content. Returns `503 TRANSLATION_UNAVAILABLE` or `502 TRANSLATION_FAILED` when a provider is unavailable. |
| POST | `/events/:eventId/registrations` | `{ answers: { questionId: value }, visibility, acknowledgeConflicts?, acknowledgeCutoff? }` | `201` when created, `200 { created: false }` if it already exists. Automatically `WAITLISTED` when no seat is free |
| POST | `/enrollments/:enrollmentId/cancel` | – | `{ enrollment, promoted }`. Only before 00:00 KST on the event date |
| GET | `/events/:eventId/attachments/:attachmentId` | – | Download an event attachment (only for people who can see the event; drafts only for its organizer and Admins) |
| POST | `/images` | multipart `file` (JPEG/PNG, up to 5 MiB and 4096 px) | `201 { id, url }` |
| GET | `/images/:imageId` | – | Image file |

Registration flow: POST first → on `409 CONFLICT_ACK_REQUIRED` or `409 CUTOFF_ACK_REQUIRED`, ask the user to confirm and POST again with the matching `acknowledge…: true`.

## My Events (login required)

| Method | Path | Notes |
|---|---|---|
| GET | `/my-events?tab=upcoming\|past\|cancelled&page=` | Each item includes `eventId`, `canCancel`, `cancelBlockedReason` |
| GET | `/my-events/:enrollmentId` | Own records only, with answers |
| PATCH | `/my-events/:enrollmentId/visibility` | `{ visibility: 'PRIVATE' \| 'PUBLIC' }` (active enrollments in events not yet ended) |
| GET | `/history/enrollments/:enrollmentId` | History of cancelled or deleted events (the student, Admins, the current organizer) |

## Friends, profiles and blocking (login required)

| Method | Path | Body | Notes |
|---|---|---|---|
| GET | `/users/search?q=&page=` | – | Partial name match |
| GET | `/users/:userId` | – | Profile (includes public upcoming enrollments for friends; 404 if blocked or suspended) |
| GET | `/friends` · `/friends/activity` | – | My friends / friends' public upcoming enrollments |
| DELETE | `/friends/:userId` | – | Unfriend |
| GET | `/friend-requests` | – | `{ incoming, outgoing }` |
| POST | `/friend-requests` | `{ userId }` | `{ status: 'SENT' \| 'ALREADY_SENT' \| 'RECIPROCAL_PENDING', request }` |
| POST | `/friend-requests/:id/accept` · `/reject` · `/withdraw` | – | Accept and reject by the recipient, withdraw by the sender only |
| GET · POST · DELETE | `/blocks` · `/blocks/:userId` | POST `{ userId }` | Blocking removes the friendship and requests both ways; unblocking does not restore the friendship |

## Organizer applications (students)

| Method | Path | Body |
|---|---|---|
| GET | `/organizer-applications/mine` | – |
| POST | `/organizer-applications` | `{ organizationId, justification (1–2000 characters), evidenceUrl? (https) }` |
| POST | `/organizer-applications/:id/withdraw` | – |

## Organizers (`/api/organizer`, active assignment required; other organizations' events return 404)

| Method | Path | Body / Query | Notes |
|---|---|---|---|
| GET | `/organizer/assignments` | – | My assignments |
| GET | `/organizer/events?organizationId=` | – | The organization's events |
| POST | `/organizer/events` | `{ organizationId, title, …fields }` | Creates a draft (only the title is required) |
| GET | `/organizer/events/:id` | – | `EditorEvent` (revision, formLocked, questions, counts) |
| PATCH | `/organizer/events/:id` | `{ revision, …fields to change }` | `409 STALE_REVISION` on a revision mismatch. After publication, changes to important fields email the participants |
| PUT | `/organizer/events/:id/questions` | `{ questions: [{ id?, label, type, required, options? }] }` | At most 10; `409 FORM_LOCKED` after the first enrollment |
| POST | `/organizer/events/:id/publish` | `{ revision }` | Publishes after full validation |
| POST | `/organizer/events/:id/cancel` | `{ reason, confirm: true }` | Every enrollment becomes `EVENT_CANCELLED` + email |
| DELETE | `/organizer/events/:id` | `{ confirm: true }` | Drafts only |
| POST | `/organizer/events/:id/attachments` | multipart `file` | `201` with the attachment list. 5 per event, 10 MB per file (`EVENT_ATTACHMENT_MAX_BYTES`), PDF, images, Office, HWP, TXT, CSV, ZIP. Not for completed or cancelled events |
| DELETE | `/organizer/events/:id/attachments/:attachmentId` | – | Delete an attachment (Admins use the same path under `/admin/events/...`) |
| GET | `/organizer/events/:id/participants?status=REGISTERED\|WAITLISTED\|CANCELLED&page=` | – | Name, email, times, visibility, answers (read-only) |

Event fields: `title, description, category, tags, language, languageLabel, mode, venue, meetingUrl, capacity (1–10000) or unlimited: true, startAt, endAt, registrationDeadline, contactEmail, contactText, imageId, imageAlt`

Required to publish (SRS REQ-EVENT-03 to 09): `title, description, category, language (languageLabel if OTHER), mode, venue (in-person and hybrid), meetingUrl (online and hybrid, HTTPS), capacity or unlimited, startAt, endAt, registrationDeadline, contactEmail`.
The image is optional under client decision #8 (a default banner is shown without one). An uploaded image needs `imageAlt` (1–200 characters). `tags` and `contactText` are optional.
The meeting URL is visible only to Registered students and the event's organizer and Admins. In the student event detail, `meetingUrlStatus` is `AVAILABLE | REGISTERED_ONLY | NOT_SET (draft) | null (in-person)`; in lists and friends' activity, `location` holds `Online` instead of the URL.

## Admin (`/api/admin`, Admin account required)

🔒 = needs a password re-check with `/auth/reauth` within the last 10 minutes (otherwise `403 REAUTH_REQUIRED`)

| Method | Path | Body |
|---|---|---|
| GET · POST | `/admin/organizations` | POST `{ name, type: 'DEPARTMENT' \| 'CLUB', contactEmail, description?, affiliationId? }` |
| PATCH | `/admin/organizations/:id` | Some of the fields above |
| POST | `/admin/organizations/:id/deactivate` · `/reactivate` | `{ reason? }` (up to 1000 characters) |
| GET | `/admin/applications?status=PENDING` | – |
| POST | `/admin/applications/:id/approve` · `/reject` | `{ reason }` (required to reject) |
| GET | `/admin/assignments` | – |
| POST | `/admin/assignments/:id/suspend` · `/restore` · `/revoke`🔒 | `{ reason }` |
| GET | `/admin/users?q=&page=` | – |
| POST | `/admin/users/:id/suspend`🔒 · `/restore` | `{ reason, confirm: true }` |
| GET | `/admin/events?q=&state=&includeDeleted=&page=` | – |
| GET · PATCH | `/admin/events/:id` | Same as the organizer PATCH |
| PUT | `/admin/events/:id/questions` | Same as for organizers |
| POST | `/admin/events/:id/cancel` | `{ reason, confirm: true }` |
| POST | `/admin/events/:id/delete`🔒 | `{ reason, confirm: true }` (soft delete that keeps the records) |
| GET | `/admin/events/:id/participants` | Same as for organizers |
| GET | `/admin/announcements` | – |
| POST | `/admin/announcements/preview` | `{ subject (up to 160 characters), body (up to 5000 characters) }` → `{ recipientCount, … }` |
| POST | `/admin/announcements`🔒 | `{ subject, body, confirm: true, requestKey }` (resending the same requestKey does not send twice) |
| GET | `/admin/email-jobs?status=&page=` | – |
| POST | `/admin/email-jobs/:id/retry` | – (failed, unexpired jobs only) |
| GET | `/admin/audit?actor=&action=&target=&from=&to=&page=` | – (read-only) |

## Other

| Method | Path | Notes |
|---|---|---|
| GET | `/api/health` | `{ ok: true }` (no login needed) |
| GET | `/api/dev/outbox?to=` | Development mailbox contents (development mode without SMTP) |

## KAIST portal notices and email feed

Students (login required):

| Method | Path | Query / Body | Notes |
|---|---|---|---|
| GET | `/kaist-feed` | `source=PORTAL\|EMAIL, q, all=true, page` | Newest first, 20 per page. My keyword filters apply (ignored with `all=true`). Includes `filtersApplied` |
| GET | `/kaist-feed/:id` | – | Detail (email body `bodyHtml`/`bodyText`, attachments `{ id, name, size, downloadable, reason }`) |
| GET | `/kaist-feed/:id/attachments/:attachmentId` | – | Download an email attachment |
| GET · PUT | `/kaist-feed/preferences` | `{ includeKeywords: [], excludeKeywords: [] }` | Include list / exclude list (30 each, up to 50 characters) |

Admin:

| Method | Path | Body | Notes |
|---|---|---|---|
| GET | `/admin/kaist-sync` | – | Whether it is configured, next scheduled run, whether a run is active, the last 20 runs |
| POST | `/admin/kaist-sync/email` · `/portal` · `/all` | – | `202`, runs in the background. `409 SYNC_RUNNING` if a run is active |
| GET · POST | `/admin/email-blocklist` | POST `{ pattern, note? }` | Adding a pattern also deletes stored mail from that sender |
| DELETE | `/admin/email-blocklist/:id` | – | |
| DELETE | `/admin/kaist-feed/:id` | – | Deletes the item (it is not collected again) |
