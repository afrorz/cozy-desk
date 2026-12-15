"""SHIRO ARCHIVE(読者が白デスクを載せる所)のページを作る。build.py の main から呼ぶ。2026-12-12 本人と決定。

投稿の受け口は Cloudflare Worker(archive/。仕組みは archive/src/index.js の先頭)。
ここでは公開の机を GET /public/desks で受け取り、静的なページにする:
  /archive/            一覧(色の札で絞れる)
  /archive/d/<id>/     1つの机(写真の札と、物ごとの買うボタン)
  /archive/post/       机を載せる(ログイン・写真・札。動きは assets/archive.js)
  /archive/admin/      承認(管理する人だけ。検索には出さない)
  /archive/rules/      決まり(利用規約とプライバシー)
  /archive/data.json   受け取った机(次のビルドで受け口が開けなかったときの控え)
  /archive/items.json  札の候補にする Cozy Desk の物

札の物と買うボタン(本人と決定):
  - Cozy Desk に載っている物(候補から選んだ物)→ Cozy Desk の買うボタン＋記事へのリンク
  - 投稿した人がリンクを貼った物 → そのリンクだけ(「投稿者のリンク」と出す。紹介リンクでもよい)
  - どちらでもない物 → 物の名前で探す Cozy Desk のボタン
  Cozy Desk のボタンが1つでもあれば「PR」の表示を出す
"""
from __future__ import annotations

import json
import os
import sys
import time
import urllib.request
from datetime import datetime, timedelta, timezone

TONES = ["真っ白", "ピンク", "ラベンダー", "水色", "ミント", "木と白", "ベージュ", "ゲーミング", "小さな机"]
NAME = "SHIRO ARCHIVE"
SUB = "みんなの白デスク"
LEAD = "白と淡い色でそろえた机を、写真で見せ合う場所。写真の札から、使っている物がわかります。"


def _get(url: str) -> dict:
    req = urllib.request.Request(url, headers={"User-Agent": "cozydesk-build"})
    return json.loads(urllib.request.urlopen(req, timeout=20).read().decode("utf-8"))


def fetch_desks(b) -> tuple[list[dict], str]:
    """公開の机。受け口が開けなければ、いま公開中のサイトの data.json を使う(机のページが消えないように)"""
    api = (os.environ.get("SHIRO_API") or b.SITE.get("archive_api") or "").rstrip("/")
    if not api:
        return [], ""
    for n in range(3):
        try:
            d = _get(api + "/public/desks")
            return d["desks"], d.get("changed") or ""
        except Exception as ex:
            print(f"  SHIRO ARCHIVE の受け口が開けない({n + 1}回目): {ex}", file=sys.stderr)
            time.sleep(2)
    try:
        d = _get(b.SITE["base_url"].rstrip("/") + "/archive/data.json")
        print("  SHIRO ARCHIVE は公開中の data.json の机を使う", file=sys.stderr)
        return d["desks"], d.get("changed") or ""
    except Exception:
        print("  SHIRO ARCHIVE の机を受け取れなかった(0件で作る)", file=sys.stderr)
        return [], ""


def _items(b, posts) -> dict[str, dict]:
    """札の候補。まとめ記事の物(catalog)と、新作の記事の物(product と q がある物)"""
    rows = {r["id"]: r for r in b.catalog(posts)}
    for p in posts:
        if p["kind"] != "new" or not p.get("q"):
            continue
        name = p.get("product") or p["title"]
        iid = b.item_id(name)
        if iid in rows:
            continue
        rows[iid] = {"id": iid, "cat": p["category"], "name": name, "img": b.sized(p.get("thumbnail") or "", 200),
                     "url": p["url"], "btns": b.store_buttons(p["q"], "archive", p.get("stores"), p.get("official"))}
    return rows


def api_url(b) -> str:
    return (os.environ.get("SHIRO_API") or b.SITE.get("archive_api") or "").rstrip("/")


def current_theme(b) -> dict | None:
    """いまの月のお題(config/site.yaml の archive_themes)。2026-12-15 本人と決定"""
    month = datetime.now(timezone(timedelta(hours=9))).strftime("%Y-%m")
    return next((t for t in b.SITE.get("archive_themes") or [] if str(t.get("month")) == month), None)


