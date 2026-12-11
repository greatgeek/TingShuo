"""Curate OCR draft hotspots for the 5 sample books; add missing phrases and meanings."""
import json, os, subprocess, re

ROOT = r"E:/听说app/TingShuo"
DRAFT = os.path.join(ROOT, "tools/pibo/out/hotspots_draft.json")
OUT = os.path.join(ROOT, "tools/pibo/out/hotspots_curated.json")
TOK = os.path.join(ROOT, "backend/pibotoken.exe")

# page -> regions (x,y,w,h) whose intersecting hotspots are removed
DROP_REGIONS = {
    ("pb-001-01", 3): [(0, 0.08, 0.50, 0.90)],
    ("pb-001-01", 5): [(0, 0.08, 0.46, 0.55), (0, 0.50, 0.46, 0.48)],
    ("pb-001-02", 2): [(0.03, 0.13, 0.44, 0.30), (0.03, 0.55, 0.44, 0.30)],
    ("pb-001-02", 4): [(0.02, 0.20, 0.52, 0.22), (0.02, 0.60, 0.52, 0.22)],
    ("pb-001-02", 6): [(0.02, 0.55, 0.50, 0.32)],
    ("pb-001-03", 2): [(0, 0.08, 0.55, 0.42)],
    ("pb-001-03", 6): [(0.58, 0.55, 0.34, 0.18)],
}
# page -> surfaces to remove entirely
DROP_SURFACES = {
    ("pb-001-01", 2): {"ろ", "06"},
    ("pb-001-01", 3): {"34"},
    ("pb-001-01", 5): {"カ乙", "6目", "乙", "6"},
    ("pb-001-02", 2): {"4", "ほ、うし"},
    ("pb-001-04", 4): {"广わ"},
    ("pb-001-04", 6): {"090", "09", "0", ",", "(", "を", "おかえり"},
    ("pb-001-05", 6): {"0", "だぶりゅー", "わい", "うい一", "ずい一", "X", "MAS"},
    ("pb-001-02", 7): {"0", "しし", "う"},
    ("pb-001-05", 3): {"豈", "0", "でい一"},
    ("pb-001-05", 4): {"えふ", "あい", "じえい", "える"},
    ("pb-001-05", 5): {"00", "えぬ", "えむ", "おう", "R", "BON", "えす"},
    ("pb-001-05", 6): {"0", "だぶりゅー", "わい", "うい一", "ずい一"},
}
# page -> {old: new} for OCR text fixes (surface only)
REPLACE = {
    ("pb-001-03", 4): {"びよん": "ぴょん"},
    ("pb-001-03", 5): {"よげる": "なげる"},
    ("pb-001-04", 6): {"おかえり": "おかえりなさい"},
    ("pb-001-04", 7): {"おっきさま": "おつきさま"},
    ("pb-001-02", 6): {"ながぐっ": "ながぐつ"},
    ("pb-001-05", 4): {"ON": "LION"},
    ("pb-001-05", 5): {"BON": "RIBBON"},
}
# manual lines: (text, box x,y,w,h)
ADD_LINES = {
    ("pb-001-01", 4): [
        ("つみきが", (0.675, 0.238, 0.110, 0.030)),
        ("5つ", (0.705, 0.278, 0.050, 0.025)),
        ("リボンが", (0.535, 0.818, 0.098, 0.017)),
        ("6つ", (0.664, 0.819, 0.046, 0.015)),
    ],
    ("pb-001-01", 6): [
        ("いちごが", (0.780, 0.170, 0.105, 0.028)),
        ("9つ", (0.800, 0.205, 0.050, 0.025)),
    ],
    ("pb-001-02", 2): [
        ("あか", (0.176, 0.269, 0.215, 0.061)),
        ("あお", (0.178, 0.659, 0.211, 0.061)),
        ("あかい", (0.613, 0.268, 0.090, 0.020)),
        ("にんじん", (0.703, 0.268, 0.110, 0.020)),
        ("ぼうし", (0.791, 0.803, 0.071, 0.018)),
    ],
    ("pb-001-02", 4): [
        ("ちゃいろ", (0.085, 0.274, 0.371, 0.066)),
        ("オレンジ", (0.109, 0.662, 0.371, 0.074)),
    ],
    ("pb-001-02", 6): [
        ("くろ", (0.100, 0.650, 0.250, 0.080)),
    ],
    ("pb-001-02", 7): [
        ("かくしてしまう", (0.224, 0.120, 0.270, 0.021)),
        ("しろ", (0.100, 0.150, 0.190, 0.100)),
    ],
    ("pb-001-03", 2): [
        ("よ〜い", (0.155, 0.254, 0.271, 0.066)),
    ],
    ("pb-001-03", 6): [
        ("たつ", (0.580, 0.760, 0.200, 0.140)),
    ],
    ("pb-001-04", 5): [
        ("ダンプカーで", (0.550, 0.585, 0.140, 0.025)),
        ("すなを", (0.700, 0.585, 0.100, 0.025)),
        ("ざざー", (0.810, 0.585, 0.100, 0.025)),
    ],
    ("pb-001-04", 6): [
        ("おかえりなさい", (0.700, 0.620, 0.220, 0.035)),
    ],
    ("pb-001-05", 6): [
        ("X'MAS", (0.086, 0.709, 0.270, 0.017)),
    ],
}

