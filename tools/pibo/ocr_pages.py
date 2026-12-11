"""OCR the 5 sample books with Windows OCR; write per-page PNG + JSON + manifest."""
import json, os, shutil, subprocess, sys, time
import fitz

BASE = r"J:/BaiduyunDownload/日语学习资料（附音频）/日语启蒙绘本pibo350册"
GROUP_DIR = os.path.join(BASE, "pibo绘本350本，56个PDF文档（每个文档包含5-6本内容）+对应351个独立音频", "351绘本", "001")
JP_PDF = os.path.join(GROUP_DIR, "日文绘本001   包含5本34页.pdf")
OUT = r"E:/听说app/TingShuo/tools/pibo/out/ocr"
TMP = r"E:/tmp/pibo-ocr"
MANIFEST = r"E:/听说app/TingShuo/tools/pibo/out/ocr_pages.json"
PS1_SRC = r"E:/听说app/TingShuo/tools/pibo/winocr.ps1"
PS1 = os.path.normpath(r"E:/tmp/pibo-winocr.ps1")
MAN = json.load(open(r"E:/听说app/TingShuo/tools/pibo/out/sample_books.json", encoding="utf-8"))
SCALE = 1.2

os.makedirs(OUT, exist_ok=True)
os.makedirs(TMP, exist_ok=True)
with open(PS1_SRC, encoding="utf-8") as f:
    open(PS1, "w", encoding="utf-8").write(f.read())
doc = fitz.open(JP_PDF)
out = []
for book in MAN:
    start = 1
    for b in MAN[:MAN.index(book)]:
        start += b["page_count"]
    for page in book["pages"]:
        n = start + page["page_no"] - 1
        src = os.path.normpath(os.path.join(TMP, f"{book['id']}-p{page['page_no']:02d}.png"))
        pix = doc[n - 1].get_pixmap(matrix=fitz.Matrix(SCALE, SCALE), alpha=False)
        pix.save(src)
        js = os.path.normpath(os.path.join(TMP, f"{book['id']}-p{page['page_no']:02d}.json"))
        if not os.path.exists(js):
            time.sleep(0.3)
            ok = False
            for attempt in range(3):
                r = subprocess.run(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass",
                                    "-File", PS1, "-Path", src, "-Out", js], capture_output=True, text=True)
                if r.returncode == 0 and os.path.exists(js):
                    ok = True
                    break
                time.sleep(0.5)
            if not ok:
                print(f"OCR empty/failed {src}: {r.stderr[:120]}", flush=True)
                open(js, "w", encoding="utf-8").write("[]")
        lines = json.load(open(js, encoding="utf-8-sig"))
        shutil.copyfile(js, os.path.join(OUT, f"{book['id']}-p{page['page_no']:02d}.json"))
        out.append({"book_id": book["id"], "page_no": page["page_no"], "px": pix.width, "py": pix.height,
                    "image": page["image"], "lines": lines})
        print(f"{book['id']} p{page['page_no']}: {len(lines)} lines", flush=True)
with open(MANIFEST, "w", encoding="utf-8") as f:
    json.dump(out, f, ensure_ascii=False, indent=1)
print("manifest:", MANIFEST)
