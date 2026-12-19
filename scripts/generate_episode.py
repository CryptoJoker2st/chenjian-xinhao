#!/usr/bin/env python3
"""Generate one daily episode of 《晨间信号》.

Pipeline:
  RSS candidates -> Gemini selection/script -> F5-TTS -> ffmpeg concat
  -> optional Cloudflare R2 upload -> atomic episodes.json update

The script is intentionally deterministic around the model call: it validates
the model output, only accepts source links from the fetched candidates, and
publishes episodes.json only after audio generation/upload succeeds.
"""

from __future__ import annotations

import argparse
import asyncio
import difflib
import html
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
from dataclasses import asdict, dataclass
from datetime import datetime
from email.utils import format_datetime, parsedate_to_datetime
from pathlib import Path
from urllib.parse import urljoin
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]
SITE_DIR = ROOT / "site"
EPISODES_PATH = SITE_DIR / "data" / "episodes.json"
LOCAL_AUDIO_DIR = SITE_DIR / "audio"
TIMEZONE = ZoneInfo("Asia/Taipei")

DEFAULT_FEEDS = [
    ("OpenAI", "https://openai.com/news/rss.xml"),
    ("Google DeepMind", "https://deepmind.google/blog/rss.xml"),
    ("MIT Technology Review", "https://www.technologyreview.com/feed/"),
    ("TechCrunch", "https://techcrunch.com/feed/"),
    ("Ars Technica", "https://feeds.arstechnica.com/arstechnica/index"),
    ("Hacker News", "https://news.ycombinator.com/rss"),
]

SPEAKERS = {"male", "female"}
REF_VOICES_DIR = ROOT / "scripts" / "ref_voices"
EDGE_VOICE_ENV = {
    "male": ("MALE_EDGE_VOICE", "zh-CN-YunxiNeural"),
    "female": ("FEMALE_EDGE_VOICE", "zh-CN-XiaoxiaoNeural"),
}


@dataclass
class Candidate:
    title: str
    url: str
    source: str
    summary: str = ""
    published: str = ""


def load_dotenv() -> None:
    """Load a tiny local .env for manual runs; CI uses real secrets."""
    path = ROOT / ".env"
    if not path.exists():
        return
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


def clean_text(value: str | None, limit: int = 600) -> str:
    if not value:
        return ""
    text = re.sub(r"<[^>]+>", " ", html.unescape(value))
    text = re.sub(r"\s+", " ", text).strip()
    return text[:limit].rstrip()


def local_name(tag: str) -> str:
    return tag.rsplit("}", 1)[-1].lower()


def child_text(element: ET.Element, names: set[str]) -> str:
    for child in list(element):
        if local_name(child.tag) in names:
            if local_name(child.tag) == "link":
                href = child.attrib.get("href")
                if href:
                    return href.strip()
            if child.text:
                return child.text.strip()
    return ""


def parse_feed(xml_bytes: bytes, source: str) -> list[Candidate]:
    root = ET.fromstring(xml_bytes)
    items: list[Candidate] = []
    for element in root.iter():
        if local_name(element.tag) not in {"item", "entry"}:
            continue
        title = clean_text(child_text(element, {"title"}), 240)
        url = child_text(element, {"link", "guid", "id"}).strip()
        summary = clean_text(
            child_text(element, {"description", "summary", "content", "encoded"}),
            700,
        )
        published = clean_text(
            child_text(element, {"pubdate", "published", "updated", "date"}), 80
        )
        if title and url.startswith(("http://", "https://")):
            items.append(Candidate(title, url, source, summary, published))
    return items


def configured_feeds() -> list[tuple[str, str]]:
    raw = os.getenv("NEWS_FEEDS", "").strip()
    if not raw:
        return DEFAULT_FEEDS
    feeds: list[tuple[str, str]] = []
    for part in raw.split(";"):
        if "|" not in part:
            continue
        name, url = part.split("|", 1)
        if name.strip() and url.strip():
            feeds.append((name.strip(), url.strip()))
    return feeds or DEFAULT_FEEDS


