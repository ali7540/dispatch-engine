// /api/v1/auth/* and /api/v1/me — docs/API.md §3.
import { Router, type Response } from 'express';
import { LoginRequest, RegisterRequest } from '@de/shared';
import type { AppDeps } from '../../deps.ts';
import { parseBody } from '../../lib/http.ts';
import { LIMITS, enforceLimit } from '../../lib/rate-limit.ts';
import { currentUser, requireAuth } from './middleware.ts';
import { createAuthService, type Session } from './service.ts';
import { REFRESH_COOKIE, REFRESH_COOKIE_PATH } from './tokens.ts';

export function authRoutes(deps: AppDeps): Router {
  const r = Router();
  const auth = createAuthService(deps);

  const setRefreshCookie = (res: Response, s: Session) =>
    res.cookie(REFRESH_COOKIE, s.refreshToken, {
      httpOnly: true,
      secure: deps.settings.cookieSecure,
      sameSite: 'lax',
      path: REFRESH_COOKIE_PATH,
      expires: s.refreshExpiresAt,
    });
  const clearRefreshCookie = (res: Response) => res.clearCookie(REFRESH_COOKIE, { path: REFRESH_COOKIE_PATH });
  const ip = (req: { ip?: string | undefined }) => req.ip ?? 'unknown';

  r.post('/auth/register', async (req, res) => {
    await enforceLimit(deps.redis, deps.clock, LIMITS.registerPerIp, ip(req));
    const body = parseBody(RegisterRequest, req);
    const s = await auth.register(body, req.header('user-agent') ?? null);
    setRefreshCookie(res, s).status(201).json({ user: s.user, accessToken: s.accessToken });
  });

  r.post('/auth/login', async (req, res) => {
    const body = parseBody(LoginRequest, req);
    await enforceLimit(deps.redis, deps.clock, LIMITS.loginPerIp, ip(req));
    await enforceLimit(deps.redis, deps.clock, LIMITS.loginPerEmail, body.email.toLowerCase());
    const s = await auth.login(body, req.header('user-agent') ?? null);
    setRefreshCookie(res, s).json({ user: s.user, accessToken: s.accessToken });
  });

  r.post('/auth/refresh', async (req, res) => {
    try {
      const s = await auth.refresh(
        req.cookies?.[REFRESH_COOKIE] as string | undefined,
        req.header('user-agent') ?? null,
      );
      setRefreshCookie(res, s).json({ accessToken: s.accessToken });
    } catch (err) {
      clearRefreshCookie(res);
      throw err;
    }
  });

  r.post('/auth/logout', requireAuth(deps), async (req, res) => {
    await auth.logout(currentUser(req).sessionId);
    clearRefreshCookie(res).status(204).end();
  });

  r.get('/me', requireAuth(deps), async (req, res) => {
    res.json({ user: await auth.me(currentUser(req).id) });
  });

  return r;
}
