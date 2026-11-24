/**
 * true 이면 mock 서비스 사용 (아무 값이나 입력해도 로그인).
 * 백엔드가 준비되면 .env 에 VITE_USE_MOCK=false 를 넣으면 실제 API 를 호출합니다.
 */
export const USE_MOCK = import.meta.env.VITE_USE_MOCK !== 'false';

export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? '/api';

/** KAIST 메일 도메인 검사 */
export const isKaistEmail = (email: string) => /@kaist\.ac\.kr$/i.test(email.trim());
