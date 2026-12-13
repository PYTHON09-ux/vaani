import { createAsyncThunk, createSlice } from '@reduxjs/toolkit';
import { api, toPlainError } from '../../services/api.js';
import { clearLocalData } from '../../utils/localStore.js';
import { unsubscribeLocal } from '../../services/push.js';

const guard = (fn) => async (arg, { rejectWithValue }) => {
  try { return await fn(arg); } catch (e) { return rejectWithValue(toPlainError(e)); }
};

export const bootstrap = createAsyncThunk('auth/bootstrap', async () => {
  try { return (await api('/auth/me')).user; } catch (e) { if (e.status === 401) return null; throw e; }
});
export const requestOtp = createAsyncThunk('auth/requestOtp', guard(async (email) => ({ email, ...(await api('/auth/otp/request', { method: 'POST', body: { email } })) })));
export const verifyOtp = createAsyncThunk('auth/verifyOtp', guard(async ({ challengeId, code }) => api('/auth/otp/verify', { method: 'POST', body: { challengeId, code } })));
export const saveProfile = createAsyncThunk('auth/saveProfile', guard(async (body) => (await api('/users/me/profile', { method: 'PATCH', body })).user));
// Sign-out also wipes unsent drafts/queued messages and this browser's push subscription (shared-device safety).
export const logout = createAsyncThunk('auth/logout', async () => {
  await api('/auth/logout', { method: 'POST' }).catch(() => {});
  await Promise.all([clearLocalData(), unsubscribeLocal()]);
});

const slice = createSlice({
  name: 'auth',
  initialState: { user: null, bootstrapped: false, bootstrapError: false, pending: null },
  reducers: {},
  extraReducers: (b) => {
    b.addCase(bootstrap.fulfilled, (s, a) => { s.user = a.payload; s.bootstrapped = true; })
      .addCase(bootstrap.rejected, (s) => { s.bootstrapped = true; s.bootstrapError = true; })
      .addCase(requestOtp.fulfilled, (s, a) => { s.pending = a.payload; })
      .addCase(verifyOtp.fulfilled, (s, a) => { s.user = a.payload.user; s.pending = null; })
      .addCase(saveProfile.fulfilled, (s, a) => { s.user = a.payload; })
      .addCase(logout.fulfilled, (s) => { s.user = null; s.pending = null; });
  },
});

export default slice.reducer;
