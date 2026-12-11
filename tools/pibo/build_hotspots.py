"""Filter OCR lines -> tokenize with pibotoken -> draft hotspots + QA overlays."""
import json, os, subprocess
from PIL import Image, ImageDraw, ImageFont

ROOT = r"E:/听说app/TingShuo"
OCR = os.path.join(ROOT, "tools/pibo/out/ocr_pages.json")
DRAFT = os.path.join(ROOT, "tools/pibo/out/hotspots_draft.json")
TOK = os.path.join(ROOT, "backend/pibotoken.exe")
OVER = os.path.join(ROOT, "tools/pibo/out/overlay")
MEDIA = os.path.join(ROOT, "web/media")

os.makedirs(OVER, exist_ok=True)
pages = json.load(open(OCR, encoding="utf-8"))
inp = {"pages": []}
for p in pages:
    lines = []
    for ln in p["lines"]:
        ws = ln.get("words") or []
        if not ws:
            continue
        h = max(w["h"] for w in ws)
        y = min(w["y"] for w in ws)
        text = ln.get("text", "")
        if h < 40:
            continue
        if y > p["py"] * 0.88:
            continue
        if "さく" in text and "え" in text:
            continue
        lines.append({"text": text, "words": ws})
    inp["pages"].append({"book_id": p["book_id"], "page_no": p["page_no"],
                         "px": p["px"], "py": p["py"], "lines": lines})
r = subprocess.run([TOK], input=json.dumps(inp, ensure_ascii=False), text=True,
                   capture_output=True, encoding="utf-8")
if r.returncode != 0:
    raise SystemExit(r.stderr)
out = json.loads(r.stdout)
json.dump(out, open(DRAFT, "w", encoding="utf-8"), ensure_ascii=False, indent=1)

# QA overlays
try:
    font = ImageFont.truetype(r"C:/Windows/Fonts/YuGothM.ttc", 16)
except Exception:
    font = ImageFont.load_default()
for pg in out["pages"]:
    book, page_no = pg["book_id"], pg["page_no"]
    src = os.path.join(MEDIA, "pibo", book, f"page-{page_no:02d}.webp")
    im = Image.open(src).convert("RGB")
    d = ImageDraw.Draw(im)
    for h in pg["hotspots"]:
        x0 = h["x"] * im.width; y0 = h["y"] * im.height
        x1 = (h["x"] + h["w"]) * im.width; y1 = (h["y"] + h["h"]) * im.height
        d.rectangle([x0, y0, x1, y1], outline=(220, 40, 40), width=2)
        d.text((x0, max(0, y0 - 18)), h["surface"], fill=(180, 30, 30), font=font)
    im.save(os.path.join(OVER, f"{book}-p{page_no:02d}.png"))
    print(f"{book} p{page_no}: {len(pg['hotspots'])} hotspots")
print("draft:", DRAFT, "overlays:", OVER)
