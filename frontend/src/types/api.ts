/** Types for the KAIST Events backend API (see README "Backend API"). */

export type Visibility = 'PRIVATE' | 'PUBLIC';
export type EventState = 'DRAFT' | 'PUBLISHED' | 'REGISTRATION_CLOSED' | 'COMPLETED' | 'CANCELLED';
export type Availability = 'OPEN' | 'FULL' | 'REGISTRATION_CLOSED' | 'COMPLETED' | 'CANCELLED' | 'DRAFT' | 'DELETED';
export type Category =
  | 'ACADEMIC' | 'CAREER' | 'CLUB' | 'SPORTS' | 'CULTURE' | 'SOCIAL' | 'SEMINAR' | 'WORKSHOP' | 'COMPETITION' | 'OTHER';
export type Language = 'ENGLISH' | 'KOREAN' | 'ENGLISH_KOREAN' | 'OTHER';
export type Mode = 'IN_PERSON' | 'ONLINE' | 'HYBRID';
export type EnrollmentStatusValue = 'REGISTERED' | 'WAITLISTED' | 'STUDENT_CANCELLED' | 'EVENT_CANCELLED';

export interface Paged<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface OrgRef { id: string; name: string }

export interface Assignment {
  id: string;
  status: 'ACTIVE' | 'SUSPENDED';
  organization: { id: string; name: string; type: 'DEPARTMENT' | 'CLUB'; active: boolean };
}

export interface Me {
  id: string;
  email: string;
  name: string;
  bio: string | null;
  pictureUrl: string | null;
  pictureImageId: string | null;
  department: OrgRef | null;
  defaultVisibility: Visibility;
  status: 'ACTIVE' | 'SUSPENDED';
  isAdmin: boolean;
  organizerAssignments: Assignment[];
  createdAt: string;
}

export interface Organization {
  id: string;
  name: string;
  type: 'DEPARTMENT' | 'CLUB';
  description: string | null;
  contactEmail: string;
  affiliationId: string | null;
  affiliationName: string | null;
  active: boolean;
}

export interface CapacityInfo {
  registeredCount: number;
  capacity: number | null;
  unlimited: boolean;
  freeSeats: number | null;
}

export interface EventCard extends CapacityInfo {
  id: string;
  title: string;
  organization: OrgRef;
  startAt: string;
  endAt: string;
  registrationDeadline: string;
  category: Category;
  language: Language;
  languageLabel: string | null;
  mode: Mode;
  location: string;
  imageUrl: string | null;
  imageAlt: string | null;
  state: EventState;
  availability: Availability;
}

export interface Question {
  id: string;
  position: number;
  label: string;
  type: 'SHORT_TEXT' | 'SINGLE_CHOICE';
  required: boolean;
  options: string[];
}

export interface OwnEnrollment {
  id: string;
  eventId: string;
  status: EnrollmentStatusValue;
  visibility: Visibility;
  enqueuedAt: string | null;
  registeredAt: string | null;
  promotedAt: string | null;
  cancelledAt: string | null;
  waitlistPosition: number | null;
  canCancel: boolean;
  cancelBlockedReason: string | null;
  cancellationCutoff: string;
  answers: Array<{ questionId: string; label: string; value: string }>;
}

export interface PersonCard { id: string; name: string; email?: string; pictureUrl: string | null }

export interface FileAttachment { id: string; name: string; size: number; mimeType: string | null; createdAt?: string }

export interface EventDetail extends CapacityInfo {
  id: string;
  deleted: false;
  title: string;
  description: string;
  organization: OrgRef;
  category: Category;
  tags: string | null;
  language: Language;
  languageLabel: string | null;
  mode: Mode;
  venue: string | null;
  /** Only sent to Registered students and the event's managers; see meetingUrlStatus. */
  meetingUrl: string | null;
  /** null for in-person events. */
  meetingUrlStatus: 'AVAILABLE' | 'REGISTERED_ONLY' | 'NOT_SET' | null;
  location: string;
  startAt: string;
  endAt: string;
  registrationDeadline: string;
  /** The event's contact email, or the organization's when the organizer left it blank. */
  contactEmail: string | null;
  contactText: string | null;
  imageUrl: string | null;
  imageAlt: string | null;
  state: EventState;
  availability: Availability;
  cancelledAt: string | null;
  cancellationReason: string | null;
  cancellationCutoff: string | null;
  registrationAfterCutoff: boolean;
  canRegister: boolean;
  registerAction: 'REGISTER' | 'JOIN_WAITLIST' | null;
  questions: Question[];
  myEnrollment: OwnEnrollment | null;
  friendsAttending: PersonCard[];
  friendsAttendingCount: number;
  canManage: boolean;
  attachments: FileAttachment[];
}

export interface EventTombstone {
  id: string;
  deleted: true;
  title: string;
  organization: OrgRef;
  startAt: string;
  endAt: string;
  deletedAt: string;
}

export interface Conflict { eventId: string; title: string; startAt: string; endAt: string; status: 'REGISTERED' | 'WAITLISTED' }

export interface EditorEvent extends CapacityInfo {
  attachments: FileAttachment[];
  id: string;
  organization: { id: string; name: string; active: boolean };
  title: string;
  description: string | null;
  category: Category | null;
  tags: string | null;
  language: Language | null;
  languageLabel: string | null;
  mode: Mode | null;
  venue: string | null;
  meetingUrl: string | null;
  startAt: string | null;
  endAt: string | null;
  registrationDeadline: string | null;
  contactEmail: string | null;
  /** Used for students when contactEmail is blank. */
  organizationContactEmail: string | null;
  contactText: string | null;
  imageId: string | null;
  imageUrl: string | null;
  imageAlt: string | null;
  state: EventState;
  revision: number;
  formLocked: boolean;
  publishedAt: string | null;
  cancelledAt: string | null;
  cancellationReason: string | null;
  deletedAt: string | null;
  cancellationCutoff: string | null;
  waitlistedCount: number;
  activeEnrollmentCount: number;
  availability: Availability;
  questions: Question[];
}

