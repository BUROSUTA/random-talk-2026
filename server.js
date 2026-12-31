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
app.get('/favicon.ico', (req, res) => res.status(204).end());
app.use(express.static('public'));

// --- ショップ＆コイン設定 ---
const INITIAL_COINS = 50;
const CHAT_REWARD_COINS = 20;
const VOICE_REWARD_COINS = 20;
const CHAT_REWARD_TURNS = 2;      // お互いに2往復以上でコイン付与
const VOICE_REWARD_SECONDS = 20;  // 20秒以上の通話でコイン付与

const NAME_COLORS = {
  default:          { label: '標準ブラック',                  price: 0 },
  red:              { label: 'ルビーレッド',                  price: 30 },
  blue:             { label: 'オーシャンブルー',              price: 30 },
  green:            { label: 'エメラルド',                    price: 30 },
  gold:             { label: 'シャイニーゴールド',            price: 80 },
  neon:             { label: 'ネオンパープル',                price: 100 },
  aurora:           { label: 'オーロラ輝き',                  price: 500 },
  galaxy:           { label: 'ギャラクシー光彩',              price: 2000 },
  legend_rainbow:   { label: '🌈 伝説レインボー文字',         price: 10000 },
  prism_overdrive:  { label: '💎 プリズム極彩光',             price: 30000 },
  royal_emperium:   { label: '👑 皇帝黄金エンペラー',         price: 50000 },
  god_infinity:     { label: '🌌 神域インフィニティ極光',     price: 100000 },
  creator_genesis:  { label: '☀ 創世コスモ・アルティメット', price: 250000 }
};

const STAMPS = {
  hello:   { emoji: '👋', label: 'よろしく！',   price: 0,  premium: false, vip: false, ownerOnly: false, desc: 'ポロン音＋挨拶アニメ' },
  lol:     { emoji: '😂', label: '爆笑',         price: 0,  premium: false, vip: false, ownerOnly: false, desc: 'コミカル音＋笑いアニメ' },
  heart:   { emoji: '❤️', label: '最高！',       price: 40, premium: true,  vip: false, ownerOnly: false, desc: '鼓動サウンド＋ドキドキ拡大' },
  party:   { emoji: '🎉', label: 'おめでとう！', price: 40, premium: true,  vip: false, ownerOnly: false, desc: 'ファンファーレ＋画面に紙吹雪！' },
  fire:    { emoji: '🔥', label: '神！',         price: 40, premium: true,  vip: false, ownerOnly: false, desc: '炎サウンド＋メラメラ燃焼' },
  plead:   { emoji: '🥺', label: 'ぴえん',       price: 40, premium: true,  vip: false, ownerOnly: false, desc: '切ない音＋うるうる震え' },
  clap:    { emoji: '👏', label: '拍手喝采',     price: 40, premium: true,  vip: false, ownerOnly: false, desc: 'パチパチ拍手＋バウンス' },
  sparkle: { emoji: '✨', label: 'キラキラ',     price: 40, premium: true,  vip: false, ownerOnly: false, desc: 'ハープ音＋回転フラッシュ' },

  // 超派手VIPスタンプ（コイン購入可能）
  supernova: {
    emoji: '🌟',
    label: 'スーパーノヴァ',
    price: 300,
    premium: true,
    vip: true,
    ownerOnly: false,
    desc: '【VIP演出】超新星フラッシュ＋画面シェイク＆流星シャワー！'
  },
  thunderbolt: {
    emoji: '⚡',
    label: 'サンダーボルト',
    price: 800,
    premium: true,
    vip: true,
    ownerOnly: false,
    desc: '【VIP演出】轟雷サウンド＋全画面電撃フラッシュ＆画面シェイク！'
  },
  galaxy_burst: {
    emoji: '🌌',
    label: 'ギャラクシー爆発',
    price: 2500,
    premium: true,
    vip: true,
    ownerOnly: false,
    desc: '【VIP演出】宇宙ビッグバン音＋虹色フラッシュ＆画面シェイク＆流星群！'
  },

  // 管理者（オーナー）のみが使える超派手絵文字スタンプ
  owner_crown: {
    emoji: '👑',
    label: '黄金の王冠降臨',
    price: 0,
    premium: true,
    vip: false,
    ownerOnly: true,
    desc: '【管理者限定】壮大ファンファーレ＋黄金後光＆大量金吹雪！'
  },
  owner_meteor: {
    emoji: '☄️',
    label: '銀河流星群',
    price: 0,
    premium: true,
    vip: false,
    ownerOnly: true,
    desc: '【管理者限定】画面シェイク＋流星群降り注ぎエフェクト！'
  },
  owner_dragon: {
    emoji: '🐉',
    label: '龍神レインボー波動',
    price: 0,
    premium: true,
    vip: false,
    ownerOnly: true,
    desc: '【管理者限定】雷鳴咆哮サウンド＋虹色オーラ波動！'
  },
  owner_bigbang: {
    emoji: '🌈',
    label: 'レインボービッグバン',
    price: 0,
    premium: true,
    vip: false,
    ownerOnly: true,
    desc: '【管理者限定】宇宙フィナーレ音＋全画面虹色フラッシュ＆紙吹雪100枚！'
  }
};

const SPECIAL_PERKS = {
  legend_login: {
    emoji: '👑',
    label: '伝説の降臨ログイン通知',
    price: 1000000,
    desc: '【100万コイン特権】購入すると、あなたがログインするたびに接続中の全員に黄金通知＆ファンファーレが鳴り響きます！（永続）'
  }
};

// --- ペットガチャ設定（1回100コイン・全12キャラクター） ---
const PET_GACHA_COST = 100;
const PET_POOL = [
  // N（ノーマル：合計 54.00% / 6種）
  { id: 'pet_cat',         name: 'もち猫',             rarity: 'N',   weight: 12.0,  emoji: '🐱', desc: 'ふわふわ白もち系にゃんこ' },
  { id: 'pet_shiba',       name: 'まめ柴',             rarity: 'N',   weight: 11.0,  emoji: '🐶', desc: 'しっぽを振る元気な子犬' },
  { id: 'pet_hamster',     name: 'ころハム',           rarity: 'N',   weight: 9.0,   emoji: '🐹', desc: 'ほっぺにひまわりの種を詰めたハムスター' },
  { id: 'pet_chick',       name: 'ぴよこ',             rarity: 'N',   weight: 9.0,   emoji: '🐥', desc: 'よちよち歩きのひよこ' },
  { id: 'pet_penguin',     name: 'ぺん太',             rarity: 'N',   weight: 7.0,   emoji: '🐧', desc: 'よちよちお散歩ペンギン' },
  { id: 'pet_frog',        name: 'けろっぴー',         rarity: 'N',   weight: 6.0,   emoji: '🐸', desc: '雨上がりの葉っぱが好きな元気ガエル' },

  // R（レア：合計 29.00% / 4種）
  { id: 'pet_fox',         name: 'ほしキツネ',         rarity: 'R',   weight: 8.5,   emoji: '🦊', desc: '星屑をまとう不思議なキツネ' },
  { id: 'pet_rabbit',      name: 'つきうさぎ',         rarity: 'R',   weight: 8.5,   emoji: '🐰', desc: '月の光を浴びて跳ねるうさぎ' },
  { id: 'pet_owl',         name: '知恵フクロウ',       rarity: 'R',   weight: 7.0,   emoji: '🦉', desc: '夜空を見守る博識フクロウ' },
  { id: 'pet_panda',       name: '笹だんごパンダ',     rarity: 'R',   weight: 5.0,   emoji: '🐼', desc: 'のんびりマイペースなモノクロ甘味系' },

  // SR（スーパーレア：合計 13.00% / 4種）
  { id: 'pet_dragon',      name: '黄金ドラゴン',       rarity: 'SR',  weight: 4.5,   emoji: '🐲', desc: '黄金の輝きを放つ小さな守護竜' },
  { id: 'pet_unicorn',     name: '虹色ユニコーン',     rarity: 'SR',  weight: 3.5,   emoji: '🦄', desc: '虹の軌跡を残して駆ける幻獣' },
  { id: 'pet_phoenix',     name: '紅蓮フェニックス',   rarity: 'SR',  weight: 3.0,   emoji: '🔥', desc: '不死の炎をまとう伝説の鳥' },
  { id: 'pet_kitsune_miko',name: '霊狐の巫女',         rarity: 'SR',  weight: 2.0,   emoji: '✨', desc: '神秘の鈴の音で幸運を呼ぶ霊獣' },

  // UR（ウルトラレア：合計 3.99% / 4種）
  { id: 'pet_crown_slime', name: '👑 キング冠スライム', rarity: 'UR',  weight: 1.5,   emoji: '👑', desc: '【激レア】王冠をかぶった黄金相棒！' },
  { id: 'pet_celestial_cat',name: '🌌 星詠み天猫',      rarity: 'UR',  weight: 1.1,   emoji: '🌌', desc: '銀河の星図を瞳に宿す天空の猫' },
  { id: 'pet_abyss_wolf',  name: '⚡ 雷鳴蒼狼',        rarity: 'UR',  weight: 0.79,  emoji: '⚡', desc: '稲妻をまとって疾走する蒼き神狼' },
  { id: 'pet_sakura_kirin',name: '🌸 桜花麒麟',        rarity: 'UR',  weight: 0.6,   emoji: '🌸', desc: '春風と花吹雪を操る気高き聖獣' },

  // GOD（0.01% 超極レア枠：合計 0.01% / 2種 各0.005%）
  { id: 'pet_god_phoenix', name: '☀ 創世神フェニックス', rarity: 'GOD', weight: 0.005, emoji: '☀', desc: '【確率0.01%枠】宇宙の暁を照らす創世の霊鳥' },
  { id: 'pet_god_dragon',  name: '♾ 無限神龍',          rarity: 'GOD', weight: 0.005, emoji: '♾', desc: '【確率0.01%枠】時空を超えて現れる究極神龍' }
];
function getPetById(petId) {
  return PET_POOL.find(p => p.id === petId) || null;
}


const PET_MAX_LEVEL = 100;
function getPetTrainCost(currentLevel) {
  const lv = Math.max(1, Number(currentLevel) || 1);
  return Math.round(50 + (lv - 1) * 25 + Math.pow(lv - 1, 1.35) * 4);
}
function ensureUserPetProgress(user) {
  if (!user.petLevels || typeof user.petLevels !== 'object') {
    user.petLevels = {};
  }
  const owned = Array.isArray(user.ownedPets) ? user.ownedPets : [];
  owned.forEach(pid => {
    const cur = Number(user.petLevels[pid] || 0);
    if (!cur || cur < 1) user.petLevels[pid] = 1;
    else if (cur > PET_MAX_LEVEL) user.petLevels[pid] = PET_MAX_LEVEL;
  });
  return user.petLevels;
}
function getPetStageTitle(level) {
  const lv = Number(level) || 1;
  if (lv >= 100) return '♛ Lv.100 神域覚醒';
  if (lv >= 75)  return '✦ 神話段階';
  if (lv >= 50)  return '◆ 伝説段階';
  if (lv >= 25)  return '▲ 超進化段階';
  if (lv >= 10)  return '▸ 成長段階';
  return '● 初期段階';
}

function drawRandomPet() {
  const totalWeight = PET_POOL.reduce((sum, p) => sum + p.weight, 0);
  let roll = Math.random() * totalWeight;
  for (const pet of PET_POOL) {
    roll -= pet.weight;
    if (roll <= 0) return pet;
  }
  return PET_POOL[PET_POOL.length - 1];
}

// --- お題リスト（全50種類） ---
const TALK_TOPICS = [
  '最近ハマっている趣味やマイブームは？',
  '好きな食べ物と、絶対に譲れないこだわりは？',
  '今までで一番笑った出来事は何ですか？',
  '休日の理想的な過ごし方を教えてください！',
  '好きな音楽・アーティスト・よく聴く曲は？',
  '人生で一度は行ってみたい場所・国はどこ？',
  '最近観て面白かった映画・ドラマ・アニメは？',
  '朝型人間？それとも夜型人間？',
  '無人島に1つだけ持っていけるとしたら何を選ぶ？',
  'タイムマシンがあったら過去と未来どっちに行きたい？',
  '学生時代の部活や一番の思い出は何ですか？',
  'コンビニでつい買ってしまうお気に入り商品は？',
  '自分が思う「ちょっとした自慢」や特技は？',
  '犬派？猫派？それとも他の動物派？',
  '宝くじで10億円当たったら最初に何をする？',
  '好きな季節とその理由を教えてください！',
  '今までプレイして一番面白かったゲームは？',
  '最近ちょっと嬉しかった小さな出来事は？',
  '透明人間になれたら1日だけ何をしてみたい？',
  'インドア派？アウトドア派？',
  '苦手な食べ物や克服したいものはありますか？',
  '子どもの頃の夢は何でしたか？',
  '旅行に行くなら計画をキッチリ立てる派？行き当たりばったり派？',
  '一番好きなラーメンの味（醤油・味噌・塩・豚骨など）は？',
  '最近買って「これは当たりだった！」と思うものは？',
  'もし1つだけ超能力が使えるならどんな能力がいい？',
  'カラオケでよく歌う定番曲（十八番）は？',
  '初対面の人からどんな第一印象を持たれることが多い？',
  '尊敬している人や憧れのキャラクターは？',
  'スマホで一番よく使っているアプリは何ですか？',
  '今までで一番緊張した瞬間はいつ？',
  '好きなYouTuberや配信者はいますか？',
  '寝る前のルーティンやこだわりはありますか？',
  'タイムスリップして歴史上の人物に会えるなら誰に会いたい？',
  '海と山、遊びに行くならどっちが好き？',
  '最近気になっているニュースやトレンドは？',
  '自分の性格を一言で表すとどんな感じ？',
  '一生同じ食べ物しか食べられないとしたら何を選ぶ？',
  '今までで一番驚いたサプライズやハプニングは？',
  '雨の日の過ごし方で好きなことはありますか？',
  '好きなスイーツや甘いものは何ですか？',
  '1日だけ誰かと入れ替われるなら誰になってみたい？',
  '最近挑戦してみたいと思っている新しいことは？',
  '思い出に残っている旅行先はありますか？',
  'お弁当に入っていたらテンションが上がるおかずは？',
  '自分の「ここだけは直したい！」と思うクセは？',
  '異世界転生したらどんな職業・スキルを選びたい？',
  '夜更かししている時についやってしまうことは？',
  '今まで観た中で一番泣けた映画・アニメ・本は？',
  '今日このあと予定していることや食べたいご飯は？'
];
const TOPIC_COOLDOWN_MS = 4000;

// --- デイリークエスト設定（毎日0時 JST リセット） ---
const DAILY_QUESTS = [
  { id: 'match_1', title: '今日1回マッチング', type: 'matches', target: 1, reward: 30 },
  { id: 'topic_1', title: 'お題ボタンを1回使う', type: 'topics', target: 1, reward: 20 },
  { id: 'match_3', title: '今日3回マッチング', type: 'matches', target: 3, reward: 80 }
];

// --- 年代・性別オプション（非公開対応） ---
const AGE_GROUP_LABELS = {
  private: '非公開',
  '10s': '10代',
  '20s': '20代',
  '30s': '30代',
  '40s_plus': '40代以上'
};

const GENDER_LABELS = {
  private: '非公開',
  male: '男性',
  female: '女性',
  other: 'その他'
};

function sanitizeAgeGroup(val) {
  return typeof val === 'string' && Object.prototype.hasOwnProperty.call(AGE_GROUP_LABELS, val)
    ? val
    : 'private';
}

function sanitizeGender(val) {
  return typeof val === 'string' && Object.prototype.hasOwnProperty.call(GENDER_LABELS, val)
    ? val
    : 'private';
}

function buildPublicProfileItems(ageGroup, gender) {
  const items = [];
  if (ageGroup && ageGroup !== 'private' && AGE_GROUP_LABELS[ageGroup]) {
    items.push(AGE_GROUP_LABELS[ageGroup]);
  }
  if (gender && gender !== 'private' && GENDER_LABELS[gender]) {
    items.push(GENDER_LABELS[gender]);
  }
  return items;
}

