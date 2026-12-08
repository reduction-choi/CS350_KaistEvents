import express from 'express';
import cors from 'cors';
import { randomUUID } from 'node:crypto';
import { FORCE_HTTPS, FRONTEND_ORIGIN, IS_PRODUCTION } from './config.js';
import { HttpError } from './lib/errors.js';
import { containsNul } from './lib/validate.js';
import { log } from './lib/log.js';
import { csrfGuard, loadSession, requireAuth } from './middleware/auth.js';
import { authRoutes } from './routes/authRoutes.js';
import { studentRoutes } from './routes/studentRoutes.js';
import { adminRoutes, organizerRoutes } from './routes/hostRoutes.js';
import { getEmailAdapter } from './services/emailService.js';

/** Builds the Express application (no listening, no timers) – used by server.js and tests. */
export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // HTTPS redirect before any authenticated content (REQ-COM-01)
  if (FORCE_HTTPS) {
    app.use((req, res, next) => {
      if (req.secure) return next();
      return res.redirect(308, `https://${req.get('host')}${req.originalUrl}`);
    });
  }

  // correlation id + structured request log without query strings or bodies (REQ-QUAL-10)
  app.use((req, res, next) => {
    req.id = randomUUID();
    res.set('X-Correlation-Id', req.id);
    const started = Date.now();
    res.on('finish', () => {
      log('info', 'request', {
        correlationId: req.id, method: req.method, path: req.path, status: res.statusCode, ms: Date.now() - started,
      });
    });
    next();
  });

  app.use((_req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('X-Frame-Options', 'DENY');
    res.set('Referrer-Policy', 'same-origin');
    if (IS_PRODUCTION) res.set('Strict-Transport-Security', 'max-age=31536000');
    next();
  });

  app.use(cors({ origin: FRONTEND_ORIGIN, credentials: true }));
  app.use(express.json({ limit: '64kb' }));

  // PostgreSQL text cannot hold U+0000: reject it up front instead of failing with a 500.
  app.use('/api', (req, res, next) => {
    if (/%00/i.test(req.originalUrl) || containsNul(req.body) || containsNul(req.query)) {
      return res.status(400).json({ message: 'Text cannot contain null characters (U+0000).', code: 'INVALID_CHARACTERS' });
    }
    return next();
  });

  // authenticated responses must never be cached by shared caches (REQ-SEC-10, REQ-SOC-17)
  app.use('/api', (_req, res, next) => {
    res.set('Cache-Control', 'no-store, private');
    next();
  });

  app.get('/api/health', (_req, res) => res.json({ ok: true }));

  app.use('/api', csrfGuard, loadSession);
  app.use('/api/auth', authRoutes);

  // development/test only: read messages captured by the email sink
  if (!IS_PRODUCTION) {
    app.get('/api/dev/outbox', (req, res) => {
      const adapter = getEmailAdapter();
      const to = typeof req.query.to === 'string' ? req.query.to.toLowerCase() : null;
      const items = (adapter.outbox ?? []).filter((m) => !to || m.to === to).slice(-50).reverse();
      res.json({ adapter: adapter.name, items });
    });
  }

  app.use('/api/organizer', requireAuth, organizerRoutes);
  app.use('/api/admin', requireAuth, adminRoutes);
  app.use('/api', requireAuth, studentRoutes);

  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'NOT_FOUND', 'Not found.')));

  // eslint-disable-next-line no-unused-vars
  app.use((error, req, res, _next) => {
    if (error instanceof HttpError) {
      return res.status(error.status).json({ message: error.message, code: error.code, ...error.extra });
    }
    if (error?.type === 'entity.parse.failed') {
      return res.status(400).json({ message: 'Malformed JSON body.', code: 'BAD_JSON' });
    }
    if (error?.type === 'entity.too.large') {
      return res.status(413).json({ message: 'Request body too large.', code: 'TOO_LARGE' });
    }
    // client errors raised by Express itself, e.g. a malformed %-escape in the path ("Failed to decode param")
    const clientStatus = Number(error?.status ?? error?.statusCode);
    if (clientStatus >= 400 && clientStatus < 500) {
      return res.status(clientStatus === 400 ? 400 : clientStatus).json({ message: 'Bad request.', code: 'BAD_REQUEST' });
    }
    // dependency unavailable: recoverable error, nothing partially committed (REQ-QUAL-04, REQ-COM-06)
    const unavailable = ['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', 'ECONNRESET', '57P01', '57P03', '53300', '28P01', '28000', '3D000'].includes(error?.code);
    log('error', 'request.failed', { correlationId: req.id, path: req.path, code: error?.code, error: error?.message });
    return res.status(unavailable ? 503 : 500).json({
      message: unavailable ? 'The service is temporarily unavailable. Please retry.' : 'Something went wrong. Please retry.',
      code: unavailable ? 'SERVICE_UNAVAILABLE' : 'INTERNAL_ERROR',
      correlationId: req.id,
    });
  });

  return app;
}
