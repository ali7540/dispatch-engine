// Sign in. Demo accounts (from `make seed`) can be filled with one click; the password is SEED_PASSWORD.
import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { Button } from '../../components/index.ts';
import { ApiError } from '../../lib/api-client.ts';
import { HOME_FOR_ROLE, login } from '../../lib/auth.ts';

const DEMO = [
  { label: 'Customer', email: 'customer1@demo.local' },
  { label: 'Restaurant', email: 'restaurant1@demo.local' },
  { label: 'Rider', email: 'rider1@demo.local' },
  { label: 'Ops', email: 'ops1@demo.local' },
];

export function LoginPage() {
  const navigate = useNavigate();
  const from = (useLocation().state as { from?: string } | null)?.from;
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { user } = await login({ email, password });
      const home = HOME_FOR_ROLE[user.role];
      navigate(from?.startsWith(home) ? from : home, { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not reach the server');
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthCard title="Sign in">
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <Field label="Email" type="email" autoComplete="email" value={email} onChange={setEmail} />
        <Field
          label="Password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={setPassword}
        />
        {error && (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        )}
        <Button type="submit" busy={busy} large>
          Sign in
        </Button>
      </form>
      <div className="mt-6 border-t border-line pt-4">
        <p className="mb-2 text-sm text-muted">Demo accounts (password: your SEED_PASSWORD)</p>
        <div className="flex flex-wrap gap-2">
          {DEMO.map((d) => (
            <Button key={d.email} variant="secondary" onClick={() => setEmail(d.email)}>
              {d.label}
            </Button>
          ))}
        </div>
      </div>
      <p className="mt-6 text-sm text-muted">
        New customer?{' '}
        <Link to="/register" className="font-medium text-brand-700 underline">
          Create an account
        </Link>
      </p>
    </AuthCard>
  );
}

export function AuthCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="flex min-h-full items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-2xl border border-line bg-surface p-6 shadow-sm">
        <p className="mb-1 font-semibold text-brand-700">Dispatch Engine</p>
        <h1 className="mb-6 text-2xl font-semibold">{title}</h1>
        {children}
      </div>
    </main>
  );
}

export function Field({
  label,
  value,
  onChange,
  type = 'text',
  autoComplete,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  autoComplete?: string;
}) {
  return (
    <label className="flex flex-col gap-1 text-sm font-medium">
      {label}
      <input
        type={type}
        value={value}
        autoComplete={autoComplete}
        onChange={(e) => onChange(e.target.value)}
        required
        className="min-h-11 rounded-lg border border-line bg-surface px-3 text-base font-normal"
      />
    </label>
  );
}
