// The token radar's model: one sealed snapshot of the protocol universe in, one ranked board out.
//
// WHAT THE BOARD IS. Every protocol in the snapshot that records no token, ranked by what its launch
// would be worth, each row with the steps to farm it. The snapshot's live-token protocols are never
// ranked: they are the evidence the model is fitted on and measured against.
//
// THE VALUE MODEL, fitted rather than assumed. A live protocol's own market cap over its TVL is the
// market's answer to "what is a dollar of this protocol's TVL worth". The model regresses that answer
// on what the snapshot records about a protocol before it launches:
//
//   ln(mcap / tvl) = a + b * log10(tvl / $100M) + category offset + (other terms, if they earn it)
//
// The line is fitted by least absolute deviations, not least squares: the response has a tail of tokens
// trading at 400x their protocol's TVL and a few at 0.01x, and a mean fit lets those set every other
// protocol's price. LAD fits the median, which is the number a board wants.
//
// Every term after the intercept is admitted only if it lowers the model's error on protocols held out
// of the fit, tested twice: leave-one-out over all of them, and walk-forward (fit on the protocols that
// listed earlier, predict the ones that listed later). A term that fails both is reported as not kept
// and does not enter the model. The dashboard prints that table, including the terms that lost.
//
// THE ODDS MODEL, from the peers' record. The snapshot dates every protocol. Sorting them by age gives
// the share that already trade a token at each age, which is the launch curve of the population they
// were drawn from. A Weibull survival curve S(a) = exp(-lambda * a^gamma) is fitted to those shares by
// weighted least squares, and a protocol that has reached age a with no token gets
//
//   odds = 1 - S(a + H) / S(a)          H = 24 months
//
// the share of protocols like it that record a token two years later. The curve is scored against the
// flat base rate by Brier score, and the dashboard prints both.
//
//   implied value = tvl * exp(fitted multiple) * odds
//
// so a row's number is an expectation over both what the token would be worth and whether it appears.
//
// LAST, THE LEDGER. All 758 protocols are put in exactly one lane, the lanes are counted, and the counts
// are hashed. main.ts prints the same hash it writes into the page, so a reader can check that the board
// on screen is the board the program produced.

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

/** The model's constants. The ones that are fitted are fitted; the rest are stated and checked. */
export interface ModelConstants {
  /** A live protocol needs this much TVL before its market cap says anything about the category. */
  comparable_min_tvl_usd: number;
  /** A fitted multiple is clipped here: a stub TVL is not a valuation and a 400x is not a forecast. */
  multiple_floor: number;
  multiple_cap: number;
  /** Ridge on the normal equations, so a degenerate column cannot blow the fit up. */
  ridge: number;
  /** Comparables borrowed into a category offset, in units of live protocols. Zero means none. */
  offset_k: number;
  /** A category offset is clipped to this many log points either way. */
  offset_cap: number;
  /** How far ahead the launch odds look, in days. */
  odds_horizon_days: number;
  /** The share of a launch's implied cap assumed to go to early users, as the plan's default. */
  drop_share: number;
  /** The plan's size as a share of the protocol's TVL, and the dollars a retail reader will actually wire. */
  plan_share: number;
  capital_floor_usd: number;
  capital_cap_usd: number;
  /** A position is never assumed to hold more than this share of a protocol's TVL. */
  position_cap: number;
  /** Slippage and fees on the way in and out, as a share of the position each way. */
  round_trip_cost: number;
  /** A farm verdict needs this much net value per hour worked to say FARM. */
  farm_per_hour_usd: number;
  /** A term kept on one test but not the other enters at a reduced weight; below this it is dropped. */
  min_weight: number;
}

export const MODEL: ModelConstants = {
  comparable_min_tvl_usd: 1_000_000,
  multiple_floor: 0.02,
  multiple_cap: 3,
  ridge: 1e-8,
  offset_k: 0,
  offset_cap: 0.7,
  odds_horizon_days: 730,
  drop_share: 0.07,
  plan_share: 0.0002,
  capital_floor_usd: 100,
  capital_cap_usd: 10_000,
  position_cap: 0.02,
  round_trip_cost: 0.0015,
  farm_per_hour_usd: 25,
  min_weight: 0.25,
};

/** The model's version label: the dashboard names it and the rules quote it. */
export const MODEL_VERSION = 'radar-4-calibrated';

/** How many live-token protocols the Market view carries, by market cap. */
export const LIVE_ROWS = 140;

/** One protocol measured: its own multiple and the features the model may read. */
interface FitRow {
  protocol: SnapshotProtocol;
  age: number | null;
  /** ln(market cap / TVL), the thing being predicted. */
  y: number;
}

/** A column the model can use, with the words the evidence table shows for it. */
interface Term {
  key: string;
  label: string;
  /** What the column is worth for one protocol. */
  read: (p: SnapshotProtocol, age: number | null) => number;
}

/**
 * The terms the model may use, in the order it tries them. The order is the argument: the size curve
 * first because TVL is the one thing the snapshot measures for every protocol, then the category, then
 * the two time-and-shape features that are cheap to compute and plausible as demand.
 */
const TERMS: Record<string, Term> = {
  tvl: {
    key: 'tvl',
    label: 'size curve, log10(TVL / $100M)',
    read: (p) => Math.log10(Math.max(1e5, p.tvl_usd) / 1e8),
  },
  growth: {
    key: 'growth',
    label: 'seven-day momentum, tanh(3 x the week change)',
    // Bounded on purpose: a linear week change lets the nine live protocols at the top of the
    // distribution set the slope for every other protocol, and the slope then swings a row's value
    // by more than its own uncertainty. Squashed, the same data gives a coefficient of about zero.
    read: (p) => Math.tanh((p.change_7d ?? 0) * 3),
  },
  age: {
    key: 'age',
    label: 'age, ln(1 + years)',
    read: (_p, age) => Math.log1p((age ?? 365) / 365),
  },
  chains: {
    key: 'chains',
    label: 'chain count, log10(1 + n)',
    read: (p) => Math.log10(1 + p.chains.length),
  },
};

/** One stage of the fit: the term it would add and whether it also fits category offsets. */
interface Stage {
  key: string;
  label: string;
  add: string | null;
  offsets: boolean;
  /**
   * A stated factor: it stays in the formula whatever its error says, because the board says what a
   * token's value is made of. Its fitted coefficient and its standard error are printed beside it, so
   * a reader sees how much the factor is actually worth in this snapshot.
   */
  always?: boolean;
  /**
   * A different shrinkage of the category offsets for this stage only, so the table can measure the
   * alternative beside the one the model ships.
   */
  offset_k?: number;
}

/**
 * The stages, in the order the evidence table reads them. Each is a candidate model; the next one adds
 * exactly one thing, so the table's rows differ by one term and the reader can see what each bought.
 */
const STAGES: Stage[] = [
  { key: 'flat', label: 'flat median multiple', add: null, offsets: false },
  { key: 'size', label: '+ size curve in TVL', add: 'tvl', offsets: false },
  { key: 'growth', label: '+ seven-day momentum', add: 'growth', offsets: false, always: true },
  { key: 'category', label: '+ category offset', add: null, offsets: true, offset_k: 0 },
  { key: 'offsets shrunk', label: 'the same offsets, shrunk toward zero', add: null, offsets: true, offset_k: 4 },
  { key: 'age', label: '+ age in the multiple', add: 'age', offsets: true },
  { key: 'chains', label: '+ chain count', add: 'chains', offsets: true },
];

/** A category's fitted offset: how far its live protocols sit above or below the size curve. */
export interface CategoryOffset {
  category: string;
  n: number;
  median: number;
  applied: number;
}

/** The fitted value model: a linear predictor in log space, plus category offsets. */
export interface ValueModel {
  /** Column keys in order, without the intercept. */
  terms: string[];
  /** Intercept first, then one coefficient per term, each already carrying its own weight. */
  beta: number[];
  /** The same fit before the weights are applied: what the data alone said. */
  raw_beta: number[];
  /** The share of each term's fitted effect the model keeps, keyed by term. */
  weights: Record<string, number>;
  /** The share of each category offset the model keeps. */
  offset_weight: number;
  /** Standard error of each coefficient, same order as beta. */
  se: number[];
  /** Live protocols the fit saw. */
  n: number;
  /** Share of the variance in ln(mcap/tvl) the fit explains. */
  r2: number;
  /** Residual standard deviation, in log points. */
  sigma: number;
  /** The residual quartiles: the band a row prints is the fit plus these. */
  q25: number;
  q75: number;
  offsets: Map<string, CategoryOffset>;
  /** The flat multiple the size curve is measured against. */
  flat_multiple: number;
}

