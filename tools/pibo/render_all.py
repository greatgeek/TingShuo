"""Render all 56 group pages to OCR JPEGs + display WebP + Chinese translation pages."""
import os, re, glob, sys, time
import fitz
from PIL import Image
from concurrent.futures import ProcessPoolExecutor

BASE = r"J:/BaiduyunDownload/日语学习资料（附音频）/日语启蒙绘本pibo350册"
GROUPS = os.path.join(BASE, "pibo绘本350本，56个PDF文档（每个文档包含5-6本内容）+对应351个独立音频", "351绘本")
ZH = os.path.join(BASE, "日语 pibo绘本", "pibo（pdf格式）", "绘本资源（中文翻译）")
ROOT = r"E:/听说app/TingShuo"
OCR_DIR = r"E:/tmp/pibo-all-ocr"
MEDIA = os.path.join(ROOT, "web/media/pibo/groups")

os.makedirs(OCR_DIR, exist_ok=True)
os.makedirs(MEDIA, exist_ok=True)

def zh_map():
    m = {}
    for f in glob.glob(os.path.join(ZH, "*.pdf")):
        mm = re.search(r"- (\d+)打印.*（译）\.pdf$", os.path.basename(f))
        if mm:
            m[int(mm.group(1))] = f
    return m

def render_group(g):
    zmap = zh_map()
    gd = os.path.join(GROUPS, g)
    pdfs = [f for f in os.listdir(gd) if f.lower().endswith(".pdf")]
    if not pdfs:
        return "NO PDF " + g
    doc = fitz.open(os.path.join(gd, pdfs[0]))
    od = os.path.join(OCR_DIR, g); md = os.path.join(MEDIA, g)
    os.makedirs(od, exist_ok=True); os.makedirs(md, exist_ok=True)
    for i, page in enumerate(doc):
        jpg = os.path.join(od, f"page-{i+1:03d}.jpg")
        disp = os.path.join(md, f"page-{i+1:03d}.jpg")
        if os.path.exists(jpg) and os.path.exists(disp):
            continue
        scale = 1800.0 / page.rect.width
        pix = page.get_pixmap(matrix=fitz.Matrix(scale, scale), alpha=False)
        img = Image.frombytes("RGB", [pix.width, pix.height], pix.samples)
        if not os.path.exists(jpg):
            img.save(jpg, "JPEG", quality=88, optimize=True)
        if not os.path.exists(disp):
            d = img.resize((1400, round(img.height * 1400 / img.width)), Image.LANCZOS)
            d.save(disp, "JPEG", quality=85, optimize=True)
    zg = zmap.get(int(g))
    if zg:
        zdoc = fitz.open(zg)
        if len(zdoc) != len(doc):
            return "ZH PAGE MISMATCH %s %d %d" % (g, len(zdoc), len(doc))
        for i, page in enumerate(zdoc):
            out = os.path.join(md, f"zh-{i+1:03d}.jpg")
            if os.path.exists(out):
                continue
            scale = 1400.0 / page.rect.width
            pix = page.get_pixmap(matrix=fitz.Matrix(scale, scale), alpha=False)
            img = Image.frombytes("RGB", [pix.width, pix.height], pix.samples)
            img.save(out, "JPEG", quality=85, optimize=True)
    return "DONE %s %d" % (g, len(doc))

def main():
    groups = sorted([d for d in os.listdir(GROUPS) if re.fullmatch(r"\d{3}", d)])
    print("groups", len(groups), "zh", len(zh_map()), flush=True)
    with ProcessPoolExecutor(max_workers=4) as ex:
        for r in ex.map(render_group, groups):
            print(r, flush=True)

if __name__ == "__main__":
    main()
