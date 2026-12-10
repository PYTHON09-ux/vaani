import { useEffect, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import AuthLayout from '../layouts/AuthLayout.jsx';
import { Button } from '../components/common/ui.jsx';
import { requestOtp, verifyOtp } from '../features/auth/authSlice.js';

const LENGTH = 6;
const secondsLeft = (iso) => Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 1000));

export default function OtpPage() {
  const pending = useSelector((s) => s.auth.pending);
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [cooldown, setCooldown] = useState(() => (pending ? secondsLeft(pending.resendAvailableAt) : 0));

  useEffect(() => {
    if (!pending) return undefined;
    setCooldown(secondsLeft(pending.resendAvailableAt));
    const id = setInterval(() => setCooldown(secondsLeft(pending.resendAvailableAt)), 1000);
    return () => clearInterval(id);
  }, [pending]);

  if (!pending) return <Navigate to="/login" replace />;

  const submit = async (value) => {
    setBusy(true); setError('');
    const r = await dispatch(verifyOtp({ challengeId: pending.challengeId, code: value }));
    setBusy(false);
    if (verifyOtp.fulfilled.match(r)) navigate(r.payload.needsProfile ? '/setup' : '/app', { replace: true });
    else { setError(r.payload?.message || 'Could not verify the code.'); setCode(''); }
  };

  const onChange = (e) => {
    const v = e.target.value.replace(/\D/g, '').slice(0, LENGTH);
    setCode(v);
    if (v.length === LENGTH && !busy) submit(v);
  };

  const resend = async () => {
    setError('');
    const r = await dispatch(requestOtp(pending.email));
    if (requestOtp.rejected.match(r)) setError(r.payload?.message || 'Could not resend the code.');
    else setCode('');
  };

  return (
    <AuthLayout title="Check your email" subtitle={`We sent a ${LENGTH}-digit code to ${pending.email}. It expires in 5 minutes.`}>
      <form onSubmit={(e) => { e.preventDefault(); if (code.length === LENGTH) submit(code); }} className="space-y-4">
        <label htmlFor="otp" className="sr-only">Verification code</label>
        <input id="otp" value={code} onChange={onChange} inputMode="numeric" autoComplete="one-time-code" autoFocus maxLength={LENGTH} placeholder="••••••"
          aria-invalid={!!error} aria-describedby={error ? 'otp-err' : undefined}
          className="w-full rounded-xl border border-line bg-surface px-4 py-4 text-center font-mono text-3xl tracking-[0.5em] outline-none focus:border-brand" />
        {error && <p id="otp-err" role="alert" className="text-sm text-danger">{error}</p>}
        <Button type="submit" loading={busy} disabled={code.length !== LENGTH} className="w-full">Verify and continue</Button>
      </form>
      <div className="mt-6 flex items-center justify-between text-sm">
        <Link to="/login" className="text-muted underline">Use a different email</Link>
        <button type="button" onClick={resend} disabled={cooldown > 0} className="font-medium text-brand disabled:text-muted">
          {cooldown > 0 ? `Resend in ${cooldown}s` : 'Resend code'}
        </button>
      </div>
    </AuthLayout>
  );
}
