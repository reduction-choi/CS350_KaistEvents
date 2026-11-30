/** 사용자 역할: 관리자 / 등록자(이벤트 생성 권한) / 일반 */
export type UserRole = 'admin' | 'registrant' | 'general';

/** 등록자 가입 신청은 Admin 승인 전까지 pending */
export type ApprovalStatus = 'approved' | 'pending' | 'rejected';

export interface User {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  approvalStatus: ApprovalStatus;
  /** 등록자인 경우 소속 (동아리/부서명) */
  organization?: string;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface RegisterRequest {
  email: string;
  password: string;
  name: string;
  role: Exclude<UserRole, 'admin'>;
  organization?: string;
  /** 등록자 신청 사유 (Admin 검토용) */
  reason?: string;
}

export interface AuthResponse {
  user: User;
  token: string;
}

export interface DevUser {
  id: string;
  name: string;
  email: string;
  role: 'STUDENT' | 'ADMIN';
  accountStatus: 'ACTIVE' | 'SUSPENDED';
}

export type EnrollmentStatus = 'REGISTERED' | 'WAITLISTED' | 'STUDENT_CANCELLED' | 'EVENT_CANCELLED';
export type EnrollmentVisibility = 'PRIVATE' | 'PUBLIC';
export type MyEventsTab = 'upcoming' | 'past' | 'cancelled';

export interface MyEventItem {
  enrollmentId: string;
  tab: MyEventsTab;
  status: EnrollmentStatus;
  visibility: EnrollmentVisibility;
  enqueuedAt: string | null;
  registeredAt: string | null;
  promotedAt: string | null;
  cancelledAt: string | null;
  waitlistPosition: number | null;
  visibilityEditable: boolean;
  cancellationDeadline?: string;
  cancellation?: {
    status: EnrollmentStatus;
    cancelledAt: string | null;
    eventReason: string | null;
  };
  answers?: Array<{ question: string; answer: string }>;
  /** Added by the DB-backed API: link target and permitted cancel action. */
  eventId?: string | null;
  canCancel?: boolean;
  cancelBlockedReason?: string | null;
  event: {
    title: string;
    organizationName: string;
    startAt: string;
    endAt: string;
    location?: string;
    deleted: boolean;
    state?: 'PUBLISHED' | 'REGISTRATION_CLOSED' | 'COMPLETED' | 'CANCELLED';
    cancelledAt?: string | null;
    cancellationReason?: string | null;
  };
}

export interface MyEventsPage {
  items: MyEventItem[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface KaistEvent {
  id: string;
  title: string;
  description: string;
  organizer: string;
  location: string;
  startAt: string; // ISO
  capacity: number;
  participantIds: string[];
}
