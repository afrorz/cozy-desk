// SHIRO ARCHIVE の受け口(Cloudflare Worker)。2026-12-12 本人と決定。
//
// 仕組み
//   投稿画面(cozydesk の /archive/post/、静的ページ + JS)→ この Worker → D1(投稿・札)と R2(写真)
//   公開ページは Cozy Desk の build.py が GET /public/desks を読んで静的に作る(GitHub Actions が30分おきに見る)
//
// ログイン
//   Google のログインボタン(Google Identity Services)が返す ID トークンを、Google の公開鍵で確かめる。
//   確かめたら、ランダムなしるし(token)を返す。画面は localStorage に入れて Authorization: Bearer で送る。
//   D1 には token の SHA-256 だけを置く。
//
// 管理(承認)
//   ADMIN_EMAILS(secret。カンマ区切り)のメールでログインした人だけが /admin/* を使える。
//   見本の机(sample)は管理する人だけが載せられる。
//
// 写真
//   画面の側で縮めて(長い辺 1600px と 640px の JPEG)、位置情報などの写真の付帯情報も消してから送る。
//   ここでは JPEG であることと大きさだけ確かめて R2 に置く。配信は R2 の公開の名前(IMG_ORIGIN)から。

const DAY = 86400;
const SESSION_DAYS = 60;
const MAX_FULL = 2_500_000;
const MAX_CARD = 600_000;
const MAX_PINS = 15;
const POSTS_PER_DAY = 5;
const TONES = ["真っ白", "ピンク", "ラベンダー", "水色", "ミント", "木と白", "ベージュ", "ゲーミング", "小さな机"];

export default {
  async fetch(req, env) {
    const cors = corsHeaders(req, env);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    try {
      const res = await route(req, env);
      for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
      return res;
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.message }, err.status, cors);
      console.error(err);
      return json({ error: "うまくいきませんでした。少し待ってからもう一度お試しください" }, 500, cors);
    }
  },
};

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", ...headers } });
}

function corsHeaders(req, env) {
  const origin = req.headers.get("origin") || "";
  const allow = (env.ALLOW_ORIGINS || "").split(",").map((s) => s.trim());
  if (!allow.includes(origin)) return {};
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "GET,POST,DELETE,OPTIONS",
    "access-control-allow-headers": "authorization,content-type",
    "access-control-max-age": "86400",
    vary: "origin",
  };
}

async function route(req, env) {
  const url = new URL(req.url);
  const p = url.pathname;
  const m = req.method;

  if (p === "/" && m === "GET") return json({ ok: true, name: "SHIRO ARCHIVE" });
  if (p === "/auth/google" && m === "POST") return loginGoogle(req, env);
  if (p === "/auth/dev" && m === "POST") return loginDev(req, env);
  if (p === "/auth/logout" && m === "POST") return logout(req, env);
  if (p === "/me" && m === "GET") return me(req, env);
  if (p === "/me" && m === "POST") return setNickname(req, env);
  if (p === "/desks" && m === "POST") return createDesk(req, env);
  if (p === "/my/desks" && m === "GET") return myDesks(req, env);
  let r;
  if ((r = p.match(/^\/desks\/([a-z0-9]{10})$/)) && m === "DELETE") return deleteDesk(req, env, r[1]);
  if (p === "/public/desks" && m === "GET") return publicDesks(env);
  if (p === "/public/changed" && m === "GET") return json({ changed: await getMeta(env, "changed") });
  if (p === "/admin/desks" && m === "GET") return adminList(req, env, url.searchParams.get("status") || "pending");
  if ((r = p.match(/^\/admin\/desks\/([a-z0-9]{10})\/(approve|reject|pending)$/)) && m === "POST") return adminSet(req, env, r[1], r[2]);
  // 反応とひとこと(2026-12-15 本人「この形で作って」)
  if (p === "/public/stats" && m === "GET") return publicStats(env);
  if ((r = p.match(/^\/public\/social\/([a-z0-9]{10})$/)) && m === "GET") return social(req, env, r[1], url.searchParams.get("v"));
  if ((r = p.match(/^\/public\/react\/([a-z0-9]{10})$/)) && m === "POST") return react(req, env, r[1]);
  if ((r = p.match(/^\/public\/report\/([a-z0-9]{12})$/)) && m === "POST") return report(req, env, r[1]);
  if ((r = p.match(/^\/comments\/([a-z0-9]{10})$/)) && m === "POST") return addComment(req, env, r[1]);
  if ((r = p.match(/^\/comments\/([a-z0-9]{12})$/)) && m === "DELETE") return deleteComment(req, env, r[1]);
  if (p === "/admin/comments" && m === "GET") return adminComments(req, env, url.searchParams.get("f") || "reported");
  if ((r = p.match(/^\/admin\/comments\/([a-z0-9]{12})\/(hide|show)$/)) && m === "POST") return adminComment(req, env, r[1], r[2]);
  if ((r = p.match(/^\/img\/(.+)$/)) && m === "GET" && env.DEV_LOGIN === "1") return devImage(env, r[1]);
  throw new HttpError(404, "見つかりません");
}

