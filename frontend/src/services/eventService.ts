import type { KaistEvent } from '../types';
import { api } from './apiClient';
import { USE_MOCK } from './config';

export interface EventService {
  list(): Promise<KaistEvent[]>;
  join(eventId: string, userId: string): Promise<KaistEvent>;
  leave(eventId: string, userId: string): Promise<KaistEvent>;
  create(input: Omit<KaistEvent, 'id' | 'participantIds'>): Promise<KaistEvent>;
}

let mockEvents: KaistEvent[] = [
  {
    id: '1',
    title: '동아리 연합 박람회',
    description: '2026 겨울학기 동아리 소개 및 신입 회원 모집 박람회입니다.',
    organizer: '동아리연합회',
    location: '스포츠컴플렉스',
    startAt: '2026-12-03T13:00:00+09:00',
    capacity: 300,
    participantIds: [],
  },
  {
    id: '2',
    title: 'AI 특강: LLM 해석가능성',
    description: '전산학부 초청 세미나.',
    organizer: '전산학부 행정팀',
    location: 'E3-1 1501호',
    startAt: '2026-12-08T16:00:00+09:00',
    capacity: 80,
    participantIds: [],
  },
  {
    id: '3',
    title: '종강 보드게임 나이트',
    description: '보드게임 동아리 종강 이벤트. 누구나 환영!',
    organizer: '보드게임 동아리',
    location: '태울관 2층',
    startAt: '2026-12-19T19:00:00+09:00',
    capacity: 40,
    participantIds: [],
  },
];

const update = (id: string, fn: (e: KaistEvent) => KaistEvent) => {
  mockEvents = mockEvents.map((e) => (e.id === id ? fn(e) : e));
  return mockEvents.find((e) => e.id === id)!;
};

const mockEventService: EventService = {
  list: async () => [...mockEvents],
  join: async (id, uid) =>
    update(id, (e) => ({ ...e, participantIds: [...new Set([...e.participantIds, uid])] })),
  leave: async (id, uid) =>
    update(id, (e) => ({ ...e, participantIds: e.participantIds.filter((p) => p !== uid) })),
  create: async (input) => {
    const ev = { ...input, id: String(Date.now()), participantIds: [] };
    mockEvents = [...mockEvents, ev];
    return ev;
  },
};

const httpEventService: EventService = {
  list: () => api('/events'),
  join: (id) => api(`/events/${id}/participants`, { method: 'POST' }),
  leave: (id) => api(`/events/${id}/participants/me`, { method: 'DELETE' }),
  create: (input) => api('/events', { method: 'POST', body: JSON.stringify(input) }),
};

export const eventService: EventService = USE_MOCK ? mockEventService : httpEventService;