def fetch_candidates() -> list[Candidate]:
    candidates: list[Candidate] = []
    errors: list[str] = []
    for source, url in configured_feeds():
        request = urllib.request.Request(
            url,
            headers={
                "User-Agent": "ChenjianXinhao/1.0 (+daily podcast generator)",
                "Accept": "application/rss+xml, application/atom+xml, application/xml, text/xml",
            },
        )
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                candidates.extend(parse_feed(response.read(), source)[:20])
        except Exception as exc:  # one broken feed should not kill the episode
            errors.append(f"{source}: {exc}")
    if errors:
        print("部分新闻源抓取失败：\n- " + "\n- ".join(errors), file=sys.stderr)
    if len(candidates) < 6:
        raise RuntimeError(f"可用新闻候选只有 {len(candidates)} 条，至少需要 6 条")
    return candidates


def normalize_title(title: str) -> str:
    return re.sub(r"[^0-9a-z\u4e00-\u9fff]+", "", title.lower())


def dedupe_candidates(
    candidates: list[Candidate], recent_topic_titles: list[str]
) -> list[Candidate]:
    seen_urls: set[str] = set()
    seen_titles: list[str] = []
    recent = [normalize_title(title) for title in recent_topic_titles]
    result: list[Candidate] = []

    for candidate in candidates:
        normalized = normalize_title(candidate.title)
        if not normalized or candidate.url in seen_urls:
            continue
        if any(
            difflib.SequenceMatcher(None, normalized, old).ratio() >= 0.78
            for old in seen_titles + recent
            if old
        ):
            continue
        seen_urls.add(candidate.url)
        seen_titles.append(normalized)
        result.append(candidate)
    if len(result) < 6:
        raise RuntimeError("去重后新闻候选不足 6 条，请增加 NEWS_FEEDS 新闻源")
    return result[:36]


def episode_date(item: dict) -> str:
    return item.get("date") or item.get("id", "")


def load_episodes() -> list[dict]:
    if not EPISODES_PATH.exists():
        return []
    data = json.loads(EPISODES_PATH.read_text(encoding="utf-8"))
    if isinstance(data, dict):
        data = data.get("episodes", [])
    if not isinstance(data, list):
        raise RuntimeError("site/data/episodes.json 格式不正确：应为数组")
    return sorted(data, key=episode_date, reverse=True)


def recent_topics(episodes: list[dict], count: int = 3) -> list[str]:
    titles: list[str] = []
    for episode in episodes[:count]:
        for topic in episode.get("topics", []):
            if topic.get("title"):
                titles.append(str(topic["title"]))
    return titles