def head(b, sub: str = "") -> str:
    e = b.e
    return (f'<div class="sa-head"><a class="sa-logo" href="/archive/"><b>{NAME}</b><span>{SUB}</span></a>'
            f'<nav class="sa-nav"><a href="/archive/rules/">決まり</a>'
            f'<a class="sa-post" href="/archive/post/">＋ 机を載せる</a></nav></div>'
            + (f'<p class="sa-sub">{e(sub)}</p>' if sub else ""))


def card(b, d: dict) -> str:
    e = b.e
    ratio = f'{d["w"]}/{d["h"]}'
    badge = '<span class="sa-sample">見本</span>' if d.get("sample") else ""
    return (f'<a class="sa-card" href="/archive/d/{e(d["id"])}/" data-id="{e(d["id"])}" data-theme="{e(d.get("theme") or "")}" data-tones="{e(",".join(d.get("tones") or []))}">'
            f'<span class="sa-img" style="aspect-ratio:{ratio}"><img src="{e(d["card"])}" alt="{e(d["nickname"])}さんの机" loading="lazy" width="{d["w"]}" height="{d["h"]}"></span>{badge}'
            f'<span class="sa-meta"><span class="who"><i></i>{e(d["nickname"])}</span><span class="cnt">{len(d["pins"])}アイテム</span><span class="sa-hearts" hidden></span></span></a>')


def build_index(b, desks: list[dict]) -> str:
    e = b.e
    chips = '<button type="button" class="on" data-t="">すべて</button>' + "".join(
        f'<button type="button" data-t="{e(t)}">{e(t)}</button>' for t in TONES if any(t in (d.get("tones") or []) for d in desks))
    grid = "".join(card(b, d) for d in desks)
    if not desks:
        grid = ('<div class="sa-empty"><img src="/assets/shirone/front.png" alt="" width="40" height="77">'
                '<p>まだ机がありません。いちばん最初の机を載せませんか？</p>'
                '<a class="btn buy" href="/archive/post/">机を載せる</a></div>')
    th = current_theme(b)
    cfg = {"api": api_url(b), "theme": th["month"] if th else ""}
    odai = (f'<div class="sa-odai"><img src="/assets/shirone/front.png" alt="" width="27" height="52"><div>'
            f'<span class="lb">{int(th["month"][5:])}月のお題</span><h2>{e(th["title"])}</h2><p>{e(th["text"])}</p></div>'
            f'<a href="/archive/post/?theme={e(th["month"])}">＋ お題で載せる</a></div>') if th else ""
    theme_btn = '<button type="button" data-s="theme">お題の机</button>' if th else ""
    body = f"""<main class="sa wrap">
{head(b)}
<h1 class="sa-h1">{SUB}</h1>
<p class="sa-lead">{LEAD}</p>
{odai}
<div class="sa-chips" role="group" aria-label="色や机の感じで絞る">{chips}</div>
<div class="sa-sort" role="group" aria-label="並べ方"><button type="button" class="on" data-s="new">新しい順</button><button type="button" data-s="popular">今週の人気</button>{theme_btn}</div>
<div class="sa-grid" id="sa-list" data-cfg="{e(json.dumps(cfg, ensure_ascii=False))}">{grid}</div>
<p class="sa-none" hidden>この札の机は、まだありません。</p>
</main>
<script src="/assets/archive-social.js?v={b.CSS_VER}"></script>"""
    return b.page(title=f"{NAME}（{SUB}）", desc=LEAD, path="/archive/", body=body, current="archive")


