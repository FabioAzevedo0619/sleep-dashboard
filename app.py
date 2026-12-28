import json
import logging
import math
import os
import sqlite3
import threading
import time
from contextlib import closing
from datetime import date, timedelta
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import Request, urlopen

BASE = "https://personal.connectapi.garmin.com"
ROOT = Path(__file__).resolve().parent
DATA_DIR = Path(os.environ.get("DATA_DIR", ROOT / "data"))
DB_PATH = DATA_DIR / "sleep.db"
SYNC_LOCK = threading.Lock()
LOG = logging.getLogger("sleep-dashboard")
MAX_DAYS = 366


def connect():
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(DB_PATH, timeout=30)
    db.execute(
        """CREATE TABLE IF NOT EXISTS nights (
            date TEXT PRIMARY KEY, sleep_seconds REAL, deep_seconds REAL,
            light_seconds REAL, rem_seconds REAL, awake_seconds REAL,
            score REAL, heart_rate REAL, respiration REAL, spo2 REAL, hrv REAL
        )"""
    )
    return db


def parse_range(item):
    if not isinstance(item, dict):
        raise ValueError("Each range must contain start and end dates.")
    try:
        start = date.fromisoformat(item["start"])
        end = date.fromisoformat(item["end"])
    except (ValueError, KeyError, TypeError):
        raise ValueError("Dates must use YYYY-MM-DD.") from None
    if start.isoformat() != item["start"] or end.isoformat() != item["end"]:
        raise ValueError("Dates must use YYYY-MM-DD.")
    if start > end or (end - start).days >= MAX_DAYS:
        raise ValueError(f"Each range must be ordered and at most {MAX_DAYS} days.")
    if end > date.today():
        raise ValueError("End date cannot be in the future.")
    return start, end


def normalize(sleep_rows, hrv_rows, start, end):
    if not isinstance(sleep_rows, list) or not isinstance(hrv_rows, dict):
        raise ValueError("Garmin returned an unexpected sleep or HRV response.")
    summaries = hrv_rows.get("hrvSummaries")
    if not isinstance(summaries, list):
        raise ValueError("Garmin returned an unexpected HRV response.")
    records = {}
    for row in sleep_rows:
        if not isinstance(row, dict):
            raise ValueError("Garmin returned an unexpected sleep entry.")
        day = row.get("calendarDate")
        if day is None:
            continue
        if not valid_garmin_date(day, start, end):
            raise ValueError("Garmin returned a sleep entry outside the requested range.")
        scores = row.get("sleepScores") or {}
        if not isinstance(scores, dict):
            raise ValueError("Garmin returned an unexpected sleep score.")
        overall = scores.get("overall") or {}
        if not isinstance(overall, dict):
            raise ValueError("Garmin returned an unexpected sleep score.")
        records[day] = {
            "date": day, "sleep_seconds": row.get("sleepTimeSeconds"),
            "deep_seconds": row.get("deepSleepSeconds"),
            "light_seconds": row.get("lightSleepSeconds"),
            "rem_seconds": row.get("remSleepSeconds"),
            "awake_seconds": row.get("awakeSleepSeconds"),
            "score": overall.get("value"), "heart_rate": row.get("avgHeartRate"),
            "respiration": row.get("averageRespirationValue"),
            "spo2": row.get("averageSpO2Value"), "hrv": None,
        }
    for row in summaries:
        if not isinstance(row, dict):
            raise ValueError("Garmin returned an unexpected HRV entry.")
        day = row.get("calendarDate")
        if day is None:
            continue
        if not valid_garmin_date(day, start, end):
            raise ValueError("Garmin returned an HRV entry outside the requested range.")
        if day not in records:
            records[day] = dict.fromkeys(
                ("sleep_seconds", "deep_seconds", "light_seconds", "rem_seconds",
                 "awake_seconds", "score", "heart_rate", "respiration", "spo2", "hrv")
            )
            records[day]["date"] = day
        records[day]["hrv"] = row.get("lastNightAvg")
    for row in records.values():
        for key, value in row.items():
            if key != "date" and value is not None and (
                isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value)
            ):
                raise ValueError(f"Garmin returned an invalid {key} value.")
    return list(records.values())


def valid_garmin_date(day, start, end):
    try:
        parsed = date.fromisoformat(day)
        return parsed.isoformat() == day and start <= parsed <= end
    except (TypeError, ValueError):
        return False


