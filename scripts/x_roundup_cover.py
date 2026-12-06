"""X の記事(長文)で過去の記事をまとめるときの表紙(2026-12-06 本人「GT の週間記事の画像みたいに」)。

GT の 10選の見出し画像(写真を上下2段に並べ、真ん中に暗い帯と題)と同じ組み方で、色と字を Cozy Desk に合わせる。
  - 写真は上の段と下の段に半分ずつ。白い背景の写真は余白を詰めて大きく、背景のある写真は枠いっぱいに敷く
  - 帯はこげ茶、題は丸文字(Zen Maru Gothic Black)、「10選」だけピンク
  - 下に小さく一言、左下に COZY DESK の札
  - X の記事の表紙は 1500×600

使い方:
  python scripts/x_roundup_cover.py --out assets/x/roundup-keyboards.jpg --lead かわいいキーボード --count 10選 \
      --sub "これまでの記事から｜白デスクに置きたい10台" --image <URL か assets/…> ×10
"""
import argparse
import io
import sys
import urllib.request
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
FONT = ROOT / "scripts" / "fonts" / "ZenMaruGothic-Black.ttf"
FONT_B = ROOT / "scripts" / "fonts" / "ZenMaruGothic-Bold.ttf"
W, H = 1500, 600
BAND = (200, 400)
BG = (250, 248, 245)
BAND_RGB = (58, 44, 38)
PINK = (244, 160, 186)


def load(src: str) -> Image.Image:
    if src.startswith("http"):
        req = urllib.request.Request(src, headers={"User-Agent": "Mozilla/5.0"})
        data = urllib.request.urlopen(req, timeout=30).read()
        im = Image.open(io.BytesIO(data))
    else:
        im = Image.open(ROOT / src.lstrip("/"))
    im = im.convert("RGBA")
    bg = Image.new("RGBA", im.size, (255, 255, 255, 255))
    bg.alpha_composite(im)
    return bg.convert("RGB")


def is_white_bg(im: Image.Image) -> bool:
    w, h = im.size
    cs = [im.getpixel(xy) for xy in ((2, 2), (w - 3, 2), (2, h - 3), (w - 3, h - 3))]
    return sum(1 for c in cs if min(c) > 235) >= 3


def trim(im: Image.Image) -> Image.Image:
    g = im.convert("L").point(lambda v: 255 if v < 238 else 0)
    box = g.getbbox()
    return im.crop(box) if box else im


def place(im: Image.Image, w: int, h: int) -> Image.Image:
    tile = Image.new("RGB", (w, h), (255, 255, 255))
    if is_white_bg(im):
        im = trim(im)
        pad = 0.86
        s = min(w * pad / im.width, h * pad / im.height)
        r = im.resize((max(1, round(im.width * s)), max(1, round(im.height * s))), Image.LANCZOS)
        tile.paste(r, ((w - r.width) // 2, (h - r.height) // 2))
    else:
        s = max(w / im.width, h / im.height)
        r = im.resize((round(im.width * s), round(im.height * s)), Image.LANCZOS)
        tile.paste(r, (-(r.width - w) // 2, -(r.height - h) // 2))
    return tile


def slots(n: int):
    top_n = (n + 1) // 2
    out = []
    for r, cnt in enumerate([top_n, n - top_n]):
        cw = W // cnt
        for c in range(cnt):
            out.append((c * cw, r * (H // 2), (W - c * cw) if c == cnt - 1 else cw, H // 2))
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--lead", required=True)
    ap.add_argument("--count", default="10選")
    ap.add_argument("--sub", default="")
    ap.add_argument("--image", action="append", required=True)
    a = ap.parse_args()

    img = Image.new("RGB", (W, H), BG)
    for src, (x, y, w, h) in zip(a.image, slots(len(a.image))):
        try:
            img.paste(place(load(src), w, h), (x, y))
        except Exception as ex:  # noqa: BLE001
            print("写真を読めなかった:", src[:90], ex, file=sys.stderr)
    d = ImageDraw.Draw(img)
    line = (232, 226, 220)
    for x, y, w, h in slots(len(a.image)):
        if x:
            d.line([(x, y), (x, y + h)], fill=line, width=3)
    d.line([(0, H // 2), (W, H // 2)], fill=line, width=3)

    # こげ茶の帯(上下はぼかして写真に溶かす)
    alpha = Image.new("L", (W, H), 0)
    ImageDraw.Draw(alpha).rectangle([0, BAND[0], W, BAND[1]], fill=205)
    alpha = alpha.filter(ImageFilter.GaussianBlur(45))
    img.paste(Image.new("RGB", (W, H), BAND_RGB), (0, 0), alpha)
    d = ImageDraw.Draw(img)

    f_lead = ImageFont.truetype(str(FONT), 104)
    parts = [(a.lead, (255, 255, 255)), (a.count, PINK)]
    tw = sum(d.textlength(t, font=f_lead) for t, _ in parts)
    if tw > W - 100:
        f_lead = ImageFont.truetype(str(FONT), int(104 * (W - 100) / tw))
        tw = sum(d.textlength(t, font=f_lead) for t, _ in parts)
    x = (W - tw) / 2
    for t, c in parts:
        d.text((x + 3, 199), t, font=f_lead, fill=(30, 22, 18))
        d.text((x, 196), t, font=f_lead, fill=c)
        x += d.textlength(t, font=f_lead)
    if a.sub:
        f_sub = ImageFont.truetype(str(FONT_B), 34)
        sw = d.textlength(a.sub, font=f_sub)
        d.text(((W - sw) / 2 + 2, 334), a.sub, font=f_sub, fill=(30, 22, 18))
        d.text(((W - sw) / 2, 332), a.sub, font=f_sub, fill=(255, 255, 255))

    tag = "cozy desk"
    f_tag = ImageFont.truetype(str(FONT), 22)
    d.rectangle([0, H - 42, d.textlength(tag, font=f_tag) + 36, H], fill=BAND_RGB)
    d.text((18, H - 37), tag, font=f_tag, fill=(255, 255, 255))

    out = ROOT / a.out
    out.parent.mkdir(parents=True, exist_ok=True)
    img.save(out, quality=92)
    print(out, img.size)


if __name__ == "__main__":
    main()
