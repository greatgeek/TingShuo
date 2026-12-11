import os,re,json,unicodedata
from difflib import SequenceMatcher
OCR=r'E:/tmp/pibo-all-ocr'; B=json.load(open('tools/pibo/out/all_boundaries2.json',encoding='utf-8'))
def k2h(s): return ''.join(chr(ord(c)-0x60) if 0x30A1<=ord(c)<=0x30F6 else c for c in s)
def norm(s):
    s=unicodedata.normalize('NFKC',s or ''); s=k2h(s)
    return re.sub(r'[\s・、。!?！？,.;:：()（）「」『』\-~〜ー]','',s).lower()
def ptext(g,p):
    try: lines=json.load(open(os.path.join(OCR,g,f'page-{p:03d}.json'),encoding='utf-8-sig'))
    except: return ''
    if isinstance(lines,dict): lines=[lines]
    big=[]
    for ln in lines:
        ws=ln.get('words') or []
        if not ws: continue
        h=max(w['h'] for w in ws); t=''.join(w['t'] for w in ws)
        if h>=45: big.append(t)
    return norm(''.join(big))
def title(fn):
    t=re.sub(r'^\d+-\d+\.','',fn); t=re.sub(r'\.mp3$','',t,flags=re.I)
    return unicodedata.normalize('NFC',t).replace('~','〜')
for g in B:
    gd=g['dir']; titles=[title(x) for x in g['mp3']]; nts=[norm(t) for t in titles]
    pre=os.path.commonprefix(nts) if len(nts)>1 else ''
    suf=[t[len(pre):] if len(pre)>=4 else t for t in nts]
    texts=[(p,ptext(gd,p)) for p in range(1,g['pages']+1)]
    rows=[]; ok=True
    for k,t in enumerate(suf):
        scores=sorted(((SequenceMatcher(None,t,txt,autojunk=False).find_longest_match(0,len(t),0,len(txt)).size/max(1,len(t)) if t and txt else 0,p) for p,txt in texts),reverse=True)
        best=scores[0]
        rows.append((titles[k],best[1],round(best[0],2),[(p,round(s,2)) for s,p in scores[1:4]]))
        if best[0]<0.45: ok=False
    pages=[r[1] for r in rows]
    uniq=len(set(pages))==len(pages); inc=all(pages[i]<pages[i+1] for i in range(len(pages)-1))
    if not (ok and uniq and inc):
        print('\n==',gd,'current',[p+1 for p in g['picks2']])
        for r in rows: print(' ',r)