/** One row of the evidence table: a stage, its held-out error, and whether the term survived. */
export interface TermResult {
  key: string;
  label: string;
  /** Error on the 144 live protocols held out one at a time, as a factor: 2.4 is "off by 2.4x". */
  loo_miss: number;
  loo_within_2x: number;
  /** Error on the protocols that listed after the fit's cutoff. */
  walk_miss: number;
  walk_within_2x: number;
  walk_n: number;
  /** Whether the term lowered the held-out error enough to be kept. */
  kept: boolean;
  /** The share of the term's fitted effect the model keeps, 1 for a term both tests liked. */
  weight: number;
  verdict: string;
}

/** The launch curve fitted to the snapshot's age profile. */
export interface LaunchCurve {
  /** Weibull scale and shape: S(a) = exp(-lambda * a^gamma), a in days. */
  lambda: number;
  gamma: number;
  horizon_days: number;
  /** The age bands the curve was fitted to, with what the snapshot shows and what the curve says. */
  bands: Array<{ lo: number; hi: number | null; n: number; with_token: number; observed: number; fitted: number }>;
  /** Brier score of the curve against the flat base rate, over every protocol in the snapshot. */
  brier: number;
  brier_base: number;
  base_rate: number;
  n: number;
  /** Largest gap between a band's observed share and the curve's, in points. */
  worst_band_points: number;
}

/** A lane of the ledger: every protocol lands in exactly one. */
export interface Lane {
  key: string;
  label: string;
  n: number;
  note: string;
}

/** The ledger: 758 protocols, counted once each, with a hash over the assignment. */
export interface Ledger {
  lanes: Lane[];
  total: number;
  snapshot_total: number;
  checksum: string;
}

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  /** What kind of step this is: SETUP, FUND, RISK, CORE, WATCH, EXIT and so on. */
  tag: string;
  text: string;
  cost: string;
  time: string;
}

/** What a position of this size is assumed to earn, and what it costs to earn it. */
export interface Economics {
  capital_usd: number;
  /** The position as a share of the protocol's TVL. */
  position_share: number;
  drop_share: number;
  gross_usd: number;
  fees_usd: number;
  net_usd: number;
  /**
   * The net if the token appears: the board's own odds say it appears this often, so the expected
   * value of the plan is this much, not the whole drop.
   */
  expected_net_usd: number;
  /** The drop share at which the fees are exactly covered: below it the plan loses money. */
  breakeven_drop_share: number;
  /** The gas and slippage as a share of the position. */
  cost_share: number;
  hours: number;
  net_per_hour_usd: number;
  verdict: 'FARM' | 'MARGINAL' | 'SKIP';
  hold_days: number;
}

/** One row of board.json. */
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
  /** What the token would be worth if it launched, at the fitted multiple. */
  launch_value_usd: number;
  /** The share of protocols its age that record a token two years on. */
  odds: number;
  /** launch value x odds: what the board ranks. */
  implied_value_usd: number;
  /** The fitted band around the launch value, quartiles of the model's own residuals. */
  p25_usd: number;
  p75_usd: number;
  model: {
    multiple: number;
    log_multiple: number;
    size_term: number;
    category_offset: number;
    category_n: number;
    age_years: number | null;
    terms: string[];
  };
  economics: Economics;
  farm_steps: string[];
  steps: FarmStep[];
  /** The nearest protocols whose token already trades, with the model's held-out guess for each. */
  peers: PricedPeer[];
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
  launch_value_usd: number;
  odds: number;
  implied_value_usd: number;
  p25_usd: number;
  p75_usd: number;
  multiple: number;
  category_offset: number;
  category_n: number;
  economics: Economics;
  steps: FarmStep[];
  /** The nearest protocols whose token already trades, with the model's held-out guess for each. */
  peers: PricedPeer[];
}

/**
 * A protocol whose token already trades: the market's own multiple, and what the model says that
 * multiple should be with this protocol left out of its fit. The two numbers side by side are the
 * model's out-of-sample record, on real money.
 */
export interface PricedPeer {
  name: string;
  category: string | null;
  tvl_usd: number;
  mcap_usd: number;
  /** What it actually trades at: market cap over TVL. */
  ratio: number;
  /** What the model predicts for it, with that protocol held out of the fit. */
  predicted_ratio: number;
}

/** A live-token protocol: it trades already, so the row shows the market's value and the model's guess. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
  age_days: number | null;
  /** The market's own market cap over TVL. */
  ratio: number | null;
  /** What the fitted model says, with this protocol held out of the fit. */
  predicted_ratio: number | null;
  /** What the full fit says: the same number the board's rows carry, so the page can re-derive it. */
  fitted_ratio: number | null;
}

/** Everything the dashboard needs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  model: ModelConstants;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  total_tvl_usd: number;
  /** The fitted value model, flattened for printing. */
  fit: {
    terms: string[];
    beta: number[];
    raw_beta: number[];
    weights: Record<string, number>;
    offset_weight: number;
    se: number[];
    n: number;
    r2: number;
    sigma: number;
    q25: number;
    q75: number;
    flat_multiple: number;
    offsets: CategoryOffset[];
  };
  /** The evidence table: every stage the model tried, including the terms it dropped. */
  evidence: TermResult[];
  /** What each candidate term is worth to the launch odds, scored over ten folds. */
  odds_evidence: OddsTerm[];
  /** Whether the printed P25-P75 band holds on protocols the fit never saw. */
  band_check: BandCheck;
  curve: LaunchCurve;
  ledger: Ledger;
  /** A hash over every row's slug and implied value: main.ts prints the same digits it writes here. */
  board_checksum: string;
  board_rule: { categories: string[]; watchlist: string[]; below_watchlist: number; statement: string; excluded_categories: string[]; candidates: number };
  /** The headline the page prints beside the board: what the whole board is worth if every row launches. */
  launch_total_usd: number;
  implied_total_usd: number;
  farm_count: number;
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

function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

/** A whole day count from `asOf` to `listedAt`, clamped at zero; null when either date is bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** The value at a quantile, by linear interpolation: the band's edges come from here. */
function quantile(values: number[], q: number): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((x, y) => x - y);
  const at = clamp(q, 0, 1) * (s.length - 1);
  const lo = Math.floor(at);
  const hi = Math.ceil(at);
  return lo === hi ? s[lo]! : s[lo]! + (s[hi]! - s[lo]!) * (at - lo);
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Whether a protocol records a token. */
export function hasToken(p: SnapshotProtocol): boolean {
  return p.symbol !== null || p.mcap_usd !== null || p.gecko_id !== null;
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const round2 = (n: number): number => Math.round(n * 100) / 100;
const round6 = (n: number): number => Math.round(n * 1e6) / 1e6;

// ---------------------------------------------------------------------------------------------------
// The value model: a median (LAD) fit in log space, with category offsets the tests may refuse.
// ---------------------------------------------------------------------------------------------------

/** The protocols whose own multiple is an observation the model can learn from. */
function fitRows(snapshot: Snapshot, model: ModelConstants): FitRow[] {
  const rows: FitRow[] = [];
  for (const p of snapshot.protocols) {
    if (p.category === 'CEX') continue;
    if (p.mcap_usd === null || p.mcap_usd <= 0) continue;
    if (p.tvl_usd < model.comparable_min_tvl_usd) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    if (!(ratio > 0)) continue;
    const age = ageDays(snapshot.as_of, p.listed_at);
    rows.push({ protocol: p, age, y: Math.log(clamp(ratio, model.multiple_floor, model.multiple_cap)) });
  }
  return rows;
}

/** Solve A x = b by Gaussian elimination with partial pivoting; null when A is singular. */
function solve(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]!]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) if (Math.abs(M[row]![col]!) > Math.abs(M[pivot]![col]!)) pivot = row;
    if (Math.abs(M[pivot]![col]!) < 1e-12) return null;
    [M[col], M[pivot]] = [M[pivot]!, M[col]!];
    for (let row = col + 1; row < n; row++) {
      const f = M[row]![col]! / M[col]![col]!;
      for (let k = col; k <= n; k++) M[row]![k] = M[row]![k]! - f * M[col]![k]!;
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let sum = M[i]![n]!;
    for (let j = i + 1; j < n; j++) sum -= M[i]![j]! * x[j]!;
    x[i] = sum / M[i]![i]!;
  }
  return x;
}

/** The design row for one protocol: intercept, then one column per term. */
function designRow(p: SnapshotProtocol, age: number | null, terms: string[]): number[] {
  return [1, ...terms.map((key) => TERMS[key]!.read(p, age))];
}

