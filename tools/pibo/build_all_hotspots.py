"""Line-based hotspots for all group pages: OCR lines -> kagome tokens -> boxes."""
import os, re, json, subprocess
from PIL import Image

ROOT = r"E:/听说app/TingShuo"
OCR = r"E:/tmp/pibo-all-ocr"
TOK = os.path.join(ROOT, "backend/pibotoken.exe")
OUT = os.path.join(ROOT, "tools/pibo/out/all_hotspots.json")
COUNTERS = {"つ", "だい", "びき", "ひき", "まい", "さつ", "こ", "わ", "ほん", "ぼん", "ぽん"}
READ = {
    ("1", "つ"): ("ひとつ", "一个"), ("2", "つ"): ("ふたつ", "两个"),
    ("3", "つ"): ("みっつ", "三个"), ("4", "つ"): ("よっつ", "四个"),
    ("5", "つ"): ("いつつ", "五个"), ("6", "つ"): ("むっつ", "六个"),
    ("7", "つ"): ("ななつ", "七个"), ("8", "つ"): ("やっつ", "八个"),
    ("9", "つ"): ("ここのつ", "九个"), ("7", "だい"): ("ななだい", "七辆"),
    ("10", "びき"): ("じゅうびき", "十只"),
}

def union_box(a, b):
    x0 = min(a["x"], b["x"]); y0 = min(a["y"], b["y"])
    x1 = max(a["x"] + a["w"], b["x"] + b["w"]); y1 = max(a["y"] + a["h"], b["y"] + b["h"])
    return x0, y0, x1 - x0, y1 - y0

def merge_counters(hs):
    out = []; used = set()
    for i, h in enumerate(hs):
        if i in used:
            continue
        if not re.fullmatch(r"\d{1,2}", h["surface"]):
            out.append(h); continue
        best = None
        for j, h2 in enumerate(hs):
            if j == i or j in used or h2["surface"] not in COUNTERS:
                continue
            if abs((h["y"] + h["h"] / 2) - (h2["y"] + h2["h"] / 2)) > 0.04:
                continue
            gap = h2["x"] - (h["x"] + h["w"])
            if gap < -0.015 or gap > 0.06:
                continue
            if best is None or abs(gap) < abs(best[1]):
                best = (j, gap)
        if not best:
            out.append(h); continue
        h2 = hs[best[0]]
        surface = h["surface"] + h2["surface"]
        reading, meaning = READ.get((h["surface"], h2["surface"]), ("", ""))
        x, y, w, ht = union_box(h, h2)
        out.append({"surface": surface, "reading": reading, "meaning": meaning,
                    "pos": "数词+量词", "x": x, "y": y, "w": w, "h": ht})
        used.add(best[0])
    return sorted(out, key=lambda h: (round(h["y"], 4), h["x"]))

def main():
    result = {}
    total = 0
    groups = sorted(d for d in os.listdir(OCR) if re.fullmatch(r"\d{3}", d))
    for g in groups:
        gd = os.path.join(OCR, g)
        pages = []
        for i in range(1, 300):
            jp = os.path.join(gd, f"page-{i:03d}.json")
            ip = os.path.join(gd, f"page-{i:03d}.jpg")
            if not os.path.exists(jp) or not os.path.exists(ip):
                break
            W, H = Image.open(ip).size
            try:
                lines = json.load(open(jp, encoding="utf-8-sig"))
            except Exception:
                lines = []
            if isinstance(lines, dict):
                lines = [lines]
            page_lines = []
            for ln in lines:
                ws = ln.get("words") or []
                if not ws:
                    continue
                h = max(w["h"] for w in ws)
                y = min(w["y"] for w in ws)
                text = "".join(w["t"] for w in ws).strip()
                if h < 22 or y > H * 0.92 or not text:
                    continue
                if "さく" in text and "え" in text and y > H * 0.75:
                    continue
                x0 = min(w["x"] for w in ws); x1 = max(w["x"] + w["w"] for w in ws)
                y1 = max(w["y"] + w["h"] for w in ws)
                page_lines.append({"text": text, "words": [],
                                   "box": {"t": "", "x": x0, "y": y, "w": x1 - x0, "h": y1 - y}})
            pages.append({"page_no": i, "px": W, "py": H, "lines": page_lines})
        if not pages:
            continue
        payload = {"pages": [{"book_id": g, "page_no": p["page_no"], "px": p["px"], "py": p["py"],
                              "lines": p["lines"]} for p in pages]}
        r = subprocess.run([TOK], input=json.dumps(payload, ensure_ascii=False), text=True,
                           capture_output=True, encoding="utf-8")
        if r.returncode != 0:
            print("TOK FAIL", g, r.stderr[:200], flush=True); continue
        out = json.loads(r.stdout)
        hp = {}
        for p in out["pages"]:
            hs = merge_counters(p.get("hotspots") or [])
            hs = [h for h in hs if h["surface"] and h["w"] > 0 and h["h"] > 0]
            hp[p["page_no"]] = hs
            total += len(hs)
        result[g] = {"pages": len(pages), "hotspots": hp}
        print(g, len(pages), sum(len(v) for v in hp.values()), flush=True)
    json.dump(result, open(OUT, "w", encoding="utf-8"), ensure_ascii=False)
    print("TOTAL", total, "saved", OUT)

if __name__ == "__main__":
    main()
