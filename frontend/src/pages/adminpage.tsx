import Header from '../components/Header';

/** Admin: 등록자 가입 신청 승인 화면 (자리만 잡아둠) */
export default function AdminPage() {
  return (
    <>
      <Header />
      <main className="container">
        <h2>등록자 승인 대기 목록</h2>
        <p className="muted">
          TODO(backend): GET /admin/registrant-requests 로 목록을 불러오고,
          POST /admin/registrant-requests/:id/approve | reject 로 처리합니다.
        </p>
      </main>
    </>
  );
}
