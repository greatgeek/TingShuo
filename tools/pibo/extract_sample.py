"""Extract 5 sample picture books (group 001) to web/media/pibo and a manifest JSON."""
import json, os, shutil, subprocess, sys, unicodedata
import fitz
from PIL import Image

BASE = r"J:/BaiduyunDownload/日语学习资料（附音频）/日语启蒙绘本pibo350册"
GROUP_DIR = os.path.join(BASE, "pibo绘本350本，56个PDF文档（每个文档包含5-6本内容）+对应351个独立音频", "351绘本", "001")
JP_PDF = os.path.join(GROUP_DIR, "日文绘本001   包含5本34页.pdf")
ZH_PDF = os.path.join(BASE, "日语 pibo绘本", "pibo（pdf格式）", "绘本资源（中文翻译）", "日文绘本 - 01打印34页（译）.pdf")
OUT = r"E:/听说app/TingShuo/web/media/pibo"
MANIFEST = r"E:/听说app/TingShuo/tools/pibo/out/sample_books.json"
WIDTH = 1400
THUMB = 620

BOOKS = [
    {"id": "pb-001-01", "seq": 1, "title": "ちっちゃいテディの123", "start": 1, "end": 6,
     "audio": "01-1.ちっちゃいテディの123.mp3"},
    {"id": "pb-001-02", "seq": 2, "title": "ちっちゃいテディのいろ", "start": 7, "end": 13,
     "audio": "01-2.ちっちゃいテディのいろ.mp3"},
    {"id": "pb-001-03", "seq": 3, "title": "ちっちゃいテディのよいど〜ん！", "start": 14, "end": 20,
     "audio": "01-3.ちっちゃいテディのよいど~ん！.mp3"},
    {"id": "pb-001-04", "seq": 4, "title": "ちっちゃいテディのあいさつ", "start": 21, "end": 27,
     "audio": "01-4.ちっちゃいテディのあいさつ.mp3"},
    {"id": "pb-001-05", "seq": 5, "title": "ちっちゃいテディのABC", "start": 28, "end": 34,
     "audio": "01-5.ちっちゃいテディのABC.mp3"},
]

def render(page, width, dest, quality=85):
    scale = width / page.rect.width
    pix = page.get_pixmap(matrix=fitz.Matrix(scale, scale), alpha=False)
    img = Image.frombytes("RGB", [pix.width, pix.height], pix.samples)
    img.save(dest, "WEBP", quality=quality, method=4)
    return img.size

def duration(path):
    out = subprocess.check_output([
        "ffprobe", "-v", "error", "-show_entries", "format=duration",
        "-of", "default=noprint_wrappers=1:nokey=1", path], text=True).strip()
    return round(float(out))

def main():
    jp = fitz.open(JP_PDF)
    zh = fitz.open(ZH_PDF)
    if len(jp) != 34 or len(zh) != 34:
        sys.exit(f"page count mismatch jp={len(jp)} zh={len(zh)}")
    manifest = []
    for b in BOOKS:
        d = os.path.join(OUT, b["id"])
        os.makedirs(d, exist_ok=True)
        pages = []
        for n in range(b["start"], b["end"] + 1):
            rel = f"pibo/{b['id']}/page-{n - b['start'] + 1:02d}.webp"
            w, h = render(jp[n - 1], WIDTH, os.path.join(OUT, b["id"], f"page-{n - b['start'] + 1:02d}.webp"))
            zh_rel = f"pibo/{b['id']}/zh-{n - b['start'] + 1:02d}.webp"
            zw, zh_h = render(zh[n - 1], WIDTH, os.path.join(OUT, b["id"], f"zh-{n - b['start'] + 1:02d}.webp"))
            pages.append({"page_no": n - b["start"] + 1, "image": rel, "zh_image": zh_rel, "width": w, "height": h})
        cover_rel = f"pibo/{b['id']}/cover.webp"
        render(jp[b["start"] - 1], THUMB, os.path.join(OUT, b["id"], "cover.webp"), quality=82)
        prefix = b["audio"][:4]
        audio_src = None
        for f in os.listdir(GROUP_DIR):
            if unicodedata.normalize("NFC", f).startswith(prefix):
                audio_src = os.path.join(GROUP_DIR, f)
                break
        if not audio_src:
            sys.exit(f"audio not found: {prefix}")
        audio_dst = os.path.join(OUT, b["id"], "audio.mp3")
        shutil.copyfile(audio_src, audio_dst)
        manifest.append({
            "id": b["id"], "group_no": 1, "seq": b["seq"], "title": b["title"],
            "page_count": len(pages), "cover": cover_rel,
            "audio": f"pibo/{b['id']}/audio.mp3", "audio_duration": duration(audio_dst),
            "has_translation": True, "pages": pages,
        })
        print(b["id"], b["title"], len(pages), "pages")
    with open(MANIFEST, "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)
    print("manifest:", MANIFEST)

if __name__ == "__main__":
    main()
