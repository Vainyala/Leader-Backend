const jwt = require('jsonwebtoken');
const { WebSocketServer, WebSocket } = require('ws');
const VoiceCall = require('../models/JoinMeVoiceCall');
const User = require('../models/User');

const VOICE_PATH = '/api/aboutus/joinme/calls/audio';
const VOICE_AUDIENCE = 'leaderapp-joinme-voice';
const FRAME_BYTES = 640;
const rooms = new Map();

function closeCall(id) {
  const room = rooms.get(id);
  if (!room) return;
  rooms.delete(id);
  clearTimeout(room.expiry);
  for (const socket of room.members.values()) {
    if (socket.readyState === WebSocket.OPEN) socket.send('ended');
    socket.close(1000, 'Call ended');
  }
}

function endDisconnectedCall(id) {
  closeCall(id);
  VoiceCall.updateOne({ _id: id, status: 'accepted', active: true },
    { $set: { status: 'ended', active: false, expires_at: new Date() } })
    .catch(error => console.warn('Join Me call cleanup failed:', error.name));
}

async function authorize(ticket) {
  let claims;
  try {
    claims = jwt.verify(ticket, process.env.JWT_SECRET, {
      algorithms: ['HS256'], audience: VOICE_AUDIENCE
    });
  } catch {
    return null;
  }
  if (typeof claims !== 'object' || !/^[a-f\d]{24}$/i.test(claims.call_id) ||
      !/^[a-f\d]{24}$/i.test(claims.sub)) return null;

  const call = await VoiceCall.findOne({
    _id: claims.call_id, status: 'accepted', active: true, expires_at: { $gt: new Date() },
    $or: [{ caller_id: claims.sub }, { recipient_id: claims.sub }]
  }).lean();
  if (!call) return null;
  const user = await User.exists({
    _id: claims.sub, leader_regd_mobile_no: call.leader_regd_mobile_no,
    user_status: { $in: ['active', null] }
  });
  if (!user || !await VoiceCall.exists({ _id: call._id, status: 'accepted', active: true,
    expires_at: { $gt: new Date() } })) return null;
  return { call, accountId: claims.sub };
}

function attachJoinMeVoiceRelay(server, allowedOrigins) {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 1024, perMessageDeflate: false });
  server.on('upgrade', (req, socket, head) => {
    if (req.url !== VOICE_PATH) return socket.destroy();
    const origin = req.headers.origin;
    if (origin && !allowedOrigins.includes(origin)) return socket.destroy();
    sockets.handleUpgrade(req, socket, head, ws => sockets.emit('connection', ws));
  });

  sockets.on('connection', ws => {
    let callId;
    let accountId;
    let authenticating = false;
    let frameWindow = Date.now();
    let frames = 0;
    const timeout = setTimeout(() => ws.close(1008, 'Voice ticket required'), 5000);
    ws.on('error', () => ws.terminate());
    ws.on('close', () => {
      clearTimeout(timeout);
      if (rooms.get(callId)?.members.get(accountId) === ws) endDisconnectedCall(callId);
    });
    ws.on('message', async (data, binary) => {
      if (!callId) {
        if (authenticating || binary) return ws.close(1008, 'Invalid voice ticket');
        authenticating = true;
        let authorized;
        try {
          authorized = await authorize(data.toString());
        } catch (error) {
          console.warn('Join Me voice authorization failed:', error.name);
        }
        if (ws.readyState !== WebSocket.OPEN) return;
        if (!authorized) return ws.close(1008, 'Invalid voice ticket');

        const id = String(authorized.call._id);
        const memberId = authorized.accountId;
        let room = rooms.get(id);
        if (room?.members.has(memberId)) return ws.close(1008, 'Account already connected');
        if (!room) {
          room = {
            members: new Map(),
            expiry: setTimeout(() => endDisconnectedCall(id),
              Math.max(0, +authorized.call.expires_at - Date.now()))
          };
          rooms.set(id, room);
        }
        callId = id;
        accountId = memberId;
        clearTimeout(timeout);
        room.members.set(accountId, ws);
        for (const peer of room.members.values()) {
          if (peer.readyState === WebSocket.OPEN) peer.send(room.members.size === 2 ? 'connected' : 'waiting');
        }
        return;
      }

      const room = rooms.get(callId);
      if (!room) return;
      if (!binary && data.toString() === 'hangup') return endDisconnectedCall(callId);
      if (!binary || data.length !== FRAME_BYTES) return ws.close(1008, 'Invalid audio frame');
      const now = Date.now();
      if (now - frameWindow >= 1000) {
        frameWindow = now;
        frames = 0;
      }
      if (++frames > 75 || room.members.size !== 2) return;
      for (const peer of room.members.values()) {
        if (peer !== ws && peer.readyState === WebSocket.OPEN && peer.bufferedAmount < FRAME_BYTES * 20) {
          peer.send(data, { binary: true });
        }
      }
    });
  });

  const heartbeat = setInterval(() => {
    for (const ws of sockets.clients) {
      if (ws.awaitingPong) {
        ws.terminate();
      } else if (ws.readyState === WebSocket.OPEN) {
        ws.awaitingPong = true;
        ws.once('pong', () => { ws.awaitingPong = false; });
        ws.ping();
      }
    }
  }, 15_000);
  heartbeat.unref();
  server.on('close', () => clearInterval(heartbeat));
}

module.exports = { attachJoinMeVoiceRelay, closeCall, VOICE_PATH, VOICE_AUDIENCE };
