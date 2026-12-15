import { useCall } from '../../features/calls/useCall.js';
import { CallBar as Bar } from './CallScreens.jsx';

// Rendered at the top of the app on phones while a call is minimised (desktop uses the floating window instead).
export default function CallBar() {
  const c = useCall();
  if (!c.minimized || ['idle', 'incoming'].includes(c.phase)) return null;
  return <Bar c={c} />;
}
