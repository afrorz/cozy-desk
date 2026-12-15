-- SHIRO ARCHIVE(読者の机の投稿)の表。
--   npx wrangler d1 execute cozy-archive --remote --file schema.sql
-- 何度流しても壊れないように IF NOT EXISTS で書く。

-- 投稿した人(Google でログイン)。メールは画面に出さない。表に出すのは nickname だけ
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,               -- Google の sub
  email TEXT NOT NULL,
  nickname TEXT NOT NULL DEFAULT '',
  banned INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

-- ログイン中のしるし(token そのものは持たず、SHA-256 だけ持つ)
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

-- 机。status: pending(承認待ち) / public(公開) / rejected(見送り)
CREATE TABLE IF NOT EXISTS desks (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  sample INTEGER NOT NULL DEFAULT 0, -- 1 = 見本(本人が Gemini で作った絵)
  comment TEXT NOT NULL DEFAULT '',
  tones TEXT NOT NULL DEFAULT '[]',  -- 絞り込みの札(JSON の配列)
  img TEXT NOT NULL,                 -- R2 の大きい写真の名前
  card TEXT NOT NULL,                -- R2 の一覧用の小さい写真の名前
  w INTEGER NOT NULL,
  h INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',     -- 見送りの理由(投稿した人にだけ見える)
  created_at INTEGER NOT NULL,
  published_at INTEGER
);
CREATE INDEX IF NOT EXISTS desks_status ON desks(status, published_at);
CREATE INDEX IF NOT EXISTS desks_user ON desks(user_id, created_at);

-- 写真の札。item は Cozy Desk に載っている物の短い名前(build.py の item_id)。url は投稿者が貼ったリンク
CREATE TABLE IF NOT EXISTS pins (
  desk_id TEXT NOT NULL,
  n INTEGER NOT NULL,
  x REAL NOT NULL,
  y REAL NOT NULL,
  name TEXT NOT NULL,
  item TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (desk_id, n)
);

-- 最後に公開の中身が変わった時刻など(サイトの作り直しを決めるのに使う)
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- ── 反応とひとこと(2026-12-15 足した) ──────────────────────

-- 月のお題で載せた机(theme は "2026-12" のような月)
CREATE TABLE IF NOT EXISTS desk_theme (
  desk_id TEXT PRIMARY KEY,
  theme TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS desk_theme_theme ON desk_theme(theme);

-- 反応。kind: heart(好き) / mimic(まねしたい) / ask(物が知りたい)
-- voter はログイン中の人の id か、"v:" + 画面のランダムな番号の SHA-256。ip は押しすぎを止めるための SHA-256
CREATE TABLE IF NOT EXISTS reactions (
  desk_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  voter TEXT NOT NULL,
  ip TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (desk_id, kind, voter)
);
CREATE INDEX IF NOT EXISTS reactions_ip ON reactions(ip, created_at);

-- ひとこと。hidden: 0 出す / 1 知らせが3人になって自動で隠した / 2 管理する人が隠した
CREATE TABLE IF NOT EXISTS comments (
  id TEXT PRIMARY KEY,
  desk_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  hidden INTEGER NOT NULL DEFAULT 0,
  reports INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS comments_desk ON comments(desk_id, created_at);
CREATE INDEX IF NOT EXISTS comments_user ON comments(user_id, created_at);

-- 「知らせる」を押した人(同じ人は1回だけ数える)
CREATE TABLE IF NOT EXISTS reports (
  comment_id TEXT NOT NULL,
  reporter TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (comment_id, reporter)
);