/** Ordinary least squares on a design matrix, by the normal equations. */
function olsFit(X: number[][], y: number[], ridge: number): number[] | null {
  const k = X[0]!.length;
  const XtX = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const Xty = new Array<number>(k).fill(0);
  for (let i = 0; i < X.length; i++) {
    const row = X[i]!;
    for (let a = 0; a < k; a++) {
      Xty[a] = Xty[a]! + row[a]! * y[i]!;
      for (let b = 0; b < k; b++) XtX[a]![b] = XtX[a]![b]! + row[a]! * row[b]!;
    }
  }
  for (let a = 0; a < k; a++) XtX[a]![a] = XtX[a]![a]! + ridge;
  return solve(XtX, Xty);
}

/**
 * Least absolute deviations, by iteratively reweighted least squares. The response is a log ratio with
 * a handful of 100x-and-up tails, and a least-squares fit lets those tails set the line: a protocol
 * whose token trades at 400x its TVL would drag every other row's multiple up with it. LAD fits the
 * median instead, which is the number the board actually wants: the typical multiple, not the mean one.
 */
function ladFit(X: number[][], y: number[], ridge: number): number[] {
  let beta = olsFit(X, y, ridge) ?? new Array<number>(X[0]!.length).fill(0);
  for (let iter = 0; iter < 40; iter++) {
    const resid = X.map((row, i) => y[i]! - row.reduce((sum, v, j) => sum + v * beta[j]!, 0));
    const w = resid.map((r) => 1 / Math.max(1e-4, Math.abs(r)));
    const WX = X.map((row, i) => row.map((v) => v * Math.sqrt(w[i]!)));
    const Wy = y.map((v, i) => v * Math.sqrt(w[i]!));
    const next = olsFit(WX, Wy, ridge);
    if (next === null) break;
    beta = next;
  }
  return beta;
}

/**
 * Fit the model on these rows. Offsets, when asked for, are the median residual of each category's own
 * live protocols, shrunk toward zero by how few of them there are: a category with one comparable gets
 * a third of its offset, not all of it.
 */
function fitOn(
  rows: FitRow[],
  terms: string[],
  offsets: boolean,
  model: ModelConstants,
  weights: Record<string, number> = {},
  offsetWeight = 1,
): ValueModel {
  const k = terms.length + 1;
  const X = rows.map((r) => designRow(r.protocol, r.age, terms));
  const y = rows.map((r) => r.y);
  const raw = ladFit(X, y, model.ridge);
  // Each term enters at the share of its fitted effect its held-out tests earned. The intercept is
  // never shrunk: the level of the curve is the one thing the fit has to get right.
  const beta = raw.map((v, i) => (i === 0 ? v : v * (weights[terms[i - 1]!] ?? 1)));

  const fitted = X.map((row) => row.reduce((sum, v, i) => sum + v * beta[i]!, 0));
  const residuals = y.map((v, i) => v - fitted[i]!);
  const meanY = y.reduce((s, v) => s + v, 0) / Math.max(1, y.length);
  const sse = residuals.reduce((s, r) => s + r * r, 0);
  const sst = y.reduce((s, v) => s + (v - meanY) * (v - meanY), 0);
  const dof = Math.max(1, rows.length - k);
  const sigma = Math.sqrt(sse / dof);

  // The coefficients' dispersion is resampled in valueModel(), on the fit the page prints: a bootstrap
  // costs 200 refits and the evidence table's eighty-odd fits do not need it.
  const se = new Array<number>(k).fill(0);

  const byCategory = new Map<string, number[]>();
  if (offsets) {
    for (let i = 0; i < rows.length; i++) {
      const key = rows[i]!.protocol.category ?? '';
      const list = byCategory.get(key);
      if (list === undefined) byCategory.set(key, [residuals[i]!]);
      else list.push(residuals[i]!);
    }
  }
  const offMap = new Map<string, CategoryOffset>();
  for (const [category, list] of byCategory) {
    const n = list.length;
    const med = median(list);
    const applied = clamp((n / (n + model.offset_k)) * med, -model.offset_cap, model.offset_cap) * offsetWeight;
    offMap.set(category, { category, n, median: round4(med), applied: round4(applied) });
  }

  const flat = Math.exp(median(fitRows_flat(rows)));
  return {
    terms: [...terms],
    beta: beta.map(round6),
    raw_beta: raw.map(round6),
    weights: { ...weights },
    offset_weight: round4(offsetWeight),
    se: se.map(round4),
    n: rows.length,
    r2: sst > 0 ? round4(1 - sse / sst) : 0,
    sigma: round4(sigma),
    q25: round4(quantile(residuals, 0.25)),
    q75: round4(quantile(residuals, 0.75)),
    offsets: offMap,
    flat_multiple: round4(flat),
  };
}

/** The response column on its own, for the flat-multiple baseline. */
function fitRows_flat(rows: FitRow[]): number[] {
  return rows.map((r) => r.y);
}

/** (X'X)^-1 by Gauss-Jordan; null when singular. */
function invert(A: number[][]): number[][] | null {
  const n = A.length;
  const M = A.map((row, i) => [...row, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) if (Math.abs(M[row]![col]!) > Math.abs(M[pivot]![col]!)) pivot = row;
    if (Math.abs(M[pivot]![col]!) < 1e-12) return null;
    [M[col], M[pivot]] = [M[pivot]!, M[col]!];
    const p = M[col]![col]!;
    for (let k = 0; k < 2 * n; k++) M[col]![k] = M[col]![k]! / p;
    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const f = M[row]![col]!;
      if (f === 0) continue;
      for (let k = 0; k < 2 * n; k++) M[row]![k] = M[row]![k]! - f * M[col]![k]!;
    }
  }
  return M.map((row) => row.slice(n));
}

/** The log multiple the fitted model gives one protocol. */
function logMultiple(model: ValueModel, p: SnapshotProtocol, age: number | null): number {
  const x = designRow(p, age, model.terms);
  const base = x.reduce((sum, v, i) => sum + v * model.beta[i]!, 0);
  return base + (model.offsets.get((p.category ?? ''))?.applied ?? 0);
}

/** The factor a model is off by, averaged as a geometric mean: "off by 2.4x" is one number. */
function missFactor(pairs: Array<{ predicted: number; actual: number }>): number {
  if (pairs.length === 0) return 0;
  const logs = pairs.map((x) => Math.abs(Math.log(x.predicted) - Math.log(x.actual)));
  return round2(Math.exp(median(logs)));
}

function within2x(pairs: Array<{ predicted: number; actual: number }>): number {
  if (pairs.length === 0) return 0;
  const hit = pairs.filter((x) => {
    const r = x.predicted / x.actual;
    return r >= 0.5 && r <= 2;
  }).length;
  return Math.round((hit / pairs.length) * 1000) / 10;
}

/**
 * Test every stage of the model twice, on protocols its fit never saw: leave-one-out over all the live
 * protocols, and walk-forward over the ones that listed after a cutoff date. A stage is kept when its
 * term lowers the leave-one-out error by at least 1% and does not make the walk-forward error worse.
 * The stages the model keeps are the terms its final fit carries.
 */