function getTodayJstString() {
  const jst = new Date(Date.now() + 9 * 60 * 60 * 1000);
  return jst.toISOString().slice(0, 10);
}

function ensureDailyProgress(user) {
  const today = getTodayJstString();
  if (
    user.dailyDate !== today ||
    !user.dailyProgress ||
    typeof user.dailyProgress !== 'object'
  ) {
    user.dailyDate = today;
    user.dailyProgress = { matches: 0, topics: 0, claimed: [] };
    return true;
  }
  if (typeof user.dailyProgress.matches !== 'number') user.dailyProgress.matches = 0;
  if (typeof user.dailyProgress.topics !== 'number') user.dailyProgress.topics = 0;
  if (!Array.isArray(user.dailyProgress.claimed)) user.dailyProgress.claimed = [];
  return false;
}

function buildDailyStatus(user) {
  ensureDailyProgress(user);
  const progress = user.dailyProgress;
  return {
    date: user.dailyDate,
    quests: DAILY_QUESTS.map(q => {
      const current = Math.min(q.target, progress[q.type] || 0);
      const completed = (progress[q.type] || 0) >= q.target;
      const claimed = progress.claimed.includes(q.id);
      return {
        id: q.id,
        title: q.title,
        current,
        target: q.target,
        reward: q.reward,
        completed,
        claimed
      };
    })
  };
}

// --- 安全対策設定 ---
const DEFAULT_NG_WORDS = ['死ね', '殺す', 'バカ', 'アホ', 'http://', 'https://'];
let dynamicNgWords = [...DEFAULT_NG_WORDS];

function normalizeForNgCheck(str) {
  return String(str || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\u3000・、。.,!！?？\-_―ー~〜]/g, '')
    .replace(/[ァ-ヶ]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0x60));
}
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
  return { users: {}, reports: [], bans: {}, ngWords: [...DEFAULT_NG_WORDS], inquiries: [] };
}

function writeLocalDb(data) {
  try {
    fs.writeFileSync(LOCAL_DB_PATH, JSON.stringify(data, null, 2), 'utf8');
  } catch (e) {
    console.error('local-db write error:', e);
  }
}

// --- ペット相棒：オンライン定期コイン報酬設定（1分ごとにレア度別付与） ---
const PET_ONLINE_INTERVAL_MS = 5 * 60 * 1000; // Neonコスト削減: DB更新を5分間隔にまとめる（報酬総量は下で倍率調整）
const PET_ONLINE_COINS_BY_RARITY = {
  N:   1,
  R:   2,
  SR:  4,
  UR:  8,
  GOD: 16
};

let petOnlineTickRunning = false;
setInterval(async () => {
  if (petOnlineTickRunning) return;
  petOnlineTickRunning = true;
  try {
    for (const [unameLower, socketSet] of onlineUserSockets.entries()) {
      if (!socketSet || socketSet.size === 0) continue;
      const firstSid = Array.from(socketSet)[0];
      const targetSocket = io.sockets.sockets.get(firstSid);
      if (!targetSocket) continue;

      const user = await getUser(unameLower);
      if (!user || !user.equippedPet) continue;
      const pet = getPetById(user.equippedPet);
      if (!pet) continue;

      const lvOnline = Number((ensureUserPetProgress(user))[pet.id] || 1);
      const multOnline = getPetLevelMultiplier(lvOnline);
      const earned = Math.max(1, Math.round((PET_ONLINE_COINS_BY_RARITY[pet.rarity] || 0) * multOnline * (PET_ONLINE_INTERVAL_MS / 60000)));
      if (earned <= 0) continue;

      const st = userState.get(firstSid);
      if (st && st.isOwner) continue;

      user.coins += earned;
      await saveUser(user);
      targetSocket.emit('coins-updated', {
        coins: user.coins,
        earned,
        reason: `相棒おさんぽ（${pet.emoji}${pet.name}[${pet.rarity}] オンライン${PET_ONLINE_INTERVAL_MS / 60000}分）`
      });
    }
  } catch (err) {
    console.error('pet-online-reward error:', err);
  } finally {
    petOnlineTickRunning = false;
  }
}, PET_ONLINE_INTERVAL_MS);

async function initStorage() {
  if (process.env.DATABASE_URL) {
    const { Pool } = require('pg');
    pgPool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: { rejectUnauthorized: false }, max: 3, idleTimeoutMillis: 5000, connectionTimeoutMillis: 15000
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
    // Neon（PostgreSQL）既存テーブル破壊防止の自動カラム追加マイグレーション
    await pgPool.query(`
      ALTER TABLE app_users
        ADD COLUMN IF NOT EXISTS talk_count INTEGER NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS daily_date TEXT NOT NULL DEFAULT '',
        ADD COLUMN IF NOT EXISTS daily_progress JSONB NOT NULL DEFAULT '{"matches":0,"topics":0,"claimed":[]}'::jsonb,
        ADD COLUMN IF NOT EXISTS age_group TEXT NOT NULL DEFAULT 'private',
        ADD COLUMN IF NOT EXISTS gender TEXT NOT NULL DEFAULT 'private',
        ADD COLUMN IF NOT EXISTS nickname TEXT NOT NULL DEFAULT '',
        ADD COLUMN IF NOT EXISTS is_official BOOLEAN NOT NULL DEFAULT FALSE,
        ADD COLUMN IF NOT EXISTS has_legend_login BOOLEAN NOT NULL DEFAULT FALSE,
        ADD COLUMN IF NOT EXISTS legend_login_enabled BOOLEAN NOT NULL DEFAULT TRUE,
        ADD COLUMN IF NOT EXISTS owned_pets JSONB NOT NULL DEFAULT '[]'::jsonb,
        ADD COLUMN IF NOT EXISTS equipped_pet TEXT NOT NULL DEFAULT '',
        ADD COLUMN IF NOT EXISTS pet_levels JSONB NOT NULL DEFAULT '{}'::jsonb,
        ADD COLUMN IF NOT EXISTS pet_traits JSONB NOT NULL DEFAULT '{}'::jsonb,
        ADD COLUMN IF NOT EXISTS claimed_dex_rewards JSONB NOT NULL DEFAULT '[]'::jsonb,
        ADD COLUMN IF NOT EXISTS pet_care_state JSONB NOT NULL DEFAULT '{"date":"","usedCount":0}'::jsonb,
        ADD COLUMN IF NOT EXISTS hall_of_fame_year INTEGER NOT NULL DEFAULT 0;
    `);
    // 年間ランキング履歴（2026年分を保存し、リセット後も閲覧できるようにする）
    await pgPool.query(`
      CREATE TABLE IF NOT EXISTS ranking_history (
        year INTEGER NOT NULL,
        rank INTEGER NOT NULL,
        username TEXT NOT NULL,
        talk_count INTEGER NOT NULL DEFAULT 0,
        reward_coins INTEGER NOT NULL DEFAULT 0,
        is_hall_of_fame BOOLEAN NOT NULL DEFAULT FALSE,
        saved_at BIGINT NOT NULL,
        PRIMARY KEY (year, rank)
      );
      CREATE TABLE IF NOT EXISTS ranking_reset_log (
        year INTEGER PRIMARY KEY,
        executed_at BIGINT NOT NULL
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
    await pgPool.query(`
      CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value JSONB NOT NULL
      );
    `);
    await pgPool.query(`
      CREATE TABLE IF NOT EXISTS app_inquiries (
        id SERIAL PRIMARY KEY,
        sender_name TEXT NOT NULL,
        sender_account TEXT,
        sender_ip TEXT NOT NULL,
        category TEXT NOT NULL,
        message TEXT NOT NULL,
        created_at BIGINT NOT NULL
      );
    `);
    await loadDynamicNgWords();
    console.log('[Storage] PostgreSQL (DATABASE_URL) に接続し、マイグレーションを完了しました');
  } else {
    if (!fs.existsSync(LOCAL_DB_PATH)) {
      writeLocalDb({ users: {}, reports: [], bans: {}, ngWords: [...DEFAULT_NG_WORDS], inquiries: [] });
    }
    await loadDynamicNgWords();
    console.log('[Storage] ローカル保存モード (local-db.json) で起動しました');
  }
}

async function getUser(username) {
  const key = username.toLowerCase();
  if (pgPool) {
    const res = await pgPool.query('SELECT * FROM app_users WHERE username = $1', [key]);
    if (res.rows.length === 0) return null;
    const r = res.rows[0];
    const user = {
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
      talkCount: Number(r.talk_count || 0),
      dailyDate: r.daily_date || '',
      dailyProgress: r.daily_progress || { matches: 0, topics: 0, claimed: [] },
      ageGroup: sanitizeAgeGroup(r.age_group),
      gender: sanitizeGender(r.gender),
      nickname: typeof r.nickname === 'string' ? r.nickname : '',
      isOfficial: Boolean(r.is_official),
      hasLegendLogin: Boolean(r.has_legend_login),
      legendLoginEnabled: r.legend_login_enabled === undefined ? true : Boolean(r.legend_login_enabled),
      ownedPets: Array.isArray(r.owned_pets) ? r.owned_pets : [],
      equippedPet: typeof r.equipped_pet === 'string' && r.equipped_pet ? r.equipped_pet : null,
      petLevels: (r.pet_levels && typeof r.pet_levels === 'object') ? r.pet_levels : {},
      petTraits: (r.pet_traits && typeof r.pet_traits === 'object') ? r.pet_traits : {},
      claimedDexRewards: Array.isArray(r.claimed_dex_rewards) ? r.claimed_dex_rewards : [],
      petCareState: (r.pet_care_state && typeof r.pet_care_state === 'object') ? r.pet_care_state : { date: '', usedCount: 0 },
      hallOfFameYear: Number(r.hall_of_fame_year || 0),
      createdAt: Number(r.created_at)
    };
    ensureDailyProgress(user);
    return user;
  } else {
    const db = readLocalDb();
    const u = db.users[key];
    if (!u) return null;
    u.talkCount = Number(u.talkCount || 0);
    u.ageGroup = sanitizeAgeGroup(u.ageGroup);
    u.gender = sanitizeGender(u.gender);
    if (typeof u.nickname !== 'string') u.nickname = '';
    u.isOfficial = Boolean(u.isOfficial);
    u.hasLegendLogin = Boolean(u.hasLegendLogin);
    if (typeof u.legendLoginEnabled !== 'boolean') u.legendLoginEnabled = true;
    u.hallOfFameYear = Number(u.hallOfFameYear || 0);
    u.ownedPets = Array.isArray(u.ownedPets) ? u.ownedPets : [];
    u.equippedPet = typeof u.equippedPet === 'string' && u.equippedPet ? u.equippedPet : null;
    ensureDailyProgress(u);
    return u;
  }
}

async function saveUser(user) {
  const key = user.username.toLowerCase();
  ensureDailyProgress(user);
  user.talkCount = Number(user.talkCount || 0);
  user.ageGroup = sanitizeAgeGroup(user.ageGroup);
  user.gender = sanitizeGender(user.gender);
  if (typeof user.nickname !== 'string') user.nickname = '';
  user.isOfficial = Boolean(user.isOfficial);
  user.hasLegendLogin = Boolean(user.hasLegendLogin);
  user.legendLoginEnabled ??= true;
  user.hallOfFameYear = Number(user.hallOfFameYear || 0);
  user.ownedPets = Array.isArray(user.ownedPets) ? user.ownedPets : [];
  user.equippedPet = typeof user.equippedPet === 'string' && user.equippedPet ? user.equippedPet : null;

  if (pgPool) {
    await pgPool.query(`
      INSERT INTO app_users (
        username, password_hash, salt, coins, name_color,
        unlocked_colors, unlocked_stamps, friends, friend_requests,
        talk_count, daily_date, daily_progress, age_group, gender, nickname, is_official, has_legend_login,
        legend_login_enabled, owned_pets, equipped_pet, pet_levels, pet_traits, claimed_dex_rewards, pet_care_state, hall_of_fame_year, created_at
      )
      VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8::jsonb, $9::jsonb, $10, $11, $12::jsonb, $13, $14, $15, $16, $17, $18, $19::jsonb, $20, $21::jsonb, $22::jsonb, $23::jsonb, $24::jsonb, $25, $26)
      ON CONFLICT (username) DO UPDATE SET
        password_hash = EXCLUDED.password_hash,
        salt = EXCLUDED.salt,
        coins = EXCLUDED.coins,
        name_color = EXCLUDED.name_color,
        unlocked_colors = EXCLUDED.unlocked_colors,
        unlocked_stamps = EXCLUDED.unlocked_stamps,
        friends = EXCLUDED.friends,
        friend_requests = EXCLUDED.friend_requests,
        talk_count = EXCLUDED.talk_count,
        daily_date = EXCLUDED.daily_date,
        daily_progress = EXCLUDED.daily_progress,
        age_group = EXCLUDED.age_group,
        gender = EXCLUDED.gender,
        nickname = EXCLUDED.nickname,
        is_official = EXCLUDED.is_official,
        has_legend_login = EXCLUDED.has_legend_login,
        legend_login_enabled = EXCLUDED.legend_login_enabled,
        owned_pets = EXCLUDED.owned_pets,
        equipped_pet = EXCLUDED.equipped_pet,
        pet_levels = EXCLUDED.pet_levels,
        pet_traits = EXCLUDED.pet_traits,
        claimed_dex_rewards = EXCLUDED.claimed_dex_rewards,
        pet_care_state = EXCLUDED.pet_care_state,
        hall_of_fame_year = EXCLUDED.hall_of_fame_year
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
      user.talkCount,
      user.dailyDate,
      JSON.stringify(user.dailyProgress),
      user.ageGroup,
      user.gender,
      user.nickname,
      user.isOfficial,
      user.hasLegendLogin,
      user.legendLoginEnabled,
      JSON.stringify(user.ownedPets),
      user.equippedPet || '',
      JSON.stringify(ensureUserPetProgress(user)),
      JSON.stringify(ensureUserPetExtras(user).petTraits),
      JSON.stringify(user.claimedDexRewards),
      JSON.stringify(user.petCareState || { date: getTodayJstString(), usedCount: 0 }),
      user.hallOfFameYear,
      user.createdAt
    ]);
  } else {
    const db = readLocalDb();
    db.users[key] = user;
    writeLocalDb(db);
  }
}


// --- 年間ランキングのリセット（2026年分を保存して2027年へ） ---
// 実行時刻: 2026-12-31 23:59 JST (= 14:59 UTC)
const RANKING_RESET_YEAR = 2026;
const RANKING_RESET_AT_MS = Date.UTC(2026, 11, 31, 14, 59, 0);
// 2位=100,000コイン、順位が下がるごとに5,000ずつ少なく（15位=35,000）。1位は殿堂入りバナー。
function rankingRewardCoins(rank) {
  if (rank < 2 || rank > 15) return 0;
  return 100000 - (rank - 2) * 5000;
}

async function getRankingHistory() {
  try {
    if (pgPool) {
      const res = await pgPool.query(
        `SELECT year, rank, username, talk_count, reward_coins, is_hall_of_fame
         FROM ranking_history
         WHERE year = (SELECT MAX(year) FROM ranking_history)
         ORDER BY rank ASC`
      );
      if (res.rows.length === 0) return null;
      return {
        year: Number(res.rows[0].year),
        entries: res.rows.map(r => ({
          rank: Number(r.rank),
          username: r.username,
          talkCount: Number(r.talk_count || 0),
          rewardCoins: Number(r.reward_coins || 0),
          isHallOfFame: Boolean(r.is_hall_of_fame)
        }))
      };
    }
    const db = readLocalDb();
    const hist = db.rankingHistory && db.rankingHistory[String(RANKING_RESET_YEAR)];
    return hist || null;
  } catch (err) {
    console.error('getRankingHistory error:', err);
    return null;
  }
}

