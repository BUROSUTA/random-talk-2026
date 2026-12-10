require('dotenv').config();
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

// リバースプロキシ配下で正しいクライアントIPを取得する設定
app.set('trust proxy', 1);
app.use(express.static('public'));

// --- 安全対策・モデレーション設定 ---
const NG_WORDS = ['死ね', '殺す', 'バカ', 'アホ', 'http://', 'https://'];
const ALLOWED_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '👏'];
const REPORT_THRESHOLD = 3;
const BAN_DURATION_MS = 30 * 60 * 1000;
const MIN_MSG_INTERVAL_MS = 600;
const TAG_MATCH_TIMEOUT_MS = 5000;

// 待機キュー: [{ socketId, nickname, tags, isOwner, fallbackTimer }]
const queues = { text: [], voice: [] };
const userState = new Map();      // socket.id -> { mode, roomId, nickname, isOwner }
const lastPartnerMap = new Map(); // socket.id -> { ip, socketId, reported, isOwner }
const reportCounts = new Map();   // ip -> number
const bannedIps = new Map();      // ip -> unblockTimestamp
const lastMsgTime = new Map();    // socket.id -> timestamp

function broadcastOnlineCount() {
  io.emit('online-count', io.engine.clientsCount);
}

function getClientIp(socket) {
  const forwarded = socket.handshake.headers['x-forwarded-for'];
  if (forwarded) {
    return forwarded.split(',')[0].trim();
  }
  return socket.handshake.address;
}

function isIpBanned(ip) {
  const unblockTime = bannedIps.get(ip);
  if (!unblockTime) return false;
  if (Date.now() > unblockTime) {
    bannedIps.delete(ip);
    reportCounts.delete(ip);
    return false;
  }
  return true;
}

function containsNgWord(text) {
  const lower = text.toLowerCase();
  return NG_WORDS.some(word => lower.includes(word.toLowerCase()));
}

function verifyOwnerKey(candidateKey) {
  const secret = process.env.OWNER_KEY;
  if (!secret || typeof candidateKey !== 'string') return false;
  return candidateKey.trim() === secret.trim();
}

function sanitizeNicknameAndOwner(rawNickname, ownerKey) {
  let isOwner = verifyOwnerKey(ownerKey);
  let nameStr = typeof rawNickname === 'string' ? rawNickname.trim() : '';

  // ニックネーム末尾の「#合言葉」によるオーナー認証にも対応
  const hashIdx = nameStr.lastIndexOf('#');
  if (hashIdx !== -1) {
    const tripKey = nameStr.slice(hashIdx + 1);
    if (verifyOwnerKey(tripKey)) {
      isOwner = true;
      nameStr = nameStr.slice(0, hashIdx).trim();
    }
  }

  nameStr = nameStr.slice(0, 15);
  if (!nameStr || (!isOwner && containsNgWord(nameStr))) {
    nameStr = isOwner ? '管理人' : '名無しさん';
  }

  return { nickname: nameStr, isOwner };
}

function sanitizeTags(rawTags) {
  if (!Array.isArray(rawTags)) return [];
  const cleaned = [];
  for (const t of rawTags) {
    if (typeof t !== 'string') continue;
    const tag = t.trim().replace(/^#/, '').slice(0, 15);
    if (tag && !containsNgWord(tag) && !cleaned.includes(tag)) {
      cleaned.push(tag);
    }
    if (cleaned.length >= 5) break;
  }
  return cleaned;
}

function getIceServers() {
  const servers = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' }
  ];
  if (process.env.TURN_URL && process.env.TURN_USERNAME && process.env.TURN_CREDENTIAL) {
    servers.push({
      urls: process.env.TURN_URL,
      username: process.env.TURN_USERNAME,
      credential: process.env.TURN_CREDENTIAL
    });
  }
  return servers;
}

function removeFromQueue(socketId, mode) {
  if (!mode || !queues[mode]) return;
  const idx = queues[mode].findIndex(item => item.socketId === socketId);
  if (idx !== -1) {
    const [removed] = queues[mode].splice(idx, 1);
    if (removed && removed.fallbackTimer) {
      clearTimeout(removed.fallbackTimer);
    }
  }
}

