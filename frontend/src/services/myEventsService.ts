import { api } from './apiClient';
import type { EnrollmentVisibility, MyEventsPage, MyEventsTab, MyEventItem } from '../types';

export const myEventsService = {
  list(tab: MyEventsTab, page: number) {
    return api<MyEventsPage>(`/my-events?tab=${encodeURIComponent(tab)}&page=${page}`);
  },
  detail(enrollmentId: string) {
    return api<MyEventItem>(`/my-events/${encodeURIComponent(enrollmentId)}`);
  },
  changeVisibility(enrollmentId: string, visibility: EnrollmentVisibility) {
    return api<MyEventItem>(`/my-events/${encodeURIComponent(enrollmentId)}/visibility`, {
      method: 'PATCH',
      body: JSON.stringify({ visibility }),
    });
  },
};