def pin_rows(b, d: dict, items: dict[str, dict]) -> tuple[str, str, bool]:
    """(写真の札, 物の一覧, Cozy Desk の紹介ボタンがあるか)"""
    e = b.e
    tags, lis, pr = [], [], False
    for i, p in enumerate(d["pins"], start=1):
        it = items.get(p.get("item") or "")
        kind = b.CAT[it["cat"]]["name"] if it else ""
        left = " left" if p["x"] > 62 else ""
        tags.append(f'<a class="tag{left}" href="#item-{i}" style="left:{p["x"]:.2f}%;top:{p["y"]:.2f}%">'
                    f'<span class="pin"></span><span class="stem"></span>'
                    f'<span class="note">{e(it["name"] if it else p["name"])}' + (f'<small>{e(kind)}</small>' if kind else "") + "</span></a>")
        if it:
            thumb = f'<div class="thumb"><img src="{e(it["img"])}" alt="" loading="lazy" referrerpolicy="no-referrer"></div>'
            btns = it["btns"].replace('data-where="my-desk"', 'data-where="archive"')
            btns = btns.replace("</div>", f'<a class="sa-art" href="{e(it["url"])}">Cozy Desk の記事</a></div>', 1)
            pr = True
            name = it["name"]
        elif p.get("url"):
            thumb = '<div class="thumb sa-dot"></div>'
            host = p["url"].split("/")[2].replace("www.", "")
            label = "Amazon" if "amazon." in host or host.startswith("amzn.") else "楽天" if "rakuten" in host else host
            btns = (f'<div class="btns"><a class="btn" href="{e(p["url"])}" target="_blank" rel="nofollow ugc sponsored noopener">'
                    f'{e(label)} で見る</a><span class="sa-own">投稿者のリンク</span></div>')
            name = p["name"]
        else:
            thumb = '<div class="thumb sa-dot"></div>'
            btns = b.store_buttons(p["name"], "archive")
            pr = pr or b.HAS_MOSHIMO
            name = p["name"]
        lis.append(f'<li id="item-{i}">{thumb}<div>' + (f'<span class="sa-kind">{e(kind)}</span>' if kind else "")
                   + f'<h3>{e(name)}</h3>{btns}</div></li>')
    return "".join(tags), "".join(lis), pr


def build_desk(b, d: dict, desks: list[dict], items: dict[str, dict]) -> str:
    e = b.e
    tags, lis, pr = pin_rows(b, d, items)
    sample = ('<p class="sa-note">この机は、Cozy Desk が見本として作った絵です。</p>' if d.get("sample") else "")
    comment = f'<p class="sa-say">{e(d["comment"])}</p>' if d.get("comment") else ""
    tones = "".join(f'<span>{e(t)}</span>' for t in d.get("tones") or [])
    pr_note = ('<p class="sa-pr"><b>PR</b><span>お店のボタンは Cozy Desk の紹介リンクです。ここから買われると、Cozy Desk に紹介料が入ります。'
               '「投稿者のリンク」は、載せた人が貼ったリンクです。</span></p>') if pr else ""
    others = [x for x in desks if x["id"] != d["id"]][:4]
    more = (f'<section class="sa-more"><h2>ほかの机</h2><div class="sa-grid four">{"".join(card(b, x) for x in others)}</div>'
            f'<p><a class="btn" href="/archive/">{SUB}をもっと見る</a></p></section>') if others else ""
    cfg = {"api": api_url(b), "clientId": b.SITE.get("google_client_id") or "", "id": d["id"]}
    social = f"""<section class="sa-cm" id="sa-social" data-cfg="{e(json.dumps(cfg))}" hidden>
  <h2>この机へのひとこと<span class="sa-cm-n">0</span></h2>
  <ul class="sa-cm-list"></ul>
  <div class="sa-cm-form">
    <div data-show="out"><p class="sa-help">ひとことを書くには、Google でログインします。メールアドレスは画面に出しません。</p><div class="sa-gbtn"></div>
      <form class="sa-devlogin" hidden><input type="email" name="email" placeholder="(手元の確かめ用)メール" required><button class="btn">ログイン</button></form></div>
    <form class="sa-cm-nick" data-show="nick" hidden><p class="sa-help">ひとことの横に出る名前を決めてください(20文字まで。あとから変えられます)。</p>
      <input name="nickname" maxlength="20" required placeholder="例: mio"><button class="btn buy">決める</button></form>
    <div data-show="in" hidden><textarea class="sa-cm-text" rows="3" placeholder="この机へのひとこと(140字まで)"></textarea>
      <div class="sa-cm-row"><small><span class="sa-cm-me"></span> ・ 残り <span class="sa-cm-left">140</span> 字<br>載せた人は、自分の机のひとことを消せます。気になるひとことは「知らせる」から。</small>
        <button type="button" class="btn buy sa-cm-send">書く</button></div><p class="sa-cm-msg" role="status"></p></div>
  </div>
</section>"""
    body = f"""<main class="sa wrap">
{head(b)}
<section class="sa-detail">
  <div>
    <figure class="board sa-board"><img src="{e(d["img"])}" alt="{e(d["nickname"])}さんの机" width="{d["w"]}" height="{d["h"]}" style="aspect-ratio:{d["w"]}/{d["h"]}">{tags}</figure>
    <div class="sa-by"><i></i><b>{e(d["nickname"])}</b><span class="sa-tones">{tones}</span></div>
    {comment}
    <div class="sa-rx" role="group" aria-label="この机への反応" hidden><button type="button" data-k="heart">♡ 好き <b>0</b></button><button type="button" data-k="mimic">✦ まねしたい <b>0</b></button><button type="button" data-k="ask">⌕ 物が知りたい <b>0</b></button></div>
    {sample}
  </div>
  <aside class="sa-side"><h2>この机の物 <span>{len(d["pins"])}</span></h2><ul class="items sa-items">{lis}</ul>{pr_note}</aside>
</section>
{social}
{more}
</main>
{'<script src="https://accounts.google.com/gsi/client" async></script>' if cfg["clientId"] else ""}
<script src="/assets/archive-social.js?v={b.CSS_VER}"></script>"""
    title = f"{d['nickname']}さんの机｜{NAME}"
    desc = (d.get("comment") or LEAD)[:110]
    return b.page(title=title, desc=desc, path=f"/archive/d/{d['id']}/", body=body, image=d["img"], current="archive", pr=pr)