def call_gemini(candidates: list[Candidate], recent: list[str], date: str) -> dict:
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("缺少 GEMINI_API_KEY。请在 GitHub Secrets 或本地 .env 中配置")
    model = os.getenv("GEMINI_MODEL", "").strip() or "gemini-3.5-flash-lite"
    weekday = "一二三四五六日"[datetime.fromisoformat(date).weekday()]
    candidate_json = json.dumps(
        [asdict(candidate) for candidate in candidates], ensure_ascii=False, indent=2
    )
    prompt = f"""
你是一位中文科技播客《晨间信号》的编辑。日期是 {date}，星期{weekday}。
主持人是陈默（speaker="male"，沉稳理性男声，拆解技术本质与工程逻辑）和林清（speaker="female"，清冷敏锐女声，追问现实影响与风险边界）。

请从下面候选新闻中选恰好 6 条，覆盖 AI、科技与自我成长。不要选择与最近 3 期话题重复的内容。
最近 3 期话题：{json.dumps(recent, ensure_ascii=False)}

候选新闻（sourceIndex 是数组下标，从 0 开始）：
{candidate_json}

只输出 JSON，不要 Markdown。结构必须是：
{{
  "title": "简洁的本期标题",
  "summary": "120到220字摘要",
  "topics": [
    {{"title": "中文话题标题", "sourceIndex": 0}}
  ],
  "transcript": [
    {{"speaker": "male", "text": "这里是晨间信号，我是陈默。"}},
    {{"speaker": "female", "text": "我是林清。"}}
  ]
}}

要求：
- topics 恰好 6 条，sourceIndex 不得重复，且只能引用候选新闻；
- transcript 20 到 28 句，总字数约 1000 到 1600 字，预计朗读 3.5 到 4.5 分钟；
- speaker 只能是 male 或 female，两人交替自然对谈，克制冷静、去新闻腔；
- 开头由陈默开场（“这里是晨间信号，我是陈默。”），林清随后接话（“我是林清。”）；结尾两人道别；
- 每条话题都要讲清发生了什么、为什么重要、与普通人有什么关系；
- 不编造候选材料之外的数字、日期、人物原话或结论；不确定的地方明确说不确定；
- 口语化，句子不要太长，适合 TTS 朗读；英文产品名可保留，数字尽量写成中文读法。
""".strip()

    payload = {
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": {
            "temperature": 0.65,
            "responseMimeType": "application/json",
        },
    }
    models_to_try: list[str] = []
    for m in [model, "gemini-4-hydrogen", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"]:
        if m and m not in models_to_try:
            models_to_try.append(m)

    import time
    last_exc: Exception | None = None
    result = None
    for candidate_model in models_to_try:
        url = (
            "https://generativelanguage.googleapis.com/v1beta/models/"
            f"{candidate_model}:generateContent"
        )
        for attempt in range(2):
            request = urllib.request.Request(
                url,
                data=json.dumps(payload).encode("utf-8"),
                headers={"Content-Type": "application/json", "x-goog-api-key": api_key},
                method="POST",
            )
            try:
                with urllib.request.urlopen(request, timeout=180) as response:
                    result = json.loads(response.read().decode("utf-8"))
                break
            except urllib.error.HTTPError as exc:
                detail = exc.read().decode("utf-8", errors="replace")[:1000]
                last_exc = RuntimeError(f"Gemini API ({candidate_model}) 调用失败（HTTP {exc.code}）：{detail}")
                if exc.code == 404:
                    break
                if exc.code in {429, 500, 502, 503, 504}:
                    print(f"[WARN] {candidate_model} HTTP {exc.code}, retrying/falling back...", file=sys.stderr)
                    time.sleep(4)
                    continue
                raise last_exc from exc
            except Exception as exc:
                last_exc = RuntimeError(f"Gemini API ({candidate_model}) 网络异常：{exc}")
                time.sleep(4)
        if result is not None:
            break
    if result is None:
        raise last_exc or RuntimeError("Gemini API 所有候选模型均调用失败")

    try:
        text = result["candidates"][0]["content"]["parts"][0]["text"]
    except (KeyError, IndexError, TypeError) as exc:
        raise RuntimeError(f"Gemini 返回结构异常：{json.dumps(result)[:1000]}") from exc
    text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text.strip())
    try:
        return json.loads(text)
    except json.JSONDecodeError as exc:
        raise RuntimeError("稿件 JSON 无效，重新生成") from exc


def split_long_turns(lines: list) -> list:
    """Split grouped sentences without rewriting words or changing speakers."""
    lines = list(lines)
    while len(lines) < 16:
        choices = []
        for i, line in enumerate(lines):
            if not isinstance(line, dict) or not isinstance(line.get("text"), str):
                continue
            text = line["text"].strip()
            for match in re.finditer(r"[。！？；]", text):
                cut = match.end()
                if cut < len(text) and text[cut] not in "”’」』":
                    choices.append((min(cut, len(text) - cut), i, cut))
        if not choices:
            break
        _, i, cut = max(choices)
        line = lines[i]
        text = line["text"].strip()
        lines[i:i + 1] = [{**line, "text": part} for part in (text[:cut], text[cut:])]
    return lines


