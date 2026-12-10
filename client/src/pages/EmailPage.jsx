import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useDispatch } from 'react-redux';
import { useNavigate } from 'react-router-dom';
import AuthLayout from '../layouts/AuthLayout.jsx';
import { Button, Field } from '../components/common/ui.jsx';
import { requestOtp } from '../features/auth/authSlice.js';

const schema = z.object({ email: z.string().trim().toLowerCase().email('Enter a valid email address') });

export default function EmailPage() {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const [serverError, setServerError] = useState('');
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm({ resolver: zodResolver(schema) });

  const onSubmit = async ({ email }) => {
    setServerError('');
    const r = await dispatch(requestOtp(email));
    if (requestOtp.fulfilled.match(r)) navigate('/verify');
    else setServerError(r.payload?.message || 'Something went wrong. Try again.');
  };

  return (
    <AuthLayout title="What's your email?" subtitle="We'll send a six-digit code. New here? This creates your account.">
      <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
        <Field id="email" label="Email address" type="email" inputMode="email" autoComplete="email" autoFocus placeholder="you@example.com" error={errors.email?.message} {...register('email')} />
        {serverError && <p role="alert" className="text-sm text-danger">{serverError}</p>}
        <Button type="submit" loading={isSubmitting} className="w-full">Send code</Button>
        <p className="text-xs text-muted">Your email stays private. By continuing you agree to our privacy notice.</p>
      </form>
    </AuthLayout>
  );
}
