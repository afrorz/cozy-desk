"""Instagram のリール(1080x1920・30fps・音なし)を、台本の JSON から作る(2026-12-08 本人「毎朝の新作づくりにリールを足す」)。

見た目は YUNZII(12/3)・mirumi(12/8)のリールと同じ: 上に見出し、その下の角丸の窓に写真か公式動画、下に出典と cozy desk のロゴ。
写真のコマはゆっくり寄り、見出しが下からせり上がる。動画のコマは公式 YouTube の場面をそのまま流す。コマの間はパッと切り替える。

使い方(公式動画を読むので gadget-shorts の Python で動かす):
  D:\\MyDocument\\ClaudeApp\\shorts\\gadget-shorts\\.venv\\Scripts\\python.exe scripts\\ig_reel.py instagram\\reels\\<日付>-<名前>.json

台本の例(instagram/reels/<日付>-<名前>.json):
{
  "credit": "画像: ◯◯ 公式サイト",
  "caption": "投稿文(改行は \\n)",
  "cards": [
    {"image": "https://...jpg", "head": "えっと思う\\n一言", "sub": "メーカー 物の名前"},
    {"image": "https://...jpg", "crop": [x0, y0, x1, y1], "head": "2行まで\\n1行12字くらい"},
    {"video": "<YouTube の動画 ID>", "start": 8.4, "dur": 1.6, "x": 400, "head": "動く所", "credit": "映像: ◯◯ 公式 YouTube"},
    {"image": "...", "head": "最後のコマ", "sub": "詳しくは、プロフィールのリンクから"}
  ]
}
- image: 公式の写真の URL か、手元のファイル。crop は元の写真の画素で切り抜く範囲(無ければ窓いっぱいに中央で切る。fx・fy で寄せる位置 0〜1)
  白背景の切り抜き写真は "fit": true で、切らずに窓へ収める
- video: shorts/gadget-shorts/.cache/yt/<ID>.mp4(add_clip.py が落とした物)。x は 1920 幅の中で 1107 幅を切る左端。縦の動画は "cw"(切る幅)・"y"(上端)も書く(窓と同じ形で切る)
- dur: コマの長さ。写真は既定 2.4 秒
できる物: 同じ名前の .mp4(リール)・.txt(投稿文)・-sheet.jpg(全コマを並べた確認用)
"""
import json
import math
import subprocess
import sys
from pathlib import Path

import imageio_ffmpeg
from PIL import Image, ImageDraw

CD = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(CD / "instagram" / "tools"))
import series_mock as M  # noqa: E402

X = M.X
FF = imageio_ffmpeg.get_ffmpeg_exe()
YT = Path(r"D:\MyDocument\ClaudeApp\shorts\gadget-shorts\.cache\yt")
W, H, FPS = M.W, M.H, 30
BW, BH = W - 96, 960


def settle(t: float, w: float = 18) -> float:
    t = max(0.0, t)
    return 1 - (1 + w * t) * math.exp(-w * t)


def sprite(s: str, size: int, weight: str, fill) -> Image.Image:
    f = X.F(size, weight)
    _, _, r, _ = f.getbbox(s)
    im = Image.new("RGBA", (r + 8, size + 30), (0, 0, 0, 0))
    ImageDraw.Draw(im).text((0, size + 4), s, font=f, fill=fill, anchor="ls")
    return im


def frame_base(credit: str, top: int) -> Image.Image:
    im = Image.new("RGB", (W, H), M.BG)
    M.shadow(im, (48, top, W - 48, top + BH))
    M.footer(im, credit)
    return im


def draw_head(im: Image.Image, lines, sub, t: float) -> None:
    """見出しを行ごとに 0.08 秒ずらして、下からせり上がらせる(t が大きければ止まった形)"""
    y = 270
    for i, sp in enumerate(lines):
        dy = round((1 - settle(t - 0.12 - i * 0.08)) * 90)
        if dy < sp.height:
            c = sp.crop((0, 0, sp.width, sp.height - dy))
            im.paste(c, (64, y - 70 + dy), c)
        y += 86
    if sub:
        dy = round((1 - settle(t - 0.12 - len(lines) * 0.08)) * 50)
        if dy < sub.height:
            c = sub.crop((0, 0, sub.width, sub.height - dy))
            im.paste(c, (64, y - 52 + dy), c)


def load(src: str) -> Image.Image:
    im = X.load(src) if src.startswith("http") else Image.open(CD / src if not Path(src).is_absolute() else src)
    if im.mode in ("RGBA", "LA", "P"):
        im = im.convert("RGBA")
        bg = Image.new("RGBA", im.size, (255, 255, 255, 255))
        bg.alpha_composite(im)
        im = bg
    return im.convert("RGB")


