-- KAIST Events schema (PostgreSQL 14+; tested with Supabase PostgreSQL 17).
-- All timestamps are TIMESTAMPTZ (absolute instants, REQ-DATA-04); the app converts to KST.
-- Flags are SMALLINT 0/1. Ids are application-generated UUID strings (collation "C" so that
-- tie-break ordering by id is byte order, identical to the JavaScript comparison).
-- Every statement is idempotent; the file runs at server start (`npm run db:init`).

CREATE TABLE IF NOT EXISTS images (
  id            VARCHAR(36) COLLATE "C" PRIMARY KEY,
  owner_id      VARCHAR(36) COLLATE "C",
  mime_type     VARCHAR(20)  NOT NULL,
  width         INT          NOT NULL,
  height        INT          NOT NULL,
  byte_size     INT          NOT NULL,
  data          BYTEA        NOT NULL,
  created_at    TIMESTAMPTZ(3) NOT NULL
);

CREATE TABLE IF NOT EXISTS organizations (
  id             VARCHAR(36) COLLATE "C" PRIMARY KEY,
  name           VARCHAR(120) NOT NULL,
  type           VARCHAR(20)  NOT NULL CHECK (type IN ('DEPARTMENT','CLUB')),
  description    TEXT,
  contact_email  VARCHAR(254) NOT NULL,
  affiliation_id VARCHAR(36) COLLATE "C" REFERENCES organizations(id),
  active         SMALLINT     NOT NULL DEFAULT 1,
  created_at     TIMESTAMPTZ(3) NOT NULL,
  updated_at     TIMESTAMPTZ(3) NOT NULL
);
-- case-insensitive unique names (REQ-ORG-02)
CREATE UNIQUE INDEX IF NOT EXISTS uq_org_name ON organizations (LOWER(name));

