"""@Cozy_Desk の X に下書きを保存したら、x-poster の Cozy タブでその下書きを「投稿した」にする。

    python scripts\\mark_x_drafted.py --list                 # Cozy タブの未投稿の一覧(id・題・本文・返信・動画・画像)
    python scripts\\mark_x_drafted.py <id> [<id> ...]         # 投稿した印を付ける
    python scripts\\mark_x_drafted.py --undo <id> [<id> ...]  # 印を外す(未投稿に戻す)

2026-12-21 本人の依頼「下書きで保存した時点で、x-poster は投稿済みになるように」。
印は Firestore cozyShares/<id> の sharedAt(画面の「投稿した」ボタンと同じ)と draftedAt(下書きで済ませた記録)。
X の下書きの本文・返信は、Cozy タブに出ている文(この --list の文)を使う。トークンは gcloud(gcloud auth login)。
"""

import json
import subprocess
import sys
import time
import urllib.request

BASE = "https://firestore.googleapis.com/v1/projects/tamakostock/databases/(default)/documents"


def token() -> str:
    t = subprocess.run("gcloud auth print-access-token", shell=True, capture_output=True, text=True).stdout.strip()
    if not t:
        sys.exit("gcloud のトークンを取れませんでした(gcloud auth login を確認)")
    return t


def call(method: str, url: str, tok: str, body: dict | None = None) -> dict:
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(url, data=data, method=method,
                                 headers={"Authorization": f"Bearer {tok}", "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read().decode("utf-8") or "{}")


def val(f: dict):
    if "stringValue" in f:
        return f["stringValue"]
    if "arrayValue" in f:
        return [val(v) for v in f["arrayValue"].get("values", [])]
    if "timestampValue" in f:
        return f["timestampValue"]
    if "nullValue" in f:
        return None
    return next(iter(f.values()), None)


def list_unposted(tok: str) -> None:
    url = f"{BASE}/cozyShares?pageSize=300"
    out = []
    while url:
        r = call("GET", url, tok)
        for d in r.get("documents", []):
            f = {k: val(v) for k, v in d.get("fields", {}).items()}
            if not f.get("sharedAt"):
                f["id"] = d["name"].rsplit("/", 1)[1]
                out.append(f)
        nxt = r.get("nextPageToken")
        url = f"{BASE}/cozyShares?pageSize=300&pageToken={nxt}" if nxt else None
    out.sort(key=lambda f: f.get("planned") or "9999")
    keys = ["id", "planned", "title", "text", "reply", "video", "images"]
    print(json.dumps([{k: f.get(k) for k in keys} for f in out], ensure_ascii=False, indent=1))


def main(argv: list[str]) -> int:
    if "--list" in argv:
        list_unposted(token())
        return 0
    undo = "--undo" in argv
    ids = [a for a in argv if a != "--undo"]
    if not ids:
        print(__doc__)
        return 2
    tok = token()
    now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    for i in ids:
        url = f"{BASE}/cozyShares/{i}"
        call("GET", url, tok)  # 無い下書きは 404 で止まる(新しく作らない)
        ts = {"nullValue": None} if undo else {"timestampValue": now}
        call("PATCH", url + "?updateMask.fieldPaths=sharedAt&updateMask.fieldPaths=draftedAt", tok,
             {"fields": {"sharedAt": ts, "draftedAt": ts}})
        print(f"{'未投稿に戻しました' if undo else '投稿したにしました(X に下書き済み)'}: {i}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
