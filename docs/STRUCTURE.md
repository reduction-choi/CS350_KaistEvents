# Structure and behavior

[← README](../README.md)

## File structure

```
kaist-events/
├─ README.md
├─ docs/                           # setup, API, structure, KAIST sync
├─ backend/
│  ├─ .env.example                 # ★ example .env (DB, SMTP)
│  ├─ package.json                 # scripts: dev, start, db:init, seed, create-admin, mail:test, test, build
│  ├─ src/
│  │  ├─ config.js                 # all settings (DATABASE_URL, SMTP, …; reads .env)
│  │  ├─ server.js                 # entry point: create tables → start API → start schedulers
│  │  ├─ app.js                    # Express setup (security headers, CORS, CSRF, null-character guard, sessions, routers, errors)
│  │  ├─ db/
│  │  │  ├─ schema.sql             # PostgreSQL schema (26 tables, partial unique indexes, RLS)
│  │  │  └─ pool.js                # pg pool (TLS when remote), `?`→`$n` conversion, transactions, migrate()
│  │  ├─ lib/                      # clock, errors, time (KST, cancellation cutoff), validate, passwords (scrypt), images, log
│  │  ├─ middleware/auth.js        # sessions (30 min idle / 24 h), requireAuth/Admin/FreshAuth, CSRF
│  │  ├─ routes/
│  │  │  ├─ authRoutes.js          # /api/auth/*
│  │  │  ├─ studentRoutes.js       # discovery, registration, My Events, friends, images, organizer applications, KAIST feed
│  │  │  └─ hostRoutes.js          # /api/organizer/*, /api/admin/*
│  │  ├─ services/
│  │  │  ├─ authService.js         # sign-up codes, login limits, password reset/change, re-authentication
│  │  │  ├─ accountService.js      # own profile, images, account suspension, account deletion, announcements
│  │  │  ├─ socialService.js       # search, profiles, friend requests, blocking, friends' activity
│  │  │  ├─ discoveryService.js    # discovery feed and filters, event detail (incl. deleted-event tombstone)
│  │  │  ├─ enrollmentService.js   # atomic registration/waitlist/cancellation/FIFO promotion, schedule overlap
│  │  │  ├─ hostEventService.js    # drafts, publishing, edits (revisions, change emails), questions, cancellation, deletion, participants
│  │  │  ├─ eventAttachmentService.js # event attachment upload and download
│  │  │  ├─ organizationService.js # organizations, organizer applications and approval, assignment suspend/restore/revoke
│  │  │  ├─ emailService.js        # mail queue, reminders, send worker (retries at 1/5/15 min), SMTP / development mailbox
│  │  │  ├─ lifecycleService.js    # deadline → Registration Closed, end → Completed, cleanup, scheduler
│  │  │  ├─ auditService.js        # audit records and search
│  │  │  ├─ kaistFeedService.js    # KAIST portal notices and email feed, blocklist, keyword filters
│  │  │  ├─ kaistCrawler.js        # runs kaist_sync.py and stores its results
│  │  │  ├─ eventCommon.js         # constants, state calculation, serialization
│  │  │  └─ myEventsDbAdapter.js   # reuses the original myEventsService on DB data
│  │  ├─ scripts/                  # initDb, createAdmin, seedDemo, sendTestMail
│  │  ├─ myEventsService.js        # (original) My Events logic, reused by the new backend
│  │  ├─ myEventsStore.js, index.js           # (original) in-memory old server; see "Legacy code cleanup" below
│  │  ├─ kaist_sync.py             # collects KAIST portal notices + email (reuses the SSO login in connection.py)
│  │  ├─ connection.py             # (original) KAIST SSO login + Dooray mail functions
│  │  └─ debug.py                  # (original) crawler debugging tool
│  └─ test/
│     ├─ api.test.js               # PostgreSQL integration tests (local DB only)
│     └─ myEvents.test.js          # (original) My Events unit tests
└─ frontend/
   ├─ vite.config.ts               # /api → http://localhost:4000 proxy
   ├─ vercel.json                  # /api/* → Render backend in production
   └─ src/
      ├─ App.tsx                   # routing
      ├─ api/client.ts, endpoints.ts  # fetch wrapper (cookies, CSRF header, errors) / every API call
      ├─ auth/SessionContext.tsx   # signed-in user state
      ├─ components/               # Layout (navigation), RequireAuth, ui (inputs, dialogs, default banner, …), Attachments, ScheduleTimeline
      ├─ lib/format.ts, labels.ts, schedule.ts  # KST formatting, screen labels, schedule overlap calculation
      ├─ types/api.ts, index.ts    # API types / My Events types
      └─ pages/
         ├─ auth/                  # LoginPage, SignupPage (3 steps + data-use notice), RecoveryPage
         ├─ DiscoverPage.tsx       # discovery + filters (kept in the URL)
         ├─ EventDetailPage.tsx    # detail, register/waitlist, overlap confirmation, cancellation
         ├─ MyEventsPage.tsx       # Upcoming/Past/Cancelled, visibility, cancellation
         ├─ NoticesPage.tsx, NoticeDetailPage.tsx  # KAIST portal notices and email
         ├─ FriendsPage.tsx, UserProfilePage.tsx, ProfilePage.tsx (incl. account deletion), HelpPage.tsx
         ├─ organizer/             # OrganizerDashboard, EventEditorPage (shared with Admin), ParticipantsPage
         └─ admin/AdminPage.tsx    # organizations/requests/assignments/users/events/announcements/email/KAIST sync/audit
```