let rankingResetRunning = false;
async function maybeResetAnnualRanking() {
  if (rankingResetRunning) return;
  if (Date.now() < RANKING_RESET_AT_MS) return;
  rankingResetRunning = true;
  try {
    if (pgPool) {
      const client = await pgPool.connect();
      try {
        await client.query('BEGIN');
        const logRes = await client.query(
          `INSERT INTO ranking_reset_log (year, executed_at) VALUES ($1, $2)
           ON CONFLICT (year) DO NOTHING RETURNING year`,
          [RANKING_RESET_YEAR, Date.now()]
        );
        if (logRes.rows.length === 0) {
          await client.query('ROLLBACK');
          return; // 実行済み
        }
        const topRes = await client.query(
          `SELECT username, talk_count FROM app_users
           ORDER BY talk_count DESC, created_at ASC LIMIT 15`
        );
        const now = Date.now();
        for (let i = 0; i < topRes.rows.length; i++) {
          const rank = i + 1;
          const row = topRes.rows[i];
          const reward = rankingRewardCoins(rank);
          await client.query(
            `INSERT INTO ranking_history (year, rank, username, talk_count, reward_coins, is_hall_of_fame, saved_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             ON CONFLICT (year, rank) DO NOTHING`,
            [RANKING_RESET_YEAR, rank, row.username, Number(row.talk_count || 0), reward, rank === 1, now]
          );
          if (rank === 1) {
            await client.query(
              `UPDATE app_users SET hall_of_fame_year = $1 WHERE username = $2`,
              [RANKING_RESET_YEAR, row.username]
            );
          } else if (reward > 0) {
            await client.query(
              `UPDATE app_users SET coins = coins + $1 WHERE username = $2`,
              [reward, row.username]
            );
          }
        }
        await client.query(`UPDATE app_users SET talk_count = 0`);
        await client.query('COMMIT');
        console.log(`[Ranking] ${RANKING_RESET_YEAR} ranking saved and reset.`);
        try {
          io.emit('system-notice', `🏆 ${RANKING_RESET_YEAR}年のランキングを保存し、リセットしました！1位は殿堂入り、2〜15位にはコイン報酬を配布しました。`);
        } catch (_) {}
      } catch (err) {
        try { await client.query('ROLLBACK'); } catch (_) {}
        throw err;
      } finally {
        client.release();
      }
    } else {
      const db = readLocalDb();
      db.rankingHistory = db.rankingHistory || {};
      if (db.rankingHistory[String(RANKING_RESET_YEAR)]) return;
      const sorted = Object.values(db.users)
        .sort((a, b) => (Number(b.talkCount || 0) - Number(a.talkCount || 0)) || (Number(a.createdAt || 0) - Number(b.createdAt || 0)));
      const entries = sorted.slice(0, 15).map((u, i) => ({
        rank: i + 1,
        username: u.username,
        talkCount: Number(u.talkCount || 0),
        rewardCoins: rankingRewardCoins(i + 1),
        isHallOfFame: i === 0
      }));
      entries.forEach(e => {
        const u = db.users[e.username.toLowerCase()];
        if (!u) return;
        if (e.rank === 1) u.hallOfFameYear = RANKING_RESET_YEAR;
        else if (e.rewardCoins > 0) u.coins = Number(u.coins || 0) + e.rewardCoins;
      });
      Object.values(db.users).forEach(u => { u.talkCount = 0; });
      db.rankingHistory[String(RANKING_RESET_YEAR)] = { year: RANKING_RESET_YEAR, entries };
      writeLocalDb(db);
      console.log(`[Ranking] ${RANKING_RESET_YEAR} ranking saved and reset (local).`);
    }
  } catch (err) {
    console.error('maybeResetAnnualRanking error:', err);
  } finally {
    rankingResetRunning = false;
  }
}

