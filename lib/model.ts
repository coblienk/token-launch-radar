// Pre-Token Radar model.
//
// Input: the sealed DefiLlama snapshot (758 protocols, a 40-protocol watchlist of large
// pre-token protocols). Output: a ranked board of protocols that record no token yet,
// each with an implied launch value and a concrete farm plan.
//
// The value model is calibrated on the snapshot itself, not on constants picked by hand:
// protocols whose token already trades tell us what the market pays per dollar of TVL in
// each category (median mcap/TVL of the live set). A pre-token protocol is then valued at
// its category's multiple, adjusted for its own 7-day TVL momentum, how long it has run
// without a token, and how many chains it operates on:
//
//   implied = tvl_usd x category_multiple x momentum x maturity x breadth
//
//   category_multiple  median mcap/TVL of live-token protocols in the same category,
//                      blended toward the global median when the category has few comps,
//                      clamped to [0.05, 3.0]
//   momentum           1 + clamp(change_7d, -50, 100) / 100 x 0.35
//   maturity           0.70 + 0.30 x min(age_days, 730) / 730   (unknown age: 0.85)
//   breadth            1 + 0.02 x min(chains - 1, 5)
//
// No protocol name is special-cased anywhere: the same function scores every row, and the
// board covers the whole watchlist plus the strongest pre-token protocols below the floor.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export const MODEL_VERSION = 'radar-comps-1';
export const EARLY_ROWS = 200;
export const LIVE_ROWS = 30;

const DAY_MS = 86_400_000;
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;
const EXCLUDED_CATEGORIES = new Set([
  'Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking',
  'Restaked BTC', 'CEX', 'Stablecoin Wrapper',
]);