def validate_draft(draft: dict, candidates: list[Candidate]) -> dict:
    if not isinstance(draft, dict):
        raise RuntimeError("模型输出不是 JSON 对象")
    title = clean_text(str(draft.get("title", "")), 120)
    summary = clean_text(str(draft.get("summary", "")), 500)
    topics_raw = draft.get("topics")
    transcript_raw = draft.get("transcript")
    if not title or not summary:
        raise RuntimeError("模型输出缺少 title 或 summary")
    if not isinstance(topics_raw, list) or len(topics_raw) != 6:
        raise RuntimeError("模型输出的 topics 必须恰好为 6 条")
    if isinstance(transcript_raw, list) and 2 <= len(transcript_raw) < 16:
        transcript_raw = split_long_turns(transcript_raw)
    if not isinstance(transcript_raw, list) or not 16 <= len(transcript_raw) <= 44:
        raise RuntimeError("模型输出的 transcript 应为 16 到 44 句")

    topics: list[dict] = []
    used_indexes: set[int] = set()
    for topic in topics_raw:
        if not isinstance(topic, dict):
            raise RuntimeError("topics 中存在非对象条目")
        index = topic.get("sourceIndex")
        if type(index) is not int or not 0 <= index < len(candidates):
            raise RuntimeError(f"无效的 sourceIndex：{index!r}")
        if index in used_indexes:
            raise RuntimeError(f"sourceIndex 重复：{index}")
        used_indexes.add(index)
        candidate = candidates[index]
        topics.append(
            {
                "title": clean_text(str(topic.get("title") or candidate.title), 180),
                "sourceName": candidate.source,
                "sourceUrl": candidate.url,
            }
        )

    transcript: list[dict] = []
    total_chars = 0
    for line in transcript_raw:
        if not isinstance(line, dict):
            raise RuntimeError("transcript 中存在非对象条目")
        speaker = str(line.get("speaker", "")).strip()
        text = clean_text(str(line.get("text", "")), 500)
        if speaker not in SPEAKERS or not text:
            raise RuntimeError(f"无效台词：speaker={speaker!r}, text={text!r}")
        total_chars += len(text)
        transcript.append({"speaker": speaker, "text": text})
    if total_chars < 900:
        raise RuntimeError(f"文字稿太短：只有 {total_chars} 字")
    if {line["speaker"] for line in transcript} != SPEAKERS:
        raise RuntimeError("文字稿必须同时包含陈默（male）和林清（female）")

    return {
        "title": title,
        "summary": summary,
        "topics": topics,
        "transcript": transcript,
    }


async def synthesize_line_edge(text: str, speaker: str, output: Path) -> None:
    try:
        import edge_tts
    except ImportError as exc:
        raise RuntimeError("缺少 edge-tts，请先运行 pip install -r requirements.txt") from exc

    env_name, default_voice = EDGE_VOICE_ENV[speaker]
    voice = os.getenv(env_name, "").strip() or default_voice
    last_error: Exception | None = None
    for attempt in range(3):
        try:
            communicate = edge_tts.Communicate(text, voice)
            await asyncio.wait_for(communicate.save(str(output)), timeout=45)
            if output.exists() and output.stat().st_size > 0:
                return
            raise RuntimeError("TTS 输出为空")
        except Exception as exc:
            last_error = exc
            if attempt < 2:
                await asyncio.sleep(2 * (attempt + 1))
    raise RuntimeError(f"TTS 合成失败：{last_error}")


def split_work(transcript: list[dict], count: int) -> list[list[int]]:
    """Balance the reference overhead and text length; keep original line numbers."""
    groups = [[] for _ in range(count)]
    costs = [0] * count
    for i in sorted(range(len(transcript)), key=lambda i: -len(transcript[i]["text"])):
        slot = min(range(count), key=costs.__getitem__)
        groups[slot].append(i)
        costs[slot] += 25 + len(transcript[i]["text"])
    return [sorted(group) for group in groups]


def clone_lines(transcript: list[dict], indices, workdir: Path) -> list[Path]:
    # Never replace either reference with a different speaker on failure.
    refs = {}
    for speaker in SPEAKERS:
        wav = REF_VOICES_DIR / f"{speaker}_ref.wav"
        text = (REF_VOICES_DIR / f"{speaker}_ref.txt").read_text(encoding="utf-8").strip()
        if not text or not wav.stat().st_size:
            raise RuntimeError(f"缺少原声参考：{speaker}")
        refs[speaker] = (str(wav), text)

    from f5_tts.api import F5TTS

    tts = F5TTS(model="F5TTS_v1_Base")
    parts = []
    for index in indices:
        line = transcript[index]
        ref_file, ref_text = refs[line["speaker"]]
        out_wav = workdir / f"line-{index:03d}.wav"
        print(f"[{index + 1}/{len(transcript)}] F5-TTS {line['speaker']}")
        for attempt in range(2):
            try:
                out_wav.unlink(missing_ok=True)
                tts.infer(
                    ref_file=ref_file,
                    ref_text=ref_text,
                    gen_text=line["text"],
                    file_wave=str(out_wav),
                    nfe_step=32,
                    speed=0.96,
                    remove_silence=False,
                )
                if audio_duration(out_wav) < 0.1:
                    raise RuntimeError("原声片段过短")
                break
            except Exception:
                if attempt:
                    raise
                print("片段合成失败，使用同一参考声线重试。", file=sys.stderr)
        parts.append(out_wav)
    return parts


