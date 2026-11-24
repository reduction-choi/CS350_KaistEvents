import type { AuthResponse, LoginRequest, RegisterRequest, User, UserRole } from '../types';
import { api, tokenStorage } from './apiClient';
import { USE_MOCK } from './config';

/**
 * 인증 서비스 인터페이스.
 * 화면 코드는 이 인터페이스만 사용하므로, 백엔드 연결 시 구현체만 바꾸면 됩니다.
 */
export interface AuthService {
  login(req: LoginRequest & { mockRole?: UserRole }): Promise<AuthResponse>;
  register(req: RegisterRequest): Promise<{ message: string }>;
  verifyEmail(email: string, code: string): Promise<void>;
  me(): Promise<User | null>;
  logout(): Promise<void>;
}

// ---------------- Mock 구현 (현재) ----------------
const USER_KEY = 'kaist-events:mock-user';

const mockAuthService: AuthService = {
  async login({ email, mockRole = 'general' }) {
    // TODO(backend): 현재는 어떤 입력이든 로그인 성공
    const user: User = {
      id: 'mock-' + (email || 'guest'),
      email: email || 'guest@kaist.ac.kr',
      name: (email || 'guest').split('@')[0],
      role: mockRole,
      approvalStatus: 'approved',
      organization: mockRole === 'registrant' ? '테스트 동아리' : undefined,
    };
    const token = 'mock-token';
    tokenStorage.set(token);
    localStorage.setItem(USER_KEY, JSON.stringify(user));
    return { user, token };
  },
  async register(req) {
    return {
      message:
        req.role === 'registrant'
          ? '등록자 가입 신청이 접수되었습니다. Admin 승인 후 이용할 수 있습니다.'
          : '인증 메일을 발송했습니다. 메일의 코드를 입력해 주세요.',
    };
  },
  async verifyEmail() {
    /* mock: 항상 성공 */
  },
  async me() {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? (JSON.parse(raw) as User) : null;
  },
  async logout() {
    tokenStorage.clear();
    localStorage.removeItem(USER_KEY);
  },
};

// ---------------- 실제 API 구현 (백엔드 준비 후) ----------------
const httpAuthService: AuthService = {
  async login({ email, password }) {
    const res = await api<AuthResponse>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    tokenStorage.set(res.token);
    return res;
  },
  register: (req) => api('/auth/register', { method: 'POST', body: JSON.stringify(req) }),
  verifyEmail: (email, code) =>
    api('/auth/verify-email', { method: 'POST', body: JSON.stringify({ email, code }) }),
  async me() {
    if (!tokenStorage.get()) return null;
    try {
      return await api<User>('/auth/me');
    } catch {
      return null;
    }
  },
  async logout() {
    tokenStorage.clear();
  },
};

export const authService: AuthService = USE_MOCK ? mockAuthService : httpAuthService;
