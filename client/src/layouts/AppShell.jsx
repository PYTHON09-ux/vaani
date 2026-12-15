import { NavLink, Outlet, useMatch, useNavigate } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { logout } from '../features/auth/authSlice.js';
import { Avatar, Logo, ThemeToggle } from '../components/common/ui.jsx';
import CallOverlay from '../components/calls/CallOverlay.jsx';
import PwaBanners from '../components/common/PwaBanners.jsx';
import CallBar from '../components/calls/CallBar.jsx';

const NAV = [
  { to: '/app', label: 'Chats', end: true },
  { to: '/app/calls', label: 'Calls' },
  { to: '/app/settings', label: 'Settings' },
];

const linkCls = ({ isActive }) =>
  `rounded-xl px-4 py-2.5 text-sm font-medium transition ${isActive ? 'bg-brand text-brand-ink' : 'text-ink hover:bg-bg'}`;

export default function AppShell() {
  const user = useSelector((s) => s.auth.user);
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const inChat = !!useMatch('/app/c/:id'); // give the open chat the full mobile screen
  const signOut = async () => { await dispatch(logout()); navigate('/', { replace: true }); };

  return (
    <div className="flex h-full flex-col md:flex-row">
      <aside className="hidden w-64 shrink-0 flex-col border-r border-line bg-surface p-4 md:flex">
        <Logo className="px-2 py-2" />
        <nav aria-label="Primary" className="mt-6 flex flex-col gap-1">
          {NAV.map((n) => <NavLink key={n.to} {...n} className={linkCls}>{n.label}</NavLink>)}
        </nav>
        <div className="mt-auto space-y-3">
          <div className="flex items-center gap-3 px-2">
            <Avatar name={user.displayName || user.username} mediaId={user.avatarId} />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">{user.displayName}</p>
              <p className="truncate text-xs text-muted">@{user.username}</p>
            </div>
          </div>
          <div className="flex gap-2">
            <ThemeToggle />
            <button onClick={signOut} className="flex-1 rounded-xl border border-line px-3 py-2 text-sm hover:bg-bg">Sign out</button>
          </div>
        </div>
      </aside>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <CallBar />
        <PwaBanners />
        <main className="min-h-0 flex-1 overflow-y-auto"><Outlet /></main>
      </div>
      <CallOverlay />

      <nav aria-label="Primary" className={`${inChat ? 'hidden' : 'flex'} border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] md:hidden`}>
        {NAV.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => `flex-1 py-3 text-center text-sm font-medium ${isActive ? 'text-brand' : 'text-muted'}`}>{n.label}</NavLink>
        ))}
        <button onClick={signOut} className="flex-1 py-3 text-center text-sm font-medium text-muted">Sign out</button>
      </nav>
    </div>
  );
}