def app_page(b, path: str, title: str, mode: str, inner: str, noindex: bool = False) -> str:
    e = b.e
    cfg = {"api": (os.environ.get("SHIRO_API") or b.SITE.get("archive_api") or "").rstrip("/"),
           "clientId": b.SITE.get("google_client_id") or "", "mode": mode, "tones": TONES}
    body = (f'<main class="sa wrap">{head(b)}<div id="sa-app" data-cfg="{e(json.dumps(cfg, ensure_ascii=False))}">{inner}</div></main>'
            + ('<script src="https://accounts.google.com/gsi/client" async></script>' if cfg["clientId"] else "")
            + f'<script src="/assets/archive.js?v={b.CSS_VER}"></script>')
    html_ = b.page(title=f"{title}｜{NAME}", desc=LEAD, path=path, body=body, current="archive")
    if noindex:
        html_ = html_.replace("<head>", '<head>\n<meta name="robots" content="noindex">', 1)
    return html_


POST_INNER = """
<h1 class="sa-h1">机を載せる</h1>
<p class="sa-lead">写真を選んで、物がある所を押すと札が付きます。Cozy Desk が見てから載せます（ふだんは1日以内）。</p>
<section class="sa-login" data-show="out">
  <p>載せるには、Google でログインしてください。メールアドレスは画面に出しません。</p>
  <div class="sa-gbtn"></div>
  <form class="sa-devlogin" hidden><input type="email" name="email" placeholder="(手元の確かめ用)メール" required><button class="btn">ログイン</button></form>
</section>
<section class="sa-nick" data-show="nick" hidden>
  <h2>表示する名前</h2><p class="sa-help">机の下に出る名前です（20文字まで）。あとから変えられます。</p>
  <form><input name="nickname" maxlength="20" required placeholder="例: mio"><button class="btn buy">決める</button></form>
</section>
<section class="sa-form" data-show="in" hidden>
  <div class="sa-left">
    <label class="sa-pick"><input type="file" accept="image/*" hidden><span>写真を選ぶ</span><small>横向きの写真がきれいに見えます</small></label>
    <div class="sa-drop" hidden><img alt="選んだ写真"><div class="sa-pins"></div><span class="hint">物がある所を押すと札が付きます</span></div>
    <button type="button" class="btn sa-repick" hidden>写真を選び直す</button>
  </div>
  <div class="panel">
    <div class="sa-shirone"><img src="/assets/shirone/face.png" alt="" width="34"><span class="sa-ask">写真を選んでください</span></div>
    <div class="sa-editor" hidden>
      <h2>札を付ける物</h2>
      <p class="sa-help">メーカー名を打つと、Cozy Desk で紹介している物が候補に出ます。</p>
      <input class="sa-q" placeholder="物の名前（例: ニトリ、FlexiSpot E7）" autocomplete="off">
      <ul class="sugg" hidden></ul>
      <input class="sa-url" placeholder="お店の URL（なくても大丈夫・自分の紹介リンクでも可）" inputmode="url">
      <div class="sa-row"><button type="button" class="btn sa-del">この札を消す</button><button type="button" class="btn buy sa-ok">決める</button></div>
    </div>
    <ol class="sa-list"></ol>
    <h2>机の感じ</h2><p class="sa-help">合うものを4つまで</p>
    <div class="sa-chips sa-tonepick"></div>
    <h2>ひとこと</h2>
    <textarea class="sa-comment" maxlength="300" rows="3" placeholder="こだわった所など（300文字まで）。メーカーやお店から提供された物があれば、そのことも書いてください"></textarea>
    {THEME_BOX}
    <label class="sa-check sa-samplebox" hidden><input type="checkbox" class="sa-sample-in"> 見本として載せる（管理する人だけ）</label>
    <div class="notice">札の物には、Cozy Desk がお店へのボタン（楽天・Amazon・Yahoo!）を付けます。ボタンは Cozy Desk の紹介リンクで、ページには「PR」と出します。
      URL を入れた物は、そのリンクを「投稿者のリンク」として出し、Cozy Desk のボタンは付けません。</div>
    <label class="sa-check"><input type="checkbox" class="sa-agree"> <a href="/archive/rules/" target="_blank">決まり</a>を読みました（自分で撮った自分の机の写真です）</label>
    <p class="sa-msg" role="status"></p>
    <div class="go"><button type="button" class="btn buy sa-send" disabled>載せる</button></div>
  </div>
</section>
<section class="sa-mine" data-show="in" hidden><h2>あなたの机</h2><div class="sa-minelist"></div>
  <p class="sa-help"><span class="sa-me"></span> ・ <button type="button" class="linkish sa-rename">名前を変える</button> ・ <button type="button" class="linkish sa-logout">ログアウト</button></p></section>
"""