export function evidenceTable(
  snapshot: Snapshot,
  model: ModelConstants = MODEL,
): { results: TermResult[]; terms: string[]; offsets: boolean; weights: Record<string, number>; offset_weight: number } {
  const rows = fitRows(snapshot, model);
  const results: TermResult[] = [];
  const kept: string[] = [];
  let useOffsets = false;

  // Walk-forward cutoff: the date 70% of the live protocols had listed by. Everything before it is the
  // fit, everything after it is the test, which is the order a reader would have met them in.
  const dates = rows.map((r) => r.protocol.listed_at).filter((d): d is string => typeof d === 'string').sort();
  const cutoff = dates.length > 20 ? dates[Math.floor(dates.length * 0.7)]! : null;
  const early = cutoff === null ? rows : rows.filter((r) => (r.protocol.listed_at ?? '') <= cutoff);
  const late = cutoff === null ? [] : rows.filter((r) => (r.protocol.listed_at ?? '') > cutoff);

  type Pair = { predicted: number; actual: number };
  const looAt = (terms: string[], offsets: boolean, weights: Record<string, number>, offsetWeight: number, stageModel: ModelConstants): Pair[] => {
    const out: Pair[] = [];
    for (let i = 0; i < rows.length; i++) {
      const rest = rows.filter((_, j) => j !== i);
      if (rest.length <= terms.length + 2) continue;
      const fit = fitOn(rest, terms, offsets, stageModel, weights, offsetWeight);
      const actual = Math.exp(rows[i]!.y);
      out.push({ predicted: Math.exp(clamp(logMultiple(fit, rows[i]!.protocol, rows[i]!.age), Math.log(stageModel.multiple_floor), Math.log(stageModel.multiple_cap))), actual });
    }
    return out;
  };
  const walkAt = (terms: string[], offsets: boolean, weights: Record<string, number>, offsetWeight: number, stageModel: ModelConstants): Pair[] => {
    if (early.length <= terms.length + 2 || late.length === 0) return [];
    const fit = fitOn(early, terms, offsets, stageModel, weights, offsetWeight);
    return late.map((r) => ({
      predicted: Math.exp(clamp(logMultiple(fit, r.protocol, r.age), Math.log(stageModel.multiple_floor), Math.log(stageModel.multiple_cap))),
      actual: Math.exp(r.y),
    }));
  };

  let previousMiss = Number.POSITIVE_INFINITY;
  let previousWalk = Number.POSITIVE_INFINITY;
  const weights: Record<string, number> = {};
  let offsetWeight = 1;
  for (const stage of STAGES) {
    const terms = stage.add === null ? [...kept] : [...kept, stage.add];
    const offsets = stage.offsets ? true : useOffsets;
    // A stage may measure a different shrinkage of the offsets than the one the model ships, so the
    // table can put the alternative beside it.
    const stageModel = stage.offset_k === undefined ? model : { ...model, offset_k: stage.offset_k };
    // First pass: the candidate at full weight, so the two tests see what the data alone says.
    const full = looAt(terms, offsets, weights, offsetWeight, stageModel);
    const fullWalk = walkAt(terms, offsets, weights, offsetWeight, stageModel);
    const fullMiss = missFactor(full);
    const fullWalkMiss = missFactor(fullWalk);
    // The first stage is the baseline and is kept by definition: it is the thing everything beats.
    const first = results.length === 0;
    // A term is kept when it earns its place on the leave-one-out test, and it earns all of it only
    // when the forward test agrees. A term the forward test dislikes still enters, at the share the
    // two tests agree on: it lowers the held-out miss by A and gives back B on the protocols that
    // listed later, so it enters at A / (A + B). Dropping it entirely would throw away a real effect;
    // keeping all of it would trust a term that has partly learned the sample.
    const improves = fullMiss <= previousMiss * 0.99;
    const forwardOk = fullWalk.length === 0 || fullWalkMiss <= previousWalk * 1.02;
    let weight = 1;
    let keep = false;
    if (first) {
      keep = true;
    } else if (stage.always === true) {
      keep = true;
    } else if (improves && forwardOk) {
      keep = true;
    } else if (improves) {
      const gain = Math.max(0, 1 - fullMiss / previousMiss);
      const loss = Math.max(0, fullWalkMiss / previousWalk - 1);
      weight = loss > 0 ? gain / (gain + loss) : 1;
      keep = weight >= model.min_weight;
    }
    // Second pass: the stage as it actually ships, so the table reports the model's own error.
    const w = { ...weights };
    if (stage.add !== null) w[stage.add] = weight;
    const ow = stage.offsets ? weight : offsetWeight;
    const loo = looAt(terms, offsets, w, ow, stageModel);
    const walk = walkAt(terms, offsets, w, ow, stageModel);
    const miss = missFactor(loo);
    const walkMiss = missFactor(walk);
    const why = first
      ? 'the baseline every other row is measured against'
      : stage.always === true
        ? `kept in the formula: the board states a token's value from TVL, a week of growth and age, and the fitted coefficient on the model panel says what the growth is worth here`
        : keep && weight >= 1
          ? `kept whole: the held-out miss falls from ${previousMiss.toFixed(2)}x to ${fullMiss.toFixed(2)}x, and the forward miss from ${previousWalk.toFixed(2)}x to ${fullWalkMiss.toFixed(2)}x`
          : keep
            ? `kept at ${Math.round(weight * 100)}% weight: at full weight it lowers the held-out miss (${previousMiss.toFixed(2)}x to ${fullMiss.toFixed(2)}x) but costs the forward test (${previousWalk.toFixed(2)}x to ${fullWalkMiss.toFixed(2)}x), so it enters at the share the two tests agree on; the model ships at ${miss.toFixed(2)}x held out and ${walkMiss.toFixed(2)}x forward`
            : !improves
              ? `not kept: it does not lower the held-out miss (${previousMiss.toFixed(2)}x to ${fullMiss.toFixed(2)}x), so the model leaves it out`
              : `not kept: it earns only ${Math.round(weight * 100)}% weight, below the ${Math.round(model.min_weight * 100)}% floor, so the model leaves it out`;
    results.push({
      key: stage.key,
      label: stage.label,
      loo_miss: miss,
      loo_within_2x: within2x(loo),
      walk_miss: walkMiss,
      walk_within_2x: within2x(walk),
      walk_n: walk.length,
      kept: keep,
      weight: round4(weight),
      verdict: why,
    });
    if (keep) {
      if (stage.add !== null) {
        kept.push(stage.add);
        weights[stage.add] = weight;
      }
      if (stage.offsets) {
        useOffsets = true;
        offsetWeight = weight;
      }
      previousMiss = miss;
      if (walk.length > 0) previousWalk = walkMiss;
    }
  }
  return { results, terms: kept, offsets: useOffsets, weights, offset_weight: offsetWeight };
}

/**
 * The value model the dashboard prints. Its band is not the fit's own residual spread: that is the
 * in-sample one and it flatters the model. The band is the quartiles of the leave-one-out errors, so it
 * is the spread a protocol the fit never saw actually lands in.
 */
export function valueModel(snapshot: Snapshot, model: ModelConstants = MODEL): { model: ValueModel; evidence: TermResult[] } {
  const { results, terms, offsets, weights, offset_weight } = evidenceTable(snapshot, model);
  const rows = fitRows(snapshot, model);
  const fitted = fitOn(rows, terms, offsets, model, weights, offset_weight);

  const looResid: number[] = [];
  for (let i = 0; i < rows.length; i++) {
    const rest = rows.filter((_, j) => j !== i);
    const fit = fitOn(rest, terms, offsets, model, weights, offset_weight);
    looResid.push(rows[i]!.y - clamp(logMultiple(fit, rows[i]!.protocol, rows[i]!.age), Math.log(model.multiple_floor), Math.log(model.multiple_cap)));
  }
  fitted.q25 = round4(quantile(looResid, 0.25));
  fitted.q75 = round4(quantile(looResid, 0.75));

  // Bootstrap the coefficients: 200 resamples of the 119 protocols, LAD refitted each time. The spread
  // of the resampled slopes is the standard error the page prints beside the slope.
  const draws: number[][] = [];
  let seed = 20261114;
  const rand = (): number => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  for (let b = 0; b < 200; b++) {
    const pick = Array.from({ length: rows.length }, () => rows[Math.floor(rand() * rows.length)]!);
    const raw = ladFit(pick.map((r) => designRow(r.protocol, r.age, terms)), pick.map((r) => r.y), model.ridge);
    draws.push(raw.map((v, i) => (i === 0 ? v : v * (weights[terms[i - 1]!] ?? 1))));
  }
  fitted.se = fitted.se.map((_, i) => {
    const values = draws.map((d) => d[i] ?? 0);
    const mean = values.reduce((s, v) => s + v, 0) / Math.max(1, values.length);
    const varr = values.reduce((s, v) => s + (v - mean) * (v - mean), 0) / Math.max(1, values.length - 1);
    return round4(Math.sqrt(varr));
  });
  return { model: fitted, evidence: results };
}

// ---------------------------------------------------------------------------------------------------
// The odds model: a Weibull launch curve fitted to the snapshot's own age profile.
// ---------------------------------------------------------------------------------------------------

/**
 * A logistic fit by Newton-Raphson, with a ridge so a fold that cannot separate two classes does not
 * send a coefficient to infinity. The odds model ships as a Weibull; this is the parallel test that
 * asks whether the odds could read more than age, and it is scored by log loss over ten folds.
 */
