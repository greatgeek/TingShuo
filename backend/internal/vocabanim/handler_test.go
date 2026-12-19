package vocabanim

import (
	"encoding/json"
	"fmt"
	"maps"
	"math"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/greatgeek/TingShuo/backend/internal/review"
)

func TestManifest(t *testing.T) {
	good := `{"version":1,"episodes":[{"id":"ep","duration":60,"words":[{"key":"abc","surface":"写真","reading":"しゃしん"}]}]}`
	eps, err := parse([]byte(good))
	if err != nil || eps["ep"].find("abc").Surface != "写真" || eps["ep"].find("../abc").Key != "" {
		t.Fatal(err)
	}
	for _, s := range []string{"{}", `{"version":1,"episodes":[{"id":"../ep","duration":60,"words":[{"key":"abc","surface":"写真","reading":"しゃしん"}]}]}`, `{"version":1,"episodes":[{"id":"ep","duration":2,"words":[{},{}]}]}`} {
		if _, err := parse([]byte(s)); err == nil {
			t.Fatal(s)
		}
	}
}

func TestMatch(t *testing.T) {
	rows := []candidate{{surface: "サークル", reading: "circle"}, {surface: "ウェブサイト", reading: "website"}, {surface: "見る", reading: "みる"}, {surface: "見る", reading: "みる", meaning: "看见"}}
	for i, s := range []string{"サークル", "ウェブサイト"} {
		if match(word{Surface: s, Reading: s}, rows) != &rows[i] {
			t.Fatal(s)
		}
	}
	if match(word{Surface: "見る", Reading: "みる", Meaning: "看"}, rows) != &rows[3] || match(word{Surface: "花見"}, rows) != nil {
		t.Fatal("匹配错误")
	}
}

func TestGrade(t *testing.T) {
	for _, x := range []struct {
		r      string
		h      int
		want   string
		result review.Result
		hint   bool
	}{
		{"said", 0, "said", review.Pass, false},
		{"said", 1, "thought", review.Pass, true},
		{"thought", 0, "thought", review.Pass, true},
		{"forgot", 2, "forgot", review.Fail, false},
		{"watch_forgot", 0, "watch_forgot", review.Fail, false},
	} {
		if r, g, h := grade(x.r, x.h); r != x.want || g != x.result || h != x.hint {
			t.Fatal(x)
		}
	}
}

func TestDaily(t *testing.T) {
	for _, r := range []review.Result{review.Pass, review.Fail} {
		if !shouldApply(false, false, r) || shouldApply(true, false, r) != (r == review.Fail) || shouldApply(false, true, r) || shouldApply(true, true, r) {
			t.Fatal(r)
		}
	}
}

// 四类词表来自本地词库快照。空读音表示仅核对词面。
func expectedSurfaces(t *testing.T, count int, groups ...string) map[string]string {
	t.Helper()
	expected := map[string]string{}
	for _, group := range groups {
		for _, surface := range strings.Fields(group) {
			expected[surface] = ""
		}
	}
	if len(expected) != count {
		t.Fatalf("expected %d new words, got %d", count, len(expected))
	}
	return expected
}

func TestLesson5Bundle(t *testing.T) {
	expected := expectedSurfaces(t, 86,
		"あのう 李由加 さん 初めまして 中村絵里 こんにちは よろしく お願いします 新入生 はい 一年生 私 二年生 じゃ 先輩 おはようございます 皆 紹介します 中国 から 来ました どうぞ 方 ジョージ アメリカ人 経済 そう 三年生",             // 会话用单词
		"山田 中国人 日本人 学生 佐藤 会社員 イギリス人 いいえ 先生 どなた あの方 何 社員 社長 留学生 イタリア人 デザイナー 大学院 彼 彼女",                                                         // 语法解释用单词
		"東京 理工学部 僕 友達 法学部 韓国 何年生 後輩 韓国人 大学院生 彼氏 大学生 お母 銀行員 高校生 男の子 お兄 株式会社 東京大学 イタリア語 教師 公務員",                                                // 习题用单词
		"こんばんは 〜さん 〜さんです どなたですか はい、そうです はい、何ですか はじめまして 私は〜です 私は〜と申します 私は中国から来ました 私は経済学部の新入生です よろしくお願いします よろしくお願いいたします こちらこそ こちらは〜さんです そうですか", // 表达扩展用单词
	)
	checkLessonBundle(t, 5, 28, expected)
}

