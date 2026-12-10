// SEC EDGAR XBRL fundamentals, point in time. Pure functions shared by
// fetch.ts (builds the daily sec* series) and checks.ts (coverage report).
//
// Contract of the source (data.sec.gov/api/xbrl/companyfacts): every
// non-dimensional fact a company has filed, each with its period (`start`,
// `end`), the form it came in and the date it was `filed`. Restatements appear
// as new facts with a later `filed`. Nothing here may use a fact before its
// `filed` date.

const DAY = 86_400_000;

/** Revenue tags in priority order. `Revenues` first: it carries reserve income for issuers like Circle and Alphabet's 2025 switch. */
export const REV_TAGS = [
  "Revenues",
  "RevenueFromContractWithCustomerExcludingAssessedTax",
  "RevenueFromContractWithCustomerIncludingAssessedTax",
  "SalesRevenueNet",
  "TotalRevenuesAndOtherIncome",
];
export const NI_TAGS = ["NetIncomeLoss", "ProfitLoss"];
export const OCF_TAGS = ["NetCashProvidedByUsedInOperatingActivities", "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations"];
export const CAPEX_TAGS = ["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets"];
export const SHARES_SOURCES = [
  ["us-gaap", "WeightedAverageNumberOfDilutedSharesOutstanding"],
  ["us-gaap", "WeightedAverageNumberOfSharesOutstandingBasic"],
  ["dei", "EntityCommonStockSharesOutstanding"],
  ["us-gaap", "CommonStockSharesOutstanding"],
] as const;

export type Fact = { start?: string; end: string; filed: string; val: number; form: string };
export type Trimmed = { cik: string; entityName: string; usGaap: Record<string, Fact[]>; dei: Record<string, Fact[]> };

const FORM = /^(10-K|10-Q)/;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const FLOW_TAGS = [...REV_TAGS, ...NI_TAGS, ...OCF_TAGS, ...CAPEX_TAGS];
const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

function keepFacts(raw: unknown): Fact[] {
  if (!Array.isArray(raw)) return [];
  const out: Fact[] = [];
  for (const f of raw) {
    if (!isObj(f)) continue;
    const { start, end, filed, val, form } = f;
    if (typeof form !== "string" || !FORM.test(form)) continue;
    if (typeof val !== "number" || !Number.isFinite(val)) continue;
    if (typeof end !== "string" || !ISO.test(end) || end < "2022-01-01") continue;
    if (typeof filed !== "string" || !ISO.test(filed)) continue;
    out.push({ ...(typeof start === "string" && ISO.test(start) ? { start } : {}), end, filed, val, form });
  }
  return out;
}

/** Keep only the tags, forms and periods Folio uses (the raw companyfacts file is ~100x larger). */
export function trimCompanyFacts(raw: unknown): Trimmed | null {
  if (!isObj(raw) || !isObj(raw.facts)) return null;
  const gaap = isObj(raw.facts["us-gaap"]) ? raw.facts["us-gaap"] : {};
  const dei = isObj(raw.facts.dei) ? raw.facts.dei : {};
  const unit = (src: Record<string, unknown>, tag: string, u: string) => {
    const t = src[tag];
    return isObj(t) && isObj(t.units) ? keepFacts(t.units[u]) : [];
  };
  const out: Trimmed = { cik: String(raw.cik ?? "").padStart(10, "0"), entityName: String(raw.entityName ?? ""), usGaap: {}, dei: {} };
  for (const tag of FLOW_TAGS) {
    const fs = unit(gaap, tag, "USD");
    if (fs.length) out.usGaap[tag] = fs;
  }
  for (const [ns, tag] of SHARES_SOURCES) {
    const fs = unit(ns === "dei" ? dei : gaap, tag, "shares");
    if (fs.length) (ns === "dei" ? out.dei : out.usGaap)[tag] = fs;
  }
  return out;
}

export type TickerIndex = { byTicker: Map<string, { cik: string; title: string; primaryTicker: string }> };

/** SEC company_tickers.json → ticker lookup. The first ticker listed for a CIK is its primary (common) line. */
export function buildTickerIndex(secTickersJson: unknown): TickerIndex {
  const primary = new Map<string, string>();
  const byTicker: TickerIndex["byTicker"] = new Map();
  for (const row of isObj(secTickersJson) ? Object.values(secTickersJson) : []) {
    if (!isObj(row) || typeof row.ticker !== "string" || row.cik_str == null) continue;
    const cik = String(row.cik_str).padStart(10, "0");
    const ticker = row.ticker.toUpperCase();
    if (!primary.has(cik)) primary.set(cik, ticker);
    byTicker.set(ticker, { cik, title: String(row.title ?? ""), primaryTicker: primary.get(cik)! });
  }
  return { byTicker };
}

