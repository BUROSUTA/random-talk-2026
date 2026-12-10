require('dotenv').config();
const express = require('express');
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.set('trust proxy', 1);
app.use(express.static('public'));

// --- ショップ＆コイン設定 ---
const INITIAL_COINS = 50;
const CHAT_REWARD_COINS = 20;
const VOICE_REWARD_COINS = 20;
const CHAT_REWARD_TURNS = 2;      // お互いに2往復以上でコイン付与
const VOICE_REWARD_SECONDS = 20;  // 20秒以上の通話でコイン付与

const NAME_COLORS = {
  default: { label: '標準ブラック', price: 0 },
  red:     { label: 'ルビーレッド', price: 30 },
  blue:    { label: 'オーシャンブルー', price: 30 },
  green:   { label: 'エメラルド', price: 30 },
  gold:    { label: 'シャイニーゴールド', price: 80 },
  neon:    { label: 'ネオンパープル', price: 100 }
};

const STAMPS = {
  hello:   { emoji: '👋', label: 'よろしく！', price: 0,  premium: false, ownerOnly: false, desc: 'ポロン音＋挨拶アニメ' },
  lol:     { emoji: '😂', label: '爆笑',       price: 0,  premium: false, ownerOnly: false, desc: 'コミカル音＋笑いアニメ' },
  heart:   { emoji: '❤️', label: '最高！',     price: 40, premium: true,  ownerOnly: false, desc: '鼓動サウンド＋ドキドキ拡大' },
  party:   { emoji: '🎉', label: 'おめでとう！', price: 40, premium: true,  ownerOnly: false, desc: 'ファンファーレ＋画面に紙吹雪！' },
  fire:    { emoji: '🔥', label: '神！',       price: 40, premium: true,  ownerOnly: false, desc: '炎サウンド＋メラメラ燃焼' },
  plead:   { emoji: '🥺', label: 'ぴえん',     price: 40, premium: true,  ownerOnly: false, desc: '切ない音＋うるうる震え' },
  clap:    { emoji: '👏', label: '拍手喝采',   price: 40, premium: true,  ownerOnly: false, desc: 'パチパチ拍手＋バウンス' },
  sparkle: { emoji: '✨', label: 'キラキラ',   price: 40, premium: true,  ownerOnly: false, desc: 'ハープ音＋回転フラッシュ' },

  // 管理者（オーナー）のみが使える超派手絵文字スタンプ
  owner_crown: {
    emoji: '👑',
    label: '黄金の王冠降臨',
    price: 0,
    premium: true,
    ownerOnly: true,
    desc: '【管理者限定】壮大ファンファーレ＋黄金後光＆大量金吹雪！'
  },
  owner_meteor: {
    emoji: '☄️',
    label: '銀河流星群',
    price: 0,
    premium: true,
    ownerOnly: true,
    desc: '【管理者限定】画面シェイク＋流星群降り注ぎエフェクト！'
  },
  owner_dragon: {
    emoji: '🐉',
    label: '龍神レインボー波動',
    price: 0,
    premium: true,
    ownerOnly: true,
    desc: '【管理者限定】雷鳴咆哮サウンド＋虹色オーラ波動！'
  },
  owner_bigbang: {
    emoji: '🌈',
    label: 'レインボービッグバン',
    price: 0,
    premium: true,
    ownerOnly: true,
    desc: '【管理者限定】宇宙フィナーレ音＋全画面虹色フラッシュ＆紙吹雪100枚！'
  }
};

// --- 安全対策設定 ---
const NG_WORDS = ['死ね', '殺す', 'バカ', 'アホ', 'http://', 'https://'];
const ALLOWED_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '👏'];
const REPORT_THRESHOLD = 3;
const BAN_DURATION_MS = 30 * 60 * 1000;
const MIN_MSG_INTERVAL_MS = 500;
const TAG_MATCH_TIMEOUT_MS = 5000;

const OWNER_SECRET = (process.env.OWNER_KEY || 'secret-owner-2026').trim();

// --- データ永続化層 ---
const LOCAL_DB_PATH = path.join(__dirname, 'local-db.json');
let pgPool = null;

function readLocalDb() {
  try {
    if (fs.existsSync(LOCAL_DB_PATH)) {
      return JSON.parse(fs.readFileSync(LOCAL_DB_PATH, 'utf8'));
    }
  } catch (e) {
    console.error('local-db read error:', e);
  }
  return { users: {}, reports: [], bans: {} };
}

function writeLocalDb(data) {
  try {
    fs.writeFileSync(LOCAL_DB_PATH, JSON.stringify(data, null, 2), 'utf8');
  } catch (e) {
    console.error('local-db write error:', e);
  }
}