func TestLesson6Bundle(t *testing.T) {
	expected := expectedSurfaces(t, 67,
		"寮 部屋 階 ここ アパート 駅 近く 食堂 コンビニ 携帯番号",  // 会话用单词
		"お菓子 中 店 パン屋 お手洗い 清華大学 北京大学 教室 います", // 语法解释用单词
		"社員寮 新入社員 鍵 わかりました。 洗濯機 自動販売機 予約 パスポート ウイチャット 電話 パンフレット 名刺 お土産 おめでとうございます プレゼント イヤホン お茶 夜食 オフィス 研究室 右側 レストラン どうも", // 习题用单词
		"0 1 2 3 4 5 6 7 8 9 10 20 30 40 50 60 70 80 90 お疲れ様でした ゆっくり休んでください お休みなさい ありがとうございました ほんの気持ちです わざわざすみません",        // 表达扩展用单词
	)
	checkLessonBundle(t, 6, 23, expected)
}

func TestLesson7Bundle(t *testing.T) {
	expected := expectedSurfaces(t, 83,
		"昨日 お姉さん そっくり へえ 兄弟 兄 弟 スマホ 写真 人 お兄さん いつ まだ 小学生 いくつ 歳 家族 両親 祖父 そして 君 かわいい",              // 会话用单词
		"日本語 試験 研修生 誰 建物 パソコン 何人 アジア人 地震 一回 朝ご飯 課長 クラスメート 妻 家内 奥さん 夫 主人 妹 祖母 おじさん おばさん 息子 娘 お嬢", // 语法解释用单词
		"去年 大阪 雨 中学校 職員 サンドイッチ 以前 図書館 か月 本屋 先週 覚えます 医者 実家 上海 違います 一昨年 中学生 部長",                   // 习题用单词
		"1人 2人 1歳 8歳 10歳 18歳 20歳 10年前 今 おいくつですか ご家族 お父さん お母さん おじいさん おばあさん ご主人 いえ",               // 表达扩展用单词
	)
	checkLessonBundle(t, 7, 28, expected)
}

func TestLesson8Bundle(t *testing.T) {
	expected := map[string]string{
		// 会话用单词
		"ファーストフード店": "", "フードコート": "", "店員": "", "地下": "", "エスカレーター": "", "左側": "",
		"次": "", "お客様": "", "いらっしゃいませ": "", "チーズバーガー": "", "一つ": "", "ホットコーヒー": "",
		"かしこまりました": "", "サイズ(size)": "", "どう": "", "なさいます": "", "会計": "", "百": "",
		"十": "", "円": "", "レシート(receipt)": "", "お返し": "", "アップルパイ": "", "ポイントカード": "",
		"大丈夫": "", "アリペイ": "",
		// 语法解释用单词
		"水族館": "", "入場券": "", "セット": "", "ビール": "", "シャツ": "", "二人": "",
		"E メール": "", "エレベーター": "", "担当者": "", "休み": "", "最近": "", "千": "",
		"万": "", "億": "", "いくら": "", "本": "", "枚": "", "台": "",
		"ヨーグルト": "", "リボン": "", "ゴールド": "", "現金": "", "カード": "",
		// 习题用单词
		"辞書": "", "自転車": "", "手帳": "", "ハンドソープ": "", "奥": "", "棚": "",
		"フライドチキン": "", "カプチーノ": "", "連絡": "", "お皿": "", "コップ": "", "天ぷら": "",
		"鶏肉": "", "唐揚げ": "", "タオル": "", "セーター": "", "Ｔシャツ": "", "ケーキ": "",
		"花": "", "ストーブ": "",
		// 表达扩展用单词
		"六百": "", "八百": "", "八千": "", "一万": "", "一億": "", "〜円": "",
		"〜本": "", "一本": "", "〜つ": "", "〜個": "", "〜枚": "", "〜匹": "",
		"〜歳": "", "何歳": "", "明日": "", "〜をください": "", "〜をお願いします": "", "〜でお願いします": "",
		"お会計、お願いします": "", "〜円のお返しです": "", "わかりました": "", "大丈夫です": "",
	}
	if len(expected) != 91 {
		t.Fatalf("expected 91 new words, got %d", len(expected))
	}
	checkLessonBundle(t, 8, 31, expected)
}