/** xStock symbol → CIK of its common stock, or null (preferreds, ETFs without a CIK, unknown tickers). */
export function resolveCommonCik(symbol: string, name: string, index: TickerIndex): string | null {
  if (/\b(PP|Preferred)\b/i.test(name)) return null;
  const base = symbol.toUpperCase().replace(/X$/, "");
  const dashed = base.replace(/\./g, "-");
  const matched = index.byTicker.has(base) ? base : index.byTicker.has(dashed) ? dashed : null;
  const hit = matched ? index.byTicker.get(matched)! : null;
  // A preferred line (STRCX, STRKX) shares MicroStrategy's CIK but is not its primary ticker.
  return hit && hit.primaryTicker === matched ? hit.cik : null;
}

export type Span = { start: string; end: string; filed: string; val: number; days: number; prio: number };

/** Every duration fact under `tags`, tagged with its tag's priority (0 = preferred). */
export function extractFlow(trimmed: Trimmed, tags: string[]): Span[] {
  const out: Span[] = [];
  tags.forEach((tag, prio) => {
    for (const f of trimmed.usGaap[tag] ?? []) {
      if (!f.start) continue;
      const days = Math.round((Date.parse(f.end) - Date.parse(f.start)) / DAY) + 1;
      out.push({ start: f.start, end: f.end, filed: f.filed, val: f.val, days, prio });
    }
  });
  return out;
}

/** Facts filed by `asOfIso`, one per period: the best tag, then the latest restatement. */
export function dedupKnown(facts: Span[], asOfIso: string): Span[] {
  const best = new Map<string, Span>();
  for (const f of facts) {
    if (f.filed > asOfIso) continue;
    const k = `${f.start}|${f.end}`;
    const b = best.get(k);
    if (!b || f.prio < b.prio || (f.prio === b.prio && f.filed > b.filed)) best.set(k, f);
  }
  return [...best.values()];
}

const near = (a: string | number, b: number, tol: number) => Math.abs((typeof a === "string" ? Date.parse(a) : a) - b) <= tol;
const isAnnual = (s: Span) => s.days >= 330 && s.days <= 385;
const isQuarter = (s: Span) => s.days >= 75 && s.days <= 105;
const maxFiled = (...ss: Span[]) => ss.reduce((m, s) => (s.filed > m ? s.filed : m), "");

/** Trailing twelve months ending exactly at `targetEnd`, from already-deduplicated spans. */
export function ttmAtEnd(spans: Span[], targetEnd: string): { ttm: number; filed: string } | null {
  const T = Date.parse(targetEnd);
  // 1. An annual period ending there.
  const ann = spans.find((s) => s.end === targetEnd && isAnnual(s));
  if (ann) return { ttm: ann.val, filed: ann.filed };
  // 2. Prior fiscal year + current year-to-date − prior year-to-date.
  const priors = spans.filter((s) => isAnnual(s) && s.end < targetEnd && T - Date.parse(s.end) <= 330 * DAY).sort((a, b) => b.end.localeCompare(a.end));
  for (const priorAnn of priors) {
    const P = Date.parse(priorAnn.end);
    const curYtd = spans.find((s) => s.end === targetEnd && !isAnnual(s) && near(s.start, P, 7 * DAY));
    if (!curYtd) continue;
    const prevYtd = spans.find(
      (s) => near(s.start, Date.parse(curYtd.start) - 365 * DAY, 15 * DAY) && near(s.end, T - 365 * DAY, 15 * DAY) && !isAnnual(s),
    );
    if (prevYtd) return { ttm: priorAnn.val + curYtd.val - prevYtd.val, filed: maxFiled(priorAnn, curYtd, prevYtd) };
  }
  // 3. Four consecutive discrete quarters.
  const chain: Span[] = [];
  let cur = spans.find((s) => s.end === targetEnd && isQuarter(s));
  while (cur && chain.length < 4) {
    chain.push(cur);
    const start = Date.parse(cur.start);
    cur = spans.find((s) => isQuarter(s) && near(s.end, start, 7 * DAY) && s.end < chain[chain.length - 1].start);
  }
  if (chain.length === 4) return { ttm: chain.reduce((a, s) => a + s.val, 0), filed: maxFiled(...chain) };
  return null;
}

