import hashlib
import os
import re
import sys
from collections import Counter
from dataclasses import dataclass
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from typing import Iterable

import feedparser
import trafilatura
from dateutil import parser as date_parser
from dotenv import load_dotenv
from supabase import create_client

load_dotenv()

DEFAULT_FEEDS = [
    "http://feeds.bbci.co.uk/news/rss.xml",
    "https://feeds.npr.org/1001/rss.xml",
    "https://www.aljazeera.com/xml/rss/all.xml",
]

SOURCE_NAMES = {
    "feeds.bbci.co.uk": "BBC News",
    "feeds.npr.org": "NPR",
    "www.aljazeera.com": "Al Jazeera",
    "aljazeera.com": "Al Jazeera",
}

STOP_WORDS = {
    "about", "after", "again", "against", "also", "amid", "among", "and", "are", "around",
    "because", "been", "before", "being", "between", "but", "can", "could", "did", "does",
    "during", "from", "had", "has", "have", "her", "him", "his", "how", "into", "its",
    "just", "more", "new", "not", "now", "off", "one", "our", "out", "over", "said",
    "says", "she", "than", "that", "the", "their", "them", "then", "there", "these", "they",
    "this", "those", "through", "under", "was", "were", "what", "when", "where", "which",
    "while", "who", "why", "will", "with", "you", "your", "news", "live", "update", "updates",
}


@dataclass
class Article:
    source: str
    title: str
    summary: str
    body: str
    url: str
    url_hash: str
    published_at: str | None


def require_env(name: str) -> str:
    value = os.getenv(name)
    if not value:
        raise RuntimeError(f"Missing required environment variable: {name}")
    return value


def get_feed_urls() -> list[str]:
    raw = os.getenv("FEED_URLS")
    if not raw:
        return DEFAULT_FEEDS
    return [url.strip() for url in raw.split(",") if url.strip()]


def normalize_datetime(value: str | None) -> str | None:
    if not value:
        return None
    try:
        parsed = parsedate_to_datetime(value)
    except Exception:
        try:
            parsed = date_parser.parse(value)
        except Exception:
            return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc).isoformat()


def feed_source(feed_url: str, feed: feedparser.FeedParserDict) -> str:
    title = feed.feed.get("title")
    if title:
        return re.sub(r"\s+-\s+.*$", "", title).strip()
    host = re.sub(r"^https?://", "", feed_url).split("/")[0]
    return SOURCE_NAMES.get(host, host)


def clean_htmlish(value: str | None) -> str:
    if not value:
        return ""
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", value)).strip()


def entry_summary(entry: feedparser.FeedParserDict) -> str:
    for key in ("summary", "description"):
        value = entry.get(key)
        if value:
            return clean_htmlish(value)
    content = entry.get("content") or []
    if content and isinstance(content, list):
        return clean_htmlish(content[0].get("value"))
    return ""


def entry_date(entry: feedparser.FeedParserDict) -> str | None:
    for key in ("published", "updated", "created"):
        normalized = normalize_datetime(entry.get(key))
        if normalized:
            return normalized
    return None


def fetch_body(url: str) -> str:
    try:
        downloaded = trafilatura.fetch_url(url)
        if not downloaded:
            return ""
        extracted = trafilatura.extract(downloaded, include_comments=False, include_tables=False)
        return extracted.strip() if extracted else ""
    except Exception as exc:
        print(f"Article body extraction failed for {url}: {exc}", file=sys.stderr)
        return ""


def parse_feeds(feed_urls: Iterable[str]) -> list[Article]:
    articles = []
    for feed_url in feed_urls:
        parsed = feedparser.parse(feed_url)
        source = feed_source(feed_url, parsed)
        for entry in parsed.entries:
            url = entry.get("link")
            title = clean_htmlish(entry.get("title"))
            if not url or not title:
                continue
            summary = entry_summary(entry)
            body = fetch_body(url)
            articles.append(
                Article(
                    source=source,
                    title=title,
                    summary=summary,
                    body=body,
                    url=url,
                    url_hash=hashlib.sha256(url.encode("utf-8")).hexdigest(),
                    published_at=entry_date(entry),
                )
            )
    return articles


