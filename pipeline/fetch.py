"""Hourly ingest of City of Melbourne live pedestrian and parking data.

Pulls three feeds, aggregates them to hourly rows, and upserts:
  pedestrian_hourly  every hour of the last 24 per sensor (newest one is_partial),
                     so missed runs and partial hours heal on the next run
  parking_hourly     CBD-wide free/occupied/stale counts for this hour
  latest             slim current state for the website
Rows older than 90 days are trimmed. If a feed fails the others are still
saved, the run gets a warning annotation naming the feed, and the script exits
0. A parking feed whose newest bay report is over 2 hours old counts as failed
(frozen), so an old reading is never stored as a new hour. It exits 1 (red) only
if every feed failed, the same feed has just failed three runs in a row (then
once a day while it stays down), or a database write failed (see
pulse/feedstatus.py).
"""

from __future__ import annotations

import argparse
import sys
from dataclasses import dataclass, field
from datetime import datetime

from pulse import aggregate, api, feedstatus
from pulse.aggregate import HourCount
from pulse.timeutil import HOUR, UTC, floor_hour, local

# The per-minute feed holds ~26 h (~10 MB). Re-reading 24 h every run means a
# run GitHub skipped, or a cron that fired late, costs nothing: the next run
# re-writes every hour it missed. Upserts make re-writing idempotent.
WINDOW_HOURS = 24

FEEDS = ("pedestrian", "parking", "sensors")


class FrozenFeed(Exception):
    """The feed answers, but with the same old data (see aggregate.FROZEN_AFTER)."""


@dataclass
class Feeds:
    now: datetime
    pedestrian: list[HourCount] | None = None
    # Newest minute each sensor has reported: tells a finished hour from one still arriving.
    watermarks: dict[int, datetime] = field(default_factory=dict)
    bays: list[dict] | None = None
    # When the parking feed has frozen: its bays, every one marked stale.
    frozen_bays: list[dict] | None = None
    sensors: list[dict] | None = None
    failures: dict[str, str] = field(default_factory=dict)  # feed -> why it failed

    @property
    def complete_hour(self) -> datetime | None:
        done = [h.hour for h in self.pedestrian or [] if not h.is_partial]
        return max(done) if done else None


def collect(now: datetime | None = None) -> Feeds:
    """Download and aggregate every feed; record failures instead of raising."""
    feeds = Feeds(now=now or datetime.now(UTC))
    window_start = floor_hour(feeds.now) - WINDOW_HOURS * HOUR

    def attempt(name, fn):
        print(f"[{name}] fetching")
        try:
            result = fn()
        except Exception as exc:  # noqa: BLE001 - one bad feed must not block the rest
            print(f"[{name}] FAILED: {exc}", file=sys.stderr)
            feeds.failures[name] = f"{type(exc).__name__}: {exc}"
            return None
        if not result:
            print(f"[{name}] FAILED: no usable rows", file=sys.stderr)
            feeds.failures[name] = "no usable rows"
            return None
        return result

    def pedestrian():
        rows = api.export(api.PEDESTRIAN_MINUTES, where=f"sensing_datetime >= {api.odsql_ts(window_start)}")
        feeds.watermarks = aggregate.sensor_watermarks(rows)
        return aggregate.pedestrian_hourly(rows, window_start)

    def parking():
        rows = api.export(api.PARKING)
        bays = aggregate.slim_parking(rows, feeds.now)
        newest = aggregate.newest_bay_update(rows)
        if bays and (newest is None or newest < feeds.now - aggregate.FROZEN_AFTER):
            # No hour is stored (it would repeat an old reading), but the map is told
            # that no bay's status is current, so the site shows no "% free".
            feeds.frozen_bays = [{**b, "stale": True} for b in bays]
            since = f"{local(newest):%a %d %b %H:%M %Z}" if newest else "ever"
            raise FrozenFeed(f"the feed is frozen: no bay has reported since {since}")
        return bays

    feeds.pedestrian = attempt("pedestrian", pedestrian)
    feeds.bays = attempt("parking", parking)
    feeds.sensors = attempt(
        "sensors", lambda: aggregate.slim_sensors(api.export(api.SENSOR_LOCATIONS))
    )
    return feeds


def pedestrian_payload(feeds: Feeds, typicals: dict[int, float]) -> dict:
    """The latest complete hour for the website.

    Each sensor says whether it has `settled`: finished reporting that hour.
    Totals and comparisons with typical use settled sensors only, so a sensor
    that is still uploading can't make the CBD look quiet. `coverage` says how
    many of the sensors seen in the last 24 hours that is.
    """
    hour = feeds.complete_hour
    sensors = [
        {
            "location_id": h.location_id,
            "count": h.count,
            "typical": round(typicals[h.location_id]) if h.location_id in typicals else None,
            "settled": aggregate.is_settled(feeds.watermarks.get(h.location_id), hour),
        }
        for h in feeds.pedestrian
        if h.hour == hour
    ]
    return {
        "hour": hour.isoformat(),
        "sensors": sensors,
        "coverage": {
            "reporting": sum(1 for s in sensors if s["settled"]),
            "active": len({h.location_id for h in feeds.pedestrian}),
        },
    }


