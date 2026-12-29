import Link from "next/link";
import { getTranslations } from "next-intl/server";

import KpiCard from "@/components/admin/KpiCard";
import { runAdminQuery } from "@/lib/admin-dal";
import { queryImprovementOverview } from "@/lib/admin-queries/improvement";
import { withLocale, type AppLocale } from "@/lib/i18n-path";

const WINDOWS = ["7d", "30d", "90d"] as const;

type WindowKey = (typeof WINDOWS)[number];

function windowDays(value: string | string[] | undefined): {
  key: WindowKey;
  days: number;
} {
  const raw = Array.isArray(value) ? value[0] : value;
  if (raw === "7d") return { key: "7d", days: 7 };
  if (raw === "90d") return { key: "90d", days: 90 };
  return { key: "30d", days: 30 };
}

interface TrendPoint {
  day: string;
  signals: number;
  successes: number;
  failures: number;
}

interface PackRow {
  packId: string;
  total: number;
  successRate: number | null;
  averageLatencyMs: number;
  failures: number;
}

interface WeeklyReportRow {
  workspaceId: string | null;
  rangeStart: string;
  rangeEnd: string;
  generatedAt: string;
  totalSignals: number;
  successRate: number | null;
  negativeFeedback: number;
}

interface ImprovementData {
  kpis: {
    totalSignals: number;
    successRate: number | null;
    negativeFeedback: number;
    rejectedClaims: number;
    packsTracked: number;
  };
  trends: TrendPoint[];
  packs: PackRow[];
  weeklyReports: WeeklyReportRow[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function narrowImprovement(body: unknown): ImprovementData | null {
  if (!isRecord(body)) return null;
  const kpis = body["kpis"];
  if (!isRecord(kpis)) return null;

  const totalSignals = asNumber(kpis["totalSignals"]);
  const successRate = kpis["successRate"] === null ? null : asNumber(kpis["successRate"]);
  const negativeFeedback = asNumber(kpis["negativeFeedback"]);
  const rejectedClaims = asNumber(kpis["rejectedClaims"]);
  const packsTracked = asNumber(kpis["packsTracked"]);
  if (
    totalSignals === null ||
    (successRate === null && kpis["successRate"] !== null) ||
    negativeFeedback === null ||
    rejectedClaims === null ||
    packsTracked === null
  ) {
    return null;
  }

  const rawTrends = body["trends"];
  if (!Array.isArray(rawTrends)) return null;
  const trends: TrendPoint[] = [];
  for (const entry of rawTrends) {
    if (!isRecord(entry)) continue;
    const day = entry["day"];
    const signals = asNumber(entry["signals"]);
    const successes = asNumber(entry["successes"]);
    const failures = asNumber(entry["failures"]);
    if (typeof day !== "string" || signals === null) continue;
    trends.push({
      day,
      signals,
      successes: successes ?? 0,
      failures: failures ?? 0,
    });
  }

  const rawPacks = body["packs"];
  if (!Array.isArray(rawPacks)) return null;
  const packs: PackRow[] = [];
  for (const entry of rawPacks) {
    if (!isRecord(entry)) continue;
    const packId = entry["packId"];
    const total = asNumber(entry["total"]);
    if (typeof packId !== "string" || total === null) continue;
    packs.push({
      packId,
      total,
      successRate: asNumber(entry["successRate"]),
      averageLatencyMs: asNumber(entry["averageLatencyMs"]) ?? 0,
      failures: asNumber(entry["failures"]) ?? 0,
    });
  }

  const rawReports = body["weeklyReports"];
  if (!Array.isArray(rawReports)) return null;
  const weeklyReports: WeeklyReportRow[] = [];
  for (const entry of rawReports) {
    if (!isRecord(entry)) continue;
    const rangeStart = entry["rangeStart"];
    const rangeEnd = entry["rangeEnd"];
    const generatedAt = entry["generatedAt"];
    const totalSignals = asNumber(entry["totalSignals"]);
    if (
      typeof rangeStart !== "string" ||
      typeof rangeEnd !== "string" ||
      typeof generatedAt !== "string" ||
      totalSignals === null
    ) continue;
    weeklyReports.push({
      workspaceId: typeof entry["workspaceId"] === "string" ? entry["workspaceId"] : null,
      rangeStart,
      rangeEnd,
      generatedAt,
      totalSignals,
      successRate: entry["successRate"] === null ? null : asNumber(entry["successRate"]),
      negativeFeedback: asNumber(entry["negativeFeedback"]) ?? 0,
    });
  }

  return {
    kpis: {
      totalSignals,
      successRate,
      negativeFeedback,
      rejectedClaims,
      packsTracked,
    },
    trends,
    packs,
    weeklyReports,
  };
}

function TrendChart({
  points,
  label,
  description,
}: {
  points: TrendPoint[];
  label: string;
  description: string;
}) {
  const width = 720;
  const height = 180;
  const max = Math.max(1, ...points.map((point) => point.signals));
  const slot = points.length > 0 ? width / points.length : width;
  const barWidth = Math.max(2, slot * 0.6);

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="w-full h-44"
      role="img"
      aria-label={label}
    >
      <desc>{description}</desc>
      <line
        x1={0}
        y1={height - 20}
        x2={width}
        y2={height - 20}
        className="stroke-white/10"
      />
      {points.map((point, index) => {
        const barHeight = (point.signals / max) * (height - 40);
        const x = index * slot + (slot - barWidth) / 2;
        const y = height - 20 - barHeight;
        return (
          <g key={point.day}>
            <desc>{`${point.day}: ${point.signals} signals, ${point.successes} successes, ${point.failures} failures`}</desc>
            <rect
              x={x}
              y={y}
              width={barWidth}
              height={Math.max(1, barHeight)}
              rx={2}
              className="fill-brand-500/70"
            />
            <text
              x={x + barWidth / 2}
              y={height - 6}
              textAnchor="middle"
              className="fill-slate-500 text-[10px]"
            >
              {point.day.slice(5)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

export default async function AdminImprovementPage({
  searchParams,
  params,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const appLocale: AppLocale = locale === "ar" ? "ar" : "en";
  const raw = await searchParams;
  const { key, days } = windowDays(raw["window"]);
  const t = await getTranslations("admin.improvement");

  const result = await runAdminQuery((deps) => queryImprovementOverview(deps, days));
  const data = result.ok === true ? narrowImprovement(result.data) : null;
  const loadError =
    result.ok === true
      ? data === null
        ? t("badShape")
        : null
      : (result.error.message ?? t("loadFailed"));

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black mb-1">
            {t("titlePrefix")} <span className="gradient-text">{t("titleAccent")}</span>
          </h1>
          <p className="text-sm text-slate-400">{t("subtitle")}</p>
        </div>
        <div className="flex items-center gap-2">
          {WINDOWS.map((w) => (
            <Link
              key={w}
              href={withLocale(`/admin/improvement?window=${w}`, appLocale)}
              className={`text-xs px-3 py-1.5 rounded-xl border ${
                w === key
                  ? "border-brand-500/40 text-brand-200 bg-brand-500/10"
                  : "border-white/10 text-slate-400 hover:text-slate-200"
              }`}
            >
              {w === "7d" ? t("window7d") : w === "30d" ? t("window30d") : t("window90d")}
            </Link>
          ))}
          <a
            href={`/api/admin/improvement/signals?days=${days}`}
            download
            className="text-brand-400 hover:text-brand-300"
          >
            {t("downloadJson")}
          </a>
        </div>
      </header>

      {loadError !== null || data === null ? (
        <div className="glass rounded-2xl p-10 text-center border border-red-500/20">
          <p className="text-red-300 text-sm">{loadError ?? t("loadFailed")}</p>
        </div>
      ) : (
        <>
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
            <KpiCard
              label={t("kpiTotalSignals")}
              value={String(data.kpis.totalSignals)}
              hint={t("kpiTotalSignalsHint")}
            />
            <KpiCard
              label={t("kpiSuccessRate")}
              value={
                data.kpis.successRate === null
                  ? "—"
                  : `${Math.round(data.kpis.successRate * 100)}%`
              }
              hint={t("kpiSuccessRateHint")}
            />
            <KpiCard
              label={t("kpiNegativeFeedback")}
              value={String(data.kpis.negativeFeedback)}
              hint={t("kpiNegativeFeedbackHint")}
            />
            <KpiCard
              label={t("kpiRejectedClaims")}
              value={String(data.kpis.rejectedClaims)}
              hint={t("kpiRejectedClaimsHint")}
            />
          </div>

          <section className="glass rounded-2xl p-5 border border-white/5 mb-8">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-bold text-sm">{t("trendTitle")}</h2>
              <span className="text-xs text-slate-500">{t("packsTracked", { count: data.kpis.packsTracked })}</span>
            </div>
            {data.trends.length === 0 ? (
              <p className="text-sm text-slate-500 py-8 text-center">{t("empty")}</p>
            ) : (
              <TrendChart
                points={data.trends}
                label={t("trendTitle")}
                description={t("trendDescription")}
              />
            )}
          </section>

          <section className="glass rounded-2xl p-5 border border-white/5">
            <h2 className="font-bold text-sm mb-4">{t("packsTitle")}</h2>
            {data.packs.length === 0 ? (
              <p className="text-sm text-slate-500 py-8 text-center">{t("empty")}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-slate-500 text-xs uppercase">
                      <th className="text-left py-2 pr-4">{t("packColumn")}</th>
                      <th className="text-right py-2 px-4">{t("signalsColumn")}</th>
                      <th className="text-right py-2 px-4">{t("successRateColumn")}</th>
                      <th className="text-right py-2 px-4">{t("latencyColumn")}</th>
                      <th className="text-right py-2 px-4">{t("failuresColumn")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.packs.map((pack) => (
                      <tr key={pack.packId} className="border-t border-white/5">
                        <td className="py-2 pr-4 font-medium">{pack.packId}</td>
                        <td className="py-2 px-4 text-right">{pack.total}</td>
                        <td className="py-2 px-4 text-right text-brand-300">
                          {pack.successRate === null ? "—" : `${Math.round(pack.successRate * 100)}%`}
                        </td>
                        <td className="py-2 px-4 text-right">{Math.round(pack.averageLatencyMs)}ms</td>
                        <td className="py-2 px-4 text-right">{pack.failures}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="glass rounded-2xl p-5 border border-white/5">
            <h2 className="font-bold text-sm mb-4">{t("weeklyReportsTitle")}</h2>
            {data.weeklyReports.length === 0 ? (
              <p className="text-sm text-slate-500 py-6 text-center">
                {t("weeklyReportsEmpty")}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-slate-500 text-xs uppercase">
                      <th className="text-left py-2 pr-4">{t("reportPeriodColumn")}</th>
                      <th className="text-left py-2 px-4">{t("reportWorkspaceColumn")}</th>
                      <th className="text-right py-2 px-4">{t("signalsColumn")}</th>
                      <th className="text-right py-2 px-4">{t("successRateColumn")}</th>
                      <th className="text-right py-2 pl-4">{t("kpiNegativeFeedback")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.weeklyReports.map((report) => (
                      <tr
                        key={`${report.workspaceId ?? "platform"}:${report.rangeStart}`}
                        className="border-t border-white/5"
                      >
                        <td className="py-2 pr-4">
                          {report.rangeStart.slice(0, 10)} – {report.rangeEnd.slice(0, 10)}
                        </td>
                        <td className="py-2 px-4 font-mono text-xs">
                          {report.workspaceId?.slice(0, 8) ?? "—"}
                        </td>
                        <td className="py-2 px-4 text-right">{report.totalSignals}</td>
                        <td className="py-2 px-4 text-right text-brand-300">
                          {report.successRate === null
                            ? "—"
                            : `${Math.round(report.successRate * 100)}%`}
                        </td>
                        <td className="py-2 pl-4 text-right">{report.negativeFeedback}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