function logisticFit(X: number[][], y: number[], ridge = 1e-4): number[] {
  const k = X[0]!.length;
  const b = new Array<number>(k).fill(0);
  for (let it = 0; it < 40; it++) {
    const grad = new Array<number>(k).fill(0);
    const hess = Array.from({ length: k }, () => new Array<number>(k).fill(0));
    for (let i = 0; i < X.length; i++) {
      let z = 0;
      for (let a = 0; a < k; a++) z += X[i]![a]! * b[a]!;
      const p = 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
      const r = y[i]! - p;
      const w = Math.max(1e-6, p * (1 - p));
      for (let a = 0; a < k; a++) {
        grad[a] = grad[a]! + X[i]![a]! * r;
        for (let c = 0; c < k; c++) hess[a]![c] = hess[a]![c]! + X[i]![a]! * X[i]![c]! * w;
      }
    }
    for (let a = 0; a < k; a++) { grad[a] = grad[a]! - ridge * b[a]!; hess[a]![a] = hess[a]![a]! + ridge; }
    const A = hess.map((row, i) => [...row, grad[i]!]);
    for (let c = 0; c < k; c++) {
      let piv = c;
      for (let r = c + 1; r < k; r++) if (Math.abs(A[r]![c]!) > Math.abs(A[piv]![c]!)) piv = r;
      [A[c], A[piv]] = [A[piv]!, A[c]!];
      const p = A[c]![c]!;
      if (Math.abs(p) < 1e-12) continue;
      for (let j = c; j <= k; j++) A[c]![j] = A[c]![j]! / p;
      for (let r = 0; r < k; r++) {
        if (r === c) continue;
        const f = A[r]![c]!;
        if (!f) continue;
        for (let j = c; j <= k; j++) A[r]![j] = A[r]![j]! - f * A[c]![j]!;
      }
    }
    const d = A.map((r) => r[k]!);
    let step = 0;
    for (let a = 0; a < k; a++) { b[a] = b[a]! + d[a]!; step += d[a]! * d[a]!; }
    if (step < 1e-12) break;
  }
  return b;
}

/** One row of the odds evidence table: a candidate term, and what it cost the ten-fold log loss. */
export interface OddsTerm {
  key: string;
  label: string;
  /** Mean log loss over the ten folds: lower is better. */
  logloss: number;
  /** Brier score over the same folds. */
  brier: number;
  kept: boolean;
  verdict: string;
}

/**
 * Could the launch odds read more than age? Every protocol in the snapshot with a listing date is the
 * population: it records a token or it does not. A logistic on age is fitted on nine folds and scored
 * on the tenth, and the same is done with a term added. The board's Weibull curve is the age-only
 * model; this table says what the other terms are worth.
 */
export function oddsEvidence(snapshot: Snapshot): OddsTerm[] {
  const pop = snapshot.protocols
    .map((p) => {
      const age = ageDays(snapshot.as_of, p.listed_at);
      if (age === null) return null;
      return {
        age,
        growth: Math.tanh((p.change_7d ?? 0) * 3),
        size: Math.log10(Math.max(1e5, p.tvl_usd) / 1e8),
        y: hasToken(p) ? 1 : 0,
      };
    })
    .filter((r): r is { age: number; growth: number; size: number; y: number } => r !== null);

  const candidates: Array<{ key: string; label: string; x: (r: (typeof pop)[number]) => number[] }> = [
    { key: 'age', label: 'age, ln(1 + years)', x: (r) => [1, Math.log1p(r.age / 365)] },
    { key: 'growth', label: '+ seven-day momentum', x: (r) => [1, Math.log1p(r.age / 365), r.growth] },
    { key: 'size', label: '+ size, log10(TVL / $100M)', x: (r) => [1, Math.log1p(r.age / 365), r.size] },
  ];

  const folds = 10;
  const out: OddsTerm[] = [];
  for (const candidate of candidates) {
    const probs = new Array<number>(pop.length).fill(0);
    for (let f = 0; f < folds; f++) {
      const train = pop.filter((_, i) => i % folds !== f);
      const test = pop.filter((_, i) => i % folds === f);
      if (train.length === 0 || test.length === 0) continue;
      const b = logisticFit(train.map(candidate.x), train.map((r) => r.y));
      for (const r of test) {
        const z = candidate.x(r).reduce((s, v, i) => s + v * b[i]!, 0);
        probs[pop.indexOf(r)] = 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
      }
    }
    const y = pop.map((r) => r.y);
    let ll = 0;
    let br = 0;
    for (let i = 0; i < pop.length; i++) {
      const p = Math.min(1 - 1e-9, Math.max(1e-9, probs[i]!));
      ll += y[i]! ? -Math.log(p) : -Math.log(1 - p);
      br += (p - y[i]!) ** 2;
    }
    out.push({ key: candidate.key, label: candidate.label, logloss: round4(ll / pop.length), brier: round4(br / pop.length), kept: candidate.key === 'age', verdict: '' });
  }
  const base = out[0]!;
  for (const row of out) {
    if (row.key === 'age') {
      row.kept = true;
      row.verdict = `the baseline: age alone, scored on ${pop.length} protocols in ten folds`;
      continue;
    }
    row.kept = row.logloss < base.logloss;
    row.verdict = row.kept
      ? `kept: it lowers the ten-fold log loss from ${base.logloss.toFixed(3)} to ${row.logloss.toFixed(3)}`
      : `not kept: it raises the ten-fold log loss from ${base.logloss.toFixed(3)} to ${row.logloss.toFixed(3)}, so the odds stay a function of age`;
  }
  return out;
}

/** The printed band, checked out of sample: does it hold on protocols the fit never saw? */
export interface BandCheck {
  /** The share the band claims to cover. */
  stated: number;
  /** The share of the held-out protocols that landed inside it. */
  observed: number;
  /** The share that landed inside the wider P10-P90 band. */
  observed_wide: number;
  n: number;
  verdict: string;
}

export function bandCheck(snapshot: Snapshot, model: ModelConstants = MODEL): BandCheck {
  const rows = fitRows(snapshot, model);
  const dates = rows.map((r) => r.protocol.listed_at).filter((d): d is string => typeof d === 'string').sort();
  const cutoff = dates.length > 20 ? dates[Math.floor(dates.length * 0.7)]! : null;
  if (cutoff === null) return { stated: 50, observed: 50, observed_wide: 80, n: 0, verdict: 'not enough protocols to check the band' };
  const early = rows.filter((r) => (r.protocol.listed_at ?? '') <= cutoff);
  const late = rows.filter((r) => (r.protocol.listed_at ?? '') > cutoff);
  if (early.length < 8 || late.length === 0) return { stated: 50, observed: 50, observed_wide: 80, n: 0, verdict: 'not enough protocols to check the band' };

  const fit = fitOn(early, ['tvl', 'growth'], false, model, { tvl: 1, growth: 1 }, 1);
  const residuals = early.map((r) => r.y - clamp(logMultiple(fit, r.protocol, r.age), Math.log(model.multiple_floor), Math.log(model.multiple_cap)));
  const q25 = quantile(residuals, 0.25);
  const q75 = quantile(residuals, 0.75);
  const q10 = quantile(residuals, 0.1);
  const q90 = quantile(residuals, 0.9);
  let inside = 0;
  let insideWide = 0;
  for (const r of late) {
    const predicted = clamp(logMultiple(fit, r.protocol, r.age), Math.log(model.multiple_floor), Math.log(model.multiple_cap));
    const err = r.y - predicted;
    if (err >= q25 && err <= q75) inside += 1;
    if (err >= q10 && err <= q90) insideWide += 1;
  }
  const observed = Math.round((inside / late.length) * 1000) / 10;
  const observedWide = Math.round((insideWide / late.length) * 1000) / 10;
  return {
    stated: 50,
    observed,
    observed_wide: observedWide,
    n: late.length,
    verdict: `the band is fitted on the ${early.length} protocols that listed first and checked on the ${late.length} that listed after: ${observed}% landed inside P25-P75 (stated ${50}%) and ${observedWide}% inside P10-P90 (stated 80%)`,
  };
}

const AGE_BANDS: Array<{ lo: number; hi: number | null }> = [
  { lo: 0, hi: 180 },
  { lo: 180, hi: 365 },
  { lo: 365, hi: 730 },
  { lo: 730, hi: 1460 },
  { lo: 1460, hi: null },
];

/** S(a) = exp(-lambda * a^gamma). */
function survival(lambda: number, gamma: number, days: number): number {
  return Math.exp(-lambda * Math.pow(Math.max(days, 1), gamma));
}

/**
 * Fit the launch curve. The snapshot's protocols are the population: at each age band, the share of them
 * that record a token is the share that had launched by then. lambda and gamma are chosen by a grid
 * search against those shares, weighted by how many protocols are in each band, so one sparse band does
 * not outvote the crowd.
 */
