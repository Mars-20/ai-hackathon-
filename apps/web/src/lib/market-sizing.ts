// Client-safe pure helpers for the market_sizing SSE card (spec §5.1b).
export interface MarketTier {
  calculation_method?: string;
  value?: string;
  [key: string]: unknown;
}
export interface MarketSizingLike {
  tam?: MarketTier;
  sam?: MarketTier;
  som?: MarketTier;
}

export function pickCalculationMethod(sizing: MarketSizingLike | null | undefined): string | null {
  const som = sizing?.som?.calculation_method?.trim();
  if (som) return som;
  const sam = sizing?.sam?.calculation_method?.trim();
  if (sam) return sam;
  const tam = sizing?.tam?.calculation_method?.trim();
  if (tam) return tam;
  return null;
}

export function extractHttpUrls(text: string): string[] {
  return text.match(/https?:\/\/[^\s)]+/g) ?? [];
}
