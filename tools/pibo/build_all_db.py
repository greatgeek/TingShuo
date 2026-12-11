import os,json,re
ROOT=r'E:/听说app/TingShuo'
books=json.load(open('tools/pibo/out/all_books.json',encoding='utf-8'))
hots=json.load(open('tools/pibo/out/all_hotspots.json',encoding='utf-8'))
mean=json.load(open('tools/pibo/out/final_meanings.json',encoding='utf-8'))
OUT='tools/pibo/out/import_all.sql'
def q(s):
    if s is None: return 'NULL'
    return "'"+str(s).replace("'","''")+"'"
lines=['BEGIN;','DELETE FROM picture_book;']
nh=0; kept=0; dropped=0; missing={}
for b in books:
    g=f"{b['group_no']:03d}"; gd=f"pibo/groups/{g}"
    cover=f"pibo/books/{b['id']}/cover.jpg"; audio=f"pibo/books/{b['id']}/audio.mp3"
    lines.append(f"INSERT INTO picture_book (id,group_no,seq,title,page_count,cover_path,audio_path,audio_duration_sec,has_translation) VALUES ({q(b['id'])},{b['group_no']},{b['seq']},{q(b['title'])},{b['page_count']},{q(cover)},{q(audio)},{b['audio_duration']},{'true' if b['has_translation'] else 'false'});")
    for idx,page in enumerate(range(b['start'],b['end']+1),start=1):
        img=f"{gd}/page-{page:03d}.jpg"
        zh=f"{gd}/zh-{page:03d}.jpg" if b['has_translation'] else None
        zhs=q(zh) if zh and os.path.exists(os.path.join(ROOT,'web/media',zh)) else 'NULL'
        lines.append(f"INSERT INTO picture_page (book_id,page_no,image_path,zh_image_path,width,height) VALUES ({q(b['id'])},{idx},{q(img)},{zhs},0,0);")
        hs=(hots.get(g,{}).get('hotspots',{}) or {}).get(str(page),[])
        for j,h in enumerate(hs):
            s=h['surface'].strip(); m=h.get('meaning') or mean.get(s,'')
            if not s or not m or len(s)>20: dropped+=1; continue
            if s in ('0','00','000','0000','ー','・'): dropped+=1; continue
            if s=='さく' and h.get('y',0)>0.8: dropped+=1; continue
            if re.fullmatch(r'[A-Za-z]',s): dropped+=1; continue
            hid=f"ph-{b['id']}-p{idx:02d}-{j+1:03d}"
            rd=h.get('reading') or ''
            lines.append("INSERT INTO picture_hotspot (id,book_id,page_no,surface,lemma,reading,meaning,pos,x,y,w,h,sort_order) VALUES (%s,%s,%d,%s,NULL,%s,%s,%s,%f,%f,%f,%f,%d);"%(
                q(hid),q(b['id']),idx,q(s),q(rd),q(m),q(h.get('pos') or ''),h['x'],h['y'],h['w'],h['h'],j))
            nh+=1
            if not (h.get('meaning') or mean.get(s,'')): missing[s]=missing.get(s,0)+1
lines.append('COMMIT;')
open(OUT,'w',encoding='utf-8').write('\n'.join(lines)+'\n')
print('books',len(books),'hotspots_kept',nh,'dropped',dropped,'sql_lines',len(lines))
print('missing',len(missing))
json.dump(missing,open('tools/pibo/out/missing_meanings.json','w',encoding='utf-8'),ensure_ascii=False)
print('sql MB',round(os.path.getsize(OUT)/1e6,2))