async def synthesize_transcript(transcript: list[dict], workdir: Path) -> list[Path]:
    if os.getenv("TTS_ENGINE", "f5").strip().lower() != "edge":
        return clone_lines(transcript, range(len(transcript)), workdir)

    semaphore = asyncio.Semaphore(4)

    async def one(index: int, line: dict) -> Path:
        output = workdir / f"line-{index:03d}.mp3"
        async with semaphore:
            await synthesize_line_edge(line["text"], line["speaker"], output)
        return output

    return list(
        await asyncio.gather(*(one(index, line) for index, line in enumerate(transcript)))
    )


def audio_duration(path: Path) -> float:
    if path.suffix.lower() == ".wav":
        import wave
        with wave.open(str(path), "rb") as wf:
            return wf.getnframes() / float(wf.getframerate())
    try:
        from mutagen.mp3 import MP3

        return float(MP3(path).info.length)
    except Exception:
        result = subprocess.run(
            [
                "ffprobe",
                "-v",
                "error",
                "-show_entries",
                "format=duration",
                "-of",
                "default=noprint_wrappers=1:nokey=1",
                str(path),
            ],
            check=True,
            capture_output=True,
            text=True,
        )
        return float(result.stdout.strip())


def concat_audio(parts: list[Path], output: Path, workdir: Path) -> list[float]:
    if shutil.which("ffmpeg") is None:
        raise RuntimeError("缺少 ffmpeg，请先安装 ffmpeg")
    durations = [audio_duration(part) for part in parts]
    list_file = workdir / "concat.txt"
    list_file.write_text(
        "".join(f"file '{part.resolve()}'\n" for part in parts), encoding="utf-8"
    )
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-f",
            "concat",
            "-safe",
            "0",
            "-i",
            str(list_file),
            "-codec:a",
            "libmp3lame",
            "-b:a",
            "96k",
            str(output),
        ],
        check=True,
        capture_output=True,
        text=True,
    )
    return durations


def publish_audio(audio_path: Path, date: str) -> str:
    """Upload to R2 when configured; otherwise keep audio beside the site."""
    bucket = os.getenv("R2_BUCKET", "").strip()
    public_base = os.getenv("R2_PUBLIC_BASE_URL", "").strip().rstrip("/")
    account_id = os.getenv("CLOUDFLARE_ACCOUNT_ID", "").strip()
    access_key = os.getenv("R2_ACCESS_KEY_ID", "").strip()
    secret_key = os.getenv("R2_SECRET_ACCESS_KEY", "").strip()

    if bucket or public_base or access_key or secret_key:
        missing = [
            name
            for name, value in {
                "R2_BUCKET": bucket,
                "R2_PUBLIC_BASE_URL": public_base,
                "CLOUDFLARE_ACCOUNT_ID": account_id,
                "R2_ACCESS_KEY_ID": access_key,
                "R2_SECRET_ACCESS_KEY": secret_key,
            }.items()
            if not value
        ]
        if missing:
            raise RuntimeError("R2 配置不完整，缺少：" + ", ".join(missing))
        try:
            import boto3
        except ImportError as exc:
            raise RuntimeError("缺少 boto3，请先运行 pip install -r requirements.txt") from exc
        key = f"audio/{date}.mp3"
        client = boto3.client(
            "s3",
            endpoint_url=f"https://{account_id}.r2.cloudflarestorage.com",
            aws_access_key_id=access_key,
            aws_secret_access_key=secret_key,
            region_name="auto",
        )
        client.upload_file(
            str(audio_path), bucket, key, ExtraArgs={"ContentType": "audio/mpeg"}
        )
        return f"{public_base}/{key}"

    LOCAL_AUDIO_DIR.mkdir(parents=True, exist_ok=True)
    destination = LOCAL_AUDIO_DIR / f"{date}.mp3"
    shutil.copyfile(audio_path, destination)
    return f"audio/{date}.mp3"


def save_episode(episode: dict, episodes: list[dict]) -> None:
    remaining = [item for item in episodes if episode_date(item) != episode["date"]]
    updated = sorted(
        [episode, *remaining], key=episode_date, reverse=True
    )
    EPISODES_PATH.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(
        "w", encoding="utf-8", dir=EPISODES_PATH.parent, delete=False
    ) as handle:
        json.dump(updated, handle, ensure_ascii=False, indent=2)
        handle.write("\n")
        temp_path = Path(handle.name)
    temp_path.replace(EPISODES_PATH)