function leaveCurrentRoom(socket) {
  const state = userState.get(socket.id);
  if (!state) return;

  removeFromQueue(socket.id, state.mode);

  if (state.roomId) {
    socket.to(state.roomId).emit('partner-left');
    socket.leave(state.roomId);
  }

  userState.delete(socket.id);
}

function createMatch(socketA, infoA, socketB, infoB, mode, sharedTags) {
  removeFromQueue(socketA.id, mode);
  removeFromQueue(socketB.id, mode);

  const roomId = `room_${socketA.id}_${socketB.id}`;
  socketA.join(roomId);
  socketB.join(roomId);

  userState.set(socketA.id, { mode, roomId, nickname: infoA.nickname, isOwner: infoA.isOwner });
  userState.set(socketB.id, { mode, roomId, nickname: infoB.nickname, isOwner: infoB.isOwner });

  const ipA = getClientIp(socketA);
  const ipB = getClientIp(socketB);
  lastPartnerMap.set(socketA.id, { ip: ipB, socketId: socketB.id, reported: false, isOwner: infoB.isOwner });
  lastPartnerMap.set(socketB.id, { ip: ipA, socketId: socketA.id, reported: false, isOwner: infoA.isOwner });

  const iceServers = getIceServers();

  socketA.emit('matched', {
    mode,
    initiator: true,
    iceServers,
    partnerNickname: infoB.nickname,
    partnerIsOwner: infoB.isOwner,
    myIsOwner: infoA.isOwner,
    sharedTags
  });

  socketB.emit('matched', {
    mode,
    initiator: false,
    iceServers,
    partnerNickname: infoA.nickname,
    partnerIsOwner: infoA.isOwner,
    myIsOwner: infoB.isOwner,
    sharedTags
  });
}

function findAndMatchPartner(socket, mode, myInfo, allowAny) {
  const queue = queues[mode];
  for (let i = queue.length - 1; i >= 0; i--) {
    if (!io.sockets.sockets.get(queue[i].socketId)) {
      clearTimeout(queue[i].fallbackTimer);
      queue.splice(i, 1);
    }
  }

  // 1. 共通の趣味タグを持つ相手を優先検索
  if (myInfo.tags.length > 0) {
    for (let i = 0; i < queue.length; i++) {
      const candidate = queue[i];
      if (candidate.socketId === socket.id) continue;
      const sharedTags = myInfo.tags.filter(t => candidate.tags.includes(t));
      if (sharedTags.length > 0) {
        const partnerSocket = io.sockets.sockets.get(candidate.socketId);
        if (partnerSocket) {
          createMatch(partnerSocket, candidate, socket, myInfo, mode, sharedTags);
          return true;
        }
      }
    }
  }

  // 2. タグ未設定、または待機タイムアウト後は誰でもマッチング
  if (allowAny || myInfo.tags.length === 0) {
    for (let i = 0; i < queue.length; i++) {
      const candidate = queue[i];
      if (candidate.socketId === socket.id) continue;
      const partnerSocket = io.sockets.sockets.get(candidate.socketId);
      if (partnerSocket) {
        const sharedTags = myInfo.tags.filter(t => candidate.tags.includes(t));
        createMatch(partnerSocket, candidate, socket, myInfo, mode, sharedTags);
        return true;
      }
    }
  }

  return false;
}