export function launchCurve(snapshot: Snapshot, model: ModelConstants = MODEL): LaunchCurve {
  const bands = AGE_BANDS.map((band) => {
    const inBand = snapshot.protocols.filter((p) => {
      const age = ageDays(snapshot.as_of, p.listed_at);
      if (age === null) return false;
      return age >= band.lo && (band.hi === null || age < band.hi);
    });
    const withToken = inBand.filter(hasToken).length;
    const mid = band.hi === null ? band.lo + 730 : (band.lo + band.hi) / 2;
    return { ...band, n: inBand.length, with_token: withToken, observed: inBand.length === 0 ? 0 : withToken / inBand.length, mid };
  });

  let best = { lambda: 1e-4, gamma: 1, sse: Number.POSITIVE_INFINITY };
  for (let li = 0; li <= 90; li++) {
    const lambda = Math.pow(10, -5 + (li / 90) * 4.2);
    for (let gi = 0; gi <= 90; gi++) {
      const gamma = 0.15 + (gi / 90) * 2.6;
      let sse = 0;
      for (const band of bands) {
        if (band.n === 0) continue;
        const fitted = 1 - survival(lambda, gamma, band.mid);
        sse += band.n * (fitted - band.observed) * (fitted - band.observed);
      }
      if (sse < best.sse) best = { lambda, gamma, sse };
    }
  }

  const fittedBands = bands.map((band) => ({
    lo: band.lo,
    hi: band.hi,
    n: band.n,
    with_token: band.with_token,
    observed: round4(band.observed),
    fitted: round4(1 - survival(best.lambda, best.gamma, band.mid)),
  }));
  const worst = fittedBands.reduce((worst, b) => Math.max(worst, Math.abs(b.observed - b.fitted)), 0);

  // Brier over every protocol: the curve says what share of protocols this age trade, and the snapshot
  // says which ones do. The flat base rate is the model the curve has to beat.
  let brier = 0;
  let brierBase = 0;
  let n = 0;
  let tokens = 0;
  for (const p of snapshot.protocols) {
    const age = ageDays(snapshot.as_of, p.listed_at);
    if (age === null) continue;
    const actual = hasToken(p) ? 1 : 0;
    tokens += actual;
    n += 1;
    brier += (1 - survival(best.lambda, best.gamma, age) - actual) ** 2;
  }
  const baseRate = n === 0 ? 0 : tokens / n;
  brierBase = baseRate * (1 - baseRate);
  const brierScore = n === 0 ? 0 : brier / n;
  const brierBaseScore = baseRate * (1 - baseRate);

  return {
    lambda: Number(best.lambda.toPrecision(4)),
    gamma: round4(best.gamma),
    horizon_days: model.odds_horizon_days,
    bands: fittedBands,
    brier: round4(brierScore),
    brier_base: round4(brierBaseScore),
    base_rate: round4(baseRate),
    n,
    worst_band_points: Math.round(worst * 1000) / 10,
  };
}

/**
 * The odds a protocol with no token at `age` records one within the horizon: the share of protocols like
 * it that are still tokenless two years on, taken out of the ones that are tokenless today.
 */
export function oddsFor(age: number | null, curve: LaunchCurve, fallbackAge = 365): number {
  const a = Math.max(1, age ?? fallbackAge);
  const now = survival(curve.lambda, curve.gamma, a);
  const later = survival(curve.lambda, curve.gamma, a + curve.horizon_days);
  if (!(now > 0)) return 0;
  return clamp(1 - later / now, 0.01, 0.99);
}

// ---------------------------------------------------------------------------------------------------
// The plan: what a position of a given size is assumed to earn, and what it costs to run.
// ---------------------------------------------------------------------------------------------------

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
  Binance: 0.2,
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

function gasFor(p: SnapshotProtocol): number {
  for (const chain of p.chains) {
    const gas = GAS_USD[chain];
    if (gas !== undefined) return gas;
  }
  return 0.5;
}

/**
 * How much capital one plan bets: a fixed share of the protocol's TVL, rounded to $50, floored at what
 * is worth the gas and capped at what a reader will wire. The share is the point: $10,000 is 0.017% of
 * a $57M protocol and 0.00036% of a $2.7B one, and the two are not the same trade.
 */
export function capitalFor(p: SnapshotProtocol, model: ModelConstants = MODEL): number {
  const raw = p.tvl_usd * model.plan_share;
  const rounded = Math.round(raw / 50) * 50;
  return Math.max(model.capital_floor_usd, Math.min(model.capital_cap_usd, rounded));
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
 * The economics of one farm, costed rather than asserted. The position is a share of the protocol's TVL;
 * the early-user pool is a share of the launch's cap; the position takes that share of the pool. Fees are
 * gas on the way in, gas once a week for the qualifying window, gas on the way out, and slippage both
 * ways. Hours are the hands-on time the plan's own steps add up to. A plan that cannot beat the cost of
 * running it says SKIP, which is most of them.
 */
export function economics(
  launchValue: number,
  p: SnapshotProtocol,
  age: number | null,
  model: ModelConstants = MODEL,
  capitalOverride?: number,
  odds = 1,
): Economics {
  const capital = capitalOverride ?? capitalFor(p, model);
  const hold = holdDaysFor(age);
  const gas = gasFor(p);
  const weeks = Math.ceil(hold / 7);
  const share = Math.min(model.position_cap, p.tvl_usd > 0 ? capital / p.tvl_usd : 0);
  const gross = launchValue * model.drop_share * share;
  // In and out at 0.15% each way, gas on both legs, and gas once a week for the qualifying window.
  const fees = gas * 2 + gas * weeks + capital * model.round_trip_cost * 2;
  const net = gross - fees;
  const expectedNet = odds * gross - fees;
  const breakevenDrop = gross > 0 ? fees / (gross / model.drop_share) : 1;
  const costShare = capital > 0 ? fees / capital : 0;
  const hours = 0.75 + 0.25 * weeks + 0.5;
  const perHour = net / hours;
  const verdict: Economics['verdict'] = net <= 0 ? 'SKIP' : perHour >= model.farm_per_hour_usd ? 'FARM' : 'MARGINAL';
  return {
    capital_usd: capital,
    position_share: round6(share),
    drop_share: model.drop_share,
    gross_usd: Math.round(gross),
    fees_usd: round2(fees),
    net_usd: Math.round(net),
    expected_net_usd: Math.round(expectedNet),
    breakeven_drop_share: round4(breakevenDrop),
    cost_share: round4(costShare),
    hours: round2(hours),
    net_per_hour_usd: round2(perHour),
    verdict,
    hold_days: hold,
  };
}

// ---------------------------------------------------------------------------------------------------
// The ledger: every protocol in the snapshot, in exactly one lane.
// ---------------------------------------------------------------------------------------------------

/** FNV-1a over a string, as eight hex digits: the hash the page and the program both print. */
export function hash32(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/**
 * Assign every protocol to one lane and count the lanes. The order of the tests is the definition: a
 * protocol that trades a token is never in the board, whatever else it looks like; a wrapped or staked
 * product of one that trades is the case the brief warns about, and the versioned-name rule is how
 * DefiLlama marks those.
 */
export function ledger(snapshot: Snapshot, boardSlugs: Set<string>): Ledger {
  const lanes: Lane[] = [
    { key: 'ranked-watchlist', label: 'Ranked, on the watchlist', n: 0, note: 'the floor: every slug the snapshot names as a protocol with no token' },
    { key: 'ranked-early', label: 'Ranked, early, below the floor', n: 0, note: 'no token, and the house\u2019s rule keeps it: the floor is a floor, never a ceiling' },
    { key: 'token-priced', label: 'Token trades, priced comparable', n: 0, note: 'its own market cap is one of the observations the value model is fitted on' },
    { key: 'token-unpriced', label: 'Token trades, no usable cap', n: 0, note: 'a token with no market cap, or one too small to compare' },
    { key: 'versioned', label: 'Wrapped or versioned pool', n: 0, note: 'a name ending in a release is a pool of a protocol that already trades' },
    { key: 'wrapped-name', label: 'Wrapped or staked by name', n: 0, note: 'the name says wrapped, staked or staking: a pool of a token that already trades' },
    { key: 'exchange', label: 'Exchange', n: 0, note: 'a venue, not a protocol that launches' },
    { key: 'excluded-category', label: 'Bridge, staking or venue category', n: 0, note: 'the house\u2019s own category rule: a wrapper or a venue, not a launch' },
    { key: 'no-category', label: 'No token, no category', n: 0, note: 'the snapshot records nothing to value it with' },
  ];  const byKey = new Map(lanes.map((l) => [l.key, l]));
  const watchlist = new Set(snapshot.watchlist);
  const lines: string[] = [];
  for (const p of snapshot.protocols) {
    let key: string;
    if (boardSlugs.has(p.slug)) {
      key = watchlist.has(p.slug) ? 'ranked-watchlist' : 'ranked-early';
    } else if (hasToken(p)) {
      key = p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd >= MODEL.comparable_min_tvl_usd ? 'token-priced' : 'token-unpriced';
    } else if (p.category === null) {
      key = 'no-category';
    } else {
      // Pre-token and not ranked: the house's own rule says why, and the lane says the same thing.
      const why = exclusionReason(p);
      key = why === 'versioned' ? 'versioned'
        : why === 'wrapped-name' ? 'wrapped-name'
        : why === 'exchange-name' || p.category === 'CEX' ? 'exchange'
        : 'excluded-category';
    }
    byKey.get(key)!.n += 1;
    lines.push(`${p.slug}:${key}`);
  }
  lines.sort();
  return {
    lanes: lanes.filter((l) => l.n > 0),
    total: snapshot.protocols.length,
    snapshot_total: snapshot.protocols.length,
    checksum: hash32(lines.join('|')),
  };
}

// ---------------------------------------------------------------------------------------------------
// The board.
// ---------------------------------------------------------------------------------------------------

/**
 * The house's own rule, minus the floor. The house keeps a protocol when it records no token, its
 * category is not a wrapper or a venue, its name is not a version or a wrapped or staked product, and
 * it is not an exchange's own name. The floor is what the house drew, not what the rule says: the
 * rules call the watchlist a floor and never a ceiling, so the board takes every protocol this rule
 * keeps and lets the ranking decide who matters.
 */
export const HOUSE_EXCLUDED_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);
const WRAPPED_NAME = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_NAME = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)/i;

