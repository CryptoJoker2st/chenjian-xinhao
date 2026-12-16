# 《晨间信号》项目交接说明（给 Antigravity / 后续维护者）

## 项目目标

这是一个独立运行的中文日报播客网站。GitHub Actions 每天自动抓取新闻、生成双人对话稿、合成音频并部署 GitHub Pages；维护者的电脑不需要开机，Antigravity 也不需要每天临场生成。

- 仓库：`CryptoJoker2st/chenjian-xinhao`
- 网站：https://cryptojoker2st.github.io/chenjian-xinhao/
- 每日运行：08:47（Asia/Taipei）
- 主持人：陈默（男，讲解）、林清（女，提问/追问）（维护者于 2026-12-16 确认）

## 当前流水线

```text
GitHub Actions (.github/workflows/daily.yml)
  -> scripts/generate_episode.py
  -> RSS 抓取与去重（对照最近 3 期）
  -> Gemini 免费层选 6 条并写双人稿
  -> F5-TTS 以陈默/林清参考干声逐句合成
  -> ffmpeg 拼接 MP3 并计算时间戳
  -> 更新 site/data/episodes.json 与 site/audio/YYYY-MM-DD.mp3
  -> 提交回仓库
  -> 同一工作流部署 site/ 到 GitHub Pages
```

`.github/workflows/pages.yml` 只在网站代码推送到 `main` 后部署；每日生成工作流会自己部署，因为用 `GITHUB_TOKEN` 提交的数据不一定触发另一个 push 工作流。

## 视觉基准（不要再改成简化版）

独立站已于 2026-12-15 按 Muse 旧版《晨间信号》还原：暖纸底 `#f6f1e7`、卡片 `#fffdf8`、信号橙 `#e85d10`、墨色 `#191512`；左侧方形封面、黑＋橙粗黑体标题、等宽数字统计；最新一期左右分栏，右栏同步文字稿（陈默橙、林清绿 `#2f7d5b`）；往期为橙色方形播放钮行；包含主持人插画、关于/FAQ、深色模式和吸底自定义播放条。封面与主持人图在 `site/assets/`。维护时保持这套视觉，不要换回衬线大标题、橙蓝渐变、单字头像或原生播放器外观。

## 关键文件

- `scripts/generate_episode.py`：生成主脚本；含 RSS、Gemini、校验、TTS、拼接、数据写入。
- `site/index.html`、`site/styles.css`、`site/app.js`：静态网站。
- `site/data/episodes.json`：节目数据库；新一期追加/更新在这里。
- `site/audio/`：当前音频存储位置。
- `.github/workflows/daily.yml`：每日生成与部署。
- `.github/workflows/pages.yml`：网站代码推送后的部署。
- `README.md`：面向人的部署说明。

## 模型与密钥

- 写稿模型：Gemini 免费层，默认 `gemini-3.5-flash-lite`。
- GitHub Secret：`GEMINI_API_KEY`。不要把真实 Key 写进代码、README、日志或聊天。
- 可选 Variable：`GEMINI_MODEL`。注意 GitHub 未设置 Variable 时会传入空字符串，脚本必须保留“空值回退默认模型”的逻辑。
- Gemini 项目曾因绑定预付费账单返回 HTTP 402；维护者已停用该项目计费并成功用免费层生成。不要擅自重新绑定计费或充值。

## 当前声音（独立站正在使用）

当前独立站使用本地 F5-TTS，以已保存的陈默/林清参考干声逐句合成（维护者于 2026-12-16 确认这套主持人与声线是她改的，并要求继续使用）：

- 陈默：speaker=`male`，沉稳理性男声。
- 林清：speaker=`female`，清冷敏锐女声。
- 不要改回飞雨/小月或 edge-tts，除非维护者明确要求。

## Muse 旧版声音背景（历史，已被陈默/林清取代）

Muse 旧版曾用 Fish Audio 免费模型 `s2.1-pro-free`，以参考音频做即时克隆、逐句合成：

- 飞雨（旧名阿澈）：维护者提供并授权的男性参考音频仍在 Muse 的私有工作区，未放入这个公开仓库。
- 小月（旧名小满）：早期女性参考音频后来被确认是已拒绝的「嘉岚3.0」克隆声线来源，不能继续使用；替代女声尚未选定。
- 不要使用韩立、银月等配音演员克隆模型，也不要使用「嘉岚3.0」。
- Fish 账号曾因 API 余额不足不能用付费声音设计；维护者明确要求免费方案。
- Fish Key 当时缺少 `models:write` 权限，没有创建持久声线模型；旧方案每次请求都要带参考音频。

因此，不能只改一个声音名字就恢复旧声线。若要迁移旧声线，必须先完成：

1. 维护者选定并授权新的小月参考音频；
2. 把飞雨、小月参考音频放在私有存储中，绝不能提交到这个公开仓库；
3. 在 GitHub Secrets 中配置 `FISH_API_KEY`；
4. 让 Actions 安全下载参考音频，或改用有权限的持久 Fish 声线模型；
5. 修改 `scripts/generate_episode.py` 的 TTS 层，逐句调用 Fish、拼接并重算时间戳；
6. 先生成小样给维护者实际试听确认，不能只凭后端时长或配置宣称声音已更换。

在完成以上步骤前，保持 edge-tts 默认声音，不要假装已经恢复旧声线。

## 内容规则

- 每期恰好 6 条话题，覆盖 AI、科技与自我成长。
- 对照最近 3 期话题去重。
- 文字稿 20–28 句为目标范围，脚本校验允许 16–44 句。
- speaker 只能是 `male`（陈默）或 `female`（林清），两人都要出现。
- 开头由陈默自称陈默，林清随后自称林清；结尾两人道别。
- 不编造候选材料之外的数字、日期、人物原话或结论；不确定就明确说不确定。
- 口语化、短句、适合 TTS；英文产品名可保留，数字尽量写成中文读法。

## 本地检查

```bash
python3 scripts/generate_episode.py --self-test
python3 -m py_compile scripts/generate_episode.py
node --check site/app.js
```

真实生成需要环境变量 `GEMINI_API_KEY`，并需要 `ffmpeg` 与 `requirements.txt` 中的依赖。不要在没有确认时用 `--force` 覆盖当天已经上线的一期。

## 维护边界

- Antigravity 负责维护代码；GitHub Actions 负责每天准时运行。不要把每日生成改成依赖维护者电脑开机或 Antigravity 本地 Automation。
- Muse 里旧的每日生成和自动换声都已停用，只保留这个独立站。
- 修改 `.github/workflows/*.yml` 需要有 workflow 权限的账号；普通连接器可能无法写入，届时让维护者在 GitHub 网页手动上传。
- 不要提交 `.env`、API Key、参考音频或任何私人资料到公开仓库。
- 改完后至少运行自检；涉及生成链路时，在 GitHub Actions 手动运行一次并核对网站、音频、文字稿和时间戳。