// ── ログイン ───────────────────────────────────────────────

const b64urlToBytes = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const b64urlJson = (s) => JSON.parse(new TextDecoder().decode(b64urlToBytes(s)));

async function googleKeys() {
  const cache = caches.default;
  const key = new Request("https://www.googleapis.com/oauth2/v3/certs");
  let res = await cache.match(key);
  if (!res) {
    res = await fetch(key);
    if (!res.ok) throw new HttpError(502, "Google の確認に失敗しました");
    const body = await res.text();
    res = new Response(body, { headers: { "content-type": "application/json", "cache-control": "public, max-age=3600" } });
    await cache.put(key, res.clone());
  }
  return (await res.json()).keys;
}

async function verifyGoogleToken(token, clientId) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) throw new HttpError(400, "ログインの情報が読めません");
  const [h, pl, sig] = parts;
  const header = b64urlJson(h);
  const payload = b64urlJson(pl);
  const jwk = (await googleKeys()).find((k) => k.kid === header.kid);
  if (!jwk || header.alg !== "RS256") throw new HttpError(401, "ログインを確かめられませんでした");
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64urlToBytes(sig), new TextEncoder().encode(`${h}.${pl}`));
  const now = Date.now() / 1000;
  if (!ok || payload.aud !== clientId || !["accounts.google.com", "https://accounts.google.com"].includes(payload.iss)
      || payload.exp < now || !payload.email_verified) {
    throw new HttpError(401, "ログインを確かめられませんでした");
  }
  return payload;
}

async function sha256(s) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function randomId(n = 10) {
  const abc = "abcdefghijkmnopqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(n));
  return [...bytes].map((b) => abc[b % abc.length]).join("");
}

async function startSession(env, sub, email) {
  const now = Math.floor(Date.now() / 1000);
  await env.DB.prepare("INSERT INTO users (id, email, created_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET email = excluded.email")
    .bind(sub, email, now).run();
  const token = randomId(40);
  await env.DB.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
    .bind(await sha256(token), sub, now + SESSION_DAYS * DAY).run();
  await env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(now).run();
  return token;
}

async function loginGoogle(req, env) {
  const { credential } = await req.json();
  if (!env.GOOGLE_CLIENT_ID) throw new HttpError(503, "ログインの準備中です");
  const g = await verifyGoogleToken(credential, env.GOOGLE_CLIENT_ID);
  const token = await startSession(env, `g:${g.sub}`, g.email);
  return json({ token, user: await userView(env, `g:${g.sub}`) });
}

// 手元の確かめ用(wrangler dev で DEV_LOGIN=1 のときだけ)。本番では DEV_LOGIN を置かない
async function loginDev(req, env) {
  if (env.DEV_LOGIN !== "1") throw new HttpError(404, "見つかりません");
  const { email } = await req.json();
  const token = await startSession(env, `dev:${email}`, email);
  return json({ token, user: await userView(env, `dev:${email}`) });
}

