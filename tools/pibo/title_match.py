"""Match audio titles to OCR'd cover pages; validate/correct SIFT story boundaries."""
import os, re, json, glob, unicodedata, sys
from difflib import SequenceMatcher

ROOT = r"E:/听说app/TingShuo"
OCR = r"E:/tmp/pibo-all-ocr"
BOUND = os.path.join(ROOT, "tools/pibo/out/all_boundaries2.json")

def kata_to_hira(s):
    out = []
    for ch in s:
        o = ord(ch)
        if 0x30A1 <= o <= 0x30F6:
            out.append(chr(o - 0x60))
        else:
            out.append(ch)
    return ''.join(out)

def norm(s):
    s = unicodedata.normalize('NFKC', s or '')
    s = kata_to_hira(s)
    s = re.sub(r'[\s・、。!?！？,.;:：()（）「」『』\-~〜ー]', '', s)
    return s.lower()

def page_text(path):
    try:
        lines = json.load(open(path, encoding='utf-8-sig'))
    except Exception:
        return ''
    if isinstance(lines, dict):
        lines = [lines]
    big, allt = [], []
    for ln in lines:
        ws = ln.get('words') or []
        if not ws:
            continue
        h = max(w['h'] for w in ws)
        t = ''.join(w['t'] for w in ws)
        allt.append(t)
        if h >= 35:
            big.append(t)
    return norm(''.join(big) if big else ''.join(allt))

def title_of(fn):
    t = re.sub(r'^\d+-\d+\.', '', fn)
    t = re.sub(r'\.mp3$', '', t, flags=re.I)
    return unicodedata.normalize('NFC', t).replace('~', '〜')

def sim(title, text):
    t = norm(title)
    if not t or not text:
        return 0.0
    m = SequenceMatcher(None, t, text, autojunk=False).find_longest_match(0, len(t), 0, len(text))
    return m.size / len(t)

def main():
    data = json.load(open(BOUND, encoding='utf-8'))
    only = sys.argv[1:] if len(sys.argv) > 1 else None
    for g in data:
        gd = g['dir']
        if only and gd not in only:
            continue
        ocd = os.path.join(OCR, gd)
        pages = []
        for i in range(1, g['pages'] + 1):
            p = os.path.join(ocd, f'page-{i:03d}.json')
            if os.path.exists(p):
                pages.append((i, page_text(p)))
        if len(pages) < g['pages']:
            print(f'{gd}: OCR incomplete {len(pages)}/{g["pages"]}')
            continue
        titles = [title_of(x) for x in g['mp3']]
        mats = []
        for t in titles:
            scores = sorted(((sim(t, txt), i) for i, txt in pages), reverse=True)
            mats.append((t, scores[:4]))
        print(f'== {gd} picks2={" ".join(str(i+1) for i in g["picks2"])}')
        for t, sc in mats:
            print(' ', t, [(round(s, 2), p) for s, p in sc])

if __name__ == '__main__':
    main()
