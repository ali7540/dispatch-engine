import type { ButtonHTMLAttributes } from 'react';

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost';

const VARIANTS: Record<Variant, string> = {
  // brand-700 background: white text needs ≥ 4.5:1 (brand-600 gave 3.55:1 in the Lighthouse audit).
  primary: 'bg-brand-700 text-white hover:bg-brand-800 disabled:bg-brand-100 disabled:text-muted',
  secondary: 'bg-surface text-ink border border-line hover:bg-canvas disabled:text-muted',
  danger: 'bg-red-600 text-white hover:bg-red-700 disabled:bg-red-100 disabled:text-muted',
  ghost: 'text-ink hover:bg-canvas disabled:text-muted',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  /** Shows a busy label and disables the button (prevents double submits). */
  busy?: boolean;
  /** 44px tall: the minimum tap target for the rider app (frontend.md). */
  large?: boolean;
}

export function Button({
  variant = 'primary',
  busy = false,
  large = false,
  className = '',
  children,
  disabled,
  ...rest
}: ButtonProps) {
  return (
    <button
      type="button"
      {...rest}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={`inline-flex items-center justify-center gap-2 rounded-lg px-4 font-medium transition-colors disabled:cursor-not-allowed ${
        large ? 'min-h-11 text-base' : 'min-h-9 text-sm'
      } ${VARIANTS[variant]} ${className}`}
    >
      {busy ? 'Working…' : children}
    </button>
  );
}
