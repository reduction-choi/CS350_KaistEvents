import { api, request } from './client';
import type {
  Blocklist, FeedItemDetail, FeedPage, FeedPreferences, FileAttachment, SyncStatus,
  AdminAssignment, AdminEventRow, AdminUser, Application, AuditRecord, EditorEvent, EmailJob, EventCard,
  EventDetail, EventTombstone, FriendRequest, HostEventRow, Me, Organization, OwnEnrollment, Paged,
  ParticipantsPage, PersonCard, Profile, UserSearchItem, Visibility, Assignment,
} from '../types/api';

export const authApi = {
  requestSignupCode: (name: string, email: string) =>
    api.post<{ email: string; expiresAt: string; resendAfterSeconds: number }>('/auth/signup/request-code', { name, email }),
  verifySignupCode: (email: string, code: string) =>
    api.post<{ valid: boolean; name: string; expiresAt: string }>('/auth/signup/verify-code', { email, code }),
  completeSignup: (body: { email: string; code: string; password: string; consent: boolean; name?: string }) =>
    api.post<{ user: Me }>('/auth/signup/complete', body),
  login: (email: string, password: string) => api.post<{ user: Me }>('/auth/login', { email, password }),
  logout: () => api.post<{ ok: true }>('/auth/logout'),
  requestRecovery: (email: string) => api.post<{ message: string }>('/auth/recovery/request-code', { email }),
  resetPassword: (email: string, code: string, password: string) =>
    api.post<{ message: string }>('/auth/recovery/reset', { email, code, password }),
  me: () => api.get<Me>('/auth/me'),
  updateMe: (body: Partial<{ name: string; bio: string | null; departmentId: string | null; defaultVisibility: Visibility; pictureImageId: string | null }>) =>
    api.patch<Me>('/auth/me', body),
  changePassword: (currentPassword: string, newPassword: string) =>
    api.post<{ message: string }>('/auth/password', { currentPassword, newPassword }),
  reauth: (password: string) => api.post<{ confirmedAt: string }>('/auth/reauth', { password }),
  deleteAccount: (password: string) =>
    api.del<{ status: 'DELETED'; cancelledEnrollments: number }>('/auth/me', { password, confirm: true }),
};

export const metaApi = {
  organizations: () => api.get<{ items: Organization[] }>('/organizations'),
  departments: () => api.get<{ items: Organization[] }>('/departments'),
};

export interface DiscoverQuery {
  q?: string; from?: string; to?: string; category?: string[]; language?: string[];
  organizationId?: string; departmentId?: string; location?: string; freeOnly?: boolean; page?: number;
}

export const eventsApi = {
  discover: (query: DiscoverQuery) => api.get<Paged<EventCard>>('/events', { ...query }),
  detail: (id: string) => api.get<EventDetail | EventTombstone>(`/events/${id}`),
  translate: (id: string, targetLanguage: 'ENGLISH' | 'KOREAN') =>
    api.post<{ title: string; description: string; targetLanguage: 'ENGLISH' | 'KOREAN' }>(`/events/${id}/translate`, { targetLanguage }),
  register: (id: string, body: { answers: Record<string, string>; visibility: Visibility; acknowledgeConflicts?: boolean; acknowledgeCutoff?: boolean }) =>
    api.post<{ created: boolean; enrollment: OwnEnrollment }>(`/events/${id}/registrations`, body),
  cancelEnrollment: (enrollmentId: string) =>
    api.post<{ enrollment: OwnEnrollment; promoted: number }>(`/enrollments/${enrollmentId}/cancel`),
  setVisibility: (enrollmentId: string, visibility: Visibility) =>
    api.patch(`/my-events/${enrollmentId}/visibility`, { visibility }),
};

export const socialApi = {
  search: (q: string, page = 1) => api.get<Paged<UserSearchItem>>('/users/search', { q, page }),
  profile: (id: string) => api.get<Profile>(`/users/${id}`),
  friends: () => api.get<{ items: PersonCard[] }>('/friends'),
  activity: () => api.get<{ items: Array<{ friend: { id: string; name: string }; event: { id: string; title: string; organizationName: string; startAt: string; endAt: string; location: string } }> }>('/friends/activity'),
  requests: () => api.get<{ incoming: FriendRequest[]; outgoing: FriendRequest[] }>('/friend-requests'),
  sendRequest: (userId: string) => api.post<{ status: string; request: { id: string } }>('/friend-requests', { userId }),
  respond: (requestId: string, action: 'accept' | 'reject' | 'withdraw') => api.post(`/friend-requests/${requestId}/${action}`),
  unfriend: (userId: string) => api.del(`/friends/${userId}`),
  blocks: () => api.get<{ items: Array<{ id: string; name: string; email: string; blockedAt: string }> }>('/blocks'),
  block: (userId: string) => api.post('/blocks', { userId }),
  unblock: (userId: string) => api.del(`/blocks/${userId}`),
};

export const applicationsApi = {
  mine: () => api.get<{ items: Application[] }>('/organizer-applications/mine'),
  apply: (organizationId: string, justification: string, evidenceUrl: string) =>
    api.post<Application>('/organizer-applications', { organizationId, justification, evidenceUrl }),
  withdraw: (id: string) => api.post(`/organizer-applications/${id}/withdraw`),
};

export const imagesApi = {
  upload: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return request<{ id: string; url: string }>('POST', '/images', form);
  },
};