def update_feed(episode: dict) -> None:
    feed = SITE_DIR / "feed.xml"
    tree = ET.parse(feed)
    channel = tree.find("channel")
    if channel is None:
        raise RuntimeError("RSS 缺少 channel")
    itunes = "http://www.itunes.com/dtds/podcast-1.0.dtd"
    ET.register_namespace("itunes", itunes)
    guid = "morning-signal-" + episode["id"]
    for old in channel.findall("item"):
        if old.findtext("guid") == guid:
            channel.remove(old)
    item = ET.Element("item")
    ET.SubElement(item, "title").text = episode["ep"] + " | " + episode["title"]
    ET.SubElement(item, "guid", isPermaLink="false").text = guid
    ET.SubElement(item, "pubDate").text = format_datetime(datetime.fromisoformat(episode["publishAt"]))
    ET.SubElement(item, "description").text = episode["summary"]
    ET.SubElement(item, "enclosure", url=urljoin(channel.findtext("link"), episode["audioUrl"]),
                  length=str(episode["audioBytes"]), type="audio/mpeg")
    minutes, seconds = divmod(round(episode["durationSec"]), 60)
    ET.SubElement(item, f"{{{itunes}}}duration").text = f"{minutes:02}:{seconds:02}"
    ET.SubElement(item, f"{{{itunes}}}episode").text = str(int(episode["ep"].split()[-1]))
    # Insert by publish date (newest first) so re-voicing an older episode
    # does not jump it to the top of the feed.
    new_pub = datetime.fromisoformat(episode["publishAt"])
    insert_at = len(channel)
    for index, old in enumerate(channel):
        if old.tag != "item":
            continue
        try:
            old_pub = parsedate_to_datetime(old.findtext("pubDate") or "")
        except (TypeError, ValueError):
            continue
        if old_pub is not None and old_pub < new_pub:
            insert_at = index
            break
    channel.insert(insert_at, item)
    ET.indent(tree)
    tree.write(feed, encoding="utf-8", xml_declaration=True)


def fixture_draft(candidates: list[Candidate]) -> dict:
    topics = [
        {"title": f"示例话题 {index + 1}", "sourceIndex": index} for index in range(6)
    ]
    transcript = []
    for index in range(22):
        speaker = "male" if index % 2 == 0 else "female"
        name = "陈默" if speaker == "male" else "林清"
        transcript.append(
            {
                "speaker": speaker,
                "text": f"我是{name}。这是第{index + 1}句示例台词，用来验证播客生成流水线的数据结构和页面展示是否正常工作。",
            }
        )
    return {
        "title": "示例一期：自动更新流水线已就绪",
        "summary": "这是一期本地示例，用于验证网站、文字稿、话题来源和每日生成脚本的数据结构。正式运行后会被真实节目替换。",
        "topics": topics,
        "transcript": transcript,
    }


