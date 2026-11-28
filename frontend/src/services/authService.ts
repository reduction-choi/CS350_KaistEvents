import type { AuthResponse, DevUser, LoginRequest, RegisterRequest, User } from '../types';
import { api, tokenStorage } from './apiClient';
import { USE_MOCK } from './config';

/**
 * 인증 서비스 인터페이스.
 * 화면 코드는 이 인터페이스만 사용하므로, 백엔드 연결 시 구현체만 바꾸면 됩니다.
 */
export interface AuthService {
  login(req: LoginRequest & { devUserId?: string }): Promise<AuthResponse>;
  devUsers(): Promise<DevUser[]>;
  register(req: RegisterRequest): Promise<{ message: string }>;
  verifyEmail(email: string, code: string): Promise<void>;
  me(): Promise<User | null>;
  logout(): Promise<void>;
}

// ---------------- Mock 구현 (현재) ----------------
const USER_KEY = 'kaist-events:mock-user';

const mockAuthService: AuthService = {
  async login({ devUserId }) {
    if (!devUserId) throw new Error('Choose a development sample user.');
    const response = await api<AuthResponse>('/dev/identity', {
      method: 'POST',
      body: JSON.stringify({ userId: devUserId }),
    });
    tokenStorage.set(response.token);
    localStorage.setItem(USER_KEY, JSON.stringify(response.user));
    return response;
  },
  async devUsers() {
    const response = await api<{ users: DevUser[] }>('/dev/users');
    return response.users;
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
    if (!tokenStorage.get()) return null;
    try {
      const user = await api<User>('/dev/me');
      localStorage.setItem(USER_KEY, JSON.stringify(user));
      return user;
    } catch {
      tokenStorage.clear();
      localStorage.removeItem(USER_KEY);
      return null;
    }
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
  devUsers: async () => {
    const response = await api<{ users: DevUser[] }>('/dev/users');
    return response.users;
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
