import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { authService } from '../services/authService';
import { isKaistEmail } from '../services/config';
import type { RegisterRequest } from '../types';

type Step = 'form' | 'verify' | 'pending';

export default function RegisterPage() {
  const navigate = useNavigate();
  const [step, setStep] = useState<Step>('form');
  const [form, setForm] = useState<RegisterRequest>({
    email: '',
    password: '',
    name: '',
    role: 'general',
    organization: '',
    reason: '',
  });
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [code, setCode] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const set = <K extends keyof RegisterRequest>(k: K, v: RegisterRequest[K]) =>
    setForm((f) => ({ ...f, [k]: v }));

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (!isKaistEmail(form.email)) return setError('KAIST 메일(@kaist.ac.kr)만 사용할 수 있습니다.');
    if (form.password.length < 8) return setError('비밀번호는 8자 이상이어야 합니다.');
    if (form.password !== passwordConfirm) return setError('비밀번호가 일치하지 않습니다.');
    if (form.role === 'registrant' && !form.organization?.trim())
      return setError('소속 동아리/부서를 입력해 주세요.');

    try {
      const res = await authService.register(form);
      setMessage(res.message);
      setStep(form.role === 'registrant' ? 'pending' : 'verify');
    } catch (err) {
      setError(err instanceof Error ? err.message : '회원가입에 실패했습니다.');
    }
  };

  const onVerify = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await authService.verifyEmail(form.email, code);
      alert('인증이 완료되었습니다. 로그인해 주세요.');
      navigate('/login');
    } catch (err) {
      setError(err instanceof Error ? err.message : '인증에 실패했습니다.');
    }
  };

  if (step === 'verify')
    return (
      <div className="auth-wrap">
        <form className="card auth-card" onSubmit={onVerify}>
          <h1>메일 인증</h1>
          <p className="muted">{message}</p>
          <p className="small">{form.email}</p>
          <label>
            인증 코드
            <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="6자리 코드" />
          </label>
          {error && <p className="error">{error}</p>}
          <button className="btn primary">인증하기</button>
        </form>
      </div>
    );

  if (step === 'pending')
    return (
      <div className="auth-wrap">
        <div className="card auth-card">
          <h1>신청 완료</h1>
          <p>{message}</p>
          <Link className="btn primary" to="/login">로그인 화면으로</Link>
        </div>
      </div>
    );

  return (
    <div className="auth-wrap">
      <form className="card auth-card" onSubmit={onSubmit}>
        <h1>회원가입</h1>

        <div className="role-tabs">
          <button type="button" className={form.role === 'general' ? 'active' : ''} onClick={() => set('role', 'general')}>
            일반 사용자
          </button>
          <button type="button" className={form.role === 'registrant' ? 'active' : ''} onClick={() => set('role', 'registrant')}>
            등록자 (동아리장·부서)
          </button>
        </div>
        <p className="muted small">
          {form.role === 'general'
            ? 'KAIST 메일 인증 후 이벤트에 참여할 수 있습니다.'
            : '이벤트 등록 권한이 필요한 경우 신청하세요. Admin 승인 후 활성화됩니다.'}
        </p>

        <label>
          이름
          <input value={form.name} onChange={(e) => set('name', e.target.value)} required />
        </label>
        <label>
          KAIST 이메일
          <input type="email" placeholder="you@kaist.ac.kr" value={form.email} onChange={(e) => set('email', e.target.value)} required />
        </label>
        <label>
          비밀번호
          <input type="password" value={form.password} onChange={(e) => set('password', e.target.value)} required />
        </label>
        <label>
          비밀번호 확인
          <input type="password" value={passwordConfirm} onChange={(e) => setPasswordConfirm(e.target.value)} required />
        </label>

        {form.role === 'registrant' && (
          <>
            <label>
              소속 (동아리 / 부서명)
              <input value={form.organization} onChange={(e) => set('organization', e.target.value)} />
            </label>
            <label>
              신청 사유
              <textarea rows={3} value={form.reason} onChange={(e) => set('reason', e.target.value)} placeholder="예: OO동아리 회장, 행사 공지 목적" />
            </label>
          </>
        )}

        {error && <p className="error">{error}</p>}
        <button className="btn primary">{form.role === 'general' ? '인증 메일 받기' : '등록자 신청'}</button>
        <p className="muted small">
          이미 계정이 있나요? <Link to="/login">로그인</Link>
        </p>
      </form>
    </div>
  );
}
