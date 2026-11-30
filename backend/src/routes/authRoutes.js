import { Router } from 'express';
import { ah } from '../lib/errors.js';
import { clearSessionCookie, requireAuth, setSessionCookie } from '../middleware/auth.js';
import * as auth from '../services/authService.js';
import { deleteOwnAccount, getMe, updateMe } from '../services/accountService.js';

export const authRoutes = Router();

// ---- signup: name + email -> code -> password + consent (REQ-AUTH-01..08)
authRoutes.post('/signup/request-code', ah(async (req, res) => {
  res.json(await auth.requestSignupCode(req.body));
}));
authRoutes.post('/signup/verify-code', ah(async (req, res) => {
  res.json(await auth.verifySignupCode(req.body));
}));
authRoutes.post('/signup/complete', ah(async (req, res) => {
  const { userId, token } = await auth.completeSignup(req.body);
  setSessionCookie(res, token);
  res.status(201).json({ user: await getMe(userId) });
}));

// ---- login / logout (REQ-AUTH-09..12, 14)
authRoutes.post('/login', ah(async (req, res) => {
  const { userId, token } = await auth.login(req.body, req.ip);
  setSessionCookie(res, token);
  res.json({ user: await getMe(userId) });
}));
authRoutes.post('/logout', ah(async (req, res) => {
  if (req.session) await auth.deleteSession(req.session.tokenHash);
  clearSessionCookie(res);
  res.json({ ok: true });
}));

// ---- recovery (REQ-AUTH-11, 13)
authRoutes.post('/recovery/request-code', ah(async (req, res) => {
  res.json(await auth.requestRecovery(req.body));
}));
authRoutes.post('/recovery/reset', ah(async (req, res) => {
  res.json(await auth.resetPassword(req.body));
}));

// ---- authenticated
authRoutes.get('/me', requireAuth, ah(async (req, res) => {
  res.json(await getMe(req.user.id));
}));
authRoutes.patch('/me', requireAuth, ah(async (req, res) => {
  res.json(await updateMe(req.user, req.body));
}));
// account deletion: { password, confirm: true } -> anonymized soft delete, session cleared
authRoutes.delete('/me', requireAuth, ah(async (req, res) => {
  const result = await deleteOwnAccount(req.user, req.body);
  clearSessionCookie(res);
  res.json(result);
}));
authRoutes.post('/password', requireAuth, ah(async (req, res) => {
  res.json(await auth.changePassword(req.user, req.session, req.body));
}));
authRoutes.post('/reauth', requireAuth, ah(async (req, res) => {
  res.json(await auth.reauthenticate(req.user, req.session, req.body));
}));
