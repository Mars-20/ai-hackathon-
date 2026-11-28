/** Canonical UTC schedules for the protected application cron routes. */
export const CRON_SCHEDULES = {
  dataRetentionCleanup: "0 4 1 * *",
  erasureCompletion: "0 5 * * *",
  hardDeleteEmbeddings: "0 3 * * *",
  proactiveInsights: "15 3 * * *",
  weeklyAnalysis: "0 0 * * 0",
  weeklySummary: "0 1 * * 0",
} as const;
