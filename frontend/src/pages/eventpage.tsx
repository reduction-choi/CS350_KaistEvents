import { useEffect, useState } from 'react';
import Header from '../components/Header';
import { useAuth } from '../context/AuthContext';
import { eventService } from '../services/eventService';
import type { KaistEvent } from '../types';

const fmt = (iso: string) =>
  new Date(iso).toLocaleString('ko-KR', { month: 'long', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit' });

export default function EventPage() {
  const { user } = useAuth();
  const [events, setEvents] = useState<KaistEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');

  useEffect(() => {
    eventService.list().then((list) => {
      setEvents(list);
      setLoading(false);
    });
  }, []);

  if (!user) return null;

  const canCreate = user.role === 'registrant' || user.role === 'admin';

  const toggleJoin = async (ev: KaistEvent) => {
    const joined = ev.participantIds.includes(user.id);
    const updated = joined ? await eventService.leave(ev.id, user.id) : await eventService.join(ev.id, user.id);
    setEvents((list) => list.map((e) => (e.id === updated.id ? updated : e)));
  };

  const filtered = events.filter((e) =>
    [e.title, e.organizer, e.location].some((s) => s.toLowerCase().includes(query.toLowerCase())),
  );

  return (
    <>
      <Header />
      <main className="container">
        <div className="toolbar">
          <h2>이벤트</h2>
          <input className="search" placeholder="이벤트·주최·장소 검색" value={query} onChange={(e) => setQuery(e.target.value)} />
          {canCreate && (
            <button className="btn primary" onClick={() => alert('이벤트 생성 화면은 추후 구현 예정입니다.')}>
              + 이벤트 등록
            </button>
          )}
        </div>

        {loading ? (
          <p className="muted">불러오는 중…</p>
        ) : filtered.length === 0 ? (
          <p className="muted">이벤트가 없습니다.</p>
        ) : (
          <div className="grid">
            {filtered.map((ev) => {
              const joined = ev.participantIds.includes(user.id);
              const full = ev.participantIds.length >= ev.capacity && !joined;
              return (
                <article key={ev.id} className="card event-card">
                  <span className="organizer">{ev.organizer}</span>
                  <h3>{ev.title}</h3>
                  <p className="muted">{ev.description}</p>
                  <ul className="meta">
                    <li>📅 {fmt(ev.startAt)}</li>
                    <li>📍 {ev.location}</li>
                    <li>👥 {ev.participantIds.length} / {ev.capacity}</li>
                  </ul>
                  <button className={`btn ${joined ? 'ghost' : 'primary'}`} disabled={full} onClick={() => toggleJoin(ev)}>
                    {joined ? '참여 취소' : full ? '정원 마감' : '참여하기'}
                  </button>
                </article>
              );
            })}
          </div>
        )}
      </main>
    </>
  );
}