func TestLesson9Bundle(t *testing.T) {
	expected := map[string]string{
		// 会话用单词
		"ちゃん": "", "スマホケース": "", "蟹座": "", "今年": "", "ラッキーカラー": "", "留学生活": "",
		"順調": "", "性格": "", "明るい": "", "おかげ": "", "いろいろ": "", "どういたしまして": "",
		"もしかして": "", "山羊座": "", "どうして": "", "とても": "", "真面目": "", "そんなに": "",
		"でも": "", "誕生日": "", "来月": "", "ええと": "", "土曜日": "", "パーティー": "",
		"本当": "", "しましょう": "",
		// 语法解释用单词
		"寒い": "", "映画": "", "面白い": "", "親切": "", "簡単": "", "いい": "",
		"象": "", "鼻": "", "長い": "", "富士山": "", "形": "", "天気": "",
		"難しい": "", "遅い": "", "アイスクリーム": "", "暑い": "", "雪": "", "すごい": "",
		"みんな": "", "洋服": "", "合格": "", "そんな": "", "こと": "", "後": "",
		// 习题用单词
		"来週": "", "好き": "", "優しい": "", "楽しい": "", "仕事": "", "新しい": "",
		"冬": "", "暖かい": "", "皆さん": "", "買い物": "", "便利": "", "歴史": "",
		"勉強": "", "きれい": "", "美味しい": "", "頭": "", "就職活動": "", "能力": "",
		"高い": "", "調子": "", "A 型": "", "几帳面": "", "システムエンジニア": "", "上手": "",
		"クリスマス": "",
		// 表达扩展用单词
		"よ": "", "ね": "", "ねえ": "", "〜さんのおかげです": "", "どうしてですか": "", "いえいえ": "",
		"いいですね": "", "何年": "", "何月": "", "何日": "", "何曜日": "", "月曜日": "",
		"火曜日": "", "水曜日": "", "木曜日": "", "金曜日": "", "日曜日": "", "4月": "",
		"1日": "", "20日": "",
	}
	if len(expected) != 95 {
		t.Fatalf("expected 95 new words, got %d", len(expected))
	}
	checkLessonBundle(t, 9, 32, expected)
}

func TestLesson10Bundle(t *testing.T) {
	expected := expectedSurfaces(t, 83,
		"約束 多い 全然 平日 昼間 ばらばら 羨ましい 遅く あら 大変 まあ なんとか 今度 ぜひ 一緒に 昼 以降 オッケー 時/じ 半 映画館 喫茶店 おしゃれ",                       // 会话用单词
		"子供 時/とき 豊か 家賃 主人公 背 魅力的 問題 複雑 かっこいい 授業 歌手 ライブツアー けっこう どんな 飲み物 ミルクティー コーラ 分 運動 彼女 料理 満点 早い",              // 语法解释用单词
		"先週 商店街 にぎやか 安い 暗い 狭い 色 仕事 アプリ デザイン 午後 会議 午前 夕方 食事 スカイツリー 旅行",                                            // 习题用单词
		"0時 4時 9時 11時 何時 10分 30分 3時半 何分 今日 お茶はどうですか 一緒にお茶をしましょうか そうしましょう ちょっと…… 今度はぜひ一緒に よかったですね まあ、なんとか うん ううん", // 表达扩展用单词
	)
	checkLessonBundle(t, 10, 28, expected)
}

