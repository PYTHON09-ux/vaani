import { esc, layout } from './layout.js';

const COPY = {
  register: { subject: 'Your Vaani sign-up code', title: 'Confirm your email to create your account', lead: 'Use this code to finish creating your Vaani account.' },
  login: { subject: 'Your Vaani sign-in code', title: 'Sign in to Vaani', lead: 'Use this code to sign in.' },
  email_change: { subject: 'Confirm your new email for Vaani', title: 'Confirm your new email address', lead: 'Use this code to confirm the change.' },
  recovery: { subject: 'Your Vaani account recovery code', title: 'Recover your account', lead: 'Use this code to continue recovering your account.' },
  account_deletion: { subject: 'Confirm deleting your Vaani account', title: 'Confirm account deletion', lead: 'Use this code to confirm you want to permanently delete your account.' },
};

export function renderOtpEmail({ code, purpose, expiryMinutes }) {
  const c = COPY[purpose] ?? COPY.login;
  const bodyHtml = `<p style="margin:0 0 16px">${esc(c.lead)}</p>
<p style="margin:0 0 16px;font-size:32px;letter-spacing:8px;font-weight:700;font-family:Consolas,monospace">${esc(code)}</p>
<p style="margin:0 0 8px">It expires in ${esc(expiryMinutes)} minutes and works once.</p>
<p style="margin:0;color:#6b6b80">If you didn't request this, ignore this email. Nobody can access your account without this code. Vaani will never ask you to share it.</p>`;
  const text = `${c.lead}\n\nCode: ${code}\nExpires in ${expiryMinutes} minutes. If you didn't request this, ignore this email. Never share this code.`;
  return { subject: c.subject, html: layout({ title: c.title, bodyHtml }), text };
}