CREATE TABLE IF NOT EXISTS users (
  id                  VARCHAR(36) COLLATE "C" PRIMARY KEY,
  email               VARCHAR(254)  NOT NULL UNIQUE,
  password_hash       VARCHAR(255)  NOT NULL,
  name                VARCHAR(80)   NOT NULL,
  bio                 VARCHAR(2000),
  picture_image_id    VARCHAR(36) COLLATE "C" REFERENCES images(id),
  department_id       VARCHAR(36) COLLATE "C" REFERENCES organizations(id),
  status              VARCHAR(20)   NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','SUSPENDED')),
  is_admin            SMALLINT      NOT NULL DEFAULT 0,
  default_visibility  VARCHAR(10)   NOT NULL DEFAULT 'PRIVATE' CHECK (default_visibility IN ('PRIVATE','PUBLIC')),
  suspended_reason    VARCHAR(1000),
  created_at          TIMESTAMPTZ(3) NOT NULL,
  updated_at          TIMESTAMPTZ(3) NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_user_name ON users (LOWER(name));

CREATE TABLE IF NOT EXISTS sessions (
  token_hash     CHAR(64)     PRIMARY KEY,
  user_id        VARCHAR(36) COLLATE "C" NOT NULL REFERENCES users(id),
  created_at     TIMESTAMPTZ(3) NOT NULL,
  last_seen_at   TIMESTAMPTZ(3) NOT NULL,
  fresh_auth_at  TIMESTAMPTZ(3) NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_session_user ON sessions (user_id);

CREATE TABLE IF NOT EXISTS verification_codes (
  id            VARCHAR(36) COLLATE "C" PRIMARY KEY,
  email         VARCHAR(254) NOT NULL,
  purpose       VARCHAR(10)  NOT NULL CHECK (purpose IN ('SIGNUP','RECOVERY')),
  code_hash     CHAR(64)     NOT NULL,
  pending_name  VARCHAR(80),
  attempts      INT          NOT NULL DEFAULT 0,
  invalidated   SMALLINT     NOT NULL DEFAULT 0,
  consumed_at   TIMESTAMPTZ(3),
  expires_at    TIMESTAMPTZ(3) NOT NULL,
  created_at    TIMESTAMPTZ(3) NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_code_email ON verification_codes (email, purpose, created_at);

CREATE TABLE IF NOT EXISTS login_failures (
  id          BIGSERIAL    PRIMARY KEY,
  email       VARCHAR(254) NOT NULL,
  source_ip   VARCHAR(64)  NOT NULL,
  created_at  TIMESTAMPTZ(3) NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_login_fail ON login_failures (email, source_ip, created_at);

CREATE TABLE IF NOT EXISTS organizer_applications (
  id               VARCHAR(36) COLLATE "C" PRIMARY KEY,
  applicant_id     VARCHAR(36) COLLATE "C" NOT NULL REFERENCES users(id),
  organization_id  VARCHAR(36) COLLATE "C" NOT NULL REFERENCES organizations(id),
  justification    VARCHAR(2000) NOT NULL,
  evidence_url     VARCHAR(500),
  status           VARCHAR(20)   NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED','WITHDRAWN')),
  decided_by       VARCHAR(36) COLLATE "C",
  decided_at       TIMESTAMPTZ(3),
  decision_reason  VARCHAR(1000),
  created_at       TIMESTAMPTZ(3) NOT NULL
);
-- at most one pending application per applicant and organization (REQ-ORG-06)
CREATE UNIQUE INDEX IF NOT EXISTS uq_app_pending ON organizer_applications (applicant_id, organization_id) WHERE status = 'PENDING';

CREATE TABLE IF NOT EXISTS organizer_assignments (
  id               VARCHAR(36) COLLATE "C" PRIMARY KEY,
  user_id          VARCHAR(36) COLLATE "C" NOT NULL REFERENCES users(id),
  organization_id  VARCHAR(36) COLLATE "C" NOT NULL REFERENCES organizations(id),
  application_id   VARCHAR(36) COLLATE "C",
  status           VARCHAR(20)   NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','SUSPENDED','REVOKED')),
  status_reason    VARCHAR(1000),
  created_at       TIMESTAMPTZ(3) NOT NULL,
  updated_at       TIMESTAMPTZ(3) NOT NULL
);
-- one assigned account per organization, including suspended ones (REQ-ORG-09)
CREATE UNIQUE INDEX IF NOT EXISTS uq_assignment_org ON organizer_assignments (organization_id) WHERE status <> 'REVOKED';
CREATE INDEX IF NOT EXISTS ix_assignment_user ON organizer_assignments (user_id);

CREATE TABLE IF NOT EXISTS events (
  id                     VARCHAR(36) COLLATE "C" PRIMARY KEY,
  organization_id        VARCHAR(36) COLLATE "C" NOT NULL REFERENCES organizations(id),
  creator_id             VARCHAR(36) COLLATE "C" NOT NULL REFERENCES users(id),
  title                  VARCHAR(160)  NOT NULL,
  description            TEXT,
  category               VARCHAR(20),
  tags                   VARCHAR(200),
  language               VARCHAR(20),
  language_label         VARCHAR(50),
  mode                   VARCHAR(20),
  venue                  VARCHAR(300),
  meeting_url            VARCHAR(500),
  capacity               INT,
  unlimited              SMALLINT      NOT NULL DEFAULT 0,
  start_at               TIMESTAMPTZ(3),
  end_at                 TIMESTAMPTZ(3),
  registration_deadline  TIMESTAMPTZ(3),
  contact_email          VARCHAR(254),
  contact_text           VARCHAR(500),
  image_id               VARCHAR(36) COLLATE "C" REFERENCES images(id),
  image_alt              VARCHAR(200),
  state                  VARCHAR(20)   NOT NULL DEFAULT 'DRAFT'
                         CHECK (state IN ('DRAFT','PUBLISHED','REGISTRATION_CLOSED','COMPLETED','CANCELLED')),
  revision               INT           NOT NULL DEFAULT 1,
  schedule_revision      INT           NOT NULL DEFAULT 1,
  form_locked            SMALLINT      NOT NULL DEFAULT 0,
  published_at           TIMESTAMPTZ(3),
  cancelled_at           TIMESTAMPTZ(3),
  cancelled_by           VARCHAR(36) COLLATE "C",
  cancellation_reason    VARCHAR(1000),
  deleted_at             TIMESTAMPTZ(3),
  deleted_by             VARCHAR(36) COLLATE "C",
  deletion_reason        VARCHAR(1000),
  completed_snapshot     JSONB,
  created_at             TIMESTAMPTZ(3) NOT NULL,
  updated_at             TIMESTAMPTZ(3) NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_event_feed ON events (state, start_at);
CREATE INDEX IF NOT EXISTS ix_event_org ON events (organization_id);

CREATE TABLE IF NOT EXISTS event_revisions (
  id          BIGSERIAL   PRIMARY KEY,
  event_id    VARCHAR(36) COLLATE "C" NOT NULL REFERENCES events(id),
  revision    INT         NOT NULL,
  changed_by  VARCHAR(36) COLLATE "C" NOT NULL,
  changes     JSONB       NOT NULL,
  created_at  TIMESTAMPTZ(3) NOT NULL,
  UNIQUE (event_id, revision)
);

CREATE TABLE IF NOT EXISTS registration_questions (
  id         VARCHAR(36) COLLATE "C" PRIMARY KEY,
  event_id   VARCHAR(36) COLLATE "C" NOT NULL REFERENCES events(id),
  position   INT          NOT NULL,
  label      VARCHAR(200) NOT NULL,
  type       VARCHAR(20)  NOT NULL CHECK (type IN ('SHORT_TEXT','SINGLE_CHOICE')),
  required   SMALLINT     NOT NULL DEFAULT 0,
  options    JSONB
);
CREATE INDEX IF NOT EXISTS ix_question_event ON registration_questions (event_id, position);

CREATE TABLE IF NOT EXISTS enrollments (
  id             VARCHAR(36) COLLATE "C" PRIMARY KEY,
  user_id        VARCHAR(36) COLLATE "C" NOT NULL REFERENCES users(id),
  event_id       VARCHAR(36) COLLATE "C" NOT NULL REFERENCES events(id),
  status         VARCHAR(20) NOT NULL CHECK (status IN ('REGISTERED','WAITLISTED','STUDENT_CANCELLED','EVENT_CANCELLED')),
  visibility     VARCHAR(10) NOT NULL CHECK (visibility IN ('PRIVATE','PUBLIC')),
  enqueued_at    TIMESTAMPTZ(3) NOT NULL,
  registered_at  TIMESTAMPTZ(3),
  promoted_at    TIMESTAMPTZ(3),
  cancelled_at   TIMESTAMPTZ(3),
  created_at     TIMESTAMPTZ(3) NOT NULL
);
-- at most one active Registered/Waitlisted enrollment per student and event (REQ-DATA-01)
CREATE UNIQUE INDEX IF NOT EXISTS uq_enrollment_active ON enrollments (user_id, event_id) WHERE status IN ('REGISTERED','WAITLISTED');
CREATE INDEX IF NOT EXISTS ix_enrollment_event ON enrollments (event_id, status, enqueued_at);
CREATE INDEX IF NOT EXISTS ix_enrollment_user ON enrollments (user_id);
-- My Events: range counts use the same stable FIFO ordering as the application.
CREATE INDEX IF NOT EXISTS ix_enrollment_waitlist_order ON enrollments (event_id, enqueued_at, id) WHERE status = 'WAITLISTED';

CREATE TABLE IF NOT EXISTS enrollment_answers (
  enrollment_id  VARCHAR(36) COLLATE "C" NOT NULL REFERENCES enrollments(id),
  question_id    VARCHAR(36) COLLATE "C" NOT NULL REFERENCES registration_questions(id),
  value          VARCHAR(500) NOT NULL,
  PRIMARY KEY (enrollment_id, question_id)
);

CREATE TABLE IF NOT EXISTS friend_requests (
  id            VARCHAR(36) COLLATE "C" PRIMARY KEY,
  sender_id     VARCHAR(36) COLLATE "C" NOT NULL REFERENCES users(id),
  recipient_id  VARCHAR(36) COLLATE "C" NOT NULL REFERENCES users(id),
  status        VARCHAR(20) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','ACCEPTED','REJECTED','WITHDRAWN','CLEARED')),
  created_at    TIMESTAMPTZ(3) NOT NULL,
  decided_at    TIMESTAMPTZ(3),
  CHECK (sender_id <> recipient_id)
);
-- one pending request per unordered pair (REQ-SOC-06)
CREATE UNIQUE INDEX IF NOT EXISTS uq_friend_pending
  ON friend_requests (LEAST(sender_id, recipient_id), GREATEST(sender_id, recipient_id)) WHERE status = 'PENDING';
CREATE INDEX IF NOT EXISTS ix_fr_recipient ON friend_requests (recipient_id, status);
CREATE INDEX IF NOT EXISTS ix_fr_sender ON friend_requests (sender_id, status);

-- user_low < user_high (one row per mutual friendship)
CREATE TABLE IF NOT EXISTS friendships (
  user_low    VARCHAR(36) COLLATE "C" NOT NULL REFERENCES users(id),
  user_high   VARCHAR(36) COLLATE "C" NOT NULL REFERENCES users(id),
  created_at  TIMESTAMPTZ(3) NOT NULL,
  PRIMARY KEY (user_low, user_high),
  CHECK (user_low < user_high)
);
CREATE INDEX IF NOT EXISTS ix_friend_high ON friendships (user_high);

CREATE TABLE IF NOT EXISTS blocks (
  blocker_id  VARCHAR(36) COLLATE "C" NOT NULL REFERENCES users(id),
  blocked_id  VARCHAR(36) COLLATE "C" NOT NULL REFERENCES users(id),
  created_at  TIMESTAMPTZ(3) NOT NULL,
  PRIMARY KEY (blocker_id, blocked_id)
);
CREATE INDEX IF NOT EXISTS ix_block_blocked ON blocks (blocked_id);

CREATE TABLE IF NOT EXISTS email_jobs (
  id                  VARCHAR(36) COLLATE "C" PRIMARY KEY,
  recipient_email     VARCHAR(254)  NOT NULL,
  recipient_user_id   VARCHAR(36) COLLATE "C",
  trigger_id          VARCHAR(160)  NOT NULL,
  kind                VARCHAR(40)   NOT NULL,
  subject             VARCHAR(255)  NOT NULL,
  text_body           TEXT          NOT NULL,
  event_id            VARCHAR(36) COLLATE "C",
  enrollment_id       VARCHAR(36) COLLATE "C",
  schedule_revision   INT,
  ref_id              VARCHAR(36) COLLATE "C",
  status              VARCHAR(20)   NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','SENT','FAILED','SUPPRESSED','DISCARDED')),
  attempts            INT           NOT NULL DEFAULT 0,
  due_at              TIMESTAMPTZ(3) NOT NULL,
  next_attempt_at     TIMESTAMPTZ(3) NOT NULL,
  expires_at          TIMESTAMPTZ(3),
  last_error          VARCHAR(500),
  provider_message_id VARCHAR(255),
  sent_at             TIMESTAMPTZ(3),
  created_at          TIMESTAMPTZ(3) NOT NULL,
  updated_at          TIMESTAMPTZ(3) NOT NULL,
  -- one durable job per recipient and trigger (REQ-MAIL-08)
  UNIQUE (recipient_email, trigger_id)
);
CREATE INDEX IF NOT EXISTS ix_email_due ON email_jobs (status, next_attempt_at);
CREATE INDEX IF NOT EXISTS ix_email_event ON email_jobs (event_id, kind, status);
CREATE INDEX IF NOT EXISTS ix_email_enrollment ON email_jobs (enrollment_id, kind, status);

CREATE TABLE IF NOT EXISTS announcements (
  id               VARCHAR(36) COLLATE "C" PRIMARY KEY,
  request_key      VARCHAR(100)  NOT NULL UNIQUE,
  subject          VARCHAR(160)  NOT NULL,
  body             TEXT          NOT NULL,
  created_by       VARCHAR(36) COLLATE "C" NOT NULL REFERENCES users(id),
  recipient_count  INT           NOT NULL,
  created_at       TIMESTAMPTZ(3) NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_records (
  id           BIGSERIAL     PRIMARY KEY,
  actor_id     VARCHAR(36) COLLATE "C",
  action       VARCHAR(60)   NOT NULL,
  target_type  VARCHAR(40)   NOT NULL,
  target_id    VARCHAR(80),
  reason       VARCHAR(1000),
  metadata     JSONB,
  created_at   TIMESTAMPTZ(3) NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_audit_time ON audit_records (created_at);
CREATE INDEX IF NOT EXISTS ix_audit_actor ON audit_records (actor_id);
CREATE INDEX IF NOT EXISTS ix_audit_target ON audit_records (target_type, target_id);

-- Supabase exposes the public schema through its REST API (anon key). Enabling RLS with no
-- policies blocks that path entirely; this backend connects as the table owner and is not
-- affected. Harmless on a plain PostgreSQL server.
ALTER TABLE images                 ENABLE ROW LEVEL SECURITY;
ALTER TABLE organizations          ENABLE ROW LEVEL SECURITY;
ALTER TABLE users                  ENABLE ROW LEVEL SECURITY;
ALTER TABLE sessions               ENABLE ROW LEVEL SECURITY;
ALTER TABLE verification_codes     ENABLE ROW LEVEL SECURITY;
ALTER TABLE login_failures         ENABLE ROW LEVEL SECURITY;
ALTER TABLE organizer_applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE organizer_assignments  ENABLE ROW LEVEL SECURITY;
ALTER TABLE events                 ENABLE ROW LEVEL SECURITY;
ALTER TABLE event_revisions        ENABLE ROW LEVEL SECURITY;
ALTER TABLE registration_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE enrollments            ENABLE ROW LEVEL SECURITY;
ALTER TABLE enrollment_answers     ENABLE ROW LEVEL SECURITY;
ALTER TABLE friend_requests        ENABLE ROW LEVEL SECURITY;
ALTER TABLE friendships            ENABLE ROW LEVEL SECURITY;
ALTER TABLE blocks                 ENABLE ROW LEVEL SECURITY;
ALTER TABLE email_jobs             ENABLE ROW LEVEL SECURITY;
ALTER TABLE announcements          ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_records          ENABLE ROW LEVEL SECURITY;

-- Account self-deletion (anonymized soft delete). Idempotent upgrades for existing databases.
ALTER TABLE users ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ(3);
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_status_check;
ALTER TABLE users ADD CONSTRAINT users_status_check CHECK (status IN ('ACTIVE','SUSPENDED','DELETED'));

-- ============================================================ KAIST portal / email feed
-- Items fetched from the KAIST portal notice board and the KAIST (Dooray) mailbox.
-- Email recipients are NOT stored (only their count) because lists contain other students.
CREATE TABLE IF NOT EXISTS external_items (
  id               VARCHAR(36) COLLATE "C" PRIMARY KEY,
  source           VARCHAR(10)  NOT NULL CHECK (source IN ('EMAIL','PORTAL')),
  external_id      VARCHAR(100) NOT NULL,
  title            VARCHAR(500) NOT NULL,
  body_text        TEXT,
  body_html        TEXT,
  url              VARCHAR(500),
  sender_name      VARCHAR(200),
  sender_email     VARCHAR(254),
  board_name       VARCHAR(200),
  department       VARCHAR(200),
  recipient_count  INT,
  attachments      JSONB,
  pinned           SMALLINT     NOT NULL DEFAULT 0,
  posted_at        TIMESTAMPTZ(3),
  fetched_at       TIMESTAMPTZ(3) NOT NULL,
  UNIQUE (source, external_id)
);
CREATE INDEX IF NOT EXISTS ix_external_feed ON external_items (posted_at DESC, id);

-- ids of mails that matched the blocklist (or items an Admin removed): id only, no content
CREATE TABLE IF NOT EXISTS external_skipped (
  source       VARCHAR(10)  NOT NULL,
  external_id  VARCHAR(100) NOT NULL,
  reason       VARCHAR(20)  NOT NULL,
  created_at   TIMESTAMPTZ(3) NOT NULL,
  PRIMARY KEY (source, external_id)
);

CREATE TABLE IF NOT EXISTS external_sync_runs (
  id             VARCHAR(36) COLLATE "C" PRIMARY KEY,
  source         VARCHAR(10)  NOT NULL CHECK (source IN ('EMAIL','PORTAL')),
  trigger_kind   VARCHAR(10)  NOT NULL CHECK (trigger_kind IN ('MANUAL','SCHEDULED')),
  status         VARCHAR(10)  NOT NULL CHECK (status IN ('RUNNING','SUCCESS','FAILED')),
  started_by     VARCHAR(36) COLLATE "C",
  scanned_count  INT NOT NULL DEFAULT 0,
  new_count      INT NOT NULL DEFAULT 0,
  blocked_count  INT NOT NULL DEFAULT 0,
  error          VARCHAR(1000),
  started_at     TIMESTAMPTZ(3) NOT NULL,
  finished_at    TIMESTAMPTZ(3)
);
CREATE INDEX IF NOT EXISTS ix_sync_runs ON external_sync_runs (started_at DESC);

-- Admin-editable email blocklist: a mail whose sender or any recipient (name or address)
-- contains a pattern (case-insensitive) is never stored.
CREATE TABLE IF NOT EXISTS email_blocklist (
  id          VARCHAR(36) COLLATE "C" PRIMARY KEY,
  pattern     VARCHAR(254) NOT NULL,
  note        VARCHAR(300),
  created_by  VARCHAR(36) COLLATE "C",
  created_at  TIMESTAMPTZ(3) NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_email_blocklist ON email_blocklist (LOWER(pattern));

-- Per-user keyword whitelist / blacklist for the KAIST feed
CREATE TABLE IF NOT EXISTS feed_preferences (
  user_id           VARCHAR(36) COLLATE "C" PRIMARY KEY REFERENCES users(id),
  include_keywords  JSONB NOT NULL DEFAULT '[]',
  exclude_keywords  JSONB NOT NULL DEFAULT '[]',
  updated_at        TIMESTAMPTZ(3) NOT NULL
);

ALTER TABLE external_items     ENABLE ROW LEVEL SECURITY;
ALTER TABLE external_skipped   ENABLE ROW LEVEL SECURITY;
ALTER TABLE external_sync_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE email_blocklist    ENABLE ROW LEVEL SECURITY;
ALTER TABLE feed_preferences   ENABLE ROW LEVEL SECURITY;

-- ============================================================ attachments
-- Files of KAIST emails (downloaded by the crawler) and files organizers attach to events.
ALTER TABLE external_items ADD COLUMN IF NOT EXISTS attachments_fetched SMALLINT NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS external_attachments (
  id          VARCHAR(36) COLLATE "C" PRIMARY KEY,
  item_id     VARCHAR(36) COLLATE "C" NOT NULL REFERENCES external_items(id) ON DELETE CASCADE,
  position    INT          NOT NULL,
  name        VARCHAR(300) NOT NULL,
  mime_type   VARCHAR(150),
  byte_size   INT          NOT NULL,
  data        BYTEA        NOT NULL,
  created_at  TIMESTAMPTZ(3) NOT NULL,
  UNIQUE (item_id, position)
);

CREATE TABLE IF NOT EXISTS event_attachments (
  id           VARCHAR(36) COLLATE "C" PRIMARY KEY,
  event_id     VARCHAR(36) COLLATE "C" NOT NULL REFERENCES events(id),
  name         VARCHAR(300) NOT NULL,
  mime_type    VARCHAR(150),
  byte_size    INT          NOT NULL,
  data         BYTEA        NOT NULL,
  uploaded_by  VARCHAR(36) COLLATE "C" NOT NULL,
  created_at   TIMESTAMPTZ(3) NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_event_attachments ON event_attachments (event_id, created_at);

ALTER TABLE external_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE event_attachments    ENABLE ROW LEVEL SECURITY;
