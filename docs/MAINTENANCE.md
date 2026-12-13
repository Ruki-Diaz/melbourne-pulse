# Melbourne Pulse — Maintenance

Live site: https://melbourne-pulse-au.vercel.app
Repo: https://github.com/Ruki-Diaz/melbourne-pulse

No secrets are stored in this file. Keys live only in `.env` (local), GitHub Secrets, Vercel, and cron-job.org.

## Yearly: renew the GitHub token for cron-job.org

**Reminder:** Fri 24 Sep 2027, 9:00am — "Renew Melbourne Pulse GitHub token (expires 1 Oct). 10 min job." Then every year on 24 Sep.

### 1. Make the new token (3 min)
1. Go to https://github.com/settings/personal-access-tokens
2. Click **cron-job.org melbourne-pulse**.
3. Click **Regenerate token** (keeps the same repo + permission).
4. New expiry: **Custom** → one year ahead (1 Oct of next year).
5. Click **Regenerate token**, then copy the new `github_pat_...` with the copy icon.

The token should only have: repository `Ruki-Diaz/melbourne-pulse`, Actions **Read and write**, Metadata read-only (automatic).

### 2. Put it into cron-job.org (3 min)
Update **BOTH** cron jobs in https://console.cron-job.org:
1. **Melbourne Pulse hourly** → **Advanced** tab:
   - **Authorization** header → `Bearer ` + new token (exactly one space after Bearer).
   - **X-GitHub-Api-Version** → `2022-11-28` (or newer if updated).
2. **Melbourne Pulse daily forecast** → **Advanced** tab:
   - **Authorization** header → `Bearer ` + new token (same token).
   - **X-GitHub-Api-Version** → `2022-11-28` (or newer if updated).

### 3. Test (2 min)
1. In both jobs, click **Test run** → want **204**. 401 = token pasted wrong. 403/404 = token missing the repo or Actions permission.
2. **Save** both jobs.
3. Check https://github.com/Ruki-Diaz/melbourne-pulse/actions to verify workflow dispatches trigger cleanly.

### 4. Set next year's reminder (24 Sep).

If you forget: cron-job.org emails on 1 Oct that the job failed. The site shows its last data (amber "Last updated X h ago") until you renew.

## Yearly: review the GitHub Actions versions

Do this with the token renewal (24 Sep). All four workflows in `.github/workflows/` pin two things that GitHub retires on its own schedule:

- **Runner image:** `runs-on: ubuntu-24.04`. A fixed image, not `ubuntu-latest`, so a new Ubuntu can't change the jobs unannounced. Check https://github.com/actions/runner-images for the newest LTS image and whether 24.04 has a retirement date; move every workflow together.
- **Actions:** `actions/checkout@v7`, `actions/setup-python@v7`, `actions/setup-node@v7` (all run on Node 24; set on 2 Oct 2026). Check each action's releases page for a newer major and for deprecation warnings on recent runs in the Actions tab ("Node.js XX actions are deprecated").

After changing either, start `ci` (push), then run `hourly`, `daily-forecast` and `monthly-rain-effect` once from the Actions tab and confirm all are green.

## cron-job.org settings (to rebuild from scratch)

### Job 1: Melbourne Pulse hourly

| Field | Value |
|---|---|
| Title | Melbourne Pulse hourly |
| URL | `https://api.github.com/repos/Ruki-Diaz/melbourne-pulse/actions/workflows/hourly.yml/dispatches` |
| Schedule | Custom → minute 7 every hour (`7 * * * *`), Australia/Melbourne |
| Method | POST |
| Body | `{"ref":"main"}` |
| Headers | `Authorization: Bearer github_pat_...` · `Accept: application/vnd.github+json` · `X-GitHub-Api-Version: 2022-11-28` · `Content-Type: application/json` |
| Notifications | On: execution fails |

GitHub's own schedule (:17) is a backup and stands down if cron-job.org already ran.

### Job 2: Melbourne Pulse daily forecast

| Field | Value |
|---|---|
| Title | Melbourne Pulse daily forecast |
| URL | `https://api.github.com/repos/Ruki-Diaz/melbourne-pulse/actions/workflows/daily-forecast.yml/dispatches` |
| Schedule | Custom → 04:37 every day (`37 4 * * *`), Australia/Melbourne |
| Method | POST |
| Body | `{"ref":"main"}` |
| Headers | `Authorization: Bearer github_pat_...` · `Accept: application/vnd.github+json` · `X-GitHub-Api-Version: 2022-11-28` · `Content-Type: application/json` |
| Notifications | On: execution fails |