# After patch, remove leftovers that are clearly OCR noise.
GARBAGE_RE = re.compile(r"^[0-9A-Za-z・\s]+$")
KEEP_LATIN = {"APPLE", "BOX", "CAKE", "EGG", "DOG", "FLOWER", "HAT", "ICE", "CREAM",
              "KEY", "LION", "JAM", "NUT", "ORANGE", "MOON", "PENGUIN", "RIBBON",
              "SANTA", "CLAUS", "QUILT", "WREATH", "X'MAS", "ZEBRA"}
GARBAGE_KANJI = set("乙旧当曽飭彳广")

MEANINGS = {
    # particles / auxiliaries
    "が": "主格助词（…が）", "を": "宾格助词（…を）", "は": "主题助词（…は）",
    "の": "的（连接名词）", "に": "表示时间、地点、对象", "で": "表示地点、手段",
    "と": "和、与", "も": "也", "ね": "语气词（确认/感叹）", "よ": "语气词（告知/强调）",
    "か": "疑问助词", "な": "语气词/禁止", "て": "连接（…て）", "た": "过去助动词",
    "ます": "礼貌助动词", "です": "是（礼貌）", "だ": "是", "から": "因为、从",
    "まで": "到、直到", "くらい": "大约", "しまう": "做完、遗憾", "ちゃった": "做完、遗憾",
    "だい": "量词（台/辆）", "ひき": "量词（只）", "びき": "量词（只）", "つ": "量词（个）",
    "いこう": "走吧", "みたいに": "像…一样", "だから": "所以", "なげたり": "扔（列举）",
    "しちゃ": "做了（ちゃ）", "だめ": "不行", "なって": "变得", "きた": "来了",
    "かえろう": "回去吧", "とおれる": "能通过", "なげられる": "能扔", "かな": "…吧",
    "まわろう": "转吧", "まわっちゃった": "转晕了", "つくろう": "做吧", "おわり": "结束",
    "さあ": "来吧", "ちょっと": "稍微", "ゆっくり": "慢慢地", "ぐるぐる": "转圈",
    "とおくまで": "到远处", "みんなで": "大家一起", "なかよく": "友好地", "つなぐ": "牵、连接",
    "おいしかった": "好吃（过去）", "ごちそうさま": "多谢款待", "いただきます": "我开动了",
    "おはよう": "早上好", "おひさま": "太阳公公", "あさごはん": "早饭", "ごめんなさい": "对不起",
    "ありがとう": "谢谢", "こんにちは": "你好", "さようなら": "再见", "またね": "下次见",
    "おかえりなさい": "你回来啦", "ただいま": "我回来了", "おやすみなさい": "晚安",
    "おつきさま": "月亮", "あいさつ": "打招呼", "いってきます": "我出门了",
    "かしてあげる": "借给你", "はい": "好、是的", "どうぞ": "请", "ダンプカーで": "用翻斗车",
    "ダンプカー": "翻斗车", "すなを": "把沙子", "ざざー": "沙沙（倒沙声）", "トンネル": "隧道",
    "わんちゃん": "小狗", "すな": "沙子", "おやま": "小山", "こうえん": "公园", "すなば": "沙坑",
    # content words
    "ぬいぐるみ": "毛绒玩具", "ボール": "球", "はな": "花", "キャンデー": "糖果",
    "つみき": "积木", "リボン": "蝴蝶结、丝带", "じどうしゃ": "汽车", "カップ": "杯子",
    "いちご": "草莓", "いぬ": "狗", "いろ": "颜色", "あか": "红色", "あお": "蓝色",
    "あかい": "红色的", "にんじん": "胡萝卜", "あおい": "蓝色的", "てぶくろ": "手套",
    "ぼうし": "帽子", "きいろ": "黄色", "みどり": "绿色", "きいろい": "黄色的",
    "はちみつ": "蜂蜜", "みどりの": "绿色的", "もみのき": "冷杉树", "ちゃいろ": "棕色",
    "オレンジ": "橙色、橙子", "ともだち": "朋友", "バニー": "兔子（Bunny）", "セーター": "毛衣",
    "ピンク": "粉色", "むらさき": "紫色", "はなたば": "花束", "ぶどう": "葡萄", "グレー": "灰色",
    "くろ": "黑色", "ねずみくん": "小老鼠", "くろい": "黑色的", "ながぐつ": "长靴",
    "みんな": "大家", "かくしてしまう": "藏起来", "しろ": "白色", "よ〜い": "预备",
    "どん": "咚（起跑声）", "それいけ": "冲啊", "ぴゅんぴゅん": "嗖嗖（跑跳声）", "はしる": "跑",
    "あるく": "走", "のぼる": "爬、上", "まって": "等等", "かいだん": "楼梯",
    "トントン": "咚咚（敲击声）", "うさぎさん": "兔子", "ぴょん": "蹦", "おりる": "下来",
    "なげる": "扔", "まわる": "转、旋转", "すわる": "坐", "たつ": "站", "め": "眼睛",
    "おやすみ": "休息、晚安", "て": "手", "ぼく": "我（男孩）", "ちっちゃい": "小小的",
    "テディ": "泰迪（小熊）", "サンタさん": "圣诞老人",
    # English / katakana glosses
    "APPLE": "苹果", "BOX": "盒子", "CAKE": "蛋糕", "EGG": "鸡蛋", "DOG": "狗",
    "FLOWER": "花", "HAT": "帽子", "ICE": "冰", "CREAM": "奶油", "ICECREAM": "冰淇淋",
    "KEY": "钥匙", "LION": "狮子", "JAM": "果酱", "NUT": "坚果", "ORANGE": "橙子",
    "MOON": "月亮", "PENGUIN": "企鹅", "RIBBON": "丝带", "SANTA": "圣诞老人",
    "CLAUS": "圣诞老人", "SANTACLAUS": "圣诞老人", "QUILT": "被子", "WREATH": "花环",
    "X'MAS": "圣诞节", "ZEBRA": "斑马", "りんご": "苹果", "はこ": "盒子", "けーき": "蛋糕",
    "たまご": "鸡蛋", "かぎ": "钥匙", "ライオン": "狮子", "ジャム": "果酱", "きのみ": "果实、坚果",
    "みかん": "橘子", "つき": "月亮", "ペンギン": "企鹅", "キルト": "被子", "リース": "花环",
    "クリスマス": "圣诞节", "しまうま": "斑马", "アイスクリーム": "冰淇淋",
}
READINGS = {
    "APPLE": "あっぷる", "BOX": "ぼっくす", "CAKE": "けーき", "EGG": "えっぐ",
    "DOG": "どっぐ", "FLOWER": "ふらわー", "HAT": "はっと", "ICECREAM": "あいすくりーむ",
    "KEY": "きー", "LION": "らいおん", "JAM": "じゃむ", "NUT": "なっと",
    "ORANGE": "おれんじ", "MOON": "むーん", "PENGUIN": "ぺんぎん", "RIBBON": "りぼん",
    "SANTA": "さんた", "CLAUS": "くろーす", "SANTACLAUS": "さんたくろーす",
    "QUILT": "きると", "WREATH": "りーす", "X'MAS": "くりすます", "ZEBRA": "ぜぶら",
    "1": "いち", "2": "に", "3": "さん", "4": "よん", "5": "ご", "6": "ろく",
    "7": "なな", "8": "はち", "9": "きゅう", "10": "じゅう",
}
NUM_MEANING = {"1": "一", "2": "二", "3": "三", "4": "四", "5": "五",
               "6": "六", "7": "七", "8": "八", "9": "九", "10": "十"}

