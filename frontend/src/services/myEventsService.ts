import { api } from '../api/client';
import type { EnrollmentVisibility, MyEventsPage, MyEventsTab, MyEventItem } from '../types';

export const myEventsService = {
  list(tab: MyEventsTab, page: number) {
    return api.get<MyEventsPage>('/my-events', { tab, page });
  },
  detail(enrollmentId: string) {
    return api.get<MyEventItem>(`/my-events/${encodeURIComponent(enrollmentId)}`);
  },
  changeVisibility(enrollmentId: string, visibility: EnrollmentVisibility) {
    return api.patch<MyEventItem>(`/my-events/${encodeURIComponent(enrollmentId)}/visibility`, { visibility });
  },
  cancel(enrollmentId: string) {
    return api.post<unknown>(`/enrollments/${encodeURIComponent(enrollmentId)}/cancel`);
  },
};
