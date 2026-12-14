// Self-check for "stuck on Connecting…" problems. Each step says what it found and what to do about it.
// `env` is injectable so the same code can be tested against a real server from Node.
const looksLikeHtml = (t) => /^\s*<(!doctype|html)/i.test(t);

export async function runDiagnostics(env) {
  const { fetchImpl = fetch.bind(globalThis), origin, online, socket, lastSocketError, sw, directUrl, mode } = env;
  const out = [];
  const add = (id, ok, title, detail, hint) => out.push({ id, ok, title, detail, hint });

  add('network', online, 'Browser reports a network connection', online ? 'online' : 'offline', online ? null : 'Your device says it is offline. Check Wi-Fi or mobile data.');

  // 1) Is /api reaching the backend, or is Vercel serving the web page instead?
  try {
    const r = await fetchImpl('/api/health', { cache: 'no-store' });
    const text = await r.text();
    if (looksLikeHtml(text)) add('api', false, 'API reachable', `HTTP ${r.status}, but the response is a web page, not JSON`, 'The /api rewrite in client/vercel.json is not being applied or points at the wrong place. Redeploy the frontend and check the destination URL.');
    else if (!r.ok) add('api', false, 'API reachable', `HTTP ${r.status}: ${text.slice(0, 120)}`, r.status >= 500 ? 'The backend is crashing or restarting. Check the Railway deployment logs.' : 'Unexpected response from the backend.');
    else add('api', true, 'API reachable', `HTTP ${r.status}`);
  } catch (e) { add('api', false, 'API reachable', e.message, 'The request failed. The backend may be down (check Railway), or your network is blocking it.'); }

  // 2) Is the session accepted? (the realtime connection uses the same cookie)
  try {
    const r = await fetchImpl('/api/auth/me', { credentials: 'include', cache: 'no-store' });
    add('session', r.ok, 'Signed-in session accepted', `HTTP ${r.status}`, r.ok ? null : r.status === 401 ? 'Your session is not valid. Sign out and sign in again. If this keeps happening, cookies may be blocked for this site.' : 'Unexpected response.');
  } catch (e) { add('session', false, 'Signed-in session accepted', e.message, 'Could not reach the API.'); }

  // 3) Does the Socket.IO endpoint answer through the proxy? A healthy server replies with a packet starting with "0{".
  try {
    const r = await fetchImpl(`/socket.io/?EIO=4&transport=polling&t=${Date.now()}`, { credentials: 'include', cache: 'no-store' });
    const text = await r.text();
    if (looksLikeHtml(text)) add('handshake', false, 'Live-updates endpoint answers', `HTTP ${r.status}, but the response is a web page`, 'The /socket.io rewrite in client/vercel.json is missing or wrong. It must be { "source": "/socket.io/:path*", "destination": "https://<your-railway-domain>/socket.io/:path*" } and appear before the catch-all rewrite.');
    else if (r.ok && text.startsWith('0{')) add('handshake', true, 'Live-updates endpoint answers', 'Socket.IO handshake OK');
    else add('handshake', false, 'Live-updates endpoint answers', `HTTP ${r.status}: ${text.slice(0, 120)}`, r.status >= 500 || r.status === 502 || r.status === 504 ? 'The proxy or backend failed. Check the Railway logs.' : 'The backend answered, but not with a Socket.IO handshake.');
  } catch (e) { add('handshake', false, 'Live-updates endpoint answers', e.message, 'The request failed or was cut off by the proxy.'); }

  // 3b) Can the browser reach the API's own domain for live updates, bypassing the frontend proxy?
  if (directUrl) {
    const base = directUrl.replace(/\/+$/, '');
    if (!/^https:\/\//.test(base)) add('direct', false, 'Direct connection to the backend', base, 'Use the full https:// address of your backend, for example https://your-app.up.railway.app');
    else {
      try {
        const r = await fetchImpl(`${base}/socket.io/?EIO=4&transport=polling&t=${Date.now()}`, { cache: 'no-store', credentials: 'omit' });
        const text = await r.text();
        if (r.ok && text.startsWith('0{')) add('direct', true, 'Direct connection to the backend', `${base} answers the Socket.IO handshake`, 'This works. To use it: add VITE_SOCKET_URL=' + base + ' to your frontend (Vercel) environment variables, redeploy, and confirm CLIENT_ORIGIN on Railway is ' + origin + '.');
        else add('direct', false, 'Direct connection to the backend', `HTTP ${r.status}: ${text.slice(0, 100)}`, 'The address answered, but not with a Socket.IO handshake. Check it is your backend (not the frontend) and that the backend is running the latest code.');
      } catch (e) { add('direct', false, 'Direct connection to the backend', `${base}: ${e.message}`, `The browser could not reach it. Either the address is wrong or the backend is down, or the backend blocked this website: CLIENT_ORIGIN on Railway must be exactly ${origin} (no trailing slash).`); }
    }
  }

  // 4) State of the app's own connection.
  const connected = !!socket?.connected;
  const transport = socket?.io?.engine?.transport?.name ?? 'none';
  add('socket', connected, 'Live connection established', connected ? `connected via ${transport}${mode ? ` (${mode} mode)` : ''}` : `not connected${mode ? ` (${mode} mode)` : ''}${lastSocketError ? `, last error: ${lastSocketError}` : ''}`,
    connected ? null
      : /FORBIDDEN_ORIGIN/.test(lastSocketError ?? '') ? `The server rejected this website address (${origin}). Set CLIENT_ORIGIN on Railway to exactly ${origin} (no trailing slash) and redeploy the backend.`
      : /UNAUTHENTICATED|AUTH_ERROR/.test(lastSocketError ?? '') ? 'The server did not accept your session for the live connection. Sign out and in again.'
      : /PROFILE_INCOMPLETE/.test(lastSocketError ?? '') ? 'Finish setting up your profile first.'
      : 'If the three checks above pass but this does not, reload the page. If it persists, send these results to whoever runs the server.');

  add('worker', true, 'App cache (service worker)', sw ? `active (${sw})` : 'not installed', sw ? 'If things look stale after an update, use “Reset app cache” below.' : null);
  out.origin = origin;
  return out;
}
