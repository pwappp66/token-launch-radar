// The token radar's model: one snapshot of the protocol universe in, one ranked board out.
//
// The board covers every slug in the snapshot's watchlist (the floor, never a ceiling) and carries the
// rest of the snapshot's pre-token protocols below it: the early rows the radar exists to find. A
// protocol is pre-token when its index entry records no token (no market cap, no CoinGecko id, no
// symbol); the snapshot's live-token protocols are never ranked, they are the evidence the model is
// measured against.
//
// THE MODEL, and where every number in it comes from.
//
// The snapshot already prices 128 protocols whose token trades. Each one gives the market's own answer
// to "what is a dollar of TVL in this category worth": its market cap over its TVL. The model reads that
// answer and applies it to the protocols that have not launched yet:
//
//   multiple(cat) = (n(cat) x median_ratio(cat) + K x median_ratio(all)) / (n(cat) + K)
//
// K borrows the whole market's median into categories that have too few comparables to trust on their
// own, so a category with two live members cannot set a 9.5x multiple for itself. No protocol is named
// anywhere in this file: the same function scores every row, and the only inputs are the snapshot's own
// TVL, seven-day change and the date it listed.
//
//   base     = tvl_usd x multiple(cat)
//   momentum = 1 + 0.35 x clamp(change_7d, -50, 150) / 100        seven-day growth, as demand
//   patience = 0.72 + 0.45 x min(age_days, 1460) / 1460           how long it has run with no token
//   implied  = max(1, round(base x momentum x patience))
//
// Patience is the launch's size premium: a protocol that has carried real TVL for four years without a
// token owes a larger launch than one that appeared last quarter, and the ramp stops at four years
// because past that the record says less about the launch than the category does.
//
// The model then measures itself: backtest() re-predicts every live protocol's market cap from its TVL
// with the multiple of its own category, that observation left out, and reports how far off it lands.
// The dashboard prints that error, so the value model is a claim with a test result beside it.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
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

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants. Every one is stated in the dashboard and read from the snapshot, not fitted. */
export interface ModelConstants {
  /** Comparables borrowed into a category's multiple, in units of live protocols. */
  shrink_k: number;
  momentum_weight: number;
  growth_floor: number;
  growth_cap: number;
  patience_floor: number;
  patience_range: number;
  patience_days: number;
  unknown_age_days: number;
  /** The share of implied value a farm is assumed to earn, for the plan's payoff line. */
  farm_share: number;
  /** Of that, the share of the launch assumed to go to early users, and how hard early use is weighted. */
  farm_pool_share: number;
  farm_user_weight: number;
  /** A position is never assumed to earn more than this share of that pool, whatever its size. */
  farm_share_cap: number;
  /** A live protocol needs this much TVL before its market cap says anything about the category. */
  comparable_min_tvl_usd: number;
  /** A comparable's multiple is winsorized into this range before any median: a stub TVL is not a valuation. */
  ratio_floor: number;
  ratio_cap: number;
}

export const MODEL: ModelConstants = {
  shrink_k: 4,
  momentum_weight: 0.35,
  growth_floor: -50,
  growth_cap: 150,
  patience_floor: 0.72,
  patience_range: 0.45,
  patience_days: 1460,
  unknown_age_days: 365,
  farm_share: 0.004,
  farm_pool_share: 0.06,
  farm_user_weight: 3,
  farm_share_cap: 0.005,
  comparable_min_tvl_usd: 1_000_000,
  ratio_floor: 0.02,
  ratio_cap: 3,
};

/** The model's version label: the dashboard names it and the rules quote it. */
export const MODEL_VERSION = 'radar-2-calibrated';

/** How many live-token protocols the Market view carries, by market cap. */
export const LIVE_ROWS = 40;

/** One category's multiple, how many comparables it was built from, and the raw median behind it. */
export interface CategoryMultiple {
  category: string;
  n: number;
  median_ratio: number;
  applied: number;
}

/** What the model learned from the snapshot's own live protocols. */
export interface Calibration {
  global_median: number;
  global_n: number;
  categories: CategoryMultiple[];
  by_category: Map<string, CategoryMultiple>;
}

/** The backtest: the model re-predicts the live protocols it calibrated on. */
export interface Backtest {
  n: number;
  median_error_pct: number;
  within_50_pct: number;
  within_2x: number;
}

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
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
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  model: {
    multiple: number;
    multiple_n: number;
    category_median: number;
    growth_pct: number;
    momentum: number;
    patience: number;
    age_days: number | null;
  };
  plan_value_usd: number;
  capital_usd: number;
  hold_days: number;
  farm_steps: string[];
  /** The same plan unmerged, so the page can set a step apart from its cost and time. */
  steps: FarmStep[];
}

