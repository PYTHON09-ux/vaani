import { Server } from 'socket.io';
import { parse as parseCookie } from 'cookie';
import { ZodError } from 'zod';
import { env } from '../config/env.js';
import { COOKIE } from '../utils/cookies.js';
import { ApiError } from '../utils/ApiError.js';
import { logger } from '../utils/logger.js';
import { findActiveSession } from '../services/session.service.js';
import { redeemTicket } from '../services/socketTicket.js';
import { Conversation } from '../models/Conversation.js';
import { User } from '../models/User.js';
import { emitToUsers, setIo, sessionRoom, trackConnect, trackDisconnect, userRoom } from '../services/realtime.js';
import * as messages from '../services/message.service.js';
import * as calls from '../services/call.service.js';
import { typingTargets } from '../services/membership.js';
import * as v from '../validators.chat.js';

// Small per-socket token bucket so one client can't flood the server.
function bucket(capacity, refillMs) {
  let tokens = capacity;
  let last = Date.now();
  return () => {
    const now = Date.now();
    tokens = Math.min(capacity, tokens + (now - last) / refillMs);
    last = now;
    if (tokens < 1) return false;
    tokens -= 1;
    return true;
  };
}

async function peersOf(userId) {
  const convos = await Conversation.find({ members: userId, type: 'direct' }).select('members').lean(); // presence is only shared with 1:1 contacts
  return [...new Set(convos.flatMap((c) => c.members.map(String)))].filter((id) => id !== userId.toString());
}

export function attachSocketServer(httpServer) {
  const io = new Server(httpServer, {
    cors: { origin: [env.CLIENT_ORIGIN], credentials: true },
    maxHttpBufferSize: 64 * 1024,
  });
  setIo(io);

  // Same cookie session as HTTP. Identity comes from the session, never from the client.
  io.use(async (socket, next) => {
    try {
      const origin = socket.handshake.headers.origin;
      if (origin && origin !== env.CLIENT_ORIGIN) return next(new Error('FORBIDDEN_ORIGIN'));
      let session;
      const ticket = socket.handshake.auth?.ticket;
      if (ticket) {
        // Direct connection (no cookie): a ticket is only honoured from a browser page on our own site.
        if (origin !== env.CLIENT_ORIGIN) return next(new Error('FORBIDDEN_ORIGIN'));
        session = await redeemTicket(ticket);
      } else {
        const cookies = parseCookie(socket.handshake.headers.cookie || '');
        session = await findActiveSession(cookies[COOKIE.session]);
      }
      if (!session) return next(new Error('UNAUTHENTICATED'));
      const user = session.userId;
      if (user.status !== 'active') return next(new Error('PROFILE_INCOMPLETE'));
      socket.data.user = user;
      socket.data.sessionId = session._id.toString();
      next();
    } catch (err) {
      logger.error('Socket auth error', { error: err.message });
      next(new Error('AUTH_ERROR'));
    }
  });

  io.on('connection', async (socket) => {
    const user = socket.data.user;
    socket.join(userRoom(user._id));
    socket.join(sessionRoom(socket.data.sessionId));

    const sendBudget = bucket(20, 500); // ~2 msgs/s sustained, bursts of 20
    const actionBudget = bucket(40, 250);
    const signalBudget = bucket(120, 50); // ICE candidates arrive in bursts

    // Wraps every handler: validate payload → authorise in the service → ack {ok,data|error}.
    const on = (event, schema, budget, handler) => {
      socket.on(event, async (payload, ack) => {
        const reply = typeof ack === 'function' ? ack : () => {};
        try {
          if (!budget()) throw new ApiError(429, 'RATE_LIMITED', 'Slow down.');
          const data = await handler(schema.parse(payload));
          reply({ ok: true, data });
        } catch (err) {
          if (err instanceof ZodError) return reply({ ok: false, error: { code: 'VALIDATION_ERROR', message: err.issues[0]?.message || 'Invalid request' } });
          if (err instanceof ApiError) return reply({ ok: false, error: { code: err.code, message: err.message } });
          logger.error('Socket handler error', { event, error: err.message });
          reply({ ok: false, error: { code: 'INTERNAL', message: 'Something went wrong.' } });
        }
      });
    };

    on('message:send', v.sendPayload, sendBudget, async (p) => {
      const { message } = await messages.sendMessage(user, p);
      return { message };
    });
    on('message:edit', v.editPayload, actionBudget, async (p) => ({ message: await messages.editMessage(user, p) }));
    on('message:delete', v.deletePayload, actionBudget, (p) => messages.deleteMessage(user, p));
    on('message:pin', v.pinPayload, actionBudget, (p) => messages.setPinned(user, p));
    on('message:react', v.reactPayload, actionBudget, (p) => messages.reactToMessage(user, p));
    on('message:read', v.readPayload, actionBudget, (p) => messages.markRead(user, p));

    // --- 1:1 calls (signaling only; media flows peer-to-peer or via TURN) ---
    const handled = (callId, outcome) => socket.to(userRoom(user._id)).emit('call:handled', { callId, outcome }); // stop ringing on my other devices
    on('call:invite', v.callInvitePayload, actionBudget, (p) => calls.inviteCall(user, p));
    on('call:accept', v.callIdPayload, actionBudget, async (p) => { const r = await calls.acceptCall(user, p); handled(p.callId, 'accepted'); return r; });
    on('call:reject', v.callIdPayload, actionBudget, async (p) => { const r = await calls.rejectCall(user, p); handled(p.callId, 'declined'); return r; });
    on('call:end', v.callIdPayload, actionBudget, (p) => calls.endCall(user, p));
    on('call:signal', v.callSignalPayload, signalBudget, (p) => calls.relaySignal(user, p));
    on('call:media', v.callMediaPayload, actionBudget, (p) => calls.relayMedia(user, p));

    for (const evt of ['typing:start', 'typing:stop']) {
      on(evt, v.typingPayload, actionBudget, async ({ conversationId }) => {
        const members = await typingTargets(user._id, conversationId);
        emitToUsers(members.filter((m) => !m.equals(user._id)), evt, { conversationId, userId: user._id.toString() });
        return {};
      });
    }

    // Presence + delivery bookkeeping
    const first = trackConnect(user._id, socket.id);
    calls.onUserOnline(user._id);
    try {
      await messages.markDeliveredOnConnect(user._id);
      await calls.replayRinging(user, socket);
      if (first) emitToUsers(await peersOf(user._id), 'presence:update', { userId: user._id.toString(), online: true, lastSeenAt: null });
    } catch (err) {
      logger.error('Connect bookkeeping failed', { error: err.message });
    }

    socket.on('disconnect', async () => {
      try {
        if (trackDisconnect(user._id, socket.id)) {
          calls.onUserOffline(user._id);
          const lastSeenAt = new Date();
          await User.updateOne({ _id: user._id }, { lastSeenAt });
          emitToUsers(await peersOf(user._id), 'presence:update', { userId: user._id.toString(), online: false, lastSeenAt });
        }
      } catch (err) {
        logger.error('Disconnect bookkeeping failed', { error: err.message });
      }
    });
  });

  return io;
}
