import React from "react";
import {
  getFeedAnomaly,
  getForecasts,
  getLatestSummaryData,
  getRecentPedestrianHistory,
  pctFree,
  settledSensors,
  type SensorMeta,
} from "@/lib/db";
import { forDisplay, headline } from "@/lib/feed-anomaly";
import { getRainOutlook } from "@/lib/plan";
import { buildTime, countsAsOf, staleHeadline } from "@/lib/freshness";
import { buildSeriesBySensor, floorHour, HOUR_MS } from "@/lib/series";
import { HeroWrapper } from "@/components/landing/HeroWrapper";
import { StatStrip } from "@/components/landing/StatStrip";
import { CityRightNowMap, type SensorPoint } from "@/components/landing/CityRightNowMap";
import {
  BusiestSensorsSparklines,
  type SensorSparklineData,
} from "@/components/landing/BusiestSensorsSparklines";
import {
  CBDTomorrowForecast,
  type CBDHourlyForecastPoint,
} from "@/components/landing/CBDTomorrowForecast";
import { HowItWorksSection } from "@/components/landing/HowItWorksSection";
import { BuiltBySection } from "@/components/landing/BuiltBySection";

// Rendered on request and cached by Vercel's CDN for an hour (next.config.ts), not ISR.
export const dynamic = "force-dynamic";

