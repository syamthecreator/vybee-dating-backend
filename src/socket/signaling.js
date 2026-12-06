import { v4 as uuidv4 } from 'uuid';
import { verifyToken } from '../auth.js';

const VALID_CALL_TYPES = new Set(['audio', 'video']);

export function attachSignaling({ io, config, db }) {
  // userId -> Set<socketId>
  const userSockets = new Map();
  // callId -> { callId, callerId, calleeId, state: 'ringing'|'active', timer }
  const activeCalls = new Map();
  // userId -> callId
  const userActiveCall = new Map();

  const presence = {
    isUserOnline(userId) {
      const sockets = userSockets.get(userId);
      return Boolean(sockets && sockets.size > 0);
    },
    isUserInCall(userId) {
      return userActiveCall.has(userId);
    },
    getOnlineUserIds() {
      return Array.from(userSockets.keys());
    },
  };

  function emitToUser(userId, event, payload) {
    const sockets = userSockets.get(userId);
    if (!sockets) return false;
    for (const socketId of sockets) {
      io.to(socketId).emit(event, payload);
    }
    return sockets.size > 0;
  }

  function broadcastPresence(userId) {
    io.emit('presence:update', {
      userId,
      online: presence.isUserOnline(userId),
      inCall: presence.isUserInCall(userId),
    });
  }

  function cleanupCall(callId) {
    const call = activeCalls.get(callId);
    if (!call) return null;
    if (call.timer) {
      clearTimeout(call.timer);
      call.timer = null;
    }
    activeCalls.delete(callId);
    if (userActiveCall.get(call.callerId) === callId) {
      userActiveCall.delete(call.callerId);
    }
    if (userActiveCall.get(call.calleeId) === callId) {
      userActiveCall.delete(call.calleeId);
    }
    broadcastPresence(call.callerId);
    broadcastPresence(call.calleeId);
    return call;
  }

  io.use((socket, next) => {
    const token =
      socket.handshake.auth?.token ||
      socket.handshake.headers?.authorization?.replace(/^Bearer\s+/i, '');
    if (!token) {
      return next(new Error('Authentication required'));
    }
    try {
      const payload = verifyToken(token, config.jwtSecret);
      const user = db.findUserById(payload.sub);
      if (!user) {
        return next(new Error('User not found'));
      }
      socket.user = user;
      return next();
    } catch {
      return next(new Error('Invalid token'));
    }
  });

  io.on('connection', (socket) => {
    const user = socket.user;
    if (!userSockets.has(user.id)) {
      userSockets.set(user.id, new Set());
    }
    userSockets.get(user.id).add(socket.id);
    db.updateLastSeen(user.id);
    broadcastPresence(user.id);

    socket.on('call:initiate', (data, ack) => {
      const calleeId = data?.calleeId;
      const callType = data?.callType ?? 'video';
      if (!VALID_CALL_TYPES.has(callType)) {
        return ack?.({ ok: false, error: 'Invalid callType (must be "audio" or "video")' });
      }
      if (!calleeId || calleeId === user.id) {
        return ack?.({ ok: false, error: 'Invalid callee' });
      }

      const callee = db.findUserById(calleeId);
      if (!callee) {
        return ack?.({ ok: false, error: 'User not found' });
      }

      if (userActiveCall.has(user.id)) {
        return ack?.({ ok: false, error: 'You are already in a call' });
      }

      if (!presence.isUserOnline(calleeId)) {
        return ack?.({ ok: false, error: 'User is offline', code: 'OFFLINE' });
      }

      if (userActiveCall.has(calleeId)) {
        return ack?.({ ok: false, error: 'User is busy on another call', code: 'BUSY' });
      }

      const callId = uuidv4();
      db.createCallLog({
        id: callId,
        callerId: user.id,
        calleeId,
        callType,
        status: 'ringing',
      });

      const timer = setTimeout(() => {
        const active = activeCalls.get(callId);
        if (!active || active.state !== 'ringing') return;
        db.markCallEnded(callId, 'missed');
        cleanupCall(callId);
        emitToUser(user.id, 'call:missed', { callId, calleeId, callType: active.callType });
        emitToUser(calleeId, 'call:missed', { callId, callerId: user.id, callType: active.callType });
      }, config.callRingTimeoutMs);

      activeCalls.set(callId, {
        callId,
        callerId: user.id,
        calleeId,
        callType,
        state: 'ringing',
        timer,
      });
      userActiveCall.set(user.id, callId);
      userActiveCall.set(calleeId, callId);
      broadcastPresence(user.id);
      broadcastPresence(calleeId);

      emitToUser(calleeId, 'call:incoming', {
        callId,
        callType,
        caller: {
          id: user.id,
          username: user.username,
          displayName: user.display_name,
        },
        iceServers: config.iceServers,
      });

      return ack?.({
        ok: true,
        callId,
        callType,
        iceServers: config.iceServers,
      });
    });

    socket.on('call:accept', (data, ack) => {
      const callId = data?.callId;
      const call = activeCalls.get(callId);
      if (!call || call.calleeId !== user.id || call.state !== 'ringing') {
        return ack?.({ ok: false, error: 'Call is no longer available' });
      }

      if (call.timer) {
        clearTimeout(call.timer);
        call.timer = null;
      }
      call.state = 'active';
      db.markCallAnswered(callId);

      emitToUser(call.callerId, 'call:accepted', {
        callId,
        calleeId: user.id,
        callType: call.callType,
      });

      return ack?.({ ok: true, callId, callType: call.callType });
    });

    socket.on('call:reject', (data, ack) => {
      const callId = data?.callId;
      const reason = data?.reason ?? 'declined';
      const call = activeCalls.get(callId);
      if (!call || call.calleeId !== user.id || call.state !== 'ringing') {
        return ack?.({ ok: false, error: 'Call not found' });
      }

      db.markCallEnded(callId, 'rejected');
      cleanupCall(callId);
      emitToUser(call.callerId, 'call:rejected', { callId, reason });
      return ack?.({ ok: true });
    });

    socket.on('call:cancel', (data, ack) => {
      const callId = data?.callId;
      const call = activeCalls.get(callId);
      if (!call || call.callerId !== user.id || call.state !== 'ringing') {
        return ack?.({ ok: false, error: 'Call not found' });
      }

      db.markCallEnded(callId, 'cancelled');
      cleanupCall(callId);
      emitToUser(call.calleeId, 'call:cancelled', { callId });
      return ack?.({ ok: true });
    });

    socket.on('call:end', (data, ack) => {
      const callId = data?.callId;
      const call = activeCalls.get(callId);
      if (!call || (call.callerId !== user.id && call.calleeId !== user.id)) {
        return ack?.({ ok: false, error: 'Call not found' });
      }

      const peerId = call.callerId === user.id ? call.calleeId : call.callerId;
      db.markCallEnded(callId, call.state === 'ringing' ? 'cancelled' : 'ended');
      cleanupCall(callId);
      emitToUser(peerId, 'call:ended', { callId, endedBy: user.id });
      return ack?.({ ok: true });
    });

    socket.on('webrtc:offer', (data) => {
      const call = activeCalls.get(data?.callId);
      if (!call || (call.callerId !== user.id && call.calleeId !== user.id)) return;
      const peerId = call.callerId === user.id ? call.calleeId : call.callerId;
      emitToUser(peerId, 'webrtc:offer', {
        callId: call.callId,
        sdp: data.sdp,
        fromUserId: user.id,
      });
    });

    socket.on('webrtc:answer', (data) => {
      const call = activeCalls.get(data?.callId);
      if (!call || (call.callerId !== user.id && call.calleeId !== user.id)) return;
      const peerId = call.callerId === user.id ? call.calleeId : call.callerId;
      emitToUser(peerId, 'webrtc:answer', {
        callId: call.callId,
        sdp: data.sdp,
        fromUserId: user.id,
      });
    });

    socket.on('webrtc:ice-candidate', (data) => {
      const call = activeCalls.get(data?.callId);
      if (!call || (call.callerId !== user.id && call.calleeId !== user.id)) return;
      const peerId = call.callerId === user.id ? call.calleeId : call.callerId;
      emitToUser(peerId, 'webrtc:ice-candidate', {
        callId: call.callId,
        candidate: data.candidate,
        fromUserId: user.id,
      });
    });

    socket.on('disconnect', () => {
      const sockets = userSockets.get(user.id);
      if (sockets) {
        sockets.delete(socket.id);
        if (sockets.size === 0) {
          userSockets.delete(user.id);
          db.updateLastSeen(user.id);

          const callId = userActiveCall.get(user.id);
          if (callId) {
            const call = activeCalls.get(callId);
            if (call) {
              const peerId = call.callerId === user.id ? call.calleeId : call.callerId;
              const status = call.state === 'ringing' ? 'missed' : 'ended';
              db.markCallEnded(callId, status);
              cleanupCall(callId);
              emitToUser(peerId, 'call:ended', { callId, endedBy: user.id, reason: 'disconnected' });
            }
          }
          broadcastPresence(user.id);
        }
      }
    });
  });

  return { presence };
}