async function getTalkRanking(myUsername = null) {
  if (pgPool) {
    const topRes = await pgPool.query(`
      SELECT username, talk_count, name_color, COALESCE(is_official, FALSE) AS is_official,
             COALESCE(hall_of_fame_year, 0) AS hall_of_fame_year
      FROM app_users
      ORDER BY talk_count DESC, created_at ASC
      LIMIT 15
    `);
    const top15 = topRes.rows.map((r, idx) => ({
      rank: idx + 1,
      username: r.username,
      talkCount: Number(r.talk_count || 0),
      nameColor: r.name_color || 'default',
      isOfficial: Boolean(r.is_official),
      hallOfFameYear: Number(r.hall_of_fame_year || 0)
    }));

    let myRank = null;
    if (myUsername) {
      const me = await getUser(myUsername);
      if (me) {
        const rankRes = await pgPool.query(
          `SELECT COUNT(*) + 1 AS rank FROM app_users WHERE talk_count > $1 OR (talk_count = $1 AND created_at < $2)`,
          [me.talkCount, me.createdAt]
        );
        myRank = {
          rank: Number(rankRes.rows[0].rank),
          username: me.displayName || me.username,
          talkCount: me.talkCount,
          nameColor: me.nameColor || 'default',
          isOfficial: Boolean(me.isOfficial),
          hallOfFameYear: Number(me.hallOfFameYear || 0)
        };
      }
    }
    const history = await getRankingHistory();
    return { top15, myRank, history };
  } else {
    const db = readLocalDb();
    const sorted = Object.values(db.users)
      .map(u => ({
        username: u.displayName || u.username,
        key: u.username.toLowerCase(),
        talkCount: Number(u.talkCount || 0),
        nameColor: u.nameColor || 'default',
        isOfficial: Boolean(u.isOfficial),
        hallOfFameYear: Number(u.hallOfFameYear || 0),
        createdAt: Number(u.createdAt || 0)
      }))
      .sort((a, b) => (b.talkCount - a.talkCount) || (a.createdAt - b.createdAt));

    const top15 = sorted.slice(0, 15).map((u, idx) => ({
      rank: idx + 1,
      username: u.username,
      talkCount: u.talkCount,
      nameColor: u.nameColor,
      isOfficial: u.isOfficial,
      hallOfFameYear: Number(u.hallOfFameYear || 0)
    }));

    let myRank = null;
    if (myUsername) {
      const idx = sorted.findIndex(u => u.key === myUsername.toLowerCase());
      if (idx !== -1) {
        myRank = {
          rank: idx + 1,
          username: sorted[idx].username,
          talkCount: sorted[idx].talkCount,
          nameColor: sorted[idx].nameColor,
          isOfficial: sorted[idx].isOfficial,
          hallOfFameYear: Number(sorted[idx].hallOfFameYear || 0)
        };
      }
    }
    const history = await getRankingHistory();
    return { top15, myRank, history };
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
  ensureUserPetExtras(user);
  return {
    username: user.displayName || user.username,
    coins: user.coins,
    nameColor: user.nameColor,
    unlockedColors: user.unlockedColors,
    unlockedStamps: user.unlockedStamps,
    friends: user.friends,
    friendRequests: user.friendRequests,
    talkCount: user.talkCount || 0,
    ageGroup: user.ageGroup || 'private',
    gender: user.gender || 'private',
    nickname: user.nickname || '',
    isOfficial: Boolean(user.isOfficial),
    hasLegendLogin: Boolean(user.hasLegendLogin),
    legendLoginEnabled: user.legendLoginEnabled === undefined ? true : Boolean(user.legendLoginEnabled),
    ownedPets: Array.isArray(user.ownedPets) ? user.ownedPets : [],
    equippedPet: user.equippedPet || null,
    petLevels: ensureUserPetProgress(user),
    petTraits: ensureUserPetExtras(user).petTraits,
    claimedDexRewards: user.claimedDexRewards || [],
    petCareRemaining: Math.max(0, PET_CARE_DAILY_MAX - (user.petCareState ? Number(user.petCareState.usedCount || 0) : 0)),
    daily: buildDailyStatus(user)
  };
}

const lastLegendLoginAt = new Map();
function notifyLegendUserLogin(user) {
  if (!user || !user.hasLegendLogin || user.legendLoginEnabled === false) return;
  const key = user.username.toLowerCase();
  const now = Date.now();
  const prev = lastLegendLoginAt.get(key) || 0;
  if (now - prev < 60 * 1000) return;
  lastLegendLoginAt.set(key, now);
  io.emit('legend-login-announce', {
    username: user.nickname || user.displayName || user.username,
    isPurchase: false
  });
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

async function searchUsersForFriend(queryRaw, currentUser) {
  const q = String(queryRaw || '').trim().toLowerCase();
  if (!q) return [];

  let candidateUsers = [];
  if (pgPool) {
    const res = await pgPool.query(
      `SELECT username, nickname, name_color, COALESCE(is_official, FALSE) AS is_official
       FROM app_users
       WHERE username ILIKE $1 OR COALESCE(nickname, '') ILIKE $1
       ORDER BY CASE WHEN username = $2 OR LOWER(COALESCE(nickname, '')) = $2 THEN 0 ELSE 1 END, username ASC
       LIMIT 10`,
      [`%${q}%`, q]
    );
    candidateUsers = res.rows.map(r => ({
      username: r.username,
      displayName: r.username,
      nickname: typeof r.nickname === 'string' ? r.nickname : '',
      nameColor: r.name_color || 'default',
      isOfficial: Boolean(r.is_official)
    }));
  } else {
    const db = readLocalDb();
    candidateUsers = Object.values(db.users || {})
      .filter(u => {
        if (!u || typeof u.username !== 'string') return false;
        const uMatch = u.username.toLowerCase().includes(q);
        const nMatch = typeof u.nickname === 'string' && u.nickname.toLowerCase().includes(q);
        return uMatch || nMatch;
      })
      .sort((a, b) => {
        const aNick = typeof a.nickname === 'string' ? a.nickname.toLowerCase() : '';
        const bNick = typeof b.nickname === 'string' ? b.nickname.toLowerCase() : '';
        const aExact = (a.username.toLowerCase() === q || aNick === q) ? 0 : 1;
        const bExact = (b.username.toLowerCase() === q || bNick === q) ? 0 : 1;
        return (aExact - bExact) || a.username.localeCompare(b.username);
      })
      .slice(0, 10)
      .map(u => ({
        username: u.username.toLowerCase(),
        displayName: u.displayName || u.username,
        nickname: typeof u.nickname === 'string' ? u.nickname : '',
        nameColor: u.nameColor || 'default',
        isOfficial: Boolean(u.isOfficial)
      }));
  }

  const myFriendsLower = new Set((currentUser.friends || []).map(f => String(f).toLowerCase()));
  const myIncomingLower = new Set((currentUser.friendRequests || []).map(r => String(r).toLowerCase()));

  return candidateUsers.map(u => {
    const isSelf = u.username === currentUser.username.toLowerCase();
    const isFriend = myFriendsLower.has(u.username);
    const hasIncomingRequest = myIncomingLower.has(u.username);
    return {
      username: u.displayName,
      nickname: u.nickname,
      nameColor: u.nameColor,
      isOfficial: Boolean(u.isOfficial),
      online: isUserOnline(u.username),
      isSelf,
      isFriend,
      hasIncomingRequest
    };
  });
}


async function getOfficialUsersList() {
  if (pgPool) {
    const res = await pgPool.query(`
      SELECT username, nickname, name_color
      FROM app_users
      WHERE COALESCE(is_official, FALSE) = TRUE
      ORDER BY username ASC
    `);
    return res.rows.map(r => ({
      username: r.username,
      nickname: typeof r.nickname === 'string' ? r.nickname : '',
      nameColor: r.name_color || 'default',
      online: isUserOnline(r.username)
    }));
  } else {
    const db = readLocalDb();
    return Object.values(db.users || {})
      .filter(u => u && Boolean(u.isOfficial))
      .sort((a, b) => String(a.username || '').localeCompare(String(b.username || '')))
      .map(u => ({
        username: u.displayName || u.username,
        nickname: typeof u.nickname === 'string' ? u.nickname : '',
        nameColor: u.nameColor || 'default',
        online: isUserOnline(u.username)
      }));
  }
}

// --- リアルタイムマッチング状態 ---
const queues = { text: [], voice: [] };
const userState = new Map();
const rooms = new Map();
const lastPartnerMap = new Map();
const lastMsgTime = new Map();

let ownerOnlineBoost = 0;

function getDisplayedOnlineCount() {
  return io.engine.clientsCount + ownerOnlineBoost;
}

function broadcastOnlineCount() {
  io.emit('online-count', getDisplayedOnlineCount());
}

function getClientIp(socket) {
  const forwarded = socket.handshake.headers['x-forwarded-for'];
  if (forwarded) return forwarded.split(',')[0].trim();
  return socket.handshake.address;
}


async function loadDynamicNgWords() {
  try {
    if (pgPool) {
      const res = await pgPool.query('SELECT value FROM app_settings WHERE key = $1', ['ng_words']);
      if (res.rows.length > 0 && Array.isArray(res.rows[0].value)) {
        dynamicNgWords = res.rows[0].value.filter(w => typeof w === 'string' && w.trim());
      } else {
        dynamicNgWords = [...DEFAULT_NG_WORDS];
        await pgPool.query(
          'INSERT INTO app_settings (key, value) VALUES ($1, $2::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value',
          ['ng_words', JSON.stringify(dynamicNgWords)]
        );
      }
    } else {
      const db = readLocalDb();
      if (Array.isArray(db.ngWords)) {
        dynamicNgWords = db.ngWords.filter(w => typeof w === 'string' && w.trim());
      } else {
        db.ngWords = [...DEFAULT_NG_WORDS];
        dynamicNgWords = [...DEFAULT_NG_WORDS];
        writeLocalDb(db);
      }
    }
  } catch (e) {
    console.error('loadDynamicNgWords error:', e);
    dynamicNgWords = [...DEFAULT_NG_WORDS];
  }
}

async function saveDynamicNgWords(words) {
  const unique = [];
  for (const w of words) {
    const clean = String(w || '').trim().slice(0, 40);
    if (clean && !unique.some(u => u.toLowerCase() === clean.toLowerCase())) {
      unique.push(clean);
    }
  }
  dynamicNgWords = unique;
  if (pgPool) {
    await pgPool.query(
      'INSERT INTO app_settings (key, value) VALUES ($1, $2::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value',
      ['ng_words', JSON.stringify(dynamicNgWords)]
    );
  } else {
    const db = readLocalDb();
    db.ngWords = dynamicNgWords;
    writeLocalDb(db);
  }
  return dynamicNgWords;
}

async function addAdminInquiry({ senderName, senderAccount, senderIp, category, message }) {
  const createdAt = Date.now();
  if (pgPool) {
    await pgPool.query(
      'INSERT INTO app_inquiries (sender_name, sender_account, sender_ip, category, message, created_at) VALUES ($1, $2, $3, $4, $5, $6)',
      [senderName, senderAccount || null, senderIp, category, message, createdAt]
    );
  } else {
    const db = readLocalDb();
    if (!Array.isArray(db.inquiries)) db.inquiries = [];
    db.inquiries.push({
      id: Date.now() + Math.floor(Math.random() * 1000),
      senderName,
      senderAccount: senderAccount || null,
      senderIp,
      category,
      message,
      createdAt
    });
    if (db.inquiries.length > 200) {
      db.inquiries = db.inquiries.slice(-200);
    }
    writeLocalDb(db);
  }
}

async function getRecentInquiries() {
  if (pgPool) {
    const res = await pgPool.query(
      'SELECT id, sender_name, sender_account, sender_ip, category, message, created_at FROM app_inquiries ORDER BY id DESC LIMIT 40'
    );
    return res.rows.map(r => ({
      id: r.id,
      senderName: r.sender_name,
      senderAccount: r.sender_account,
      senderIp: r.sender_ip,
      category: r.category,
      message: r.message,
      createdAt: Number(r.created_at)
    }));
  }
  const db = readLocalDb();
  return Array.isArray(db.inquiries) ? db.inquiries.slice(-40).reverse() : [];
}

function containsNgWord(text) {
  const rawLower = String(text || '').toLowerCase();
  const normalized = normalizeForNgCheck(text);
  return dynamicNgWords.some(word => {
    const wLower = word.toLowerCase();
    if (rawLower.includes(wLower)) return true;
    const wNorm = normalizeForNgCheck(word);
    return wNorm.length > 0 && normalized.includes(wNorm);
  });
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

const RECONNECT_GRACE_MS = 30 * 1000;
const disconnectedRoomTimers = new Map(); // roomId -> timeoutId
const disconnectedUserKeys = new Map(); // graceKey -> { roomId, mode, nickname, isOwner, isOfficial, accountUsername, nameColor, equippedPet, ageGroup, gender, expiresAt }

function getReconnectGraceKey(state, socketId) {
  if (state && state.accountUsername) {
    return `acc:${String(state.accountUsername).toLowerCase()}`;
  }
  return `sid:${socketId}`;
}

function finalizeRoomClose(roomId, departedSocketId = null, reasonText = '相手がチャットを退出しました。') {
  const timer = disconnectedRoomTimers.get(roomId);
  if (timer) {
    clearTimeout(timer);
    disconnectedRoomTimers.delete(roomId);
  }
  for (const [k, v] of disconnectedUserKeys.entries()) {
    if (v && v.roomId === roomId) {
      disconnectedUserKeys.delete(k);
    }
  }
  const room = rooms.get(roomId);
  if (!room) return;
  if (room.voiceTimer) {
    clearTimeout(room.voiceTimer);
  }
  rooms.delete(roomId);
  if (departedSocketId) {
    io.to(roomId).except(departedSocketId).emit('partner-left', { reason: reasonText });
  } else {
    io.to(roomId).emit('partner-left', { reason: reasonText });
  }
}

function leaveCurrentRoom(socket, { allowGrace = false } = {}) {
  const state = userState.get(socket.id);
  if (!state) return;

  removeFromQueue(socket.id, state.mode);

  if (state.roomId) {
    const roomId = state.roomId;
    const room = rooms.get(roomId);
    if (allowGrace && room) {
      const graceKey = getReconnectGraceKey(state, socket.id);
      const graceSec = Math.round(RECONNECT_GRACE_MS / 1000);
      disconnectedUserKeys.set(graceKey, {
        roomId,
        mode: state.mode,
        nickname: state.nickname,
        isOwner: state.isOwner,
        isOfficial: state.isOfficial,
        accountUsername: state.accountUsername,
        nameColor: state.nameColor,
        equippedPet: state.equippedPet,
        ageGroup: state.ageGroup,
        gender: state.gender,
        expiresAt: Date.now() + RECONNECT_GRACE_MS
      });
      socket.to(roomId).emit('partner-temp-away', {
        seconds: graceSec,
        message: `相手の一時切断を検知しました（最大${graceSec}秒間は接続を維持します）。`
      });
      if (!disconnectedRoomTimers.has(roomId)) {
        const t = setTimeout(() => {
          finalizeRoomClose(roomId, socket.id, '再接続の制限時間を過ぎたため、相手との接続が終了しました。');
        }, RECONNECT_GRACE_MS);
        disconnectedRoomTimers.set(roomId, t);
      }
      socket.leave(roomId);
      userState.delete(socket.id);
      return;
    }

    finalizeRoomClose(roomId, socket.id, '相手がチャットを退出しました。');
    socket.leave(roomId);
  }

  userState.delete(socket.id);
}

// --- ペット面白要素拡張：性格・進化段階・レベル倍率・図鑑報酬 ---
const PET_PERSONALITIES = [
  { id: 'cheerful',  label: '元気いっぱい',   tag: '🔥 元気いっぱい',   desc: 'あいさつがノリノリ' },
  { id: 'gentle',    label: 'のんびり屋',     tag: '🍃 のんびり屋',     desc: 'おだやかな癒やし系' },
  { id: 'curious',   label: 'おたから好き',   tag: '💎 おたから好き',   desc: 'おみやげ発見率アップ' },
  { id: 'affection', label: '甘えん坊',       tag: '💖 甘えん坊',       desc: 'なでなで大好き' },
  { id: 'royal',     label: '気品あふれる',   tag: '👑 気品あふれる',   desc: '堂々とした風格' }
];

const PET_EVOLUTION_STAGES = [
  { minLv: 100, stageName: '神域覚醒', aura: 'mythic' },
  { minLv: 50,  stageName: '伝説進化', aura: 'legend' },
  { minLv: 25,  stageName: '成長進化', aura: 'evolved' },
  { minLv: 1,   stageName: '初期段階', aura: 'base' }
];

const PET_DEX_MILESTONES = [
  { count: 10, id: 'dex_10', title: 'ペット図鑑 10種達成', rewardCoins: 200, unlockColor: 'aurora' },
  { count: 15, id: 'dex_15', title: 'ペット図鑑 15種達成', rewardCoins: 500, unlockStamp: 'party' },
  { count: 20, id: 'dex_20', title: 'ペット図鑑 全20種コンプ', rewardCoins: 1500, unlockColor: 'galaxy', unlockStamp: 'supernova' }
];

const PET_CARE_DAILY_MAX = 3;

function rollPetPersonality() {
  return PET_PERSONALITIES[Math.floor(Math.random() * PET_PERSONALITIES.length)];
}

function getPetEvolutionInfo(level = 1) {
  const lv = Math.max(1, Math.min(PET_MAX_LEVEL, Number(level) || 1));
  for (const st of PET_EVOLUTION_STAGES) {
    if (lv >= st.minLv) {
      return {
        stageName: st.stageName,
        aura: st.aura,
        displayTag: `${st.stageName}（Lv.${lv}）`
      };
    }
  }
  return { stageName: '初期段階', aura: 'base', displayTag: `初期段階（Lv.${lv}）` };
}

function getPetLevelMultiplier(level = 1) {
  const lv = Math.max(1, Math.min(PET_MAX_LEVEL, Number(level) || 1));
  if (lv >= 100) return 2.0;
  if (lv >= 50)  return 1.5;
  if (lv >= 25)  return 1.25;
  if (lv >= 10)  return 1.1;
  return 1.0;
}

function ensureUserPetExtras(user) {
  ensureUserPetProgress(user);
  if (!user.petTraits || typeof user.petTraits !== 'object') {
    user.petTraits = {};
  }
  if (!Array.isArray(user.claimedDexRewards)) {
    user.claimedDexRewards = [];
  }
  const today = getTodayJstString();
  if (!user.petCareState || user.petCareState.date !== today) {
    user.petCareState = { date: today, usedCount: 0 };
  }
  const owned = Array.isArray(user.ownedPets) ? user.ownedPets : [];
  for (const pid of owned) {
    if (!user.petTraits[pid]) {
      user.petTraits[pid] = rollPetPersonality().id;
    }
  }
  return user;
}

function buildPetGreetingLine(pet, level = 1, traitId = null, partnerPet = null) {
  if (!pet) return '';
  const trait = PET_PERSONALITIES.find(t => t.id === traitId) || PET_PERSONALITIES[0];
  const evo = getPetEvolutionInfo(level);
  let line = `${pet.emoji} ${pet.name}[${evo.stageName}]（${trait.tag}）：`;
  if (partnerPet && pet.id === 'pet_cat' && partnerPet.id === 'pet_shiba') {
    line += 'わんちゃんと一緒だにゃ！なかよくお話しよ〜🐾';
  } else if (partnerPet && pet.id === 'pet_shiba' && partnerPet.id === 'pet_cat') {
    line += 'にゃんこ発見ワン！今日も楽しく話そうぜ🐶';
  } else if (partnerPet && (pet.rarity === 'GOD' || partnerPet.rarity === 'UR')) {
    line += `強大な気配を感じるぞ…！素敵な会話になりそうだ${pet.emoji}`;
  } else if (trait.id === 'cheerful') {
    line += 'やっほー！今日もおしゃべり楽しもうね！✨';
  } else if (trait.id === 'gentle') {
    line += 'ふわり…ゆっくりマイペースにお話ししようね🍃';
  } else if (trait.id === 'curious') {
    line += 'おたからの匂いがするかも…！たくさん話そう💎';
  } else if (trait.id === 'affection') {
    line += 'なでなでされたらうれしいな〜！よろしくね💖';
  } else {
    line += '良き出会いになったな。存分に語り合おう👑';
  }
  return line;
}

function applyDexMilestonesForUser(user) {
  ensureUserPetExtras(user);
  const ownedCount = Array.isArray(user.ownedPets) ? user.ownedPets.length : 0;
  const newlyUnlocked = [];
  for (const m of PET_DEX_MILESTONES) {
    if (ownedCount >= m.count && !user.claimedDexRewards.includes(m.id)) {
      user.claimedDexRewards.push(m.id);
      user.coins = (Number(user.coins) || 0) + (m.rewardCoins || 0);
      if (m.unlockColor && Array.isArray(user.unlockedColors) && !user.unlockedColors.includes(m.unlockColor)) {
        user.unlockedColors.push(m.unlockColor);
      }
      if (m.unlockStamp && Array.isArray(user.unlockedStamps) && !user.unlockedStamps.includes(m.unlockStamp)) {
        user.unlockedStamps.push(m.unlockStamp);
      }
      newlyUnlocked.push(m);
    }
  }
  return newlyUnlocked;
}

// --- ペット相棒：2往復チャット報酬設定（レア度別） ---
const PET_CHAT_BONUS_BY_RARITY = {
  N:   5,
  R:   15,
  SR:  30,
  UR:  60,
  GOD: 120
};

function getPetChatBonusForUser(user) {
  if (!user || !user.equippedPet) return { bonus: 0, pet: null, level: 1, mult: 1 };
  const pet = getPetById(user.equippedPet);
  if (!pet) return { bonus: 0, pet: null, level: 1, mult: 1 };
  const lv = Number((ensureUserPetProgress(user))[pet.id] || 1);
  const mult = getPetLevelMultiplier(lv);
  const baseBonus = PET_CHAT_BONUS_BY_RARITY[pet.rarity] || 0;
  const scaledBonus = Math.round(baseBonus * mult);
  return { bonus: scaledBonus, pet, level: lv, mult };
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

async function recordMatchStatsForUser(accountUsername, targetSocket) {
  if (!accountUsername) return;
  const user = await getUser(accountUsername);
  if (!user) return;
  user.talkCount = (user.talkCount || 0) + 1;
  ensureDailyProgress(user);
  user.dailyProgress.matches = (user.dailyProgress.matches || 0) + 1;
  await saveUser(user);
  if (targetSocket) {
    targetSocket.emit('daily-updated', {
      daily: buildDailyStatus(user),
      talkCount: user.talkCount
    });
  }
}

async function createMatch(socketA, infoA, socketB, infoB, mode, sharedTags) {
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
    isOfficial: Boolean(infoA.isOfficial),
    accountUsername: infoA.accountUsername,
    nameColor: infoA.nameColor,
    equippedPet: infoA.equippedPet || null,
    ageGroup: sanitizeAgeGroup(infoA.ageGroup),
    gender: sanitizeGender(infoA.gender)
  });
  userState.set(socketB.id, {
    mode,
    roomId,
    nickname: infoB.nickname,
    isOwner: infoB.isOwner,
    isOfficial: Boolean(infoB.isOfficial),
    accountUsername: infoB.accountUsername,
    nameColor: infoB.nameColor,
    equippedPet: infoB.equippedPet || null,
    ageGroup: sanitizeAgeGroup(infoB.ageGroup),
    gender: sanitizeGender(infoB.gender)
  });

  const roomData = {
    mode,
    users: [socketA.id, socketB.id],
    msgCounts: { [socketA.id]: 0, [socketB.id]: 0 },
    rewarded: false,
    voiceTimer: null,
    usedTopicIndices: new Set(),
    lastTopicIndex: -1,
    lastTopicAt: 0,
    matchStartedAt: Date.now()
  };

  if (mode === 'voice') {
    roomData.voiceTimer = setTimeout(() => {
      grantRoomCoins(roomId, VOICE_REWARD_COINS, `${VOICE_REWARD_SECONDS}秒以上の通話達成ボーナス！`);
    }, VOICE_REWARD_SECONDS * 1000);
  }
  rooms.set(roomId, roomData);

  // 累計会話回数とデイリーマッチング進捗を更新
  await recordMatchStatsForUser(infoA.accountUsername, socketA);
  await recordMatchStatsForUser(infoB.accountUsername, socketB);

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

  const partnerProfileForA = buildPublicProfileItems(infoB.ageGroup, infoB.gender);
  const partnerProfileForB = buildPublicProfileItems(infoA.ageGroup, infoA.gender);

  const petA = infoA.equippedPet ? getPetById(infoA.equippedPet) : null;
  const petB = infoB.equippedPet ? getPetById(infoB.equippedPet) : null;
  const userAObj = infoA.accountUsername ? await getUser(infoA.accountUsername) : null;
  const userBObj = infoB.accountUsername ? await getUser(infoB.accountUsername) : null;
  const lvA = userAObj && petA ? Number((ensureUserPetProgress(userAObj))[petA.id] || 1) : 1;
  const lvB = userBObj && petB ? Number((ensureUserPetProgress(userBObj))[petB.id] || 1) : 1;
  const traitA = userAObj && petA ? (ensureUserPetExtras(userAObj).petTraits[petA.id] || null) : null;
  const traitB = userBObj && petB ? (ensureUserPetExtras(userBObj).petTraits[petB.id] || null) : null;
  const petGreetings = [
    petA ? buildPetGreetingLine(petA, lvA, traitA, petB) : '',
    petB ? buildPetGreetingLine(petB, lvB, traitB, petA) : ''
  ].filter(Boolean);

  socketA.emit('matched', {
    mode,
    initiator: true,
    iceServers,
    partnerNickname: infoB.nickname,
    partnerIsOwner: infoB.isOwner,
    partnerIsOfficial: Boolean(infoB.isOfficial),
    partnerColor: infoB.nameColor,
    partnerPet: petB ? { ...petB, level: lvB, evolution: getPetEvolutionInfo(lvB) } : null,
    partnerAccount: canFriend ? infoB.accountUsername : null,
    partnerCanReceiveGift: Boolean(infoB.accountUsername),
    partnerProfile: partnerProfileForA,
    sharedTags,
    petGreetings
  });

  socketB.emit('matched', {
    mode,
    initiator: false,
    iceServers,
    partnerNickname: infoA.nickname,
    partnerIsOwner: infoA.isOwner,
    partnerIsOfficial: Boolean(infoA.isOfficial),
    partnerColor: infoA.nameColor,
    partnerPet: petA ? { ...petA, level: lvA, evolution: getPetEvolutionInfo(lvA) } : null,
    partnerAccount: canFriend ? infoA.accountUsername : null,
    partnerCanReceiveGift: Boolean(infoA.accountUsername),
    partnerProfile: partnerProfileForB,
    sharedTags,
    petGreetings
  });
}

async function findAndMatchPartner(socket, mode, myInfo, allowAny) {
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
      if (isPairBlocked(socket.id, candidate.socketId)) continue;
      const sharedTags = myInfo.tags.filter(t => candidate.tags.includes(t));
      if (sharedTags.length > 0) {
        const partnerSocket = io.sockets.sockets.get(candidate.socketId);
        if (partnerSocket) {
          await createMatch(partnerSocket, candidate, socket, myInfo, mode, sharedTags);
          return true;
        }
      }
    }
  }

  if (allowAny || myInfo.tags.length === 0) {
    for (let i = 0; i < queue.length; i++) {
      const candidate = queue[i];
      if (candidate.socketId === socket.id) continue;
      if (isPairBlocked(socket.id, candidate.socketId)) continue;
      const partnerSocket = io.sockets.sockets.get(candidate.socketId);
      if (partnerSocket) {
        const sharedTags = myInfo.tags.filter(t => candidate.tags.includes(t));
        await createMatch(partnerSocket, candidate, socket, myInfo, mode, sharedTags);
        return true;
      }
    }
  }

  return false;
}


