import { forwardRef } from 'react';
import { useTheme } from '../../hooks/useTheme.js';
import { useMediaUrl } from '../../hooks/useMediaUrl.js';

export function Logo({ className = '' }) {
  // Wordmark: serif display face; the marigold dot is the app's single recurring accent.
  return (
    <span className={`font-display text-2xl font-semibold tracking-tight text-ink ${className}`}>
      Vaani<span className="text-marigold">.</span>
    </span>
  );
}

export function Spinner({ className = 'h-4 w-4' }) {
  return <span role="status" aria-label="Loading" className={`inline-block animate-spin rounded-full border-2 border-current border-t-transparent ${className}`} />;
}

const VARIANTS = {
  primary: 'bg-brand text-brand-ink hover:opacity-90',
  ghost: 'border border-line text-ink hover:bg-bg',
  danger: 'border border-danger text-danger hover:bg-bg',
};

export function Button({ variant = 'primary', loading = false, className = '', children, ...props }) {
  return (
    <button
      {...props}
      disabled={loading || props.disabled}
      className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-5 text-sm font-semibold transition disabled:opacity-60 ${VARIANTS[variant]} ${className}`}
    >
      {loading && <Spinner />}
      {children}
    </button>
  );
}

export const Field = forwardRef(function Field({ label, error, hint, id, className = '', ...props }, ref) {
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium">{label}</label>
      <input
        ref={ref}
        id={id}
        aria-invalid={!!error}
        aria-describedby={error ? `${id}-err` : hint ? `${id}-hint` : undefined}
        className="min-h-11 w-full rounded-xl border border-line bg-surface px-4 text-base outline-none focus:border-brand"
        {...props}
      />
      {error ? <p id={`${id}-err`} role="alert" className="mt-1.5 text-sm text-danger">{error}</p>
        : hint ? <p id={`${id}-hint`} className="mt-1.5 text-sm text-muted">{hint}</p> : null}
    </div>
  );
});

export function ThemeToggle({ className = '' }) {
  const { dark, toggle } = useTheme();
  return (
    <button type="button" onClick={toggle} aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'} className={`rounded-xl border border-line px-3 py-2 text-sm hover:bg-bg ${className}`}>
      {dark ? 'Light' : 'Dark'}
    </button>
  );
}

export function Avatar({ name = '?', size = 'h-10 w-10', mediaId = null }) {
  const { url } = useMediaUrl(mediaId);
  if (url) return <img src={url} alt="" className={`${size} shrink-0 rounded-full object-cover`} />;
  return (
    <span aria-hidden className={`${size} grid shrink-0 place-items-center rounded-full bg-brand font-semibold text-brand-ink`}>
      {name.trim().charAt(0).toUpperCase() || '?'}
    </span>
  );
}
