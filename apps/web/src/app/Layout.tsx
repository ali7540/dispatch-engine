// Shared page frame: header with the role's navigation and a sign-out button.
import { useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router';
import { CopilotPanel } from '../features/ops/copilot/CopilotPanel.tsx';
import type { Role } from '@de/shared';
import { logout } from '../lib/auth.ts';
import { useAuth } from '../lib/auth-store.ts';

const NAV: Record<Role, { to: string; label: string }[]> = {
  customer: [
    { to: '/customer', label: 'Restaurants' },
    { to: '/customer/orders', label: 'My orders' },
  ],
  restaurant: [
    { to: '/restaurant', label: 'Orders' },
    { to: '/restaurant/menu', label: 'Menu' },
  ],
  rider: [
    { to: '/rider', label: 'Shift' },
    { to: '/rider/earnings', label: 'Earnings' },
  ],
  ops: [
    { to: '/ops', label: 'Live map' },
    { to: '/ops/orders', label: 'Orders' },
    { to: '/ops/analytics', label: 'Analytics' },
    { to: '/ops/alerts', label: 'Alerts' },
    { to: '/ops/config', label: 'Config' },
    { to: '/ops/audit', label: 'Audit' },
  ],
};

export function Layout({ role }: { role: Role }) {
  const { session } = useAuth();
  const navigate = useNavigate();
  const narrow = role === 'rider'; // rider app is mobile-first
  const [copilotOpen, setCopilotOpen] = useState(false);

  return (
    <div className="flex min-h-full flex-col">
      <header className="border-b border-line bg-surface">
        <div className={`mx-auto flex items-center gap-4 px-4 py-3 ${narrow ? 'max-w-md' : 'max-w-6xl'}`}>
          <span className="font-semibold text-brand-700">Dispatch</span>
          <nav aria-label="Main" className="flex gap-1">
            {NAV[role].map((n) => (
              <NavLink
                key={n.to}
                to={n.to}
                end
                className={({ isActive }) =>
                  `rounded-md px-3 py-1.5 text-sm ${isActive ? 'bg-brand-50 font-medium text-brand-700' : 'text-muted hover:bg-canvas'}`
                }
              >
                {n.label}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-3 text-sm">
            {role === 'ops' && (
              <button
                type="button"
                className="rounded-md bg-brand-50 px-3 py-1.5 font-medium text-brand-700 hover:bg-brand-100"
                onClick={() => setCopilotOpen(true)}
              >
                Copilot
              </button>
            )}
            <span className="hidden text-muted sm:inline">{session?.user.name}</span>
            <button
              type="button"
              className="rounded-md px-3 py-1.5 text-muted hover:bg-canvas"
              onClick={async () => {
                await logout();
                navigate('/login', { replace: true });
              }}
            >
              Sign out
            </button>
          </div>
        </div>
      </header>
      <main className={`mx-auto w-full flex-1 px-4 py-6 ${narrow ? 'max-w-md' : 'max-w-6xl'}`}>
        <Outlet />
      </main>
      {role === 'ops' && <CopilotPanel open={copilotOpen} onClose={() => setCopilotOpen(false)} />}
    </div>
  );
}
