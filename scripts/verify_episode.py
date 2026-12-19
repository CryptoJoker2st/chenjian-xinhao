"""Verify the local Pages artifact and, optionally, the deployed podcast."""
import argparse
import json
import sys
import time
import urllib.request
import xml.etree.ElementTree as ET
from urllib.parse import urljoin

from generate_episode import SITE_DIR, episode_date, load_episodes


def check(day, base=None):
    episode = next(
        (item for item in load_episodes() if episode_date(item) == day), None
    )
    if episode is None or not episode.get("audioUrl"):
        raise ValueError(f"No complete episode for {day}")
    lines = episode["transcript"]
    starts = [line["ts"] for line in lines]
    if (len(episode["topics"]) != 6 or not starts or starts[0] != 0 or
            any(a >= b for a, b in zip(starts, starts[1:])) or
            starts[-1] >= episode["durationSec"] or
            {line["speaker"] for line in lines} != {"male", "female"}):
        raise ValueError("Invalid transcript, timestamps or topics")

    audio = episode["audioUrl"]
    if base:
        def read(path):
            with urllib.request.urlopen(urljoin(base, path) + f"?v={time.time_ns()}", timeout=12) as res:
                return res.read()

        remote = next(
            (item for item in json.loads(read("data/episodes.json"))
             if episode_date(item) == day),
            None,
        )
        if remote != episode:
            raise ValueError("Pages has a different episode")
        feed = ET.fromstring(read("feed.xml"))
        req = urllib.request.Request(urljoin(base, audio), method="HEAD")
        with urllib.request.urlopen(req, timeout=15) as res:
            if not res.headers.get_content_type().startswith("audio/"):
                raise ValueError("Invalid audio content type")
            size = int(res.headers["Content-Length"])
    else:
        feed = ET.parse(SITE_DIR / "feed.xml")
        size = episode["audioBytes"] if audio.startswith("https://") else (SITE_DIR / audio).stat().st_size
    item = next(
        (node for node in feed.findall("channel/item")
         if node.findtext("guid") == "morning-signal-" + day),
        None,
    )
    if item is None:
        raise ValueError("RSS item missing")
    enclosure = item.find("enclosure")
    if (item.findtext("guid") != "morning-signal-" + day or
            enclosure.get("url") != urljoin(feed.findtext("channel/link"), audio) or
            size <= 0 or size != int(enclosure.get("length")) or size != episode["audioBytes"]):
        raise ValueError("RSS or audio size mismatch")
    print(f"Verified {day}: {len(lines)} lines, {episode['durationSec']} s, {size} bytes, RSS OK")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("date")
    parser.add_argument("--url")
    parser.add_argument("--attempts", type=int, default=1)
    args = parser.parse_args()
    for i in range(args.attempts):
        try:
            check(args.date, args.url)
            break
        except Exception as error:
            print(f"Check failed: {error}", file=sys.stderr)
            if i + 1 == args.attempts:
                sys.exit(1)
            time.sleep(10)

