import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useDispatch, useSelector } from 'react-redux';
import { Avatar, Button, Field } from '../components/common/ui.jsx';
import { saveProfile } from '../features/auth/authSlice.js';

const schema = z.object({ displayName: z.string().trim().min(1, 'Enter a name').max(50), about: z.string().trim().max(140).optional() });

export default function ProfilePage() {
  const user = useSelector((s) => s.auth.user);
  const dispatch = useDispatch();
  const [msg, setMsg] = useState({ type: '', text: '' });
  const { register, handleSubmit, formState: { errors, isSubmitting, isDirty }, reset } = useForm({
    resolver: zodResolver(schema),
    defaultValues: { displayName: user.displayName || '', about: user.about || '' },
  });

  const onSubmit = async (v) => {
    const r = await dispatch(saveProfile(v));
    if (saveProfile.fulfilled.match(r)) { reset(v); setMsg({ type: 'ok', text: 'Profile saved' }); }
    else setMsg({ type: 'err', text: r.payload?.message || 'Could not save your profile.' });
  };

  return (
    <div className="mx-auto max-w-lg p-6">
      <h1 className="font-display text-2xl font-semibold">Profile</h1>
      <div className="mt-6 flex items-center gap-4">
        <Avatar name={user.displayName} size="h-16 w-16 text-2xl" />
        <div><p className="font-semibold">@{user.username}</p><p className="text-sm text-muted">{user.email} · visible only to you</p></div>
      </div>
      <form onSubmit={handleSubmit(onSubmit)} noValidate className="mt-8 space-y-4">
        <Field id="displayName" label="Display name" error={errors.displayName?.message} {...register('displayName')} />
        <Field id="about" label="About" error={errors.about?.message} {...register('about')} />
        <div aria-live="polite" className={`text-sm ${msg.type === 'err' ? 'text-danger' : 'text-muted'}`}>{msg.text}</div>
        <Button type="submit" loading={isSubmitting} disabled={!isDirty}>Save changes</Button>
      </form>
    </div>
  );
}
