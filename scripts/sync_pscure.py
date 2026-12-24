#!/usr/bin/env python3
"""Incrementally sync the public pscure.co catalog with read-only HTTP GET requests.

Only 屏山校正區 and 百花齊放區 are included. 自編自用區 is excluded.
This script never logs in, never adds to cart, and never submits forms.
"""

from __future__ import annotations

import argparse
import html
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Iterable
from urllib.parse import urljoin

from bs4 import BeautifulSoup, Comment, NavigableString

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT / "scripts") not in sys.path:
    sys.path.insert(0, str(ROOT / "scripts"))

from build_data import (  # noqa: E402
    DEFAULT_CSV,
    DEFAULT_JSON,
    load_csv,
    load_json,
    product_url,
    products_from_json,
    taipei_now_label,
    write_csv,
    write_json,
)

BASE = "https://www.pscure.co"
USER_AGENT = (
    "Mozilla/5.0 (compatible; pscure-symptom-search/1.0; "
    "+https://pscure-symptom-search.github.io/)"
)
# 屏山校正區 in the baseline catalog includes 屏山校正 plus these public sister categories.
# 百花齊放 is crawled separately. 自編自用區 and 萬用產品 are excluded.
PINGSHAN_FIDS = (1, 62, 73, 90, 98, 99, 100, 101, 3, 4, 5, 89)
BAIHUA_FID = 49
EXCLUDED_ZONE_FIDS = {97, 102}  # 自編自用區, 萬用產品


def fid_url(fid: int) -> str:
    return f"{BASE}/index.php/shop/content/index/fid/{fid}.html"
BLOCK = {
    "p",
    "div",
    "li",
    "ol",
    "ul",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "tr",
    "table",
    "section",
    "blockquote",
    "pre",
}
ID_RE = re.compile(r"/shop/content/show/id/(\d+)\.html")
PAGE_RE = re.compile(r"[?&]page=(\d+)")


class ReadOnlyClient:
    """HTTP GET-only client with polite rate limiting and retries."""

    def __init__(self, delay: float = 0.35, timeout: int = 40, retries: int = 4) -> None:
        self.delay = delay
        self.timeout = timeout
        self.retries = retries
        self._last = 0.0

    def get(self, url: str) -> bytes:
        if not url.startswith(BASE):
            raise ValueError(f"refusing non-pscure URL: {url}")
        last_error: Exception | None = None
        for attempt in range(self.retries):
            self._throttle()
            req = urllib.request.Request(
                url,
                headers={"User-Agent": USER_AGENT, "Accept": "text/html,application/xhtml+xml"},
                method="GET",
            )
            try:
                with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                    if resp.getcode() != 200:
                        raise RuntimeError(f"HTTP {resp.getcode()} for {url}")
                    body = resp.read()
                    if len(body) < 200:
                        raise RuntimeError(f"short response ({len(body)} bytes) for {url}")
                    return body
            except (urllib.error.URLError, TimeoutError, RuntimeError) as exc:
                last_error = exc
                time.sleep(1.5 * (attempt + 1))
        raise RuntimeError(f"GET failed for {url}: {last_error}")

    def _throttle(self) -> None:
        now = time.monotonic()
        wait = self.delay - (now - self._last)
        if wait > 0:
            time.sleep(wait)
        self._last = time.monotonic()


def to_text(el) -> str:
    out: list[str] = []

    def walk(node) -> None:
        for child in node.children:
            if isinstance(child, Comment):
                continue
            if isinstance(child, NavigableString):
                out.append(str(child).replace("\xa0", " "))
            elif getattr(child, "name", None) == "br":
                out.append("\n")
            elif getattr(child, "name", None) == "img":
                alt = (child.get("alt") or "").strip()
                out.append("\n[圖片" + (("：" + alt) if alt else "") + "]\n")
            elif getattr(child, "name", None) in ("script", "style"):
                continue
            elif getattr(child, "name", None):
                blk = child.name in BLOCK
                if blk:
                    out.append("\n")
                if child.name == "li":
                    out.append("• ")
                walk(child)
                if blk:
                    out.append("\n")

    walk(el)
    text = "".join(out).replace("\r", "")
    lines = [re.sub(r"[ \t\u3000]+", " ", line).strip() for line in text.split("\n")]
    result: list[str] = []
    blank = 0
    for line in lines:
        if line == "":
            blank += 1
            if blank == 1 and result:
                result.append("")
        else:
            blank = 0
            result.append(line)
    cleaned = "\n".join(result).strip()
    cleaned = re.sub(
        r"/data/user/0/com\.samsung\.android\.app\.notes/\S+",
        "",
        cleaned,
    )
    return cleaned.strip()