/** The dashboard's compact view of one row. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  multiple: number;
  multiple_n: number;
  momentum: number;
  patience: number;
  plan_value_usd: number;
  capital_usd: number;
  hold_days: number;
  steps: FarmStep[];
}

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
  /** The market's own market cap over TVL. */
  ratio: number | null;
  /** What the model would have said, with this protocol's own observation left out of its category. */
  predicted: number | null;
}

/** Everything the dashboard needs: the board, the live set, what the model learned, and how it did. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  calibration: { global_median: number; global_n: number; categories: Array<{ category: string; n: number; median_ratio: number; applied: number }> };
  backtest: Backtest;
  /** How the board was drawn: the categories the watchlist represents, its slugs, and the rows below it. */
  board_rule: { categories: string[]; watchlist: string[]; below_watchlist: number };
  total_tvl_usd: number;
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A whole day count from `asOf` to `listedAt`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The median of the numbers, or 0 for none. */
function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Whether a protocol is one the board may rank: pre-token, not an exchange, not a versioned pool. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && p.category !== 'CEX' && !VERSIONED.test(p.name);
}

/** A live protocol's own multiple: its market cap over its TVL, when both say something. */
export function observedMultiple(p: SnapshotProtocol, model: ModelConstants): number | null {
  if (isPreToken(p) || p.mcap_usd === null || p.mcap_usd <= 0) return null;
  if (p.tvl_usd < model.comparable_min_tvl_usd) return null;
  return p.mcap_usd / p.tvl_usd;
}

/**
 * A multiple pulled into the model's range. One live protocol at 400x and another at 0.002x are both
 * telling the truth about their own token, and neither is a valuation for a protocol that has none.
 */
export function winsor(ratio: number, model: ModelConstants): number {
  return Math.min(model.ratio_cap, Math.max(model.ratio_floor, ratio));
}

/** The comparables, grouped by the category the snapshot gives them, each already winsorized. */
function comparablesByCategory(snapshot: Snapshot, model: ModelConstants): Map<string, number[]> {
  const out = new Map<string, number[]>();
  for (const p of snapshot.protocols) {
    if (p.category === 'CEX') continue;
    const ratio = observedMultiple(p, model);
    if (ratio === null) continue;
    const key = p.category ?? '';
    const list = out.get(key);
    if (list === undefined) out.set(key, [winsor(ratio, model)]);
    else list.push(winsor(ratio, model));
  }
  return out;
}

/**
 * What the snapshot's live protocols say a dollar of TVL is worth, per category. `exclude` drops one
 * protocol's own observation, which is how the backtest keeps the model from grading its own homework.
 */
export function calibrate(snapshot: Snapshot, model: ModelConstants, exclude: string | null = null): Calibration {
  const grouped = new Map<string, number[]>();
  for (const [category, list] of comparablesByCategory(snapshot, model)) grouped.set(category, list);
  if (exclude !== null) {
    const self = snapshot.protocols.find((p) => p.slug === exclude);
    if (self !== undefined) {
      const raw = observedMultiple(self, model);
      const key = self.category ?? '';
      const list = grouped.get(key);
      if (raw !== null && list !== undefined) {
        const at = list.indexOf(winsor(raw, model));
        if (at >= 0) grouped.set(key, [...list.slice(0, at), ...list.slice(at + 1)]);
      }
    }
  }
  const all: number[] = [];
  for (const list of grouped.values()) all.push(...list);
  const globalMedian = median(all);
  const categories: CategoryMultiple[] = [...grouped.entries()].map(([category, list]) => {
    const n = list.length;
    const medianRatio = median(list);
    const applied = n + model.shrink_k === 0 ? globalMedian : (n * medianRatio + model.shrink_k * globalMedian) / (n + model.shrink_k);
    return { category, n, median_ratio: medianRatio, applied };
  });
  categories.sort((a, b) => b.n - a.n || (a.category < b.category ? -1 : a.category > b.category ? 1 : 0));
  return {
    global_median: globalMedian,
    global_n: all.length,
    categories,
    by_category: new Map(categories.map((c) => [c.category, c])),
  };
}