def self_test() -> None:
    sample_xml = b"""<?xml version="1.0"?><rss><channel>
    <item><title>Example &amp; News</title><link>https://example.com/a</link>
    <description>Hello</description></item></channel></rss>"""
    parsed = parse_feed(sample_xml, "Example")
    assert len(parsed) == 1 and parsed[0].title == "Example & News"
    candidates = [
        Candidate(f"Topic {index}", f"https://example.com/{index}", "Example")
        for index in range(6)
    ]
    draft = validate_draft(fixture_draft(candidates), candidates)
    assert len(draft["topics"]) == 6
    assert {line["speaker"] for line in draft["transcript"]} == SPEAKERS
    grouped = [{"speaker": line["speaker"], "text": line["text"] * 2}
               for line in fixture_draft(candidates)["transcript"][:12]]
    split = split_long_turns(grouped)
    assert len(split) == 16
    assert "".join(l["text"] for l in grouped) == "".join(l["text"] for l in split)
    assert episode_date({"id": "2026-12-15"}) == "2026-12-15"
    reused = draft_from_existing({
        "title": "旧标题", "summary": "旧摘要",
        "topics": [{"title": "话题", "sourceName": "来源", "sourceUrl": "https://example.com"}],
        "transcript": [{"speaker": "female", "text": "原句。", "ts": 3.0, "startSec": 3.0}],
    })
    assert reused["title"] == "旧标题" and reused["topics"][0]["sourceUrl"] == "https://example.com"
    assert reused["transcript"] == [{"speaker": "female", "text": "原句。"}]
    groups = split_work(draft["transcript"], 4)
    assert all(groups) and sorted(sum(groups, [])) == list(range(len(draft["transcript"])))
    print("自检通过：RSS 解析、话题校验、双人文字稿校验均正常。")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="生成《晨间信号》每日一期")
    parser.add_argument("--stage", choices=["prepare", "clone", "merge"])
    parser.add_argument("--workdir", type=Path, help="同一次任务的稿件和音频目录")
    parser.add_argument("--shard", type=int, choices=range(4))
    parser.add_argument("--preview", action="store_true", help="仅测试双人原声，不写入节目库")
    parser.add_argument("--date", help="节目日期 YYYY-MM-DD，默认 Asia/Taipei 今天")
    parser.add_argument("--force", action="store_true", help="当天已有节目时保留原稿、只重新合成音频")
    parser.add_argument("--dry-run", action="store_true", help="只抓新闻并生成文字稿，不合成/发布")
    parser.add_argument("--fixture", action="store_true", help="写入一期示例数据，不调用外部服务")
    parser.add_argument("--self-test", action="store_true", help="运行离线自检")
    return parser.parse_args()


def make_draft(episodes: list[dict], date: str) -> dict:
    recent = recent_topics(episodes, 3)
    used = {topic.get("sourceUrl") for ep in episodes[:3] for topic in ep.get("topics", [])}
    candidates = dedupe_candidates([c for c in fetch_candidates() if c.url not in used], recent)
    print(f"抓取并去重后得到 {len(candidates)} 条候选新闻。")
    last_error = None
    for attempt in range(1, 4):
        try:
            draft = validate_draft(call_gemini(candidates, recent, date), candidates)
            break
        except RuntimeError as error:
            last_error = error
            print(f"第 {attempt} 次写稿校验失败：{error}")
    else:
        raise RuntimeError(f"写稿连续 3 次校验失败：{last_error}")
    print(f"文字稿已生成：《{draft['title']}》")
    return draft


def draft_from_existing(existing: dict) -> dict:
    """Reuse a published episode's script verbatim for audio-only regeneration."""
    return {
        "title": existing["title"],
        "summary": existing["summary"],
        "topics": [dict(topic) for topic in existing["topics"]],
        "transcript": [
            {"speaker": line["speaker"], "text": line["text"]}
            for line in existing["transcript"]
        ],
    }


def preview_draft() -> dict:
    return {"transcript": [
        {"speaker": "male", "text": "这里是晨间信号，我是陈默。"},
        {"speaker": "female", "text": "早上好，我是林清。"},
        {"speaker": "male", "text": "每天早上八点，我们一起听听今天的新消息。"},
        {"speaker": "female", "text": "明天早上，我们不见不散。"},
    ]}