GitHub's own schedule (`37 17 * * *` UTC = 03:37 AEST / 04:37 AEDT) is a fallback.

## Monthly workflow: `monthly-rain-effect`

- **Trigger:** Automatic GitHub Actions schedule on the 1st of each month at 17:13 UTC (`13 17 1 * *` = 03:13 AEST / 04:13 AEDT on the 2nd), or manual run via `workflow_dispatch`.
- **Purpose:** Executes `pipeline/rain_effect.py` to re-estimate how rain changes foot traffic over the previous 12 months using matched wet vs dry hour comparisons.
- **Table:** Replaces every row in `rain_effect` in one transaction, so a run that fails part-way leaves the previous month's rows in place.
- **Never overlaps the hourly job:** it shares the `hourly` concurrency group. If it is ever cancelled while waiting, start it again from the Actions tab.

## Database Tables & Cadence

| Table | Written by | Cadence | Purpose |
|---|---|---|---|
| `latest` | `pipeline/fetch.py`, `summary.py` | Hourly | Live parking, pedestrian counts, sensor metadata, and Gemini AI summary. |
| `pedestrian_hourly` | `pipeline/fetch.py` | Hourly | Sensor-level hourly history (kept 90 days). |
| `parking_hourly` | `pipeline/fetch.py` | Hourly | CBD-wide parking utilization history. |
| `forecasts` | `model/predict.py` (`daily-forecast.yml`) | Daily (04:37 local) | 24-hour ahead pedestrian count predictions per sensor. |
| `weather_forecast` | `pipeline/weather_forecast.py` (`hourly.yml`) | Hourly | CBD precipitation, rain probability, temp, wind, and WMO code from Open-Meteo. |
| `feed_quality` | `pipeline/feed_quality.py` (`hourly.yml`); `pipeline/audit.py --resolve` (`daily-forecast.yml`) | Hourly; resolved daily | One row per finished hour: the share of sensors under half their typical, whether the hour is flagged, and what the city's figures later said (`resolution`). |
| `feed_status` | `pipeline/fetch.py`, `pipeline/weather_forecast.py` (`hourly.yml`) | Hourly | One row per feed (`pedestrian`, `parking`, `sensors`, `weather`): last success, last failure, and how many runs in a row it has failed. Created by the job itself if missing. Not readable by the website. |
| `rain_effect` | `pipeline/rain_effect.py` (`monthly-rain-effect.yml`) | Monthly | 12-month matched wet-vs-dry impact statistics across overall, intensity, daytype, temperature, and sensor breakdowns. |

## Where everything is set

| What | Where |
|---|---|
| `DATABASE_URL` | GitHub → Settings → Secrets → Actions (Neon owner, pooled) |
| `GEMINI_API_KEY` | GitHub → Settings → Secrets → Actions |
| `DATABASE_URL_READONLY` | Vercel env vars (Neon web_reader, pooled) |
| `NEON_API_KEY` | GitHub → Settings → Secrets → Actions. A Neon personal API key, only for the daily usage check |
| `NEON_PROJECT_ID` | GitHub → Settings → **Variables** → Actions. Neon console → project → Settings → General → Project ID |
| `NEXT_PUBLIC_SITE_URL` | Vercel env vars = `https://melbourne-pulse-au.vercel.app` (redeploy after changing) |

## Quick health check

1. **Live site badge** "Live · updated X min ago" (under 2 h) → all good.
2. **Amber "Last updated X h ago"** → check https://github.com/Ruki-Diaz/melbourne-pulse/actions. Red run → copy the error (see "Yellow warning or red failure" below). A green run with a yellow warning is one feed missing one run and needs nothing. No recent runs → check cron-job.org (token expired? job disabled?).
3. **If `/plan` looks stale:**
   - Check `daily-forecast.yml` runs in GitHub Actions (should have run today at 04:37 Melbourne time).
   - Check `hourly.yml` runs in GitHub Actions (should run hourly to pull Open-Meteo weather into `weather_forecast`).
   - Check Neon tables directly:
     - `forecasts`: check `max(generated_at)` (should be within the last 24h).
     - `weather_forecast`: check `max(fetched_at)` (should be within the last 1-2h).
     - `rain_effect`: check `max(computed_at)` (should be within the last 35 days).
   - `/api/plan` shows what the site last read: `dataFreshness` has each table's newest write and `snapshotAt`, the time of the read. `snapshotAt` can trail the tables by up to about 70 minutes, because Vercel's CDN keeps each page and API response for an hour (plus 10 minutes stale while it re-renders). Much older than that means the CDN rule is wrong: check the `Vercel-CDN-Cache-Control` / `Cache-Control` response headers (see "How the website is cached" below).