async function initStorage() {
  if (process.env.DATABASE_URL) {
    const { Pool } = require('pg');
    pgPool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: { rejectUnauthorized: false }
    });
    await pgPool.query(`
      CREATE TABLE IF NOT EXISTS app_users (
        username TEXT PRIMARY KEY,
        password_hash TEXT NOT NULL,
        salt TEXT NOT NULL,
        coins INTEGER NOT NULL DEFAULT 50,
        name_color TEXT NOT NULL DEFAULT 'default',
        unlocked_colors JSONB NOT NULL DEFAULT '["default"]'::jsonb,
        unlocked_stamps JSONB NOT NULL DEFAULT '["hello","lol"]'::jsonb,
        friends JSONB NOT NULL DEFAULT '[]'::jsonb,
        friend_requests JSONB NOT NULL DEFAULT '[]'::jsonb,
        created_at BIGINT NOT NULL
      );
    `);
    await pgPool.query(`
      CREATE TABLE IF NOT EXISTS app_reports (
        id SERIAL PRIMARY KEY,
        target_ip TEXT NOT NULL,
        target_name TEXT NOT NULL,
        created_at BIGINT NOT NULL
      );
    `);
    await pgPool.query(`
      CREATE TABLE IF NOT EXISTS app_bans (
        ip TEXT PRIMARY KEY,
        unblock_at BIGINT NOT NULL
      );
    `);
    console.log('[Storage] PostgreSQL (DATABASE_URL) に接続しました');
  } else {
    if (!fs.existsSync(LOCAL_DB_PATH)) {
      writeLocalDb({ users: {}, reports: [], bans: {} });
    }
    console.log('[Storage] ローカル保存モード (local-db.json) で起動しました');
  }
}

async function getUser(username) {
  const key = username.toLowerCase();
  if (pgPool) {
    const res = await pgPool.query('SELECT * FROM app_users WHERE username = $1', [key]);
    if (res.rows.length === 0) return null;
    const r = res.rows[0];
    return {
      username: r.username,
      displayName: r.username,
      passwordHash: r.password_hash,
      salt: r.salt,
      coins: r.coins,
      nameColor: r.name_color,
      unlockedColors: r.unlocked_colors || ['default'],
      unlockedStamps: r.unlocked_stamps || ['hello', 'lol'],
      friends: r.friends || [],
      friendRequests: r.friend_requests || [],
      createdAt: Number(r.created_at)
    };
  } else {
    const db = readLocalDb();
    return db.users[key] || null;
  }
}

async function saveUser(user) {
  const key = user.username.toLowerCase();
  if (pgPool) {
    await pgPool.query(`
      INSERT INTO app_users (username, password_hash, salt, coins, name_color, unlocked_colors, unlocked_stamps, friends, friend_requests, created_at)
      VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8::jsonb, $9::jsonb, $10)
      ON CONFLICT (username) DO UPDATE SET
        coins = EXCLUDED.coins,
        name_color = EXCLUDED.name_color,
        unlocked_colors = EXCLUDED.unlocked_colors,
        unlocked_stamps = EXCLUDED.unlocked_stamps,
        friends = EXCLUDED.friends,
        friend_requests = EXCLUDED.friend_requests
    `, [
      key,
      user.passwordHash,
      user.salt,
      user.coins,
      user.nameColor,
      JSON.stringify(user.unlockedColors),
      JSON.stringify(user.unlockedStamps),
      JSON.stringify(user.friends),
      JSON.stringify(user.friendRequests),
      user.createdAt
    ]);
  } else {
    const db = readLocalDb();
    db.users[key] = user;
    writeLocalDb(db);
  }
}

async function addReportAndCheckBan(ip, targetName) {
  const now = Date.now();
  if (pgPool) {
    await pgPool.query('INSERT INTO app_reports (target_ip, target_name, created_at) VALUES ($1, $2, $3)', [ip, targetName, now]);
    const res = await pgPool.query('SELECT COUNT(*) FROM app_reports WHERE target_ip = $1 AND created_at > $2', [ip, now - 24 * 60 * 60 * 1000]);
    const count = Number(res.rows[0].count);
    if (count >= REPORT_THRESHOLD) {
      await pgPool.query(`
        INSERT INTO app_bans (ip, unblock_at) VALUES ($1, $2)
        ON CONFLICT (ip) DO UPDATE SET unblock_at = EXCLUDED.unblock_at
      `, [ip, now + BAN_DURATION_MS]);
      return { count, banned: true };
    }
    return { count, banned: false };
  } else {
    const db = readLocalDb();
    db.reports.push({ targetIp: ip, targetName, createdAt: now });
    const recent = db.reports.filter(r => r.targetIp === ip && r.createdAt > now - 24 * 60 * 60 * 1000);
    let banned = false;
    if (recent.length >= REPORT_THRESHOLD) {
      db.bans[ip] = now + BAN_DURATION_MS;
      banned = true;
    }
    writeLocalDb(db);
    return { count: recent.length, banned };
  }
}

async function getRecentReports() {
  if (pgPool) {
    const res = await pgPool.query('SELECT target_ip, target_name, created_at FROM app_reports ORDER BY id DESC LIMIT 20');
    return res.rows.map(r => ({ targetIp: r.target_ip, targetName: r.target_name, createdAt: Number(r.created_at) }));
  } else {
    const db = readLocalDb();
    return db.reports.slice(-20).reverse();
  }
}