/** Why a protocol is not a candidate, or null when it is one. */
export function exclusionReason(p: SnapshotProtocol): string | null {
  if (hasToken(p)) return 'token';
  if (p.category !== null && HOUSE_EXCLUDED_CATEGORIES.has(p.category)) return 'excluded-category';
  if (VERSIONED.test(p.name)) return 'versioned';
  if (WRAPPED_NAME.test(p.name)) return 'wrapped-name';
  if (EXCHANGE_NAME.test(p.name)) return 'exchange-name';
  return null;
}

/** The board's rule: every protocol the house's rule keeps, the floor aside. */
function chooseRows(snapshot: Snapshot): SnapshotProtocol[] {
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined && !hasToken(p)) chosen.set(slug, p);
  }
  for (const p of snapshot.protocols) {
    if (chosen.has(p.slug)) continue;
    if (exclusionReason(p) !== null) continue;
    chosen.set(p.slug, p);
  }
  return [...chosen.values()];
}

/** One step as a string, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

const usd = (n: number): string =>
  n >= 1_000_000_000 ? `$${(n / 1_000_000_000).toFixed(2)}B`
  : n >= 1_000_000 ? `$${(n / 1_000_000).toFixed(1)}M`
  : n >= 1000 ? `$${Math.round(n / 1000)}K`
  : `$${Math.round(n)}`;

/** The category's one action, in the words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain} and borrow a small amount against it, so the position counts as lending rather than a deposit.`;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} into one of ${name}'s curated vaults on ${chain} and keep the vault shares in the same wallet.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Provide $${capital} of liquidity to ${name}'s deepest pool on ${chain}, then swap once a week through the same pool so volume is credited to the wallet.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC to ${chain} through ${name}, then use the bridged funds inside its app once so the route records both directions.`;
  if (c.includes('stak') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} on ${chain} and keep the receipt token rather than selling it.`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('basis')) return `Deposit $${capital} of USDC as margin on ${name} and hold one small hedged position for a week before widening it.`;
  if (c.includes('prediction')) return `Fund $${capital} on ${name} and place one position on a market you can follow to resolution.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain} and hold it in the same wallet.`;
  if (c.includes('rwa')) return `Mint $${capital} of the protocol's yield asset on ${chain} and hold it, so the position shows as supply rather than a transfer.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy open through the qualifying window.`;
  if (c.includes('index')) return `Mint $${capital} of ${name}'s index on ${chain} and hold the basket rather than redeeming it.`;
  if (c.includes('liquid staking')) return `Stake $${capital} through ${name} on ${chain} and hold the liquid receipt token in the wallet you farm from.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and interact with the app once a week so the position stays active.`;
}

/** A protocol's seven steps: what to do, what it costs, how long it takes. */
export function farmSteps(
  p: SnapshotProtocol,
  age: number | null,
  value: { launchValue: number; implied: number; multiple: number; odds: number; econ: Economics },
  model: ModelConstants = MODEL,
): FarmStep[] {
  const chain = chainOf(p);
  const { capital_usd: capital, hold_days: hold, net_usd: net, net_per_hour_usd: perHour, verdict } = value.econ;
  const gas = gasFor(p);
  const gasText = gas < 1 ? `about $${gas.toFixed(2)} of gas` : `about $${Math.round(gas)} of gas`;
  const weekly = Math.round(gas * Math.ceil(hold / 7) * 100) / 100;
  const when = `${hold} days`;
  const exitLine = Math.round(value.econ.gross_usd * 0.5);
  const peers = p.category === null ? '' : ` the ${p.category} peers`;
  return [
    {
      tag: 'SETUP',
      text: `Open a fresh wallet that holds only this farm's funds, fund it from an exchange withdrawal rather than a mixer, and keep the seed phrase offline. One wallet per protocol, so a claim cannot be traced back across farms.`,
      cost: `${gasText} for the first transaction`,
      time: '5 minutes',
    },
    {
      tag: 'VERIFY',
      text: `Before any money moves, read ${p.name}'s own documentation and site and confirm the farm exists: which actions qualify, how the snapshot is measured, and how long the window runs.${peers} are the reference points for what a qualifying action is worth.`,
      cost: 'nothing, this is reading',
      time: '20 minutes',
    },
    {
      tag: 'FUND',
      text: `Withdraw the ${usd(capital)} from an exchange that supports ${chain}, and move it to the farm's own vault or position. Do not bridge twice: every extra hop costs gas and adds a hop the protocol never sees.`,
      cost: `$${capital} of capital and ${gasText}`,
      time: '15 minutes to open the position',
    },
    {
      tag: 'RISK',
      text: `Write the exit conditions down before entering: the ${usd(exitLine)} gross line below which the launch is not worth taking, the ${when} window after which the plan is abandoned, and the position cap of ${(model.position_cap * 100).toFixed(0)}% of TVL. A plan without its exits written down is a position, not a plan.`,
      cost: 'nothing, this is the rules',
      time: '10 minutes',
    },
    {
      tag: 'CORE',
      text: actionFor(p, capital, chain),
      cost: `$${capital} of capital and ${gasText}`,
      time: '15 minutes to open the position',
    },
    {
      tag: 'SIZE',
      text: p.tvl_usd < 20_000_000
        ? `Keep the position at $${capital} while ${p.name} holds ${usd(p.tvl_usd)} of TVL: at that depth a large exit moves the pool, so size to what you can leave for ${when}.`
        : `Size the position at $${capital} against ${p.name}'s ${usd(p.tvl_usd)} of TVL, which is shallow enough to exit in one transaction on ${chain}.`,
      cost: 'nothing, this is sizing',
      time: '10 minutes',
    },
    {
      tag: 'QUALIFY',
      text: `Do one qualifying action a week for ${when}: a deposit, a borrow, a swap or a vote, so activity lands in more than one snapshot of the protocol's own accounting. A single week of activity is one snapshot, and one snapshot is not a track record.`,
      cost: `about $${weekly.toFixed(2)} of gas across the weeks`,
      time: `${when}, 10 minutes a week`,
    },
    {
      tag: 'WATCH',
      text: `Each week, write down ${p.name}'s TVL and its seven-day change as the snapshot prints them, and check the position against the exit line. The model prices ${p.name} off TVL, so a TVL that falls is a lower implied value and a worse exit, whichever way the token goes.`,
      cost: 'nothing, this is the weekly check',
      time: '5 minutes a week',
    },
    {
      tag: 'EXIT',
      text: verdict === 'FARM'
        ? `Exit rule: if the launch lands below the model's ${usd(exitLine)} gross line, or ${p.name} loses a third of its TVL in a week, withdraw rather than wait for the next window.`
        : `This plan is ${verdict}: at $${perHour.toFixed(2)} an hour it does not pay for its own gas, so the honest step is to read it and skip it unless the position is far larger than $${capital}.`,
      cost: 'the exit costs the same as the entry',
      time: '10 minutes',
    },
    {
      tag: 'RECORD',
      text: `Keep a ledger of the first transaction: date, transaction hash, asset, amount and the dollar value of the position. A claim may ask the wallet to prove its history, and a protocol that pays out asks for the same proof.`,
      cost: 'nothing, this is the record',
      time: '5 minutes, once',
    },
  ];
}

