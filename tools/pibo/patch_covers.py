"""Replace cover-page hotspots with tokens from the known audio title."""
import os,json,re,subprocess
from PIL import Image
ROOT=r'E:/听说app/TingShuo'; OCR=r'E:/tmp/pibo-all-ocr'; TOK=os.path.join(ROOT,'backend/pibotoken.exe')
books=json.load(open('tools/pibo/out/all_books.json',encoding='utf-8'))
mean=json.load(open('tools/pibo/out/final_meanings.json',encoding='utf-8'))
manual={'おばあちゃん':'奶奶、外婆','おばあさん':'奶奶、外婆','おじいちゃん':'爷爷、外公',
        'おじいさん':'爷爷、外公','おにいちゃん':'哥哥','おねえちゃん':'姐姐','おばけ':'妖怪',
        'ぼく':'我（男孩）','わたし':'我','ぼくたち':'我们','みんな':'大家'}
for k,v in manual.items(): mean[k]=v
json.dump(mean,open('tools/pibo/out/final_meanings.json','w',encoding='utf-8'),ensure_ascii=False)
inp={'pages':[]}; meta={}
for b in books:
    g=f"{b['group_no']:03d}"; cov=b['cover_group_page']
    jp=os.path.join(OCR,g,f'page-{cov:03d}.json'); ip=os.path.join(OCR,g,f'page-{cov:03d}.jpg')
    if not os.path.exists(jp) or not os.path.exists(ip): continue
    W,H=Image.open(ip).size
    try: lines=json.load(open(jp,encoding='utf-8-sig'))
    except Exception: continue
    if isinstance(lines,dict): lines=[lines]
    ws=[ln for ln in lines if (ln.get('words') or [])]
    if not ws: continue
    # largest text line = title
    ln=max(ws,key=lambda l:max(w['h'] for w in l['words']))
    words=ln['words']
    x0=min(w['x'] for w in words); y0=min(w['y'] for w in words)
    x1=max(w['x']+w['w'] for w in words); y1=max(w['y']+w['h'] for w in words)
    title=b['title']
    inp['pages'].append({'book_id':b['id'],'page_no':1,'px':W,'py':H,
                         'lines':[{'text':title,'words':[],'box':{'t':'','x':x0,'y':y0,'w':x1-x0,'h':y1-y0}}]})
    meta[b['id']]=True
r=subprocess.run([TOK],input=json.dumps(inp,ensure_ascii=False),text=True,capture_output=True,encoding='utf-8')
if r.returncode!=0: raise SystemExit(r.stderr)
out=json.loads(r.stdout)
def q(s): return "'"+str(s).replace("'","''")+"'"
lines=['BEGIN;','DELETE FROM picture_hotspot WHERE page_no=1;']; n=0
for p in out['pages']:
    bid=p['book_id']
    for i,h in enumerate(p.get('hotspots') or []):
        s=h['surface']; m=mean.get(s,'')
        if not s or not m or len(s)>20: continue
        hid=f"ph-{bid}-p01-{i+1:03d}"
        lines.append("INSERT INTO picture_hotspot (id,book_id,page_no,surface,lemma,reading,meaning,pos,x,y,w,h,sort_order) VALUES (%s,%s,1,%s,NULL,%s,%s,%s,%f,%f,%f,%f,%d);"%(
            q(hid),q(bid),q(s),q(h.get('reading') or ''),q(m),q(h.get('pos') or ''),h['x'],h['y'],h['w'],h['h'],i))
        n+=1
lines.append('COMMIT;')
open('tools/pibo/out/import_covers.sql','w',encoding='utf-8').write('\n'.join(lines)+'\n')
print('covers',len(meta),'hotspots',n)