// Every number on this page comes from the database. When something is
// missing the components show "Waiting for the next update", never a guess.
export default async function HomePage() {
  const [latestData, forecasts, history, rain] = await Promise.all([
    getLatestSummaryData(),
    getForecasts(9), // sparklines chart the last 8 hours
    getRecentPedestrianHistory(18),
    getRainOutlook(12),
  ]);
  const { pedestrian, parking, sensors: sensorMetaList, summary } = latestData;
  // Set when the pipeline flagged this hour as a fault in the city's feed: the page
  // then shows raw counts with a warning and makes no comparison with typical.
  const feedAnomaly = await getFeedAnomaly(pedestrian?.payload?.hour);

  const { now, renderedAt } = buildTime();
  // How old the figures are: the end of the hour they count, not the last write
  // (a frozen city feed was re-written hourly while its newest hour stayed put).
  const updatedAt = countsAsOf(pedestrian?.payload?.hour, pedestrian?.updatedAt);

  const sensorLookup = new Map<number, SensorMeta>();
  sensorMetaList?.payload?.forEach((s) => sensorLookup.set(s.location_id, s));

  // 1. Stat strip
  const liveSensors = forDisplay(pedestrian?.payload?.sensors ?? [], feedAnomaly);
  // Totals only use sensors that have finished reporting the hour, never a part-hour.
  const counted = settledSensors(pedestrian?.payload);
  const totalPedestrians = counted.length ? counted.reduce((acc, s) => acc + (s.count || 0), 0) : null;
  const sensorsActive = pedestrian?.payload?.coverage?.active ?? counted.length;

  const pctParkingFree = pctFree(parking);

  let busiestSpot: { name: string; count: number } | null = null;
  if (counted.length > 0) {
    const top = [...counted].sort((a, b) => (b.count || 0) - (a.count || 0))[0];
    busiestSpot = { name: sensorLookup.get(top.location_id)?.name ?? `Sensor #${top.location_id}`, count: top.count };
  }

  // 2. Sensor points for the SVG map
  const citySensors: SensorPoint[] = liveSensors
    .map((s) => {
      const meta = sensorLookup.get(s.location_id);
      if (!meta) return null;
      return { location_id: s.location_id, name: meta.name, lat: meta.lat, lon: meta.lon, count: s.count, typical: s.typical };
    })
    .filter((s): s is SensorPoint => s !== null);

  // 3. Sparklines for the 6 busiest sensors: the last 8 complete hours, each
  //    with that hour's own stored baseline.
  const recent = buildSeriesBySensor(history, forecasts, floorHour(now) - 8 * HOUR_MS, floorHour(now));
  const sparklineCards: SensorSparklineData[] = [...citySensors]
    .sort((a, b) => b.count - a.count)
    .slice(0, 6)
    .map((s) => ({
      location_id: s.location_id,
      name: s.name,
      count: s.count,
      typical: s.typical,
      pctDelta: s.typical && s.typical > 0 ? ((s.count - s.typical) / s.typical) * 100 : null,
      sparkline: (recent[s.location_id] ?? [])
        .filter((p) => p.actual !== null)
        .map((p) => ({ hour: p.hourLabel.split(" ")[1], actual: p.actual as number, typical: p.typical })),
    }));

  // 4. CBD-wide forecast for the next 24 hours
  const firstHour = floorHour(now) + HOUR_MS;
  const byHour = new Map<number, { predicted: number; typical: number; rows: number; baselines: number }>();
  for (const f of forecasts) {
    const t = Date.parse(f.hour);
    if (t < firstHour || t >= firstHour + 24 * HOUR_MS) continue;
    const agg = byHour.get(t) ?? { predicted: 0, typical: 0, rows: 0, baselines: 0 };
    agg.predicted += f.predicted_count;
    agg.rows += 1;
    if (f.baseline_count != null) {
      agg.typical += f.baseline_count;
      agg.baselines += 1;
    }
    byHour.set(t, agg);
  }
  const cbdForecastData: CBDHourlyForecastPoint[] = [...byHour.entries()]
    .sort(([a], [b]) => a - b)
    .map(([t, v]) => ({
      hourLabel: new Date(t)
        .toLocaleTimeString("en-AU", { hour: "numeric", hour12: true, timeZone: "Australia/Melbourne" })
        .replace(/\s/g, "")
        .toLowerCase(),
      hourIso: new Date(t).toISOString(),
      predicted: Math.round(v.predicted),
      // Only sum the baseline if every sensor in that hour has one.
      typical: v.baselines === v.rows ? Math.round(v.typical) : null,
    }));

  let forecastCallout: string | undefined;
  if (cbdForecastData.length > 0) {
    const peak = cbdForecastData.reduce((max, p) => (p.predicted > max.predicted ? p : max));
    const day = new Date(peak.hourIso).toLocaleDateString("en-AU", { weekday: "long", timeZone: "Australia/Melbourne" });
    forecastCallout = `Predicted peak at ${peak.hourLabel} on ${day}`;
    if (peak.typical) {
      const delta = ((peak.predicted - peak.typical) / peak.typical) * 100;
      forecastCallout += `, ${delta >= 0 ? "+" : ""}${delta.toFixed(0)}% relative to the 8-week baseline`;
    }
    forecastCallout += ".";
  }

  return (
    <main className="flex flex-col min-h-screen bg-[#05080D] text-slate-100 selection:bg-teal-500/30 selection:text-teal-200">
      {/* 1. WebGL2 Glass Headline Hero */}
      <HeroWrapper
        updatedAt={updatedAt}
        renderedAt={renderedAt}
        title="Melbourne, live."
        description={
          staleHeadline(pedestrian?.payload?.hour, now) ||
          headline(summary?.payload?.text, feedAnomaly) ||
          "See how busy the CBD is right now, and what the next 24 hours look like."
        }
        primaryAction={{ label: "Open the live map", href: "/map" }}
        secondaryAction={{ label: "How it works", href: "#how" }}
        planLink={{
          href: "/plan",
          label: rain
            ? `Rain likely ${rain.startLabel === "now" ? "now" : `from ${rain.startLabel}`} · Plan your day`
            : "Plan your next 36 hours",
        }}
        colors={["#05080D", "#00E5C7", "#2F6BFF", "#7C3AED", "#D6FFF7"]}
      />

      {/* 2. Glass Stat Strip overlapping Hero */}
      <StatStrip
        totalPedestrians={totalPedestrians}
        sensorCount={counted.length}
        sensorsActive={sensorsActive}
        feedAnomaly={feedAnomaly !== null}
        pctParkingFree={pctParkingFree}
        busiestSpot={busiestSpot}
        hourIso={pedestrian?.payload?.hour ?? null}
        updatedAt={updatedAt}
        renderedAt={renderedAt}
      />

      {/* 3. The City Right Now (SVG Real Coordinates) */}
      <CityRightNowMap sensors={citySensors} comparisonPaused={feedAnomaly !== null} />

      {/* 4. Right Now vs Usual (6 Recharts Sparklines) */}
      <BusiestSensorsSparklines sensors={sparklineCards} comparisonPaused={feedAnomaly !== null} />

      {/* 5. The next 24 hours, predicted (CBD-wide) */}
      <CBDTomorrowForecast data={cbdForecastData} calloutText={forecastCallout} />

      {/* 6. How it works (#how) */}
      <HowItWorksSection />

      {/* 7. Built By Section */}
      <BuiltBySection />
    </main>
  );
}
