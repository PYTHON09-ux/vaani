import { useEffect } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { bootstrap } from './features/auth/authSlice.js';
import { startRealtime } from './features/chat/realtime.js';
import { resyncPush } from './services/push.js';
import { store } from './store/index.js';
import JoinPage from './pages/JoinPage.jsx';
import ChatsLayout from './pages/ChatsLayout.jsx';
import ChatView from './components/chat/ChatView.jsx';
import { Spinner } from './components/common/ui.jsx';
import AppShell from './layouts/AppShell.jsx';
import Welcome from './pages/Welcome.jsx';
import EmailPage from './pages/EmailPage.jsx';
import OtpPage from './pages/OtpPage.jsx';
import ProfileSetup from './pages/ProfileSetup.jsx';
import ChatsHome from './pages/ChatsHome.jsx';
import ProfilePage from './pages/ProfilePage.jsx';
import SettingsPage from './pages/SettingsPage.jsx';
import NotificationsPage from './pages/NotificationsPage.jsx';
import DiagnosticsPage from './pages/DiagnosticsPage.jsx';
import CallsPage from './pages/CallsPage.jsx';
import DevicesPage from './pages/DevicesPage.jsx';

// Where should a signed-in user land? Incomplete profiles must finish setup first.
const home = (user) => (user.status === 'pending_profile' ? '/setup' : '/app');

function Public({ children }) {
  const user = useSelector((s) => s.auth.user);
  return user ? <Navigate to={home(user)} replace /> : children;
}

function Private({ children, setup = false }) {
  const user = useSelector((s) => s.auth.user);
  if (!user) return <Navigate to="/login" replace />;
  const needsSetup = user.status === 'pending_profile';
  if (setup && !needsSetup) return <Navigate to="/app" replace />;
  if (!setup && needsSetup) return <Navigate to="/setup" replace />;
  return children;
}

export default function App() {
  const dispatch = useDispatch();
  const { bootstrapped, bootstrapError, user } = useSelector((s) => s.auth);
  useEffect(() => { dispatch(bootstrap()); }, [dispatch]);
  const realtimeUser = user?.status === 'active' ? user.id : null;
  useEffect(() => (realtimeUser ? startRealtime(store, realtimeUser) : undefined), [realtimeUser]);
  useEffect(() => { if (realtimeUser) resyncPush(); }, [realtimeUser]); // heal a subscription the server pruned

  if (!bootstrapped) return <div className="grid h-full place-items-center text-brand"><Spinner className="h-6 w-6" /></div>;
  if (bootstrapError) {
    return (
      <div className="grid h-full place-items-center p-6 text-center">
        <div><p className="font-semibold">Can't reach Vaani right now.</p><p className="mt-1 text-muted">Check your connection, then reload.</p></div>
      </div>
    );
  }

  return (
    <Routes>
      <Route path="/" element={<Public><Welcome /></Public>} />
      <Route path="/login" element={<Public><EmailPage /></Public>} />
      <Route path="/verify" element={<Public><OtpPage /></Public>} />
      <Route path="/setup" element={<Private setup><ProfileSetup /></Private>} />
      <Route path="/join/:token" element={<Private><JoinPage /></Private>} />
      <Route path="/app" element={<Private><AppShell /></Private>}>
        <Route element={<ChatsLayout />}>
          <Route index element={<ChatsHome />} />
          <Route path="c/:id" element={<ChatView />} />
        </Route>
        <Route path="calls" element={<CallsPage />} />
        <Route path="profile" element={<ProfilePage />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="settings/notifications" element={<NotificationsPage />} />
        <Route path="settings/devices" element={<DevicesPage />} />
        <Route path="settings/diagnostics" element={<DiagnosticsPage />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
