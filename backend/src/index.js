import express from 'express';
import cors from 'cors';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createSampleStore, updateCompletedSnapshots } from './myEventsStore.js';
import {
  changeVisibility,
  getHistoricalEnrollment,
  getMyEventDetail,
  listMyEvents,
} from './myEventsService.js';

const PORT = process.env.PORT ?? 4000;
const PYTHON = process.env.PYTHON ?? 'python';
const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const PAGE_NUMBER = /^[1-9]\d{0,8}$/;
const RECORD_ID = /^[a-zA-Z0-9._:-]{1,100}$/;

/** connection.py 의 connect_KAIST() 를 파이썬 프로세스로 실행 */
function runConnectKAIST() {
  return new Promise((resolve, reject) => {
    execFile(
      PYTHON,
      ['-c', 'import connection; connection.connect_KAIST()'],
      { cwd: SRC_DIR, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } },
      (err, stdout, stderr) => {
        if (stdout) console.log(stdout);
        if (err) return reject(new Error(stderr || err.message));
        resolve(stdout);
      },
    );
  });
}

function getRuntimeMode(value) {
  return value === 'development' || value === 'test' ? value : 'production';
}

function noStore(_req, res, next) {
  res.set('Cache-Control', 'no-store, private');
  res.set('Pragma', 'no-cache');
  next();
}

function sendMissing(res) {
  res.status(404).json({ message: 'Record not found.' });
}

