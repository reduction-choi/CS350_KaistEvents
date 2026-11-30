/**
 * KAIST Events backend entry point.
 *  1. creates tables if needed (src/db/schema.sql)
 *  2. starts the HTTP API
 *  3. starts the background scheduler (lifecycle every 30s, email queue every 10s)
 */
import { createApp } from './app.js';
import { closePool, migrate } from './db/pool.js';
import {
  EMAIL_INTERVAL_MS, LIFECYCLE_INTERVAL_MS, MAIL_FROM, PORT, RUNTIME_MODE, SMTP_URL,
} from './config.js';
import { log } from './lib/log.js';
import { startScheduler } from './services/lifecycleService.js';
import { getEmailAdapter, processDueEmails } from './services/emailService.js';

async function main() {
  await migrate();
  const app = createApp();
  const server = app.listen(PORT, () => {
    log('info', 'server.started', { port: PORT, mode: RUNTIME_MODE, email: getEmailAdapter().name });
    console.log(`KAIST Events backend listening on http://localhost:${PORT} (${RUNTIME_MODE})`);
    console.log(SMTP_URL
      ? `Email: sending via ${new URL(SMTP_URL).host} as ${MAIL_FROM}`
      : 'Email: no SMTP account configured – messages go to the dev outbox (/api/dev/outbox)');
  });
  const stop = startScheduler({
    lifecycleMs: LIFECYCLE_INTERVAL_MS,
    emailMs: EMAIL_INTERVAL_MS,
    processEmails: () => processDueEmails(),
  });
  const shutdown = () => {
    stop();
    server.close(() => closePool().finally(() => process.exit(0)));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((error) => {
  console.error('Failed to start the backend:', error.message);
  console.error('Check DATABASE_URL in backend/src/config.js (or the DATABASE_URL environment variable).');
  process.exit(1);
});