export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** A protocol the radar may rank: pre-token and not a wrapped/staked/bridged product. */
export function isRankable(p: SnapshotProtocol): boolean {
  return (
    isPreToken(p) &&
    !(p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) &&
    !VERSIONED.test(p.name) &&
    !WRAPPED_WORD.test(p.name) &&
    !EXCHANGE_PREFIX.test(p.name)
  );
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

function median(values: number[]): number {
  const sorted = [...values].sort((x, y) => x - y);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export interface CompStats {
  global_multiple: number;
  live_count: number;
  by_category: Record<string, { multiple: number; comps: number; median_ratio: number }>;
}

/** What the market pays per TVL dollar, per category, from protocols whose token trades. */
export function compStats(snapshot: Snapshot): CompStats {
  const ratiosByCategory = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of snapshot.protocols) {
    if (isPreToken(p) || p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd < 5_000_000) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    if (!Number.isFinite(ratio) || ratio < 0.02 || ratio > 20) continue;
    all.push(ratio);
    const key = p.category ?? 'Other';
    const list = ratiosByCategory.get(key) ?? [];
    list.push(ratio);
    ratiosByCategory.set(key, list);
  }
  const globalMultiple = all.length > 0 ? median(all) : 0.25;
  const byCategory: CompStats['by_category'] = {};
  for (const [category, ratios] of ratiosByCategory) {
    const med = median(ratios);
    // Shrink thin categories toward the global median so one outlier comp cannot set a price.
    const weight = ratios.length >= 8 ? 0.75 : ratios.length >= 4 ? 0.6 : ratios.length >= 2 ? 0.4 : 0.1;
    const blended = weight * med + (1 - weight) * globalMultiple;
    byCategory[category] = {
      multiple: clamp(round4(blended), 0.05, 3.0),
      comps: ratios.length,
      median_ratio: round4(med),
    };
  }
  return { global_multiple: round4(clamp(globalMultiple, 0.05, 3.0)), live_count: all.length, by_category: byCategory };
}

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const round2 = (n: number): number => Math.round(n * 1e2) / 1e2;

export interface Valuation {
  implied: number;
  multiple: number;
  comps: number;
  momentum: number;
  maturity: number;
  breadth: number;
  age: number | null;
  signal: number;
  confidence: 'high' | 'medium' | 'low';
}

export function valueProtocol(p: SnapshotProtocol, snapshot: Snapshot, comps: CompStats): Valuation {
  const cat = comps.by_category[p.category ?? 'Other'];
  const multiple = cat ? cat.multiple : comps.global_multiple;
  const compCount = cat ? cat.comps : 0;
  const age = ageDays(snapshot.as_of, p.listed_at);
  const growth = clamp(p.change_7d ?? 0, -50, 100);
  const momentum = 1 + (growth / 100) * 0.35;
  const maturity = age === null ? 0.85 : 0.7 + 0.3 * (Math.min(age, 730) / 730);
  const breadth = 1 + 0.02 * Math.min(Math.max(p.chains.length - 1, 0), 5);
  const implied = Math.max(1, Math.round(p.tvl_usd * multiple * momentum * maturity * breadth));

  // Signal 0-100: how farmable the setup looks, separate from how big the prize is.
  // Size (log TVL), momentum, time running tokenless, chain reach, and comp depth.
  const sizeScore = clamp((Math.log10(Math.max(p.tvl_usd, 1)) - 6.7) / 2.8, 0, 1) * 40;
  const momentumScore = clamp((growth + 20) / 60, 0, 1) * 25;
  const ageScore = age === null ? 8 : clamp(age / 730, 0, 1) * 20;
  const breadthScore = clamp(p.chains.length / 6, 0, 1) * 10;
  const compScore = clamp(compCount / 10, 0, 1) * 5;
  const signal = Math.round(sizeScore + momentumScore + ageScore + breadthScore + compScore);
  const confidence: Valuation['confidence'] =
    compCount >= 8 && age !== null && p.change_7d !== null ? 'high' : compCount >= 3 ? 'medium' : 'low';

  return {
    implied,
    multiple: round4(multiple),
    comps: compCount,
    momentum: round4(momentum),
    maturity: round4(maturity),
    breadth: round4(breadth),
    age,
    signal,
    confidence,
  };
}

// ---- farm plans -------------------------------------------------------------

function capitalFor(tvl: number): number {
  if (tvl >= 1_000_000_000) return 250;
  if (tvl >= 250_000_000) return 150;
  if (tvl >= 50_000_000) return 100;
  return 50;
}

function holdDaysFor(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

function coreAction(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('curator') || c.includes('allocator'))
    return `Deposit $${capital} of USDC into a ${name} vault on ${chain} and keep the vault shares in the wallet.`;
  if (c.includes('rwa'))
    return `Mint or buy $${capital} of the ${name} yield asset on ${chain} and hold it in the wallet.`;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral'))
    return `Supply $${capital} of USDC to ${name} on ${chain}, then borrow a small amount against it and repay.`;
  if (c.includes('dex'))
    return `Provide $${capital} of liquidity to a main ${name} pool on ${chain} and keep the LP position open.`;
  if (c.includes('restak') || c.includes('staking'))
    return `Stake $${capital} of the staking asset through ${name} on ${chain} and keep the receipt token.`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('basis'))
    return `Deposit $${capital} of USDC as margin on ${name} and run one small delta-neutral hedge.`;
  if (c.includes('prediction'))
    return `Fund the wallet with $${capital} and take one real market position on ${name}.`;
  if (c.includes('insurance'))
    return `Buy $${capital} of cover through ${name} on ${chain} and keep the policy active.`;
  if (c.includes('payment'))
    return `Route $${capital} of real payments through ${name} on ${chain} across several days.`;
  if (c.includes('yield'))
    return `Deposit $${capital} into a ${name} yield vault on ${chain} and leave the position compounding.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

function weeklyAction(p: SnapshotProtocol): string {
  const c = (p.category ?? '').toLowerCase();
  if (c.includes('dex')) return 'one swap through the pool plus a small liquidity top-up';
  if (c.includes('lend') || c.includes('cdp')) return 'a small extra supply or borrow-and-repay cycle';
  if (c.includes('curator') || c.includes('allocator') || c.includes('yield'))
    return 'a small vault top-up or a rebalance between two vaults';
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('basis'))
    return 'one small trade that opens and closes cleanly';
  return 'one genuine product action (deposit, swap, stake or vote)';
}

/** Six concrete steps derived from the protocol's own record: category, chain, TVL, age. */
export function farmSteps(p: SnapshotProtocol, age: number | null): string[] {
  const chain = p.chains.length > 0 ? p.chains[0]! : 'its main chain';
  const capital = capitalFor(p.tvl_usd);
  const hold = holdDaysFor(age);
  const secondChain = p.chains.length > 1 ? p.chains[1]! : null;
  const steps = [
    `Create a fresh wallet used only for farming, fund it on ${chain}, and store the seed phrase offline. Cost: under $3 of gas. Time: 5 minutes.`,
    `${coreAction(p, capital, chain)} Cost: $${capital} of capital plus a few dollars of gas. Time: 15 minutes to set up.`,
    `Repeat ${weeklyAction(p)} once a week so the wallet shows sustained, organic activity. Cost: about $2 of gas a week. Time: 10 minutes a week.`,
    secondChain
      ? `Mirror a smaller position on ${secondChain} as well; multi-chain users are usually counted in more snapshots. Cost: $25 plus bridge and gas fees. Time: 15 minutes.`
      : `Keep the position open at least ${hold} days so it spans more than one likely snapshot window. Cost: the $${capital} stays deployed. Time: ${hold} days.`,
    `Hold at least ${hold} days in total, then check only the official ${p.name} site or docs for a points page or claim link; never pay to claim. Cost: nothing to check. Time: 10 minutes.`,
    `Log the wallet, dates, amounts and transaction hashes in a farm journal so the position can be repeated, topped up or unwound. Cost: nothing but the log. Time: 5 minutes.`,
  ];
  return steps.map((s) => (s.length > 600 ? `${s.slice(0, 596)}...` : s));
}

// ---- board ------------------------------------------------------------------

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  watchlist: boolean;
  implied_value_usd: number;
  signal: number;
  confidence: string;
  model: {
    category_multiple: number;
    comps: number;
    momentum_multiplier: number;
    maturity_multiplier: number;
    breadth_multiplier: number;
  };
  scenarios: { airdrop_pool_5pct_usd: number; airdrop_pool_10pct_usd: number; airdrop_pool_15pct_usd: number };
  farm_steps: string[];
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  symbol: string | null;
  tvl_usd: number;
  mcap_usd: number;
  ratio: number;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  protocols_scanned: number;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_comp_count: number;
  global_multiple: number;
  implied_total_usd: number;
  category_multiples: { category: string; multiple: number; comps: number }[];
  rows: BoardRow[];
  live: LiveRow[];
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const comps = compStats(snapshot);
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const watchlist = new Set(snapshot.watchlist);

  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = bySlug.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd)
    .map((p) => ({ p, v: valueProtocol(p, snapshot, comps) }))
    .sort((a, b) => b.v.implied - a.v.implied || (a.p.slug < b.p.slug ? -1 : 1))
    .slice(0, EARLY_ROWS);
  for (const { p } of early) chosen.set(p.slug, p);

  const scored = [...chosen.values()]
    .map((p) => ({ p, v: valueProtocol(p, snapshot, comps) }))
    .sort((a, b) => b.v.implied - a.v.implied || (a.p.slug < b.p.slug ? -1 : 1));

  const board: BoardRow[] = scored.map(({ p, v }, i) => ({
    rank: i + 1,
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d === null ? null : round2(p.change_7d),
    listed_at: p.listed_at,
    age_days: v.age,
    watchlist: watchlist.has(p.slug),
    implied_value_usd: v.implied,
    signal: v.signal,
    confidence: v.confidence,
    model: {
      category_multiple: v.multiple,
      comps: v.comps,
      momentum_multiplier: v.momentum,
      maturity_multiplier: v.maturity,
      breadth_multiplier: v.breadth,
    },
    scenarios: {
      airdrop_pool_5pct_usd: Math.round(v.implied * 0.05),
      airdrop_pool_10pct_usd: Math.round(v.implied * 0.1),
      airdrop_pool_15pct_usd: Math.round(v.implied * 0.15),
    },
    farm_steps: farmSteps(p, v.age),
  }));

  const live: LiveRow[] = snapshot.protocols
    .filter((p) => !isPreToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0))
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      symbol: p.symbol,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd!,
      ratio: round4(p.mcap_usd! / Math.max(p.tvl_usd, 1)),
    }));

  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    protocols_scanned: snapshot.protocols.length,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: board.filter((r) => !r.watchlist).length,
    live_comp_count: comps.live_count,
    global_multiple: comps.global_multiple,
    implied_total_usd: board.reduce((sum, r) => sum + r.implied_value_usd, 0),
    category_multiples: Object.entries(comps.by_category)
      .map(([category, s]) => ({ category, multiple: s.multiple, comps: s.comps }))
      .sort((a, b) => b.multiple - a.multiple),
    rows: board,
    live,
  };
  return { board, radar };
}

// ---- snapshot parsing and board validation ----------------------------------

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  if (board.length < 100 || board.length > 4000) return `the board holds ${board.length} rows, outside 100..4000`;
  for (let i = 0; i < board.length; i++) {
    if (board[i]!.rank !== i + 1) return `rank ${i + 1} is ${board[i]!.rank}`;
    if (i > 0 && board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
    const steps = board[i]!.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${board[i]!.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${board[i]!.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(board[i]!.implied_value_usd) || board[i]!.implied_value_usd <= 0) return `${board[i]!.slug} has a bad implied value`;
  }
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) return 'all rows share one implied value';
  return null;
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