class Garmin:
    def __init__(self, key):
        self.key = key
        self.token = None
        self.last_request = 0

    def request(self, path, auth, method="GET"):
        for attempt in range(3):
            delay = 1 - (time.monotonic() - self.last_request)
            if delay > 0:
                time.sleep(delay)
            request = Request(BASE + path, method=method, headers={
                "Authorization": auth, "Accept": "*/*" if method == "POST" else "application/json",
            })
            try:
                self.last_request = time.monotonic()
                with urlopen(request, timeout=30) as response:
                    return response.read().decode("utf-8")
            except HTTPError as exc:
                if exc.code == 429 and attempt < 2:
                    retry = exc.headers.get("Retry-After", "15")
                    try:
                        seconds = min(max(int(retry), 1), 60)
                    except ValueError:
                        seconds = 15
                    time.sleep(seconds)
                    continue
                if exc.code in (401, 403):
                    raise ValueError("Garmin rejected the API key or access token. Check or renew the key.") from None
                raise ValueError(f"Garmin request failed (HTTP {exc.code}).") from None
            except (URLError, TimeoutError, OSError):
                raise ValueError("Could not reach Garmin. Check network connectivity and try again.") from None
        raise ValueError("Garmin rate limit exceeded. Try again later.")

    def fetch(self, start, end):
        if not self.token:
            self.token = self.request(
                "/personalapitoken-service/personal-api/personal-api-key/token",
                "ApiKey " + self.key, "POST",
            ).strip()
            if not self.token:
                raise ValueError("Garmin returned an empty access token.")
        query = urlencode({"startDate": start.isoformat(), "endDate": end.isoformat()})
        auth = "Bearer " + self.token
        try:
            sleep = json.loads(self.request("/sleep-service/sleep/dailySleepSummariesByDate?" + query, auth))
            hrv = json.loads(self.request(f"/hrv-service/hrv/daily/{start}/{end}", auth))
        except json.JSONDecodeError:
            raise ValueError("Garmin returned invalid JSON.") from None
        return normalize(sleep, hrv, start, end)


def sync(ranges, key):
    if not key:
        raise ValueError("Set GARMIN_PERSONAL_API_KEY in .env and restart the container.")
    if not SYNC_LOCK.acquire(blocking=False):
        raise ValueError("A sync is already running. Please wait.")
    try:
        client = Garmin(key)
        total = 0
        for start, end in ranges:
            cursor = start
            while cursor <= end:
                chunk_end = min(cursor + timedelta(days=30), end)
                rows = client.fetch(cursor, chunk_end)
                with closing(connect()) as db:
                    with db:
                        db.execute("DELETE FROM nights WHERE date BETWEEN ? AND ?", (cursor.isoformat(), chunk_end.isoformat()))
                        db.executemany(
                            """INSERT INTO nights VALUES
                            (:date, :sleep_seconds, :deep_seconds, :light_seconds, :rem_seconds,
                             :awake_seconds, :score, :heart_rate, :respiration, :spo2, :hrv)""",
                            rows,
                        )
                total += len(rows)
                cursor = chunk_end + timedelta(days=1)
        return total
    finally:
        SYNC_LOCK.release()


class Handler(BaseHTTPRequestHandler):
    def respond(self, status, body, content_type="application/json; charset=utf-8"):
        if isinstance(body, (dict, list)):
            body = json.dumps(body, allow_nan=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        url = urlsplit(self.path)
        if url.path == "/api/nights":
            try:
                params = parse_qs(url.query)
                start, end = parse_range({key: params[key][0] for key in ("start", "end")})
                with closing(connect()) as db:
                    db.row_factory = sqlite3.Row
                    rows = db.execute("SELECT * FROM nights WHERE date BETWEEN ? AND ? ORDER BY date",
                                      (start.isoformat(), end.isoformat())).fetchall()
                self.respond(200, [dict(row) for row in rows])
            except (ValueError, KeyError, IndexError) as exc:
                self.respond(400, {"error": str(exc) or "Start and end dates are required."})
            except (sqlite3.Error, OSError):
                LOG.exception("Could not read sleep data")
                self.respond(500, {"error": "Could not read sleep data. Check server logs."})
            return
        files = {"/": ("index.html", "text/html; charset=utf-8"),
                 "/app.js": ("app.js", "text/javascript; charset=utf-8"),
                 "/style.css": ("style.css", "text/css; charset=utf-8")}
        if url.path not in files:
            self.respond(404, {"error": "Not found."})
            return
        filename, content_type = files[url.path]
        self.respond(200, (ROOT / "static" / filename).read_bytes(), content_type)

    def do_POST(self):
        if self.path != "/api/sync":
            self.respond(404, {"error": "Not found."})
            return
        # A non-simple header prevents browser-based cross-origin sync requests.
        if self.headers.get("X-Sleep-Dashboard") != "sync":
            self.respond(403, {"error": "Missing request header."})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > 4096:
                raise ValueError("Invalid request size.")
            body = json.loads(self.rfile.read(length))
            if not isinstance(body, dict) or not isinstance(body.get("ranges"), list) or not 1 <= len(body["ranges"]) <= 2:
                raise ValueError("Provide one or two date ranges.")
            ranges = [parse_range(item) for item in body["ranges"]]
            count = sync(ranges, os.environ.get("GARMIN_PERSONAL_API_KEY", "").strip())
            self.respond(200, {"count": count})
        except (ValueError, json.JSONDecodeError) as exc:
            self.respond(400, {"error": str(exc)})
        except (sqlite3.Error, OSError):
            LOG.exception("Sync failed")
            self.respond(500, {"error": "Could not save sleep data. Check server logs."})


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    with closing(connect()):
        pass
    port = int(os.environ.get("PORT", "8080"))
    LOG.info("Listening on port %s", port)
    ThreadingHTTPServer(("0.0.0.0", port), Handler).serve_forever()