def report(feeds: Feeds) -> None:
    if feeds.pedestrian:
        by_hour: dict[datetime, list[HourCount]] = {}
        for h in feeds.pedestrian:
            by_hour.setdefault(h.hour, []).append(h)
        ordered = sorted(by_hour.items())
        print(
            f"[pedestrian] {len(ordered)} hours ({local(ordered[0][0]):%a %H:00} - "
            f"{local(ordered[-1][0]):%a %H:00 %Z}), {len(feeds.pedestrian):,} sensor-hours"
        )
        for hour, rows in ordered[-2:]:
            flag = "partial" if rows[0].is_partial else "complete"
            print(
                f"[pedestrian] {local(hour):%a %d %b %H:00 %Z} ({flag}): "
                f"{len(rows)} sensors, {sum(r.count for r in rows):,} pedestrian counts"
            )
        if feeds.complete_hour:
            done = sum(1 for lid, at in feeds.watermarks.items() if aggregate.is_settled(at, feeds.complete_hour))
            print(f"[pedestrian] {done} of {len(feeds.watermarks)} sensors have finished reporting the latest complete hour")
    if feeds.bays:
        stats = aggregate.parking_hourly(feeds.bays)
        pct = f"{stats['pct_free']:.0%}" if stats["pct_free"] is not None else "n/a"
        print(
            f"[parking] {len(feeds.bays):,} bays: {stats['bays_free']:,} free, "
            f"{stats['bays_occupied']:,} occupied, {stats['bays_stale']:,} stale -> {pct} free"
        )
        print(f"[parking] latest payload row: {feeds.bays[0]}")
    if feeds.sensors:
        print(f"[sensors] {len(feeds.sensors)} locations, e.g. {feeds.sensors[0]}")


def save(feeds: Feeds) -> dict:
    """Write every feed that arrived; return the failed feeds' streaks (db.record_feed_runs).

    A database error is not caught: it ends the run red.
    """
    from pulse import db

    with db.connect() as conn:
        # One transaction per source so a failure in one can't roll back another.
        if feeds.pedestrian:
            with conn.transaction():
                db.upsert_pedestrian_hours(conn, feeds.pedestrian)
                typicals = db.typicals_for(conn, feeds.complete_hour) if feeds.complete_hour else {}
                if feeds.complete_hour:
                    db.upsert_latest(conn, "pedestrian", pedestrian_payload(feeds, typicals))
            reporting = {h.location_id for h in feeds.pedestrian}
            print(
                f"[pedestrian] saved {len(feeds.pedestrian)} hourly rows; "
                f"typical known for {len(reporting & typicals.keys())} of {len(reporting)} sensors"
            )
        if feeds.bays:
            with conn.transaction():
                db.upsert_parking_hour(conn, floor_hour(feeds.now), aggregate.parking_hourly(feeds.bays))
                db.upsert_latest(conn, "parking", feeds.bays)
            print(f"[parking] saved {len(feeds.bays):,} bays")
        elif feeds.frozen_bays:
            with conn.transaction():
                db.upsert_latest(conn, "parking", feeds.frozen_bays)
            print(f"[parking] feed frozen: {len(feeds.frozen_bays):,} bays saved for the map, all stale; no hour stored")
        if feeds.sensors:
            with conn.transaction():
                db.upsert_latest(conn, "sensors", feeds.sensors)
            print(f"[sensors] saved {len(feeds.sensors)} locations")
        with conn.transaction():
            deleted = db.trim(conn)
        print(f"trimmed rows older than {db.RETENTION_DAYS} days: {deleted}")
        # Last, so a feed only counts as a success once its rows are in the database.
        with conn.transaction():
            return db.record_feed_runs(
                conn, ok=[f for f in FEEDS if f not in feeds.failures], failed=list(feeds.failures)
            )


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--dry-run", action="store_true", help="fetch and aggregate only; no database")
    args = parser.parse_args()

    feeds = collect()
    report(feeds)
    streaks = {}
    if args.dry_run:
        print("dry run: nothing written")
    else:
        streaks = save(feeds)

    return feedstatus.exit_code(feeds.failures, streaks, all_failed=len(feeds.failures) == len(FEEDS))


if __name__ == "__main__":
    sys.exit(main())
