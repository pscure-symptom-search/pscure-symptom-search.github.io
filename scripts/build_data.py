#!/usr/bin/env python3
"""Build compact static JSON (and optional CSV) from the product catalog."""

from __future__ import annotations

import argparse
import csv
import json
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_CSV = ROOT / "data" / "products.csv"
DEFAULT_JSON = ROOT / "data" / "products.json"
TAIPEI = ZoneInfo("Asia/Taipei")
CSV_COLUMNS = ["編號", "品名", "分區", "分類", "說明", "商品網址"]
ALLOWED_ZONES = ("屏山校正區", "百花齊放區")


def taipei_now_label(when: datetime | None = None) -> str:
    dt = when.astimezone(TAIPEI) if when else datetime.now(TAIPEI)
    return dt.strftime("%Y-%m-%d %H:%M")


def product_url(pid: int | str) -> str:
    return f"https://www.pscure.co/index.php/shop/content/show/id/{int(pid)}.html"


def load_csv(path: Path) -> list[dict]:
    with path.open(encoding="utf-8-sig", newline="") as fh:
        rows = list(csv.DictReader(fh))
    products = []
    for row in rows:
        zone = (row.get("分區") or "").strip()
        if zone not in ALLOWED_ZONES:
            continue
        pid = int(row["編號"])
        products.append(
            {
                "id": pid,
                "title": (row.get("品名") or "").strip(),
                "zone": zone,
                "category": (row.get("分類") or "").strip(),
                "desc": row.get("說明") or "",
                "url": (row.get("商品網址") or product_url(pid)).strip(),
            }
        )
    products.sort(key=lambda item: -item["id"])
    return products


def load_json(path: Path) -> dict:
    with path.open(encoding="utf-8") as fh:
        return json.load(fh)


def products_from_json(payload: dict) -> list[dict]:
    products = []
    for row in payload.get("products") or []:
        if isinstance(row, list):
            pid = int(row[0])
            products.append(
                {
                    "id": pid,
                    "title": row[1] if len(row) > 1 else "",
                    "zone": row[2] if len(row) > 2 else "",
                    "category": row[3] if len(row) > 3 else "",
                    "desc": row[4] if len(row) > 4 else "",
                    "url": product_url(pid),
                }
            )
        else:
            pid = int(row.get("id") or row.get("編號"))
            products.append(
                {
                    "id": pid,
                    "title": row.get("title") or row.get("品名") or "",
                    "zone": row.get("zone") or row.get("分區") or "",
                    "category": row.get("category") or row.get("分類") or "",
                    "desc": row.get("desc") or row.get("說明") or "",
                    "url": row.get("url") or row.get("商品網址") or product_url(pid),
                }
            )
    products.sort(key=lambda item: -item["id"])
    return products


def write_csv(path: Path, products: list[dict]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8-sig", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=CSV_COLUMNS, quoting=csv.QUOTE_MINIMAL)
        writer.writeheader()
        for item in products:
            writer.writerow(
                {
                    "編號": item["id"],
                    "品名": item["title"],
                    "分區": item["zone"],
                    "分類": item["category"],
                    "說明": item["desc"],
                    "商品網址": item.get("url") or product_url(item["id"]),
                }
            )


def write_json(path: Path, products: list[dict], updated_at: str) -> None:
    zones = {
        "屏山校正區": sum(1 for item in products if item["zone"] == "屏山校正區"),
        "百花齊放區": sum(1 for item in products if item["zone"] == "百花齊放區"),
    }
    payload = {
        "updatedAt": updated_at,
        "timezone": "Asia/Taipei",
        "count": len(products),
        "zones": zones,
        "products": [
            [item["id"], item["title"], item["zone"], item["category"], item["desc"]]
            for item in products
        ],
    }
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8") as fh:
        json.dump(payload, fh, ensure_ascii=False, separators=(",", ":"))
        fh.write("\n")


def main() -> None:
    parser = argparse.ArgumentParser(description="由 CSV 產生 GitHub Pages 用的精簡 JSON")
    parser.add_argument("--csv", type=Path, default=DEFAULT_CSV)
    parser.add_argument("--json", type=Path, default=DEFAULT_JSON)
    parser.add_argument("--updated-at", default="")
    args = parser.parse_args()

    products = load_csv(args.csv)
    updated_at = args.updated_at or taipei_now_label()
    write_json(args.json, products, updated_at)
    print(f"wrote {args.json} count={len(products)} updatedAt={updated_at}")


if __name__ == "__main__":
    main()