4. **If a number on the homepage looks wrong:** run `cd pipeline && DATABASE_URL='…' ../.venv/bin/python audit.py`. It recomputes the pedestrian count total, the % against typical, the % of parking bays free and the busiest sensor straight from the City of Melbourne API and prints them beside the database and the live page. All four should say "yes". If they match but the counts still look implausibly low, the city's live feed itself may be short: compare with the city's hourly dataset a day later (it is published about a day behind).
5. **Neon usage** (free: 5 GB transfer and 100 CU-hours a month, 0.5 GB storage): the `daily-forecast` run's last step, "Neon usage", prints both and how the month is tracking. Or https://console.neon.tech → project → Overview (the Billing page only shows transfer once you are over).

## Staying inside Neon's free plan

Neon Free allows **5 GB of data transfer** (everything queries send back, to GitHub Actions and to Vercel) and **100 CU-hours of compute** a month. Going over the transfer limit suspends the database until the next billing month; the site then keeps showing its last pages with "Last updated X h ago". In October 2026 the hourly feed-quality check read 8 weeks of counts every hour (~7 MB a run) and used 4 GB in 15 days; it now reads only the hours it compares. Normal use is about 1.5–2 GB a month (README, "Free-tier budget").

**The alarm.** The last step of `daily-forecast`, "Neon usage" (`pipeline/usage.py`), reads this month's transfer and compute from the Neon API and projects them to the month's end at the current pace:

| Result | Meaning | What to do |
|---|---|---|
| Green, no annotation | On track for under 50% of both limits | Nothing |
| Yellow warning "Neon data transfer budget" (or compute) | On track for 50–80% | Look at what changed recently: a new page or query that reads more rows, or the hourly job running more often than once an hour |
| **Red** "Neon … budget" + email | On track for over 80%, or over 80% already used | Act within days. Find the biggest reader (README table), or pause the cron-job.org hourly job until the month resets |
| Yellow "Neon usage not checked" | No `NEON_API_KEY`/`NEON_PROJECT_ID`, or the Neon API was down | Set them (below). The forecast itself is never affected |

**Setting it up (5 min, once).** Neon console → your avatar → Account settings → API keys → Create new API key → copy it into GitHub → Settings → Secrets → Actions as `NEON_API_KEY`. Then copy the Project ID (Neon → project → Settings → General) into GitHub → Settings → Variables → Actions as `NEON_PROJECT_ID`. Run `daily-forecast` once from the Actions tab and check the "Neon usage" step prints two lines.

**Rules for new code**, so the budget holds:
- A query returns only the rows and columns the page or script uses. Count rows in SQL rather than fetching them to count.
- The website never reads the database per visitor: Vercel's CDN keeps each page for an hour, so it renders (and reads Neon) about once an hour per page per CDN region. The Plan data is also kept in memory for 5 minutes per server instance.
- A failed website read throws (it must not return empty data), so an outage never replaces the last good page with an empty one.

## How the website is cached

Pages are **not** ISR (Vercel bills each ISR regeneration as "ISR writes"; the free plan allows 200,000 a month, and the old hourly revalidation used ~4.5k a day). Instead every page and API route renders on request (`dynamic = "force-dynamic"`), and Vercel's CDN caches the result:

- Pages (`/`, `/map`, `/plan`, `/about`, both OG images): `Vercel-CDN-Cache-Control: public, s-maxage=3600, stale-while-revalidate=600`, set in `web/next.config.ts`. (Next.js forces `Cache-Control: no-store` on dynamic pages, so the rule uses Vercel's own header, which its CDN reads first.)
- `/api/plan*`: `Cache-Control` with the same value, set in `web/app/api/plan/respond.ts`.
- After the hour, the next visitor still gets the cached copy instantly while a fresh one renders in the background, so nobody waits for Neon to wake.
- New data therefore shows up within about 70 minutes of landing, not right after the hourly job. Nothing calls the site after ingest any more.
- The "Live · updated X min ago" badge and the amber "Last updated X h ago" use the database's own write time and are aged in the browser every minute (`web/lib/useFreshness.ts`), so a cached page never overstates how fresh it is. The OG share images print their label at render time, so it can be up to ~70 minutes behind.
- Vercel → Usage → **ISR Writes** should stay near zero. If it climbs, something has added `revalidate`, `revalidatePath`/`revalidateTag` or `unstable_cache` back: `grep -rnE "revalidate|unstable_cache" web/app web/lib`.

## Yellow warning or red failure (the `hourly` job)

The hourly job reads four outside feeds: three from the City of Melbourne (`pedestrian`, `parking`, `sensors`) and one from Open-Meteo (`weather`). A city feed is tried 4 times and Open-Meteo 3 times before it counts as failed. The rules are in `pipeline/pulse/feedstatus.py`.

| What you see | What happened | What to do |
|---|---|---|
| **Green run with a yellow warning** `Feed failed: parking` (on the run's Summary page, under Annotations) | That one feed errored, timed out, sent no rows, or (parking) sent a frozen copy: no bay reporting for over 2 hours, see docs/data.md. The other feeds were saved and the site was refreshed. No email is sent. | Nothing. Pedestrian counts are re-read for the last 24 hours on every run, so the gap fills itself. A missed `parking` run leaves that hour out of `parking_hourly` for good; the live map just shows the previous hour's bays until the next run. |
| **Red run** with `Feed stale: parking` | The same feed has failed **3 runs in a row** (**6** for `weather`). GitHub emails you. While it stays down, later runs are yellow (`Feed still stale: parking`, with the run at which it goes red again), and every 24th run is red again: one email a day, not one an hour. | Open the dataset on https://data.melbourne.vic.gov.au (or https://open-meteo.com for `weather`). If it is down there too, wait: the first good run clears the count by itself. If it works there, the dataset id or its fields have changed: run `cd pipeline && ../.venv/bin/python fetch.py --dry-run` and read the error. |
| **Red run** with `All feeds failed` | All three city feeds failed in the same run, so nothing new was saved. | The same as above. The site keeps showing its last data with the amber "Last updated X h ago". |
| **Red run** ending in a Python traceback | A database write failed (Neon unreachable, a bad `DATABASE_URL`, a schema problem). | Copy the last lines of the log. Check https://neonstatus.com and the Neon console. |

Things worth knowing:

- "3 runs in a row" counts every run that fetches, including the :17 backup run and runs you start by hand. With the normal hourly schedule that is about 3 hours of outage.
- A long outage is red once, then once a day (every 24 runs). From 13 Dec 2026 the city's per-minute pedestrian dataset was empty for days: red every hour had sent an email every hour for an outage only the city could fix.
- Weather allows **6** runs in a row (about 6 hours). Open-Meteo has stalled for 3-4 hours at a time (26-28 Nov 2026) while the stored 48-hour forecast kept the Plan page working, so a shorter limit only sent emails that needed no action.
- The count lives in the `feed_status` table. To see it: `select * from feed_status;` in the Neon SQL Editor. `last_success_at` is the last time each feed was fetched and saved.
- To silence a known long outage, there is no switch: the red runs are the alarm. They stop on the first good fetch.
- A green run with a warning counts as a success for the :17 backup, so the backup does not retry the failed feed that hour.
- The later steps (weather, feed quality, summary) run whether the fetch step is green or red.

## The "far below normal" notice

**What it means.** The homepage headline, the stat card and the top of `/map` say *"Foot traffic is far below normal across most sensors. This may be severe weather, a major event, or a sensor feed issue."* They show raw counts with no "X% quieter" comparison, and each sensor reads "Comparison paused". The hourly job (`pipeline/feed_quality.py`) has flagged the current hour in the `feed_quality` table because **at least 60% of sensors read under half their typical count at the same time**, on a day that isn't a public holiday, after allowing for heavy rain. In the moment nobody can tell a storm or a big event from a fault in the city's feed, so the notice doesn't pick one. The rules and their thresholds are in `pipeline/pulse/quality.py`.

While an hour is flagged and not yet resolved:
- the summary sentence is the fixed notice (Gemini is not asked);
- the hour is left out of the site's "typical", so it can't drag next week's baseline down;
- the forecast model doesn't use it as history (it falls back to the next valid week), and it is dropped from training and from the rain effect. `predict.py`, `train.py` and `rain_effect.py` log how many hours were left out.

The notice clears by itself: once fewer than 25% of sensors are low, the next hourly run stops flagging.

**How it gets settled.** The city publishes its own hourly totals about a day later. Each morning, before the forecast, the `daily-forecast` workflow runs `pipeline/audit.py --resolve`, which compares every flagged hour with those totals and writes the outcome to `feed_quality.resolution`:

| Resolution | When | What happens |
|---|---|---|
| `confirmed_real` | our total is within 5% of the city's | The hour is unflagged (`anomaly = false`) and is normal data again everywhere. A real storm is exactly the heavy-rain evidence the rain effect needs. |
| `confirmed_fault` | our total is more than 5% below the city's | The live feed was incomplete. On the **site** the hour stays flagged (`anomaly = true`) until the repair below replaces our short counts with the city's, usually the next morning; then it is unflagged and used everywhere. The **model and the rain effect** use the hour at once, because they read the city's final figures. |
| *(empty)* | not published yet, ours is above the city's, or the hour was seeded | Nothing changes: the hour stays flagged and excluded everywhere. Unpublished hours are tried again the next day. |

Who leaves out what:

| | Unresolved flag | `confirmed_fault` | `confirmed_real` |
|---|---|---|---|
| Site: notice, "typical", comparisons (our live table) | left out | left out until repaired, then used | used |
| Forecast model: training and lag/typical history (city's figures) | left out | used | used |
| Rain effect (city's figures) | left out | used | used |

A resolution is final: neither the hourly check nor a `--backfill` re-assesses a resolved hour.

**The daily repair: our table always ends up with the city's figures.** After resolving, the same step sets every stored sensor-hour that is at least 2 days old (and within the last 4 days) to the city's published count, whether ours was lower or higher, and completes any old hour still marked partial. It prints `[repair] N sensor-hours in M hours set to the city's published figures`. The live feed is only ever a first draft: on 2–3 Oct 2026 the city's feed lost data and our re-reads overwrote correct counts with 1–5% of them, and from 7 Oct the oldest midnight hour was cut to its last 5 minutes (the feed starts at 13:55 UTC, which is 00:55 under daylight saving). Both are fixed at the source now (`pulse/aggregate.py`, `pulse/db.py`), and the repair catches anything else. On 16 Oct a one-off `audit.py --resolve --days 20` repaired 6,197 sensor-hours in 312 hours; afterwards all 430 compared hours matched the city's and the site's "typical" matched the city's to the person. **The daily backfill: hours we never stored are filled in.** When the live feed is down altogether (as from 13 Dec 2026), or one hourly run is missed, an hour has no rows at all and the repair above has nothing to correct. So the same step then looks for hours of the last 14 days with no stored row, at least 2 days old, and inserts the city's published counts for the sensors the live feed carries. It prints `[backfill] N hours with no stored counts …; M filled …, K not published yet`; the unpublished ones are tried again each morning until they are 14 days old. Its first run found the 1am hour missing on 1, 8, 9 and 12 Dec. To repair further back by hand: `cd pipeline && DATABASE_URL='…' ../.venv/bin/python audit.py --resolve --days 30`.

**Seeded hours are never resolved automatically.** Everything in `pedestrian_hourly` before Wed 30 Sep 2026, 3pm (`LIVE_FEED_SINCE` in `pipeline/audit.py`) was copied from the city's hourly dataset by `seed_history.py`, so comparing it with that dataset would always "agree". A flag on such an hour (the two Grand Final Saturday hours, 26 Sep 12pm and 1pm, are the only ones) stays flagged and excluded until you remove it by hand with the SQL in step 3 below. If the database is ever rebuilt and re-seeded, move `LIVE_FEED_SINCE` to the first hour the hourly job wrote.

**How to check by hand.**
1. See what is flagged: `cd pipeline && DATABASE_URL='…' ../.venv/bin/python feed_quality.py --backfill 3 --dry-run --verbose` prints every hour of the last 3 days with the share of low sensors. Nothing is written with `--dry-run`.
2. Compare with the city's own figures: `DATABASE_URL='…' ../.venv/bin/python audit.py`. Run like this it writes nothing; its first section says what the daily run will decide for each flagged hour ("really that quiet, to be unflagged", "the live feed was incomplete, to stay flagged", or "not in the city's hourly dataset yet"). Add `--resolve` to record those outcomes now instead of waiting for the morning run.
3. To overrule a flag or a resolution by hand, delete the rows and let the model use those hours again: `delete from feed_quality where hour >= '2026-10-01 05:00+00' and hour < '2026-10-01 16:00+00';` (times are UTC). To re-assess after changing a threshold, run `feed_quality.py --backfill 14`: it replaces the last 14 days of flags.
4. If the feed stays broken for days, the City of Melbourne Open Data team is the contact: https://data.melbourne.vic.gov.au (the dataset page has a "Contact" link).

## If a key leaks
- **Neon:** Roles → `neondb_owner` → Reset password → update `.env` + GitHub `DATABASE_URL`.
- **Gemini:** AI Studio → API Keys → delete → create new → update `.env` + GitHub `GEMINI_API_KEY`.
- **GitHub token:** https://github.com/settings/personal-access-tokens → Delete → make a new one → update BOTH cron-job.org jobs.