def tokenize(text: str) -> set[str]:
    words = re.findall(r"[a-z][a-z0-9'-]{2,}", text.lower())
    return {word.strip("'-") for word in words if word not in STOP_WORDS and len(word.strip("'-")) > 2}


def cluster_articles(articles: list[dict], min_shared_words: int) -> list[dict]:
    clusters: list[dict] = []
    for article in articles:
        tokens = tokenize(" ".join([article.get("title") or "", article.get("summary") or "", article.get("body") or ""]))
        if not tokens:
            tokens = tokenize(article.get("title") or "")

        best_cluster = None
        best_overlap = 0
        for cluster in clusters:
            overlap = len(tokens & cluster["tokens"])
            if overlap > best_overlap:
                best_overlap = overlap
                best_cluster = cluster

        if best_cluster and best_overlap >= min_shared_words:
            best_cluster["articles"].append(article)
            best_cluster["tokens"] |= tokens
        else:
            clusters.append({"articles": [article], "tokens": set(tokens)})

    output = []
    for cluster in clusters:
        term_counts = Counter()
        for article in cluster["articles"]:
            term_counts.update(tokenize(" ".join([article.get("title") or "", article.get("summary") or ""])))
        label_terms = [term for term, _ in term_counts.most_common(4)]
        label = " ".join(label_terms).title() if label_terms else cluster["articles"][0]["title"][:80]
        dates = [item.get("published_at") for item in cluster["articles"] if item.get("published_at")]
        output.append(
            {
                "label": label,
                "article_count": len(cluster["articles"]),
                "start_time": min(dates) if dates else None,
                "end_time": max(dates) if dates else None,
                "article_ids": [item["id"] for item in cluster["articles"]],
            }
        )
    return output


def upsert_articles(client, articles: list[Article]) -> None:
    if not articles:
        return
    deduped_articles = {article.url_hash: article for article in articles}.values()
    payload = [article.__dict__ for article in deduped_articles]
    client.table("articles").upsert(payload, on_conflict="url_hash").execute()


def rebuild_clusters(client) -> int:
    response = (
        client.table("articles")
        .select("id,source,title,summary,body,url,published_at")
        .order("published_at", desc=True, nullsfirst=False)
        .limit(250)
        .execute()
    )
    articles = response.data or []
    min_shared_words = int(os.getenv("CLUSTER_MIN_SHARED_WORDS", "4"))
    clusters = cluster_articles(articles, min_shared_words)

    client.table("cluster_articles").delete().neq("cluster_id", "00000000-0000-0000-0000-000000000000").execute()
    client.table("clusters").delete().neq("id", "00000000-0000-0000-0000-000000000000").execute()

    for cluster in clusters:
        created = (
            client.table("clusters")
            .insert(
                {
                    "label": cluster["label"],
                    "article_count": cluster["article_count"],
                    "start_time": cluster["start_time"],
                    "end_time": cluster["end_time"],
                }
            )
            .execute()
        )
        cluster_id = created.data[0]["id"]
        mappings = [{"cluster_id": cluster_id, "article_id": article_id} for article_id in cluster["article_ids"]]
        if mappings:
            client.table("cluster_articles").insert(mappings).execute()
    return len(clusters)


def main() -> None:
    client = create_client(require_env("SUPABASE_URL"), require_env("SUPABASE_SERVICE_ROLE_KEY"))
    articles = parse_feeds(get_feed_urls())
    upsert_articles(client, articles)
    cluster_count = rebuild_clusters(client)
    print(f"Ingested {len(articles)} feed entries and rebuilt {cluster_count} clusters")


if __name__ == "__main__":
    main()
