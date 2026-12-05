// Route guards. They only shape the UI — the server checks the role on every request anyway.
import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router';
import type { Role } from '@de/shared';
import { HOME_FOR_ROLE } from '../lib/auth.ts';
import { useAuth } from '../lib/auth-store.ts';
import { LoadingState } from '../components/index.ts';

/** Signed in with the right role → render; signed out → /login; wrong role → that user's own home. */
export function RequireRole({ role, children }: { role: Role; children: ReactNode }) {
  const { session, ready } = useAuth();
  const location = useLocation();
  if (!ready) return <LoadingState label="Restoring your session" />;
  if (!session) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (session.user.role !== role) return <Navigate to={HOME_FOR_ROLE[session.user.role]} replace />;
  return <>{children}</>;
}

/** "/" sends people to their area, or to /login. */
export function HomeRedirect() {
  const { session, ready } = useAuth();
  if (!ready) return <LoadingState />;
  return <Navigate to={session ? HOME_FOR_ROLE[session.user.role] : '/login'} replace />;
}
