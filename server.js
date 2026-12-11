'use strict';

const express = require('express');
const compression = require('compression');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { Server } = require('socket.io');

let Pool = null;
try {
  ({ Pool } = require('pg'));
} catch (_) {}

const PORT = Number(process.env.PORT || 3000);
const OWNER_KEY = String(process.env.OWNER_KEY || 'owner2026').trim();
const DATABASE_URL = String(process.env.DATABASE_URL || '').trim();

const app = express();
app.disable('x-powered-by');
app.use(compression({ threshold: 512 }));

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' },
  perMessageDeflate: { threshold: 512 },
  pingInterval: 25000,
  pingTimeout: 20000
});

// ==========================================
// 1. 負荷監視トラッカー（管理者API /api/admin/load 用）
// ==========================================
const loadMetrics = {
  startedAt: Date.now(),
  httpRequests: 0,
  wsEventsIn: 0,
  wsEventsOut: 0,
  bytesOut: 0,
  peakSockets: 0,
  recentLatencyMs: []
};

app.use((req, res, next) => {
  const t0 = process.hrtime.bigint();
  loadMetrics.httpRequests++;
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    loadMetrics.recentLatencyMs.push(ms);
    if (loadMetrics.recentLatencyMs.length > 200) loadMetrics.recentLatencyMs.shift();
  });
  next();
});

// 静的ファイル配信（index.html は圧縮＋キャッシュ最適化、UIは一切未変更）
app.use(express.static(path.join(__dirname, 'public'), {
  etag: true,
  lastModified: true,
  maxAge: '1h',
  setHeaders(res, filePath) {
    if (filePath.endsWith('index.html')) {
      res.setHeader('Cache-Control', 'public, max-age=60, must-revalidate');
    }
  }
}));

// ==========================================
// 2. カタログ＆お題データ（元の index.html の全IDに完全対応）
// ==========================================
const SHOP_CATALOG = {
  colors: {
    default: { label: 'デフォルト', price: 0 },
    red:     { label: 'ルビーレッド', price: 80 },
    blue:    { label: 'オーシャンブルー', price: 80 },
    green:   { label: 'エメラルド', price: 80 },
    gold:    { label: 'ロイヤルゴールド', price: 250 },
    neon:    { label: 'ネオンパープル', price: 400 },
    aurora:  { label: 'オーロラグラデ', price: 1200 },
    galaxy:  { label: 'ギャラクシー', price: 3000 },
    legend_rainbow: { label: '伝説レインボー', price: 10000 }
  },
  stamps: {
    hello:        { emoji: '👋', label: 'よろしく！', price: 0, desc: '基本スタンプ' },
    lol:          { emoji: '😂', label: '爆笑', price: 0, desc: '基本スタンプ' },
    heart:        { emoji: '❤️', label: 'ハート', price: 60, desc: '鼓動アニメ＆効果音' },
    party:        { emoji: '🎉', label: 'お祝い', price: 100, desc: '紙吹雪エフェクト付き', premium: true },
    fire:         { emoji: '🔥', label: '燃える！', price: 120, desc: '炎アニメ＆サウンド', premium: true },
    plead:        { emoji: '🥺', label: 'ぴえん', price: 90, desc: '震えるアニメ＆効果音' },
    clap:         { emoji: '👏', label: '拍手', price: 80, desc: '拍手SE付き' },
    sparkle:      { emoji: '✨', label: 'キラキラ', price: 150, desc: '回転フラッシュSE付き', premium: true },
    supernova:    { emoji: '🌟', label: '超新星', price: 600, desc: '画面フラッシュ＆流星群', vip: true },
    thunderbolt:  { emoji: '⚡', label: '雷撃', price: 800, desc: '稲妻フラッシュ＆衝撃音', vip: true },
    galaxy_burst: { emoji: '🌌', label: '銀河爆発', price: 1500, desc: 'レインボー閃光＆紙吹雪', vip: true },
    owner_crown:  { emoji: '👑', label: '王冠降臨', price: 0, desc: 'ゴールド閃光＆コイン雨', ownerOnly: true },
    owner_meteor: { emoji: '☄️', label: '流星群', price: 0, desc: '宇宙フラッシュ＆隕石演出', ownerOnly: true },
    owner_dragon: { emoji: '🐉', label: '龍神召喚', price: 0, desc: '虹色フラッシュ＆咆哮', ownerOnly: true },
    owner_bigbang:{ emoji: '💥', label: 'ビッグバン', price: 0, desc: '画面全体レインボー爆発', ownerOnly: true }
  }
};

const TOPICS = [
  '最近ハマっているゲームやアプリは？', '人生で一番笑った出来事は？', '休日の理想の過ごし方は？',
  '好きな食べ物ベスト3は？', 'タイムマシンがあったら過去と未来どっちに行く？', '最近観て面白かった映画・アニメ・YouTubeは？',
  '朝型？夜型？一番元気な時間帯は？', '宝くじで1億円当たったら最初に何をする？', '今までで一番美味しかった旅行先のご飯は？',
  'インドア派？アウトドア派？', 'カラオケの十八番（おはこ）は？', '無人島に1つだけ持っていくなら何？',
  '最近買ってよかったものは？', '子どもの頃の将来の夢は何だった？', '苦手な食べ物・克服した食べ物は？',
  '学生時代の一番の思い出は？', '猫派？犬派？それとも他の動物派？', 'ストレス解消法は何？',
  '今一番行きたい場所・国は？', 'コンビニでつい買ってしまう商品は？', '超能力が1つ使えるなら何が欲しい？',
  '好きな季節とその理由は？', '最近びっくりしたニュースや出来事は？', '自分の性格を一言で表すと？',
  '寝る前のルーティンはある？', '一番好きな漫画・小説は？', 'ラーメンは何味派？（醤油・味噌・塩・豚骨）',
  '今までで一番緊張した瞬間は？', '実は密かに自慢できる特技は？', 'スマホの待ち受け画面は何にしてる？',
  '夏祭りといえば何が一番楽しみ？', '好きな音楽のジャンルやアーティストは？', '朝ごはんはパン派？ごはん派？',
  'もし1日だけ動物になれるなら何になる？', '最近観た夢で印象に残っているものは？', '友達に勧めたい作品は？',
  'お寿司で絶対に頼むネタは？', '雨が降った日の過ごし方は？', '運動は得意？好きなスポーツは？',
  '一番長く続けている趣味は？', '今一番欲しいスキル・資格は？', '好きなアイス・スイーツは？',
  '夜更かしするときは何をしてる？', '今までで一番感動した作品は？', '旅行は計画きっちり派？行き当たりばったり派？',
  '好きな色とその理由は？', '最近挑戦してみたことはある？', '10年後の自分はどうなっていたい？',
  '理想のルームシェア相手はどんな人？', '今日あったちょっとした良いことは？'
];