io.on('connection', (socket) => {
  const clientIp = getClientIp(socket);
  broadcastOnlineCount();

  if (isIpBanned(clientIp)) {
    socket.emit('banned', '通報が規定回数に達したため、一時的に利用が制限されています。');
    socket.disconnect(true);
    return;
  }

  // 事前オーナーキー確認（URLパラメータ用）
  socket.on('verify-owner', (ownerKey) => {
    socket.emit('owner-verified', verifyOwnerKey(ownerKey));
  });

  // マッチング待機キューへの参加
  socket.on('join-queue', (payload) => {
    if (isIpBanned(clientIp)) {
      socket.emit('banned', '利用が制限されています。');
      return;
    }

    const mode = payload && payload.mode;
    if (mode !== 'text' && mode !== 'voice') return;

    leaveCurrentRoom(socket);
    lastPartnerMap.delete(socket.id);

    const { nickname, isOwner } = sanitizeNicknameAndOwner(payload.nickname, payload.ownerKey);
    const tags = sanitizeTags(payload.tags);
    const myInfo = { socketId: socket.id, nickname, tags, isOwner, fallbackTimer: null };

    if (isOwner) {
      socket.emit('owner-verified', true);
    }

    const matched = findAndMatchPartner(socket, mode, myInfo, tags.length === 0);
    if (matched) return;

    userState.set(socket.id, { mode, roomId: null, nickname, isOwner });
    queues[mode].push(myInfo);

    if (tags.length > 0) {
      socket.emit('waiting', { tagSearching: true, tags });
      myInfo.fallbackTimer = setTimeout(() => {
        const stillWaiting = queues[mode].some(item => item.socketId === socket.id);
        if (!stillWaiting) return;
        socket.emit('waiting', { tagSearching: false, tags });
        findAndMatchPartner(socket, mode, myInfo, true);
      }, TAG_MATCH_TIMEOUT_MS);
    } else {
      socket.emit('waiting', { tagSearching: false, tags: [] });
    }
  });

  // テキストメッセージ送信
  socket.on('chat-message', (rawText) => {
    const state = userState.get(socket.id);
    if (!state || !state.roomId || state.mode !== 'text') return;
    if (typeof rawText !== 'string') return;

    const now = Date.now();
    const prevTime = lastMsgTime.get(socket.id) || 0;
    if (now - prevTime < MIN_MSG_INTERVAL_MS) {
      socket.emit('system-notice', '送信間隔が短すぎます。少し待ってから送信してください。');
      return;
    }
    lastMsgTime.set(socket.id, now);

    const text = rawText.trim().slice(0, 500);
    if (!text) return;

    if (!state.isOwner && containsNgWord(text)) {
      socket.emit('system-notice', '不適切な表現またはURLが含まれているため送信できませんでした。');
      return;
    }

    const msgId = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    socket.emit('chat-message-sent', {
      msgId,
      text,
      isOwner: state.isOwner
    });
    socket.to(state.roomId).emit('chat-message', {
      msgId,
      text,
      nickname: state.nickname,
      isOwner: state.isOwner
    });
  });

  // メッセージへのリアクション送信
  socket.on('message-reaction', ({ msgId, emoji }) => {
    const state = userState.get(socket.id);
    if (!state || !state.roomId || state.mode !== 'text') return;
    if (typeof msgId !== 'string' || !ALLOWED_EMOJIS.includes(emoji)) return;

    socket.to(state.roomId).emit('partner-reaction', { msgId, emoji });
  });

  // 音声通話（WebRTC）シグナリング中継
  socket.on('signal', (data) => {
    const state = userState.get(socket.id);
    if (state && state.roomId && state.mode === 'voice') {
      socket.to(state.roomId).emit('signal', data);
    }
  });

  // 通報処理（オーナーはBAN対象から保護）
  socket.on('report-partner', () => {
    const target = lastPartnerMap.get(socket.id);
    if (!target || target.reported) {
      socket.emit('system-notice', '通報対象の相手がいないか、既に通報済みです。');
      return;
    }

    target.reported = true;
    if (!target.isOwner) {
      const newCount = (reportCounts.get(target.ip) || 0) + 1;
      reportCounts.set(target.ip, newCount);
      console.log(`[REPORT] IP: ${target.ip} (累計: ${newCount}回)`);

      if (newCount >= REPORT_THRESHOLD) {
        bannedIps.set(target.ip, Date.now() + BAN_DURATION_MS);
        const targetSocket = io.sockets.sockets.get(target.socketId);
        if (targetSocket) {
          targetSocket.emit('banned', '複数のユーザーから通報されたため、一時的に接続を制限しました。');
          targetSocket.disconnect(true);
        }
      }
    }

    leaveCurrentRoom(socket);
    socket.emit('reported-done');
  });

  socket.on('leave', () => leaveCurrentRoom(socket));
  socket.on('disconnect', () => {
    leaveCurrentRoom(socket);
    lastMsgTime.delete(socket.id);
    setTimeout(broadcastOnlineCount, 100);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