def center_in(h, r):
    cx = h["x"] + h["w"] / 2
    cy = h["y"] + h["h"] / 2
    x, y, w, ht = r
    return x <= cx <= x + w and y <= cy <= y + ht

def main():
    data = json.load(open(DRAFT, encoding="utf-8"))
    pages = {("%s" % p["book_id"], p["page_no"]): p for p in data["pages"]}

    # apply removals/replacements
    for key, p in pages.items():
        book, page = key
        hs = []
        for h in p["hotspots"]:
            s = h["surface"]
            if s in DROP_SURFACES.get(key, set()):
                continue
            if any(center_in(h, r) for r in DROP_REGIONS.get(key, [])):
                continue
            if s in REPLACE.get(key, {}):
                s = REPLACE[key][s]
                h["surface"] = s
            hs.append(h)
        p["hotspots"] = hs

    # add manual lines via pibotoken line mode
    line_in = {"pages": []}
    for (book, page), lines in ADD_LINES.items():
        line_in["pages"].append({
            "book_id": book, "page_no": page, "px": 1, "py": 1,
            "lines": [{"text": text, "words": [], "box": {"t": "", "x": box[0], "y": box[1],
                                                           "w": box[2], "h": box[3]}}
                      for text, box in lines],
        })
    if line_in["pages"]:
        r = subprocess.run([TOK], input=json.dumps(line_in, ensure_ascii=False), text=True,
                           capture_output=True, encoding="utf-8")
        if r.returncode != 0:
            raise SystemExit(r.stderr)
        added = json.loads(r.stdout)
        for p in added["pages"]:
            key = (p["book_id"], p["page_no"])
            pages[key]["hotspots"].extend(p["hotspots"])

    # global noise filter + remove duplicate/overlapping identical hotspots
    for key, p in pages.items():
        book, page = key
        out = []
        for h in p["hotspots"]:
            s = h["surface"].strip()
            if not s:
                continue
            if GARBAGE_RE.match(s):
                if s in KEEP_LATIN or s in NUM_MEANING:
                    pass
                else:
                    continue
            if any(ch in GARBAGE_KANJI for ch in s):
                continue
            if h["w"] * h["h"] > 0.06:  # 整块艺术字/误框
                continue
            if s in ("", "・", "/", "、", "。", "!", "?"):
                continue
            h["surface"] = s
            out.append(h)
        # 同一页同一词同一位置附近去重
        dedup = []
        for h in out:
            dup = False
            for o in dedup:
                if o["surface"] == h["surface"] and abs(o["x"] - h["x"]) < 0.02 and abs(o["y"] - h["y"]) < 0.02:
                    dup = True
                    break
            if not dup:
                dedup.append(h)
        p["hotspots"] = dedup

    # meanings / readings
    missing = set()
    for key, p in pages.items():
        for h in p["hotspots"]:
            s = h["surface"]
            if s in MEANINGS:
                h["meaning"] = MEANINGS[s]
            elif s in NUM_MEANING:
                h["meaning"] = NUM_MEANING[s]
            else:
                h["meaning"] = ""
                missing.add(s)
            if not h.get("reading") and s in READINGS:
                h["reading"] = READINGS[s]
            if s in NUM_MEANING:
                h["reading"] = READINGS.get(s, "")
            h.setdefault("reading", "")
            h.setdefault("pos", "")

    json.dump({"pages": list(pages.values())}, open(OUT, "w", encoding="utf-8"),
              ensure_ascii=False, indent=1)
    print("missing meanings:", sorted(missing))
    print("pages:", len(pages), "hotspots:", sum(len(p["hotspots"]) for p in pages.values()))

if __name__ == "__main__":
    main()