const OX_QUESTIONS = [
  { category: '科学・宇宙の難問', statement: '金星は太陽系で最も太陽に近い惑星ではないが、表面温度は水星よりも高い。', answer: 'O', explanation: '金星は厚い二酸化炭素の大気による温室効果で平均約460℃に達し、水星より高温です。' },
  { category: '日本地理の難問', statement: '日本の都道府県で、面積が最も小さいのは香川県ではなく大阪府である。', answer: 'X', explanation: '最小は香川県（約1,877㎢）、2番目が大阪府（約1,905㎢）です。' },
  { category: '生物の難問', statement: 'タコの心臓は1つだが、脳は全部で9つある。', answer: 'X', explanation: 'タコは心臓が3つ、脳が9つ（中央の脳1つ＋8本の腕に神経節）あります。' },
  { category: '世界史の難問', statement: 'エッフェル塔は夏の暑さによる金属の熱膨張で、冬よりも最大約15cm高くなる。', answer: 'O', explanation: '鉄の熱膨張により夏季は高さが約15cmほど伸びます。' },
  { category: '雑学・言葉の難問', statement: '「ししゃも」としてスーパーで安価に売られている魚の多くは、実は別の魚「カペリン（カラフトシシャモ）」である。', answer: 'O', explanation: '本物のシシャモは北海道太平洋岸固有種で希少であり、多くは輸入のカペリンです。' }
];

const ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' }
];

// ==========================================
// 3. インメモリ状態＆永続化（PostgreSQL対応＋高速メモリキャッシュ）
// ==========================================
const users = new Map();         // usernameLower -> userObj
const sessions = new Map();      // token -> usernameLower
const onlineUsers = new Map();   // usernameLower -> socketId
const socketMeta = new Map();    // socketId -> meta
const waitingText = [];          // socketId[]
const waitingVoice = [];         // socketId[]
const rooms = new Map();         // roomId -> roomObj
const reportsLog = [];
const inquiriesLog = [];
const ngWordsSet = new Set(['死ね', '殺す', 'バカ', 'アホ', '詐欺', '違法']);

let onlineBoost = 0;
let activePoll = null;           // { pollId, question, mode, allowFreeComment, responses: Map }
let oxGameState = null;          // 進行中クイズ状態

let pool = null;
if (DATABASE_URL && Pool) {
  pool = new Pool({
    connectionString: DATABASE_URL,
    ssl: DATABASE_URL.includes('localhost') ? false : { rejectUnauthorized: false },
    max: 10
  });
}

