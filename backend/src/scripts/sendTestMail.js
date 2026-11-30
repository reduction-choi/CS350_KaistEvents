/**
 * Sends one test email with the configured SMTP account to check delivery.
 *
 *   npm run mail:test -- you@kaist.ac.kr
 */
import { MAIL_FROM, SMTP_URL } from '../config.js';
import { createSmtpAdapter } from '../services/emailService.js';

const to = (process.argv[2] ?? '').trim();

async function run() {
  if (!to.includes('@')) throw new Error('Usage: npm run mail:test -- you@kaist.ac.kr');
  if (!SMTP_URL) {
    throw new Error('No SMTP account configured. Add SMTP_USER and SMTP_PASSWORD to backend/.env (see README 1-4).');
  }
  const host = new URL(SMTP_URL).host;
  console.log(`Sending a test email via ${host} from ${MAIL_FROM} to ${to} ...`);
  const { messageId } = await createSmtpAdapter(SMTP_URL).send({
    to,
    subject: 'KAIST Events test email',
    text: 'If you can read this, KAIST Events can send verification codes to this address.',
  });
  console.log(`Accepted by the mail server (message id ${messageId}). Check the inbox and the spam folder.`);
}

run().catch((error) => {
  const hint = /Invalid login|535|534|auth/i.test(error.message)
    ? '\nHint: the login was rejected. For Gmail use a 16-character App Password (2-Step Verification must be on), not the normal password.'
    : '';
  console.error(`Sending failed: ${error.message}${hint}`);
  process.exitCode = 1;
});