def parse_listing_page(html_text: str) -> tuple[list[dict], int]:
    soup = BeautifulSoup(html_text, "html.parser")
    items: list[dict] = []
    seen: set[int] = set()
    for anchor in soup.select('a[href*="/shop/content/show/id/"]'):
        href = anchor.get("href") or ""
        match = ID_RE.search(href)
        if not match:
            continue
        pid = int(match.group(1))
        title = html.unescape(anchor.get_text(" ", strip=True))
        if not title:
            continue
        if pid in seen:
            # Prefer the later title link over the image link.
            for item in items:
                if item["id"] == pid and not item["title"]:
                    item["title"] = title
            continue
        seen.add(pid)
        items.append({"id": pid, "title": title})

    last_page = 1
    for anchor in soup.find_all("a", href=True):
        for page in PAGE_RE.findall(anchor["href"]):
            last_page = max(last_page, int(page))
    return items, last_page


def parse_detail(html_text: str, pid: int, title: str, zone: str) -> dict:
    soup = BeautifulSoup(html_text, "html.parser")
    info = soup.select_one("#mobileitem1 div.contentinfo") or soup.select_one("div.contentinfo")
    desc = to_text(info) if info else ""
    crumbs: list[str] = []
    fenye = soup.select_one(".fenye")
    if fenye:
        crumbs = [a.get_text(" ", strip=True) for a in fenye.find_all("a")][1:]
    category = ">".join(c for c in crumbs if c)
    page_title = ""
    title_el = soup.select_one(".BaseInfos .title span") or soup.select_one("title")
    if title_el:
        page_title = title_el.get_text(" ", strip=True)
    return {
        "id": pid,
        "title": title or page_title,
        "zone": zone,
        "category": category,
        "desc": desc,
        "url": product_url(pid),
    }


def listing_url(base_url: str, page: int) -> str:
    if page <= 1:
        return base_url
    sep = "&" if "?" in base_url else "?"
    return f"{base_url}{sep}page={page}"


def fetch_zone_listing(
    client: ReadOnlyClient,
    zone: str,
    base_url: str,
    max_pages: int | None = None,
) -> list[dict]:
    first_html = client.get(listing_url(base_url, 1)).decode("utf-8", "replace")
    items, last_page = parse_listing_page(first_html)
    if max_pages is not None:
        last_page = min(last_page, max_pages)
    catalog = [{**item, "zone": zone} for item in items]
    print(f"{zone}: page 1/{last_page} items={len(items)}", flush=True)
    for page in range(2, last_page + 1):
        html_text = client.get(listing_url(base_url, page)).decode("utf-8", "replace")
        page_items, _ = parse_listing_page(html_text)
        catalog.extend({**item, "zone": zone} for item in page_items)
        if page == last_page or page % 25 == 0:
            print(f"{zone}: page {page}/{last_page} total={len(catalog)}", flush=True)
    # Deduplicate while preserving first-seen order.
    unique: dict[int, dict] = {}
    for item in catalog:
        unique.setdefault(item["id"], item)
    return list(unique.values())


def load_existing(csv_path: Path, json_path: Path) -> list[dict]:
    if json_path.exists():
        return products_from_json(load_json(json_path))
    if csv_path.exists():
        return load_csv(csv_path)
    return []


def index_by_id(products: Iterable[dict]) -> dict[int, dict]:
    return {int(item["id"]): item for item in products}


