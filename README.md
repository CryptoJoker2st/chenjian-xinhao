# 晨间信号 · 每日自动更新版

这是一个可以独立运行的播客项目：

```text
GitHub Actions 每天 08:47（Asia/Taipei）启动
  → 抓取 RSS 新闻
  → 对照最近 3 期话题去重
  → Gemini 选 6 条并写飞雨 / 小月双人稿
  → edge-tts 双人合成
  → ffmpeg 拼接 MP3 并生成时间戳
  → 上传 Cloudflare R2（可选）或保存到 site/audio/
  → 更新 site/data/episodes.json 并提交回仓库
  → 同一个工作流把 site/ 部署到 GitHub Pages
```

Antigravity 在这套方案里负责开发和维护代码；真正每天准时运行的是 GitHub Actions，所以你的电脑关机也不会影响更新。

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
FEIYU_VOICE=zh-CN-YunxiNeural
XIAOYUE_VOICE=zh-CN-XiaoxiaoNeural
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

成功后应看到：

- 仓库新增一条 `Add daily episode YYYY-MM-DD` 提交；
- `site/data/episodes.json` 出现今天这一期；
- GitHub Pages 自动部署；
- 网站能播放音频，文字稿时间戳可点击跳转。

之后每天 Asia/Taipei 08:47 会自动运行。GitHub 的定时任务在高负载时可能延迟几分钟。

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
      {"speaker": "xiaoyue", "text": "早上好，我是小月。", "startSec": 0.0},
      {"speaker": "feiyu", "text": "我是飞雨。", "startSec": 3.2}
    ],
    "audioUrl": "audio/2026-12-16.mp3",
    "durationSec": 257.6,
    "createdAt": "2026-12-16T08:47:00+08:00"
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

### 想换声音

修改仓库 Variables：

```text
FEIYU_VOICE=zh-CN-YunxiNeural
XIAOYUE_VOICE=zh-CN-XiaoxiaoNeural
```

也可以把 `scripts/generate_episode.py` 中的 TTS 部分替换成 Fish Audio 或其他语音 API；节目数据结构不用改。

### 想改更新时间

编辑 `.github/workflows/daily.yml` 中的 cron。例如每天 07:30：

```yaml
- cron: '30 7 * * *'
  timezone: 'Asia/Taipei'
```

## 用 Antigravity 维护

把项目文件夹在 Antigravity 中打开后，可以直接让它修改页面、新闻源、提示词或声音。每日运行仍由 GitHub Actions 负责。

如果使用 Google AI Pro / Ultra 的 Remote Agents，也可以让 Antigravity 每天运行：

```text
/automation 每天08:47（Asia/Taipei）运行 python scripts/generate_episode.py；
成功后提交并推送 site/data/episodes.json 和 site/audio；
如果今天这一期已经存在，不要重复生成；
失败时保留日志，不要发布不完整内容。
```

本地 Antigravity 自动化要求电脑保持开机；免费方案建议继续使用 GitHub Actions。