async function isIpBanned(ip) {
  const now = Date.now();
  if (pgPool) {
    const res = await pgPool.query('SELECT unblock_at FROM app_bans WHERE ip = $1', [ip]);
    if (res.rows.length === 0) return false;
    const unblockAt = Number(res.rows[0].unblock_at);
    if (now > unblockAt) {
      await pgPool.query('DELETE FROM app_bans WHERE ip = $1', [ip]);
      return false;
    }
    return true;
  } else {
    const db = readLocalDb();
    const unblockAt = db.bans[ip];
    if (!unblockAt) return false;
    if (now > unblockAt) {
      delete db.bans[ip];
      writeLocalDb(db);
      return false;
    }
    return true;
  }
}

// --- 認証ヘルパー ---
const activeTokens = new Map();
const onlineUserSockets = new Map();

function hashPassword(password, salt) {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

function sanitizeUserForClient(user) {
  return {
    username: user.displayName || user.username,
    coins: user.coins,
    nameColor: user.nameColor,
    unlockedColors: user.unlockedColors,
    unlockedStamps: user.unlockedStamps,
    friends: user.friends,
    friendRequests: user.friendRequests
  };
}

function isUserOnline(username) {
  const set = onlineUserSockets.get(username.toLowerCase());
  return Boolean(set && set.size > 0);
}

async function buildFriendStatusList(user) {
  const friendsWithStatus = (user.friends || []).map(f => ({
    username: f,
    online: isUserOnline(f)
  }));
  return {
    friends: friendsWithStatus,
    friendRequests: user.friendRequests || []
  };
}

// --- リアルタイムマッチング状態 ---
const queues = { text: [], voice: [] };
const userState = new Map();
const rooms = new Map();
const lastPartnerMap = new Map();
const lastMsgTime = new Map();

function broadcastOnlineCount() {
  io.emit('online-count', io.engine.clientsCount);
}

function getClientIp(socket) {
  const forwarded = socket.handshake.headers['x-forwarded-for'];
  if (forwarded) return forwarded.split(',')[0].trim();
  return socket.handshake.address;
}

function containsNgWord(text) {
  const lower = text.toLowerCase();
  return NG_WORDS.some(word => lower.includes(word.toLowerCase()));
}

function verifyOwnerKey(candidateKey) {
  if (!OWNER_SECRET || typeof candidateKey !== 'string') return false;
  return candidateKey.trim() === OWNER_SECRET;
}

function sanitizeNicknameAndOwner(rawNickname, ownerKey) {
  let isOwner = verifyOwnerKey(ownerKey);
  let nameStr = typeof rawNickname === 'string' ? rawNickname.trim() : '';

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
    if (tag && !containsNgWord(tag) && !cleaned.includes(tag)) cleaned.push(tag);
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
    if (removed && removed.fallbackTimer) clearTimeout(removed.fallbackTimer);
  }
}

function leaveCurrentRoom(socket) {
  const state = userState.get(socket.id);
  if (!state) return;

  removeFromQueue(socket.id, state.mode);

  if (state.roomId) {
    const room = rooms.get(state.roomId);
    if (room && room.voiceTimer) {
      clearTimeout(room.voiceTimer);
    }
    rooms.delete(state.roomId);
    socket.to(state.roomId).emit('partner-left');
    socket.leave(state.roomId);
  }

  userState.delete(socket.id);
}

async function grantRoomCoins(roomId, amount, reasonText) {
  const room = rooms.get(roomId);
  if (!room || room.rewarded) return;
  room.rewarded = true;

  for (const sid of room.users) {
    const st = userState.get(sid);
    const targetSocket = io.sockets.sockets.get(sid);
    if (!st || !targetSocket) continue;

    if (st.isOwner) {
      targetSocket.emit('system-notice', `👑 ${reasonText}（管理者は無制限コイン所持中 ∞）`);
      continue;
    }

    if (st.accountUsername) {
      const user = await getUser(st.accountUsername);
      if (user) {
        user.coins += amount;
        await saveUser(user);
        targetSocket.emit('coins-updated', {
          coins: user.coins,
          earned: amount,
          reason: reasonText
        });
      }
    } else {
      targetSocket.emit('system-notice', `💡 会員登録してログインすると、今の会話で +${amount} コイン獲得できます！`);
    }
  }
}