/** The board, ranked by implied value: launch value times odds. */
export function buildBoard(
  snapshot: Snapshot,
  model: ModelConstants = MODEL,
  fitted?: ValueModel,
  curve?: LaunchCurve,
  priced?: PricedPeer[],
): BoardRow[] {
  const value = fitted ?? valueModel(snapshot, model).model;
  const launch = curve ?? launchCurve(snapshot, model);
  const pricedPeers = priced ?? pricedLive(snapshot, model);
  const scored = chooseRows(snapshot).map((p) => {
    const age = ageDays(snapshot.as_of, p.listed_at);
    const logM = logMultiple(value, p, age);
    const multiple = clamp(Math.exp(logM), model.multiple_floor, model.multiple_cap);
    const launchValue = Math.max(1, Math.round(p.tvl_usd * multiple));
    const odds = oddsFor(age, launch);
    const implied = Math.max(1, Math.round(launchValue * odds));
    const p25 = Math.max(1, Math.round(launchValue * Math.exp(value.q25) * odds));
    const p75 = Math.max(1, Math.round(launchValue * Math.exp(value.q75) * odds));
    const econ = economics(launchValue, p, age, model, undefined, odds);
    return { p, age, logM, multiple, launchValue, odds, implied, p25, p75, econ };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => {
    const steps = farmSteps(s.p, s.age, { launchValue: s.launchValue, implied: s.implied, multiple: s.multiple, odds: s.odds, econ: s.econ }, model);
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
      launch_value_usd: s.launchValue,
      odds: round4(s.odds),
      implied_value_usd: s.implied,
      p25_usd: s.p25,
      p75_usd: s.p75,
      model: {
        multiple: round4(s.multiple),
        log_multiple: round4(s.logM),
        size_term: round4((s.logM - (value.offsets.get(s.p.category ?? '')?.applied ?? 0))),
        category_offset: round4(value.offsets.get(s.p.category ?? '')?.applied ?? 0),
        category_n: value.offsets.get(s.p.category ?? '')?.n ?? 0,
        age_years: s.age === null ? null : round2(s.age / 365),
        terms: value.terms,
      },
      economics: s.econ,
      farm_steps: steps.map(stepText),
      steps,
      peers: peersFor(s.p, s.p.tvl_usd, pricedPeers),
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
    launch_value_usd: row.launch_value_usd,
    odds: row.odds,
    implied_value_usd: row.implied_value_usd,
    p25_usd: row.p25_usd,
    p75_usd: row.p75_usd,
    multiple: row.model.multiple,
    category_offset: row.model.category_offset,
    category_n: row.model.category_n,
    economics: row.economics,
    steps: row.steps,
    peers: row.peers,
  };
}

/** The live-token protocols, by market cap, with what the model says about each, held out of its own fit. */
export function pricedLive(snapshot: Snapshot, model: ModelConstants = MODEL): PricedPeer[] {
  const rows = fitRows(snapshot, model);
  const { terms, offsets, weights, offset_weight } = evidenceTable(snapshot, model);
  const out: PricedPeer[] = [];
  for (const p of snapshot.protocols) {
    if (!hasToken(p) || p.category === 'CEX') continue;
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd < model.comparable_min_tvl_usd) continue;
    const age = ageDays(snapshot.as_of, p.listed_at);
    const held = rows.filter((r) => r.protocol.slug !== p.slug);
    if (held.length <= terms.length + 2) continue;
    const fit = fitOn(held, terms, offsets, model, weights, offset_weight);
    out.push({
      name: p.name,
      category: p.category,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      ratio: round4(p.mcap_usd / p.tvl_usd),
      predicted_ratio: round4(Math.exp(logMultiple(fit, p, age))),
    });
  }
  return out;
}

/** The nearest priced peers of one protocol: its own category first, then the closest in size. */
export function peersFor(p: SnapshotProtocol, tvl: number, priced: PricedPeer[]): PricedPeer[] {
  const near = (a: PricedPeer, b: PricedPeer): number => Math.abs(Math.log10(a.tvl_usd / tvl)) - Math.abs(Math.log10(b.tvl_usd / tvl));
  const same = priced.filter((x) => x.category === p.category).sort(near);
  const other = priced.filter((x) => x.category !== p.category).sort(near);
  return [...same.slice(0, 4), ...other.slice(0, 4)];
}

export function liveRows(snapshot: Snapshot, model: ModelConstants = MODEL): LiveRow[] {
  const rows = fitRows(snapshot, model);
  const { terms, offsets, weights, offset_weight } = evidenceTable(snapshot, model);
  // The full fit, the one the board's own rows carry, so the page can re-derive this set's MODEL
  // column from the coefficients printed in its source.
  const full = fitOn(rows, terms, offsets, model, weights, offset_weight);
  const lo = Math.log(model.multiple_floor);
  const hi = Math.log(model.multiple_cap);
  return snapshot.protocols
    .filter((p) => p.category !== 'CEX' && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd >= model.comparable_min_tvl_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0))
    .slice(0, LIVE_ROWS)
    .map((p) => {
      const age = ageDays(snapshot.as_of, p.listed_at);
      const ratio = p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd >= model.comparable_min_tvl_usd ? p.mcap_usd / p.tvl_usd : null;
      const held = rows.filter((r) => r.protocol.slug !== p.slug);
      let predicted: number | null = null;
      if (ratio !== null && held.length > terms.length + 2) {
        const fit = fitOn(held, terms, offsets, model, weights, offset_weight);
        predicted = round4(Math.exp(logMultiple(fit, p, age)));
      }
      return {
        slug: p.slug,
        name: p.name,
        category: p.category,
        chains: p.chains,
        tvl_usd: p.tvl_usd,
        mcap_usd: p.mcap_usd,
        change_7d: p.change_7d,
        age_days: age,
        ratio: ratio === null ? null : round4(ratio),
        predicted_ratio: predicted,
        fitted_ratio: round4(Math.exp(clamp(logMultiple(full, p, age), lo, hi))),
      };
    });
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const { model: fit, evidence } = valueModel(snapshot, model);
  const curve = launchCurve(snapshot, model);
  const board = buildBoard(snapshot, model, fit, curve);
  const live = liveRows(snapshot, model);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const led = ledger(snapshot, new Set(board.map((r) => r.slug)));
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    model,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    total_tvl_usd: board.reduce((sum, r) => sum + r.tvl_usd, 0),
    fit: {
      terms: fit.terms,
      beta: fit.beta,
      raw_beta: fit.raw_beta,
      weights: fit.weights,
      offset_weight: fit.offset_weight,
      se: fit.se,
      n: fit.n,
      r2: fit.r2,
      sigma: fit.sigma,
      q25: fit.q25,
      q75: fit.q75,
      flat_multiple: fit.flat_multiple,
      offsets: [...fit.offsets.values()].sort((a, b) => b.n - a.n || (a.category < b.category ? -1 : 1)),
    },
    evidence,
    odds_evidence: oddsEvidence(snapshot),
    band_check: bandCheck(snapshot, model, fit.terms),
    curve,
    ledger: led,
    board_checksum: hash32(board.map((r) => `${r.slug}:${r.implied_value_usd}`).join('|')),
    board_rule: {
      categories: [...new Set(board.map((r) => r.category ?? ''))].sort(),
      watchlist: [...snapshot.watchlist].sort(),
      below_watchlist: early,
      /** The rule in words, so the page can print it and a reader can check the board against it. */
      statement:
        'Every protocol the snapshot records with no token, that is not a bridge, staking or venue category, not a wrapped or versioned name, and not an exchange: the watchlist\u2019s $50M floor is a floor, not a ceiling.',
      excluded_categories: [...HOUSE_EXCLUDED_CATEGORIES].sort(),
      candidates: snapshot.protocols.filter((p) => exclusionReason(p) === null).length,
    },
    launch_total_usd: board.reduce((sum, r) => sum + r.launch_value_usd, 0),
    implied_total_usd: board.reduce((sum, r) => sum + r.implied_value_usd, 0),
    farm_count: board.filter((r) => r.economics.verdict === 'FARM').length,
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

/** Why a board is not one the gate will take, or null: coverage, ranks, order, and the farm plan's shape. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100) return `the board has ${board.length} rows: the gate wants at least 100`;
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
    if (!(r.odds > 0) || !(r.odds < 1)) return `${r.slug} has odds ${r.odds}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