ADMIN_INNER = """
<h1 class="sa-h1">承認</h1>
<section class="sa-login" data-show="out"><div class="sa-gbtn"></div>
  <form class="sa-devlogin" hidden><input type="email" name="email" placeholder="(手元の確かめ用)メール" required><button class="btn">ログイン</button></form></section>
<section data-show="in" hidden>
  <div class="sa-chips sa-tabs"><button type="button" class="on" data-s="pending">承認待ち</button><button type="button" data-s="public">公開中</button><button type="button" data-s="rejected">見送り</button><button type="button" data-s="reported">知らされたひとこと</button><button type="button" data-s="recent">新しいひとこと</button></div>
  <p class="sa-msg" role="status"></p>
  <div class="sa-adminlist"></div>
</section>
"""


def build_rules(b) -> str:
    e = b.e
    s = b.SITE
    body = f"""<main class="sa wrap">{head(b)}<article class="sa-rules">
<h1 class="sa-h1">決まり</h1>
<p class="sa-lead">{NAME}（{SUB}）に机を載せる前に読んでください。運営は {e(s["author"])}（{e(s["title"])}）です。</p>
<h2>載せられる写真</h2>
<ul>
<li>自分で撮った、自分の机の写真だけを載せられます。ほかの人の写真、ネットで見つけた写真、AI で作った絵は載せられません。</li>
<li>人の顔、住所や名前がわかる物、画面に映った個人の情報は、写らないようにしてください。</li>
<li>写真の位置などの付帯情報は、送る前にブラウザの中で消してから送ります。</li>
</ul>
<h2>札とリンク</h2>
<ul>
<li>札の物には、Cozy Desk がお店へのボタン（楽天・Amazon・Yahoo!ショッピング）を付けます。ボタンは Cozy Desk の紹介リンクで、ここから買われると Cozy Desk に紹介料が入ります。ページには「PR」と出します。</li>
<li>お店の URL を入れた物は、そのリンクを「投稿者のリンク」として出します。自分の紹介リンクでもかまいません。そのときは Cozy Desk のボタンは付けません。</li>
<li>メーカーやお店から提供・依頼を受けた物を載せるときは、ひとことにそのことを書いてください。</li>
<li>宣伝だけが目的の投稿は載せません。</li>
</ul>
<h2>載せるまでと、消すとき</h2>
<ul>
<li>送られた机は、Cozy Desk が見てから載せます。決まりに合わないときは載せないことがあり、載せたあとで外すこともあります。</li>
<li>自分の机は、<a href="/archive/post/">机を載せる</a>のページの「あなたの机」から、いつでも消せます。</li>
<li>写真の権利は、載せた人のままです。Cozy Desk は、このサイトで見せるためだけに使います。SNS で紹介したいときは、先にメールでお聞きします。</li>
</ul>
<h2 id="comments">反応とひとこと</h2>
<ul>
<li>机のページの「好き」「まねしたい」「物が知りたい」は、ログインしなくても押せます。もう一度押すと取り消せます。</li>
<li>ひとことを書くには、Google でログインして表示する名前を決めます。ひとことには、その名前が出ます。</li>
<li>人を傷つける言葉、宣伝、ほかのサイトへの誘い、個人の情報は書かないでください。</li>
<li>机を載せた人は、自分の机に付いたひとことを消せます。書いた人も、自分のひとことを消せます。</li>
<li>「知らせる」が3人になったひとことは、Cozy Desk が見るまで隠します。決まりに合わないひとことは、Cozy Desk が消すことがあります。</li>
</ul>
<h2 id="theme">月のお題</h2>
<ul>
<li>毎月のお題に合わせて机を載せられます。載せるときに「お題で載せる」を選んだ机は、月末にシロネが選んで、Cozy Desk の X で紹介することがあります。紹介するときは、写真と表示する名前を出します。</li>
<li>お題を選ばなかった机を SNS で紹介したいときは、これまでどおり先にお聞きします。</li>
</ul>
<h2 id="privacy">預かる情報（プライバシー）</h2>
<ul>
<li>預かるもの: Google アカウントのメールアドレスと利用者番号（ログインのため）、表示する名前、写真、札、ひとこと、机へのひとこと。</li>
<li>反応を数えるために、ブラウザの中にランダムな番号を置き、その番号と接続元の IP アドレスを、元に戻せない形（ハッシュ）に変えて預かります。押しすぎを止めるためだけに使います。</li>
<li>メールアドレスは画面に出さず、ほかの人や会社に渡しません。使うのは、ログイン、載せた机についてのお知らせ、決まりに反する投稿を防ぐときだけです。</li>
<li>投稿は Cloudflare（クラウドの保存先）に置きます。サイトの見られ方は、Google アナリティクスと Cloudflare で数えています（<a href="/about/">このサイトについて</a>）。</li>
<li>預けた情報をすべて消してほしいときは、{e(s["contact_email"])} へご連絡ください。</li>
</ul>
<p class="sa-help">2026年12月12日 制定 ・ 2026年12月15日 反応とひとこと、月のお題を足しました</p>
</article></main>"""
    return b.page(title=f"決まり｜{NAME}", desc=f"{NAME}に机を載せるときの決まりと、預かる情報について。", path="/archive/rules/", body=body, current="archive")


