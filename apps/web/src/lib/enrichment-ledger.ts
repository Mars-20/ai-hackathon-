export async function wasRecentlyEnriched(
  domain: string,
  days = 7,
  db?: { query: (domain: string) => Promise<{ at: string }[]> }
): Promise<boolean> {
  if (!db) return false;
  try {
    const rows = await db.query(domain.toLowerCase());
    const cutoff = Date.now() - days * 86400 * 1000;
    return rows.some((r) => new Date(r.at).getTime() > cutoff);
  } catch { return false; }
}