export function createApp(options = {}) {
  const store = options.store ?? createSampleStore();
  const now = options.now ?? (() => new Date());
  const env = Object.prototype.hasOwnProperty.call(options, 'env') ? options.env : process.env.NODE_ENV;
  const scheduleSnapshots = options.scheduleSnapshots ?? true;
  const app = express();
  const runtimeMode = getRuntimeMode(env);
  const sessions = new Map();

  app.use(cors());
  app.use('/api/my-events', noStore);
  app.use('/api/history/enrollments', noStore);
  app.use(express.json({ limit: '16kb' }));
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/admin/connect-portal', async (_req, res) => {
    try {
      await runConnectKAIST();
      res.json({ message: '포탈 연동 요청을 처리했습니다.' });
    } catch (err) {
      console.error(err);
      res.status(500).json({ message: '포탈 연동 중 오류가 발생했습니다.' });
    }
  });

  app.get('/api/dev/users', noStore, (req, res) => {
    if (runtimeMode === 'production') return sendMissing(res);
    res.json({
      users: store.users.map((user) => ({
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        accountStatus: user.accountStatus,
      })),
    });
  });

  app.post('/api/dev/identity', noStore, (req, res) => {
    if (runtimeMode === 'production') return sendMissing(res);
    const userId = req.body?.userId;
    if (typeof userId !== 'string' || !RECORD_ID.test(userId)) {
      return res.status(400).json({ message: 'Choose a valid sample user.' });
    }
    const user = store.users.find((entry) => entry.id === userId);
    if (!user) return sendMissing(res);
    if (user.accountStatus !== 'ACTIVE') {
      return res.status(403).json({ message: 'This account is suspended.' });
    }

    const token = randomUUID();
    sessions.set(token, user.id);
    return res.json({
      token,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role === 'ADMIN'
          ? 'admin'
          : store.organizerAssignments.some((assignment) =>
            assignment.userId === user.id && assignment.status === 'ACTIVE')
            ? 'registrant'
            : 'general',
        approvalStatus: 'approved',
        organization: store.organizerAssignments
          .filter((assignment) => assignment.userId === user.id && assignment.status === 'ACTIVE')
          .map((assignment) => store.organizations.find(({ id }) => id === assignment.organizationId)?.name)
          .filter(Boolean)
          .join(', ') || undefined,
      },
    });
  });

  app.get('/api/dev/me', noStore, (req, res) => {
    if (runtimeMode === 'production') return sendMissing(res);
    const token = bearerToken(req);
    const userId = token ? sessions.get(token) : undefined;
    const user = store.users.find((entry) => entry.id === userId);
    if (!user || user.accountStatus !== 'ACTIVE') return res.status(401).json({ message: 'Authentication required.' });
    const activeAssignments = store.organizerAssignments.filter((assignment) =>
      assignment.userId === user.id && assignment.status === 'ACTIVE');
    res.json({
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role === 'ADMIN' ? 'admin' : activeAssignments.length > 0 ? 'registrant' : 'general',
      approvalStatus: 'approved',
      organization: activeAssignments
        .map((assignment) => store.organizations.find(({ id }) => id === assignment.organizationId)?.name)
        .filter(Boolean)
        .join(', ') || undefined,
    });
  });

  app.use('/api/my-events', noStore, (req, res, next) => {
    const user = authenticate(req, res, { runtimeMode, sessions, store });
    if (user) {
      req.currentUser = user;
      next();
    }
  });

  app.get('/api/my-events', (req, res) => {
    const tab = req.query.tab ?? 'upcoming';
    const pageValue = req.query.page ?? '1';
    if (typeof tab !== 'string' || typeof pageValue !== 'string' || !PAGE_NUMBER.test(pageValue)) {
      return res.status(400).json({ message: 'Invalid tab or page.' });
    }
    try {
      return res.json(listMyEvents(store, req.currentUser.id, tab, Number(pageValue), now()));
    } catch (error) {
      if (error instanceof TypeError) return res.status(400).json({ message: 'Invalid tab or page.' });
      throw error;
    }
  });

  app.get('/api/my-events/:enrollmentId', (req, res) => {
    if (!RECORD_ID.test(req.params.enrollmentId)) return sendMissing(res);
    const detail = getMyEventDetail(store, req.currentUser.id, req.params.enrollmentId, now());
    if (!detail) return sendMissing(res);
    return res.json(detail);
  });

  app.patch('/api/my-events/:enrollmentId/visibility', (req, res) => {
    if (!RECORD_ID.test(req.params.enrollmentId)) return sendMissing(res);
    if (
      !req.body
      || Object.keys(req.body).length !== 1
      || !Object.prototype.hasOwnProperty.call(req.body, 'visibility')
    ) {
      return res.status(400).json({ message: 'Provide only a visibility value.' });
    }
    const result = changeVisibility(
      store,
      req.currentUser.id,
      req.params.enrollmentId,
      req.body.visibility,
      now(),
    );
    if (result.kind === 'not-found') return sendMissing(res);
    if (result.kind === 'invalid') return res.status(400).json({ message: 'Invalid visibility value.' });
    if (result.kind === 'not-editable') {
      return res.status(409).json({ message: 'This enrollment can no longer be changed.' });
    }
    return res.json(result.detail);
  });

  app.use('/api/history/enrollments/:enrollmentId', noStore, (req, res, next) => {
    const user = authenticate(req, res, { runtimeMode, sessions, store });
    if (user) {
      req.currentUser = user;
      next();
    }
  });

  app.get('/api/history/enrollments/:enrollmentId', (req, res) => {
    if (!RECORD_ID.test(req.params.enrollmentId)) return sendMissing(res);
    const detail = getHistoricalEnrollment(store, req.currentUser, req.params.enrollmentId, now());
    if (!detail) return sendMissing(res);
    return res.json(detail);
  });

  app.locals.store = store;
  app.locals.sessions = sessions;
  app.locals.runtimeMode = runtimeMode;
  app.locals.updateCompletedSnapshots = () => updateCompletedSnapshots(store, now());
  app.locals.closeSnapshotTimer = () => {
    if (app.locals.snapshotTimer) clearInterval(app.locals.snapshotTimer);
  };

  updateCompletedSnapshots(store, now());
  if (scheduleSnapshots) {
    app.locals.snapshotTimer = setInterval(() => {
      try {
        updateCompletedSnapshots(store, now());
      } catch (error) {
        console.error('Unable to update completed event snapshots.', error);
      }
    }, 60_000);
    app.locals.snapshotTimer.unref?.();
  }
  return app;
}

function bearerToken(req) {
  const value = req.get('authorization');
  if (!value) return null;
  const match = /^Bearer ([a-f0-9-]{36})$/i.exec(value);
  return match?.[1] ?? null;
}

function authenticate(req, res, { runtimeMode, sessions, store }) {
  if (runtimeMode === 'production') {
    res.status(401).json({ message: 'Authentication required.' });
    return null;
  }
  const token = bearerToken(req);
  const userId = token ? sessions.get(token) : undefined;
  const user = store.users.find((entry) => entry.id === userId);
  if (!user) {
    res.status(401).json({ message: 'Authentication required.' });
    return null;
  }
  if (user.accountStatus !== 'ACTIVE') {
    res.status(403).json({ message: 'This account is suspended.' });
    return null;
  }
  return user;
}

const app = createApp();

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  app.listen(PORT, () => {
    console.log(`Backend listening on http://localhost:${PORT}`);
  });
}

export default app;
