// SHIRO ARCHIVE の「机を載せる」と「承認」の画面の動き。2026-12-12。
// 受け口は Cloudflare Worker(archive/src/index.js)。ページは scripts/shiro.py が作る。
(() => {
  const root = document.getElementById('sa-app');
  if (!root) return;
  const cfg = JSON.parse(root.dataset.cfg);
  const API = cfg.api;
  const $ = (s, el = root) => el.querySelector(s);
  const $$ = (s, el = root) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let token = localStorage.getItem('sa_token') || '';
  let me = null;

  async function call(path, opts = {}) {
    const headers = Object.assign({}, opts.headers || {});
    if (token) headers.authorization = 'Bearer ' + token;
    if (opts.json) { headers['content-type'] = 'application/json'; opts.body = JSON.stringify(opts.json); }
    const res = await fetch(API + path, { method: opts.method || 'GET', headers, body: opts.body });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && token) { token = ''; localStorage.removeItem('sa_token'); show(); }
    if (!res.ok) throw new Error(data.error || 'うまくいきませんでした');
    return data;
  }

  function setState(s) {
    $$('[data-show]').forEach((el) => { el.hidden = el.dataset.show !== s; });
    if (s === 'in') $$('[data-show="in"]').forEach((el) => { el.hidden = false; });
  }

  async function show() {
    if (!token) { setState('out'); setupLogin(); return; }
    try { me = (await call('/me')).user; } catch { return; }
    if (cfg.mode === 'post' && !me.nickname) { setState('nick'); return; }
    if (cfg.mode === 'admin' && !me.admin) { setState('out'); $('.sa-login').insertAdjacentHTML('afterbegin', '<p>このページは管理する人だけが使えます。</p>'); return; }
    setState('in');
    if (cfg.mode === 'post') { $('.sa-me').textContent = me.nickname + ' でログイン中'; $('.sa-samplebox').hidden = !me.admin; loadMine(); }
    else loadAdmin('pending');
  }

  async function finishLogin(data) {
    token = data.token; localStorage.setItem('sa_token', token); show();
  }

  let loginReady = false;
  function setupLogin() {
    if (loginReady) return; loginReady = true;
    if (cfg.clientId) {
      const go = () => {
        if (!window.google?.accounts?.id) return setTimeout(go, 200);
        google.accounts.id.initialize({
          client_id: cfg.clientId,
          callback: async (r) => { try { await finishLogin(await call('/auth/google', { method: 'POST', json: { credential: r.credential } })); } catch (e) { alert(e.message); } },
        });
        google.accounts.id.renderButton($('.sa-gbtn'), { theme: 'outline', size: 'large', shape: 'pill', text: 'signin_with', locale: 'ja' });
      };
      go();
    } else if (/localhost|127\.0\.0\.1/.test(API)) {
      const f = $('.sa-devlogin'); f.hidden = false;
      f.addEventListener('submit', async (ev) => { ev.preventDefault(); try { await finishLogin(await call('/auth/dev', { method: 'POST', json: { email: f.email.value } })); } catch (e) { alert(e.message); } });
    } else {
      $('.sa-gbtn').textContent = 'ログインの準備中です。もう少しお待ちください。';
    }
  }

  // ── 机を載せる ──────────────────────────────────────────
  let items = [];
  let photo = null; // {full: Blob, card: Blob, w, h, url}
  let pins = [];    // {x, y, name, item, url}
  let editing = -1;
  const tones = new Set();

  function resize(img, max, q) {
    const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.round(img.naturalWidth * s), h = Math.round(img.naturalHeight * s);
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h);
    return new Promise((ok) => c.toBlob((b) => ok({ blob: b, w, h }), 'image/jpeg', q));
  }

  async function pickFile(file) {
    if (!file) return;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.src = url;
    try { await img.decode(); } catch { msg('この写真は読めませんでした。別の写真でお試しください'); return; }
    if (Math.min(img.naturalWidth, img.naturalHeight) < 300) { msg('写真が小さすぎます（短い辺 300px 以上）'); return; }
    // 縮めて描き直すので、写真の位置などの付帯情報はここで消える
    const full = await resize(img, 1600, 0.86);
    const card = await resize(img, 640, 0.8);
    photo = { full: full.blob, card: card.blob, w: full.w, h: full.h, url: URL.createObjectURL(full.blob) };
    pins = []; editing = -1;
    $('.sa-drop img').src = photo.url;
    $('.sa-drop').style.aspectRatio = `${full.w}/${full.h}`;
    $('.sa-drop').hidden = false; $('.sa-pick').hidden = true; $('.sa-repick').hidden = false;
    ask('物がある所を押してください');
    drawPins(); check();
  }

  function ask(t) { $('.sa-ask').textContent = t; }
  function msg(t, ok) { const m = $('.sa-msg'); m.textContent = t; m.classList.toggle('ok', !!ok); }

  function drawPins() {
    $('.sa-pins').innerHTML = pins.map((p, i) =>
      `<button type="button" class="sa-pin${i === editing ? ' on' : ''}" data-i="${i}" style="left:${p.x}%;top:${p.y}%" aria-label="${i + 1}つ目の札">${i + 1}</button>`).join('');
    $('.sa-list').innerHTML = pins.map((p, i) =>
      `<li><button type="button" class="linkish" data-i="${i}">${i + 1}. ${esc(p.name || '（名前なし）')}</button>`
      + (p.item ? ' <small>Cozy Desk の物</small>' : p.url ? ' <small>投稿者のリンク</small>' : '') + '</li>').join('');
  }

  function openEditor(i) {
    editing = i; const p = pins[i];
    $('.sa-editor').hidden = false;
    $('.sa-q').value = p.name; $('.sa-url').value = p.url || '';
    $('.sugg').hidden = true;
    ask('これは何ですか？');
    drawPins(); $('.sa-q').focus();
  }

  function closeEditor() { editing = -1; $('.sa-editor').hidden = true; ask(pins.length ? 'ほかの物も押せます' : '物がある所を押してください'); drawPins(); check(); }

  function suggest() {
    const q = $('.sa-q').value.trim().toLowerCase();
    const ul = $('.sugg');
    if (q.length < 1) { ul.hidden = true; return; }
    const hit = items.filter((it) => it.name.toLowerCase().includes(q) || it.cat.includes(q)).slice(0, 6);
    ul.innerHTML = hit.map((it) => `<li><button type="button" data-id="${it.id}"><img src="${esc(it.img)}" alt="" referrerpolicy="no-referrer"><span>${esc(it.name)}<small>${esc(it.cat)} ・ Cozy Desk に載っている物</small></span></button></li>`).join('');
    ul.hidden = !hit.length;
    if (pins[editing]) pins[editing].item = '';
  }

  function check() {
    const ready = photo && pins.length && pins.every((p) => p.name) && $('.sa-agree').checked && editing < 0;
    $('.sa-send').disabled = !ready;
  }

  async function send() {
    const btn = $('.sa-send'); btn.disabled = true; msg('送っています…');
    const fd = new FormData();
    fd.append('full', photo.full, 'full.jpg'); fd.append('card', photo.card, 'card.jpg');
    fd.append('data', JSON.stringify({
      w: photo.w, h: photo.h, agree: $('.sa-agree').checked, pins, tones: [...tones],
      comment: $('.sa-comment').value, sample: $('.sa-sample-in').checked,
      theme: $('.sa-theme-in')?.checked ? $('.sa-theme-in').value : '',
    }));
    try {
      const r = await call('/desks', { method: 'POST', body: fd });
      msg(r.status === 'public' ? '載せました。30分ほどで一覧に出ます。' : '受け付けました。Cozy Desk が見てから載せます（ふだんは1日以内）。', true);
      photo = null; pins = []; tones.clear();
      $('.sa-drop').hidden = true; $('.sa-pick').hidden = false; $('.sa-repick').hidden = true;
      $('.sa-comment').value = ''; $('.sa-agree').checked = false; if ($('.sa-theme-in')) $('.sa-theme-in').checked = false; $$('.sa-tonepick button').forEach((b) => b.classList.remove('on'));
      drawPins(); loadMine(); ask('写真を選んでください');
    } catch (e) { msg(e.message); btn.disabled = false; }
  }

  const STATUS = { pending: '承認待ち', public: '公開中', rejected: '見送り' };
  async function loadMine() {
    const { desks } = await call('/my/desks');
    $('.sa-minelist').innerHTML = desks.length ? desks.map((d) =>
      `<div class="sa-mineitem"><img src="${esc(d.card)}" alt=""><div><b class="st-${d.status}">${STATUS[d.status]}</b>`
      + (d.status === 'public' ? ` <a href="/archive/d/${d.id}/">ページ</a>` : '')
      + (d.note ? `<small>${esc(d.note)}</small>` : '')
      + `<small>札 ${d.pins.length}</small><button type="button" class="linkish sa-rm" data-id="${d.id}">消す</button></div></div>`).join('')
      : '<p class="sa-help">まだありません。</p>';
  }

  function setupPost() {
    const th = $('.sa-theme-in'); if (th && new URLSearchParams(location.search).get('theme') === th.value) th.checked = true;
    fetch('/archive/items.json').then((r) => r.json()).then((x) => { items = x; }).catch(() => {});
    $('.sa-tonepick').innerHTML = cfg.tones.map((t) => `<button type="button" data-t="${esc(t)}">${esc(t)}</button>`).join('');
    $('.sa-tonepick').addEventListener('click', (ev) => {
      const b = ev.target.closest('button'); if (!b) return;
      const t = b.dataset.t;
      if (tones.has(t)) tones.delete(t); else if (tones.size < 4) tones.add(t);
      b.classList.toggle('on', tones.has(t));
    });
    const input = $('.sa-pick input');
    input.addEventListener('change', () => pickFile(input.files[0]));
    $('.sa-repick').addEventListener('click', () => { input.value = ''; input.click(); });
    $('.sa-drop').addEventListener('click', (ev) => {
      const pb = ev.target.closest('.sa-pin');
      if (pb) { openEditor(+pb.dataset.i); return; }
      if (editing >= 0) { if (!pins[editing].name) pins.splice(editing, 1); closeEditor(); return; }
      if (pins.length >= 15) { msg('札は15個までです'); return; }
      const r = $('.sa-drop img').getBoundingClientRect();
      const x = Math.round(((ev.clientX - r.left) / r.width) * 1000) / 10, y = Math.round(((ev.clientY - r.top) / r.height) * 1000) / 10;
      pins.push({ x, y, name: '', item: '', url: '' });
      openEditor(pins.length - 1);
    });
    $('.sa-q').addEventListener('input', () => { if (pins[editing]) pins[editing].name = $('.sa-q').value.trim(); suggest(); drawPins(); });
    $('.sa-url').addEventListener('input', () => { if (pins[editing]) pins[editing].url = $('.sa-url').value.trim(); });
    $('.sugg').addEventListener('click', (ev) => {
      const b = ev.target.closest('button'); if (!b) return;
      const it = items.find((x) => x.id === b.dataset.id);
      Object.assign(pins[editing], { name: it.name, item: it.id });
      $('.sa-q').value = it.name; $('.sugg').hidden = true;
    });
    $('.sa-ok').addEventListener('click', () => {
      const p = pins[editing]; if (!p) return;
      if (!p.name) { msg('物の名前を入れてください'); return; }
      if (p.url && !/^https:\/\//.test(p.url)) { msg('URL は https:// から始まる物を入れてください'); return; }
      msg(''); closeEditor();
    });
    $('.sa-del').addEventListener('click', () => { pins.splice(editing, 1); closeEditor(); });
    $('.sa-list').addEventListener('click', (ev) => { const b = ev.target.closest('button'); if (b) openEditor(+b.dataset.i); });
    $('.sa-agree').addEventListener('change', check);
    $('.sa-send').addEventListener('click', send);
    $('.sa-nick form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      try { me = (await call('/me', { method: 'POST', json: { nickname: ev.target.nickname.value } })).user; show(); } catch (e) { alert(e.message); }
    });
    $('.sa-rename').addEventListener('click', () => { setState('nick'); $('.sa-nick input').value = me.nickname; });
    $('.sa-logout').addEventListener('click', async () => { await call('/auth/logout', { method: 'POST' }).catch(() => {}); token = ''; localStorage.removeItem('sa_token'); location.reload(); });
    $('.sa-minelist').addEventListener('click', async (ev) => {
      const b = ev.target.closest('.sa-rm'); if (!b) return;
      if (!confirm('この机を消しますか？写真も消え、元に戻せません。')) return;
      try { await call('/desks/' + b.dataset.id, { method: 'DELETE' }); loadMine(); } catch (e) { alert(e.message); }
    });
  }

  // ── 承認 ────────────────────────────────────────────────
  let adminStatus = 'pending';
  const HIDDEN = ['', '知らせが3人で自動で隠し中', '隠した'];
  async function loadComments(f) {
    const { comments } = await call('/admin/comments?f=' + f);
    $('.sa-adminlist').innerHTML = comments.length ? comments.map((c) => `
      <div class="sa-cmrev" data-cid="${c.id}"><p><b>${esc(c.nickname)}</b> <small>${esc(c.email)}</small> ・ ${new Date(c.created_at * 1000).toLocaleString('ja-JP')}
        ・ <a href="/archive/d/${c.desk_id}/" target="_blank">机のページ</a>${c.reports ? ` ・ 知らせ ${c.reports}` : ''}${c.hidden ? ` ・ <b>${HIDDEN[c.hidden]}</b>` : ''}</p>
        <p>${esc(c.body)}</p>
        <div class="sa-row">${c.hidden !== 2 ? '<button type="button" class="btn" data-c="hide">隠す</button>' : ''}${c.hidden || c.reports ? '<button type="button" class="btn" data-c="show">問題なし(出す)</button>' : ''}<button type="button" class="btn" data-c="delete">消す</button></div></div>`).join('')
      : '<p class="sa-help">ありません。</p>';
  }

  async function loadAdmin(s) {
    adminStatus = s;
    $$('.sa-tabs button').forEach((b) => b.classList.toggle('on', b.dataset.s === s));
    if (s === 'reported' || s === 'recent') return loadComments(s);
    const { desks } = await call('/admin/desks?status=' + s);
    $('.sa-adminlist').innerHTML = desks.length ? desks.map((d) => `
      <div class="sa-review" data-id="${d.id}">
        <figure class="board sa-board"><img src="${esc(d.img)}" alt="" style="aspect-ratio:${d.w}/${d.h}">
          ${d.pins.map((p, i) => `<span class="tag${p.x > 62 ? ' left' : ''}" style="left:${p.x}%;top:${p.y}%"><span class="pin"></span><span class="stem"></span><span class="note">${esc(p.name)}</span></span>`).join('')}</figure>
        <div><p><b>${esc(d.nickname)}</b>${d.sample ? ' ・ 見本' : ''} ・ ${new Date(d.created_at * 1000).toLocaleString('ja-JP')}</p>
          <p>${esc(d.comment)}</p><p class="sa-help">${esc(d.tones.join('・'))}</p>
          <ol>${d.pins.map((p) => `<li>${esc(p.name)}${p.item ? ' <small>Cozy Desk の物</small>' : ''}${p.url ? ` <small>${esc(p.url)}</small>` : ''}</li>`).join('')}</ol>
          <input class="sa-note" placeholder="見送りの理由（投稿した人にだけ見える）" value="${esc(d.note)}">
          <div class="sa-row">${s !== 'public' ? '<button type="button" class="btn buy" data-a="approve">載せる</button>' : ''}
            ${s !== 'rejected' ? '<button type="button" class="btn" data-a="reject">見送る</button>' : ''}
            <button type="button" class="btn" data-a="delete">消す</button></div></div>
      </div>`).join('') : '<p class="sa-help">ありません。</p>';
  }

  function setupAdmin() {
    $('.sa-tabs').addEventListener('click', (ev) => { const b = ev.target.closest('button'); if (b) loadAdmin(b.dataset.s); });
    $('.sa-adminlist').addEventListener('click', async (ev) => {
      const cb = ev.target.closest('button[data-c]');
      if (cb) {
        const cid = cb.closest('.sa-cmrev').dataset.cid, a = cb.dataset.c;
        try {
          if (a === 'delete') {
            if (!confirm('このひとことを消しますか？元に戻せません。')) return;
            await call('/comments/' + cid, { method: 'DELETE' });
          } else await call(`/admin/comments/${cid}/${a}`, { method: 'POST', json: {} });
          msg(a === 'hide' ? '隠しました。' : a === 'show' ? '出しました。' : '消しました。', true);
          loadAdmin(adminStatus);
        } catch (e) { msg(e.message); }
        return;
      }
      const b = ev.target.closest('button[data-a]'); if (!b) return;
      const box = b.closest('.sa-review'), id = box.dataset.id, a = b.dataset.a;
      try {
        if (a === 'delete') {
          if (!confirm('この机を消しますか？写真も消え、元に戻せません。')) return;
          await call('/desks/' + id, { method: 'DELETE' });
        } else {
          await call(`/admin/desks/${id}/${a}`, { method: 'POST', json: { note: $('.sa-note', box).value } });
        }
        msg(a === 'approve' ? '載せました。30分ほどで一覧に出ます。' : a === 'reject' ? '見送りにしました。' : '消しました。', true);
        loadAdmin(adminStatus);
      } catch (e) { msg(e.message); }
    });
  }

  if (cfg.mode === 'post') setupPost(); else setupAdmin();
  show();
})();