function createMatch(socketA, infoA, socketB, infoB, mode, sharedTags) {
  removeFromQueue(socketA.id, mode);
  removeFromQueue(socketB.id, mode);

  const roomId = `room_${socketA.id}_${socketB.id}_${Date.now()}`;
  socketA.join(roomId);
  socketB.join(roomId);

  userState.set(socketA.id, {
    mode,
    roomId,
    nickname: infoA.nickname,
    isOwner: infoA.isOwner,
    accountUsername: infoA.accountUsername,
    nameColor: infoA.nameColor
  });
  userState.set(socketB.id, {
    mode,
    roomId,
    nickname: infoB.nickname,
    isOwner: infoB.isOwner,
    accountUsername: infoB.accountUsername,
    nameColor: infoB.nameColor
  });

  const roomData = {
    mode,
    users: [socketA.id, socketB.id],
    msgCounts: { [socketA.id]: 0, [socketB.id]: 0 },
    rewarded: false,
    voiceTimer: null
  };

  if (mode === 'voice') {
    roomData.voiceTimer = setTimeout(() => {
      grantRoomCoins(roomId, VOICE_REWARD_COINS, `${VOICE_REWARD_SECONDS}秒以上の通話達成ボーナス！`);
    }, VOICE_REWARD_SECONDS * 1000);
  }
  rooms.set(roomId, roomData);

  const ipA = getClientIp(socketA);
  const ipB = getClientIp(socketB);
  lastPartnerMap.set(socketA.id, {
    ip: ipB,
    socketId: socketB.id,
    nickname: infoB.nickname,
    reported: false,
    isOwner: infoB.isOwner,
    accountUsername: infoB.accountUsername
  });
  lastPartnerMap.set(socketB.id, {
    ip: ipA,
    socketId: socketA.id,
    nickname: infoA.nickname,
    reported: false,
    isOwner: infoA.isOwner,
    accountUsername: infoA.accountUsername
  });

  const iceServers = getIceServers();
  const canFriend = Boolean(infoA.accountUsername && infoB.accountUsername && infoA.accountUsername.toLowerCase() !== infoB.accountUsername.toLowerCase());

  socketA.emit('matched', {
    mode,
    initiator: true,
    iceServers,
    partnerNickname: infoB.nickname,
    partnerIsOwner: infoB.isOwner,
    partnerColor: infoB.nameColor,
    partnerAccount: canFriend ? infoB.accountUsername : null,
    partnerCanReceiveGift: Boolean(infoB.accountUsername),
    sharedTags
  });

  socketB.emit('matched', {
    mode,
    initiator: false,
    iceServers,
    partnerNickname: infoA.nickname,
    partnerIsOwner: infoA.isOwner,
    partnerColor: infoA.nameColor,
    partnerAccount: canFriend ? infoA.accountUsername : null,
    partnerCanReceiveGift: Boolean(infoA.accountUsername),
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

io.on('connection', async (socket) => {
  const clientIp = getClientIp(socket);
  broadcastOnlineCount();

  if (await isIpBanned(clientIp)) {
    socket.emit('banned', '通報が規定回数に達したため、一時的に利用が制限されています。');
    socket.disconnect(true);
    return;
  }

  let loggedInUsername = null;
  let socketIsOwner = false;

  function bindSocketToAccount(username) {
    const key = username.toLowerCase();
    loggedInUsername = key;
    if (!onlineUserSockets.has(key)) onlineUserSockets.set(key, new Set());
    onlineUserSockets.get(key).add(socket.id);
  }

  function unbindSocketFromAccount() {
    if (!loggedInUsername) return;
    const set = onlineUserSockets.get(loggedInUsername);
    if (set) {
      set.delete(socket.id);
      if (set.size === 0) onlineUserSockets.delete(loggedInUsername);
    }
    loggedInUsername = null;
  }

  socket.emit('shop-catalog', { colors: NAME_COLORS, stamps: STAMPS });

  socket.on('verify-owner', (ownerKey) => {
    const valid = verifyOwnerKey(ownerKey);
    if (valid) socketIsOwner = true;
    socket.emit('owner-verified', valid);
  });

  // --- アカウント登録 ---
  socket.on('auth-register', async ({ username, password }) => {
    try {
      if (typeof username !== 'string' || typeof password !== 'string') return;
      const cleanName = username.trim();
      if (!/^[a-zA-Z0-9_]{3,16}$/.test(cleanName)) {
        socket.emit('auth-error', 'ユーザーIDは3〜16文字の半角英数字（_可）で入力してください。');
        return;
      }
      if (password.length < 4 || password.length > 50) {
        socket.emit('auth-error', 'パスワードは4文字以上で設定してください。');
        return;
      }
      if (containsNgWord(cleanName)) {
        socket.emit('auth-error', '使用できない文字列が含まれています。');
        return;
      }

      const existing = await getUser(cleanName);
      if (existing) {
        socket.emit('auth-error', 'そのユーザーIDはすでに使われています。');
        return;
      }

      const salt = crypto.randomBytes(16).toString('hex');
      const passwordHash = hashPassword(password, salt);
      const newUser = {
        username: cleanName.toLowerCase(),
        displayName: cleanName,
        passwordHash,
        salt,
        coins: INITIAL_COINS,
        nameColor: 'default',
        unlockedColors: ['default'],
        unlockedStamps: ['hello', 'lol'],
        friends: [],
        friendRequests: [],
        createdAt: Date.now()
      };
      await saveUser(newUser);

      const token = crypto.randomBytes(24).toString('hex');
      activeTokens.set(token, newUser.username);
      bindSocketToAccount(newUser.username);

      const friendData = await buildFriendStatusList(newUser);
      socket.emit('auth-success', {
        token,
        user: sanitizeUserForClient(newUser),
        ...friendData,
        isNew: true
      });
    } catch (err) {
      console.error('register error:', err);
      socket.emit('auth-error', '登録処理中にエラーが発生しました。');
    }
  });

  // --- ログイン ---
  socket.on('auth-login', async ({ username, password }) => {
    try {
      if (typeof username !== 'string' || typeof password !== 'string') return;
      const user = await getUser(username.trim());
      if (!user) {
        socket.emit('auth-error', 'ユーザーIDまたはパスワードが違います。');
        return;
      }
      const attemptHash = hashPassword(password, user.salt);
      if (attemptHash !== user.passwordHash) {
        socket.emit('auth-error', 'ユーザーIDまたはパスワードが違います。');
        return;
      }

      const token = crypto.randomBytes(24).toString('hex');
      activeTokens.set(token, user.username);
      bindSocketToAccount(user.username);

      const friendData = await buildFriendStatusList(user);
      socket.emit('auth-success', {
        token,
        user: sanitizeUserForClient(user),
        ...friendData,
        isNew: false
      });
    } catch (err) {
      console.error('login error:', err);
      socket.emit('auth-error', 'ログイン中にエラーが発生しました。');
    }
  });

  // --- 自動トークンログイン ---
  socket.on('auth-token', async (token) => {
    if (typeof token !== 'string') return;
    const uname = activeTokens.get(token);
    if (!uname) {
      socket.emit('auth-token-invalid');
      return;
    }
    const user = await getUser(uname);
    if (!user) {
      socket.emit('auth-token-invalid');
      return;
    }
    bindSocketToAccount(user.username);
    const friendData = await buildFriendStatusList(user);
    socket.emit('auth-success', {
      token,
      user: sanitizeUserForClient(user),
      ...friendData,
      isNew: false
    });
  });

  socket.on('auth-logout', (token) => {
    if (typeof token === 'string') activeTokens.delete(token);
    unbindSocketFromAccount();
  });

  // --- ショップ購入・装備（管理者はコイン消費なしで全解放） ---
  socket.on('shop-action', async ({ type, itemId, ownerKey }) => {
    const isOwner = socketIsOwner || verifyOwnerKey(ownerKey);
    if (!loggedInUsername && !isOwner) {
      socket.emit('system-notice', 'ショップを利用するにはログインが必要です。');
      return;
    }
    if (!loggedInUsername && isOwner) {
      socket.emit('shop-error', '色の保存にはログインが必要です（スタンプはログインなしでも全種類使えます！）。');
      return;
    }

    const user = await getUser(loggedInUsername);
    if (!user) return;

    if (type === 'color') {
      const colorInfo = NAME_COLORS[itemId];
      if (!colorInfo) return;

      if (user.unlockedColors.includes(itemId) || isOwner) {
        if (!user.unlockedColors.includes(itemId)) user.unlockedColors.push(itemId);
        user.nameColor = itemId;
        await saveUser(user);
        socket.emit('user-updated', sanitizeUserForClient(user));
        return;
      }

      if (user.coins < colorInfo.price) {
        socket.emit('shop-error', 'コインが足りません！会話してコインを貯めましょう。');
        return;
      }

      user.coins -= colorInfo.price;
      user.unlockedColors.push(itemId);
      user.nameColor = itemId;
      await saveUser(user);
      socket.emit('user-updated', sanitizeUserForClient(user));
    } else if (type === 'stamp') {
      const stampInfo = STAMPS[itemId];
      if (!stampInfo) return;
      if (stampInfo.ownerOnly && !isOwner) {
        socket.emit('shop-error', 'このスタンプは管理者（OWNER）専用です。');
        return;
      }
      if (user.unlockedStamps.includes(itemId)) return;

      if (!isOwner) {
        if (user.coins < stampInfo.price) {
          socket.emit('shop-error', 'コインが足りません！');
          return;
        }
        user.coins -= stampInfo.price;
      }
      user.unlockedStamps.push(itemId);
      await saveUser(user);
      socket.emit('user-updated', sanitizeUserForClient(user));
    }
  });

  // --- コインギフト送信（会話中の相手へプレゼント） ---
  socket.on('gift-coins', async ({ amount, ownerKey }) => {
    try {
      const state = userState.get(socket.id);
      if (!state || !state.roomId) {
        socket.emit('system-notice', '会話中のみコインを贈ることができます。');
        return;
      }

      const room = rooms.get(state.roomId);
      if (!room) return;

      const partnerSocketId = room.users.find(id => id !== socket.id);
      const partnerState = partnerSocketId ? userState.get(partnerSocketId) : null;
      const partnerSocket = partnerSocketId ? io.sockets.sockets.get(partnerSocketId) : null;

      if (!partnerState || !partnerSocket) {
        socket.emit('system-notice', '相手が見つかりませんでした。');
        return;
      }

      const isOwner = state.isOwner || socketIsOwner || verifyOwnerKey(ownerKey);
      const allowedAmounts = isOwner ? [10, 50, 100, 500, 1000] : [10, 50, 100, 500];
      const giftAmount = Number(amount);

      if (!allowedAmounts.includes(giftAmount)) {
        socket.emit('system-notice', '指定されたコイン数は贈れません。');
        return;
      }

      if (!loggedInUsername && !isOwner) {
        socket.emit('system-notice', 'コインを贈るにはログインが必要です。');
        return;
      }

      if (!partnerState.accountUsername) {
        socket.emit('system-notice', '相手はゲスト利用中のためコインを受け取れません（相手にログインしてもらうと贈れます）。');
        return;
      }

      if (loggedInUsername && loggedInUsername === partnerState.accountUsername.toLowerCase()) {
        socket.emit('system-notice', '自分自身のアカウントには贈れません。');
        return;
      }

      const receiver = await getUser(partnerState.accountUsername);
      if (!receiver) {
        socket.emit('system-notice', '相手のアカウント情報が見つかりませんでした。');
        return;
      }

      // 一般ユーザーの場合は残高チェックと減算、管理者は無制限なので減らない！
      let senderRemainingCoins = null;
      if (!isOwner) {
        const sender = await getUser(loggedInUsername);
        if (!sender) return;
        if (sender.coins < giftAmount) {
          socket.emit('system-notice', `コインが足りません（現在の所持コイン: ${sender.coins}枚）`);
          return;
        }
        sender.coins -= giftAmount;
        await saveUser(sender);
        senderRemainingCoins = sender.coins;
      } else if (loggedInUsername) {
        const sender = await getUser(loggedInUsername);
        if (sender) senderRemainingCoins = sender.coins;
      }

      receiver.coins += giftAmount;
      await saveUser(receiver);

      socket.emit('gift-sent', {
        amount: giftAmount,
        toNickname: partnerState.nickname,
        remainingCoins: senderRemainingCoins,
        isOwner
      });

      partnerSocket.emit('gift-received', {
        amount: giftAmount,
        fromNickname: state.nickname,
        fromIsOwner: isOwner,
        newCoins: receiver.coins
      });
    } catch (err) {
      console.error('gift-coins error:', err);
      socket.emit('system-notice', 'コインギフトの処理中にエラーが発生しました。');
    }
  });

  // --- フレンド申請・承認・一覧更新 ---
  socket.on('refresh-friends', async () => {
    if (!loggedInUsername) return;
    const user = await getUser(loggedInUsername);
    if (!user) return;
    const friendData = await buildFriendStatusList(user);
    socket.emit('friends-updated', friendData);
  });

  socket.on('friend-request', async (targetUsername) => {
    if (!loggedInUsername || typeof targetUsername !== 'string') return;
    const sender = await getUser(loggedInUsername);
    const target = await getUser(targetUsername);
    if (!sender || !target || sender.username === target.username) return;

    const senderDisplay = sender.displayName || sender.username;
    const targetDisplay = target.displayName || target.username;

    if (sender.friends.some(f => f.toLowerCase() === target.username)) {
      socket.emit('system-notice', 'すでにフレンド登録されています。');
      return;
    }

    if (sender.friendRequests.some(r => r.toLowerCase() === target.username)) {
      sender.friendRequests = sender.friendRequests.filter(r => r.toLowerCase() !== target.username);
      if (!sender.friends.includes(targetDisplay)) sender.friends.push(targetDisplay);
      if (!target.friends.includes(senderDisplay)) target.friends.push(senderDisplay);
      await saveUser(sender);
      await saveUser(target);
      socket.emit('friends-updated', await buildFriendStatusList(sender));
      socket.emit('system-notice', `🎉 ${targetDisplay} さんと相互フレンドになりました！`);
      return;
    }

    if (!target.friendRequests.some(r => r.toLowerCase() === sender.username)) {
      target.friendRequests.push(senderDisplay);
      await saveUser(target);
    }

    socket.emit('system-notice', `🤝 ${targetDisplay} さんにフレンド申請を送りました！`);

    const targetSockets = onlineUserSockets.get(target.username);
    if (targetSockets) {
      const targetFriendData = await buildFriendStatusList(target);
      for (const sid of targetSockets) {
        io.to(sid).emit('friends-updated', targetFriendData);
        io.to(sid).emit('system-notice', `💌 ${senderDisplay} さんからフレンド申請が届きました！`);
      }
    }
  });

  socket.on('friend-accept', async (requesterUsername) => {
    if (!loggedInUsername || typeof requesterUsername !== 'string') return;
    const me = await getUser(loggedInUsername);
    const requester = await getUser(requesterUsername);
    if (!me || !requester) return;

    const meDisplay = me.displayName || me.username;
    const reqDisplay = requester.displayName || requester.username;

    me.friendRequests = me.friendRequests.filter(r => r.toLowerCase() !== requester.username);
    if (!me.friends.some(f => f.toLowerCase() === requester.username)) me.friends.push(reqDisplay);
    if (!requester.friends.some(f => f.toLowerCase() === me.username)) requester.friends.push(meDisplay);

    await saveUser(me);
    await saveUser(requester);

    socket.emit('friends-updated', await buildFriendStatusList(me));

    const reqSockets = onlineUserSockets.get(requester.username);
    if (reqSockets) {
      const reqFriendData = await buildFriendStatusList(requester);
      for (const sid of reqSockets) {
        io.to(sid).emit('friends-updated', reqFriendData);
      }
    }
  });

  // --- フレンドへの直接招待 ---
  socket.on('friend-invite', async ({ targetUsername, mode }) => {
    if (!loggedInUsername || typeof targetUsername !== 'string') return;
    if (mode !== 'text' && mode !== 'voice') return;
    const me = await getUser(loggedInUsername);
    if (!me) return;
    if (!me.friends.some(f => f.toLowerCase() === targetUsername.toLowerCase())) return;

    const targetSockets = onlineUserSockets.get(targetUsername.toLowerCase());
    if (!targetSockets || targetSockets.size === 0) {
      socket.emit('invite-notice', '相手は現在オフラインです。');
      return;
    }

    const fromDisplay = me.displayName || me.username;
    for (const sid of targetSockets) {
      io.to(sid).emit('friend-invite-received', {
        fromUsername: fromDisplay,
        fromSocketId: socket.id,
        mode
      });
    }
    socket.emit('invite-notice', `${targetUsername} さんに${mode === 'voice' ? '音声通話' : 'チャット'}の招待を送りました！`);
  });

  socket.on('friend-invite-accept', async ({ fromSocketId, mode }) => {
    if (!loggedInUsername) return;
    const inviterSocket = io.sockets.sockets.get(fromSocketId);
    if (!inviterSocket) {
      socket.emit('invite-notice', '相手の接続が切れています。');
      return;
    }

    const me = await getUser(loggedInUsername);
    const inviterState = userState.get(fromSocketId);
    const inviterAccountName = inviterState && inviterState.accountUsername ? inviterState.accountUsername : null;
    const inviterUser = inviterAccountName ? await getUser(inviterAccountName) : null;

    leaveCurrentRoom(inviterSocket);
    leaveCurrentRoom(socket);

    const infoA = {
      nickname: inviterUser ? (inviterUser.displayName || inviterUser.username) : 'フレンド',
      isOwner: Boolean(inviterState && inviterState.isOwner),
      accountUsername: inviterUser ? inviterUser.username : null,
      nameColor: inviterUser ? inviterUser.nameColor : 'default'
    };
    const infoB = {
      nickname: me ? (me.displayName || me.username) : 'フレンド',
      isOwner: socketIsOwner,
      accountUsername: me ? me.username : null,
      nameColor: me ? me.nameColor : 'default'
    };

    createMatch(inviterSocket, infoA, socket, infoB, mode, ['フレンド招待']);
  });

  // --- マッチング待機キュー参加 ---
  socket.on('join-queue', async (payload) => {
    if (await isIpBanned(clientIp)) {
      socket.emit('banned', '利用が制限されています。');
      return;
    }

    const mode = payload && payload.mode;
    if (mode !== 'text' && mode !== 'voice') return;

    leaveCurrentRoom(socket);
    lastPartnerMap.delete(socket.id);

    const { nickname, isOwner } = sanitizeNicknameAndOwner(payload.nickname, payload.ownerKey);
    if (isOwner) socketIsOwner = true;
    const tags = sanitizeTags(payload.tags);

    let nameColor = 'default';
    let finalNickname = nickname;
    if (loggedInUsername) {
      const user = await getUser(loggedInUsername);
      if (user) {
        nameColor = user.nameColor || 'default';
        if (!payload.nickname || !payload.nickname.trim()) {
          finalNickname = user.displayName || user.username;
        }
      }
    }

    const myInfo = {
      socketId: socket.id,
      nickname: finalNickname,
      tags,
      isOwner,
      accountUsername: loggedInUsername,
      nameColor,
      fallbackTimer: null
    };

    if (isOwner) socket.emit('owner-verified', true);

    const matched = findAndMatchPartner(socket, mode, myInfo, tags.length === 0);
    if (matched) return;

    userState.set(socket.id, {
      mode,
      roomId: null,
      nickname: finalNickname,
      isOwner,
      accountUsername: loggedInUsername,
      nameColor
    });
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

  // --- チャットメッセージ＆スタンプ送信 ---
  socket.on('chat-message', async (payload) => {
    const state = userState.get(socket.id);
    if (!state || !state.roomId || state.mode !== 'text') return;

    const now = Date.now();
    const prevTime = lastMsgTime.get(socket.id) || 0;
    if (now - prevTime < MIN_MSG_INTERVAL_MS) {
      socket.emit('system-notice', '送信間隔が短すぎます。少し待ってから送信してください。');
      return;
    }
    lastMsgTime.set(socket.id, now);

    let text = '';
    let stampId = null;
    let stampEmoji = null;
    let isPremiumStamp = false;
    let isOwnerStamp = false;

    if (payload && typeof payload === 'object' && payload.stampId) {
      const stamp = STAMPS[payload.stampId];
      if (!stamp) return;

      if (stamp.ownerOnly && !state.isOwner) {
        socket.emit('system-notice', 'この超派手スタンプは管理者（OWNER）専用です！');
        return;
      }

      if (stamp.price > 0 && !state.isOwner) {
        if (!state.accountUsername) return;
        const user = await getUser(state.accountUsername);
        if (!user || !user.unlockedStamps.includes(payload.stampId)) return;
      }
      stampId = payload.stampId;
      stampEmoji = stamp.emoji;
      isPremiumStamp = Boolean(stamp.premium);
      isOwnerStamp = Boolean(stamp.ownerOnly);
      text = stamp.label;
    } else {
      const rawText = typeof payload === 'string' ? payload : (payload && payload.text);
      if (typeof rawText !== 'string') return;
      text = rawText.trim().slice(0, 500);
      if (!text) return;
      if (!state.isOwner && containsNgWord(text)) {
        socket.emit('system-notice', '不適切な表現またはURLが含まれているため送信できませんでした。');
        return;
      }
    }

    const msgId = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    socket.emit('chat-message-sent', {
      msgId,
      text,
      stampId,
      stampEmoji,
      isPremiumStamp,
      isOwnerStamp,
      isOwner: state.isOwner,
      nameColor: state.nameColor
    });
    socket.to(state.roomId).emit('chat-message', {
      msgId,
      text,
      stampId,
      stampEmoji,
      isPremiumStamp,
      isOwnerStamp,
      nickname: state.nickname,
      isOwner: state.isOwner,
      nameColor: state.nameColor
    });

    const room = rooms.get(state.roomId);
    if (room && !room.rewarded) {
      room.msgCounts[socket.id] = (room.msgCounts[socket.id] || 0) + 1;
      const counts = Object.values(room.msgCounts);
      if (counts.length === 2 && counts[0] >= CHAT_REWARD_TURNS && counts[1] >= CHAT_REWARD_TURNS) {
        await grantRoomCoins(state.roomId, CHAT_REWARD_COINS, `${CHAT_REWARD_TURNS}往復チャット達成ボーナス！`);
      }
    }
  });

  socket.on('message-reaction', ({ msgId, emoji }) => {
    const state = userState.get(socket.id);
    if (!state || !state.roomId || state.mode !== 'text') return;
    if (typeof msgId !== 'string' || !ALLOWED_EMOJIS.includes(emoji)) return;
    socket.to(state.roomId).emit('partner-reaction', { msgId, emoji });
  });

  socket.on('signal', (data) => {
    const state = userState.get(socket.id);
    if (state && state.roomId && state.mode === 'voice') {
      socket.to(state.roomId).emit('signal', data);
    }
  });

  // --- 通報処理 ---
  socket.on('report-partner', async () => {
    const target = lastPartnerMap.get(socket.id);
    if (!target || target.reported) {
      socket.emit('system-notice', '通報対象の相手がいないか、既に通報済みです。');
      return;
    }

    target.reported = true;
    if (!target.isOwner) {
      const result = await addReportAndCheckBan(target.ip, target.nickname);
      console.log(`[REPORT] IP: ${target.ip} (${target.nickname}) 累計: ${result.count}回`);

      if (result.banned) {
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

  socket.on('owner-broadcast-notice', (payload) => {
    const msgText = typeof payload === 'string' ? payload : (payload && payload.message);
    const key = typeof payload === 'object' && payload ? payload.ownerKey : undefined;
    const valid = socketIsOwner || verifyOwnerKey(key);
    if (!valid) return;
    if (typeof msgText !== 'string') return;
    const cleanMsg = msgText.trim().slice(0, 240);
    if (!cleanMsg) return;
    if (verifyOwnerKey(key)) socketIsOwner = true;
    io.emit('owner-global-notice', {
      message: cleanMsg,
      sentAt: Date.now()
    });
  });

  socket.on('owner-get-reports', async (ownerKey) => {
    if (!socketIsOwner && !verifyOwnerKey(ownerKey)) return;
    const reports = await getRecentReports();
    socket.emit('owner-reports-list', reports);
  });

  socket.on('leave', () => leaveCurrentRoom(socket));
  socket.on('disconnect', () => {
    leaveCurrentRoom(socket);
    unbindSocketFromAccount();
    lastMsgTime.delete(socket.id);
    setTimeout(broadcastOnlineCount, 100);
  });
});

const PORT = process.env.PORT || 3000;
initStorage().then(() => {
  server.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
  });
}).catch(err => {
  console.error('Failed to start server:', err);
});
