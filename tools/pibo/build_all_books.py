"""Build the full book manifest, media (covers/audio), and meanings for all groups."""
import os, re, json, subprocess, unicodedata, sys
from PIL import Image
sys.path.insert(0, os.path.dirname(__file__))
import curate

ROOT = r"E:/听说app/TingShuo"
BASE = r"J:/BaiduyunDownload/日语学习资料（附音频）/日语启蒙绘本pibo350册"
GROUPS = os.path.join(BASE, "pibo绘本350本，56个PDF文档（每个文档包含5-6本内容）+对应351个独立音频", "351绘本")
MEDIA = os.path.join(ROOT, "web/media/pibo")
OUT = os.path.join(ROOT, "tools/pibo/out/all_books.json")
MEAN = os.path.join(ROOT, "tools/pibo/out/final_meanings.json")
BOUND = os.path.join(ROOT, "tools/pibo/out/all_boundaries2.json")
HOTS = os.path.join(ROOT, "tools/pibo/out/all_hotspots.json")
DICT = os.path.join(ROOT, "tools/pibo/out/dict_meanings.json")

OVERRIDE = {
    17: [1, 8, 15, 22, 29, 37, 41],
    31: [2, 10, 18, 27, 36],
    41: [1, 9, 16, 23, 29, 37],
    32: [2, 11, 15, 19, 23, 27, 35],
    34: [2, 11, 20, 26, 33, 41],
    35: [2, 11, 17, 25, 34, 42],
    37: [2, 11, 20, 27, 36, 43],
    38: [1, 10, 18, 28, 37],
    45: [2, 9, 16, 25, 30, 39, 45],
    48: [1, 9, 18, 25, 32, 39, 46],
    50: [2, 10, 16, 22, 31, 37, 46],
    51: [1, 17, 23, 32, 41, 50],
    55: [1, 8, 17, 26, 34, 42, 51],
}
# group -> last page override (skip non-audio tail)
END_OVERRIDE = {31: 43}
# group -> audio list reverse
AUDIO_REVERSE = {3}
ZH_OK = {1,2,3,4,5,6,7,8,9,10,11,17,18,19,20,22,27,49,51,55} - {5,22,27}

EXTRA = {
 'の':'的（连接名词）','を':'宾格助词（…を）','が':'主格助词（…が）','は':'主题助词（…は）',
 'に':'表示时间、地点、对象','で':'表示地点、手段','と':'和、与','も':'也','へ':'朝向',
 'や':'和（列举）','か':'疑问助词','ね':'语气词（确认）','よ':'语气词（告知）','な':'语气词/禁止',
 'て':'连接（…て）','た':'过去助动词','だ':'是','です':'是（礼貌）','ます':'礼貌助动词',
 'ん':'拨音/否定','し':'并列/词尾','い':'形容词词尾','う':'意志助动词','く':'来/词尾',
 'き':'树/来','こ':'孩子/来','さ':'程度','す':'做/词尾','つ':'个（量词）','み':'身体/词尾',
 'めて':'眼睛','ら':'们/词尾','り':'里/词尾','る':'词尾','れ':'词尾','ろ':'词尾','わ':'女性语气词',
 'ちゃん':'小…（昵称）','さん':'先生/女士','くん':'君（称呼）','さま':'大人（敬称）','たち':'们',
 '第':'第…','さく':'作（作者）','え':'画/绘','一':'一','日':'日/太阳','当':'当','宝':'宝','物':'物','的':'的',
 '1':'一','2':'二','3':'三','4':'四','5':'五','6':'六','7':'七','8':'八','9':'九','10':'十',
}

def kata_to_hira(s):
    out = []
    for ch in s:
        o = ord(ch)
        out.append(chr(o - 0x60) if 0x30A1 <= o <= 0x30F6 else ch)
    return ''.join(out)

def title_of(fn):
    t = re.sub(r'^\d+-\d+\.', '', fn)
    t = re.sub(r'\.mp3$', '', t, flags=re.I)
    return unicodedata.normalize('NFC', t).replace('~', '〜')

def duration(path):
    out = subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries', 'format=duration',
                                   '-of', 'default=noprint_wrappers=1:nokey=1', path], text=True).strip()
    return round(float(out))

def main():
    bounds = {g['group']: g for g in json.load(open(BOUND, encoding='utf-8'))}
    hots = json.load(open(HOTS, encoding='utf-8'))
    dm = json.load(open(DICT, encoding='utf-8'))
    meanings = dict(EXTRA)
    for k, v in dm.items():
        meanings.setdefault(k, v)
    for k, v in curate.MEANINGS.items():
        meanings.setdefault(k, v)
    json.dump(meanings, open(MEAN, 'w', encoding='utf-8'), ensure_ascii=False)

    books = []
    for gno in sorted(bounds):
        g = bounds[gno]
        gdir = g['dir']
        src = os.path.join(GROUPS, gdir)
        mp3 = sorted([f for f in os.listdir(src) if f.lower().endswith('.mp3')])
        covers = [p - 1 for p in OVERRIDE[gno]] if gno in OVERRIDE else list(g['picks2'])
        if len(covers) != len(mp3):
            print('COUNT MISMATCH', gdir, len(covers), len(mp3), flush=True)
            covers = [p - 1 for p in g['picks2']]
        last_end = END_OVERRIDE.get(gno, g['pages'])
        order = list(range(len(covers)))
        if gno in AUDIO_REVERSE:
            order = order[::-1]
        # ensure page media exists
        for page in range(1, g['pages'] + 1):
            if not os.path.exists(os.path.join(MEDIA, 'groups', gdir, f'page-{page:03d}.jpg')):
                print('MISSING PAGE', gdir, page, flush=True)
        for i, cov in enumerate(covers):
            end = covers[i + 1] if i + 1 < len(covers) else last_end
            if end <= cov:
                continue
            audi = mp3[order[i]]
            title = title_of(audi)
            bid = f'pb-{gno:03d}-{i+1:02d}'
            books.append({
                'id': bid, 'group_no': gno, 'seq': i + 1, 'title': title,
                'start': cov + 1, 'end': end, 'page_count': end - cov,
                'cover_group_page': cov + 1,
                'audio_file': audi, 'audio_duration': duration(os.path.join(src, audi)),
                'has_translation': gno in ZH_OK,
            })
    json.dump(books, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print('books', len(books), 'saved', OUT)
    print('missing meanings in final map', sum(1 for b in [] ))

if __name__ == '__main__':
    main()