/** Host endpoints are shared by organizers (/organizer) and admins (/admin). */
export type HostScope = 'organizer' | 'admin';

export const hostApi = (scope: HostScope) => ({
  get: (id: string) => api.get<EditorEvent>(`/${scope}/events/${id}`),
  update: (id: string, body: Record<string, unknown>) => api.patch<EditorEvent>(`/${scope}/events/${id}`, body),
  saveQuestions: (id: string, questions: unknown[]) => api.put<EditorEvent>(`/${scope}/events/${id}/questions`, { questions }),
  cancel: (id: string, reason: string) => api.post<EditorEvent>(`/${scope}/events/${id}/cancel`, { reason, confirm: true }),
  participants: (id: string, status: string, page: number) =>
    api.get<ParticipantsPage>(`/${scope}/events/${id}/participants`, { status, page }),
  uploadAttachment: (id: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return request<FileAttachment[]>('POST', `/${scope}/events/${id}/attachments`, form);
  },
  deleteAttachment: (id: string, attachmentId: string) =>
    api.del<FileAttachment[]>(`/${scope}/events/${id}/attachments/${attachmentId}`),
});

export const organizerApi = {
  assignments: () => api.get<{ items: Assignment[] }>('/organizer/assignments'),
  events: (organizationId: string) => api.get<{ items: HostEventRow[] }>('/organizer/events', { organizationId }),
  createDraft: (body: Record<string, unknown>) => api.post<EditorEvent>('/organizer/events', body),
  publish: (id: string, revision: number) => api.post<EditorEvent>(`/organizer/events/${id}/publish`, { revision }),
  deleteDraft: (id: string) => api.del(`/organizer/events/${id}`, { confirm: true }),
};

export const adminApi = {
  organizations: () => api.get<{ items: Organization[] }>('/admin/organizations'),
  createOrganization: (body: Record<string, unknown>) => api.post<Organization>('/admin/organizations', body),
  updateOrganization: (id: string, body: Record<string, unknown>) => api.patch<Organization>(`/admin/organizations/${id}`, body),
  setOrganizationActive: (id: string, active: boolean) =>
    api.post<Organization>(`/admin/organizations/${id}/${active ? 'reactivate' : 'deactivate'}`),
  applications: (status: string) => api.get<{ items: Application[] }>('/admin/applications', { status }),
  decide: (id: string, decision: 'approve' | 'reject', reason: string) =>
    api.post(`/admin/applications/${id}/${decision}`, { reason }),
  assignments: () => api.get<{ items: AdminAssignment[] }>('/admin/assignments'),
  changeAssignment: (id: string, action: 'suspend' | 'restore' | 'revoke', reason: string) =>
    api.post(`/admin/assignments/${id}/${action}`, { reason }),
  users: (q: string, page: number) => api.get<Paged<AdminUser>>('/admin/users', { q, page }),
  setSuspended: (id: string, suspend: boolean, reason: string) =>
    api.post(`/admin/users/${id}/${suspend ? 'suspend' : 'restore'}`, { reason, confirm: true }),
  events: (q: string, state: string, includeDeleted: boolean, page: number) =>
    api.get<Paged<AdminEventRow>>('/admin/events', { q, state, includeDeleted, page }),
  deleteEvent: (id: string, reason: string) => api.post(`/admin/events/${id}/delete`, { reason, confirm: true }),
  announcements: () => api.get<{ items: Array<{ id: string; subject: string; body: string; recipientCount: number; createdBy: string; createdAt: string }> }>('/admin/announcements'),
  previewAnnouncement: (subject: string, body: string) =>
    api.post<{ subject: string; body: string; recipientCount: number; recipients: string }>('/admin/announcements/preview', { subject, body }),
  sendAnnouncement: (subject: string, body: string, requestKey: string) =>
    api.post<{ id: string; recipientCount: number; duplicate: boolean }>('/admin/announcements', { subject, body, confirm: true, requestKey }),
  emailJobs: (status: string, page: number) => api.get<Paged<EmailJob>>('/admin/email-jobs', { status, page }),
  retryEmail: (id: string) => api.post(`/admin/email-jobs/${id}/retry`),
  audit: (query: Record<string, string | number>) => api.get<Paged<AuditRecord>>('/admin/audit', query),
};

export const feedApi = {
  list: (query: { source?: string; q?: string; all?: boolean; page?: number }) => api.get<FeedPage>('/kaist-feed', query),
  get: (id: string) => api.get<FeedItemDetail>(`/kaist-feed/${id}`),
  preferences: () => api.get<FeedPreferences>('/kaist-feed/preferences'),
  savePreferences: (body: Partial<FeedPreferences>) => api.put<FeedPreferences>('/kaist-feed/preferences', body),
};

export const kaistSyncApi = {
  status: () => api.get<SyncStatus>('/admin/kaist-sync'),
  start: (source: 'email' | 'portal' | 'all') => api.post<{ runs: Record<string, string> }>(`/admin/kaist-sync/${source}`),
  blocklist: () => api.get<Blocklist>('/admin/email-blocklist'),
  addBlock: (pattern: string, note: string) => api.post<{ id: string; removedItems: number }>('/admin/email-blocklist', { pattern, note }),
  removeBlock: (id: string) => api.del(`/admin/email-blocklist/${id}`),
  removeItem: (id: string) => api.del(`/admin/kaist-feed/${id}`),
};
