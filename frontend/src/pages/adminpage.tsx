import { useState } from 'react';
import Header from '../components/Header';
import { adminService } from '../services/adminService';

/** Admin: 등록자 가입 신청 승인 화면 (자리만 잡아둠) */
export default function AdminPage() {
  const [connecting, setConnecting] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  const handleConnectPortal = async () => {
    setConnecting(true);
    setResult(null);
    try {
      const res = await adminService.connectPortal();
      setResult({ ok: true, message: res.message });
    } catch (err) {
      setResult({ ok: false, message: err instanceof Error ? err.message : '요청 실패' });
    } finally {
      setConnecting(false);
    }
  };

  return (
    <>
      <Header />
      <main className="container">
        <div className="toolbar">
          <h2>등록자 승인 대기 목록</h2>
          <button
            className="btn primary"
            style={{ marginLeft: 'auto' }}
            onClick={handleConnectPortal}
            disabled={connecting}
          >
            {connecting ? '연동 중...' : '포탈 연동'}
          </button>
        </div>
        {result && (
          <p className={result.ok ? 'muted small' : 'error'}>{result.message}</p>
        )}
        <p className="muted">
          TODO(backend): GET /admin/registrant-requests 로 목록을 불러오고,
          POST /admin/registrant-requests/:id/approve | reject 로 처리합니다.
        </p>
      </main>
    </>
  );
}
