"""Match each group's cover collage to PDF pages and pick N story-cover starts."""
import os, glob, re, json, unicodedata
import fitz, cv2, numpy as np

BASE = r"J:/BaiduyunDownload/日语学习资料（附音频）/日语启蒙绘本pibo350册"
GROUPS = os.path.join(BASE, "pibo绘本350本，56个PDF文档（每个文档包含5-6本内容）+对应351个独立音频", "351绘本")
DOCS = os.path.join(BASE, "日语 pibo绘本", "pibo（word格式）", "封面封底文档")
OUT = r"E:/听说app/TingShuo/tools/pibo/out/all_boundaries.json"

sift = cv2.SIFT_create(nfeatures=1500)
bf = cv2.BFMatcher()

def doc_for(g):
    for f in glob.glob(os.path.join(DOCS, "*.doc")):
        m = re.match(r"(\d+)封面封底\.doc$", os.path.basename(f))
        if m and int(m.group(1)) == int(g):
            return f
    return None

def collage(g):
    p = doc_for(g)
    if not p:
        return None
    data = open(p, "rb").read()
    i = 0; best = None; area = 0
    while True:
        s = data.find(b"\xff\xd8\xff", i)
        if s < 0: break
        e = data.find(b"\xff\xd9", s)
        if e < 0: break
        e += 2
        if e - s > 50000:
            arr = cv2.imdecode(np.frombuffer(data[s:e], np.uint8), cv2.IMREAD_COLOR)
            if arr is not None:
                h, w = arr.shape[:2]
                if h > w * 1.05 and w * h > area:
                    best = arr; area = w * h
        i = e
    return best

def group_pages(g):
    d = os.path.join(GROUPS, g)
    pdf = [f for f in os.listdir(d) if f.lower().endswith(".pdf")][0]
    doc = fitz.open(os.path.join(d, pdf))
    pages = []
    for page in doc:
        pix = page.get_pixmap(matrix=fitz.Matrix(0.6, 0.6))
        arr = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, pix.n)
        arr = cv2.cvtColor(arr, cv2.COLOR_RGBA2GRAY if pix.n == 4 else cv2.COLOR_RGB2GRAY)
        pages.append(arr)
    mp3 = sorted([f for f in os.listdir(d) if f.lower().endswith(".mp3")])
    return pages, mp3

def scores_for(pages, col):
    kc, dc = sift.detectAndCompute(col, None)
    out = []
    for i, p in enumerate(pages):
        kp, des = sift.detectAndCompute(p, None)
        good = []
        if des is not None:
            ms = bf.knnMatch(dc, des, k=2)
            good = [m for m, n in ms if m.distance < 0.72 * n.distance]
        cov = 0.0
        if good:
            xs = [kp[m.trainIdx].pt[0] for m in good]
            ys = [kp[m.trainIdx].pt[1] for m in good]
            cov = ((max(xs) - min(xs)) * (max(ys) - min(ys))) / (p.shape[1] * p.shape[0])
        score = len(good) + cov * 30 + (50 if i == 0 else 0)
        out.append((score, len(good), cov))
    return out

def choose(scores, n, gap=4):
    P = len(scores)
    NEG = -1e18
    dp = [[NEG] * (n + 1) for _ in range(P)]
    prev = [[-1] * (n + 1) for _ in range(P)]
    for i in range(P):
        dp[i][1] = scores[i][0]
    for k in range(2, n + 1):
        for i in range(P):
            for j in range(0, i - gap + 1):
                if dp[j][k - 1] == NEG:
                    continue
                v = dp[j][k - 1] + scores[i][0]
                if v > dp[i][k]:
                    dp[i][k] = v; prev[i][k] = j
    best_i = max(range(P), key=lambda i: dp[i][n])
    if dp[best_i][n] == NEG:
        return []
    picks = []
    i, k = best_i, n
    while k:
        picks.append(i)
        i = prev[i][k]; k -= 1
    return sorted(picks)

def main():
    allg = []
    for gdir in sorted(os.listdir(GROUPS)):
        if not re.fullmatch(r"\d{3}", gdir): continue
        col = collage(gdir)
        pages, mp3 = group_pages(gdir)
        if col is None:
            print(gdir, "NO COLLAGE", "pages", len(pages), "mp3", len(mp3)); continue
        sc = scores_for(pages, col)
        n = len(mp3)
        picks = choose(sc, n)
        picks0 = sorted(sorted(range(len(sc)), key=lambda i: sc[i][0], reverse=True)[:n])
        allg.append({"group": int(gdir), "dir": gdir, "pages": len(pages), "mp3": mp3,
                     "scores": sc, "picks": picks, "picks_top": picks0})
        flag = ""
        if not picks: flag = "NO_PICK"
        elif min(sc[i][0] for i in picks) < 20: flag = "LOW"
        elif picks[0] != 0: flag = "NO_P1"
        elif any(picks[i+1] - picks[i] < 4 for i in range(len(picks)-1)): flag = "SHORT"
        print(f"{gdir} P={len(pages)} N={n} {' '.join(str(i+1) for i in picks)} "
              f"top={' '.join(str(i+1) for i in picks0)} {flag}")
    json.dump(allg, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print("saved", OUT)

if __name__ == "__main__":
    main()