func TestLesson11Bundle(t *testing.T) {
	expected := expectedSurfaces(t, 89,
		"電気屋 ほしい 得 性能 白い 重さ どれくらい キロ ちょっと 重い いかが 同じ 大きさ 点 くらい もっと 軽い マック 最新モデル いちばん ウィンドウズ ずっと 値段 少し メモリー ストレージ",                                                         // 会话用单词
		"町 ほら 小学校 記念写真 文法 さっき スーツケース 地下鉄 ない 車 もの お金 失礼 名前 メートル 中華料理 広い 長さ 大切 何番 ほど より ほう",                                                                                // 语法解释用单词
		"忙しい 週末 少ない 社会人 静か 外 環境 暇 バス 本棚 丈夫 春 フライパン 深さ センチ グレー 質 ソニー カメラ 小さい モニター バッテリー 容量",                                                                               // 习题用单词
		"重さはどれくらいですか 高さは何メートルですか 何メートル では こちら もっと安いパソコンはありませんか はい、こちらです では、こちらはいかがですか 来週はどうですか 来週はいかがですか こちらはどうでしょうか でしょうか 電話番号は何番ですか 電話番号は何番でしょうか だれですか どちら様 どちら様でしょうか", // 表达扩展用单词
	)
	checkLessonBundle(t, 11, 30, expected)
}

func TestLesson12Bundle(t *testing.T) {
	expected := expectedSurfaces(t, 72,
		"スラムダンク よく 横 訳 学習 漫画 特に 神奈川県 湘南 出身 大好き 舞台 バスケットボール サッカー テニス できます 実は キャプテン翼 王子様 さすが ファン",         // 会话用单词
		"下手 嫌い 得意 苦手 わかります 辛い 話 スポーツ クラス 寿司 運動会 中止 マスク 外出 必要 詳しい 冷たい テレビ 音 大変 非常に スピード 速い 忘年会 三つ星 サービス", // 语法解释用单词
		"運転 怖い ピアノ バイオリン 涼しい 商品 人気 桜 味 初めて ほうれん草 野菜 水泳 年末 晴れ 渋谷 カレー ビーフ ノート 講義 作文 ドイツ語",                 // 习题用单词
		"全然OKです お上手 お上手ですね", // 表达扩展用单词
	)
	checkLessonBundle(t, 12, 24, expected)
}

func TestLesson13Bundle(t *testing.T) {
	expected := expectedSurfaces(t, 70,
		"忘れ物 ご飯 朝 アルバイト 夜 部活 もう すぐ やばい 行ってきます 傘 玄関 細長い オレンジ色 今朝 行きます 遠い お借りします 行ってらっしゃい",       // 会话用单词
		"毎朝 帰ります 大阪 夜中 博物館 引き出し 重要 理由 何回 トレーニング 成績 発表 テスト 内容 今月 有名 研究所 時間 たこ焼き 火事 そろそろ",        // 语法解释用单词
		"テーブル 上 おかしい 夏休み ところ 海 デパート 買います 探します 質問 庭 後ろ トイレ ポスト 箱 ピザ 終電 コート 風 強い ネクタイ 一着 椅子 向こう", // 习题用单词
		"本当に 火事だ おいしいね はーい ただいま お帰りなさい", // 表达扩展用单词
	)
	checkLessonBundle(t, 13, 24, expected)
}

func TestLesson16Bundle(t *testing.T) {
	expected := map[string]string{
		"サークル": "サークル", "ウェブサイト": "ウェブサイト", "申し込み": "もうしこみ", "当選": "とうせん", "花見": "はなみ", "仲間": "なかま",
		"たち": "たち", "講演会": "こうえんかい", "参加": "さんか", "届く": "とどく", "始まる": "はじまる", "出発": "しゅっぱつ",
		"ところで": "ところで", "家": "うち", "何冊": "なんさつ", "サイン": "サイン", "歩く": "あるく", "相談": "そうだん",
		"散歩": "さんぽ", "音楽": "おんがく", "考える": "かんがえる",
		"パワーポイント": "パワーポイント", "議論": "ぎろん", "続く": "つづく",
		"日系企業": "にっけいきぎょう", "企業": "きぎょう", "社": "しゃ",
		"訪問": "ほうもん", "何度": "なんど", "大事": "だいじ",
		"タバコ": "タバコ", "止める": "やめる", "体": "からだ",
		"悪い": "わるい", "海外": "かいがい", "タオル": "タオル",
		"期末": "きまつ", "お腹": "おなか", "痛い": "いたい",
		"限": "げん", "結果": "けっか", "勝つ": "かつ",
		"スーパー": "スーパー", "林檎": "りんご", "アイス": "アイス",
		"ジュース": "ジュース", "顔色": "かおいろ", "財布": "さいふ",
		"頭": "あたま", "薬": "くすり", "病院": "びょういん",
		"患者": "かんじゃ", "残業": "ざんぎょう", "やっぱり": "やっぱり",
		"博物館": "はくぶつかん", "上野公園": "うえのこうえん", "体育館": "たいいくかん",
		"コンサート": "コンサート", "ドレス": "ドレス", "グッズ": "グッズ",
		"新幹線": "しんかんせん", "3時": "さんじ", "1時半": "いちじはん",
		"3限": "さんげん", "サマーセール": "サマーセール", "スパイダーマン(Spider-Man)": "スパイダーマン",
		"届ける": "とどける", "〜よね": "よね",
	}
	if len(expected) != 68 {
		t.Fatalf("expected 68 new words, got %d", len(expected))
	}
	checkLessonBundle(t, 16, 23, expected)
}

