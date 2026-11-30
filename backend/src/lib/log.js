import { RUNTIME_MODE } from '../config.js';

/**
 * Structured JSON logs with timestamps and correlation ids (REQ-QUAL-10).
 * Never pass passwords, codes, session tokens, credentials or form answers (REQ-SEC-03).
 */
export function log(level, message, fields = {}) {
  if (RUNTIME_MODE === 'test' && level === 'info' && !process.env.LOG_TESTS) return;
  const line = JSON.stringify({ ts: new Date().toISOString(), level, msg: message, ...fields });
  if (level === 'error' || level === 'warn') console.error(line);
  else console.log(line);
}