def sync(args: argparse.Namespace) -> int:
    client = ReadOnlyClient(delay=args.delay)
    existing = load_existing(args.csv, args.json)
    old = index_by_id(existing)

    listed: list[dict] = []
    for fid in PINGSHAN_FIDS:
        listed.extend(
            fetch_zone_listing(client, "屏山校正區", fid_url(fid), max_pages=args.max_pages)
        )
    baihua = fetch_zone_listing(
        client, "百花齊放區", fid_url(BAIHUA_FID), max_pages=args.max_pages
    )
    baihua_ids = {item["id"] for item in baihua}
    # If a product appears in both, keep the 百花齊放區 assignment.
    listed = [item for item in listed if item["id"] not in baihua_ids]
    listed.extend(baihua)
    new = index_by_id(listed)
    added = sorted(pid for pid in new if pid not in old)
    removed = sorted(pid for pid in old if pid not in new)
    title_changed = sorted(
        pid for pid in new if pid in old and (old[pid]["title"] or "") != (new[pid]["title"] or "")
    )

    incomplete = args.max_pages is not None
    if incomplete:
        # Partial listing must not delete unseen products.
        removed = []

    print(
        f"listed={len(new)} existing={len(old)} added={len(added)} "
        f"removed={len(removed)} title_changed={len(title_changed)}",
        flush=True,
    )
    if added:
        print("added ids:", ",".join(map(str, added[:30])), ("..." if len(added) > 30 else ""), flush=True)
    if removed:
        print("removed ids:", ",".join(map(str, removed[:30])), ("..." if len(removed) > 30 else ""), flush=True)
    if title_changed:
        print(
            "title changed:",
            ",".join(map(str, title_changed[:30])),
            ("..." if len(title_changed) > 30 else ""),
            flush=True,
        )

    fetch_ids = list(added + title_changed)
    if args.force:
        fetch_ids = sorted(new)
    if args.limit is not None:
        fetch_ids = fetch_ids[: args.limit]

    fetched: dict[int, dict] = {}
    for idx, pid in enumerate(fetch_ids, 1):
        meta = new[pid]
        detail_html = client.get(product_url(pid)).decode("utf-8", "replace")
        fetched[pid] = parse_detail(detail_html, pid, meta["title"], meta["zone"])
        if idx == len(fetch_ids) or idx % 20 == 0:
            print(f"details {idx}/{len(fetch_ids)} id={pid}", flush=True)

    meaningful_change = bool(added or removed or title_changed or args.force)
    if incomplete and not args.force:
        # A truncated listing is only for development checks.
        meaningful_change = bool(args.force)

    if args.dry_run:
        print("dry-run: no files written", flush=True)
        return 0

    if not meaningful_change:
        print("no catalog additions, removals, or title changes; leaving data files unchanged", flush=True)
        return 0

    merged: list[dict] = []
    source_ids = sorted(new) if not incomplete else sorted(set(old) | set(new))
    for pid in source_ids:
        if pid in fetched:
            merged.append(fetched[pid])
        elif pid in new and pid in old:
            kept = dict(old[pid])
            kept["title"] = new[pid]["title"]
            kept["zone"] = new[pid]["zone"]
            kept["url"] = product_url(pid)
            merged.append(kept)
        elif pid in new:
            # New product whose detail fetch was skipped by --limit.
            meta = new[pid]
            merged.append(
                {
                    "id": pid,
                    "title": meta["title"],
                    "zone": meta["zone"],
                    "category": "",
                    "desc": "",
                    "url": product_url(pid),
                }
            )
        elif pid in old and incomplete:
            merged.append(old[pid])

    merged.sort(key=lambda item: -item["id"])
    updated_at = taipei_now_label()
    write_json(args.json, merged, updated_at)
    write_csv(args.csv, merged)
    print(f"updated {args.json} and {args.csv} count={len(merged)} updatedAt={updated_at}", flush=True)
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="以唯讀 GET 同步屏山公開商品目錄")
    parser.add_argument("--csv", type=Path, default=DEFAULT_CSV)
    parser.add_argument("--json", type=Path, default=DEFAULT_JSON)
    parser.add_argument("--dry-run", action="store_true", help="只比對、不下載寫入資料檔")
    parser.add_argument("--limit", type=int, default=None, help="最多抓取幾筆商品明細（測試用）")
    parser.add_argument("--max-pages", type=int, default=None, help="每個分區最多讀幾頁列表（測試用）")
    parser.add_argument("--force", action="store_true", help="即使沒有新增/下架/改名也重抓並更新時間戳")
    parser.add_argument("--delay", type=float, default=0.35, help="每次 GET 之間的間隔秒數")
    return parser


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()
    if args.limit is not None and args.limit < 0:
        parser.error("--limit 必須 >= 0")
    if args.max_pages is not None and args.max_pages < 1:
        parser.error("--max-pages 必須 >= 1")
    # Safety: excluded private/user-only zones stay out of the public catalog.
    assert 97 in EXCLUDED_ZONE_FIDS and 102 in EXCLUDED_ZONE_FIDS
    return sync(args)


if __name__ == "__main__":
    raise SystemExit(main())
