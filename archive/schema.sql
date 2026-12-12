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
