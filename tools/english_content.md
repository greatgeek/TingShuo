# 英语配套素材

当前三课使用听说原创对话和已有美式合成语音。语法讲解、题目按剑桥系列的知识点重新编写。未收录教材扫描件、原版录音或商业影视片段。

## 课程与素材的对应方式

- 课程从 `backend/internal/english/courses.json` 读取。已发布课程的 ID、句号和词条顺序对应用户历史记录。扩展时新增 ID，勿重排旧内容。新内容要同时补充词形、语法和题目，卡片编号也应保持稳定。
- `web/english/audio` 中的 MP3 采用课程 ID 加 `-s序号`（台词）、`-w序号`（词组）或 `-x序号`（例句），均从 0 开始。改动旧音频时同步更新 en-cache.js 的缓存版本。
- `films/index.json` 为影片列表。course 对应课程 ID，src 指向同目录的 MP4，edges 依序填写每句起点和全片终点，单位秒。影视本和刷视频共用。示例为两人交替对话，字幕取自课程文本。接入不同情节应先增加对应课程、译文和时间轴。
- `podcasts/index.json` 按课程 ID 索引。src 指向 MP3，sections 是盲听、词句跟读和复听的起点。tracks 各项含素材 key 与秒数 start。单独换录音需校准这两组时间。
- `stories/index.json` 按课程 ID 设置 title 和 pages，每句一页。每页可填 image 如 `/english/stories/weak-01.webp`，可选 PNG、JPG、WebP。未提供图时用 symbol 和本地场景绘制。点读采用原句音轨，单词优先用内置语音，其余依赖设备美式朗读。
- 单词小剧场由 en-stage.js 与 en-art.js 在本机绘制，按词条、例句、原句播放。新增情景时应补绘背景或提供相应授权插画。

## 本地检查

在仓库根目录运行 `node --test web/tests/english-content.test.js` 检查关联，再在预览服务启动后运行 `python -B tests/e2e/english_plus.py`。使用 `python -B tools/english_films.py` 和 `python -B tools/english_podcasts.py` 会重新生成并覆盖示例包。需 FFmpeg、ffprobe，短片另需 Playwright 和 Chrome，可设 CHROME_EXE。

接入其他素材前，核对授权范围、可发布版本、台词与时间轴或绘本页码。私人教材文件和内部路径不进入公开静态目录。
