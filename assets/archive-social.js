// SHIRO ARCHIVE の反応(好き・まねしたい・物が知りたい)と、ひとこと欄と、一覧の並べ替え。2026-12-15。
// 受け口は Cloudflare Worker(archive/src/index.js の「反応とひとこと」)。ページは scripts/shiro.py が作る。
// ログインのしるし(sa_token)は「机を載せる」の画面(archive.js)と同じ物を使う。
(() => {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // ログインしていない人の反応を数えるための、この端末だけのランダムな番号
  let visitor = localStorage.getItem('sa_visitor');
  if (!/^[a-z0-9]{20,40}$/.test(visitor || '')) {
    const abc = 'abcdefghijkmnopqrstuvwxyz23456789';
    visitor = [...crypto.getRandomValues(new Uint8Array(24))].map((b) => abc[b % abc.length]).join('');
    localStorage.setItem('sa_visitor', visitor);
  }

  const list = document.getElementById('sa-list');
  if (list) setupList(JSON.parse(list.dataset.cfg));
  const root = document.getElementById('sa-social');
  if (root) setupDesk(JSON.parse(root.dataset.cfg));

  // ── 一覧: ♡ の数・並べ替え・色の札 ─────────────────────────
  function setupList(cfg) {
    const grid = document.querySelector('.sa-grid');
    const cards = [...document.querySelectorAll('.sa-grid .sa-card')];
    const none = document.querySelector('.sa-none');
    const order = new Map(cards.map((c, i) => [c, i]));
    let tone = '', sort = 'new', stats = {};
    const apply = () => {
      let n = 0;
      cards.forEach((c) => {
        const ok = (!tone || c.dataset.tones.split(',').includes(tone)) && (sort !== 'theme' || c.dataset.theme === cfg.theme);
        c.hidden = !ok; n += ok;
      });
      const s = (c) => stats[c.dataset.id] || { heart: 0, week: 0 };
      const sorted = [...cards].sort((a, b) => sort === 'popular'
        ? (s(b).week - s(a).week) || (s(b).heart - s(a).heart) || (order.get(a) - order.get(b))
        : order.get(a) - order.get(b));
      sorted.forEach((c) => grid.appendChild(c));
      none.textContent = sort === 'theme' ? 'お題の机は、まだありません。最初の1つを載せませんか？' : 'この札の机は、まだありません。';
      none.hidden = n > 0 || !cards.length;
    };
    document.querySelectorAll('.sa-chips:not(.sa-tonepick) button').forEach((b, _, all) => b.addEventListener('click', () => {
      all.forEach((x) => x.classList.toggle('on', x === b)); tone = b.dataset.t; apply();
    }));
    document.querySelectorAll('.sa-sort button').forEach((b, _, all) => b.addEventListener('click', () => {
      all.forEach((x) => x.classList.toggle('on', x === b)); sort = b.dataset.s; apply();
    }));
    if (!cfg.api) return;
    fetch(cfg.api + '/public/stats').then((r) => r.json()).then((d) => {
      stats = d.desks || {};
      cards.forEach((c) => {
        const x = stats[c.dataset.id];
        const el = c.querySelector('.sa-hearts');
        if (el && x && x.heart) { el.textContent = '♡ ' + x.heart; el.hidden = false; }
      });
      if (sort === 'popular') apply();
    }).catch(() => {});
  }

  // ── 机のページ: 反応とひとこと ─────────────────────────────
  function setupDesk(cfg) {
    const API = cfg.api;
    const $ = (s) => root.querySelector(s);
    const bar = document.querySelector('.sa-rx');
    let token = localStorage.getItem('sa_token') || '';
    let me = null;

    async function call(path, opts = {}) {
      const headers = {};
      if (token) headers.authorization = 'Bearer ' + token;
      if (opts.json) headers['content-type'] = 'application/json';
      const res = await fetch(API + path, { method: opts.method || 'GET', headers, body: opts.json ? JSON.stringify(opts.json) : undefined });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401 && token) { token = ''; localStorage.removeItem('sa_token'); me = null; drawForm(); }
      if (!res.ok) throw new Error(data.error || 'うまくいきませんでした');
      return data;
    }

    function drawCounts(counts, mine) {
      bar.querySelectorAll('button').forEach((b) => {
        b.querySelector('b').textContent = counts[b.dataset.k] || 0;
        b.classList.toggle('on', mine.includes(b.dataset.k));
        b.setAttribute('aria-pressed', mine.includes(b.dataset.k));
      });
    }

    const ago = (t) => {
      const s = Date.now() / 1000 - t;
      if (s < 3600) return Math.max(1, Math.floor(s / 60)) + '分前';
      if (s < 86400) return Math.floor(s / 3600) + '時間前';
      if (s < 86400 * 30) return Math.floor(s / 86400) + '日前';
      return new Date(t * 1000).toLocaleDateString('ja-JP');
    };

    function drawComments(cs) {
      $('.sa-cm-n').textContent = cs.length;
      $('.sa-cm-list').innerHTML = cs.length ? cs.map((c) => `
        <li data-id="${c.id}"><i></i><div class="h"><b>${esc(c.nickname)}</b>${c.owner ? '<span class="own">載せた人</span>' : ''}<span>${ago(c.created_at)}</span>
          <span class="acts">${c.can_delete ? '<button type="button" class="linkish" data-a="del">消す</button>' : ''}${c.mine ? '' : '<button type="button" class="linkish" data-a="report">知らせる</button>'}</span></div>
          <p>${esc(c.body)}</p></li>`).join('')
        : '<li class="sa-cm-empty">まだありません。最初のひとことを書きませんか？</li>';
    }

    async function load() {
      try {
        const d = await call(`/public/social/${cfg.id}?v=${visitor}`);
        me = d.me; drawCounts(d.counts, d.mine); drawComments(d.comments); drawForm();
        root.hidden = false; bar.hidden = false;
      } catch { /* 受け口が開けないときは、反応とひとことを出さない */ }
    }

    function drawForm() {
      const st = !me ? 'out' : !me.nickname ? 'nick' : 'in';
      root.querySelectorAll('[data-show]').forEach((el) => { el.hidden = el.dataset.show !== st; });
      if (st === 'in') $('.sa-cm-me').textContent = me.nickname + ' として書きます';
      if (st === 'out') setupLogin();
    }

    let loginReady = false;
    function setupLogin() {
      if (loginReady) return; loginReady = true;
      const done = async (data) => { token = data.token; localStorage.setItem('sa_token', token); await load(); };
      if (/localhost|127\.0\.0\.1/.test(API)) {
        const f = $('.sa-devlogin'); f.hidden = false;
        f.addEventListener('submit', async (ev) => { ev.preventDefault(); try { await done(await call('/auth/dev', { method: 'POST', json: { email: f.email.value } })); } catch (e) { alert(e.message); } });
        return;
      }
      if (!cfg.clientId) return;
      const go = () => {
        if (!window.google?.accounts?.id) return setTimeout(go, 200);
        google.accounts.id.initialize({
          client_id: cfg.clientId,
          callback: async (r) => { try { await done(await call('/auth/google', { method: 'POST', json: { credential: r.credential } })); } catch (e) { alert(e.message); } },
        });
        google.accounts.id.renderButton($('.sa-gbtn'), { theme: 'outline', size: 'large', shape: 'pill', text: 'signin_with', locale: 'ja' });
      };
      go();
    }

    bar.addEventListener('click', async (ev) => {
      const b = ev.target.closest('button'); if (!b || b.disabled) return;
      b.disabled = true;
      try { const d = await call(`/public/react/${cfg.id}`, { method: 'POST', json: { kind: b.dataset.k, visitor } }); drawCounts(d.counts, d.mine); }
      catch (e) { alert(e.message); }
      b.disabled = false;
    });

    const ta = $('.sa-cm-text');
    const left = () => { const n = 140 - [...ta.value].length; $('.sa-cm-left').textContent = n; $('.sa-cm-left').classList.toggle('over', n < 0); };
    ta.addEventListener('input', left);
    $('.sa-cm-send').addEventListener('click', async () => {
      const btn = $('.sa-cm-send'); const msg = $('.sa-cm-msg');
      if (!ta.value.trim()) { msg.textContent = 'ひとことを入れてください'; return; }
      btn.disabled = true; msg.textContent = '';
      try { await call(`/comments/${cfg.id}`, { method: 'POST', json: { body: ta.value } }); ta.value = ''; left(); await load(); }
      catch (e) { msg.textContent = e.message; }
      btn.disabled = false;
    });
    $('.sa-cm-nick').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      try { me = (await call('/me', { method: 'POST', json: { nickname: ev.target.nickname.value } })).user; drawForm(); } catch (e) { alert(e.message); }
    });
    $('.sa-cm-list').addEventListener('click', async (ev) => {
      const b = ev.target.closest('button[data-a]'); if (!b) return;
      const id = b.closest('li').dataset.id;
      try {
        if (b.dataset.a === 'del') {
          if (!confirm('このひとことを消しますか？元に戻せません。')) return;
          await call('/comments/' + id, { method: 'DELETE' }); await load();
        } else {
          if (!confirm('このひとことを Cozy Desk に知らせますか？（決まりに合わない・いやな気持ちになった など）')) return;
          await call('/public/report/' + id, { method: 'POST', json: { visitor } });
          b.replaceWith(Object.assign(document.createElement('span'), { textContent: '知らせました' }));
        }
      } catch (e) { alert(e.message); }
    });
    load();
  }
})();