## Screen routes

| Route | Access | Contents |
|---|---|---|
| `/login`, `/signup`, `/recover` | Signed out | Login, sign-up, password reset |
| `/discover` | Student | Event discovery, filters |
| `/events/:id` | Student | Detail, register/waitlist, cancel, friends attending |
| `/my-events`, `/my-events/:enrollmentId` | Student | My enrollment history, visibility, cancellation |
| `/friends`, `/users/:id` | Student | Friends, other people's profiles |
| `/profile`, `/help` | Student | My profile, password, organizer application, account deletion; help |
| `/notices`, `/notices/:id` | Student | KAIST portal notices and email (All/Portal/Email tabs, my keyword filters) |
| `/organizer`, `/organizer/events/new`, `/organizer/events/:id/edit`, `/organizer/events/:id/participants` | Organizer | Dashboard, editor, participant list |
| `/admin/:section` | Admin | organizations, applications, assignments, users, events, announcements, email, kaist, audit |

## Implementation notes (SRS mapping)

- **Seat allocation**: registration, cancellation and capacity changes lock the event row (`SELECT … FOR UPDATE`), so when 50 people register for the last seat at once, exactly one becomes Registered.
- **No duplicates**: DB unique indexes guarantee one account per email, unique organization names (case-insensitive), one organizer per organization (suspended ones included), one active enrollment per student and event, and one email per recipient and trigger.
- **Cancellation cutoff**: students can cancel only before 00:00 KST on the event date. Registering after the cutoff needs a confirmation checkbox.
- **Waitlist promotion**: first come, first served until the event starts, even after the registration deadline; suspended accounts are skipped and keep their place when restored.
- **Email**: queued in the same transaction as the change → sent every 10 seconds, retried about 1, 5 and 15 minutes after a failure. Reminders (24 hours and 1 hour before) are recalculated when the start time changes, and carry the meeting link as it is when sent.
- **Meeting URL**: shown only to Registered students and the event's organizer and Admins (client decision #2); hidden from Waitlisted students in change emails.
- **Schedule overlap**: compared with both Registered and Waitlisted events (client decision #6).
- **Scheduler**: every 30 seconds, deadline → Registration Closed, end → Completed, old data cleanup. Requests also check the same time rules directly.
- **Account deletion**: rows are anonymized, not deleted (name, email, profile, password, answers and friendships removed). Past participation stays as "Deleted user" so organizer statistics are kept (REQ-DATA-06/10).
- **To set up yourself in production**: daily backups (Supabase backups or `pg_dump`) and an HTTPS certificate (reverse proxy).

## Legacy code cleanup

These original files are not used by the new app. The 12 old frontend screens and mock services (`pages/loginpage.tsx`, `registerpage.tsx`, `eventpage.tsx`, `adminpage.tsx`, `context/AuthContext.tsx`, `components/Header.tsx`, `components/ProtectedRoute.tsx`, `services/authService.ts`, `eventService.ts`, `adminService.ts`, `apiClient.ts`, `config.ts`) and `VITE_USE_MOCK` have been deleted. The rest are kept for the reasons below.

| File | Reason |
|---|---|
| `backend/kaist_debug/`, `backend/mail/` | Debug screenshots and saved mail (including personal mail) from the old crawler. Not needed because the new collector stores data in the DB (not committed to git) |
| `backend/src/index.js`, `myEventsStore.js` | In-memory old server (`npm run legacy:start`). Remove together with `test/myEvents.test.js`, which uses them. `myEventsService.js` uses `isActiveEnrollment` from `myEventsStore.js`, so that function must move first |
| `frontend/src/types/index.ts` | **Keep**: My Events types are still used. Only the other types can be removed |
| `frontend/tsconfig.tsbuildinfo` | Build output; adding it to `.gitignore` is recommended |

The previous README (how to run the in-memory My Events old server, switching sample users, the manual accessibility checklist) is in the git history (commit `6072a01`).