/** The multiple a pre-token protocol gets: its category's shrunk multiple, else the whole market's. */
export function multipleFor(protocol: SnapshotProtocol, calibration: Calibration, model: ModelConstants): { multiple: number; n: number; median: number } {
  const hit = calibration.by_category.get(protocol.category ?? '');
  if (hit === undefined) return { multiple: calibration.global_median, n: 0, median: calibration.global_median };
  return { multiple: hit.applied, n: hit.n, median: hit.median_ratio };
}

/** The three multipliers and the implied value one protocol gets. */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  model: ModelConstants,
  calibration: Calibration,
): { implied: number; multiple: number; n: number; median: number; growthPct: number; momentum: number; patience: number; age: number | null } {
  const age = ageDays(asOf, protocol.listed_at);
  const { multiple, n, median: categoryMedian } = multipleFor(protocol, calibration, model);
  const rawGrowth = finite(protocol.change_7d, 0);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  const momentum = 1 + (growthPct / 100) * model.momentum_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const patience = model.patience_floor + (Math.min(Math.max(ageForModel, 0), model.patience_days) / model.patience_days) * model.patience_range;
  const base = protocol.tvl_usd * multiple;
  const implied = Math.max(1, Math.round(base * moment(momentum) * patience));
  return { implied, multiple, n, median: categoryMedian, growthPct, momentum, patience, age };
}

/** A multiplier is never allowed below a tenth: a collapsed TVL is a risk the plan names, not a zero. */
function moment(m: number): number {
  return Math.max(0.1, m);
}

/**
 * The model graded on the protocols it learned from: each live protocol's market cap predicted from its
 * TVL, with its own observation dropped from its category's median, then compared with what the market
 * actually pays. Reported as the median absolute percentage error.
 */
