import os,re,json,unicodedata,itertools
from difflib import SequenceMatcher
ROOT=r'E:/听说app/TingShuo'; OCR=r'E:/tmp/pibo-all-ocr'
books=json.load(open('tools/pibo/out/all_books.json',encoding='utf-8'))
by={}
for b in books: by.setdefault(b['group_no'],[]).append(b)
def k2h(s): return ''.join(chr(ord(c)-0x60) if 0x30A1<=ord(c)<=0x30F6 else c for c in s)
def norm(s):
    s=unicodedata.normalize('NFKC',s or ''); s=k2h(s)
    return re.sub(r'[\s・、。!?！？,.;:：()（）「」『』\-~〜ー]','',s).lower()
def ptext(g,p):
    try: lines=json.load(open(os.path.join(OCR,f'{g:03d}',f'page-{p:03d}.json'),encoding='utf-8-sig'))
    except: return ''
    if isinstance(lines,dict): lines=[lines]
    big=[]; allt=[]
    for ln in lines:
        ws=ln.get('words') or []
        if not ws: continue
        h=max(w['h'] for w in ws); t=''.join(w['t'] for w in ws); allt.append(t)
        if h>=35: big.append(t)
    return norm(''.join(big if big else allt))
def title(b):
    t=re.sub(r'^\d+-\d+\.','',b['audio_file']); t=re.sub(r'\.mp3$','',t,flags=re.I)
    return unicodedata.normalize('NFC',t).replace('~','〜')
def sim(t,text):
    t=norm(t)
    if not t or not text: return 0.0
    if t in text: return 1.0
    return SequenceMatcher(None,t,text,autojunk=False).find_longest_match(0,len(t),0,len(text)).size/len(t)
changed=[]
for g,bs in by.items():
    bs=sorted(bs,key=lambda x:x['seq'])
    titles=[title(b) for b in bs]
    nts=[norm(t) for t in titles]
    pre=os.path.commonprefix(nts) if len(nts)>1 else ''
    ts=[t[len(pre):] if len(pre)>=4 else t for t in nts]
    covers=[b['cover_group_page'] for b in bs]
    texts=[ptext(g,p) for p in covers]
    mat=[[sim(ts[i],texts[j]) for j in range(len(bs))] for i in range(len(bs))]
    ident=sum(mat[i][i] for i in range(len(bs)))
    best=(-1,None)
    for perm in itertools.permutations(range(len(bs))):
        sc=sum(mat[i][perm[i]] for i in range(len(bs)))
        if sc>best[0]: best=(sc,perm)
    avg=ident/len(bs); bavg=best[0]/len(bs)
    if best[1] and list(best[1])!=list(range(len(bs))) and bavg>=0.45 and best[0]>=ident+0.5:
        print(f'{g:03d} CHANGE ident={avg:.2f} best={bavg:.2f} perm={best[1]}')
        for i,p in enumerate(best[1]):
            bs[i]['audio_file']=bs[p]['audio_file'] if False else bs[i]['audio_file']
        # mapping src index -> dest index: book i gets audio from perm[i]
        old=[b['audio_file'] for b in bs]
        for i,p in enumerate(best[1]):
            bs[i]['audio_file']=old[p]
            t=title(bs[i]); bs[i]['title']=t
        changed.append((g,best[1]))
    else:
        print(f'{g:03d} keep ident={avg:.2f} best={bavg:.2f}')
json.dump(books,open('tools/pibo/out/all_books.json','w',encoding='utf-8'),ensure_ascii=False,indent=1)
print('changed',[c[0] for c in changed])
