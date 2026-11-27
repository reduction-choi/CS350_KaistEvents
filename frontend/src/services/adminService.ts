import { api } from './apiClient';

export const adminService = {
  /** 백엔드의 connect_portal 호출 */
  connectPortal: () =>
    api<{ message: string }>('/admin/connect-portal', { method: 'POST' }),
};