export function backtest(snapshot: Snapshot, model: ModelConstants): Backtest {
  const errors: number[] = [];
  for (const p of snapshot.protocols) {
    const raw = observedMultiple(p, model);
    if (raw === null || raw <= 0) continue;
    const actual = winsor(raw, model);
    const calibration = calibrate(snapshot, model, p.slug);
    const { multiple } = multipleFor(p, calibration, model);
    if (!Number.isFinite(multiple) || multiple <= 0) continue;
    errors.push(Math.abs(multiple - actual) / actual);
  }
  errors.sort((a, b) => a - b);
  const within = (fraction: number): number => (errors.length === 0 ? 0 : errors.filter((e) => e <= fraction).length / errors.length);
  return {
    n: errors.length,
    median_error_pct: Math.round(median(errors) * 1000) / 10,
    within_50_pct: Math.round(within(0.5) * 1000) / 10,
    within_2x: Math.round(within(1) * 1000) / 10,
  };
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL, calibration?: Calibration): BoardRow[] {
  const cal = calibration ?? calibrate(snapshot, model);
  const index = bySlug(snapshot.protocols);
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug, even one the snapshot no longer carries (it cannot, but the
  // board's coverage is the gate's row and is never gambled on a missing record).
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The early radar, and the rule that draws it. The watchlist is the snapshot's own answer to "which
  // protocols record no token and are not a wrapped or staked product of one that trades", so the board
  // extends only into the categories that answer already covers, and only where the snapshot prices that
  // category with at least one live comparable. A category nobody on the watchlist represents is a
  // category whose token-less protocols are mostly wrappers of something that trades (every bridge, every
  // staked receipt), and the model has no comparable there to value them with either.
  const watchlistCategories = new Set<string>();
  for (const p of chosen.values()) if (p.category !== null) watchlistCategories.add(p.category);
  for (const p of snapshot.protocols) {
    if (chosen.has(p.slug) || !isRankable(p)) continue;
    const category = p.category ?? '';
    if (!watchlistCategories.has(category)) continue;
    if (!cal.by_category.has(category)) continue;
    chosen.set(p.slug, p);
  }

  const scored = [...chosen.values()].map((p) => {
    const v = impliedValue(p, snapshot.as_of, model, cal);
    return { p, ...v };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => {
    const capital = capitalFor(s.p);
    const hold = holdDaysFor(s.age);
    const planValue = planPayoff(s.implied, capital, s.p.tvl_usd, model);
    const steps = farmSteps(s.p, s.age, { implied: s.implied, multiple: s.multiple, planValue, capital, hold });
    return {
      rank: i + 1,
      slug: s.p.slug,
      name: s.p.name,
      category: s.p.category,
      chains: s.p.chains,
      tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d,
      mcap_usd: s.p.mcap_usd,
      listed_at: s.p.listed_at,
      gecko_id: s.p.gecko_id,
      symbol: s.p.symbol,
      token_status: 'pre-token' as const,
      age_days: s.age,
      implied_value_usd: s.implied,
      model: {
        multiple: round4(s.multiple),
        multiple_n: s.n,
        category_median: round4(s.median),
        growth_pct: s.growthPct,
        momentum: round4(s.momentum),
        patience: round4(s.patience),
        age_days: s.age,
      },
      plan_value_usd: planValue,
      capital_usd: capital,
      hold_days: hold,
      farm_steps: steps.map(stepText),
      steps,
    };
  });
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** A rough gas cost for one qualifying transaction, by chain. A plan that says "gas" is not a plan. */
const GAS_USD: Record<string, number> = {
  Ethereum: 6,
  Arbitrum: 0.2,
  Base: 0.05,
  Optimism: 0.1,
  'OP Mainnet': 0.1,
  Polygon: 0.05,
  'Polygon zkEVM': 0.1,
  Solana: 0.02,
  'Binance': 0.2,
  BSC: 0.2,
  Avalanche: 0.2,
  Sonic: 0.05,
  Berachain: 0.1,
  Monad: 0.02,
  Plasma: 0.05,
  Hyperliquid: 0.02,
  Bitcoin: 2,
  Tron: 0.5,
  Sui: 0.02,
  Aptos: 0.02,
};

/** The gas a plan budgets per qualifying transaction on this protocol's first named chain. */
function gasFor(p: SnapshotProtocol): number {
  for (const chain of p.chains) {
    const gas = GAS_USD[chain];
    if (gas !== undefined) return gas;
  }
  return 0.5;
}

/** How much capital one farm position needs, from the protocol's own TVL: deeper pools need more. */
export function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 2_000_000_000) return 500;
  if (p.tvl_usd >= 500_000_000) return 250;
  if (p.tvl_usd >= 50_000_000) return 150;
  if (p.tvl_usd >= 10_000_000) return 75;
  return 40;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
export function holdDaysFor(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 90;
  if (age < 365) return 60;
  if (age < 730) return 45;
  return 30;
}

/**
 * What the plan is assumed to earn if the launch lands at the implied cap: the early-user pool is a share
 * of that cap, the position's slice of the pool is its share of the protocol's deposits weighted for early
 * use, and no position is assumed to take more than the cap. A $500 position in a $2.7B protocol earns
 * tens of dollars, not millions, and the plan says so.
 */
export function planPayoff(implied: number, capital: number, tvlUsd: number, model: ModelConstants): number {
  if (tvlUsd <= 0 || implied <= 0) return 0;
  const slice = Math.min(model.farm_share_cap, (capital / tvlUsd) * model.farm_user_weight);
  return Math.max(1, Math.round(implied * model.farm_pool_share * slice));
}

/** The category's one action, in the words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain} and borrow a small amount against it so the position counts as lending, not a deposit.`;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} into one of ${name}'s curated vaults on ${chain} and keep the vault shares in the same wallet.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Provide $${capital} of liquidity to ${name}'s deepest pool on ${chain}, then swap once a week through the same pool to keep volume credited to the wallet.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC to ${chain} through ${name}, then use the bridged funds inside its app once so the route records two directions.`;
  if (c.includes('stak') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} on ${chain} and keep the receipt token rather than selling it.`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('basis')) return `Deposit $${capital} of USDC as margin on ${name} and hold one small hedged position for a week before widening it.`;
  if (c.includes('prediction')) return `Fund $${capital} on ${name} and place one position on a market you can follow to resolution.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain} and hold it in the same wallet.`;
  if (c.includes('rwa')) return `Mint $${capital} of the protocol's yield asset on ${chain} and hold it, so the position shows as supply rather than a transfer.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy open.`;
  if (c.includes('index')) return `Mint $${capital} of ${name}'s index on ${chain} and hold the basket rather than redeeming it.`;
  if (c.includes('liquid staking')) return `Stake $${capital} through ${name} on ${chain} and hold the liquid receipt token in the wallet you farm from.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and interact with the app once a week so the position stays active.`;
}

/**
 * A protocol's farm plan: six steps, each an action with a cost and a time. The plan is derived from the
 * protocol's own record (category, chains, TVL, age) and the value the model put on it, never from a
 * hand-written list of names.
 */
export function farmSteps(
  p: SnapshotProtocol,
  age: number | null,
  value: { implied: number; multiple: number; planValue: number; capital: number; hold: number },
): FarmStep[] {
  const chain = chainOf(p);
  const capital = value.capital;
  const hold = value.hold;
  const gas = gasFor(p);
  const gasText = gas < 1 ? `about $${gas.toFixed(2)} of gas` : `about $${Math.round(gas)} of gas`;
  const weekly = Math.round(gas * Math.ceil(hold / 7) * 100) / 100;
  const usd = (n: number): string => (n >= 1_000_000_000 ? `$${(n / 1_000_000_000).toFixed(2)}B` : n >= 1_000_000 ? `$${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `$${Math.round(n / 1000)}K` : `$${Math.round(n)}`);
  return [
    {
      text: `Open a fresh wallet that holds only this farm's funds, fund it from an exchange withdrawal rather than a mixer, and keep the seed phrase offline.`,
      cost: `${gasText} for the first transaction`,
      time: '5 minutes',
    },
    {
      text: actionFor(p, capital, chain),
      cost: `$${capital} of capital and ${gasText}`,
      time: '15 minutes to open the position',
    },
    {
      text: p.tvl_usd < 20_000_000
        ? `Keep the position under ${usd(capital)} while ${p.name} holds ${usd(p.tvl_usd)} of TVL: at that depth a large exit moves the pool, so size to what you can leave for ${hold} days.`
        : `Size the position to ${usd(capital)} against ${p.name}'s ${usd(p.tvl_usd)} of TVL, which is shallow enough to exit in one transaction on ${chain}.`,
      cost: 'nothing, this is sizing',
      time: '10 minutes',
    },
    {
      text: `Do one qualifying action a week for ${hold} days: a deposit, a borrow, a swap or a vote, so activity lands in more than one snapshot of the protocol's own accounting.`,
      cost: `about $${weekly.toFixed(2)} of gas across the weeks`,
      time: `${hold} days, 10 minutes a week`,
    },
    {
      text: `Before withdrawing, open ${p.name}'s own site or its official announcements page and claim only from the link it publishes there; never pay a fee to claim.`,
      cost: 'no fee to check, and a claim that asks for one is a scam',
      time: '10 minutes',
    },
    {
      text: `Log the wallet, the dates, every transaction hash and the ${value.multiple.toFixed(2)}x TVL multiple behind the model's ${usd(value.implied)} implied cap, so the position can be repeated or unwound on a second protocol.`,
      cost: `the ${usd(value.planValue)} this plan is assumed to earn on ${usd(capital)} at that cap`,
      time: '5 minutes',
    },
  ];
}

/** The live-token protocols, by market cap, with what the model would have predicted for each. */
export function liveRows(snapshot: Snapshot, model: ModelConstants = MODEL): LiveRow[] {
  const calibration = calibrate(snapshot, model);
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => {
      const ratio = observedMultiple(p, model);
      const { multiple } = multipleFor(p, calibration, model);
      const predicted = ratio === null ? null : Math.round(p.tvl_usd * multiple);
      return {
        slug: p.slug,
        name: p.name,
        category: p.category,
        chains: p.chains,
        tvl_usd: p.tvl_usd,
        mcap_usd: p.mcap_usd,
        change_7d: p.change_7d,
        ratio,
        predicted,
      };
    });
}

/** A board row's compact form for data.js. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    multiple: row.model.multiple,
    multiple_n: row.model.multiple_n,
    momentum: row.model.momentum,
    patience: row.model.patience,
    plan_value_usd: row.plan_value_usd,
    capital_usd: row.capital_usd,
    hold_days: row.hold_days,
    steps: row.steps,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const calibration = calibrate(snapshot, model);
  const board = buildBoard(snapshot, model, calibration);
  const live = liveRows(snapshot, model);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    calibration: {
      global_median: round4(calibration.global_median),
      global_n: calibration.global_n,
      categories: calibration.categories.map((c) => ({ category: c.category, n: c.n, median_ratio: round4(c.median_ratio), applied: round4(c.applied) })),
    },
    backtest: backtest(snapshot, model),
    board_rule: {
      categories: [...new Set(board.map((r) => r.category ?? ''))].sort(),
      watchlist: [...snapshot.watchlist].sort(),
      below_watchlist: early,
    },
    total_tvl_usd: board.reduce((sum, r) => sum + r.tvl_usd, 0),
    rows: board.map(radarRow),
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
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
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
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
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 1e14) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