func checkLessonBundle(t *testing.T, lesson, count int, expected map[string]string) {
	t.Helper()
	root := "../../../web/vocab-animation"
	raw, err := os.ReadFile(filepath.Join(root, "index.json"))
	if os.IsNotExist(err) {
		t.Skip("web assets unavailable in backend-only checkout")
	}
	if err != nil {
		t.Fatal(err)
	}
	eps, err := parse(raw)
	if err != nil {
		t.Fatal(err)
	}
	var m struct {
		Version  int
		Episodes []struct {
			Lesson                   int `json:"lesson_no"`
			Number                   int `json:"episode_no"`
			ID, Video, Poster, Cover string
			Words                    []struct {
				Key, Surface, Reading, Role, Poster, Audio, Example string
				Source                                              string  `json:"source_lesson"`
				Story                                               string  `json:"story_clip"`
				Test                                                string  `json:"test_clip"`
				Start                                               float64 `json:"clip_start"`
				End                                                 float64 `json:"clip_end"`
			}
			Cues []struct {
				Start, End float64
				JP, Kana   string
				Tokens     []struct{ S, R string }
			}
		}
	}
	if err := json.Unmarshal(raw, &m); err != nil {
		t.Fatal(err)
	}
	check := func(name string) {
		if !filepath.IsLocal(name) || strings.Contains(name, ":") {
			t.Fatalf("invalid asset %q", name)
		}
		stat, err := os.Stat(filepath.Join(root, name))
		if err != nil || stat.IsDir() || stat.Size() == 0 {
			t.Fatalf("missing asset %s", name)
		}
	}
	if m.Version != 1 || len(eps) != 271 || len(eps) != len(m.Episodes) {
		t.Fatalf("unexpected manifest: version %d, %d episodes", m.Version, len(m.Episodes))
	}
	rawCounts, err := os.ReadFile(filepath.Join(root, "lessons.json"))
	if err != nil {
		t.Fatal(err)
	}
	var counts map[string]int
	if err := json.Unmarshal(rawCounts, &counts); err != nil {
		t.Fatal(err)
	}
	actual := map[string]int{}
	// parse 已校验全局 word key 唯一性。
	var totalWords, totalCues, batchWords, batchCues int
	last := 0
	for _, a := range m.Episodes {
		if a.Lesson < last || a.Lesson <= 0 {
			t.Fatalf("out of order: %s", a.ID)
		}
		last = a.Lesson
		totalWords += len(a.Words)
		totalCues += len(a.Cues)
		if a.Lesson == 6 || a.Lesson == 7 {
			batchWords += len(a.Words)
			batchCues += len(a.Cues)
		}
		actual[fmt.Sprint(a.Lesson)]++
	}
	if totalWords != 1355 || totalCues != 5420 || batchWords != 255 || batchCues != 1020 {
		t.Fatalf("manifest: %d words, %d cues; lessons 6+7: %d words, %d cues", totalWords, totalCues, batchWords, batchCues)
	}
	if !maps.Equal(counts, actual) || actual[fmt.Sprint(lesson)] != count {
		t.Fatalf("lessons.json %v, manifest %v, want %d episodes for lesson %d", counts, actual, count, lesson)
	}
	keys := map[string]bool{}
	number := 0

	for _, a := range m.Episodes {
		if a.Lesson != lesson {
			continue
		}
		number++
		if a.Number != number || a.ID != fmt.Sprintf("l%02d-ep%02d", lesson, number) {
			t.Fatalf("episode %d out of order: %s", number, a.ID)
		}
		length := eps[a.ID].Duration
		if length != 66.4 || len(a.Words) != 5 {
			t.Fatal(a.ID)
		}
		check(a.Video)
		check(a.Poster)
		check(a.Cover)
		roles := map[string]int{}
		var end float64
		seen := map[string]bool{}
		for j, w := range a.Words {
			if w.Surface == "" || seen[w.Surface] || keys[w.Key] || !strings.HasPrefix(w.Key, a.ID+"-") {
				t.Fatalf("%s: duplicate or invalid word %s (%s)", a.ID, w.Surface, w.Key)
			}
			seen[w.Surface], keys[w.Key] = true, true
			if w.Role == "new" {
				name := w.Surface
				// 第10课的「時」有两条词库记录，分别按读音核对。
				if lesson == 10 && w.Surface == "時" {
					wantKey := map[string]string{"じ": "l10-ep07-hour-ji", "とき": "l10-ep09-time-toki"}[w.Reading]
					if w.Key != wantKey {
						t.Fatalf("%s: unexpected key for 時 (%s): %s", a.ID, w.Reading, w.Key)
					}
					name += "/" + w.Reading
				}
				if reading, ok := expected[name]; !ok || (reading != "" && reading != w.Reading) || w.Source != fmt.Sprintf("第%d课", lesson) {
					t.Fatalf("%s: duplicate or invalid new word %s (%s)", a.ID, w.Surface, w.Reading)
				}
				delete(expected, name)
			}

			roles[w.Role]++
			if w.Start < end || w.End > length || math.Abs(w.Start-(3.2+12*float64(j))) > 1e-6 || math.Abs(w.End-w.Start-12) > 1e-6 || w.Story == w.Test {
				t.Fatal(w)
			}
			end = w.End
			check(w.Story)
			check(w.Test)
			check(w.Audio)
			check(w.Poster)
		}
		wantNew := 3
		switch {
		case lesson == 5 && a.Number == 1:
			wantNew = 5
		case lesson == 6 && a.Number == 23, lesson == 8 && a.Number == 31, lesson == 13 && a.Number == 24:
			wantNew = 1
		case lesson == 7 && a.Number == 28, lesson == 9 && a.Number == 32,
			lesson == 10 && a.Number == 28, lesson == 11 && a.Number == 30, lesson == 16 && a.Number == 23:
			wantNew = 2
		}
		if roles["new"] != wantNew || roles["review"] != 5-wantNew || len(a.Cues) != 20 {
			t.Fatal(a.ID)
		}
		end = 0
		for j, c := range a.Cues {
			w := a.Words[j/4]
			if c.Start < w.Start || c.End > w.End || c.JP == "" || (j%4 == 0 && c.JP != w.Example) || ((j%4 == 1 || j%4 == 2) && c.JP != w.Surface) || (j%4 == 3 && c.JP != a.Cues[j-3].JP) {
				t.Fatalf("%s: unexpected cue %d: %s", a.ID, j, c.JP)
			}

			var jp, kana string
			for _, tok := range c.Tokens {
				if tok.S == "" || tok.R == "" {
					t.Fatalf("%s: incomplete token in cue %d", a.ID, j)
				}
				jp += tok.S
				kana += tok.R
			}
			if c.Start < end || c.End <= c.Start || c.End > length || jp != c.JP || kana != c.Kana {
				t.Fatal(c)
			}
			end = c.End
		}
	}
	if len(keys) != count*5 {
		t.Fatalf("expected %d unique word keys, got %d", count*5, len(keys))
	}
	if len(expected) != 0 {
		t.Fatalf("missing new words: %v", expected)
	}
}