async function initDb() {
  if (!pool) return;
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS rt_kv (
        k TEXT PRIMARY KEY,
        v JSONB NOT NULL
      );
    `);
    const res = await pool.query('SELECT k, v FROM rt_kv');
    for (const row of res.rows) {
      if (row.k === 'users' && typeof row.v === 'object' && row.v) {
        for (const [uKey, uVal] of Object.entries(row.v)) {
          users.set(uKey, uVal);
        }
      } else if (row.k === 'ngWords' && Array.isArray(row.v)) {
        ngWordsSet.clear();
        row.v.forEach(w => ngWordsSet.add(w));
      } else if (row.k === 'reports' && Array.isArray(row.v)) {
        reportsLog.push(...row.v.slice(0, 100));
      } else if (row.k === 'inquiries' && Array.isArray(row.v)) {
        inquiriesLog.push(...row.v.slice(0, 100));
      }
    }
    console.log('[DB] Loaded state from PostgreSQL');
  } catch (err) {
    console.error('[DB] Init skipped/error:', err.message);
  }
}

let saveTimer = null;
function schedulePersist() {
  if (!pool || saveTimer) return;
  saveTimer = setTimeout(async () => {
    saveTimer = null;
    try {
      const usersObj = Object.fromEntries(users.entries());
      await pool.query(
        `INSERT INTO rt_kv (k, v) VALUES ('users', $1::jsonb), ('ngWords', $2::jsonb), ('reports', $3::jsonb), ('inquiries', $4::jsonb)
         ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v`,
        [
          JSON.stringify(usersObj),
          JSON.stringify(Array.from(ngWordsSet)),
          JSON.stringify(reportsLog.slice(0, 100)),
          JSON.stringify(inquiriesLog.slice(0, 100))
        ]
      );
    } catch (err) {
      console.error('[DB] Persist error:', err.message);
    }
  }, 3000);
}

// ==========================================
// 4. ヘルパー関数
// ==========================================
function getTodayKey() {
  const now = new Date(Date.now() + 9 * 3600 * 1000);
  return now.toISOString().slice(0, 10);
}

function ensureDailyState(user) {
  const today = getTodayKey();
  if (!user.daily || user.daily.date !== today) {
    user.daily = {
      date: today,
      quests: [
        { id: 'login', title: '本日ログインする', target: 1, current: 1, reward: 15, completed: true, claimed: false },
        { id: 'talk1', title: '1回会話・通話を成立させる', target: 1, current: 0, reward: 25, completed: false, claimed: false },
        { id: 'talk3', title: '3回会話・通話を成立させる', target: 3, current: 0, reward: 50, completed: false, claimed: false },
        { id: 'topic1', title: '会話中に「お題」を引く', target: 1, current: 0, reward: 15, completed: false, claimed: false }
      ]
    };
  }
  return user.daily;
}

function incrementDailyQuest(user, questId, delta = 1) {
  if (!user) return;
  const daily = ensureDailyState(user);
  const q = daily.quests.find(x => x.id === questId);
  if (q && !q.completed) {
    q.current = Math.min(q.target, (q.current || 0) + delta);
    if (q.current >= q.target) q.completed = true;
    schedulePersist();
  }
}

function sanitizeUser(user) {
  ensureDailyState(user);
  return {
    username: user.username,
    coins: user.coins,
    nameColor: user.nameColor || 'default',
    unlockedColors: user.unlockedColors || ['default'],
    unlockedStamps: user.unlockedStamps || ['hello', 'lol'],
    talkCount: user.talkCount || 0,
    ageGroup: user.ageGroup || 'private',
    gender: user.gender || 'private',
    daily: user.daily
  };
}

function normalizeForNgCheck(text) {
  return String(text || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\u3000・。、,.\-_!！?？]/g, '')
    .replace(/[\u30a1-\u30f6]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0x60));
}

function containsNgWord(text) {
  const norm = normalizeForNgCheck(text);
  if (!norm) return false;
  for (const w of ngWordsSet) {
    const nw = normalizeForNgCheck(w);
    if (nw && norm.includes(nw)) return true;
  }
  return false;
}

function maskNgWords(text) {
  let out = String(text || '');
  if (!containsNgWord(out)) return out;
  for (const w of ngWordsSet) {
    if (!w) continue;
    const escaped = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(escaped, 'gi'), '***');
  }
  if (containsNgWord(out)) return '（不適切な表現が含まれていたため伏せ字になりました）';
  return out;
}

function getClientIp(socket) {
  const fwd = socket.handshake.headers['x-forwarded-for'];
  if (fwd) return String(fwd).split(',')[0].trim();
  return socket.handshake.address || '0.0.0.0';
}

function formatProfileLabels(ageGroup, gender) {
  const ageMap = { '10s': '10代', '20s': '20代', '30s': '30代', '40s_plus': '40代以上' };
  const genMap = { male: '男性', female: '女性', other: 'その他' };
  const arr = [];
  if (ageMap[ageGroup]) arr.push(ageMap[ageGroup]);
  if (genMap[gender]) arr.push(genMap[gender]);
  return arr;
}

// オンライン人数配信（間引き・デバウンスで無駄な全配信を防止）
let onlineBroadcastTimer = null;
function scheduleBroadcastOnlineCount() {
  if (onlineBroadcastTimer) return;
  onlineBroadcastTimer = setTimeout(() => {
    onlineBroadcastTimer = null;
    const total = io.engine.clientsCount + onlineBoost;
    io.emit('online-count', total);
  }, 500);
}

function getUserFromSocket(socket) {
  const meta = socketMeta.get(socket.id);
  if (!meta || !meta.usernameLower) return null;
  return users.get(meta.usernameLower) || null;
}

function buildFriendsPayload(user) {
  const friends = (user.friends || []).map(fLower => {
    const fu = users.get(fLower);
    return {
      username: fu ? fu.username : fLower,
      online: onlineUsers.has(fLower)
    };
  });
  const friendRequests = (user.friendRequests || []).map(rLower => {
    const ru = users.get(rLower);
    return ru ? ru.username : rLower;
  });
  return { friends, friendRequests };
}

function removeFromQueues(socketId) {
  const i1 = waitingText.indexOf(socketId);
  if (i1 !== -1) waitingText.splice(i1, 1);
  const i2 = waitingVoice.indexOf(socketId);
  if (i2 !== -1) waitingVoice.splice(i2, 1);
}

function leaveCurrentRoom(socket, notifyPartner = true) {
  const meta = socketMeta.get(socket.id);
  if (!meta || !meta.roomId) return;
  const roomId = meta.roomId;
  const room = rooms.get(roomId);
  meta.roomId = null;
  socket.leave(roomId);

  if (room) {
    if (room.voiceTimer) {
      clearTimeout(room.voiceTimer);
      room.voiceTimer = null;
    }
    const partnerId = room.p1 === socket.id ? room.p2 : room.p1;
    const pMeta = socketMeta.get(partnerId);
    if (pMeta && pMeta.roomId === roomId) {
      pMeta.roomId = null;
      const pSock = io.sockets.sockets.get(partnerId);
      if (pSock) {
        pSock.leave(roomId);
        if (notifyPartner) pSock.emit('partner-left');
      }
    }
    rooms.delete(roomId);
  }
}

function tryMatch(socket, mode) {
  const meta = socketMeta.get(socket.id);
  if (!meta) return;

  const queue = mode === 'voice' ? waitingVoice : waitingText;
  removeFromQueues(socket.id);

  let bestIdx = -1;
  let bestShared = [];

  for (let i = 0; i < queue.length; i++) {
    const candId = queue[i];
    if (candId === socket.id) continue;
    const candMeta = socketMeta.get(candId);
    if (!candMeta || candMeta.roomId) {
      queue.splice(i, 1);
      i--;
      continue;
    }
    // ブロックチェック（相互）
    if (meta.blockedIds.has(candId) || candMeta.blockedIds.has(socket.id)) continue;
    if (candMeta.usernameLower && meta.blockedAccounts.has(candMeta.usernameLower)) continue;
    if (meta.usernameLower && candMeta.blockedAccounts.has(meta.usernameLower)) continue;

    const shared = (meta.tags || []).filter(t => (candMeta.tags || []).includes(t));
    if (bestIdx === -1 || shared.length > bestShared.length) {
      bestIdx = i;
      bestShared = shared;
      if (shared.length > 0) break;
    }
  }

  if (bestIdx === -1) {
    queue.push(socket.id);
    socket.emit('waiting', {
      tagSearching: (meta.tags || []).length > 0,
      tags: meta.tags || []
    });
    return;
  }

  const partnerId = queue.splice(bestIdx, 1)[0];
  createMatchedRoom(socket.id, partnerId, mode, bestShared);
}

function createMatchedRoom(id1, id2, mode, sharedTags = []) {
  const s1 = io.sockets.sockets.get(id1);
  const s2 = io.sockets.sockets.get(id2);
  const m1 = socketMeta.get(id1);
  const m2 = socketMeta.get(id2);
  if (!s1 || !s2 || !m1 || !m2) return;

  const roomId = `room_${crypto.randomBytes(6).toString('hex')}`;
  m1.roomId = roomId;
  m2.roomId = roomId;
  s1.join(roomId);
  s2.join(roomId);

  const room = {
    roomId,
    mode,
    p1: id1,
    p2: id2,
    p1Turns: 0,
    p2Turns: 0,
    lastSender: null,
    rewardGranted: false,
    lastTopicAt: 0,
    voiceTimer: null
  };
  rooms.set(roomId, room);

  const u1 = m1.usernameLower ? users.get(m1.usernameLower) : null;
  const u2 = m2.usernameLower ? users.get(m2.usernameLower) : null;

  if (u1) {
    u1.talkCount = (u1.talkCount || 0) + 1;
    incrementDailyQuest(u1, 'talk1', 1);
    incrementDailyQuest(u1, 'talk3', 1);
    s1.emit('daily-updated', { daily: u1.daily, talkCount: u1.talkCount });
  }
  if (u2) {
    u2.talkCount = (u2.talkCount || 0) + 1;
    incrementDailyQuest(u2, 'talk1', 1);
    incrementDailyQuest(u2, 'talk3', 1);
    s2.emit('daily-updated', { daily: u2.daily, talkCount: u2.talkCount });
  }
  if (u1 || u2) schedulePersist();

  s1.emit('matched', {
    mode,
    initiator: true,
    iceServers: ICE_SERVERS,
    partnerNickname: m2.nickname,
    partnerIsOwner: m2.isOwner,
    partnerColor: u2 ? (u2.nameColor || 'default') : 'default',
    partnerAccount: u2 ? u2.username : null,
    partnerCanReceiveGift: Boolean(u2),
    partnerProfile: formatProfileLabels(m2.ageGroup, m2.gender),
    sharedTags
  });

  s2.emit('matched', {
    mode,
    initiator: false,
    iceServers: ICE_SERVERS,
    partnerNickname: m1.nickname,
    partnerIsOwner: m1.isOwner,
    partnerColor: u1 ? (u1.nameColor || 'default') : 'default',
    partnerAccount: u1 ? u1.username : null,
    partnerCanReceiveGift: Boolean(u1),
    partnerProfile: formatProfileLabels(m1.ageGroup, m1.gender),
    sharedTags
  });

  if (mode === 'voice') {
    room.voiceTimer = setTimeout(() => {
      grantRoomConversationReward(room, '20秒以上の音声通話達成！');
    }, 20000);
  }
}

function grantRoomConversationReward(room, reason) {
  if (!room || room.rewardGranted) return;
  room.rewardGranted = true;

  [room.p1, room.p2].forEach(sid => {
    const m = socketMeta.get(sid);
    if (!m || !m.usernameLower) return;
    const u = users.get(m.usernameLower);
    if (!u) return;
    u.coins = (u.coins || 0) + 20;
    const sock = io.sockets.sockets.get(sid);
    if (sock) {
      sock.emit('coins-updated', { coins: u.coins, earned: 20, reason });
    }
  });
  schedulePersist();
}

function getPollSummary(poll) {
  if (!poll) return null;
  let yesCount = 0;
  let noCount = 0;
  for (const r of poll.responses.values()) {
    if (r.choice === 'yes') yesCount++;
    else if (r.choice === 'no') noCount++;
  }
  return {
    pollId: poll.pollId,
    mode: poll.mode,
    allowFreeComment: poll.allowFreeComment,
    yesCount,
    noCount,
    totalCount: poll.responses.size
  };
}

function emitOwnerPollResults(targetSocket) {
  if (!activePoll) {
    targetSocket.emit('owner-poll-results', null);
    return;
  }
  const summary = getPollSummary(activePoll);
  targetSocket.emit('owner-poll-results', {
    ...summary,
    question: activePoll.question,
    responses: Array.from(activePoll.responses.values()).slice(-100).reverse()
  });
}

// ==========================================
// 5. 管理者向けリアルタイム負荷確認 API (/api/admin/load)
// ==========================================
app.get('/api/admin/load', (req, res) => {
  const key = String(req.query.owner || req.headers['x-owner-key'] || '').trim();
  if (!OWNER_KEY || key !== OWNER_KEY) {
    return res.status(403).json({ ok: false, error: 'Forbidden: Invalid owner key' });
  }

  const mem = process.memoryUsage();
  const lats = loadMetrics.recentLatencyMs;
  const avgLatencyMs = lats.length > 0
    ? Number((lats.reduce((a, b) => a + b, 0) / lats.length).toFixed(2))
    : 0;

  res.json({
    ok: true,
    timestamp: new Date().toISOString(),
    uptimeSec: Math.floor((Date.now() - loadMetrics.startedAt) / 1000),
    connections: {
      actualSockets: io.engine.clientsCount,
      displayedOnline: io.engine.clientsCount + onlineBoost,
      onlineBoost,
      peakSockets: loadMetrics.peakSockets,
      waitingText: waitingText.length,
      waitingVoice: waitingVoice.length,
      activeRooms: rooms.size
    },
    memoryMB: {
      rss: Number((mem.rss / 1024 / 1024).toFixed(1)),
      heapUsed: Number((mem.heapUsed / 1024 / 1024).toFixed(1)),
      heapTotal: Number((mem.heapTotal / 1024 / 1024).toFixed(1))
    },
    traffic: {
      httpRequests: loadMetrics.httpRequests,
      wsEventsIn: loadMetrics.wsEventsIn,
      avgHttpLatencyMs: avgLatencyMs
    },
    database: {
      connected: Boolean(pool),
      registeredUsers: users.size
    }
  });
});

// ==========================================
// 6. Socket.IO イベントハンドラ（全機能・全イベント完全対応）
// ==========================================
io.on('connection', (socket) => {
  const realCount = io.engine.clientsCount;
  if (realCount > loadMetrics.peakSockets) loadMetrics.peakSockets = realCount;

  socketMeta.set(socket.id, {
    id: socket.id,
    ip: getClientIp(socket),
    isOwner: false,
    usernameLower: null,
    nickname: '名無しさん',
    tags: [],
    ageGroup: 'private',
    gender: 'private',
    roomId: null,
    blockedIds: new Set(),
    blockedAccounts: new Set(),
    lastChatAt: 0,
    lastAllChatAt: 0
  });

  socket.use((packet, next) => {
    loadMetrics.wsEventsIn++;
    next();
  });

  socket.emit('shop-catalog', SHOP_CATALOG);
  scheduleBroadcastOnlineCount();

  if (activePoll) {
    socket.emit('owner-global-notice', {
      message: activePoll.question,
      poll: getPollSummary(activePoll)
    });
  }

  // --- オーナー認証 ---
  socket.on('verify-owner', (key) => {
    const meta = socketMeta.get(socket.id);
    if (!meta) return;
    const valid = Boolean(OWNER_KEY && String(key || '').trim() === OWNER_KEY);
    meta.isOwner = valid;
    socket.emit('owner-verified', valid);
    if (valid) {
      socket.join('owners');
      socket.emit('owner-online-boost-updated', { boost: onlineBoost });
      emitOwnerPollResults(socket);
    }
  });

  // --- アカウント新規登録・ログイン・トークン復元 ---
  socket.on('auth-register', ({ username, password }) => {
    const cleanUser = String(username || '').trim();
    const cleanPass = String(password || '');
    if (!/^[a-zA-Z0-9_]{3,16}$/.test(cleanUser)) {
      return socket.emit('auth-error', 'ユーザーIDは半角英数字3〜16文字で入力してください。');
    }
    if (containsNgWord(cleanUser)) {
      return socket.emit('auth-error', '使用できない単語が含まれています。');
    }
    if (cleanPass.length < 4 || cleanPass.length > 50) {
      return socket.emit('auth-error', 'パスワードは4〜50文字で入力してください。');
    }
    const lower = cleanUser.toLowerCase();
    if (users.has(lower)) {
      return socket.emit('auth-error', 'このユーザーIDは既に使われています。');
    }

    const salt = crypto.randomBytes(8).toString('hex');
    const passHash = crypto.scryptSync(cleanPass, salt, 32).toString('hex');
    const userObj = {
      username: cleanUser,
      salt,
      passHash,
      coins: 50,
      nameColor: 'default',
      unlockedColors: ['default'],
      unlockedStamps: ['hello', 'lol'],
      friends: [],
      friendRequests: [],
      talkCount: 0,
      ageGroup: 'private',
      gender: 'private',
      daily: null
    };
    ensureDailyState(userObj);
    users.set(lower, userObj);

    const token = crypto.randomBytes(24).toString('hex');
    sessions.set(token, lower);
    onlineUsers.set(lower, socket.id);

    const meta = socketMeta.get(socket.id);
    if (meta) {
      meta.usernameLower = lower;
      if (meta.nickname === '名無しさん') meta.nickname = cleanUser;
    }
    schedulePersist();

    socket.emit('auth-success', {
      token,
      user: sanitizeUser(userObj),
      ...buildFriendsPayload(userObj),
      isNew: true
    });
  });

  socket.on('auth-login', ({ username, password }) => {
    const lower = String(username || '').trim().toLowerCase();
    const cleanPass = String(password || '');
    const userObj = users.get(lower);
    if (!userObj) {
      return socket.emit('auth-error', 'ユーザーIDまたはパスワードが違います。');
    }
    const hash = crypto.scryptSync(cleanPass, userObj.salt, 32).toString('hex');
    if (hash !== userObj.passHash) {
      return socket.emit('auth-error', 'ユーザーIDまたはパスワードが違います。');
    }

    const token = crypto.randomBytes(24).toString('hex');
    sessions.set(token, lower);
    onlineUsers.set(lower, socket.id);

    const meta = socketMeta.get(socket.id);
    if (meta) {
      meta.usernameLower = lower;
      if (meta.nickname === '名無しさん') meta.nickname = userObj.username;
    }
    ensureDailyState(userObj);
    schedulePersist();

    socket.emit('auth-success', {
      token,
      user: sanitizeUser(userObj),
      ...buildFriendsPayload(userObj),
      isNew: false
    });
  });

  socket.on('auth-token', (token) => {
    const lower = sessions.get(String(token || ''));
    const userObj = lower ? users.get(lower) : null;
    if (!userObj) {
      return socket.emit('auth-token-invalid');
    }
    onlineUsers.set(lower, socket.id);
    const meta = socketMeta.get(socket.id);
    if (meta) {
      meta.usernameLower = lower;
      if (meta.nickname === '名無しさん') meta.nickname = userObj.username;
    }
    ensureDailyState(userObj);
    socket.emit('auth-success', {
      token,
      user: sanitizeUser(userObj),
      ...buildFriendsPayload(userObj),
      isNew: false
    });
  });

  socket.on('auth-logout', (token) => {
    if (token) sessions.delete(String(token));
    const meta = socketMeta.get(socket.id);
    if (meta && meta.usernameLower) {
      onlineUsers.delete(meta.usernameLower);
      meta.usernameLower = null;
    }
  });

  // --- デイリー＆ランキング ---
  socket.on('get-daily', () => {
    const user = getUserFromSocket(socket);
    if (!user) return;
    ensureDailyState(user);
    socket.emit('daily-updated', { daily: user.daily, talkCount: user.talkCount || 0 });
  });

  socket.on('claim-daily-quest', (questId) => {
    const user = getUserFromSocket(socket);
    if (!user) return;
    const daily = ensureDailyState(user);
    const q = daily.quests.find(x => x.id === questId);
    if (!q || !q.completed || q.claimed) return;
    q.claimed = true;
    user.coins = (user.coins || 0) + q.reward;
    schedulePersist();
    socket.emit('daily-claimed', {
      title: q.title,
      reward: q.reward,
      coins: user.coins,
      daily: user.daily
    });
  });

  socket.on('get-ranking', () => {
    const sorted = Array.from(users.values())
      .map(u => ({
        username: u.username,
        nameColor: u.nameColor || 'default',
        talkCount: u.talkCount || 0
      }))
      .sort((a, b) => b.talkCount - a.talkCount);

    const top15 = sorted.slice(0, 15).map((item, idx) => ({
      rank: idx + 1,
      ...item
    }));

    const me = getUserFromSocket(socket);
    let myRank = null;
    if (me) {
      const idx = sorted.findIndex(x => x.username.toLowerCase() === me.username.toLowerCase());
      if (idx !== -1) {
        myRank = { rank: idx + 1, ...sorted[idx] };
      }
    }
    socket.emit('ranking-data', { top15, myRank });
  });

  // --- ショップ購入・装備 ---
  socket.on('shop-action', ({ type, itemId, ownerKey }) => {
    const meta = socketMeta.get(socket.id);
    const isOwner = Boolean(meta && meta.isOwner) || Boolean(OWNER_KEY && ownerKey === OWNER_KEY);
    const user = getUserFromSocket(socket);
    if (!user && !isOwner) {
      return socket.emit('shop-error', '購入するにはログインしてください。');
    }

    if (type === 'color') {
      const item = SHOP_CATALOG.colors[itemId];
      if (!item) return;
      if (!user) return;
      if (!user.unlockedColors.includes(itemId)) {
        if (!isOwner && (user.coins || 0) < item.price) {
          return socket.emit('shop-error', 'コインが足りません！');
        }
        if (!isOwner) user.coins -= item.price;
        user.unlockedColors.push(itemId);
      }
      user.nameColor = itemId;
      schedulePersist();
      socket.emit('user-updated', sanitizeUser(user));
    } else if (type === 'stamp') {
      const item = SHOP_CATALOG.stamps[itemId];
      if (!item) return;
      if (item.ownerOnly && !isOwner) {
        return socket.emit('shop-error', 'このスタンプは管理者限定です。');
      }
      if (!user) return;
      if (!user.unlockedStamps.includes(itemId)) {
        if (!isOwner && (user.coins || 0) < item.price) {
          return socket.emit('shop-error', 'コインが足りません！');
        }
        if (!isOwner) user.coins -= item.price;
        user.unlockedStamps.push(itemId);
      }
      schedulePersist();
      socket.emit('user-updated', sanitizeUser(user));
    }
  });

  // --- フレンド機能 ---
  socket.on('refresh-friends', () => {
    const user = getUserFromSocket(socket);
    if (!user) return;
    socket.emit('friends-updated', buildFriendsPayload(user));
  });

  socket.on('friend-search', (rawQuery) => {
    const user = getUserFromSocket(socket);
    if (!user) return;
    const query = String(rawQuery || '').trim();
    if (!query) return socket.emit('friend-search-results', { query: '', results: [] });

    const qLower = query.toLowerCase();
    const myLower = user.username.toLowerCase();
    const results = [];

    for (const [uLower, uObj] of users.entries()) {
      if (uLower.includes(qLower)) {
        results.push({
          username: uObj.username,
          nameColor: uObj.nameColor || 'default',
          online: onlineUsers.has(uLower),
          isSelf: uLower === myLower,
          isFriend: (user.friends || []).includes(uLower),
          hasIncomingRequest: (user.friendRequests || []).includes(uLower)
        });
        if (results.length >= 15) break;
      }
    }
    socket.emit('friend-search-results', { query, results });
  });

  socket.on('friend-request', (targetUsername) => {
    const user = getUserFromSocket(socket);
    if (!user) return;
    const targetLower = String(targetUsername || '').trim().toLowerCase();
    const myLower = user.username.toLowerCase();
    const targetUser = users.get(targetLower);
    if (!targetUser || targetLower === myLower) return;

    if ((user.friends || []).includes(targetLower)) return;
    if (!targetUser.friendRequests) targetUser.friendRequests = [];
    if (!targetUser.friendRequests.includes(myLower)) {
      targetUser.friendRequests.push(myLower);
      schedulePersist();
    }

    const targetSockId = onlineUsers.get(targetLower);
    if (targetSockId) {
      const tSock = io.sockets.sockets.get(targetSockId);
      if (tSock) {
        tSock.emit('friends-updated', buildFriendsPayload(targetUser));
        tSock.emit('invite-notice', `💌 ${user.username} さんからフレンド申請が届きました！`);
      }
    }
    socket.emit('invite-notice', `🤝 ${targetUser.username} さんにフレンド申請を送りました！`);
  });

  socket.on('friend-accept', (requesterUsername) => {
    const user = getUserFromSocket(socket);
    if (!user) return;
    const reqLower = String(requesterUsername || '').trim().toLowerCase();
    const myLower = user.username.toLowerCase();
    const reqUser = users.get(reqLower);
    if (!reqUser) return;

    user.friendRequests = (user.friendRequests || []).filter(x => x !== reqLower);
    if (!user.friends) user.friends = [];
    if (!reqUser.friends) reqUser.friends = [];
    if (!user.friends.includes(reqLower)) user.friends.push(reqLower);
    if (!reqUser.friends.includes(myLower)) reqUser.friends.push(myLower);
    schedulePersist();

    socket.emit('friends-updated', buildFriendsPayload(user));
    const reqSockId = onlineUsers.get(reqLower);
    if (reqSockId) {
      const rSock = io.sockets.sockets.get(reqSockId);
      if (rSock) {
        rSock.emit('friends-updated', buildFriendsPayload(reqUser));
        rSock.emit('invite-notice', `🎉 ${user.username} さんがフレンド申請を承認しました！`);
      }
    }
  });

  socket.on('friend-invite', ({ targetUsername, mode }) => {
    const user = getUserFromSocket(socket);
    if (!user) return;
    const targetLower = String(targetUsername || '').trim().toLowerCase();
    const targetSockId = onlineUsers.get(targetLower);
    if (!targetSockId) {
      return socket.emit('invite-notice', '相手は現在オフラインです。');
    }
    const tSock = io.sockets.sockets.get(targetSockId);
    if (tSock) {
      tSock.emit('friend-invite-received', {
        fromUsername: user.username,
        fromSocketId: socket.id,
        mode: mode === 'voice' ? 'voice' : 'text'
      });
      socket.emit('invite-notice', `📨 ${targetUsername} さんに招待を送信しました！`);
    }
  });

  socket.on('friend-invite-accept', ({ fromSocketId, mode }) => {
    const inviterSock = io.sockets.sockets.get(fromSocketId);
    if (!inviterSock) {
      return socket.emit('invite-notice', '招待元のユーザーがオフラインになりました。');
    }
    leaveCurrentRoom(socket, true);
    leaveCurrentRoom(inviterSock, true);
    removeFromQueues(socket.id);
    removeFromQueues(fromSocketId);
    createMatchedRoom(fromSocketId, socket.id, mode === 'voice' ? 'voice' : 'text', ['フレンド招待']);
  });

  // --- マッチング待機・退出 ---
  socket.on('join-queue', ({ mode, nickname, tags, ageGroup, gender, ownerKey }) => {
    const meta = socketMeta.get(socket.id);
    if (!meta) return;

    leaveCurrentRoom(socket, true);
    removeFromQueues(socket.id);

    if (OWNER_KEY && ownerKey === OWNER_KEY) {
      meta.isOwner = true;
      socket.join('owners');
    }

    const user = getUserFromSocket(socket);
    const cleanNick = maskNgWords(String(nickname || '').trim()).slice(0, 40);
    meta.nickname = cleanNick || (user ? user.username : '名無しさん');
    meta.tags = Array.isArray(tags)
      ? tags.map(t => maskNgWords(String(t).trim()).slice(0, 20)).filter(Boolean).slice(0, 5)
      : [];
    meta.ageGroup = ['private', '10s', '20s', '30s', '40s_plus'].includes(ageGroup) ? ageGroup : 'private';
    meta.gender = ['private', 'male', 'female', 'other'].includes(gender) ? gender : 'private';

    if (user) {
      user.ageGroup = meta.ageGroup;
      user.gender = meta.gender;
      schedulePersist();
    }

    tryMatch(socket, mode === 'voice' ? 'voice' : 'text');
  });

  socket.on('leave', () => {
    removeFromQueues(socket.id);
    leaveCurrentRoom(socket, true);
  });

  // --- お題ボタン ---
  socket.on('draw-topic', () => {
    const meta = socketMeta.get(socket.id);
    if (!meta || !meta.roomId) return;
    const room = rooms.get(meta.roomId);
    if (!room) return;

    const now = Date.now();
    const cooldownMs = 4000;
    if (now - room.lastTopicAt < cooldownMs) {
      return socket.emit('topic-cooldown', { remainingMs: cooldownMs - (now - room.lastTopicAt) });
    }
    room.lastTopicAt = now;

    const idx = Math.floor(Math.random() * TOPICS.length);
    const user = getUserFromSocket(socket);
    if (user) {
      incrementDailyQuest(user, 'topic1', 1);
      socket.emit('daily-updated', { daily: user.daily, talkCount: user.talkCount || 0 });
    }

    io.to(room.roomId).emit('topic-drawn', {
      topic: TOPICS[idx],
      number: idx + 1,
      total: TOPICS.length,
      drawnBy: meta.nickname,
      cooldownMs
    });
  });

  // --- コインギフト ---
  socket.on('gift-coins', ({ amount, ownerKey }) => {
    const meta = socketMeta.get(socket.id);
    if (!meta || !meta.roomId) return;
    const room = rooms.get(meta.roomId);
    if (!room) return;

    const isOwner = meta.isOwner || Boolean(OWNER_KEY && ownerKey === OWNER_KEY);
    const senderUser = getUserFromSocket(socket);
    if (!senderUser && !isOwner) return;

    const amt = Math.floor(Number(amount) || 0);
    if (![10, 50, 100, 500, 1000].includes(amt)) return;

    const partnerId = room.p1 === socket.id ? room.p2 : room.p1;
    const partnerMeta = socketMeta.get(partnerId);
    const partnerUser = partnerMeta && partnerMeta.usernameLower ? users.get(partnerMeta.usernameLower) : null;
    if (!partnerUser) return;

    if (!isOwner) {
      if ((senderUser.coins || 0) < amt) return;
      senderUser.coins -= amt;
    }
    partnerUser.coins = (partnerUser.coins || 0) + amt;
    schedulePersist();

    socket.emit('gift-sent', {
      amount: amt,
      toNickname: partnerMeta.nickname,
      remainingCoins: senderUser ? senderUser.coins : null,
      isOwner
    });

    const pSock = io.sockets.sockets.get(partnerId);
    if (pSock) {
      pSock.emit('gift-received', {
        amount: amt,
        fromNickname: meta.nickname,
        fromIsOwner: isOwner,
        newCoins: partnerUser.coins
      });
    }
  });

  // --- チャットメッセージ＆スタンプ＆リアクション ---
  socket.on('chat-message', (payload) => {
    const meta = socketMeta.get(socket.id);
    if (!meta || !meta.roomId) return;
    const room = rooms.get(meta.roomId);
    if (!room) return;

    const now = Date.now();
    if (now - meta.lastChatAt < 250) return;
    meta.lastChatAt = now;

    const user = getUserFromSocket(socket);
    const nameColor = user ? (user.nameColor || 'default') : 'default';
    const msgId = `m_${crypto.randomBytes(5).toString('hex')}`;
    const partnerId = room.p1 === socket.id ? room.p2 : room.p1;
    const pSock = io.sockets.sockets.get(partnerId);

    // 2往復カウント判定
    if (room.lastSender !== socket.id) {
      room.lastSender = socket.id;
      if (room.p1 === socket.id) room.p1Turns++;
      else room.p2Turns++;
      if (room.p1Turns >= 2 && room.p2Turns >= 2) {
        grantRoomConversationReward(room, 'チャット2往復達成！');
      }
    }

    if (payload && typeof payload === 'object' && payload.stampId) {
      const stampInfo = SHOP_CATALOG.stamps[payload.stampId];
      if (!stampInfo) return;
      if (stampInfo.ownerOnly && !meta.isOwner) return;
      const unlocked = user ? (user.unlockedStamps || []) : ['hello', 'lol'];
      if (!meta.isOwner && !unlocked.includes(payload.stampId)) return;

      const out = {
        msgId,
        text: stampInfo.label,
        stampId: payload.stampId,
        stampEmoji: stampInfo.emoji,
        isPremiumStamp: Boolean(stampInfo.premium),
        isVipStamp: Boolean(stampInfo.vip),
        isOwnerStamp: Boolean(stampInfo.ownerOnly),
        nickname: meta.nickname,
        isOwner: meta.isOwner,
        nameColor
      };
      socket.emit('chat-message-sent', out);
      if (pSock) pSock.emit('chat-message', out);
      return;
    }

    const rawText = String(payload || '').trim().slice(0, 500);
    if (!rawText) return;
    const cleanText = maskNgWords(rawText);

    const out = {
      msgId,
      text: cleanText,
      nickname: meta.nickname,
      isOwner: meta.isOwner,
      nameColor
    };
    socket.emit('chat-message-sent', out);
    if (pSock) pSock.emit('chat-message', out);
  });

  socket.on('message-reaction', ({ msgId, emoji }) => {
    const meta = socketMeta.get(socket.id);
    if (!meta || !meta.roomId) return;
    const room = rooms.get(meta.roomId);
    if (!room) return;
    const partnerId = room.p1 === socket.id ? room.p2 : room.p1;
    const pSock = io.sockets.sockets.get(partnerId);
    if (pSock) pSock.emit('partner-reaction', { msgId, emoji });
  });

  // --- WebRTC シグナリング ---
  socket.on('signal', (data) => {
    const meta = socketMeta.get(socket.id);
    if (!meta || !meta.roomId) return;
    const room = rooms.get(meta.roomId);
    if (!room) return;
    const partnerId = room.p1 === socket.id ? room.p2 : room.p1;
    const pSock = io.sockets.sockets.get(partnerId);
    if (pSock) pSock.emit('signal', data);
  });

  // --- 通報＆ブロック ---
  socket.on('report-partner', () => {
    const meta = socketMeta.get(socket.id);
    if (!meta || !meta.roomId) return;
    const room = rooms.get(meta.roomId);
    if (!room) return;
    const partnerId = room.p1 === socket.id ? room.p2 : room.p1;
    const pMeta = socketMeta.get(partnerId);

    reportsLog.unshift({
      createdAt: Date.now(),
      reporterName: meta.nickname,
      targetName: pMeta ? pMeta.nickname : '不明',
      targetIp: pMeta ? pMeta.ip : '0.0.0.0'
    });
    if (reportsLog.length > 100) reportsLog.pop();
    schedulePersist();

    leaveCurrentRoom(socket, true);
    socket.emit('reported-done');
  });

  socket.on('block-partner', () => {
    const meta = socketMeta.get(socket.id);
    if (!meta || !meta.roomId) return;
    const room = rooms.get(meta.roomId);
    if (!room) return;
    const partnerId = room.p1 === socket.id ? room.p2 : room.p1;
    const pMeta = socketMeta.get(partnerId);

    meta.blockedIds.add(partnerId);
    if (pMeta && pMeta.usernameLower) {
      meta.blockedAccounts.add(pMeta.usernameLower);
    }

    leaveCurrentRoom(socket, true);
    socket.emit('blocked-done', {
      nickname: pMeta ? pMeta.nickname : '相手',
      accountUsername: pMeta && pMeta.usernameLower ? pMeta.usernameLower : null
    });
  });

  // --- 全員共通チャット ---
  socket.on('all-chat-message', ({ text }) => {
    const meta = socketMeta.get(socket.id);
    if (!meta) return;
    const now = Date.now();
    if (now - meta.lastAllChatAt < 500) return;
    meta.lastAllChatAt = now;

    const clean = maskNgWords(String(text || '').trim()).slice(0, 160);
    if (!clean) return;

    io.emit('all-chat-message', {
      senderName: meta.nickname,
      isOwnerMsg: meta.isOwner,
      text: clean
    });
  });

  // --- 問い合わせ送信 ---
  socket.on('send-admin-inquiry', ({ category, message }) => {
    const meta = socketMeta.get(socket.id);
    const cleanMsg = String(message || '').trim().slice(0, 500);
    if (cleanMsg.length < 3) {
      return socket.emit('inquiry-submit-result', { ok: false, message: '3文字以上入力してください。' });
    }
    const item = {
      createdAt: Date.now(),
      category: String(category || 'その他').slice(0, 40),
      senderName: meta ? meta.nickname : '名無しさん',
      senderAccount: meta ? meta.usernameLower : null,
      senderIp: meta ? meta.ip : '0.0.0.0',
      message: cleanMsg
    };
    inquiriesLog.unshift(item);
    if (inquiriesLog.length > 100) inquiriesLog.pop();
    schedulePersist();

    io.to('owners').emit('owner-new-inquiry-alert', {
      senderName: item.senderName,
      category: item.category
    });
    socket.emit('inquiry-submit-result', { ok: true, message: '管理者へ送信しました。ありがとうございます！' });
  });

  // --- オーナー専用管理コマンド群 ---
  socket.on('owner-get-reports', (key) => {
    const meta = socketMeta.get(socket.id);
    if (!(meta && meta.isOwner) && !(OWNER_KEY && key === OWNER_KEY)) return;
    socket.emit('owner-reports-list', reportsLog);
  });

  socket.on('owner-get-inquiries', (key) => {
    const meta = socketMeta.get(socket.id);
    if (!(meta && meta.isOwner) && !(OWNER_KEY && key === OWNER_KEY)) return;
    socket.emit('owner-inquiries-list', inquiriesLog);
  });

  socket.on('owner-get-ng-words', (key) => {
    const meta = socketMeta.get(socket.id);
    if (!(meta && meta.isOwner) && !(OWNER_KEY && key === OWNER_KEY)) return;
    socket.emit('owner-ng-words-updated', { words: Array.from(ngWordsSet) });
  });

  socket.on('owner-add-ng-word', ({ ownerKey, word }) => {
    const meta = socketMeta.get(socket.id);
    if (!(meta && meta.isOwner) && !(OWNER_KEY && ownerKey === OWNER_KEY)) return;
    String(word || '').split(/[,、\s]+/).map(w => w.trim()).filter(Boolean).forEach(w => ngWordsSet.add(w));
    schedulePersist();
    io.to('owners').emit('owner-ng-words-updated', { words: Array.from(ngWordsSet) });
  });

  socket.on('owner-remove-ng-word', ({ ownerKey, word }) => {
    const meta = socketMeta.get(socket.id);
    if (!(meta && meta.isOwner) && !(OWNER_KEY && ownerKey === OWNER_KEY)) return;
    ngWordsSet.delete(String(word || ''));
    schedulePersist();
    io.to('owners').emit('owner-ng-words-updated', { words: Array.from(ngWordsSet) });
  });

  socket.on('owner-get-online-boost', (key) => {
    const meta = socketMeta.get(socket.id);
    if (!(meta && meta.isOwner) && !(OWNER_KEY && key === OWNER_KEY)) return;
    socket.emit('owner-online-boost-updated', { boost: onlineBoost });
  });

  socket.on('owner-set-online-boost', ({ boost, ownerKey }) => {
    const meta = socketMeta.get(socket.id);
    if (!(meta && meta.isOwner) && !(OWNER_KEY && ownerKey === OWNER_KEY)) return;
    const val = Math.max(0, Math.min(5000, Math.floor(Number(boost) || 0)));
    onlineBoost = val;
    io.to('owners').emit('owner-online-boost-updated', { boost: onlineBoost });
    scheduleBroadcastOnlineCount();
  });

  // --- 全員お知らせ＆アンケート ---
  socket.on('owner-broadcast-notice', ({ message, ownerKey, poll }) => {
    const meta = socketMeta.get(socket.id);
    if (!(meta && meta.isOwner) && !(OWNER_KEY && ownerKey === OWNER_KEY)) return;
    const cleanMsg = String(message || '').trim().slice(0, 240);
    if (!cleanMsg) return;

    if (poll && poll.enabled) {
      activePoll = {
        pollId: `poll_${Date.now()}`,
        question: cleanMsg,
        mode: poll.mode === 'free' ? 'free' : 'yesno',
        allowFreeComment: Boolean(poll.allowFreeComment),
        responses: new Map()
      };
      io.emit('owner-global-notice', {
        message: cleanMsg,
        poll: getPollSummary(activePoll)
      });
      io.to('owners').emit('owner-poll-results', {
        ...getPollSummary(activePoll),
        question: activePoll.question,
        responses: []
      });
    } else {
      io.emit('owner-global-notice', { message: cleanMsg, poll: null });
    }
  });

  socket.on('owner-get-poll-results', (key) => {
    const meta = socketMeta.get(socket.id);
    if (!(meta && meta.isOwner) && !(OWNER_KEY && key === OWNER_KEY)) return;
    emitOwnerPollResults(socket);
  });

  socket.on('owner-close-poll', (key) => {
    const meta = socketMeta.get(socket.id);
    if (!(meta && meta.isOwner) && !(OWNER_KEY && key === OWNER_KEY)) return;
    activePoll = null;
    io.emit('global-poll-closed');
    io.to('owners').emit('owner-poll-results', null);
  });

  socket.on('submit-global-poll', ({ pollId, choice, freeText }) => {
    if (!activePoll || activePoll.pollId !== pollId) {
      return socket.emit('poll-submit-result', { ok: false, message: 'このアンケートは既に終了しています。' });
    }
    const meta = socketMeta.get(socket.id);
    const voterKey = (meta && meta.usernameLower) ? `u:${meta.usernameLower}` : `ip:${meta ? meta.ip : socket.id}`;
    if (activePoll.responses.has(voterKey) && !(meta && meta.isOwner)) {
      return socket.emit('poll-submit-result', { ok: false, message: '既に回答済みです。' });
    }

    const cleanChoice = (choice === 'yes' || choice === 'no') ? choice : null;
    const cleanFree = maskNgWords(String(freeText || '').trim()).slice(0, 200);

    activePoll.responses.set(voterKey, {
      senderName: meta ? meta.nickname : '名無しさん',
      choice: cleanChoice,
      freeText: cleanFree,
      answeredAt: Date.now()
    });

    const summary = getPollSummary(activePoll);
    socket.emit('poll-submit-result', { ok: true, message: '回答を送信しました！', summary });
    io.emit('global-poll-counts', summary);
    io.sockets.sockets.forEach((s) => {
      const m = socketMeta.get(s.id);
      if (m && m.isOwner) emitOwnerPollResults(s);
    });
  });

  // --- 2チーム対抗 難問◯✕クイズ（全5問・1問15秒） ---
  socket.on('owner-start-ox-game', ({ ownerKey, roundSeconds }) => {
    const meta = socketMeta.get(socket.id);
    if (!(meta && meta.isOwner) && !(OWNER_KEY && ownerKey === OWNER_KEY)) return;
    if (oxGameState && oxGameState.timer) clearTimeout(oxGameState.timer);

    const gameId = `ox_${Date.now()}`;
    const teams = new Map(); // socketId -> 'red' | 'blue'
    const allIds = Array.from(io.sockets.sockets.keys());
    allIds.sort(() => Math.random() - 0.5);
    allIds.forEach((sid, idx) => {
      teams.set(sid, idx % 2 === 0 ? 'red' : 'blue');
    });

    oxGameState = {
      gameId,
      roundIndex: 0,
      roundSeconds: Number(roundSeconds) || 15,
      teams,
      teamScores: { red: 0, blue: 0 },
      roundAnswers: new Map(),
      timer: null
    };

    const runRound = (rIdx) => {
      if (!oxGameState || oxGameState.gameId !== gameId) return;
      if (rIdx >= OX_QUESTIONS.length) {
        const { red, blue } = oxGameState.teamScores;
        let winner = 'draw';
        let rewardPerWinner = 250;
        if (red > blue) { winner = 'red'; rewardPerWinner = 500; }
        else if (blue > red) { winner = 'blue'; rewardPerWinner = 500; }

        for (const [sid, team] of oxGameState.teams.entries()) {
          if (winner === 'draw' || team === winner) {
            const m = socketMeta.get(sid);
            if (m && m.usernameLower) {
              const u = users.get(m.usernameLower);
              if (u) {
                u.coins = (u.coins || 0) + rewardPerWinner;
                const s = io.sockets.sockets.get(sid);
                if (s) s.emit('coins-updated', { coins: u.coins, earned: rewardPerWinner, reason: 'チーム戦◯✕クイズ報酬！' });
              }
            }
          }
        }
        schedulePersist();

        io.emit('ox-game-ended', {
          teamScores: oxGameState.teamScores,
          winner,
          rewardPerWinner
        });
        oxGameState = null;
        return;
      }

      oxGameState.roundIndex = rIdx;
      oxGameState.roundAnswers.clear();
      const q = OX_QUESTIONS[rIdx];
      const endsAt = Date.now() + oxGameState.roundSeconds * 1000;

      io.sockets.sockets.forEach((s) => {
        const myTeam = oxGameState.teams.get(s.id) || (idx => (idx % 2 === 0 ? 'red' : 'blue'))(Math.floor(Math.random() * 2));
        oxGameState.teams.set(s.id, myTeam);
        const eventName = rIdx === 0 ? 'ox-game-started' : 'ox-game-round';
        s.emit(eventName, {
          gameId,
          roundIndex: rIdx,
          totalQuestions: OX_QUESTIONS.length,
          endsAt,
          myTeam,
          teamScores: oxGameState.teamScores,
          question: { category: q.category, statement: q.statement }
        });
      });

      oxGameState.timer = setTimeout(() => {
        if (!oxGameState || oxGameState.gameId !== gameId) return;
        let redAdded = 0;
        let blueAdded = 0;
        for (const [sid, choice] of oxGameState.roundAnswers.entries()) {
          if (choice === q.answer) {
            const t = oxGameState.teams.get(sid);
            if (t === 'red') redAdded++;
            else if (t === 'blue') blueAdded++;
          }
        }
        oxGameState.teamScores.red += redAdded;
        oxGameState.teamScores.blue += blueAdded;

        io.emit('ox-game-round-summary', {
          roundIndex: rIdx,
          correctAnswer: q.answer,
          redAdded,
          blueAdded,
          teamScores: oxGameState.teamScores,
          explanation: q.explanation
        });

        oxGameState.timer = setTimeout(() => runRound(rIdx + 1), 4500);
      }, oxGameState.roundSeconds * 1000);
    };

    runRound(0);
  });

  socket.on('owner-stop-ox-game', ({ ownerKey }) => {
    const meta = socketMeta.get(socket.id);
    if (!(meta && meta.isOwner) && !(OWNER_KEY && ownerKey === OWNER_KEY)) return;
    if (!oxGameState) return;
    if (oxGameState.timer) clearTimeout(oxGameState.timer);
    const scores = oxGameState.teamScores;
    oxGameState = null;
    io.emit('ox-game-ended', {
      teamScores: scores,
      winner: 'stopped',
      rewardPerWinner: 0,
      reason: '管理者により終了しました'
    });
  });

  socket.on('ox-game-answer', ({ gameId, roundIndex, choice }) => {
    if (!oxGameState || oxGameState.gameId !== gameId || oxGameState.roundIndex !== roundIndex) return;
    if (oxGameState.roundAnswers.has(socket.id)) return;
    if (choice !== 'O' && choice !== 'X') return;
    oxGameState.roundAnswers.set(socket.id, choice);
    socket.emit('ox-game-answer-result', { choice });
  });

  socket.on('ox-event-chat', ({ text }) => {
    if (!oxGameState) return;
    const meta = socketMeta.get(socket.id);
    const clean = maskNgWords(String(text || '').trim()).slice(0, 140);
    if (!clean) return;
    const team = oxGameState.teams.get(socket.id) || 'spectator';
    io.emit('ox-event-chat', {
      senderName: meta ? meta.nickname : '名無しさん',
      team,
      text: clean
    });
  });

  socket.on('ox-event-reaction', ({ emoji }) => {
    if (!oxGameState) return;
    const allowed = ['🔥', '👏', '😂', '😮', '❤️', '🎉'];
    if (!allowed.includes(emoji)) return;
    const meta = socketMeta.get(socket.id);
    io.emit('ox-event-reaction', {
      senderName: meta ? meta.nickname : '名無しさん',
      emoji
    });
  });

  // --- 切断処理 ---
  socket.on('disconnect', () => {
    removeFromQueues(socket.id);
    leaveCurrentRoom(socket, true);
    const meta = socketMeta.get(socket.id);
    if (meta && meta.usernameLower) {
      if (onlineUsers.get(meta.usernameLower) === socket.id) {
        onlineUsers.delete(meta.usernameLower);
      }
    }
    socketMeta.delete(socket.id);
    scheduleBroadcastOnlineCount();
  });
});

// ==========================================
// 7. 起動
// ==========================================
initDb().finally(() => {
  server.listen(PORT, () => {
    console.log(`Server listening on port ${PORT}`);
  });
});
