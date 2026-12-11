"""Cover hotspots: segment the known title with known words; fallback to one title phrase."""
import os,json,re
from PIL import Image
ROOT=r'E:/听说app/TingShuo'; OCR=r'E:/tmp/pibo-all-ocr'
books=json.load(open('tools/pibo/out/all_books.json',encoding='utf-8'))
mean=json.load(open('tools/pibo/out/final_meanings.json',encoding='utf-8'))
mean.update({'おばあちゃん':'奶奶、外婆','おばあさん':'奶奶、外婆','おじいちゃん':'爷爷、外公','おじいさん':'爷爷、外公','おばけ':'妖怪','ぼく':'我（男孩）','わたし':'我'})
json.dump(mean,open('tools/pibo/out/final_meanings.json','w',encoding='utf-8'),ensure_ascii=False)
particles=set('のをがはにでとものねよかなてただんしいうくきこさすつみめらりるれろわへやお')
keys=[k for k in mean if len(k)>=2 or k in particles]
# longest-match keys
byfirst={}
for k in keys: byfirst.setdefault(k[0],[]).append(k)
for k in byfirst: byfirst[k].sort(key=len,reverse=True)
def segment(t):
    out=[]; i=0
    while i<len(t):
        ch=t[i]
        if ch in ' 　・、。!?！？':
            i+=1; continue
        hit=None
        for k in byfirst.get(ch,[]):
            if t.startswith(k,i): hit=k; break
        if not hit: return None
        out.append(hit); i+=len(hit)
    return out
def q(s): return "'"+s.replace("'","''")+"'"
lines=['BEGIN;','DELETE FROM picture_hotspot WHERE page_no=1;']; n=0; phrase=0
for b in books:
    g=f"{b['group_no']:03d}"; cov=b['cover_group_page']
    jp=os.path.join(OCR,g,f'page-{cov:03d}.json'); ip=os.path.join(OCR,g,f'page-{cov:03d}.jpg')
    if not (os.path.exists(jp) and os.path.exists(ip)): continue
    try: ls=json.load(open(jp,encoding='utf-8-sig'))
    except Exception: continue
    if isinstance(ls,dict): ls=[ls]
    ls=[l for l in ls if (l.get('words') or [])]
    if not ls: continue
    ln=max(ls,key=lambda l:max(w['h'] for w in l['words']))
    ws=ln['words']; W,H=Image.open(ip).size
    x0=min(w['x'] for w in ws)/W; y0=min(w['y'] for w in ws)/H
    x1=max(w['x']+w['w'] for w in ws)/W; y1=max(w['y']+w['h'] for w in ws)/H
    title=b['title']; segs=segment(title)
    if segs and any(len(s)>=2 for s in segs):
        total=sum(len(s) for s in segs); cx=x0
        for s in segs:
            w=(x1-x0)*len(s)/total
            hid=f"ph-{b['id']}-p01-{n%900+1:03d}"
            lines.append("INSERT INTO picture_hotspot (id,book_id,page_no,surface,lemma,reading,meaning,pos,x,y,w,h,sort_order) VALUES (%s,%s,1,%s,NULL,%s,%s,%s,%f,%f,%f,%f,%d);"%(
                q(hid),q(b['id']),q(s),q(''),q(mean.get(s,'')),q(''),cx,y0,w,y1-y0,0))
            cx+=w; n+=1
    else:
        hid=f"ph-{b['id']}-p01-{n%900+1:03d}"
        lines.append("INSERT INTO picture_hotspot (id,book_id,page_no,surface,lemma,reading,meaning,pos,x,y,w,h,sort_order) VALUES (%s,%s,1,%s,NULL,%s,%s,%s,%f,%f,%f,%f,0);"%(
            q(hid),q(b['id']),q(title),q(''),q('绘本标题'),q(''),x0,y0,x1-x0,y1-y0))
        n+=1; phrase+=1
lines.append('COMMIT;')
open('tools/pibo/out/import_covers2.sql','w',encoding='utf-8').write('\n'.join(lines)+'\n')
print('cover hotspots',n,'phrase fallback',phrase)