export interface HostEventRow {
  id: string;
  title: string;
  state: EventState;
  deleted: boolean;
  startAt: string | null;
  endAt: string | null;
  location: string;
  registeredCount: number;
  waitlistedCount: number;
  capacity: number | null;
  unlimited: boolean;
}

export interface Participant {
  enrollmentId: string;
  name: string;
  email: string;
  accountStatus: string;
  status: EnrollmentStatusValue;
  visibility: Visibility;
  socialNote: string;
  enqueuedAt: string | null;
  registeredAt: string | null;
  promotedAt: string | null;
  cancelledAt: string | null;
  waitlistPosition: number | null;
  answers: Array<{ questionId: string; label: string; value: string }>;
}

export interface ParticipantsPage extends Paged<Participant> {
  status: 'REGISTERED' | 'WAITLISTED' | 'CANCELLED';
  event: {
    id: string; title: string; organization: OrgRef; state: EventState; deleted: boolean;
    startAt: string; endAt: string; registeredCount: number; waitlistedCount: number;
    capacity: number | null; unlimited: boolean;
  };
}

export type Relationship = 'SELF' | 'FRIEND' | 'REQUEST_SENT' | 'REQUEST_RECEIVED' | 'NONE';

export interface UserSearchItem extends PersonCard { relationship: Relationship; requestId: string | null }

export interface Profile {
  id: string;
  name: string;
  email: string;
  bio: string | null;
  pictureUrl: string | null;
  department: OrgRef | null;
  relationship: Relationship;
  requestId: string | null;
  friends: PersonCard[];
  mutualFriendCount: number;
  publicUpcomingRegistrations: Array<{ eventId: string; title: string; organizationName: string; startAt: string; endAt: string; location: string }>;
}

export interface FriendRequest { id: string; createdAt: string; user: PersonCard }

export interface Application {
  id: string;
  organization: { id: string; name: string; type: string };
  applicant?: { id: string; name: string; email: string; status: string };
  justification: string;
  evidenceUrl: string | null;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN';
  decisionReason: string | null;
  decidedAt: string | null;
  createdAt: string;
  organizationHasOrganizer?: boolean;
}

export interface AdminAssignment {
  id: string;
  status: 'ACTIVE' | 'SUSPENDED' | 'REVOKED';
  statusReason: string | null;
  user: { id: string; name: string; email: string; status: string };
  organization: OrgRef;
}

export interface AdminUser {
  id: string;
  name: string;
  email: string;
  status: 'ACTIVE' | 'SUSPENDED' | 'DELETED';
  isAdmin: boolean;
  suspendedReason: string | null;
  assignments: Array<{ id: string; status: string; organization: OrgRef }>;
}

export interface AdminEventRow {
  id: string;
  title: string;
  organization: OrgRef;
  state: EventState;
  deleted: boolean;
  startAt: string | null;
  registeredCount: number;
  waitlistedCount: number;
}

export interface EmailJob {
  id: string;
  recipientEmail: string;
  triggerId: string;
  kind: string;
  subject: string;
  status: 'PENDING' | 'SENT' | 'FAILED' | 'SUPPRESSED' | 'DISCARDED';
  attempts: number;
  dueAt: string;
  lastError: string | null;
  sentAt: string | null;
  createdAt: string;
  retryable: boolean;
}

export interface AuditRecord {
  id: number;
  actor: { id: string; email: string; name: string } | null;
  action: string;
  targetType: string;
  targetId: string | null;
  reason: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

/* ------------------------------------------------------------ KAIST portal / email feed */

export type FeedSource = 'EMAIL' | 'PORTAL';

export interface FeedItem {
  id: string;
  source: FeedSource;
  title: string;
  url: string | null;
  senderName: string | null;
  senderEmail: string | null;
  boardName: string | null;
  department: string | null;
  recipientCount: number | null;
  pinned: boolean;
  postedAt: string | null;
  fetchedAt: string;
  attachmentCount: number;
  snippet?: string | null;
}

export interface FeedItemDetail extends FeedItem {
  bodyText: string | null;
  bodyHtml: string | null;
  attachments: Array<{ id: string | null; name: string | null; size: number | null; mimeType: string | null; downloadable: boolean; reason?: string | null }>;
}

export interface FeedPage extends Paged<FeedItem> { filtersApplied: boolean }

export interface FeedPreferences { includeKeywords: string[]; excludeKeywords: string[] }

export interface SyncRun {
  id: string;
  source: FeedSource;
  trigger: 'MANUAL' | 'SCHEDULED';
  status: 'RUNNING' | 'SUCCESS' | 'FAILED';
  startedBy: string | null;
  scanned: number;
  added: number;
  blocked: number;
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface SyncStatus {
  configured: boolean;
  scheduleEnabled: boolean;
  nextScheduledAt: string | null;
  running: boolean;
  itemCounts: Partial<Record<FeedSource, { count: number; lastFetchedAt: string | null }>>;
  runs: SyncRun[];
}

export interface Blocklist {
  builtIn: string | null;
  items: Array<{ id: string; pattern: string; note: string | null; createdBy: string | null; createdAt: string }>;
}