/** Latest TTM known on `asOfIso` and its growth vs the TTM one year earlier. */
export function ttmAndYoyAsOf(facts: Span[], asOfIso: string): { ttm: number; end: string; filed: string; yoy: number | null } | null {
  const spans = dedupKnown(facts, asOfIso);
  const ends = [...new Set(spans.map((s) => s.end))].sort().reverse();
  for (const e of ends.slice(0, 3)) {
    const cur = ttmAtEnd(spans, e);
    if (!cur) continue;
    const target = Date.parse(e) - 365 * DAY;
    const prevEnd = ends.find((x) => near(x, target, 15 * DAY));
    const prev = prevEnd ? ttmAtEnd(spans, prevEnd) : null;
    return { ttm: cur.ttm, end: e, filed: cur.filed, yoy: prev && prev.ttm > 0 ? cur.ttm / prev.ttm - 1 : null };
  }
  return null;
}

export type StockSplit = { ratio: number; effectiveIso: string };

/** Latest share count known on `asOfIso`, by source priority. Facts under 1M are unscaled (e.g. in millions) and skipped. */
export function sharesAsOf(trimmed: Trimmed, asOfIso: string, split?: StockSplit): number | null {
  for (const [ns, tag] of SHARES_SOURCES) {
    const fs = ((ns === "dei" ? trimmed.dei : trimmed.usGaap)[tag] ?? [])
      .filter((f) => f.filed <= asOfIso && FORM.test(f.form) && f.val >= 1_000_000)
      .sort((a, b) => b.end.localeCompare(a.end) || b.filed.localeCompare(a.filed));
    if (fs.length) {
      const f = fs[0];
      // Scale pre-split share counts to match post-split CoinGecko prices.
      if (split && split.ratio >= 1.5 && f.end < split.effectiveIso && f.filed < split.effectiveIso) {
        return f.val * split.ratio;
      }
      return f.val;
    }
  }
  return null;
}

export type SecDaily = {
  secRevenueTtm: (number | null)[];
  secRevenueYoy: (number | null)[];
  secNetIncomeTtm: (number | null)[];
  secFcfTtm: (number | null)[];
  secShares: (number | null)[];
};

/**
 * Daily point-in-time fundamentals on the dataset axis (day 0 = `startMs`),
 * stepping only on filing dates; null before `fromDay`. Null overall when the
 * filer reports no operating revenue (ETFs, commodity trusts).
 */
export function buildSecDailySeries(trimmed: Trimmed, startMs: number, days: number, fromDay: number, split?: StockSplit): SecDaily | null {
  const rev = extractFlow(trimmed, REV_TAGS);
  if (rev.length === 0) return null;
  const ni = extractFlow(trimmed, NI_TAGS);
  const ocf = extractFlow(trimmed, OCF_TAGS);
  const capex = extractFlow(trimmed, CAPEX_TAGS);
  const iso = (d: number) => new Date(startMs + d * DAY).toISOString().slice(0, 10);
  const dayOf = (s: string) => Math.floor((Date.parse(s) - startMs) / DAY);
  const from = iso(fromDay);
  const filed = new Set([from]);
  for (const src of [trimmed.usGaap, trimmed.dei]) for (const fs of Object.values(src)) for (const f of fs) if (f.filed > from) filed.add(f.filed);
  const steps = [...filed].sort();
  const out: SecDaily = { secRevenueTtm: [], secRevenueYoy: [], secNetIncomeTtm: [], secFcfTtm: [], secShares: [] };
  for (const k of Object.keys(out) as (keyof SecDaily)[]) out[k] = new Array(days).fill(null);
  steps.forEach((s, i) => {
    const d0 = Math.max(fromDay, dayOf(s));
    const d1 = Math.min(days, i + 1 < steps.length ? dayOf(steps[i + 1]) : days);
    if (d0 >= d1) return;
    const r = ttmAndYoyAsOf(rev, s);
    const n = ttmAndYoyAsOf(ni, s);
    const o = ttmAndYoyAsOf(ocf, s);
    const c = ttmAndYoyAsOf(capex, s);
    const row = {
      secRevenueTtm: r?.ttm ?? null,
      secRevenueYoy: r?.yoy ?? null,
      secNetIncomeTtm: n?.ttm ?? null,
      secFcfTtm: o ? o.ttm - (c?.ttm ?? 0) : null,
      secShares: sharesAsOf(trimmed, s, split),
    };
    for (const k of Object.keys(out) as (keyof SecDaily)[]) out[k].fill(row[k], d0, d1);
  });
  return out;
}