def build(b, posts: list[dict]) -> list[str]:
    """ページを書き出し、サイトマップに入れる URL を返す"""
    desks, changed = fetch_desks(b)
    items = _items(b, posts)
    b.write("archive/index.html", build_index(b, desks))
    for d in desks:
        b.write(f"archive/d/{d['id']}/index.html", build_desk(b, d, desks, items))
    th = current_theme(b)
    box = (f'<label class="sa-check sa-themebox"><input type="checkbox" class="sa-theme-in" value="{b.e(th["month"])}"> '
           f'{int(th["month"][5:])}月のお題「{b.e(th["title"])}」で載せる<small>お題の机は、月末にシロネが選んで Cozy Desk の X で紹介することがあります(写真と表示する名前を出します)。</small></label>') if th else ""
    b.write("archive/post/index.html", app_page(b, "/archive/post/", "机を載せる", "post", POST_INNER.replace("{THEME_BOX}", box)))
    b.write("archive/admin/index.html", app_page(b, "/archive/admin/", "承認", "admin", ADMIN_INNER, noindex=True))
    b.write("archive/rules/index.html", build_rules(b))
    b.write("archive/data.json", json.dumps({"changed": changed, "desks": desks}, ensure_ascii=False))
    b.write("archive/items.json", json.dumps(
        [{"id": r["id"], "name": r["name"], "cat": b.CAT[r["cat"]]["name"], "img": r["img"]} for r in items.values()], ensure_ascii=False))
    print(f"SHIRO ARCHIVE 机 {len(desks)} 件")
    return ["/archive/", "/archive/rules/"] + [f"/archive/d/{d['id']}/" for d in desks]