const OX_DIFFICULT_QUESTIONS = [
  {
    category: '理科・宇宙難問',
    statement: '金星は太陽系の惑星の中で、自転の向きが地球と逆（東から西へ回る）である。',
    answer: 'O',
    explanation: '金星はほぼ逆回転（東から西へ自転）します'
  },
  {
    category: '地理・世界難問',
    statement: 'オーストラリアの首都はシドニーである。',
    answer: 'X',
    explanation: 'オーストラリアの首都はキャンベラです'
  },
  {
    category: '歴史・文化難問',
    statement: '日本で初めて「円」という通貨単位が法定通貨として採用されたのは明治時代である。',
    answer: 'O',
    explanation: '1871年（明治4年）の新貨条例で「円」が採用されました'
  },
  {
    category: '数学・雑学難問',
    statement: '0（ゼロ）は偶数である。',
    answer: 'O',
    explanation: '2で割り切れる整数（0 = 2×0）なので0は偶数です'
  },
  {
    category: '生物・自然難問',
    statement: 'タコの心臓は1つしかない。',
    answer: 'X',
    explanation: 'タコには全身に送る心臓1つとエラに送る心臓2つの計3つがあります'
  },
  {
    category: '地理・日本難問',
    statement: '日本国内で最も面積が大きい湖は琵琶湖だが、最も水深が深い湖は田沢湖である。',
    answer: 'O',
    explanation: '田沢湖の最深部は423.4mで日本一深い湖です'
  },
  {
    category: '化学・元素難問',
    statement: '元素記号「Au」は銀を表す。',
    answer: 'X',
    explanation: 'Auは金（Gold）、銀はAgです'
  },
  {
    category: '文学・言語難問',
    statement: '「うなぎ文（僕はうなぎだ）」のような省略構文は日本語学で「うなぎ文」と呼ばれる。',
    answer: 'O',
    explanation: '奥津敬一郎らが提唱した「うなぎ文」として知られています'
  }
];

const OX_TOTAL_QUESTIONS = 5;
const OX_ROUND_SECONDS = 15;
const OX_WIN_TEAM_COINS = 500;
const OX_DRAW_ALL_COINS = 250;
const OX_ALLOWED_REACTIONS = ['🔥', '👏', '😂', '😮', '❤️', '🎉'];

let activeOxGame = null;

function pickOxFiveQuestions() {
  const pool = [...OX_DIFFICULT_QUESTIONS];
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, OX_TOTAL_QUESTIONS);
}

function assignHalfTeams(socketIds) {
  const shuffled = [...socketIds];
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  const half = Math.ceil(shuffled.length / 2);
  const teamMap = new Map();
  shuffled.forEach((sid, idx) => {
    teamMap.set(sid, idx < half ? 'red' : 'blue');
  });
  return teamMap;
}

function getOxPlayerLabel(socketId) {
  const st = userState.get(socketId);
  if (st && st.nickname) return st.nickname;
  const s = io.sockets.sockets.get(socketId);
  if (s && s.data && s.data.nickname) return s.data.nickname;
  return `プレイヤー${socketId.slice(0, 4)}`;
}

function clearOxTimers() {
  if (!activeOxGame) return;
  if (activeOxGame.roundTimer) {
    clearTimeout(activeOxGame.roundTimer);
    activeOxGame.roundTimer = null;
  }
  if (activeOxGame.nextRoundTimer) {
    clearTimeout(activeOxGame.nextRoundTimer);
    activeOxGame.nextRoundTimer = null;
  }
}

async function rewardOxParticipants(targetSocketIds, coinAmount, reasonLabel) {
  for (const sid of targetSocketIds) {
    const clientSocket = io.sockets.sockets.get(sid);
    if (!clientSocket) continue;
    const st = userState.get(sid);
    if (st && st.isOwner) {
      clientSocket.emit('system-notice', `👑 ${reasonLabel}（管理者は無制限コイン所持中 ∞）`);
      continue;
    }
    const accName = st && st.accountUsername ? st.accountUsername : null;
    if (accName) {
      const user = await getUser(accName);
      if (user) {
        user.coins += coinAmount;
        await saveUser(user);
        clientSocket.emit('coins-updated', {
          coins: user.coins,
          earned: coinAmount,
          reason: reasonLabel
        });
      }
    } else {
      clientSocket.emit('system-notice', `💡 ${reasonLabel}！ログインすると +${coinAmount} コインをアカウント保存できます。`);
    }
  }
}

async function finishOxGame(reason = '全5問終了') {
  if (!activeOxGame) return;
  clearOxTimers();
  const game = activeOxGame;
  activeOxGame = null;

  const redTotal = game.teamScores.red;
  const blueTotal = game.teamScores.blue;
  let winner = 'none';
  let rewardPerWinner = 0;

  if (reason !== '管理者により終了') {
    if (redTotal > blueTotal) {
      winner = 'red';
      rewardPerWinner = OX_WIN_TEAM_COINS;
    } else if (blueTotal > redTotal) {
      winner = 'blue';
      rewardPerWinner = OX_WIN_TEAM_COINS;
    } else {
      winner = 'draw';
      rewardPerWinner = OX_DRAW_ALL_COINS;
    }
  }

  io.emit('ox-game-ended', {
    teamScores: { red: redTotal, blue: blueTotal },
    winner,
    rewardPerWinner,
    reason
  });

  if (winner === 'red' || winner === 'blue') {
    const winners = [];
    for (const [sid, team] of game.teams.entries()) {
      if (team === winner) winners.push(sid);
    }
    const teamName = winner === 'red' ? '赤組' : '青組';
    await rewardOxParticipants(winners, rewardPerWinner, `${teamName}優勝ボーナス（5問正解者数合計 ${Math.max(redTotal, blueTotal)}人）`);
  } else if (winner === 'draw') {
    const allParticipants = Array.from(game.teams.keys());
    await rewardOxParticipants(allParticipants, rewardPerWinner, `同点引き分けボーナス（両チーム ${redTotal}人）`);
  }
}

function finalizeOxRound(roundIndex) {
  if (!activeOxGame || activeOxGame.roundIndex !== roundIndex) return;
  const q = activeOxGame.questions[roundIndex];
  if (!q) return;

  let redAdded = 0;
  let blueAdded = 0;

  for (const [sid, ans] of activeOxGame.answers.entries()) {
    if (ans === q.answer) {
      const team = activeOxGame.teams.get(sid);
      if (team === 'red') {
        redAdded += 1;
        activeOxGame.teamScores.red += 1;
      } else if (team === 'blue') {
        blueAdded += 1;
        activeOxGame.teamScores.blue += 1;
      }
    }
  }

  io.emit('ox-game-round-summary', {
    roundIndex,
    correctAnswer: q.answer,
    redAdded,
    blueAdded,
    teamScores: { ...activeOxGame.teamScores },
    explanation: q.explanation
  });

  const nextIdx = roundIndex + 1;
  if (nextIdx >= activeOxGame.questions.length) {
    activeOxGame.nextRoundTimer = setTimeout(() => {
      finishOxGame('全5問終了');
    }, 3200);
  } else {
    activeOxGame.nextRoundTimer = setTimeout(() => {
      if (!activeOxGame) return;
      activeOxGame.roundIndex = nextIdx;
      emitOxRound(false);
    }, 3200);
  }
}

function emitOxRound(isFirstRound = false) {
  if (!activeOxGame) return;
  const q = activeOxGame.questions[activeOxGame.roundIndex];
  if (!q) {
    finishOxGame('全5問終了');
    return;
  }

  activeOxGame.answers = new Map();
  const durationMs = OX_ROUND_SECONDS * 1000;
  activeOxGame.endsAt = Date.now() + durationMs;
  const currentRoundIdx = activeOxGame.roundIndex;

  for (const [sid, clientSocket] of io.sockets.sockets) {
    const myTeam = activeOxGame.teams.get(sid) || 'spectator';
    clientSocket.emit(isFirstRound ? 'ox-game-started' : 'ox-game-round', {
      gameId: activeOxGame.gameId,
      roundIndex: currentRoundIdx,
      totalQuestions: OX_TOTAL_QUESTIONS,
      roundSeconds: OX_ROUND_SECONDS,
      endsAt: activeOxGame.endsAt,
      myTeam,
      teamScores: { ...activeOxGame.teamScores },
      question: {
        category: q.category,
        statement: q.statement
      }
    });
  }

  activeOxGame.roundTimer = setTimeout(() => {
    finalizeOxRound(currentRoundIdx);
  }, durationMs);
}



// --- 管理者アンケート管理 ---
let activeGlobalPoll = null;
let globalPollCloseTimer = null;

function closeActiveGlobalPoll(reason = 'closed') {
  if (globalPollCloseTimer) {
    clearTimeout(globalPollCloseTimer);
    globalPollCloseTimer = null;
  }
  if (!activeGlobalPoll) return;
  activeGlobalPoll = null;
  io.emit('global-poll-closed', { reason });
  for (const [sid, s] of io.sockets.sockets) {
    const sState = userState.get(sid);
    if (sState && sState.isOwner) {
      s.emit('owner-poll-results', null);
    }
  }
}

// --- ブロック管理（IP / ユーザーID / セッション単位） ---
const blockedIpsBySocket = new Map();
const blockedAccountsBySocket = new Map();
const lastInquiryTimeByIp = new Map();

function getSocketAccountLower(socketId) {
  const st = userState.get(socketId);
  if (st && st.accountUsername) return st.accountUsername.toLowerCase();
  return null;
}

function isSocketBlockedBy(blockerSocketId, targetSocketId) {
  const targetSock = io.sockets.sockets.get(targetSocketId);
  if (!targetSock) return false;
  const targetIp = getClientIp(targetSock);
  const ipSet = blockedIpsBySocket.get(blockerSocketId);
  if (ipSet && targetIp && ipSet.has(targetIp)) return true;

  const targetAcc = getSocketAccountLower(targetSocketId);
  const accSet = blockedAccountsBySocket.get(blockerSocketId);
  if (accSet && targetAcc && accSet.has(targetAcc)) return true;
  return false;
}

