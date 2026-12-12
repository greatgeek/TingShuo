# 听说 v0.10.18 本地回归

在仓库根目录执行。默认每次都从空库开始，不需要启动已有的 PostgreSQL、对象存储或业务进程。

```powershell
python tests/e2e/run.py
```

与 CI 相同的全量命令会另跑 Go、Node 和数据库集成测试。

```powershell
python tests/e2e/run.py --all
```

调试单项或启动供人工使用的临时环境。

```powershell
python tests/e2e/run.py test_review_response_lost test_slow_audio_leave
python tests/e2e/run.py --manual
```

人工模式会创建临时账号、两个练习目录和第5课素材，打印本地地址后等待回车。详见 [移动端与画中画检查表](MOBILE.md)。

## 环境

- Python 3.12+ 和 Python Playwright。缺少依赖时运行 `python -m pip install -r tests/e2e/requirements.txt`。
- Windows 默认使用已安装的 Google Chrome。脚本优先查找本机 `G:/TingShuo/go1.24/go/bin` 和 `G:/TingShuo/pgsql/bin`，其他安装位置可在 PATH 提供。Go 模块实际要求 1.26.0，旧版启动器需要可用的自动工具链。
- Linux 使用普通用户，PATH 中提供 Go、PostgreSQL 16 或更新版本的 `initdb`、`pg_ctl`、`createdb`、`psql`。运行 `python -m playwright install --with-deps --no-shell chromium` 安装完整 Chromium。测试使用新无头模式，要求支持 Document PiP。
- 全量检查另需 Node，CI 使用 24。首次安装依赖、下载 Go 工具链或模块可能需要网络。测试数据、LLM、TTS、媒体和对象存储均在本机。

## 隔离与失败处理

1. 脚本用随机密码和回环端口创建临时 PostgreSQL 集群，库名固定为 `audit_test`，匹配现有 Go 测试保护条件。它不接受外部 DSN。全量模式禁用 Go 测试缓存，解析 JSON 事件，要求指定包的 `TestLocalPostgres` 和 `TestAtomicRegistration` 都有通过记录。缺少数据库、缺测试或跳过都会失败。
2. 运行实际的 `cmd/migrate up`、`check`，逐项比对 1–44 版本。后续新增迁移时需同步更新预期。Go 进程从临时工作目录启动，只传测试配置。复制正式 web 静态文件，排除 media 和 tests，独立设置 MEDIA_DIR。
3. 编译 `cmd/server` 时使用 `-tags=e2e`。仅这个构建会将固定的 Azure 测试主机重定向到回环夹具，并限制默认 HTTP transport 的目标。MinIO 客户端单独配置本地 S3 端点。浏览器上下文拒绝跨源请求。常规构建不包含该文件，无生产开关。
4. 真实路由处理鉴权、生成任务、数据库写入、配音和音频读取。夹具只模拟所需的聊天协议、SSML 返回和 S3 操作。内存对象存储验证上传内容并提供读取，不验证签名、云端权限或完整 Range 语义。测试音是自行合成的 4 秒 440 Hz MP3，单声道 24 kHz、48 kbps，不测试语音质量。人工模式串联音频帧供长播。
5. 每个场景使用新浏览器上下文和注册账号。退出时关闭浏览器、Go 服务、夹具和临时集群，删除临时数据目录。请正常退出，直接强杀 Python 或断电可能绕过清理。
6. `tests/e2e/artifacts/<日期-时间>/` 在 Git 中忽略。查看 `results.log`、场景同名请求日志及失败 PNG，再查 `server.log`、`upstream.log`、`migrate.log` 和 `postgres.log`。请求日志记相对时间、方法、路径、状态、请求失败及控制台错误，省略请求头和请求体。启动失败时仅能保留已启动组件的日志。CI 失败时上传诊断文件，保留 7 天。

## 自动化覆盖

| 组别 | 场景数 | 检查点 |
| --- | ---: | --- |
| 登录与课程 | 1 | 注册、退出再登录、创建短语课、进入学习、刷新保持课程实体 |
| 生成 | 4 | 运行中刷新、后退再取已完成任务、模型缺字段后重新生成、轮询 503 后重试。检查仅一份短语材料 |
| 句子与背词 | 3 | 提交前网络失败，句子和单词分别在提交成功后丢响应，跨过两秒窗口再试，核对幂等键、排期或错次，错词练习不重复计分 |
| 生词本与训练场 | 2 | 目录单词测验和四题听辨，核对提交、返回、刷新与落库 |
| 导航 | 2 | 课程和目录分别经过首页往返，检查前进后退恢复原实体及对应内容 |
| 媒体 | 7 | 热缓存、慢音频切屏、全播控制、三种播放器的 Document PiP、无 PiP 时降级 |

GitHub Actions 的 `Quality` 工作流执行完整套件，单作业限时 10 分钟。没有针对失败场景的自动重跑。手机系统策略、长播、实际声音和系统浮窗交互需要人工验收。
