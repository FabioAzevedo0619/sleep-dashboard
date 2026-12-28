# Nightshift

A private, self-hosted dashboard for Garmin sleep and overnight HRV. Compare two
equal-length periods, see nightly trends and sleep stages, and keep a local history.
Only sleep and HRV endpoints are requested; activity and other wellness data are
not collected.

## Set up on Unraid

1. Generate a **Personal API key** in [Garmin Connect](https://connect.garmin.com/app/settings/personalApiToken).
   Copy it when it is displayed. This is not your Garmin password. The key expires
   on the date you choose; replace it if Garmin rejects it.
2. Copy this project to your Unraid server. In a terminal in the project directory:

   ```sh
   cp .env.example .env
   ```

3. Edit `.env` and set `GARMIN_PERSONAL_API_KEY` to your key. Optionally change
   `PORT` and set `TZ` to your IANA time zone, for example `Europe/Berlin`.
   Keep this file private (`chmod 600 .env`).
4. With Docker Compose installed, run:

   ```sh
   docker compose up -d --build
   ```

5. Open `http://YOUR-UNRAID-IP:8080` (or your chosen port). Choose periods and
   click **Sync from Garmin**. The first sync downloads both selected ranges;
   subsequent syncs refresh them. Sync is manual, not scheduled.

Choose 30 days, 90 days, or one year (365 days) for both periods. Initially,
the latest period is compared with the immediately preceding period. Use the
arrows to move in steps of the selected length. Period B always comes before
Period A, and moves back automatically if Period A catches up to it. Changing
the length resets both periods. Dates are inclusive and refer to the
wake-up date in Garmin; use the same time zone on
your server and Garmin account. Missing values are shown as `—` and excluded
from averages. Stage bars are each stage's average divided by average total
sleep; awake time is shown separately. Graphs align periods by their first day;
dashed lines bridge missing nights rather than implying recorded values. Hover,
tap, or keyboard-focus a marker to see its date and exact value. Period A uses
green circles and period B uses peach squares; legends show the date ranges
currently displayed.

## Privacy and persistence

**The dashboard has no login or HTTPS.** Anyone who can reach its port can read
your health data and trigger syncs. Run it only on a trusted network, or put it
behind an authenticated HTTPS reverse proxy or VPN; do not expose it directly
to the internet. The Garmin key stays on the server and is not sent to the
browser. The app does not load external fonts, scripts, or analytics.

The `sleep-data` Docker volume persists normalized sleep/HRV records across
container restarts and rebuilds. Back up the volume using your usual Unraid
backup procedure; losing it loses local history, though available history can
be synced again. Do not remove the volume unless you intend to delete that
history. `.env` and local `data/` are excluded from Git.

Sync requests Garmin in chunks of at most 31 days and replaces each successful
chunk locally. If a later chunk fails, earlier chunks remain saved; retry sync to
finish. Garmin may not provide every metric or historical night, depending on
your device and account. This is an informational tool, not medical advice.

## Development

Python 3.12+ is sufficient; there are no Python dependencies.

For development in Docker, use Compose Watch (Docker Compose 2.32 or newer):

```sh
docker compose -f compose.yaml -f compose.watch.yaml up --build --watch
```

Keep the command running while editing. Changes in `static/` are synced into
the container; refresh the browser to see them. Changes to `app.py` are synced
and automatically reload the Python server without restarting the container.
Stop watching with Ctrl+C. Changes to the Dockerfile or development dependencies
require running the command again with `--build`. The usual data volume is
preserved. To return to the deployment configuration, run
`docker compose up -d --build`.

To run and test locally without Docker:

```sh
export GARMIN_PERSONAL_API_KEY='your-key'
python3 app.py
python3 -m unittest discover -s tests -v
```

For the chart tests, also run `node --test tests/test_chart.js` with Node.js 18
or newer.

By default the server listens on port 8080 and stores its SQLite database in
`data/`. Set `PORT` or `DATA_DIR` to change those. For deployment, use Compose
above. The integration uses Garmin's
[official Personal API](https://developer.garmin.com/gc-developer-program/personal/swagger-docs/).
