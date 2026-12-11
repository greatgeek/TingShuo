"""Merge number + counter OCR hotspots (1つ/7だい/10びき) into one word."""
import json, os, re

ROOT = r"E:/听说app/TingShuo"
SRC = os.path.join(ROOT, "tools/pibo/out/hotspots_final2.json")
OUT = os.path.join(ROOT, "tools/pibo/out/hotspots_final3.json")

COUNTERS = {"つ", "だい", "びき", "ひき", "まい", "さつ", "こ", "わ", "ほん", "ぼん", "ぽん"}
READ = {
    ("1", "つ"): ("ひとつ", "一个"), ("2", "つ"): ("ふたつ", "两个"),
    ("3", "つ"): ("みっつ", "三个"), ("4", "つ"): ("よっつ", "四个"),
    ("5", "つ"): ("いつつ", "五个"), ("6", "つ"): ("むっつ", "六个"),
    ("7", "つ"): ("ななつ", "七个"), ("8", "つ"): ("やっつ", "八个"),
    ("9", "つ"): ("ここのつ", "九个"), ("7", "だい"): ("ななだい", "七辆"),
    ("10", "びき"): ("じゅうびき", "十只"),
}

def merge_box(a, b):
    x0 = min(a["x"], b["x"]); y0 = min(a["y"], b["y"])
    x1 = max(a["x"] + a["w"], b["x"] + b["w"]); y1 = max(a["y"] + a["h"], b["y"] + b["h"])
    return x0, y0, x1 - x0, y1 - y0

def main():
    data = json.load(open(SRC, encoding="utf-8"))
    changed = 0
    for p in data["pages"]:
        hs = p["hotspots"]
        out = []
        used = set()
        for i, h in enumerate(hs):
            if i in used:
                continue
            if not re.fullmatch(r"\d{1,2}", h["surface"]):
                out.append(h)
                continue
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
                out.append(h)
                continue
            h2 = hs[best[0]]
            surface = h["surface"] + h2["surface"]
            reading, meaning = READ.get((h["surface"], h2["surface"]), ("", h["meaning"] + h2["meaning"]))
            x, y, w, ht = merge_box(h, h2)
            out.append({"surface": surface, "meaning": meaning, "reading": reading,
                        "pos": "数词+量词", "x": x, "y": y, "w": w, "h": ht})
            used.add(best[0])
            changed += 1
        p["hotspots"] = sorted(out, key=lambda h: (round(h["y"], 3), h["x"]))
    json.dump(data, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print("merged", changed, "hotspots", sum(len(p["hotspots"]) for p in data["pages"]))

if __name__ == "__main__":
    main()
