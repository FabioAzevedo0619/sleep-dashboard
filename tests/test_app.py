import json
import os
import tempfile
import threading
import unittest
from datetime import date
from http.server import ThreadingHTTPServer
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import app


class DashboardTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.data_patch = patch.object(app, "DATA_DIR", app.Path(self.temp.name))
        self.db_patch = patch.object(app, "DB_PATH", app.Path(self.temp.name) / "sleep.db")
        self.data_patch.start()
        self.db_patch.start()
        self.addCleanup(self.temp.cleanup)
        self.addCleanup(self.data_patch.stop)
        self.addCleanup(self.db_patch.stop)

    def test_normalizes_real_personal_api_shapes_and_missing_values(self):
        sleep = [{"calendarDate": "2026-01-02", "sleepTimeSeconds": 28800,
                  "sleepScores": {"overall": {"value": 82}}, "avgHeartRate": 50},
                 {"calendarDate": None}]
        hrv = {"hrvSummaries": [{"calendarDate": "2026-01-02", "lastNightAvg": 55},
                                {"calendarDate": "2026-01-03", "lastNightAvg": 60}]}
        rows = app.normalize(sleep, hrv, date(2026, 1, 1), date(2026, 1, 3))
        self.assertEqual(len(rows), 2)
        self.assertEqual((rows[0]["sleep_seconds"], rows[0]["score"], rows[0]["hrv"]), (28800, 82, 55))
        self.assertIsNone(rows[1]["sleep_seconds"])
        self.assertEqual(rows[1]["hrv"], 60)

    def test_rejects_bad_response_before_replacing_data(self):
        with self.assertRaises(ValueError):
            app.normalize([{"calendarDate": "2026-01-01", "sleepTimeSeconds": "not a number"}],
                          {"hrvSummaries": []}, date(2026, 1, 1), date(2026, 1, 1))
        with self.assertRaises(ValueError):
            app.normalize([], {}, date(2026, 1, 1), date(2026, 1, 1))

    def test_sync_chunks_and_replaces_only_successful_chunks(self):
        dates = []
        def fetch(_client, start, end):
            dates.append((start, end))
            if start == date(2026, 2, 1):
                raise ValueError("Garmin unavailable")
            return app.normalize([{"calendarDate": start.isoformat(), "sleepTimeSeconds": 100}],
                                 {"hrvSummaries": []}, start, end)
        with patch.object(app.Garmin, "fetch", fetch):
            with self.assertRaisesRegex(ValueError, "Garmin unavailable"):
                app.sync([(date(2026, 1, 1), date(2026, 2, 1))], "key")
        self.assertEqual(dates, [(date(2026, 1, 1), date(2026, 1, 31)), (date(2026, 2, 1), date(2026, 2, 1))])
        with app.connect() as db:
            self.assertEqual(db.execute("SELECT date, sleep_seconds FROM nights").fetchall(), [("2026-01-01", 100)])

    def test_auth_and_range_endpoints(self):
        client = app.Garmin("secret")
        calls = []
        def request(path, auth, method="GET"):
            calls.append((path, auth, method))
            if method == "POST":
                return "jwt"
            if "dailySleep" in path:
                return json.dumps([{"calendarDate": "2026-01-01", "sleepTimeSeconds": 3600}])
            return json.dumps({"hrvSummaries": [{"calendarDate": "2026-01-01", "lastNightAvg": 40}]})
        with patch.object(client, "request", side_effect=request):
            rows = client.fetch(date(2026, 1, 1), date(2026, 1, 1))
        self.assertEqual(calls[0][1:], ("ApiKey secret", "POST"))
        self.assertTrue(all(call[1] == "Bearer jwt" for call in calls[1:]))
        self.assertEqual(rows[0]["hrv"], 40)

    def test_http_sync_and_read(self):
        server = ThreadingHTTPServer(("127.0.0.1", 0), app.Handler)
        thread = threading.Thread(target=server.serve_forever)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        url = f"http://127.0.0.1:{server.server_port}"
        body = json.dumps({"ranges": [{"start": "2026-01-01", "end": "2026-01-01"}]}).encode()
        with self.assertRaises(HTTPError) as forbidden:
            urlopen(Request(url + "/api/sync", data=body))
        self.assertEqual(forbidden.exception.code, 403)
        rows = app.normalize([{"calendarDate": "2026-01-01", "sleepTimeSeconds": 7200}],
                             {"hrvSummaries": [{"calendarDate": "2026-01-01", "lastNightAvg": 44}]},
                             date(2026, 1, 1), date(2026, 1, 1))
        with patch.dict(os.environ, {"GARMIN_PERSONAL_API_KEY": "test-key"}), \
             patch.object(app.Garmin, "fetch", return_value=rows):
            request = Request(url + "/api/sync", data=body, headers={"X-Sleep-Dashboard": "sync"})
            with urlopen(request) as response:
                self.assertEqual(json.load(response)["count"], 1)
        with urlopen(url + "/api/nights?start=2026-01-01&end=2026-01-01") as response:
            self.assertEqual(json.load(response)[0]["hrv"], 44)
        with self.assertRaises(HTTPError) as invalid:
            urlopen(url + "/api/nights?start=2026-01-02&end=2026-01-01")
        self.assertEqual(invalid.exception.code, 400)


if __name__ == "__main__":
    unittest.main()