def photo_card(c: dict, credit: str, out: Path, first: bool = False) -> None:
    sub = c.get("sub", "")
    top = 440 if sub else 400
    base = frame_base(c.get("credit", credit), top)
    im = load(c["image"])
    if c.get("crop"):
        im = im.crop(tuple(c["crop"]))
    zmax = 1.06
    if c.get("fit"):  # 白背景の切り抜き写真は、切らずに窓へ収める(余白は白)
        k = min(BW * zmax * 0.86 / im.width, BH * zmax * 0.86 / im.height)
        im = im.resize((round(im.width * k), round(im.height * k)), Image.LANCZOS)
        canvas = Image.new("RGB", (round(BW * zmax), round(BH * zmax)), (255, 255, 255))
        canvas.paste(im, ((canvas.width - im.width) // 2, (canvas.height - im.height) // 2))
        im = canvas
    photo = M.cover(im, round(BW * zmax), round(BH * zmax), c.get("fx", 0.5), c.get("fy", 0.5))
    mask = M.rounded(Image.new("RGB", (BW, BH)), 36).getchannel("A")
    lines = [sprite(s, 66, "Black", M.INK) for s in c["head"].split("\n")]
    subs = sprite(sub, 34, "Bold", M.SUB) if sub else None
    dur = float(c.get("dur", 2.4))
    cmd = [FF, "-y", "-loglevel", "error", "-f", "image2pipe", "-c:v", "png", "-framerate", str(FPS), "-i", "-",
           "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "18", "-preset", "medium", str(out)]
    pr = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    for f in range(round(dur * FPS)):
        t = f / FPS
        fr = base.copy()
        z = 1 + (zmax - 1) * (1 - (1 - min(t / dur, 1)) ** 2)  # ゆっくり寄る(減速)
        cw, ch = round(BW * zmax / z), round(BH * zmax / z)
        x0, y0 = (photo.width - cw) // 2, (photo.height - ch) // 2
        fr.paste(photo.crop((x0, y0, x0 + cw, y0 + ch)).resize((BW, BH), Image.BILINEAR), (48, top), mask)
        # 1コマ目は見出しを最初から出しておく(Instagram の表紙は動画の最初のコマになるため。12/9 mirumi の表紙が空だった)
        draw_head(fr, lines, subs, t + 10 if first else t)
        fr.save(pr.stdin, "PNG", compress_level=1)
    pr.stdin.close()
    if pr.wait():
        raise SystemExit(f"写真のコマを書き出せませんでした: {c['image']}")


def video_card(c: dict, credit: str, out: Path, tmp: Path) -> None:
    sub = c.get("sub", "")
    top = 440 if sub else 400
    base = frame_base(c.get("credit", credit), top)
    lines = [sprite(s, 66, "Black", M.INK) for s in c["head"].split("\n")]
    draw_head(base, lines, sprite(sub, 34, "Bold", M.SUB) if sub else None, 10)
    base.save(tmp / "base.png")
    mask = Image.new("L", (BW, BH), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, BW - 1, BH - 1], 36, fill=255)
    mask.save(tmp / "mask.png")
    src = YT / f"{c['video']}.mp4"
    if not src.exists():
        raise SystemExit(f"公式動画がありません: {src}(add_clip.py か get_clip で先に落とす)")
    dur = float(c.get("dur", 2.0))
    # 縦の動画(ショート)は "cw"(切る幅)と "y"(上端)で切る所を決める。書かなければ横の 1920x1080 の動画の形
    cw = int(c.get("cw", 1107))
    ch = 1080 if "cw" not in c else round(cw * BH / BW)
    fc = (f"[1:v]crop={cw}:{ch}:{int(c.get('x', 406))}:{int(c.get('y', 0))},scale={BW}:{BH},fps={FPS},format=rgba[v];"
          f"[2:v]format=gray[m];[v][m]alphamerge[vm];[0:v][vm]overlay=48:{top}:shortest=1,format=yuv420p")
    subprocess.run([FF, "-y", "-loglevel", "error",
                    "-loop", "1", "-framerate", str(FPS), "-i", str(tmp / "base.png"),
                    "-ss", str(c["start"]), "-t", str(dur), "-i", str(src),
                    "-loop", "1", "-framerate", str(FPS), "-i", str(tmp / "mask.png"),
                    "-filter_complex", fc, "-t", str(dur), "-an",
                    "-c:v", "libx264", "-preset", "medium", "-crf", "18", str(out)], check=True)


def main() -> None:
    spec_path = Path(sys.argv[1]).resolve()
    spec = json.loads(spec_path.read_text(encoding="utf-8"))
    stem = spec_path.with_suffix("")
    tmp = stem.parent / f"_{stem.name}"
    tmp.mkdir(exist_ok=True)
    credit = spec.get("credit", "")
    parts, durs = [], []
    for i, c in enumerate(spec["cards"]):
        p = tmp / f"seg{i}.mp4"
        (video_card(c, credit, p, tmp) if c.get("video") else photo_card(c, credit, p, first=i == 0))
        parts.append(p)
        durs.append(float(c.get("dur", 2.0 if c.get("video") else 2.4)))
    lst = tmp / "list.txt"
    lst.write_text("".join(f"file '{p.as_posix()}'\n" for p in parts), encoding="utf-8")
    out = stem.with_suffix(".mp4")
    subprocess.run([FF, "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", str(lst),
                    "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p",
                    "-movflags", "+faststart", str(out)], check=True)
    if spec.get("caption"):
        stem.with_suffix(".txt").write_text(spec["caption"].rstrip() + "\n", encoding="utf-8")
    # 確認用の1枚: 左端に表紙(完成した動画の最初のコマ)、そのあと各コマの終わり近く(見出しが出そろった所)
    s = 0.3
    fw, fh = round(W * s), round(H * s)
    shots = [(out, 0.0)] + [(p, max(d - 0.4, 0)) for p, d in zip(parts, durs)]
    sheet = Image.new("RGB", (len(shots) * (fw + 10) + 10, fh + 20), (200, 200, 200))
    for i, (p, ss) in enumerate(shots):
        j = tmp / f"chk{i}.jpg"
        subprocess.run([FF, "-y", "-loglevel", "error", "-ss", str(ss), "-i", str(p),
                        "-frames:v", "1", str(j)], check=True)
        sheet.paste(Image.open(j).resize((fw, fh), Image.LANCZOS), (10 + i * (fw + 10), 10))
    ImageDraw.Draw(sheet).rectangle([6, 6, fw + 13, fh + 13], outline=(230, 60, 60), width=4)  # 表紙は赤枠
    sheet.save(f"{stem}-sheet.jpg", quality=88)
    print(out, f"{sum(durs):.1f}秒", out.stat().st_size // 1024, "KB")


if __name__ == "__main__":
    main()