async function currentUser(req, env, required = true) {
  const auth = req.headers.get("authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (token) {
    const row = await env.DB.prepare(
      "SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?")
      .bind(await sha256(token), Math.floor(Date.now() / 1000)).first();
    if (row && !row.banned) return row;
  }
  if (required) throw new HttpError(401, "ログインしてください");
  return null;
}

const isAdmin = (env, u) => !!u && (env.ADMIN_EMAILS || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean).includes(u.email.toLowerCase());

async function userView(env, id) {
  const u = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(id).first();
  return { nickname: u.nickname, admin: isAdmin(env, u) };
}

async function logout(req, env) {
  const auth = req.headers.get("authorization") || "";
  if (auth.startsWith("Bearer ")) await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256(auth.slice(7))).run();
  return json({ ok: true });
}

async function me(req, env) {
  const u = await currentUser(req, env);
  return json({ user: await userView(env, u.id) });
}

function cleanNickname(s) {
  const n = String(s || "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 20);
  if (!n) throw new HttpError(400, "表示する名前を入れてください");
  return n;
}

async function setNickname(req, env) {
  const u = await currentUser(req, env);
  const { nickname } = await req.json();
  await env.DB.prepare("UPDATE users SET nickname = ? WHERE id = ?").bind(cleanNickname(nickname), u.id).run();
  return json({ user: await userView(env, u.id) });
}

// ── 投稿 ───────────────────────────────────────────────────

function isJpeg(buf) {
  const b = new Uint8Array(buf.slice(0, 3));
  return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
}

function cleanUrl(s) {
  const u = String(s || "").trim();
  if (!u) return "";
  try {
    const x = new URL(u);
    if (x.protocol !== "https:") throw 0;
    return x.toString().slice(0, 500);
  } catch {
    throw new HttpError(400, "リンクは https:// から始まる URL を入れてください");
  }
}

async function createDesk(req, env) {
  const u = await currentUser(req, env);
  if (!u.nickname) throw new HttpError(400, "先に表示する名前を決めてください");
  const admin = isAdmin(env, u);
  const now = Math.floor(Date.now() / 1000);
  if (!admin) {
    const c = await env.DB.prepare("SELECT COUNT(*) AS n FROM desks WHERE user_id = ? AND created_at > ?").bind(u.id, now - DAY).first();
    if (c.n >= POSTS_PER_DAY) throw new HttpError(429, `机を載せられるのは1日${POSTS_PER_DAY}件までです`);
  }
  const form = await req.formData();
  const full = form.get("full");
  const card = form.get("card");
  let data;
  try { data = JSON.parse(form.get("data") || "{}"); } catch { throw new HttpError(400, "送った中身が読めません"); }
  if (!full || !card) throw new HttpError(400, "写真を選んでください");
  const fullBuf = await full.arrayBuffer();
  const cardBuf = await card.arrayBuffer();
  if (!isJpeg(fullBuf) || !isJpeg(cardBuf)) throw new HttpError(400, "写真が読めませんでした。別の写真でお試しください");
  if (fullBuf.byteLength > MAX_FULL || cardBuf.byteLength > MAX_CARD) throw new HttpError(400, "写真が大きすぎます");
  if (data.agree !== true) throw new HttpError(400, "決まりに同意してください");
  const w = Math.round(Number(data.w)), h = Math.round(Number(data.h));
  if (!(w >= 300 && w <= 4000 && h >= 300 && h <= 4000)) throw new HttpError(400, "写真の大きさが読めません");

  const pins = (Array.isArray(data.pins) ? data.pins : []).slice(0, MAX_PINS).map((p, i) => {
    const x = Number(p.x), y = Number(p.y);
    const name = String(p.name || "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 60);
    if (!(x >= 0 && x <= 100 && y >= 0 && y <= 100) || !name) throw new HttpError(400, `${i + 1}つ目の札の名前を入れてください`);
    return { n: i, x, y, name, item: /^[0-9a-f]{6}$/.test(p.item || "") ? p.item : "", url: cleanUrl(p.url) };
  });
  if (!pins.length) throw new HttpError(400, "札を1つ以上付けてください");
  const tones = (Array.isArray(data.tones) ? data.tones : []).filter((t) => TONES.includes(t)).slice(0, 4);
  const comment = String(data.comment || "").replace(/[\u0000-\u0008\u000b-\u001f<>]/g, "").trim().slice(0, 300);
  const sample = admin && data.sample === true ? 1 : 0;
  const theme = /^\d{4}-\d{2}$/.test(data.theme || "") ? data.theme : "";

  const id = randomId(10);
  const imgKey = `d/${id}/full.jpg`, cardKey = `d/${id}/card.jpg`;
  const meta = { httpMetadata: { contentType: "image/jpeg", cacheControl: "public, max-age=31536000, immutable" } };
  await env.IMG.put(imgKey, fullBuf, meta);
  await env.IMG.put(cardKey, cardBuf, meta);
  const status = admin ? "public" : "pending";
  const stmts = [
    env.DB.prepare("INSERT INTO desks (id, user_id, status, sample, comment, tones, img, card, w, h, created_at, published_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(id, u.id, status, sample, comment, JSON.stringify(tones), imgKey, cardKey, w, h, now, admin ? now : null),
    ...pins.map((p) => env.DB.prepare("INSERT INTO pins (desk_id, n, x, y, name, item, url) VALUES (?,?,?,?,?,?,?)")
      .bind(id, p.n, p.x, p.y, p.name, p.item, p.url)),
    ...(theme ? [env.DB.prepare("INSERT INTO desk_theme (desk_id, theme) VALUES (?, ?)").bind(id, theme)] : []),
  ];
  await env.DB.batch(stmts);
  if (admin) await touch(env);
  return json({ id, status });
}

async function deskRows(env, where, binds) {
  const desks = (await env.DB.prepare(
    `SELECT d.*, u.nickname, COALESCE(t.theme, '') AS theme FROM desks d JOIN users u ON u.id = d.user_id LEFT JOIN desk_theme t ON t.desk_id = d.id WHERE ${where} ORDER BY COALESCE(d.published_at, d.created_at) DESC LIMIT 500`)
    .bind(...binds).all()).results;
  if (!desks.length) return [];
  const pins = (await env.DB.prepare(
    `SELECT * FROM pins WHERE desk_id IN (${desks.map(() => "?").join(",")}) ORDER BY desk_id, n`).bind(...desks.map((d) => d.id)).all()).results;
  return desks.map((d) => ({
    id: d.id, status: d.status, sample: !!d.sample, nickname: d.nickname, comment: d.comment, tones: JSON.parse(d.tones),
    img: imgUrl(env, d.img), card: imgUrl(env, d.card), w: d.w, h: d.h, note: d.note, theme: d.theme,
    created_at: d.created_at, published_at: d.published_at,
    pins: pins.filter((p) => p.desk_id === d.id).map(({ x, y, name, item, url }) => ({ x, y, name, item, url })),
  }));
}

const imgUrl = (env, key) => `${env.IMG_ORIGIN}/${key}`;

async function myDesks(req, env) {
  const u = await currentUser(req, env);
  return json({ desks: await deskRows(env, "d.user_id = ?", [u.id]) });
}

async function deleteDesk(req, env, id) {
  const u = await currentUser(req, env);
  const d = await env.DB.prepare("SELECT * FROM desks WHERE id = ?").bind(id).first();
  if (!d || (d.user_id !== u.id && !isAdmin(env, u))) throw new HttpError(404, "見つかりません");
  await env.DB.batch([
    env.DB.prepare("DELETE FROM pins WHERE desk_id = ?").bind(id),
    env.DB.prepare("DELETE FROM desks WHERE id = ?").bind(id),
    env.DB.prepare("DELETE FROM desk_theme WHERE desk_id = ?").bind(id),
    env.DB.prepare("DELETE FROM reactions WHERE desk_id = ?").bind(id),
    env.DB.prepare("DELETE FROM reports WHERE comment_id IN (SELECT id FROM comments WHERE desk_id = ?)").bind(id),
    env.DB.prepare("DELETE FROM comments WHERE desk_id = ?").bind(id),
  ]);
  await env.IMG.delete([d.img, d.card]);
  if (d.status === "public") await touch(env);
  return json({ ok: true });
}

// build.py が読む。公開の机だけ。投稿した人のメールなどは出さない
async function publicDesks(env) {
  const desks = (await deskRows(env, "d.status = 'public'", [])).map(({ note, status, created_at, ...d }) => d);
  return json({ changed: await getMeta(env, "changed"), desks });
}

// ── 管理(承認) ─────────────────────────────────────────────

async function requireAdmin(req, env) {
  const u = await currentUser(req, env);
  if (!isAdmin(env, u)) throw new HttpError(403, "管理する人だけが使えます");
  return u;
}

async function adminList(req, env, status) {
  await requireAdmin(req, env);
  if (!["pending", "public", "rejected"].includes(status)) throw new HttpError(400, "status が違います");
  return json({ desks: await deskRows(env, "d.status = ?", [status]) });
}

async function adminSet(req, env, id, action) {
  await requireAdmin(req, env);
  const body = await req.json().catch(() => ({}));
  const status = { approve: "public", reject: "rejected", pending: "pending" }[action];
  const now = Math.floor(Date.now() / 1000);
  const r = await env.DB.prepare(
    "UPDATE desks SET status = ?, note = ?, published_at = CASE WHEN ? = 'public' THEN COALESCE(published_at, ?) ELSE published_at END WHERE id = ?")
    .bind(status, String(body.note || "").slice(0, 200), status, now, id).run();
  if (!r.meta.changes) throw new HttpError(404, "見つかりません");
  await touch(env);
  return json({ ok: true, status });
}

// ── 反応とひとこと(2026-12-15) ───────────────────────────────
//
// 反応(好き・まねしたい・物が知りたい)はログインなしで押せる。押した人は、画面が localStorage に持つ
// ランダムな番号(visitor)の SHA-256 で数える(無いときだけログイン中の人)。同じ人の2回目は取り消し。
// ひとことは Google でログインして表示する名前を決めた人だけが書ける。すぐに出る。
// 消せるのは、書いた人・机を載せた人・管理する人。「知らせる」が3人になったら自動で隠し、承認画面に出す。

const KINDS = ["heart", "mimic", "ask"];
const COMMENT_MAX = 140;
const COMMENTS_PER_DAY = 20;
const REACTS_PER_HOUR = 120;
const HIDE_AT_REPORTS = 3;

const cleanVisitor = (v) => (/^[a-z0-9]{20,40}$/.test(String(v || "")) ? String(v) : "");

// 同じ端末なら、ログインの前とあとで同じ人として数える(ログインしたら押した印が消える、を防ぐ)
async function voterKey(req, env, visitor) {
  const v = cleanVisitor(visitor);
  if (v) return "v:" + (await sha256(v));
  const u = await currentUser(req, env, false);
  return u ? u.id : "";
}

async function ipKey(req) {
  return sha256("ip:" + (req.headers.get("cf-connecting-ip") || ""));
}

async function publicDesk(env, id) {
  const d = await env.DB.prepare("SELECT id, user_id FROM desks WHERE id = ? AND status = 'public'").bind(id).first();
  if (!d) throw new HttpError(404, "見つかりません");
  return d;
}

async function counts(env, id) {
  const rows = (await env.DB.prepare("SELECT kind, COUNT(*) AS n FROM reactions WHERE desk_id = ? GROUP BY kind").bind(id).all()).results;
  const c = Object.fromEntries(KINDS.map((k) => [k, 0]));
  for (const r of rows) c[r.kind] = r.n;
  return c;
}

async function social(req, env, id, visitor) {
  const d = await publicDesk(env, id);
  const u = await currentUser(req, env, false);
  const voter = await voterKey(req, env, visitor);
  const mine = voter ? (await env.DB.prepare("SELECT kind FROM reactions WHERE desk_id = ? AND voter = ?").bind(id, voter).all()).results.map((r) => r.kind) : [];
  const rows = (await env.DB.prepare(
    "SELECT c.id, c.user_id, c.body, c.created_at, u.nickname FROM comments c JOIN users u ON u.id = c.user_id WHERE c.desk_id = ? AND c.hidden = 0 ORDER BY c.created_at LIMIT 300")
    .bind(id).all()).results;
  const mod = !!u && (u.id === d.user_id || isAdmin(env, u));
  const comments = rows.map((c) => ({
    id: c.id, nickname: c.nickname, body: c.body, created_at: c.created_at,
    owner: c.user_id === d.user_id, mine: !!u && c.user_id === u.id, can_delete: !!u && (c.user_id === u.id || mod),
  }));
  return json({ counts: await counts(env, id), mine, comments, me: u ? { nickname: u.nickname } : null });
}

async function react(req, env, id) {
  await publicDesk(env, id);
  const body = await req.json().catch(() => ({}));
  if (!KINDS.includes(body.kind)) throw new HttpError(400, "反応の種類が違います");
  const voter = await voterKey(req, env, body.visitor);
  if (!voter) throw new HttpError(400, "ページを読み込み直してください");
  const now = Math.floor(Date.now() / 1000);
  const ip = await ipKey(req);
  const had = await env.DB.prepare("SELECT 1 FROM reactions WHERE desk_id = ? AND kind = ? AND voter = ?").bind(id, body.kind, voter).first();
  if (had) {
    await env.DB.prepare("DELETE FROM reactions WHERE desk_id = ? AND kind = ? AND voter = ?").bind(id, body.kind, voter).run();
  } else {
    const c = await env.DB.prepare("SELECT COUNT(*) AS n FROM reactions WHERE ip = ? AND created_at > ?").bind(ip, now - 3600).first();
    if (c.n >= REACTS_PER_HOUR) throw new HttpError(429, "少し時間をおいてから押してください");
    await env.DB.prepare("INSERT INTO reactions (desk_id, kind, voter, ip, created_at) VALUES (?, ?, ?, ?, ?)").bind(id, body.kind, voter, ip, now).run();
  }
  const mine = (await env.DB.prepare("SELECT kind FROM reactions WHERE desk_id = ? AND voter = ?").bind(id, voter).all()).results.map((r) => r.kind);
  return json({ counts: await counts(env, id), mine });
}

async function addComment(req, env, id) {
  const u = await currentUser(req, env);
  if (!u.nickname) throw new HttpError(400, "先に表示する名前を決めてください");
  await publicDesk(env, id);
  const { body } = await req.json().catch(() => ({}));
  const text = String(body || "").replace(/[\u0000-\u0008\u000b-\u001f<>]/g, "").replace(/\n{3,}/g, "\n\n").trim();
  if (!text) throw new HttpError(400, "ひとことを入れてください");
  if ([...text].length > COMMENT_MAX) throw new HttpError(400, `ひとことは${COMMENT_MAX}字までです`);
  const now = Math.floor(Date.now() / 1000);
  if (!isAdmin(env, u)) {
    const c = await env.DB.prepare("SELECT COUNT(*) AS n FROM comments WHERE user_id = ? AND created_at > ?").bind(u.id, now - DAY).first();
    if (c.n >= COMMENTS_PER_DAY) throw new HttpError(429, `ひとことは1日${COMMENTS_PER_DAY}件までです`);
  }
  const cid = randomId(12);
  await env.DB.prepare("INSERT INTO comments (id, desk_id, user_id, body, created_at) VALUES (?, ?, ?, ?, ?)").bind(cid, id, u.id, text, now).run();
  return json({ id: cid });
}

async function deleteComment(req, env, cid) {
  const u = await currentUser(req, env);
  const c = await env.DB.prepare("SELECT c.*, d.user_id AS desk_user FROM comments c JOIN desks d ON d.id = c.desk_id WHERE c.id = ?").bind(cid).first();
  if (!c || !(c.user_id === u.id || c.desk_user === u.id || isAdmin(env, u))) throw new HttpError(404, "見つかりません");
  await env.DB.batch([
    env.DB.prepare("DELETE FROM reports WHERE comment_id = ?").bind(cid),
    env.DB.prepare("DELETE FROM comments WHERE id = ?").bind(cid),
  ]);
  return json({ ok: true });
}

async function report(req, env, cid) {
  const body = await req.json().catch(() => ({}));
  const voter = await voterKey(req, env, body.visitor);
  if (!voter) throw new HttpError(400, "ページを読み込み直してください");
  const c = await env.DB.prepare("SELECT id FROM comments WHERE id = ?").bind(cid).first();
  if (!c) throw new HttpError(404, "見つかりません");
  await env.DB.prepare("INSERT OR IGNORE INTO reports (comment_id, reporter, created_at) VALUES (?, ?, ?)").bind(cid, voter, Math.floor(Date.now() / 1000)).run();
  await env.DB.prepare(
    "UPDATE comments SET reports = (SELECT COUNT(*) FROM reports WHERE comment_id = ?), hidden = CASE WHEN hidden = 2 THEN 2 WHEN (SELECT COUNT(*) FROM reports WHERE comment_id = ?) >= ? THEN 1 ELSE hidden END WHERE id = ?")
    .bind(cid, cid, HIDE_AT_REPORTS, cid).run();
  return json({ ok: true });
}

// 一覧ページが読む: 机ごとの ♡ の数(全部と、この7日)と、ひとことの数
async function publicStats(env) {
  const since = Math.floor(Date.now() / 1000) - 7 * DAY;
  const r = (await env.DB.prepare(
    "SELECT desk_id, COUNT(*) AS heart, SUM(CASE WHEN created_at > ? THEN 1 ELSE 0 END) AS week FROM reactions WHERE kind = 'heart' GROUP BY desk_id").bind(since).all()).results;
  const c = (await env.DB.prepare("SELECT desk_id, COUNT(*) AS n FROM comments WHERE hidden = 0 GROUP BY desk_id").all()).results;
  const out = {};
  for (const x of r) out[x.desk_id] = { heart: x.heart, week: x.week || 0, comments: 0 };
  for (const x of c) (out[x.desk_id] ||= { heart: 0, week: 0, comments: 0 }).comments = x.n;
  return new Response(JSON.stringify({ desks: out }), { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=60" } });
}

// 承認画面: 知らされたひとこと(f=reported)と、新しいひとこと(f=recent)
async function adminComments(req, env, f) {
  await requireAdmin(req, env);
  const where = f === "recent" ? "1 = 1" : "c.reports > 0 OR c.hidden > 0";
  const rows = (await env.DB.prepare(
    `SELECT c.id, c.desk_id, c.body, c.created_at, c.reports, c.hidden, u.nickname, u.email FROM comments c JOIN users u ON u.id = c.user_id WHERE ${where} ORDER BY c.created_at DESC LIMIT 200`)
    .all()).results;
  return json({ comments: rows });
}

// hide: 管理する人が隠す(hidden = 2。知らせが減っても戻らない) / show: 出す(知らせも消す)
async function adminComment(req, env, cid, action) {
  await requireAdmin(req, env);
  const stmts = action === "hide"
    ? [env.DB.prepare("UPDATE comments SET hidden = 2 WHERE id = ?").bind(cid)]
    : [env.DB.prepare("DELETE FROM reports WHERE comment_id = ?").bind(cid), env.DB.prepare("UPDATE comments SET hidden = 0, reports = 0 WHERE id = ?").bind(cid)];
  await env.DB.batch(stmts);
  return json({ ok: true });
}

// ── そのほか ───────────────────────────────────────────────

async function getMeta(env, key) {
  const r = await env.DB.prepare("SELECT value FROM meta WHERE key = ?").bind(key).first();
  return r ? r.value : "";
}

async function touch(env) {
  await env.DB.prepare("INSERT INTO meta (key, value) VALUES ('changed', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .bind(String(Date.now())).run();
}

// 手元の確かめ用: R2 の写真をこの Worker から出す(本番は R2 の公開の名前から出す)
async function devImage(env, key) {
  const obj = await env.IMG.get(key);
  if (!obj) throw new HttpError(404, "見つかりません");
  return new Response(obj.body, { headers: { "content-type": "image/jpeg" } });
}