def main() -> int:
    load_dotenv()
    args = parse_args()
    if args.self_test:
        self_test()
        return 0

    date = args.date or datetime.now(TIMEZONE).date().isoformat()
    datetime.fromisoformat(date)  # validate early
    episodes = load_episodes()
    existing = next((item for item in episodes if episode_date(item) == date), None)
    if args.preview and not args.stage:
        raise ValueError("试音必须指定 --stage")
    if existing and existing.get("audioUrl") and not args.force and not args.preview:
        print(f"{date} 这一期已经存在，跳过生成。")
        return 0

    if args.fixture:
        candidates = [
            Candidate(f"示例来源 {index + 1}", f"https://example.com/{index + 1}", "示例")
            for index in range(6)
        ]
        draft = validate_draft(fixture_draft(candidates), candidates)
        start = 0.0
        transcript = []
        for line in draft["transcript"]:
            transcript.append({**line, "startSec": round(start, 1)})
            start += 8.0
        episode = {
            "id": date,
            "date": date,
            "title": draft["title"],
            "summary": draft["summary"],
            "topics": draft["topics"],
            "transcript": transcript,
            "audioUrl": "",
            "durationSec": round(start, 1),
            "createdAt": datetime.now(TIMEZONE).isoformat(),
        }
        save_episode(episode, episodes)
        print(f"已写入 {date} 示例一期。")
        return 0

    if args.stage:
        if args.workdir is None:
            raise ValueError("--stage 需要 --workdir")
        workdir = args.workdir
        workdir.mkdir(parents=True, exist_ok=True)
        manifest = workdir / "draft.json"
        if args.stage == "prepare":
            if args.preview:
                draft = preview_draft()
            elif args.force and existing:
                draft = draft_from_existing(existing)
                print(f"--force：保留 {date} 原稿《{draft['title']}》，只重新合成音频。")
            else:
                draft = make_draft(episodes, date)
            manifest.write_text(json.dumps({"date": date, "preview": args.preview, "draft": draft},
                                           ensure_ascii=False), encoding="utf-8")
            return 0

        data = json.loads(manifest.read_text(encoding="utf-8"))
        if data["date"] != date or data["preview"] != args.preview:
            raise ValueError("合成日期或试音模式不一致")
        draft = data["draft"]
        lines = draft["transcript"]
        if args.stage == "clone":
            if args.shard is None:
                raise ValueError("缺少分组编号")
            clone_lines(lines, split_work(lines, 4)[args.shard], workdir)
            return 0

        parts = [workdir / f"line-{i:03d}.wav" for i in range(len(lines))]
        if sorted(workdir.glob("line-*.wav")) != parts:
            raise RuntimeError("原声片段不完整，停止发布")
        if args.preview:
            target = workdir / "preview.mp3"
            durations = concat_audio(parts, target, workdir)
            if min(durations) < 0.1 or abs(audio_duration(target) - sum(durations)) > 1:
                raise RuntimeError("双人试音拼接失败")
            print(f"F5 双人原声试音通过：{len(parts)} 段，共 {sum(durations):.1f} 秒。未发布。")
            return 0
        return finish_episode(date, episodes, existing, draft, parts, workdir, "f5")

    if args.force and existing:
        draft = draft_from_existing(existing)
        print(f"--force：保留 {date} 原稿《{draft['title']}》，只重新合成音频。")
    else:
        draft = make_draft(episodes, date)
    if args.dry_run:
        print(json.dumps(draft, ensure_ascii=False, indent=2))
        return 0

    with tempfile.TemporaryDirectory(prefix="chenjian-xinhao-") as temp:
        workdir = Path(temp)
        parts = asyncio.run(synthesize_transcript(draft["transcript"], workdir))
        engine = "edge" if parts[0].suffix == ".mp3" else "f5"
        return finish_episode(date, episodes, existing, draft, parts, workdir, engine)


def finish_episode(date, episodes, existing, draft, parts, workdir, engine) -> int:
    merged = workdir / f"{date}.mp3"
    durations = concat_audio(parts, merged, workdir)
    audio_size = merged.stat().st_size
    duration = audio_duration(merged)
    if not audio_size or min(durations) <= 0 or abs(sum(durations) - duration) > 2:
        raise RuntimeError("音频与文字稿时长不符")
    audio_url = publish_audio(merged, date)

    transcript = []
    start = 0.0
    for line, duration in zip(draft["transcript"], durations, strict=True):
        transcript.append({**line, "ts": round(start, 1), "startSec": round(start, 1)})
        start += duration

    dt_obj = datetime.fromisoformat(date)
    wd = "一二三四五六日"[dt_obj.weekday()]
    next_num = len(episodes) + 1
    number = (existing or {}).get("ep") or f"EP {next_num:02d}"
    episode = {
        "id": date,
        "date": date,
        "ep": number,
        "publishAt": f"{date}T08:00:00+08:00",
        "audioBytes": audio_size,
        "ttsEngine": engine,
        "dateText": f"{dt_obj.year} 年 {dt_obj.month} 月 {dt_obj.day} 日 · 星期{wd}",
        "shortDate": f"{dt_obj.month:02d}.{dt_obj.day:02d}",
        "title": draft["title"],
        "summary": draft["summary"],
        "topics": draft["topics"],
        "transcript": transcript,
        "audioUrl": audio_url,
        "durationSec": round(start, 1),
        "createdAt": datetime.now(TIMEZONE).isoformat(),
    }
    update_feed(episode)
    save_episode(episode, episodes)
    print(f"已生成 {date}《{episode['title']}》，时长 {episode['durationSec']} 秒。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
