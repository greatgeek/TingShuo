"""OCR a relative crop of a page and print full-page normalized line boxes."""
import json, os, subprocess, sys, tempfile
from PIL import Image, ImageOps

ROOT = r"E:/听说app/TingShuo"
PS1 = os.path.normpath(r"E:/tmp/pibo-winocr.ps1")
TMP = r"E:/tmp/pibo-crop-ocr"
os.makedirs(TMP, exist_ok=True)

def run(book, page_no, rel, invert=False, scale=3):
    src = os.path.join(ROOT, "web/media/pibo", book, f"page-{page_no:02d}.webp")
    im = Image.open(src).convert("RGB")
    W, H = im.size
    box = (int(rel[0] * W), int(rel[1] * H), int(rel[2] * W), int(rel[3] * H))
    c = im.crop(box)
    if invert:
        c = ImageOps.invert(c)
    c = c.resize((c.width * scale, c.height * scale), Image.LANCZOS)
    png = os.path.join(TMP, "crop.png")
    js = os.path.join(TMP, "crop.json")
    c.save(png)
    if os.path.exists(js):
        os.remove(js)
    subprocess.run(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass",
                    "-File", PS1, "-Path", os.path.normpath(png), "-Out", os.path.normpath(js)],
                   check=True)
    lines = json.load(open(js, encoding="utf-8-sig"))
    if isinstance(lines, dict):
        lines = [lines]
    print(f"# {book} p{page_no} crop={rel} invert={invert}")
    for ln in lines:
        ws = ln.get("words") or []
        if not ws:
            continue
        x0 = min(w["x"] for w in ws) / scale + box[0]
        y0 = min(w["y"] for w in ws) / scale + box[1]
        x1 = max(w["x"] + w["w"] for w in ws) / scale + box[0]
        y1 = max(w["y"] + w["h"] for w in ws) / scale + box[1]
        print(json.dumps({"text": ln["text"], "box": [round(x0 / W, 4), round(y0 / H, 4),
                                                       round((x1 - x0) / W, 4), round((y1 - y0) / H, 4)]},
                         ensure_ascii=False))

if __name__ == "__main__":
    book, page = sys.argv[1], int(sys.argv[2])
    rel = tuple(float(x) for x in sys.argv[3:7])
    inv = len(sys.argv) > 7 and sys.argv[7] == "inv"
    run(book, page, rel, inv)
