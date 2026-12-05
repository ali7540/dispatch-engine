// The signed-in user and access token, kept IN MEMORY ONLY (frontend.md security rule, T23 AC3).
// A page reload loses them on purpose; `bootstrapSession()` gets a new access token from the
// httpOnly refresh cookie. Components read the store with `useAuth()`.
import { useSyncExternalStore } from 'react';
import type { PublicUser } from '@de/shared';

export interface Session {
  user: PublicUser;
  accessToken: string;
}

type Listener = () => void;

let session: Session | null = null;
let ready = false; // true once we know whether a refresh cookie gave us a session
const listeners = new Set<Listener>();

function notify() {
  for (const l of listeners) l();
}

export const authStore = {
  get: (): Session | null => session,
  isReady: (): boolean => ready,
  token: (): string | null => session?.accessToken ?? null,
  set(next: Session) {
    session = next;
    ready = true;
    notify();
  },
  /** New access token after a refresh; the user stays the same. */
  setToken(accessToken: string) {
    if (session) session = { ...session, accessToken };
    notify();
  },
  clear() {
    session = null;
    ready = true;
    notify();
  },
  markReady() {
    ready = true;
    notify();
  },
  subscribe(l: Listener) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};

/** React hook: re-renders when the session changes. */
export function useAuth(): { session: Session | null; ready: boolean } {
  const s = useSyncExternalStore(authStore.subscribe, authStore.get, authStore.get);
  const r = useSyncExternalStore(authStore.subscribe, authStore.isReady, authStore.isReady);
  return { session: s, ready: r };
}
