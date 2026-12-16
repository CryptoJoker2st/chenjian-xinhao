# 晨间信号 · 每日自动更新版

这是一个可以独立运行的播客项目：

```text
GitHub Actions 每天 04:17（UTC+8）开始准备
  → 抓取 RSS 新闻
  → 对照最近 3 期话题去重
  → Gemini 选 6 条并写陈默 / 林清双人稿
  → F5-TTS 使用两位主持人的原参考声线，分四组并行合成
  → ffmpeg 拼接 MP3 并生成时间戳
  → 上传 Cloudflare R2（可选）或保存到 site/audio/
  → 更新 site/data/episodes.json 和 site/feed.xml，校验通过后提交
  → 同一个工作流把 site/ 部署到 GitHub Pages
```

首页依据 `publishAt` 在北京时间 08:00 切换。GitHub Actions 在云端运行，电脑关机不影响更新。音频、节目数据和 RSS 会提前部署，部分订阅客户端可能在标注的发布时间前显示新一期。

## 一次性部署

### 1. 创建 GitHub 仓库并推送

把整个项目推送到 GitHub 的默认分支。定时工作流必须位于默认分支的 `.github/workflows/daily.yml`。

### 2. 配置 Gemini API Key

在 GitHub 仓库中打开：

`Settings → Secrets and variables → Actions → New repository secret`

新增：

```text
GEMINI_API_KEY=你的 Gemini API Key
```

不要把 API Key 写进代码，也不要提交 `.env`。

可选的仓库 Variables：

```text
GEMINI_MODEL=gemini-3.5-flash-lite
NEWS_FEEDS=名称|RSS地址;名称|RSS地址
```

### 3. 启用 GitHub Pages

在仓库中打开 `Settings → Pages`，把 **Build and deployment → Source** 选为 **GitHub Actions**。

项目包含两个工作流：

- `.github/workflows/pages.yml`：网站代码推送到 `main` 后部署；
- `.github/workflows/daily.yml`：每天生成新一期、提交数据，并直接部署更新后的网站。

也可以改用 Cloudflare Pages 连接仓库，输出目录填 `site`；但不要同时把两个平台都当作正式站维护。

### 4. 音频存放方式（二选一）

#### 方式 A：先不用 R2

什么都不用配置。MP3 会保存到 `site/audio/YYYY-MM-DD.mp3`，并随网站一起发布。适合先跑通；缺点是节目多了以后 Git 仓库会变大。

#### 方式 B：使用 Cloudflare R2（推荐长期使用）

创建 R2 bucket，并为它开启公开访问域名或绑定自定义域名。然后配置：

GitHub Secrets：

```text
CLOUDFLARE_ACCOUNT_ID
R2_ACCESS_KEY_ID
R2_SECRET_ACCESS_KEY
```

GitHub Variables：

```text
R2_BUCKET=你的 bucket 名
R2_PUBLIC_BASE_URL=https://你的公开域名
```

脚本检测到 R2 配置后，会把 MP3 上传到 `audio/YYYY-MM-DD.mp3`，`episodes.json` 中只保存公开 URL。

### 5. 手动试跑一次

在 GitHub 仓库打开：

`Actions → Daily podcast → Run workflow`

勾选「仅试音陈默和林清」可合成四句短对白。在该次运行的 Artifacts 中下载 `voice-preview`，保留三天。试音不会提交节目或部署网站。

正常发布请保持两个选项均未勾选。当天已发布且校验通过时会跳过。生成新一期成功后应看到：

- 仓库新增一条 `Add daily episode YYYY-MM-DD` 提交；
- `site/data/episodes.json` 出现今天这一期；
- GitHub Pages 自动部署；
- 网站能播放音频，文字稿时间戳可点击跳转。

北京时间 04:17 首次运行，05:17、06:17、07:17 和 07:47 检查并按需补跑。08:07、08:37 及当天晚些时候继续检查，最后一次计划在 23:23。GitHub 调度可能延迟。合成失败时只重试原声，必要时延后发布。

## 本地运行

需要 Python 3.11+ 和 ffmpeg。

```bash
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
# 编辑 .env，至少填 GEMINI_API_KEY

python scripts/generate_episode.py --self-test
python scripts/generate_episode.py --dry-run
python scripts/generate_episode.py
```

预览网站：

```bash
python -m http.server 8000 --directory site
```

然后打开 `http://localhost:8000`。

只想看示例数据、不调用外部服务：

```bash
python scripts/generate_episode.py --fixture --force
```

## 数据结构

`site/data/episodes.json` 是节目数组，最新一期排在最前：

```json
[
  {
    "id": "2026-12-16",
    "date": "2026-12-16",
    "title": "本期标题",
    "summary": "本期摘要",
    "topics": [
      {
        "title": "话题标题",
        "sourceName": "来源名",
        "sourceUrl": "https://example.com/news"
      }
    ],
    "transcript": [
      {"speaker": "male", "text": "这里是晨间信号，我是陈默。", "startSec": 0.0},
      {"speaker": "female", "text": "我是林清。", "startSec": 3.2}
    ],
    "audioUrl": "audio/2026-12-16.mp3",
    "durationSec": 257.6,
    "publishAt": "2026-12-16T08:00:00+08:00",
    "createdAt": "2026-12-16T05:12:00+08:00"
  }
]
```

## 常见问题

### Actions 成功了，但网站没更新

先看仓库里有没有新的 episode 提交；有提交再看 Actions 中 Daily podcast 的 Deploy to GitHub Pages 步骤，以及 Settings → Pages 的 Source 是否为 GitHub Actions。

### 提示缺少 GEMINI_API_KEY

确认 Secret 建在当前仓库的 Actions Secrets 中，名字完全一致。Variables 不能代替 Secret 保存密钥。

### 新闻候选不足或话题重复

在仓库 Variables 中设置 `NEWS_FEEDS` 增加 RSS 源，格式：

```text
名称|https://example.com/rss.xml;另一个名称|https://example.org/feed
```

### 合成失败时怎样排查

检查 `prepare` 和四个 `clone` 任务。各组共享同一份稿件，每段失败会按相同声线再试一次。全部成功后 `publish` 才会按原序拼接。缺少参考录音、对应文本或任一音频片段时都不会自动切换到普通配音。若仓库已有完整的新一期，线上检查未通过时会重新部署。

### 想改更新时间

`.github/workflows/daily.yml` 的 UTC cron 控制准备和补跑时间。调整首页发布时间时还需同步核对 `scripts/generate_episode.py` 的 `publishAt`、RSS 和 `site/js/app.js` 的 `watchRelease`。

## 用 Antigravity 维护

把项目文件夹在 Antigravity 中打开后，可以直接让它修改页面、新闻源、提示词或声音。每日运行仍由 GitHub Actions 负责。

