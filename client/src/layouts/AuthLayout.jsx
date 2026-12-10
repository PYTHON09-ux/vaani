import { motion } from 'framer-motion';
import { Link } from 'react-router-dom';
import { Logo, ThemeToggle } from '../components/common/ui.jsx';

export default function AuthLayout({ title, subtitle, children }) {
  return (
    <div className="mx-auto flex min-h-full max-w-md flex-col px-5 pb-8 pt-[max(1.5rem,env(safe-area-inset-top))]">
      <header className="flex items-center justify-between py-2">
        <Link to="/" aria-label="Vaani home"><Logo /></Link>
        <ThemeToggle />
      </header>
      <motion.main initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }} className="my-auto py-10">
        <h1 className="font-display text-3xl font-semibold leading-tight">{title}</h1>
        {subtitle && <p className="mt-2 text-muted">{subtitle}</p>}
        <div className="mt-8">{children}</div>
      </motion.main>
    </div>
  );
}