function isPairBlocked(socketIdA, socketIdB) {
  return isSocketBlockedBy(socketIdA, socketIdB) || isSocketBlockedBy(socketIdB, socketIdA);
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

  socket.emit('shop-catalog', { colors: NAME_COLORS, stamps: STAMPS, perks: SPECIAL_PERKS, pets: PET_POOL, petGachaCost: PET_GACHA_COST });

  socket.on('verify-owner', (ownerKey) => {
    const valid = verifyOwnerKey(ownerKey);
    if (valid) {
      socketIsOwner = true;
      socket.emit('owner-online-boost-updated', { boost: ownerOnlineBoost });
    }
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
        ownedPets: [],
        equippedPet: null,
        friends: [],
        friendRequests: [],
        talkCount: 0,
        dailyDate: getTodayJstString(),
        dailyProgress: { matches: 0, topics: 0, claimed: [] },
        ageGroup: 'private',
        gender: 'private',
        isOfficial: false,
        hasLegendLogin: false,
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

      if (ensureDailyProgress(user)) {
        await saveUser(user);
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
      notifyLegendUserLogin(user);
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
    if (ensureDailyProgress(user)) {
      await saveUser(user);
    }
    bindSocketToAccount(user.username);
    const friendData = await buildFriendStatusList(user);
    socket.emit('auth-success', {
      token,
      user: sanitizeUserForClient(user),
      ...friendData,
      isNew: false
    });
    notifyLegendUserLogin(user);
  });

  socket.on('auth-logout', (token) => {
    if (typeof token === 'string') activeTokens.delete(token);
    unbindSocketFromAccount();
  });

  // --- デイリークエスト一覧取得＆報酬受取 ---
  socket.on('get-daily', async () => {
    if (!loggedInUsername) return;
    const user = await getUser(loggedInUsername);
    if (!user) return;
    if (ensureDailyProgress(user)) {
      await saveUser(user);
    }
    socket.emit('daily-updated', {
      daily: buildDailyStatus(user),
      talkCount: user.talkCount || 0
    });
  });

  socket.on('claim-daily-quest', async (questId) => {
    try {
      if (!loggedInUsername || typeof questId !== 'string') return;
      const quest = DAILY_QUESTS.find(q => q.id === questId);
      if (!quest) return;

      const user = await getUser(loggedInUsername);
      if (!user) return;
      ensureDailyProgress(user);

      const currentVal = user.dailyProgress[quest.type] || 0;
      if (currentVal < quest.target) {
        socket.emit('system-notice', 'まだクエスト条件を達成していません。');
        return;
      }
      if (user.dailyProgress.claimed.includes(quest.id)) {
        socket.emit('system-notice', '本日の報酬はすでに受け取り済みです。');
        return;
      }

      user.dailyProgress.claimed.push(quest.id);
      user.coins += quest.reward;
      await saveUser(user);

      socket.emit('daily-claimed', {
        questId: quest.id,
        title: quest.title,
        reward: quest.reward,
        coins: user.coins,
        daily: buildDailyStatus(user)
      });
    } catch (err) {
      console.error('claim-daily-quest error:', err);
    }
  });

  // --- 累計会話回数ランキング（TOP 15） ---
  socket.on('get-ranking', async () => {
    try {
      const data = await getTalkRanking(loggedInUsername);
      socket.emit('ranking-data', data);
    } catch (err) {
      console.error('get-ranking error:', err);
    }
  });

  // --- お題ボタン（全50種類・連続重複防止・連打クールダウン付き） ---
  socket.on('draw-topic', async () => {
    try {
      const state = userState.get(socket.id);
      if (!state || !state.roomId) return;

      const room = rooms.get(state.roomId);
      if (!room) return;

      const now = Date.now();
      const elapsed = now - (room.lastTopicAt || 0);
      if (elapsed < TOPIC_COOLDOWN_MS) {
        const remainSec = Math.ceil((TOPIC_COOLDOWN_MS - elapsed) / 1000);
        socket.emit('topic-cooldown', { remainingMs: TOPIC_COOLDOWN_MS - elapsed, remainSec });
        return;
      }
      room.lastTopicAt = now;

      if (!(room.usedTopicIndices instanceof Set)) {
        room.usedTopicIndices = new Set();
      }
      if (room.usedTopicIndices.size >= TALK_TOPICS.length) {
        room.usedTopicIndices.clear();
      }

      const candidates = [];
      for (let i = 0; i < TALK_TOPICS.length; i++) {
        if (!room.usedTopicIndices.has(i) && i !== room.lastTopicIndex) {
          candidates.push(i);
        }
      }
      if (candidates.length === 0) {
        for (let i = 0; i < TALK_TOPICS.length; i++) {
          if (i !== room.lastTopicIndex) candidates.push(i);
        }
      }

      const chosenIndex = candidates[Math.floor(Math.random() * candidates.length)];
      room.usedTopicIndices.add(chosenIndex);
      room.lastTopicIndex = chosenIndex;

      const topicText = TALK_TOPICS[chosenIndex];

      // 押したユーザーのデイリークエスト「お題ボタンを1回使う」を進捗更新
      if (loggedInUsername) {
        const user = await getUser(loggedInUsername);
        if (user) {
          ensureDailyProgress(user);
          user.dailyProgress.topics = (user.dailyProgress.topics || 0) + 1;
          await saveUser(user);
          socket.emit('daily-updated', {
            daily: buildDailyStatus(user),
            talkCount: user.talkCount || 0
          });
        }
      }

      io.to(state.roomId).emit('topic-drawn', {
        topic: topicText,
        number: chosenIndex + 1,
        total: TALK_TOPICS.length,
        drawnBy: state.nickname,
        cooldownMs: TOPIC_COOLDOWN_MS
      });
    } catch (err) {
      console.error('draw-topic error:', err);
    }
  });

  // --- ペットガチャ（1回100コイン・全12キャラ）＆相棒装備 ---
  socket.on('pet-gacha-roll', async (payload = {}) => {
    try {
      const rawCount = Number(payload && payload.count);
      const count = (rawCount === 10 || rawCount === 100) ? rawCount : 1;
      const ownerKey = payload && payload.ownerKey;
      const isOwner = socketIsOwner || verifyOwnerKey(ownerKey);

      if (!loggedInUsername) {
        socket.emit('pet-gacha-result', {
          ok: false,
          count,
          message: 'ペットガチャを引くにはログインが必要です。'
        });
        return;
      }

      const user = await getUser(loggedInUsername);
      if (!user) return;

      const totalCost = PET_GACHA_COST * count;
      if (!isOwner && user.coins < totalCost) {
        socket.emit('pet-gacha-result', {
          ok: false,
          count,
          message: `コインが足りません（${count}連必要: ${totalCost.toLocaleString()}コイン / 所持: ${Number(user.coins || 0).toLocaleString()}コイン）`
        });
        return;
      }

      if (!isOwner) {
        user.coins -= totalCost;
      }
      if (!Array.isArray(user.ownedPets)) user.ownedPets = [];
      const petLevels = ensureUserPetProgress(user);

      const pulls = [];
      let totalRefundCoins = 0;
      let newCount = 0;
      let levelUpCount = 0;
      let highestRarity = 'N';
      const rarityRank = { N: 1, R: 2, SR: 3, UR: 4, GOD: 5 };
      const bestRarePets = [];

      for (let i = 0; i < count; i++) {
        const drawn = drawRandomPet();
        const alreadyOwned = user.ownedPets.includes(drawn.id);
        let refundCoins = 0;
        let bonusLevelUp = false;

        if (alreadyOwned) {
          const curLv = Number(petLevels[drawn.id] || 1);
          if (curLv < PET_MAX_LEVEL) {
            petLevels[drawn.id] = curLv + 1;
            bonusLevelUp = true;
            levelUpCount += 1;
          }
          refundCoins =
            drawn.rarity === 'GOD' ? 100 :
            drawn.rarity === 'UR'  ? 80 :
            drawn.rarity === 'SR'  ? 60 :
            drawn.rarity === 'R'   ? 40 : 20;
          if (!isOwner) {
            user.coins += refundCoins;
          }
          totalRefundCoins += refundCoins;
        } else {
          user.ownedPets.push(drawn.id);
          petLevels[drawn.id] = 1;
          ensureUserPetExtras(user).petTraits[drawn.id] = rollPetPersonality().id;
          newCount += 1;
          if (!user.equippedPet) {
            user.equippedPet = drawn.id;
          }
        }

        if ((rarityRank[drawn.rarity] || 1) > (rarityRank[highestRarity] || 1)) {
          highestRarity = drawn.rarity;
        }
        if (drawn.rarity === 'GOD' || drawn.rarity === 'UR' || drawn.rarity === 'SR') {
          bestRarePets.push(drawn);
        }

        pulls.push({
          pet: drawn,
          isNew: !alreadyOwned,
          refundCoins,
          bonusLevelUp,
          level: Number(petLevels[drawn.id] || 1)
        });
      }

      const unlockedDex = applyDexMilestonesForUser(user);
      await saveUser(user);
      if (unlockedDex.length > 0) {
        socket.emit('system-notice', `🏆 ペット図鑑達成！ ${unlockedDex.map(d => `${d.title}(+${d.rewardCoins}コイン)`).join(' / ')}`);
      }
      const st = userState.get(socket.id);
      if (st) st.equippedPet = user.equippedPet;

      const sanitized = sanitizeUserForClient(user);
      socket.emit('user-updated', sanitized);

      const first = pulls[0];
      socket.emit('pet-gacha-result', {
        ok: true,
        count,
        spentCoins: isOwner ? 0 : totalCost,
        pulls,
        pet: first.pet,
        isNew: first.isNew,
        refundCoins: totalRefundCoins,
        newCount,
        levelUpCount,
        highestRarity,
        bonusLevelUp: first.bonusLevelUp,
        newLevel: first.level,
        coins: user.coins,
        ownedPets: user.ownedPets,
        equippedPet: user.equippedPet,
        petLevels: user.petLevels
      });

      const displayName = user.nickname || user.displayName || user.username;
      const godPulls = bestRarePets.filter(p => p.rarity === 'GOD');
      const urPulls = bestRarePets.filter(p => p.rarity === 'UR');
      if (godPulls.length > 0) {
        const gNames = godPulls.map(p => `${p.emoji} ${p.name}`).join(' / ');
        io.emit('system-notice', `☀【0.01% 神域降臨】${displayName} さんが${count}連ガチャで【GOD】${gNames} を引き当てました！！`);
      } else if (urPulls.length > 0) {
        const uNames = urPulls.map(p => `${p.emoji} ${p.name}`).join(' / ');
        io.emit('system-notice', `👑 ${displayName} さんが${count}連ガチャで【UR】${uNames} を引き当てました！`);
      } else if (bestRarePets.length > 0 && count === 1) {
        const p = bestRarePets[0];
        io.emit('system-notice', `🎉 ${displayName} さんがペットガチャで【${p.rarity}】${p.emoji} ${p.name} を引き当てました！`);
      }
    } catch (err) {
      console.error('pet-gacha-roll error:', err);
      socket.emit('pet-gacha-result', { ok: false, message: 'ガチャ処理中にエラーが発生しました。' });
    }
  });

  socket.on('pet-equip', async ({ petId }) => {
    try {
      if (!loggedInUsername) return;
      const user = await getUser(loggedInUsername);
      if (!user) return;

      if (!petId) {
        user.equippedPet = null;
      } else {
        if (!Array.isArray(user.ownedPets) || !user.ownedPets.includes(petId)) {
          socket.emit('system-notice', '未所持のペットは相棒に設定できません。');
          return;
        }
        user.equippedPet = petId;
      }

      await saveUser(user);
      const st = userState.get(socket.id);
      if (st) st.equippedPet = user.equippedPet;
      socket.emit('user-updated', sanitizeUserForClient(user));
    } catch (err) {
      console.error('pet-equip error:', err);
    }
  });

  socket.on('pet-train', async ({ petId, ownerKey } = {}) => {
    try {
      const isOwner = socketIsOwner || verifyOwnerKey(ownerKey);
      if (!loggedInUsername) {
        socket.emit('pet-train-result', { ok: false, message: 'ペットを強化するにはログインが必要です。' });
        return;
      }
      const user = await getUser(loggedInUsername);
      if (!user) return;

      const pet = getPetById(petId);
      if (!pet) {
        socket.emit('pet-train-result', { ok: false, message: '対象のペットが見つかりません。' });
        return;
      }
      if (!Array.isArray(user.ownedPets) || !user.ownedPets.includes(petId)) {
        socket.emit('pet-train-result', { ok: false, message: '未所持のペットは強化できません。' });
        return;
      }

      const petLevels = ensureUserPetProgress(user);
      const curLv = Number(petLevels[petId] || 1);
      if (curLv >= PET_MAX_LEVEL) {
        socket.emit('pet-train-result', { ok: false, message: `${pet.name} はすでに最大レベル（Lv.${PET_MAX_LEVEL}）です！` });
        return;
      }

      const cost = getPetTrainCost(curLv);
      if (!isOwner && user.coins < cost) {
        socket.emit('pet-train-result', {
          ok: false,
          message: `コインが足りません（強化費用: ${cost}コイン / 所持: ${user.coins}コイン）`
        });
        return;
      }

      if (!isOwner) {
        user.coins -= cost;
      }
      const nextLv = Math.min(PET_MAX_LEVEL, curLv + 1);
      petLevels[petId] = nextLv;

      await saveUser(user);
      const sanitized = sanitizeUserForClient(user);
      socket.emit('user-updated', sanitized);
      socket.emit('pet-train-result', {
        ok: true,
        petId,
        pet,
        prevLevel: curLv,
        level: nextLv,
        maxLevel: PET_MAX_LEVEL,
        stageTitle: getPetStageTitle(nextLv),
        cost: isOwner ? 0 : cost,
        coins: user.coins,
        petLevels: user.petLevels
      });
    } catch (err) {
      console.error('pet-train error:', err);
      socket.emit('pet-train-result', { ok: false, message: 'ペット強化中にエラーが発生しました。' });
    }
  });

  socket.on('pet-pat', () => {
    const state = userState.get(socket.id);
    if (!state || !state.roomId) return;
    socket.to(state.roomId).emit('pet-patted-by-partner', {
      fromNickname: state.nickname || '相手'
    });
    socket.emit('system-notice', '💖 相手の相棒ペットをなでなでしました！');
  });

  socket.on('pet-care', async ({ actionType } = {}) => {
    try {
      if (!loggedInUsername) {
        socket.emit('pet-care-result', { ok: false, message: 'ペットのお世話にはログインが必要です。' });
        return;
      }
      const user = await getUser(loggedInUsername);
      if (!user) return;
      ensureUserPetExtras(user);

      const used = Number(user.petCareState.usedCount || 0);
      if (used >= PET_CARE_DAILY_MAX) {
        socket.emit('pet-care-result', { ok: false, message: '本日のお世話（1日3回）はすべて完了しました！' });
        return;
      }
      const targetPetId = user.equippedPet || (Array.isArray(user.ownedPets) ? user.ownedPets[0] : null);
      const pet = targetPetId ? getPetById(targetPetId) : null;
      if (!pet) {
        socket.emit('pet-care-result', { ok: false, message: 'お世話できるペットがいません。ガチャでペットを仲間にしましょう！' });
        return;
      }

      user.petCareState.usedCount = used + 1;
      const curLv = Number(user.petLevels[pet.id] || 1);
      const didLevelUp = curLv < PET_MAX_LEVEL && Math.random() < 0.45;
      if (didLevelUp) {
        user.petLevels[pet.id] = curLv + 1;
      }
      const bonusCoins = actionType === 'play' ? 12 : 10;
      user.coins = (Number(user.coins) || 0) + bonusCoins;
      await saveUser(user);

      const remaining = Math.max(0, PET_CARE_DAILY_MAX - user.petCareState.usedCount);
      const actLabel = actionType === 'play' ? 'いっしょにあそぶ' : 'おやつをあげる';
      socket.emit('user-updated', sanitizeUserForClient(user));
      socket.emit('pet-care-result', {
        ok: true,
        remaining,
        coins: user.coins,
        bonusCoins,
        didLevelUp,
        newLevel: Number(user.petLevels[pet.id] || 1),
        message: didLevelUp
          ? `🎉 ${pet.emoji} ${pet.name} と「${actLabel}」して Lv.${curLv} → Lv.${Number(user.petLevels[pet.id])} に成長！+${bonusCoins}コイン獲得（残り${remaining}回）`
          : `🐾 ${pet.emoji} ${pet.name} と「${actLabel}」しました！+${bonusCoins}コイン獲得（残り${remaining}回）`
      });
    } catch (err) {
      console.error('pet-care error:', err);
      socket.emit('pet-care-result', { ok: false, message: 'お世話処理中にエラーが発生しました。' });
    }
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
    } else if (type === 'perk') {
      const perkInfo = SPECIAL_PERKS[itemId];
      if (!perkInfo) return;
      if (itemId === 'legend_login') {
        if (user.hasLegendLogin) {
          user.legendLoginEnabled = !(user.legendLoginEnabled !== false);
          await saveUser(user);
          socket.emit('user-updated', sanitizeUserForClient(user));
          socket.emit(
            'system-notice',
            user.legendLoginEnabled
              ? '👑 伝説の降臨ログイン通知（音声＆演出）を ON にしました。'
              : '🔕 伝説の降臨ログイン通知（音声＆演出）を OFF にしました。'
          );
          return;
        }
        if (!isOwner) {
          if (user.coins < perkInfo.price) {
            socket.emit('shop-error', '1,000,000コインが足りません！');
            return;
          }
          user.coins -= perkInfo.price;
        }
        user.hasLegendLogin = true;
        user.legendLoginEnabled = true;
        await saveUser(user);
        socket.emit('user-updated', sanitizeUserForClient(user));
        lastLegendLoginAt.set(user.username.toLowerCase(), Date.now());
        io.emit('legend-login-announce', {
          username: user.nickname || user.displayName || user.username,
          isPurchase: true
        });
      }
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

  // --- フレンド検索・申請・承認・一覧更新 ---
  socket.on('friend-search', async (query) => {
    try {
      if (!loggedInUsername) {
        socket.emit('friend-search-results', { query: '', results: [], error: 'フレンド検索にはログインが必要です。' });
        return;
      }
      const me = await getUser(loggedInUsername);
      if (!me) return;

      const cleanQuery = typeof query === 'string' ? query.trim().slice(0, 20) : '';
      if (!cleanQuery) {
        socket.emit('friend-search-results', { query: '', results: [] });
        return;
      }

      const results = await searchUsersForFriend(cleanQuery, me);
      socket.emit('friend-search-results', { query: cleanQuery, results });
    } catch (err) {
      console.error('friend-search error:', err);
      socket.emit('friend-search-results', { query: '', results: [], error: '検索中にエラーが発生しました。' });
    }
  });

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

  socket.on('friend-reject', async (requesterUsername) => {
    if (!loggedInUsername || typeof requesterUsername !== 'string') return;
    const me = await getUser(loggedInUsername);
    if (!me) return;
    const targetLower = requesterUsername.trim().toLowerCase();
    const beforeLen = (me.friendRequests || []).length;
    me.friendRequests = (me.friendRequests || []).filter(r => String(r).toLowerCase() !== targetLower);
    if (me.friendRequests.length !== beforeLen) {
      await saveUser(me);
    }
    socket.emit('friends-updated', await buildFriendStatusList(me));
    socket.emit('system-notice', `「${requesterUsername}」さんからのフレンド申請を拒否しました。`);
  });

  socket.on('friend-remove', async (targetUsername) => {
    if (!loggedInUsername || typeof targetUsername !== 'string') return;
    const me = await getUser(loggedInUsername);
    const target = await getUser(targetUsername);
    if (!me) return;
    const targetLower = targetUsername.trim().toLowerCase();
    const meLower = me.username.toLowerCase();

    me.friends = (me.friends || []).filter(f => String(f).toLowerCase() !== targetLower);
    await saveUser(me);
    socket.emit('friends-updated', await buildFriendStatusList(me));
    socket.emit('system-notice', `「${target ? (target.displayName || target.username) : targetUsername}」さんをフレンドから削除しました。`);

    if (target) {
      target.friends = (target.friends || []).filter(f => String(f).toLowerCase() !== meLower);
      await saveUser(target);
      const targetSockets = onlineUserSockets.get(target.username);
      if (targetSockets) {
        const targetFriendData = await buildFriendStatusList(target);
        for (const sid of targetSockets) {
          io.to(sid).emit('friends-updated', targetFriendData);
        }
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
      isOfficial: Boolean(inviterUser && inviterUser.isOfficial),
      accountUsername: inviterUser ? inviterUser.username : null,
      nameColor: inviterUser ? inviterUser.nameColor : 'default',
      equippedPet: inviterUser ? inviterUser.equippedPet : null,
      ageGroup: inviterUser ? inviterUser.ageGroup : 'private',
      gender: inviterUser ? inviterUser.gender : 'private'
    };
    const infoB = {
      nickname: me ? (me.displayName || me.username) : 'フレンド',
      isOwner: socketIsOwner,
      isOfficial: Boolean(me && me.isOfficial),
      accountUsername: me ? me.username : null,
      nameColor: me ? me.nameColor : 'default',
      equippedPet: me ? me.equippedPet : null,
      ageGroup: me ? me.ageGroup : 'private',
      gender: me ? me.gender : 'private'
    };

    await createMatch(inviterSocket, infoA, socket, infoB, mode, ['フレンド招待']);
  });

  // --- マッチング待機キュー参加 ---
  socket.on('join-queue', async (payload) => {
    if (await isIpBanned(clientIp)) {
      socket.emit('banned', '利用が制限されています。');
      return;
    }

    const mode = payload && payload.mode;
    if (mode !== 'text' && mode !== 'voice') return;

    const prevState = userState.get(socket.id);
    const candidateKeys = [];
    if (loggedInUsername) candidateKeys.push(`acc:${String(loggedInUsername).toLowerCase()}`);
    if (prevState) candidateKeys.push(getReconnectGraceKey(prevState, socket.id));
    candidateKeys.push(`sid:${socket.id}`);

    let restoredGrace = null;
    for (const k of candidateKeys) {
      const entry = disconnectedUserKeys.get(k);
      if (entry && entry.expiresAt > Date.now() && rooms.has(entry.roomId)) {
        restoredGrace = { key: k, entry };
        break;
      }
    }

    if (restoredGrace) {
      const { key, entry } = restoredGrace;
      disconnectedUserKeys.delete(key);
      const t = disconnectedRoomTimers.get(entry.roomId);
      if (t) {
        clearTimeout(t);
        disconnectedRoomTimers.delete(entry.roomId);
      }
      const room = rooms.get(entry.roomId);
      if (room && !room.users.includes(socket.id)) {
        room.users.push(socket.id);
      }
      socket.join(entry.roomId);
      userState.set(socket.id, {
        roomId: entry.roomId,
        mode: entry.mode,
        nickname: entry.nickname,
        isOwner: entry.isOwner,
        isOfficial: entry.isOfficial,
        accountUsername: entry.accountUsername,
        nameColor: entry.nameColor,
        equippedPet: entry.equippedPet,
        ageGroup: entry.ageGroup,
        gender: entry.gender
      });
      socket.to(entry.roomId).emit('partner-reconnected', {
        message: '相手が再接続してチャットに復帰しました！'
      });
      socket.emit('room-reconnected', {
        roomId: entry.roomId,
        mode: entry.mode,
        message: '切断前のチャットルームに復帰しました！'
      });
      return;
    }

    leaveCurrentRoom(socket);
    lastPartnerMap.delete(socket.id);

    const { nickname, isOwner } = sanitizeNicknameAndOwner(payload.nickname, payload.ownerKey);
    if (isOwner) socketIsOwner = true;
    const tags = sanitizeTags(payload.tags);
    const ageGroup = sanitizeAgeGroup(payload.ageGroup);
    const gender = sanitizeGender(payload.gender);

    let nameColor = 'default';
    let isOfficial = false;
    let equippedPet = null;
    let finalNickname = nickname;
    if (loggedInUsername) {
      const user = await getUser(loggedInUsername);
      if (user) {
        nameColor = user.nameColor || 'default';
        isOfficial = Boolean(user.isOfficial);
        equippedPet = user.equippedPet || null;
        if (!payload.nickname || !payload.nickname.trim()) {
          finalNickname = user.displayName || user.username;
        }
        user.ageGroup = ageGroup;
        user.gender = gender;
        if (typeof payload.nickname === 'string' && payload.nickname.trim()) {
          const nickClean = payload.nickname.trim().slice(0, 20);
          if (!isOwner && !containsNgWord(nickClean)) {
            user.nickname = nickClean;
          }
        }
        await saveUser(user);
      }
    }

    const myInfo = {
      socketId: socket.id,
      nickname: finalNickname,
      tags,
      isOwner,
      isOfficial,
      accountUsername: loggedInUsername,
      nameColor,
      equippedPet,
      ageGroup,
      gender,
      fallbackTimer: null
    };

    if (isOwner) socket.emit('owner-verified', true);

    const matched = await findAndMatchPartner(socket, mode, myInfo, tags.length === 0);
    if (matched) return;

    userState.set(socket.id, {
      mode,
      roomId: null,
      nickname: finalNickname,
      isOwner,
      isOfficial,
      accountUsername: loggedInUsername,
      nameColor,
      equippedPet,
      ageGroup,
      gender
    });
    queues[mode].push(myInfo);

    if (tags.length > 0) {
      socket.emit('waiting', { tagSearching: true, tags });
      myInfo.fallbackTimer = setTimeout(async () => {
        const stillWaiting = queues[mode].some(item => item.socketId === socket.id);
        if (!stillWaiting) return;
        socket.emit('waiting', { tagSearching: false, tags });
        await findAndMatchPartner(socket, mode, myInfo, true);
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
    let isVipStamp = false;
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
      isVipStamp = Boolean(stamp.vip);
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
      isVipStamp,
      isOwnerStamp,
      isOwner: state.isOwner,
      isOfficial: Boolean(state.isOfficial),
      nameColor: state.nameColor
    });
    socket.to(state.roomId).emit('chat-message', {
      msgId,
      text,
      stampId,
      stampEmoji,
      isPremiumStamp,
      isVipStamp,
      isOwnerStamp,
      nickname: state.nickname,
      isOwner: state.isOwner,
      isOfficial: Boolean(state.isOfficial),
      nameColor: state.nameColor
    });

    const roomForSouvenir = rooms.get(state.roomId);
    if (roomForSouvenir && state.accountUsername && !state.isOwner) {
      roomForSouvenir.totalMsgs = (roomForSouvenir.totalMsgs || 0) + 1;
      const sUser = await getUser(state.accountUsername);
      if (sUser && sUser.equippedPet) {
        const sPet = getPetById(sUser.equippedPet);
        const sTrait = (ensureUserPetExtras(sUser).petTraits[sUser.equippedPet]) || '';
        const dropChance = (sTrait === 'curious' ? 0.14 : 0.08) + Math.min(0.08, (roomForSouvenir.totalMsgs || 0) * 0.008);
        if (Math.random() < dropChance) {
          const giftCoins = sPet && (sPet.rarity === 'GOD' || sPet.rarity === 'UR') ? 25 : (sPet && sPet.rarity === 'SR' ? 15 : 8);
          sUser.coins = (Number(sUser.coins) || 0) + giftCoins;
          await saveUser(sUser);
          const msgText = `🎁 ${sPet ? `${sPet.emoji} ${sPet.name}` : '相棒ペット'} がおみやげを見つけて +${giftCoins} コイン拾ってきたよ！`;
          socket.emit('coins-updated', { coins: sUser.coins, earned: giftCoins, reason: `${sPet ? sPet.name : '相棒'}のおみやげ` });
          io.to(state.roomId).emit('pet-souvenir-found', {
            finderNickname: state.nickname,
            petName: sPet ? `${sPet.emoji} ${sPet.name}` : '相棒',
            coins: giftCoins,
            message: msgText
          });
        }
      }
    }

    const room = rooms.get(state.roomId);
    if (room && !room.rewarded) {
      room.msgCounts[socket.id] = (room.msgCounts[socket.id] || 0) + 1;
      const counts = Object.values(room.msgCounts);
      if (counts.length === 2 && counts[0] >= CHAT_REWARD_TURNS && counts[1] >= CHAT_REWARD_TURNS) {
        room.rewarded = true;
        for (const sid of room.users) {
          const st = userState.get(sid);
          const targetSocket = io.sockets.sockets.get(sid);
          if (!st || !targetSocket) continue;

          if (st.isOwner) {
            targetSocket.emit('system-notice', `👑 ${CHAT_REWARD_TURNS}往復チャット達成ボーナス！（管理者は無制限コイン所持中 ∞）`);
            continue;
          }

          if (st.accountUsername) {
            const user = await getUser(st.accountUsername);
            if (user) {
              const { bonus, pet, level: petLv, mult: petMult } = getPetChatBonusForUser(user);
              const earned = CHAT_REWARD_COINS + bonus;
              user.coins += earned;
              await saveUser(user);
              const reasonText = bonus > 0 && pet
                ? `${CHAT_REWARD_TURNS}往復チャット達成（基本+${CHAT_REWARD_COINS} ＋ ${pet.emoji}${pet.name}[${pet.rarity}/Lv.${petLv}${petMult > 1 ? `×${petMult}` : ''}]+${bonus}）`
                : `${CHAT_REWARD_TURNS}往復チャット達成ボーナス！`;
              targetSocket.emit('coins-updated', {
                coins: user.coins,
                earned,
                reason: reasonText
              });
            }
          } else {
            targetSocket.emit('system-notice', `💡 会員登録してログインすると、今の会話で +${CHAT_REWARD_COINS} コイン獲得できます！`);
          }
        }
      }
    }
  });

  socket.on('message-reaction', ({ msgId, emoji }) => {
    const state = userState.get(socket.id);
    if (!state || !state.roomId || state.mode !== 'text') return;
    if (typeof msgId !== 'string' || !ALLOWED_EMOJIS.includes(emoji)) return;
    socket.to(state.roomId).emit('partner-reaction', { msgId, emoji });
  });

  // 1対1チャット専用の入力中表示（全員チャットには適用しない）
  socket.on('typing-start', () => {
    const state = userState.get(socket.id);
    if (!state || !state.roomId || state.mode !== 'text') return;
    socket.to(state.roomId).emit('partner-typing', {
      isTyping: true,
      nickname: state.nickname
    });
  });

  socket.on('typing-stop', () => {
    const state = userState.get(socket.id);
    if (!state || !state.roomId || state.mode !== 'text') return;
    socket.to(state.roomId).emit('partner-typing', {
      isTyping: false,
      nickname: state.nickname
    });
  });

  // 1対1チャット専用の既読通知（全員チャットには適用しない）
  socket.on('mark-read', (payload) => {
    const state = userState.get(socket.id);
    if (!state || !state.roomId || state.mode !== 'text') return;
    const msgIds = Array.isArray(payload && payload.msgIds)
      ? payload.msgIds.filter(id => typeof id === 'string' && id.length > 0).slice(0, 100)
      : [];
    if (msgIds.length === 0) return;
    socket.to(state.roomId).emit('messages-read', {
      msgIds,
      readBy: socket.id
    });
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
    const pollConfig = typeof payload === 'object' && payload && payload.poll ? payload.poll : null;
    const valid = socketIsOwner || verifyOwnerKey(key);
    if (!valid) return;
    if (typeof msgText !== 'string') return;
    const cleanMsg = msgText.trim().slice(0, 240);
    if (!cleanMsg) return;
    if (verifyOwnerKey(key)) socketIsOwner = true;

    let pollPublic = null;
    if (pollConfig && pollConfig.enabled) {
      if (globalPollCloseTimer) {
        clearTimeout(globalPollCloseTimer);
        globalPollCloseTimer = null;
      }
      const mode = pollConfig.mode === 'free' ? 'free' : 'yesno';
      const allowFreeComment = mode === 'free' || Boolean(pollConfig.allowFreeComment);
      const rawMins = Number(pollConfig.durationMinutes);
      const durationMinutes = Number.isFinite(rawMins) && rawMins >= 0
        ? Math.min(120, Math.floor(rawMins))
        : 3;
      const now = Date.now();
      const expiresAt = durationMinutes > 0 ? now + durationMinutes * 60 * 1000 : null;
      const pollId = 'poll_' + now.toString(36) + Math.random().toString(36).slice(2, 5);

      activeGlobalPoll = {
        pollId,
        question: cleanMsg,
        mode, // 'yesno' (はい/いいえ + 任意自由コメント) | 'free' (自由記述のみ)
        allowFreeComment,
        durationMinutes,
        expiresAt,
        createdAt: now,
        yesCount: 0,
        noCount: 0,
        respondedIds: new Set(),
        responses: []
      };
      pollPublic = {
        pollId,
        question: cleanMsg,
        mode,
        allowFreeComment,
        durationMinutes,
        expiresAt,
        yesCount: 0,
        noCount: 0,
        totalCount: 0
      };

      if (expiresAt) {
        globalPollCloseTimer = setTimeout(() => {
          closeActiveGlobalPoll('timeout');
        }, durationMinutes * 60 * 1000);
      }
    }

    io.emit('owner-global-notice', {
      message: cleanMsg,
      sentAt: Date.now(),
      poll: pollPublic
    });

    if (activeGlobalPoll) {
      socket.emit('owner-poll-results', {
        pollId: activeGlobalPoll.pollId,
        question: activeGlobalPoll.question,
        mode: activeGlobalPoll.mode,
        allowFreeComment: activeGlobalPoll.allowFreeComment,
        durationMinutes: activeGlobalPoll.durationMinutes,
        expiresAt: activeGlobalPoll.expiresAt,
        yesCount: 0,
        noCount: 0,
        totalCount: 0,
        responses: []
      });
    }
  });

  socket.on('submit-global-poll', (payload) => {
    if (!activeGlobalPoll || !payload || payload.pollId !== activeGlobalPoll.pollId) {
      socket.emit('poll-submit-result', { ok: false, message: 'このアンケートはすでに終了しています。' });
      return;
    }
    if (activeGlobalPoll.expiresAt && Date.now() >= activeGlobalPoll.expiresAt) {
      closeActiveGlobalPoll('timeout');
      socket.emit('poll-submit-result', { ok: false, message: '受付時間が終了したため回答できません。' });
      return;
    }

    const voterKey = loggedInUsername ? `acc:${loggedInUsername.toLowerCase()}` : `ip:${clientIp}`;
    if (activeGlobalPoll.respondedIds.has(voterKey) && !socketIsOwner) {
      socket.emit('poll-submit-result', { ok: false, message: 'このアンケートにはすでに回答済みです。' });
      return;
    }

    const choice = payload.choice === 'yes' || payload.choice === 'no' ? payload.choice : null;
    const rawFree = typeof payload.freeText === 'string' ? payload.freeText.trim().slice(0, 200) : '';

    if (activeGlobalPoll.mode === 'yesno') {
      if (!choice) {
        socket.emit('poll-submit-result', { ok: false, message: '「はい」または「いいえ」を選択してください。' });
        return;
      }
    } else {
      if (!rawFree) {
        socket.emit('poll-submit-result', { ok: false, message: '自由回答のメッセージを入力してください。' });
        return;
      }
    }

    if (rawFree && !socketIsOwner && containsNgWord(rawFree)) {
      socket.emit('poll-submit-result', { ok: false, message: 'NGワードまたはURLが含まれているため送信できませんでした。' });
      return;
    }

    activeGlobalPoll.respondedIds.add(voterKey);
    if (choice === 'yes') activeGlobalPoll.yesCount += 1;
    if (choice === 'no') activeGlobalPoll.noCount += 1;

    const st = userState.get(socket.id);
    const senderName =
      (st && st.nickname) ||
      (socket.data && socket.data.nickname) ||
      loggedInUsername ||
      `ゲスト(${socket.id.slice(0, 4)})`;

    activeGlobalPoll.responses.unshift({
      senderName,
      choice,
      freeText: rawFree,
      createdAt: Date.now()
    });
    if (activeGlobalPoll.responses.length > 150) {
      activeGlobalPoll.responses = activeGlobalPoll.responses.slice(0, 150);
    }

    const summary = {
      pollId: activeGlobalPoll.pollId,
      question: activeGlobalPoll.question,
      mode: activeGlobalPoll.mode,
      allowFreeComment: activeGlobalPoll.allowFreeComment,
      durationMinutes: activeGlobalPoll.durationMinutes,
      expiresAt: activeGlobalPoll.expiresAt,
      yesCount: activeGlobalPoll.yesCount,
      noCount: activeGlobalPoll.noCount,
      totalCount: activeGlobalPoll.responses.length
    };

    socket.emit('poll-submit-result', {
      ok: true,
      message: 'アンケートへのご回答ありがとうございました！',
      summary
    });

    io.emit('global-poll-counts', summary);

    const fullAdminPayload = {
      ...summary,
      responses: activeGlobalPoll.responses
    };
    for (const [sid, s] of io.sockets.sockets) {
      const sState = userState.get(sid);
      if (sState && sState.isOwner) {
        s.emit('owner-poll-results', fullAdminPayload);
      }
    }
  });

  socket.on('owner-get-poll-results', (ownerKey) => {
    if (!socketIsOwner && !verifyOwnerKey(ownerKey)) return;
    if (activeGlobalPoll && activeGlobalPoll.expiresAt && Date.now() >= activeGlobalPoll.expiresAt) {
      closeActiveGlobalPoll('timeout');
    }
    if (!activeGlobalPoll) {
      socket.emit('owner-poll-results', null);
      return;
    }
    socket.emit('owner-poll-results', {
      pollId: activeGlobalPoll.pollId,
      question: activeGlobalPoll.question,
      mode: activeGlobalPoll.mode,
      allowFreeComment: activeGlobalPoll.allowFreeComment,
      durationMinutes: activeGlobalPoll.durationMinutes,
      expiresAt: activeGlobalPoll.expiresAt,
      yesCount: activeGlobalPoll.yesCount,
      noCount: activeGlobalPoll.noCount,
      totalCount: activeGlobalPoll.responses.length,
      responses: activeGlobalPoll.responses
    });
  });

  socket.on('owner-close-poll', (ownerKey) => {
    if (!socketIsOwner && !verifyOwnerKey(ownerKey)) return;
    closeActiveGlobalPoll('manual');
  });

  socket.on('owner-get-online-boost', (ownerKey) => {
    if (!socketIsOwner && !verifyOwnerKey(ownerKey)) return;
    socket.emit('owner-online-boost-updated', { boost: ownerOnlineBoost });
  });
  socket.on('owner-start-ox-game', (payload) => {
    const key = payload && typeof payload === 'object' ? payload.ownerKey : undefined;
    const valid = socketIsOwner || verifyOwnerKey(key);
    if (!valid) return;
    if (verifyOwnerKey(key)) socketIsOwner = true;

    if (activeOxGame) {
      clearOxTimers();
      activeOxGame = null;
    }

    const socketIds = Array.from(io.sockets.sockets.keys());
    const teams = assignHalfTeams(socketIds);
    const questions = pickOxFiveQuestions();

    activeOxGame = {
      gameId: `ox-${Date.now()}`,
      questions,
      roundSeconds: OX_ROUND_SECONDS,
      roundIndex: 0,
      endsAt: Date.now() + OX_ROUND_SECONDS * 1000,
      teams,
      teamScores: { red: 0, blue: 0 },
      answers: new Map(),
      roundTimer: null,
      nextRoundTimer: null
    };

    emitOxRound(true);
  });

  socket.on('owner-stop-ox-game', (payload) => {
    const key = payload && typeof payload === 'object' ? payload.ownerKey : undefined;
    const valid = socketIsOwner || verifyOwnerKey(key);
    if (!valid) return;
    finishOxGame('管理者により終了');
  });

  socket.on('ox-game-answer', (payload) => {
    if (!activeOxGame) return;
    if (!payload || payload.gameId !== activeOxGame.gameId) return;
    if (payload.roundIndex !== activeOxGame.roundIndex) return;
    if (payload.choice !== 'O' && payload.choice !== 'X') return;
    if (!activeOxGame.teams.has(socket.id)) return;
    if (activeOxGame.answers.has(socket.id)) return;

    activeOxGame.answers.set(socket.id, payload.choice);
    socket.emit('ox-game-answer-result', {
      choice: payload.choice
    });
  });

  socket.on('ox-event-reaction', (payload) => {
    if (!activeOxGame) return;
    const emoji = payload && typeof payload === 'object' ? payload.emoji : null;
    if (!emoji || !OX_ALLOWED_REACTIONS.includes(emoji)) return;
    const senderName = getOxPlayerLabel(socket.id);
    io.emit('ox-event-reaction', {
      senderName,
      emoji
    });
  });


  socket.on('all-chat-message', (payload) => {
    const rawText = payload && typeof payload === 'object' ? payload.text : '';
    if (typeof rawText !== 'string') return;
    const cleanText = rawText.trim().slice(0, 160);
    if (!cleanText) return;
    if (!socketIsOwner && typeof containsNgWord === 'function' && containsNgWord(cleanText)) {
      socket.emit('system-notice', 'NGワードまたはURLが含まれているため全員チャットに送信できませんでした。');
      return;
    }

    const st = typeof userState !== 'undefined' ? userState.get(socket.id) : null;
    const senderName =
      (st && st.nickname) ||
      (socket.data && socket.data.nickname) ||
      `ユーザー${socket.id.slice(0, 4)}`;

    io.emit('all-chat-message', {
      senderName,
      isOwnerMsg: Boolean(socketIsOwner || (st && st.isOwner)),
      text: cleanText
    });
  });

  socket.on('ox-event-chat', (payload) => {
    if (!activeOxGame) return;
    const rawText = payload && typeof payload === 'object' ? payload.text : '';
    if (typeof rawText !== 'string') return;
    const cleanText = rawText.trim().slice(0, 140);
    if (!cleanText) return;
    if (!socketIsOwner && containsNgWord(cleanText)) {
      socket.emit('system-notice', 'NGワードまたはURLが含まれているため送信できませんでした。');
      return;
    }
    const senderName = getOxPlayerLabel(socket.id);
    const team = activeOxGame.teams.get(socket.id) || 'spectator';
    io.emit('ox-event-chat', {
      senderName,
      team,
      text: cleanText
    });
  });


  socket.on('owner-set-online-boost', (payload) => {
    const key = payload && typeof payload === 'object' ? payload.ownerKey : undefined;
    const valid = socketIsOwner || verifyOwnerKey(key);
    if (!valid) return;
    if (verifyOwnerKey(key)) socketIsOwner = true;

    const rawBoost = payload && typeof payload === 'object' ? Number(payload.boost) : 0;
    if (!Number.isInteger(rawBoost) || (rawBoost !== 0 && (rawBoost < 1 || rawBoost > 5000))) {
      socket.emit('system-notice', '加算人数は 1〜5000人（またはリセットの0人）を指定してください。');
      return;
    }

    ownerOnlineBoost = rawBoost;
    broadcastOnlineCount();
    socket.emit('owner-online-boost-updated', { boost: ownerOnlineBoost });
    socket.emit(
      'system-notice',
      ownerOnlineBoost > 0
        ? `👥 オンライン表示人数を +${ownerOnlineBoost}人 増加させました（現在の表示: ${getDisplayedOnlineCount()}人）`
        : `👥 オンライン人数加算をリセットしました（現在の表示: ${getDisplayedOnlineCount()}人）`
    );
  });

  socket.on('owner-get-reports', async (ownerKey) => {
    if (!socketIsOwner && !verifyOwnerKey(ownerKey)) return;
    const reports = await getRecentReports();
    socket.emit('owner-reports-list', reports);
  });
  // --- ブロック処理（相手をブロックして即切断＆今後マッチング除外） ---
  socket.on('block-partner', () => {
    const target = lastPartnerMap.get(socket.id);
    if (!target) {
      socket.emit('system-notice', 'ブロック対象の相手がいません。');
      return;
    }
    if (target.isOwner) {
      socket.emit('system-notice', '管理者はブロックできません。');
      return;
    }

    if (target.ip) {
      if (!blockedIpsBySocket.has(socket.id)) blockedIpsBySocket.set(socket.id, new Set());
      blockedIpsBySocket.get(socket.id).add(target.ip);
    }
    if (target.accountUsername) {
      if (!blockedAccountsBySocket.has(socket.id)) blockedAccountsBySocket.set(socket.id, new Set());
      blockedAccountsBySocket.get(socket.id).add(target.accountUsername.toLowerCase());
    }

    leaveCurrentRoom(socket);
    socket.emit('blocked-done', {
      nickname: target.nickname,
      accountUsername: target.accountUsername || null
    });
  });

  // --- 管理者への問い合わせ送信 ---
  socket.on('send-admin-inquiry', async (payload) => {
    const now = Date.now();
    const prev = lastInquiryTimeByIp.get(clientIp) || 0;
    if (now - prev < 15000 && !socketIsOwner) {
      socket.emit('inquiry-submit-result', {
        ok: false,
        message: '連続送信はできません。15秒ほど待ってから再度送信してください。'
      });
      return;
    }

    const rawCat = payload && typeof payload.category === 'string' ? payload.category.trim() : 'ご意見・要望';
    const allowedCats = ['不具合・バグ報告', '違反・迷惑ユーザーの相談', 'ご意見・要望', 'その他'];
    const category = allowedCats.includes(rawCat) ? rawCat : 'その他';

    const rawMsg = payload && typeof payload.message === 'string' ? payload.message.trim() : '';
    const message = rawMsg.slice(0, 500);
    if (message.length < 3) {
      socket.emit('inquiry-submit-result', {
        ok: false,
        message: '問い合わせ内容は3文字以上で入力してください。'
      });
      return;
    }

    const st = userState.get(socket.id);
    const senderName =
      (st && st.nickname) ||
      (socket.data && socket.data.nickname) ||
      loggedInUsername ||
      `ゲスト(${socket.id.slice(0, 4)})`;

    lastInquiryTimeByIp.set(clientIp, now);
    await addAdminInquiry({
      senderName,
      senderAccount: loggedInUsername || null,
      senderIp: clientIp,
      category,
      message
    });

    socket.emit('inquiry-submit-result', {
      ok: true,
      message: '管理者へメッセージを送信しました。ご協力ありがとうございます！'
    });

    for (const [sid, s] of io.sockets.sockets) {
      const sState = userState.get(sid);
      if (sState && sState.isOwner) {
        s.emit('owner-new-inquiry-alert', { senderName, category });
      }
    }
  });

  // --- オーナー用：問い合わせ一覧取得 ---
  socket.on('owner-get-inquiries', async (ownerKey) => {
    if (!socketIsOwner && !verifyOwnerKey(ownerKey)) return;
    const list = await getRecentInquiries();
    socket.emit('owner-inquiries-list', list);
  });

  // --- オーナー用：NGワード管理（取得・追加・削除） ---
  socket.on('owner-get-ng-words', (ownerKey) => {
    if (!socketIsOwner && !verifyOwnerKey(ownerKey)) return;
    socket.emit('owner-ng-words-updated', { words: dynamicNgWords });
  });

  socket.on('owner-add-ng-word', async (payload) => {
    const key = payload && typeof payload === 'object' ? payload.ownerKey : undefined;
    if (!socketIsOwner && !verifyOwnerKey(key)) return;
    const rawWord = payload && typeof payload.word === 'string' ? payload.word.trim() : '';
    if (!rawWord) return;
    const parts = rawWord.split(/[,、\n]+/).map(w => w.trim()).filter(Boolean);
    const updated = await saveDynamicNgWords([...dynamicNgWords, ...parts]);
    socket.emit('owner-ng-words-updated', { words: updated });
    socket.emit('system-notice', `🚫 NGワードを更新しました（現在 ${updated.length}語 登録中）`);
  });

  socket.on('owner-remove-ng-word', async (payload) => {
    const key = payload && typeof payload === 'object' ? payload.ownerKey : undefined;
    if (!socketIsOwner && !verifyOwnerKey(key)) return;
    const targetWord = payload && typeof payload.word === 'string' ? payload.word.trim() : '';
    if (!targetWord) return;
    const updated = await saveDynamicNgWords(dynamicNgWords.filter(w => w !== targetWord));
    socket.emit('owner-ng-words-updated', { words: updated });
    socket.emit('system-notice', `🗑️ NGワード「${targetWord}」を削除しました`);
  });



  // --- オーナー用：公式マーク（ゴールドバッジ）管理 ---
  socket.on('owner-get-official-users', async (ownerKey) => {
    if (!socketIsOwner && !verifyOwnerKey(ownerKey)) return;
    const list = await getOfficialUsersList();
    socket.emit('owner-official-users-updated', { users: list });
  });

  socket.on('owner-set-official-user', async (payload) => {
    try {
      const key = payload && typeof payload === 'object' ? payload.ownerKey : undefined;
      if (!socketIsOwner && !verifyOwnerKey(key)) return;
      const rawUsername = payload && typeof payload.username === 'string' ? payload.username.trim() : '';
      const grant = Boolean(payload && payload.isOfficial);
      if (!rawUsername) {
        socket.emit('system-notice', 'ユーザーIDを入力してください。');
        return;
      }

      const targetUser = await getUser(rawUsername);
      if (!targetUser) {
        socket.emit('system-notice', `ユーザーID「${rawUsername}」が見つかりませんでした（会員登録済みのIDを指定してください）。`);
        return;
      }

      targetUser.isOfficial = grant;
      await saveUser(targetUser);

      // オンライン中の対象ユーザーソケットにも即時反映
      const targetSockets = onlineUserSockets.get(targetUser.username.toLowerCase());
      if (targetSockets) {
        const sanitized = sanitizeUserForClient(targetUser);
        for (const sid of targetSockets) {
          const st = userState.get(sid);
          if (st) st.isOfficial = grant;
          io.to(sid).emit('user-updated', sanitized);
          io.to(sid).emit(
            'system-notice',
            grant
              ? '✨ 管理者から「公式マーク（ゴールドバッジ）」が付与されました！'
              : '公式マークの付与が解除されました。'
          );
        }
      }

      const list = await getOfficialUsersList();
      socket.emit('owner-official-users-updated', { users: list });
      socket.emit(
        'system-notice',
        grant
          ? `🏅 「${targetUser.displayName || targetUser.username}」に公式マークを付与しました！`
          : `「${targetUser.displayName || targetUser.username}」の公式マークを解除しました。`
      );
    } catch (err) {
      console.error('owner-set-official-user error:', err);
      socket.emit('system-notice', '公式マークの更新中にエラーが発生しました。');
    }
  });

  // --- オーナー用：対象ユーザーのパスワード手動リセット ---
  socket.on('owner-reset-password', async (payload) => {
    try {
      const key = payload && typeof payload === 'object' ? payload.ownerKey : undefined;
      if (!socketIsOwner && !verifyOwnerKey(key)) return;

      const rawUsername = payload && typeof payload.username === 'string' ? payload.username.trim() : '';
      const newPassword = payload && typeof payload.newPassword === 'string' ? payload.newPassword : '';

      if (!rawUsername) {
        socket.emit('owner-password-reset-result', {
          ok: false,
          message: '対象ユーザーのユーザーIDを入力してください。'
        });
        return;
      }

      if (newPassword.length < 4 || newPassword.length > 50) {
        socket.emit('owner-password-reset-result', {
          ok: false,
          message: '新しいパスワードは4〜50文字で入力してください。'
        });
        return;
      }

      const targetUser = await getUser(rawUsername);
      if (!targetUser) {
        socket.emit('owner-password-reset-result', {
          ok: false,
          message: `ユーザーID「${rawUsername}」が見つかりませんでした。`
        });
        return;
      }

      const newSalt = crypto.randomBytes(16).toString('hex');
      const newHash = hashPassword(newPassword, newSalt);
      targetUser.salt = newSalt;
      targetUser.passwordHash = newHash;
      await saveUser(targetUser);

      const targetKey = targetUser.username.toLowerCase();
      for (const [tok, uname] of activeTokens.entries()) {
        if (uname === targetKey) {
          activeTokens.delete(tok);
        }
      }

      const targetSockets = onlineUserSockets.get(targetKey);
      if (targetSockets) {
        for (const sid of targetSockets) {
          io.to(sid).emit('system-notice', '🔐 管理者によりパスワードが変更されました。次回ログイン時は新しいパスワードをご利用ください。');
        }
      }

      socket.emit('owner-password-reset-result', {
        ok: true,
        username: targetUser.displayName || targetUser.username,
        message: `✅ 「${targetUser.displayName || targetUser.username}」のパスワードを変更しました。`
      });
    } catch (err) {
      console.error('owner-reset-password error:', err);
      socket.emit('owner-password-reset-result', {
        ok: false,
        message: 'パスワード変更中にエラーが発生しました。'
      });
    }
  });

  socket.on('leave', () => {
    const st = userState.get(socket.id);
    if (st && st.roomId) {
      const rm = rooms.get(st.roomId);
      if (rm && rm.matchStartedAt && (Date.now() - rm.matchStartedAt) < 2000) {
        const remainSec = Math.max(1, Math.ceil((2000 - (Date.now() - rm.matchStartedAt)) / 1000));
        socket.emit('system-notice', `開始から2秒間は切断できません（あと ${remainSec} 秒）。`);
        return;
      }
    }
    leaveCurrentRoom(socket);
  });
  socket.on('disconnect', () => {
    leaveCurrentRoom(socket, { allowGrace: true });
    unbindSocketFromAccount();
    lastMsgTime.delete(socket.id);
    blockedIpsBySocket.delete(socket.id);
    blockedAccountsBySocket.delete(socket.id);
    setTimeout(broadcastOnlineCount, 100);
  });
});

const PORT = process.env.PORT || 3000;
initStorage().then(() => {
  maybeResetAnnualRanking();
  setInterval(maybeResetAnnualRanking, 30000);
  server.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
  });
}).catch(async err => {
  console.error('Failed to start server:', err);
  console.error('[Storage] PostgreSQL initialization failed; falling back to local storage:', err && err.message);
  try { if (pgPool) await pgPool.end(); } catch (_) {}
  pgPool = null;
  try { await loadDynamicNgWords(); } catch (_) {}
  maybeResetAnnualRanking();
  setInterval(maybeResetAnnualRanking, 30000);
  server.listen(PORT, () => {
    console.log(`Server running on port ${PORT} (local storage fallback)`);
  });
});
