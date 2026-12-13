"""When the city's feed freezes, the homepage says how old its figures are.

From 12 Dec 2026 the city's sensors stopped updating; the homepage kept saying
"Melbourne's CBD is 11% quieter than a typical Saturday at 5pm" for days, as if
it were now. Runs web/lib/freshness.ts with Node 22.18+ (no packages needed).
"""

import json
import subprocess

import pytest

from test_plan_recommendations import WEB, node_version

pytestmark = pytest.mark.skipif(node_version() < (22, 18), reason="needs Node 22.18+ to run web/lib/freshness.ts")

HOUR = "2026-12-12T06:00:00Z"  # Sat 12 Dec, 5pm AEDT


def call(expr: str):
    script = f'const f = await import("./lib/freshness.ts"); console.log(JSON.stringify({expr}));'
    done = subprocess.run(
        ["node", "--no-warnings", "--input-type=module", "-e", script], cwd=WEB, capture_output=True, text=True, timeout=60
    )
    assert done.returncode == 0, done.stderr
    return json.loads(done.stdout)


def test_old_figures_get_a_headline_that_says_when_they_are_from():
    text = call(f'f.staleHeadline("{HOUR}", Date.parse("2026-12-13T19:47:00Z"))')
    assert text == "The city's sensors haven't sent new counts since Saturday 12 Dec, 5pm. The figures below are from that hour."


def test_current_figures_keep_the_stored_sentence():
    assert call(f'f.staleHeadline("{HOUR}", Date.parse("2026-12-12T08:30:00Z"))') is None  # 90 min after the hour ended


def test_the_badge_counts_from_the_hour_not_from_a_frozen_feed_being_rewritten():
    assert call(f'f.countsAsOf("{HOUR}", new Date("2026-12-13T14:07:46Z"))') == "2026-12-12T07:00:00.000Z"
    assert call(f'f.countsAsOf("{HOUR}", new Date("2026-12-12T06:58:00Z"))') == "2026-12-12T06:58:00.000Z"
