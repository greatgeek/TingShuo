"""Merge adjacent OCR fragments on the same line when the combined word is known."""
import json, sys, os
sys.path.insert(0, os.path.dirname(__file__))
import curate

SRC = os.path.join(os.path.dirname(__file__), "out/hotspots_curated.json")
OUT = os.path.join(os.path.dirname(__file__), "out/hotspots_final.json")

# extra compounds whose pieces may be split by OCR/furigana
COMPOUNDS = {
    "つみき": "积木", "いただきます": "我开动了", "おいしかった": "好吃（过去）",
    "くらくなって": "变暗了", "きらいだから": "因为讨厌", "ねずみくん": "小老鼠",
    "はなたば": "花束", "むらさき": "紫色", "もみのき": "冷杉树", "かくしてしまう": "藏起来",
    "みたいに": "像…一样", "なげられる": "能扔", "まわっちゃった": "转晕了",
    "まわろう": "转吧", "つくろう": "做吧", "かえろう": "回去吧", "とおくまで": "到远处",
    "いこう": "走吧", "ちゃいろ": "棕色", "のぼる": "爬、上", "おつきさま": "月亮",
    "わんちゃん": "小狗", "バニー": "兔子（Bunny）", "サンタさん": "圣诞老人",
    "トンネル": "隧道", "ざざー": "沙沙（倒沙声）", "ダンプカーで": "用翻斗车",
    "ありがとう": "谢谢", "おはよう": "早上好", "おやすみなさい": "晚安",
    "おかえりなさい": "你回来啦", "こんにちは": "你好", "いってきます": "我出门了",
    "かしてあげるね": "借给你哦", "どうぞ": "请", "さようなら": "再见", "またね": "下次见",
    "おひさま": "太阳公公", "あさごはん": "早饭", "ごめんなさい": "对不起",
    "ごちそうさま": "多谢款待", "しゃだめだよ": "不行的哦", "なげたり": "扔（列举）",
    "はしる": "跑", "あるく": "走", "すわる": "坐", "たつ": "站", "まわる": "转、旋转",
    "なげる": "扔", "おりる": "下来", "ぴょん": "蹦", "それいけ": "冲啊",
    "ぴゅんぴゅん": "嗖嗖（跑跳声）", "よ〜い": "预备", "かくしてしまう": "藏起来",
    "おやま": "小山", "つくろう": "做吧", "すなば": "沙坑", "こうえん": "公园",
    "いちご": "草莓", "ぬいぐるみ": "毛绒玩具", "キャンデー": "糖果", "じどうしゃ": "汽车",
    "リボン": "蝴蝶结、丝带", "つみき": "积木", "カップ": "杯子", "いぬ": "狗",
}

def merge_box(a, b):
    x0 = min(a["x"], b["x"]); y0 = min(a["y"], b["y"])
    x1 = max(a["x"] + a["w"], b["x"] + b["w"]); y1 = max(a["y"] + a["h"], b["y"] + b["h"])
    return x0, y0, x1 - x0, y1 - y0

def main():
    data = json.load(open(SRC, encoding="utf-8"))
    for p in data["pages"]:
        hs = p["hotspots"]
        changed = True
        while changed:
            changed = False
            hs.sort(key=lambda h: (round(h["y"], 3), h["x"]))
            for i in range(len(hs) - 1):
                a, b = hs[i], hs[i + 1]
                if abs((a["y"] + a["h"] / 2) - (b["y"] + b["h"] / 2)) > 0.025:
                    continue
                gap = b["x"] - (a["x"] + a["w"])
                if gap > 0.025:
                    continue
                comb = a["surface"] + b["surface"]
                meaning = curate.MEANINGS.get(comb) or COMPOUNDS.get(comb)
                if not meaning:
                    continue
                x, y, w, ht = merge_box(a, b)
                a.update({"surface": comb, "meaning": meaning, "x": x, "y": y, "w": w, "h": ht,
                          "reading": curate.READINGS.get(comb, "")})
                hs.pop(i + 1)
                changed = True
                break
        p["hotspots"] = hs

    # final meaning fill and drop hopeless single-kana noise
    allowed_single = set("がをはのにでともねよかなてただかへや")
    missing = set()
    for p in data["pages"]:
        out = []
        for h in p["hotspots"]:
            s = h["surface"]
            if s in curate.MEANINGS:
                h["meaning"] = curate.MEANINGS[s]
            elif s in curate.NUM_MEANING:
                h["meaning"] = curate.NUM_MEANING[s]
            elif s in COMPOUNDS:
                h["meaning"] = COMPOUNDS[s]
            elif s in curate.READINGS and s in ("1","2","3","4","5","6","7","8","9","10"):
                h["meaning"] = curate.NUM_MEANING.get(s, "")
            else:
                h["meaning"] = h.get("meaning") or ""
                if not h["meaning"]:
                    missing.add(s)
                    if len(s) == 1 and s not in allowed_single:
                        continue
            if h["meaning"]:
                out.append(h)
        p["hotspots"] = out
    json.dump(data, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print("missing:", sorted(missing))
    print("hotspots:", sum(len(p["hotspots"]) for p in data["pages"]))

if __name__ == "__main__":
    main()
