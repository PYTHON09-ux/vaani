import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useDispatch } from 'react-redux';
import { useNavigate } from 'react-router-dom';
import AuthLayout from '../layouts/AuthLayout.jsx';
import { Button, Field } from '../components/common/ui.jsx';
import { saveProfile } from '../features/auth/authSlice.js';
import { api } from '../services/api.js';

const schema = z.object({
  username: z.string().trim().toLowerCase().regex(/^[a-z0-9_]{3,24}$/, 'Use 3–24 letters, numbers or underscores'),
  displayName: z.string().trim().min(1, 'Enter a name').max(50),
  about: z.string().trim().max(140).optional(),
});

export default function ProfileSetup() {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const [serverError, setServerError] = useState('');
  const [avail, setAvail] = useState(null); // { available, reason }
  const { register, handleSubmit, watch, setError, formState: { errors, isSubmitting } } = useForm({ resolver: zodResolver(schema) });

  const username = (watch('username') || '').trim().toLowerCase();
  useEffect(() => {
    setAvail(null);
    if (!/^[a-z0-9_]{3,24}$/.test(username)) return undefined;
    const id = setTimeout(() => {
      api(`/users/username-available?username=${encodeURIComponent(username)}`).then(setAvail).catch(() => setAvail(null));
    }, 400);
    return () => clearTimeout(id);
  }, [username]);

  const onSubmit = async (values) => {
    setServerError('');
    const r = await dispatch(saveProfile(values));
    if (saveProfile.fulfilled.match(r)) return navigate('/app', { replace: true });
    const p = r.payload;
    if (p?.code === 'USERNAME_TAKEN') setError('username', { message: p.message });
    else setServerError(p?.message || 'Could not save your profile.');
    return undefined;
  };

  const hint = avail ? (avail.available ? `@${username} is available` : avail.reason) : 'This is how people find you. It can’t be changed later.';

  return (
    <AuthLayout title="Set up your profile" subtitle="Pick a username and the name people will see.">
      <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
        <Field id="username" label="Username" autoCapitalize="none" autoComplete="off" spellCheck={false} placeholder="ravi_k"
          error={errors.username?.message || (avail && !avail.available ? avail.reason : undefined)} hint={hint} {...register('username')} />
        <Field id="displayName" label="Display name" autoComplete="name" placeholder="Ravi Kulkarni" error={errors.displayName?.message} {...register('displayName')} />
        <Field id="about" label="About (optional)" placeholder="Hey there! I'm on Vaani." error={errors.about?.message} {...register('about')} />
        <p className="text-xs text-muted">You can add a profile photo from your Profile page after setup.</p>
        {serverError && <p role="alert" className="text-sm text-danger">{serverError}</p>}
        <Button type="submit" loading={isSubmitting} className="w-full">Finish setup</Button>
      </form>
    </AuthLayout>
  );
}
