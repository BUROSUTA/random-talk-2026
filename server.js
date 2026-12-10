const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }
});

const PORT = process.env.PORT || 3000;
const OWNER_KEY = process.env.OWNER_KEY || 'secret-owner-2026';
const LOCAL_DB_PATH = path.join(__dirname, 'local-db.json');

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ---------------------------------------------------------
// ストレージ層 (Neon PostgreSQL / ローカルJSONフォールバック)
// ---------------------------------------------------------
let pool = null;
let usePg = false;

let memState = {
  users: {},      // id -> { id, name, passwordHash, coins, ownedItems, equippedColor, equippedBadge, friends, createdAt }
  reports: []      // { id, reporterName, targetName, reason, mode, createdAt }
};

function loadLocalDb() {
  try {
    if (fs.existsSync(LOCAL_DB_PATH)) {
      const raw = fs.readFileSync(LOCAL_DB_PATH, 'utf8');
      const parsed = JSON.parse(raw);
      memState.users = parsed.users || {};
      memState.reports = parsed.reports || [];
    }
  } catch (e) {
    console.error('ローカルDB読み込みエラー:', e.message);
  }
}

function saveLocalDb() {
  try {
    fs.writeFileSync(LOCAL_DB_PATH, JSON.stringify(memState, null, 2), 'utf8');
  } catch (e) {
    console.error('ローカルDB保存エラー:', e.message);
  }
}

async function initStorage() {
  if (process.env.DATABASE_URL) {
    try {
      pool = new Pool({
        connectionString: process.env.DATABASE_URL,
        ssl: { rejectUnauthorized: false }
      });
      await pool.query(`
        CREATE TABLE IF NOT EXISTS rt_users (
          id TEXT PRIMARY KEY,
          data JSONB NOT NULL,
          updated_at TIMESTAMPTZ DEFAULT NOW()
        );
      `);
      await pool.query(`
        CREATE TABLE IF NOT EXISTS rt_reports (
          id TEXT PRIMARY KEY,
          data JSONB NOT NULL,
          created_at TIMESTAMPTZ DEFAULT NOW()
        );
      `);

      const userRes = await pool.query('SELECT id, data FROM rt_users');
      for (const row of userRes.rows) {
        memState.users[row.id] = row.data;
      }
      const repRes = await pool.query('SELECT data FROM rt_reports ORDER BY created_at DESC LIMIT 50');
      memState.reports = repRes.rows.map(r => r.data);

      usePg = true;
      console.log('[Storage] PostgreSQL (DATABASE_URL) に接続しました');
      return;
    } catch (e) {
      console.error('[Storage] PostgreSQL接続失敗。ローカル保存にフォールバックします:', e.message);
    }
  }

  loadLocalDb();
  console.log('[Storage] ローカル保存モード (local-db.json) で起動しました');
}

async function persistUser(user) {
  memState.users[user.id] = user;
  if (usePg && pool) {
    await pool.query(
      `INSERT INTO rt_users (id, data, updated_at) VALUES ($1, $2::jsonb, NOW())
       ON CONFLICT (id) DO UPDATE SET data = $2::jsonb, updated_at = NOW()`,
      [user.id, JSON.stringify(user)]
    );
  } else {
    saveLocalDb();
  }
}

async function persistReport(report) {
  memState.reports.unshift(report);
  memState.reports = memState.reports.slice(0, 50);
  if (usePg && pool) {
    await pool.query(
      `INSERT INTO rt_reports (id, data, created_at) VALUES ($1, $2::jsonb, NOW())`,
      [report.id, JSON.stringify(report)]
    );
  } else {
    saveLocalDb();
  }
}

// ---------------------------------------------------------
// ショップ・コイン定数
// ---------------------------------------------------------
const SHOP_ITEMS = {
  color_gold:   { id: 'color_gold',   type: 'color', name: 'ゴールドネーム',   price: 50,  value: '#fbbf24' },
  color_neon:   { id: 'color_neon',   type: 'color', name: 'ネオンシアン',     price: 80,  value: '#22d3ee' },
  color_sakura: { id: 'color_sakura', type: 'color', name: 'サクラピンク',     price: 80,  value: '#f472b6' },
  color_violet: { id: 'color_violet', type: 'color', name: 'ロイヤルバイオレット', price: 120, value: '#a78bfa' },
  stamp_cat:    { id: 'stamp_cat',    type: 'stamp', name: 'にゃんこスタンプ', price: 40,  value: '🐱' },
  stamp_fire:   { id: 'stamp_fire',   type: 'stamp', name: 'メラメラスタンプ', price: 60,  value: '🔥' },
  stamp_spark:  { id: 'stamp_spark',  type: 'stamp', name: 'キラキラスタンプ', price: 70,  value: '✨' },
  stamp_heart:  { id: 'stamp_heart',  type: 'stamp', name: 'ラブハートスタンプ', price: 90,  value: '💖' }
};

