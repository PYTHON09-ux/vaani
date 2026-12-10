import { motion } from 'framer-motion';
import { Link } from 'react-router-dom';
import { Logo, ThemeToggle } from '../components/common/ui.jsx';

const BUBBLES = [
  { me: false, t: 'Did the code reach you?' },
  { me: true, t: 'Just now. Six digits, no password.' },
  { me: false, t: 'Same for me. Signed in in ten seconds.' },
];

export default function Welcome() {
  return (
    <div className="mx-auto flex min-h-full max-w-md flex-col px-5 pb-8 pt-[max(1.5rem,env(safe-area-inset-top))]">
      <header className="flex items-center justify-between py-2"><Logo /><ThemeToggle /></header>
      <main className="my-auto py-10">
        <div className="space-y-2.5" aria-hidden>
          {BUBBLES.map((b, i) => (
            <motion.div key={b.t} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15 + i * 0.35, duration: 0.3 }}
              className={`w-fit max-w-[80%] rounded-2xl px-4 py-2.5 text-sm ${b.me ? 'ml-auto bg-brand text-brand-ink' : 'bg-surface text-ink border border-line'}`}>
              {b.t}
            </motion.div>
          ))}
        </div>
        <h1 className="mt-10 font-display text-4xl font-semibold leading-[1.1]">Messages, without a password to remember.</h1>
        <p className="mt-3 text-muted">Sign in with a one-time code sent to your email. People find you by username, never by your email address.</p>
        <Link to="/login" className="mt-8 inline-flex min-h-12 w-full items-center justify-center rounded-xl bg-brand px-6 font-semibold text-brand-ink">Continue with email</Link>
      </main>
    </div>
  );
}