const OWNER_STAMPS = ['👑', '☄️', '🐉', '🌈'];

function simpleHash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

function makeUserId(name) {
  return 'u_' + Buffer.from(encodeURIComponent(name.trim().toLowerCase())).toString('base64').replace(/=+$/, '');
}

function sanitizeUserForClient(user, isOwner) {
  if (!user) return null;
  return {
    id: user.id,
    name: user.name,
    coins: isOwner ? 999999999 : (user.coins ?? 0),
    isUnlimitedCoins: Boolean(isOwner),
    ownedItems: user.ownedItems || [],
    equippedColor: user.equippedColor || '#f8fafc',
    equippedBadge: user.equippedBadge || '',
    friends: user.friends || []
  };
}

function checkOwnerAuth(rawName, queryOwnerKey, bodyOwnerKey) {
  const key = String(queryOwnerKey || bodyOwnerKey || '').trim();
  if (key && key === OWNER_KEY) return true;
  const match = String(rawName || '').match(/#([^\s#]+)$/);
  if (match && match[1] === OWNER_KEY) return true;
  return false;
}

function cleanDisplayName(rawName) {
  return String(rawName || 'ゲスト').replace(/#[^\s#]+$/, '').trim().slice(0, 20) || 'ゲスト';
}

// ---------------------------------------------------------
// REST API (ログイン・ショップ・フレンド・通報ログ)
// ---------------------------------------------------------
app.get('/api/health', (req, res) => {
  res.json({ ok: true, storage: usePg ? 'postgres' : 'local' });
});

app.post('/api/auth', async (req, res) => {
  try {
    const rawName = String(req.body?.name || '').trim();
    const pin = String(req.body?.pin || '').trim();
    const isOwner = checkOwnerAuth(rawName, req.query?.owner, req.body?.ownerKey);
    const displayName = cleanDisplayName(rawName);

    if (!displayName) {
      return res.status(400).json({ ok: false, message: '名前を入力してください' });
    }

    const userId = makeUserId(displayName);
    let user = memState.users[userId];

    if (!user) {
      user = {
        id: userId,
        name: displayName,
        passwordHash: pin ? simpleHash(pin) : '',
        coins: 100,
        ownedItems: [],
        equippedColor: '#f8fafc',
        equippedBadge: isOwner ? '👑' : '',
        friends: [],
        createdAt: new Date().toISOString()
      };
      await persistUser(user);
    } else if (user.passwordHash && pin && user.passwordHash !== simpleHash(pin)) {
      return res.status(401).json({ ok: false, message: '暗証番号（PIN）が一致しません' });
    } else if (!user.passwordHash && pin) {
      user.passwordHash = simpleHash(pin);
      await persistUser(user);
    }

    if (isOwner && user.equippedBadge !== '👑') {
      user.equippedBadge = '👑';
      await persistUser(user);
    }

    res.json({
      ok: true,
      isOwner,
      user: sanitizeUserForClient(user, isOwner),
      shopItems: Object.values(SHOP_ITEMS),
      ownerStamps: OWNER_STAMPS
    });
  } catch (e) {
    console.error('認証エラー:', e);
    res.status(500).json({ ok: false, message: 'サーバーエラーが発生しました' });
  }
});

app.post('/api/shop/buy', async (req, res) => {
  try {
    const { name, itemId, ownerKey } = req.body || {};
    const isOwner = checkOwnerAuth(name, req.query?.owner, ownerKey);
    const displayName = cleanDisplayName(name);
    const userId = makeUserId(displayName);
    const user = memState.users[userId];
    const item = SHOP_ITEMS[itemId];

    if (!user || !item) {
      return res.status(400).json({ ok: false, message: 'ユーザーまたはアイテムが見つかりません' });
    }

    if (!user.ownedItems.includes(item.id)) {
      if (!isOwner) {
        if ((user.coins ?? 0) < item.price) {
          return res.status(400).json({ ok: false, message: 'コインが足りません' });
        }
        user.coins -= item.price;
      }
      user.ownedItems.push(item.id);
    }

    if (item.type === 'color') {
      user.equippedColor = item.value;
    } else if (item.type === 'stamp') {
      user.equippedBadge = item.value;
    }

    await persistUser(user);
    res.json({ ok: true, isOwner, user: sanitizeUserForClient(user, isOwner) });
  } catch (e) {
    console.error('ショップ購入エラー:', e);
    res.status(500).json({ ok: false, message: '購入処理に失敗しました' });
  }
});

app.post('/api/shop/equip', async (req, res) => {
  try {
    const { name, color, badge, ownerKey } = req.body || {};
    const isOwner = checkOwnerAuth(name, req.query?.owner, ownerKey);
    const userId = makeUserId(cleanDisplayName(name));
    const user = memState.users[userId];
    if (!user) return res.status(404).json({ ok: false, message: 'ユーザーが見つかりません' });

    if (typeof color === 'string') {
      const allowedColors = ['#f8fafc', ...Object.values(SHOP_ITEMS).filter(i => i.type === 'color' && user.ownedItems.includes(i.id)).map(i => i.value)];
      if (isOwner || allowedColors.includes(color)) {
        user.equippedColor = color;
      }
    }
    if (typeof badge === 'string') {
      const allowedBadges = ['', ...Object.values(SHOP_ITEMS).filter(i => i.type === 'stamp' && user.ownedItems.includes(i.id)).map(i => i.value), ...(isOwner ? OWNER_STAMPS : [])];
      if (allowedBadges.includes(badge)) {
        user.equippedBadge = badge;
      }
    }

    await persistUser(user);
    res.json({ ok: true, isOwner, user: sanitizeUserForClient(user, isOwner) });
  } catch (e) {
    res.status(500).json({ ok: false, message: '装備変更に失敗しました' });
  }
});

app.post('/api/friend/add', async (req, res) => {
  try {
    const { name, targetName, ownerKey } = req.body || {};
    const isOwner = checkOwnerAuth(name, req.query?.owner, ownerKey);
    const myClean = cleanDisplayName(name);
    const targetClean = cleanDisplayName(targetName);
    if (!myClean || !targetClean || myClean === targetClean) {
      return res.status(400).json({ ok: false, message: 'フレンド対象が不正です' });
    }

    const myId = makeUserId(myClean);
    const targetId = makeUserId(targetClean);
    const me = memState.users[myId];
    const target = memState.users[targetId];

    if (!me) return res.status(404).json({ ok: false, message: '自分のアカウントが見つかりません' });
    if (!me.friends.includes(targetClean)) {
      me.friends.push(targetClean);
      await persistUser(me);
    }
    if (target && !target.friends.includes(myClean)) {
      target.friends.push(myClean);
      await persistUser(target);
    }

    res.json({ ok: true, isOwner, user: sanitizeUserForClient(me, isOwner) });
  } catch (e) {
    res.status(500).json({ ok: false, message: 'フレンド追加に失敗しました' });
  }
});

app.get('/api/reports', (req, res) => {
  const isOwner = checkOwnerAuth(req.query?.name, req.query?.owner, req.query?.ownerKey);
  if (!isOwner) {
    return res.status(403).json({ ok: false, message: '管理者権限が必要です' });
  }
  res.json({ ok: true, reports: memState.reports.slice(0, 20) });
});

// ---------------------------------------------------------
// マッチング・チャット・通話シグナリング・管理者配信
// ---------------------------------------------------------
const waitingQueue = {
  chat: [],
  call: []
};
const activePartners = new Map();
const socketProfiles = new Map();

function getProfile(socket) {
  return socketProfiles.get(socket.id) || {
    name: 'ゲスト',
    mode: 'chat',
    isOwner: false,
    userId: null
  };
}

function removeFromQueue(socketId) {
  for (const mode of ['chat', 'call']) {
    const idx = waitingQueue[mode].findIndex(item => item.socketId === socketId);
    if (idx !== -1) waitingQueue[mode].splice(idx, 1);
  }
}

async function rewardCoins(userId, amount, isOwner) {
  if (isOwner || !userId || amount <= 0) return;
  const user = memState.users[userId];
  if (!user) return;
  user.coins = (user.coins ?? 0) + amount;
  await persistUser(user);
  return user;
}

io.on('connection', (socket) => {
  const initialOwner = checkOwnerAuth('', socket.handshake.query?.owner, '');
  socketProfiles.set(socket.id, {
    name: 'ゲスト',
    mode: 'chat',
    isOwner: initialOwner,
    userId: null
  });
  socket.data.isOwner = initialOwner;

  socket.on('register-profile', async (payload = {}) => {
    const rawName = String(payload.name || 'ゲスト').trim();
    const isOwner = checkOwnerAuth(rawName, payload.ownerKey || socket.handshake.query?.owner, '');
    const displayName = cleanDisplayName(rawName);
    const userId = makeUserId(displayName);

    if (!memState.users[userId]) {
      memState.users[userId] = {
        id: userId,
        name: displayName,
        passwordHash: '',
        coins: 100,
        ownedItems: [],
        equippedColor: '#f8fafc',
        equippedBadge: isOwner ? '👑' : '',
        friends: [],
        createdAt: new Date().toISOString()
      };
      await persistUser(memState.users[userId]);
    }

    const prev = getProfile(socket);
    const nextProfile = {
      name: displayName,
      mode: payload.mode === 'call' ? 'call' : 'chat',
      isOwner,
      userId
    };
    socketProfiles.set(socket.id, nextProfile);
    socket.data.isOwner = isOwner;

    const u = memState.users[userId];
    socket.emit('profile-synced', {
      isOwner,
      user: sanitizeUserForClient(u, isOwner),
      changedFromGuest: prev.name !== displayName
    });
  });

  // 管理者専用：全画面お知らせ＆チャット中の人全員へ指定メッセージ配信
  socket.on('admin:broadcast', (payload = {}) => {
    const prof = getProfile(socket);
    if (!prof.isOwner && !socket.data?.isOwner) {
      socket.emit('admin:error', { message: '管理者権限がありません' });
      return;
    }

    const message = String(payload.message || '').trim().slice(0, 300);
    if (!message) return;

    io.emit('admin:broadcast', {
      id: 'ann_' + Date.now().toString(36),
      senderName: prof.name || '管理者',
      message,
      sentAt: new Date().toISOString()
    });
  });

  socket.on('find-match', async (payload = {}) => {
    removeFromQueue(socket.id);

    const rawName = String(payload.name || getProfile(socket).name || 'ゲスト').trim();
    const isOwner = checkOwnerAuth(rawName, payload.ownerKey || socket.handshake.query?.owner, '');
    const displayName = cleanDisplayName(rawName);
    const mode = payload.mode === 'call' ? 'call' : 'chat';
    const userId = makeUserId(displayName);

    if (!memState.users[userId]) {
      memState.users[userId] = {
        id: userId,
        name: displayName,
        passwordHash: '',
        coins: 100,
        ownedItems: [],
        equippedColor: '#f8fafc',
        equippedBadge: isOwner ? '👑' : '',
        friends: [],
        createdAt: new Date().toISOString()
      };
      await persistUser(memState.users[userId]);
    }

    socketProfiles.set(socket.id, { name: displayName, mode, isOwner, userId });
    socket.data.isOwner = isOwner;

    const queue = waitingQueue[mode];
    const partnerIndex = queue.findIndex(item => item.socketId !== socket.id);

    if (partnerIndex !== -1) {
      const waitingItem = queue.splice(partnerIndex, 1)[0];
      const partnerSocket = io.sockets.sockets.get(waitingItem.socketId);
      if (!partnerSocket) {
        queue.push({ socketId: socket.id, name: displayName, isOwner, userId });
        socket.emit('waiting', { mode });
        return;
      }

      activePartners.set(socket.id, partnerSocket.id);
      activePartners.set(partnerSocket.id, socket.id);

      const p1 = getProfile(socket);
      const p2 = getProfile(partnerSocket);
      const u1 = memState.users[p1.userId];
      const u2 = memState.users[p2.userId];

      socket.emit('matched', {
        mode,
        initiator: true,
        partner: {
          name: p2.name,
          isOwner: p2.isOwner,
          color: u2?.equippedColor || '#f8fafc',
          badge: u2?.equippedBadge || ''
        }
      });

      partnerSocket.emit('matched', {
        mode,
        initiator: false,
        partner: {
          name: p1.name,
          isOwner: p1.isOwner,
          color: u1?.equippedColor || '#f8fafc',
          badge: u1?.equippedBadge || ''
        }
      });
    } else {
      queue.push({ socketId: socket.id, name: displayName, isOwner, userId });
      socket.emit('waiting', { mode });
    }
  });

  socket.on('cancel-match', () => {
    removeFromQueue(socket.id);
    socket.emit('match-cancelled');
  });

  socket.on('chat-message', async (payload = {}) => {
    const partnerId = activePartners.get(socket.id);
    if (!partnerId) return;
    const partnerSocket = io.sockets.sockets.get(partnerId);
    if (!partnerSocket) return;

    const prof = getProfile(socket);
    const user = prof.userId ? memState.users[prof.userId] : null;
    const text = String(payload.text || '').trim().slice(0, 500);
    const stamp = String(payload.stamp || '').trim().slice(0, 10);
    const isUltraStamp = Boolean(prof.isOwner && stamp && OWNER_STAMPS.includes(stamp));

    if (!text && !stamp) return;

    const updatedUser = await rewardCoins(prof.userId, 2, prof.isOwner);
    if (updatedUser) {
      socket.emit('coin-update', sanitizeUserForClient(updatedUser, prof.isOwner));
    }

    const msgPayload = {
      fromSelf: false,
      senderName: prof.name,
      isOwner: prof.isOwner,
      color: user?.equippedColor || '#f8fafc',
      badge: user?.equippedBadge || '',
      text,
      stamp,
      isUltraStamp,
      timestamp: Date.now()
    };

    partnerSocket.emit('chat-message', msgPayload);
    socket.emit('chat-message', { ...msgPayload, fromSelf: true });
  });

  socket.on('call-reward-tick', async () => {
    const partnerId = activePartners.get(socket.id);
    if (!partnerId) return;
    const prof = getProfile(socket);
    const updatedUser = await rewardCoins(prof.userId, 5, prof.isOwner);
    if (updatedUser) {
      socket.emit('coin-update', sanitizeUserForClient(updatedUser, prof.isOwner));
    }
  });

  socket.on('gift-coins', async (payload = {}) => {
    const partnerId = activePartners.get(socket.id);
    if (!partnerId) return;
    const partnerSocket = io.sockets.sockets.get(partnerId);
    if (!partnerSocket) return;

    const senderProf = getProfile(socket);
    const receiverProf = getProfile(partnerSocket);
    const amount = Math.max(10, Math.min(1000, Number(payload.amount || 10)));

    const senderUser = senderProf.userId ? memState.users[senderProf.userId] : null;
    const receiverUser = receiverProf.userId ? memState.users[receiverProf.userId] : null;

    if (!senderUser) return;
    if (!senderProf.isOwner) {
      if ((senderUser.coins ?? 0) < amount) {
        socket.emit('gift-result', { ok: false, message: 'ギフト用のコインが足りません' });
        return;
      }
      senderUser.coins -= amount;
    }

    if (receiverUser) {
      receiverUser.coins = (receiverUser.coins ?? 0) + amount;
      await persistUser(receiverUser);
      partnerSocket.emit('coin-update', sanitizeUserForClient(receiverUser, receiverProf.isOwner));
    }

    await persistUser(senderUser);
    socket.emit('coin-update', sanitizeUserForClient(senderUser, senderProf.isOwner));
    socket.emit('gift-result', { ok: true, amount, toName: receiverProf.name });
    partnerSocket.emit('gift-received', { amount, fromName: senderProf.name, isOwner: senderProf.isOwner });
  });

  socket.on('report-user', async (payload = {}) => {
    const prof = getProfile(socket);
    const partnerId = activePartners.get(socket.id);
    const partnerProf = partnerId ? getProfile(io.sockets.sockets.get(partnerId)) : null;

    const report = {
      id: 'rep_' + Date.now().toString(36),
      reporterName: prof.name || '匿名',
      targetName: String(payload.targetName || partnerProf?.name || '不明').slice(0, 30),
      reason: String(payload.reason || '迷惑行為・規約違反').slice(0, 120),
      mode: prof.mode || 'chat',
      createdAt: new Date().toISOString()
    };

    await persistReport(report);
    socket.emit('report-submitted', { ok: true });
  });

  // WebRTC シグナリング
  socket.on('webrtc-offer', (data) => {
    const partnerId = activePartners.get(socket.id);
    if (partnerId) io.to(partnerId).emit('webrtc-offer', data);
  });

  socket.on('webrtc-answer', (data) => {
    const partnerId = activePartners.get(socket.id);
    if (partnerId) io.to(partnerId).emit('webrtc-answer', data);
  });

  socket.on('webrtc-ice-candidate', (data) => {
    const partnerId = activePartners.get(socket.id);
    if (partnerId) io.to(partnerId).emit('webrtc-ice-candidate', data);
  });

  socket.on('leave-room', () => {
    const partnerId = activePartners.get(socket.id);
    activePartners.delete(socket.id);
    if (partnerId) {
      activePartners.delete(partnerId);
      io.to(partnerId).emit('partner-disconnected');
    }
    removeFromQueue(socket.id);
  });

  socket.on('disconnect', () => {
    removeFromQueue(socket.id);
    socketProfiles.delete(socket.id);
    const partnerId = activePartners.get(socket.id);
    activePartners.delete(socket.id);
    if (partnerId) {
      activePartners.delete(partnerId);
      io.to(partnerId).emit('partner-disconnected');
    }
  });
});

server.listen(PORT, () => {
  initStorage().then(() => {
    console.log(`Server running on port ${PORT}`);
  });
});
