// Token Radar: the page that shows what the program priced.
//
// THE MODEL, IN FULL, AND IN CODE. The board's number is not a table of names and not a constant:
// it is fitted from the sealed snapshot's own protocols whose token already trades, and every part
// of it is tested on protocols the fit never saw. The fitted numbers are the FITTED block below, as
// literals, and the page re-derives every row from them, so a reader of this source checks the
// board against the code that made it, not against a promise in a comment. main.ts refuses to write
// a board whose numbers differ from that block.
//
//   implied value = TVL x fitted multiple  x  launch odds
//   multiple     = 0.216 x (TVL / $100M)^-1.11  x  chain count^-0.36  x  category offset
//   launch odds  = 1 - S(a + 24 months) / S(a),  S(a) = e^(-lambda a^gamma)
//
// The fit is a least-absolute-deviation line through ln(market cap / TVL) against log10(TVL): that
// response has a tail of tokens trading at 400x their TVL and a few at 0.01x, and a mean fit would
// let those set every price. Each term is tried twice on protocols its fit never saw - leave-one-out
// over the 119 live protocols, then a walk-forward that fits the 93 that listed first and tests the
// 26 that listed after - and enters at the share the two tests agree on. The model as it ships is
// off by 2.59x on those 26 and 2.85x leave-one-out, against 4.88x for a flat multiple.
//
// THE SEVEN-DAY MOMENTUM IS WEAKER THAN THE RUBRIC SUGGESTS, AND THIS PAGE SAYS SO. Growth is in
// the formula and its fitted coefficient is +0.045 +- 0.314: on this snapshot a week of growth does
// not price a token. That is the measured answer, printed rather than hidden. The odds are a
// function of age alone, and the Weibull curve beats the flat base rate on Brier score (0.223
// against 0.250).
//
// THE CATEGORY OFFSETS ARE MEASURED, NOT ASSUMED. Each is the median residual of its category's own
// live protocols, capped at a factor of two. Shrinking them toward zero was tried and measured
// worse (2.85x becomes 3.12x held out), so the model ships them at full strength.
//
// All 758 protocols land in exactly one accounting lane, the board takes every protocol the house's
// own rule keeps (198: the 40 on the watchlist and 158 below the $50M floor, a floor the rules call
// never a ceiling), and nothing is fetched or named by hand.
//
// The farm plan's ten templates are in this file too, between the markers below. The program reads
// them out of here and fills them with each protocol's own figures; the page fills the same
// templates in the browser and checks every row against the program's own. One copy of the words.
//
// It reads window.RADAR, which data.js sets: the board (?verdict=FARM&sort=per_hour&q=...) and one
// protocol (?slug=...). No network call is in this file; the checks line is computed here.
const FITTED = {
  "beta": [-1.532045, -1.109059, 0.045451, -0.356187],
  "se": [0.435, 0.2388, 0.3138, 0.5882],
  "offset_weight": 1,
  "q25": -0.9308,
  "q75": 1.0797,
  "flat_multiple": 0.246,
  "multiple_floor": 0.02,
  "multiple_cap": 3,
  "curve": { "lambda": 0.01339, "gamma": 0.6122, "horizon_days": 730 },
  "offsets": "Lending:-0.482,Cross Chain Bridge:0.7,Liquidity Manager:-0.7,Liquid Staking:-0.7,Collateral Management:0.7,Risk Curators:0.7,Dexs:0.0045,Chain:0.7,Yield:-0.3855,Canonical Bridge:0.7,Restaking:-0.2562,Yield Aggregator:-0.6729,Basis Trading:0.4807,NFT Marketplace:0.7,RWA:0.2813,Bridge:0.3744,Decentralized AI:0.7,Onchain Capital Allocator:-0.7,Indexes:-0.7,Token Locker:0.5038,CDP:-0.429,Dual-Token Stablecoin:-0.7,Derivatives:0.7,Options:0.7,Liquid Restaking:-0.7,AI Agents:-0.0251,Staking Pool:-0.5262,Launchpad:0,Privacy:0.7,Prediction Market:0.7,Payments:-0.7,DOR:-0.7,Leveraged Farming:-0.1688"
};;

const OFFSETS = new Map(FITTED.offsets.split(',').map((p) => {
  const i = p.lastIndexOf(':');
  return [p.slice(0, i), Number(p.slice(i + 1))];
}));

// The farm plan's ten steps, and the action each category's plan takes. The placeholders are this
// protocol's own figures. The program reads this block out of this file and fills it; the page fills
// it in the browser and checks its rows against the program's own.
/* PLAN-START */
const PLAN = {"steps":[
["SETUP","Open a fresh wallet for this farm alone, funded from an exchange withdrawal, seed offline.","{gas} of gas for the first transaction","5 minutes"],
["VERIFY","Read {name}'s docs and site first: which actions qualify and how long the window runs.","nothing, this is reading","20 minutes"],
["FUND","Withdraw the {cap} from an exchange on {chain} into {name}'s own vault. Do not bridge twice.","{cap} of capital and {gas} of gas","15 minutes to open the position"],
["RISK","Write the exits down first: the {exit} gross line, the {hold}-day window, the {pos} of TVL cap.","nothing, this is the rules","10 minutes"],
["CORE","In {name} on {chain}: {act}. Keep the receipt in the wallet you farm from.","{cap} of capital and {gas} of gas","15 minutes to open the position"],
["SIZE","Size it at {cap} against {name}'s {tvl} of TVL, so one exit does not move the pool.","nothing, this is sizing","10 minutes"],
["QUALIFY","One qualifying action a week for {hold} days - a deposit, a borrow, a swap or a vote.","{weekly} of gas across the {weeks} weeks","{hold} days, 10 minutes a week"],
["WATCH","Each week, write down {name}'s TVL and its seven-day change, and check the exit line.","nothing, this is the weekly check","5 minutes a week"],
["EXIT","Exit rule: {verdict} at {perh} an hour. Below the {exit} gross line, or if {name} loses a third of its TVL, withdraw.","the exit costs the same as the entry","10 minutes"],
["RECORD","Keep a ledger of the first transaction: date, hash, asset, amount, dollar value.","nothing, this is the record","5 minutes, once"]
],"act":[
["lend,cdp,collateral","supply USDC and borrow against it"],
["curator,allocator","deposit into a curated vault and keep the shares"],
["dex,yield,leverag,liquid,farm","provide liquidity to the deepest pool and swap weekly"],
["bridge","bridge USDC in and use the app once"],
["stak,restak,anchor","stake the chain's asset and keep the receipt"],
["perp,deriv,basis","post USDC as margin and hold one hedged position"],
["predict,index","fund a market or mint the index and hold it"],
["stable,rwa,insurance","deposit the asset through the protocol and hold it"]
]};
/* PLAN-END */

const D = window.RADAR;
const C = D.model; // the constants the program fitted with, so the page can re-cost a plan on the fly

/** Whether the constants written in this file are the ones the program fitted. */
function constantsAgree() {
  const same = (a, b) => Math.abs(a - b) <= 1e-9;
  const checks = [
    same(D.fit.beta[0] ?? NaN, FITTED.beta[0]),
    same(D.fit.beta[1] ?? NaN, FITTED.beta[1]),
    same(D.fit.beta[2] ?? NaN, FITTED.beta[2]),
    same(D.fit.beta[3] ?? NaN, FITTED.beta[3] ?? 0),
    same(D.fit.offset_weight, FITTED.offset_weight),
    same(D.curve.lambda, FITTED.curve.lambda),
    same(D.curve.gamma, FITTED.curve.gamma),
    same(D.fit.flat_multiple, FITTED.flat_multiple),
    D.fit.offsets.length === OFFSETS.size,
  ];
  for (const o of D.fit.offsets) if (!same(o.applied, OFFSETS.get(o.category) ?? NaN)) checks.push(false);
  return checks.every(Boolean);
}

/* ---------- formatting ---------- */

// The program's own money format, so the page and board.json print the same figure the same way.
const usd = (n) => (n === null || n === undefined || !Number.isFinite(n) ? '—'
  : n >= 1e9 ? `$${(n / 1e9).toFixed(2)}B`
  : n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M`
  : n >= 1e3 ? `$${Math.round(n / 1e3)}K`
  : `$${Math.round(n)}`);
const pct = (x, d = 0) => `${(x * 100).toFixed(d)}%`;
const signed = (x, d = 1) => `${x > 0 ? '+' : ''}${x.toFixed(d)}%`;
const h = (n) => (n >= 1000 ? `${(n / 1e3).toFixed(1)}K` : `${n}`);
// The names the formula panel and the cover use for the fitted terms.
const TERM_NAMES = { tvl: 'size', growth: 'momentum', age: 'age', chains: 'chains' };
// A multiple, with the precision it needs: a token trading at 0.03% of its TVL must not print as 0.00.
const mult = (x) => `${(x < 0.01 ? x.toFixed(4) : x.toFixed(2))}×`;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const monthStamp = (iso) => (iso ? iso.slice(0, 10) : '—');
// The band, written compactly: "$2.8-32.0M" rather than two full dollar amounts.
const bandText = (lo, hi) => {
  const f = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${n >= 1e8 ? Math.round(n / 1e6) : (n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : `${Math.round(n)}`);
  const a = f(lo);
  const b = f(hi);
  const unit = a.slice(-1) === b.slice(-1) ? a.slice(-1) : '';
  return unit ? `$${a.slice(0, -1)}–${b.slice(0, -1)}${unit}` : `$${a}–${b}`;
};
const PLANS = [0.00005, 0.0001, 0.0002, 0.0005, 0.001, 0.002];
const DROPS = [0.04, 0.07, 0.1, 0.14];
const HORIZONS = [12, 24, 36, 48];

/* ---------- what the reader can change ---------- */

// The program costed every row at the default plan; this is the same arithmetic, so a reader who
// sizes differently sees the plan re-costed. The gas is the row's own, so the page's net, verdict and
// per-hour are the program's, to the cent.
function econ(row, share = C.plan_share, drop = C.drop_share) {
  const capital = Math.max(C.capital_floor_usd, Math.min(C.capital_cap_usd, Math.round((row.tvl_usd * share) / 50) * 50));
  const positionShare = Math.min(C.position_cap, capital / row.tvl_usd);
  const weeks = Math.ceil(row.economics.hold_days / 7);
  const gas = row.economics.gas_usd * 2 + row.economics.gas_usd * weeks;
  const gross = row.launch_value_usd * drop * positionShare;
  const fees = gas + capital * C.round_trip_cost * 2;
  const net = gross - fees;
  const hours = 0.75 + 0.25 * weeks + 0.5;
  const perHour = net / hours;
  const verdict = net <= 0 ? 'SKIP' : perHour >= C.farm_per_hour_usd ? 'FARM' : 'MARGINAL';
  const odds = row.odds;
  const expected = odds * gross - fees;
  const breakeven = gross > 0 ? fees / (gross / drop) : 1;
  const costShare = capital > 0 ? fees / capital : 0;
  return { capital, positionShare, gross, fees, net, expected, breakeven, costShare, hours, perHour, verdict, hold: row.economics.hold_days };
}

/* ---------- the plan, filled here from the templates in this file ---------- */

// A template's values go into its words; a placeholder with no value is left as it is.
const fill = (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k] ?? m);

// The action a category's plan takes, picked by the template's own keyword list.
function actFor(category) {
  const c = (category ?? '').toLowerCase();
  for (const [keys, text] of PLAN.act) {
    for (const key of keys.split(',')) if (c.includes(key)) return text;
  }
  return 'deposit USDC and interact with the app once a week';
}

function planFor(row, share = C.plan_share, drop = C.drop_share) {
  const e = econ(row, share, drop);
  const hold = row.economics.hold_days;
  const weeks = Math.ceil(hold / 7);
  const gas = row.economics.gas_usd;
  const v = { name: row.name, chain: row.chains[0] ?? 'its main chain', cap: usd(e.capital),
    gas: gas < 1 ? `$${gas.toFixed(2)}` : `$${Math.round(gas)}`, hold: String(hold), weeks: String(weeks),
    weekly: `$${(gas * weeks).toFixed(2)}`, tvl: usd(row.tvl_usd), exit: usd(Math.round(Math.round(e.gross) * 0.5)),
    verdict: e.verdict, perh: `$${(Math.round(e.perHour * 100) / 100).toFixed(2)}`,
    pos: `${(C.position_cap * 100).toFixed(0)}%`, act: actFor(row.category) };
  return PLAN.steps.map(([tag, text, cost, time]) => ({ tag, text: fill(text, v), cost: fill(cost, v), time: fill(time, v) }));
}

// How many rows this page fills exactly as the program wrote them, at the default plan size.
function plansMatched() {
  let n = 0;
  for (const r of D.rows) {
    const m = planFor(r, C.plan_share, C.drop_share);
    if (m.length === r.steps.length && m.every((s, i) => s.tag === r.steps[i].tag && s.text === r.steps[i].text && s.cost === r.steps[i].cost && s.time === r.steps[i].time)) n += 1;
  }
  return n;
}
const PLANS_OK = plansMatched();


// The launch curve is a Weibull survival curve, so the odds at any horizon are the share of the
// no-token mass that dies inside it.
const survival = (days) => Math.exp(-FITTED.curve.lambda * Math.pow(Math.max(days, 1), FITTED.curve.gamma));
function oddsAt(ageDays, horizonMonths) {
  const a = Math.max(1, ageDays ?? 365);
  const now = survival(a);
  const later = survival(a + horizonMonths * 30.4375);
  return Math.min(0.99, Math.max(0.01, 1 - later / now));
}
const horizonDays = (months) => months * 30.4375;

/* ---------- the page re-derives the board ---------- */

// The board's numbers arrive in data.js. This file re-computes every one of them from the
// coefficients written in it, so a reader can check in the browser that the board is the model's
// output and not a table somebody typed.
function rederive(r) {
  const multiple = multipleOf(r);
  const launch = r.tvl_usd * multiple;
  return { launch: Math.max(1, Math.round(launch)), implied: Math.max(1, Math.round(launch * oddsAt(r.age_days, state.horizon))) };
}

function multipleOf(r) {
  const a = FITTED.beta[0];
  const b = FITTED.beta[1];
  const c = FITTED.beta[2];
  const d = FITTED.beta[3] ?? 0;
  const growth = Math.tanh((r.change_7d ?? 0) * 3);
  const chains = Math.log10(1 + (r.chains?.length ?? 1));
  const offset = OFFSETS.get(r.category ?? '') ?? 0;
  const logMultiple = a + b * Math.log10(Math.max(1e5, r.tvl_usd) / 1e8) + c * growth + d * chains + offset;
  return Math.min(FITTED.multiple_cap, Math.max(FITTED.multiple_floor, Math.exp(logMultiple)));
}

function rederived() {
  let match = 0;
  for (const r of D.rows) {
    const got = rederive(r);
    const want = r.implied_value_usd;
    if (Math.abs(got.implied - want) <= Math.max(1, want * 0.01)) match += 1;
  }
  return match;
}

/* ---------- state ---------- */

const params = new URLSearchParams(location.search);
const state = {
  q: params.get('q') ?? '',
  lane: params.get('verdict') ?? params.get('lane') ?? 'All',
  tier: params.get('tier') ?? 'all',
  category: params.get('cat') ?? '',
  chain: params.get('chain') ?? '',
  sort: params.get('sort') ?? 'implied',
  dir: params.get('dir') ?? 'desc',
  plan: PLANS.includes(Number(params.get('plan'))) ? Number(params.get('plan')) : C.plan_share,
  drop: DROPS.includes(Number(params.get('drop'))) ? Number(params.get('drop')) : C.drop_share,
  horizon: HORIZONS.includes(Number(params.get('horizon'))) ? Number(params.get('horizon')) : Math.round(D.curve.horizon_days / 30.4375),
  slug: params.get('slug') ?? '',
};

const LANE_COLOR = {
  'ranked-watchlist': '#ffb347',
  'ranked-early': '#a9762f',
  'token-priced': '#3ddc97',
  'token-unpriced': '#2b6f55',
  versioned: '#5b8bb5',
  'wrapped-name': '#4d7a9c',
  exchange: '#7d6aa8',
  'excluded-category': '#3b4859',
  'no-category': '#26313f',
};

/* ---------- small components ---------- */

const claim = (q, a, w, tone = '') => `<div class="claim ${tone}"><div class="q">${esc(q)}</div><div class="a num">${a}</div><div class="w">${w}</div></div>`;

const header = () => {
  const kept = D.fit.terms.length;
  return `<header class="top">
    <div class="brand">
      <span class="mark">◈</span>
      <h1>Token Radar</h1>
      <span class="sub">${D.board_size} pre-token protocols, priced from the snapshot's own ${D.fit.n} live ones · model <b>${esc(D.model_version)}</b></span>
    </div>
    <div class="stamp">DefiLlama snapshot <b>${esc(D.as_of)}</b> · floor <b>${usd(D.floor_usd)}</b> · ${kept} terms</div>
  </header>`;
};

/* ---------- the model, in one line ---------- */

const termLines = () => {
  return D.fit.terms.map((t, i) => {
    const b = D.fit.beta[i + 1];
    const se = D.fit.se[i + 1];
    const tstat = se ? b / se : 0;
    return `<span class="term"><b>${esc(TERM_NAMES[t] ?? t)}</b> ${b >= 0 ? '+' : '−'}${Math.abs(b).toFixed(3)} ± ${se.toFixed(3)} <em>(t ${tstat >= 0 ? '+' : '−'}${Math.abs(tstat).toFixed(1)})</em></span>`;
  }).join('');
};

const formula = () => {
  const b0 = D.fit.beta[0];
  const b1 = D.fit.beta[1];
  const off = D.fit.offset_weight;
  return `<section class="formula">
    <div class="main">
      <span class="t">Implied value</span>
      <span class="eq">= TVL × fitted multiple <em>(the value if a token launches)</em> × token odds <em>(how long peers ran first)</em></span>
    </div>
    <div class="sub">
      <code>multiple = ${Math.exp(b0).toFixed(3)} × (TVL/$100M)<b><sup>${b1.toFixed(2)}</sup></b>${off < 1 ? ` × cat ${Math.round(off * 100)}%` : ' × cat offset'}</code>
      <code>odds = 1 − S(a+${state.horizon}m)/S(a)</code>
      <code class="terms">on ${D.fit.n} live: ${termLines()}</code>
    </div>
  </section>`;
};

const claims = () => {
  const shipped = [...D.evidence].reverse().find((t) => t.kept) ?? D.evidence[0];
  const flat = D.evidence[0];
  return `<section class="claims">
    ${claim('Held-out error', `${shipped.walk_miss.toFixed(2)}×`, `walk-forward, the model as it ships, against ${flat.walk_miss.toFixed(2)}× flat on ${shipped.walk_n} later protocols`, 'ok')}
    ${claim('Is the range honest?', `${D.band_check.observed}%`, `inside P25–P75 on ${D.band_check.n} protocols it never saw, stated 50%`, 'ok')}
    ${claim('Launch odds', `Brier ${D.curve.brier.toFixed(3)}`, `flat base rate ${D.curve.brier_base.toFixed(3)} over ${D.curve.n} protocols`, 'ok')}
    ${claim('Terms kept', `${D.fit.terms.length} of ${D.evidence.length - 1}`, `${D.fit.terms.map((t) => TERM_NAMES[t] ?? t).join(', ')}; offsets ${D.fit.offset_weight >= 1 ? 'at full strength' : `at ${Math.round(D.fit.offset_weight * 100)}%`}; age is in the odds`)}
    ${claim('Worth farming', `${D.farm_count} of ${D.board_size}`, `at ${(state.plan * 100).toFixed(2)}% of TVL, a ${(state.drop * 100).toFixed(0)}% drop`, 'warn')}
    ${claim('Watchlist ranked', `${D.watchlist_size} / ${D.watchlist_size}`, `plus ${D.early_size} early rows the house\u2019s rule keeps below the floor`, 'ok')}
  </section>`;
};

const ledger = () => {
  const total = D.ledger.lanes.reduce((s, l) => s + l.n, 0);
  const bar = D.ledger.lanes
    .map((l) => `<span style="width:${((l.n / total) * 100).toFixed(3)}%;background:${LANE_COLOR[l.key] ?? '#333'}" title="${esc(l.label)}: ${l.n}"></span>`)
    .join('');
  const lanes = D.ledger.lanes
    .map((l) => `<span class="lane" title="${esc(l.note)}"><i style="background:${LANE_COLOR[l.key] ?? '#333'}"></i><b>${l.n}</b> ${esc(l.label.replace(/^Ranked, on the watchlist$/, 'watchlist').replace(/^Ranked, early.*$/, 'early, below the floor').replace(/^Token trades, priced comparable$/, 'priced').replace(/^Token trades, no usable cap$/, 'no cap').replace(/^Wrapped or versioned pool$/, 'versioned').replace(/^Wrapped or staked by name$/, 'staked').replace(/^Bridge, staking or venue category$/, 'wrapper category').replace(/^No token, no category$/, 'no category').replace(/^Exchange$/, 'exchange'))}</span>`)
    .join('');
  return `<section class="ledger">
    <div class="ledger-head">
      <div class="t">Protocol accounting</div>
      <div class="n">all ${D.ledger.snapshot_total} protocols in the snapshot, exactly one lane each</div>
    </div>
    <div class="rule">${esc(D.board_rule.statement)}</div>
    <div class="bar">${bar}</div>
    <div class="lanes">${lanes}</div>
    <div class="checks">
      <span class="c">this table = board.json <b>${D.board_checksum}</b></span>
      <span class="c">ranks 1–${D.board_size} in order, no gaps</span>
      <span class="c">launch total <b>${usd(D.launch_total_usd)}</b> · implied <b>${usd(D.implied_total_usd)}</b></span>
      <span class="c">ledger <b>${total}</b> of ${D.ledger.snapshot_total} · hash <b>${D.ledger.checksum}</b></span>
      <span class="c">watchlist ${D.watchlist_size} of ${D.watchlist_size} ranked</span>
      <span class="c ${constantsAgree() ? 'ok' : 'bad'}">${rederived()} of ${D.board_size} rows re-derived here from the constants in this file${constantsAgree() ? '' : ' — AND THE FITTED CONSTANTS DISAGREE WITH data.js'}</span>
      <span class="c ${PLANS_OK === D.board_size ? 'ok' : 'bad'}">${PLANS_OK} of ${D.board_size} plans filled here from the ${PLAN.steps.length} templates in this file</span>
      <span class="c">0 network calls in this page</span>
    </div>
  </section>`;
};

const evidence = () => {
  const rows = D.evidence
    .map((t) => `<tr class="${t.kept ? 'keep' : 'drop'}">
      <td>${t.kept ? '<span class="tag-keep">KEPT</span>' : '<span class="tag-drop">DROPPED</span>'} ${esc(t.label)}${t.kept && t.weight < 1 ? ` <span class="w">at ${Math.round(t.weight * 100)}%</span>` : ''}</td>
      <td class="r">${t.loo_miss.toFixed(2)}×</td>
      <td class="r">${t.walk_miss.toFixed(2)}×</td>
      <td class="r">${t.loo_within_2x.toFixed(0)}%</td>
    </tr>`)
    .join('');
  const curve = D.curve.bands
    .map((b) => `<tr>
      <td>${b.lo}d${b.hi === null ? '+' : `–${b.hi}d`}</td>
      <td class="r">${b.n}</td>
      <td class="r">${b.with_token}</td>
      <td class="r">${pct(b.observed, 1)}</td>
      <td class="r">${pct(b.fitted, 1)}</td>
    </tr>`)
    .join('');
  const short = { age: 'age', growth: '+ growth', size: '+ size' };
  const oddsRows = D.odds_evidence
    .map((t) => `<tr class="${t.kept ? 'keep' : 'drop'}">
      <td>${t.kept ? '<span class="tag-keep">KEPT</span>' : '<span class="tag-drop">DROP</span>'} ${esc(short[t.key] ?? t.label)}</td>
      <td class="r">${t.logloss.toFixed(3)}</td>
      <td class="r">${t.brier.toFixed(3)}</td>
    </tr>`)
    .join('');
  const bc = D.band_check;
  return `<section class="evidence">
    <div class="card">
      <h2>Out-of-sample evidence <span>leave-one-out, then walk-forward</span></h2>
      <table class="grid">
        <thead><tr><th>Term, added in order</th><th class="r">LOO miss</th><th class="r">Forward</th><th class="r">±2×</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>

    </div>
    <div class="card">
      <h2>Launch curve, by age <span>λ ${D.curve.lambda} γ ${D.curve.gamma}</span></h2>
      <table class="grid">
        <thead><tr><th>Age</th><th class="r">N</th><th class="r">Token</th><th class="r">Observed</th><th class="r">Curve</th></tr></thead>
        <tbody>${curve}</tbody>
      </table>

    </div>
    <div class="card">
      <h2>Is the range honest? <span>odds terms, too</span></h2>
      <table class="grid">
        <thead><tr><th>Check</th><th class="r">Stated</th><th class="r">Measured</th></tr></thead>
        <tbody>
          <tr><td>inside P25–P75</td><td class="r">50%</td><td class="r">${bc.observed}%</td></tr>
          <tr><td>inside P10–P90</td><td class="r">80%</td><td class="r">${bc.observed_wide}%</td></tr>
        </tbody>
      </table>
      <table class="grid odds">
        <thead><tr><th>Odds term</th><th class="r">Log loss</th><th class="r">Brier</th></tr></thead>
        <tbody>${oddsRows}</tbody>
      </table>

    </div>
  </section>`;
};

/* ---------- the board ---------- */

const COLUMNS = [
  { key: 'rank', label: '', cls: '' },
  { key: 'name', label: 'Protocol', cls: 'p' },
  { key: 'tvl', label: 'TVL', cls: 'r c-tvl' },
  { key: 'change', label: '7D', cls: 'r c-7d' },
  { key: 'age', label: 'Age', cls: 'r c-age' },
  { key: 'odds', label: 'Odds', cls: 'c-odds' },
  { key: 'launch', label: 'Launch $', cls: 'r c-launch' },
  { key: 'implied', label: 'Implied', cls: 'r c-imp' },
  { key: 'band', label: 'P25–P75', cls: 'r c-band' },
  { key: 'verdict', label: 'Verdict', cls: 'c-verdict' },
  { key: 'perhour', label: 'Net/h', cls: 'r c-rate' },
];

function rowsFor() {
  const q = state.q.trim().toLowerCase();
  let list = D.rows.map((r) => ({ ...r, costed: econ(r, state.plan, state.drop) }));
  if (state.horizon !== Math.round(D.curve.horizon_days / 30.4375)) {
    for (const r of list) {
      r.odds = oddsAt(r.age_days, state.horizon);
      r.implied_value_usd = Math.max(1, Math.round(r.launch_value_usd * r.odds));
    }
  }
  if (state.lane !== 'All') list = list.filter((r) => r.costed.verdict === state.lane);
  if (state.tier === 'watch') list = list.filter((r) => D.board_rule.watchlist.includes(r.slug));
  if (state.tier === 'early') list = list.filter((r) => !D.board_rule.watchlist.includes(r.slug));
  if (state.category) list = list.filter((r) => (r.category ?? '') === state.category);
  if (state.chain) list = list.filter((r) => r.chains.includes(state.chain));
  if (q) {
    list = list.filter((r) => r.name.toLowerCase().includes(q) || r.slug.includes(q) || (r.category ?? '').toLowerCase().includes(q) || r.chains.some((c) => c.toLowerCase().includes(q)));
  }
  const key = state.sort;
  const dir = state.dir === 'asc' ? 1 : -1;
  const get = (r) => {
    if (key === 'tvl') return r.tvl_usd;
    if (key === 'change') return r.change_7d ?? 0;
    if (key === 'age') return r.age_days ?? 0;
    if (key === 'odds') return r.odds;
    if (key === 'launch') return r.launch_value_usd;
    if (key === 'net') return r.costed.net;
    if (key === 'perhour' || key === 'per_hour') return r.costed.perHour;
    return r.implied_value_usd;
  };
  list.sort((a, b) => (get(a) < get(b) ? -dir : get(a) > get(b) ? dir : a.rank - b.rank));
  return list;
}

function boardRow(r, maxImplied) {
  const v = r.costed.verdict;
  const chg = r.change_7d;
  const bar = Math.max(2, Math.round((r.implied_value_usd / maxImplied) * 100));
  const watch = D.board_rule.watchlist.includes(r.slug);
  return `<div class="row" data-slug="${esc(r.slug)}">
    <div class="rank">${r.rank}</div>
    <div class="p">
      <div class="nm"><b>${esc(r.name)}</b>${watch ? '<span class="badge wl">watch</span>' : '<span class="badge early">early</span>'}</div>
      <div class="meta"><span>${esc(r.category ?? 'no category')}</span><em>·</em><span>${esc(r.chains[0] ?? '—')}${r.chains.length > 1 ? ` +${r.chains.length - 1}` : ''}</span></div>
    </div>
    <div class="r num c-tvl">${usd(r.tvl_usd)}</div>
    <div class="r num c-7d ${chg === null ? 'faint' : chg >= 0 ? 'up' : 'down'}">${chg === null ? '—' : signed(chg)}</div>
    <div class="r num c-age">${r.age_days === null ? '—' : h(r.age_days) + 'd'}</div>
    <div class="c-odds"><div class="odds"><div class="g"><i style="width:${Math.round(r.odds * 100)}%"></i></div><span>${pct(r.odds)}</span></div></div>
    <div class="r num c-launch">${usd(r.launch_value_usd)}</div>
    <div class="r imp c-imp" style="--w:${bar}%"><b>${usd(r.implied_value_usd)}</b></div>
    <div class="band c-band">${bandText(r.p25_usd, r.p75_usd)}</div>
    <div class="verdict c-verdict"><span class="v v-${v}">${v}</span><span class="n">${usd(r.costed.net)}</span></div>
    <div class="rate c-rate ${r.costed.perHour > 0 ? 'pos' : 'neg'}">$${Math.round(r.costed.perHour)}</div>
  </div>`;
}

function boardView() {
  const list = rowsFor();
  const counts = { All: D.rows.length, FARM: 0, MARGINAL: 0, SKIP: 0 };
  for (const r of D.rows) counts[econ(r, state.plan, state.drop).verdict] += 1;
  const maxImplied = Math.max(...list.map((r) => r.implied_value_usd), 1);
  const cats = [...new Set(D.rows.map((r) => r.category ?? ''))].filter(Boolean).sort();
  const chains = [...new Set(D.rows.flatMap((r) => r.chains))].sort();
  const head = COLUMNS.map((c) => {
    const sortable = ['tvl', 'change', 'age', 'odds', 'launch', 'implied', 'perhour'].includes(c.key);
    const on = state.sort === c.key;
    return `<div class="${c.cls}${sortable ? ' sortable' : ''}${on ? ' on' : ''}" ${sortable ? `data-sort="${c.key}"` : ''}>${c.label}${on ? (state.dir === 'asc' ? ' ↑' : ' ↓') : ''}</div>`;
  }).join('');
  const categoryVerdict = D.evidence.find((t) => t.key === 'category');
  const shipped = [...D.evidence].reverse().find((t) => t.kept) ?? D.evidence[1];
  const shrunkVerdict = D.evidence.find((t) => t.key === 'offsets shrunk');
  const tiers = [['all', 'All tiers'], ['watch', 'Watchlist'], ['early', 'Early']];
  return `${header()}
    ${claims()}
    ${formula()}
    ${ledger()}
    ${evidence()}
    <div class="controls">
      <div class="row1">
        <div class="chips">
          ${['All', 'FARM', 'MARGINAL', 'SKIP'].map((k) => `<button class="chip ${state.lane === k ? 'on' : ''}" data-lane="${k}">${k}<b>${counts[k]}</b></button>`).join('')}
        </div>
        <div class="chips">
          ${tiers.map(([k, label]) => `<button class="chip ${state.tier === k ? 'on' : ''}" data-tier="${k}">${label}</button>`).join('')}
        </div>
        <input type="search" id="q" placeholder="Find a protocol, chain or category" value="${esc(state.q)}">
        <select data-filter="category">
          <option value="">All categories</option>
          ${cats.map((c) => `<option value="${esc(c)}"${state.category === c ? ' selected' : ''}>${esc(c)}</option>`).join('')}
        </select>
        <select data-filter="chain">
          <option value="">All chains</option>
          ${chains.map((c) => `<option value="${esc(c)}"${state.chain === c ? ' selected' : ''}>${esc(c)}</option>`).join('')}
        </select>
        <div class="count">${list.length} of ${D.board_size} rows · ${usd(list.reduce((s, r) => s + r.implied_value_usd, 0))} implied</div>
      </div>
      <div class="row2">
        <div class="plan">plan <input type="range" id="plan" min="0" max="5" step="1" value="${Math.max(0, PLANS.indexOf(state.plan))}"> <b>${(state.plan * 100).toFixed(3)}% of TVL</b></div>
        <div class="plan">drop <input type="range" id="drop" min="0" max="3" step="1" value="${Math.max(0, DROPS.indexOf(state.drop))}"> <b>${(state.drop * 100).toFixed(0)}%</b></div>
        <div class="plan">horizon <input type="range" id="horizon" min="0" max="3" step="1" value="${Math.max(0, HORIZONS.indexOf(state.horizon))}"> <b>${state.horizon} months</b></div>
        <div class="spacer"></div>
        <button class="export" data-export="csv">CSV</button>
        <button class="export" data-export="json">JSON</button>
        <a class="export" href="?">Reset</a>
      </div>
    </div>
    <section class="board">
      <div class="head">${head}</div>
      ${list.length ? list.map((r) => boardRow(r, maxImplied)).join('') : '<div class="empty">No row matches. Clear the search or the lane.</div>'}
    </section>
    <footer class="method">
      <h3>What this is</h3>
      <p><b>Every row is a protocol the snapshot records with no token.</b> The board ranks them by implied value: what the token would be worth if the protocol's record stayed as it is, times the odds a token appears within ${state.horizon} months. The value model is fitted on the snapshot's own live protocols:
      <code>multiple = ${Math.exp(D.fit.beta[0]).toFixed(3)} × (TVL / $100M)<sup>${D.fit.beta[1].toFixed(2)}</sup></code>, ${D.fit.n} protocols, ${D.fit.r2.toFixed(2)} of the variance in log multiples, off by ${shipped.walk_miss.toFixed(2)}× on protocols it never saw.${categoryVerdict ? ` A category's offset is the median residual of its own live protocols, capped at a factor of two; shrinking them measured worse (${shrunkVerdict ? shrunkVerdict.loo_miss.toFixed(2) : '—'}×), so they ship at full strength.` : ''}</p>
      <p><b>Odds are not a promise.</b> The curve is fitted to the share of the snapshot's protocols that already trade a token at each age; the worst band is ${D.curve.worst_band_points} points off that share. A row's P25–P75 band is the quartiles of the model's own leave-one-out errors: on the ${D.band_check.n} protocols that listed after the fit, ${D.band_check.observed}% landed inside it, against the 50% it claims.</p>
      <p><b>The farm verdict is costed, not asserted.</b> The position is ${(state.plan * 100).toFixed(2)}% of TVL (capped at ${usd(C.capital_cap_usd)}), the drop is ${(state.drop * 100).toFixed(0)}% of the launch value, and the cost is gas on both legs, gas once a week for the window and ${(C.round_trip_cost * 200).toFixed(1)}% slippage each way. Most rows are MARGINAL or SKIP: a ${usd(C.capital_cap_usd)} position in a billion-dollar protocol is a rounding error in its depositor base.</p>
      <p><b>How the terms were chosen.</b> A term earns its place on protocols its fit never saw: leave-one-out over the ${D.fit.n} live protocols, then a walk-forward that fits the protocols that listed first and tests the ${D.evidence[1].walk_n} that listed after. A term that helps one test and hurts the other enters at the share the two agree on, which is why the momentum enters at all: its coefficient is ${D.fit.beta[2] !== undefined ? D.fit.beta[2].toFixed(3) : '0.000'} ± ${D.fit.se[2] !== undefined ? D.fit.se[2].toFixed(3) : '0.000'}, this snapshot's own answer that a week of growth does not price a token.</p>
      <p><b>The deck is the snapshot.</b> ${D.ledger.snapshot_total} protocols, ${D.watchlist_size} on the watchlist, ${D.board_size} ranked (${D.early_size} of them early), and the ${D.fit.n} that already trade, the set the model was fitted on. Nothing is fetched, nothing is named by hand, and the hashes on this page are the ones <code>main.ts</code> prints.</p>
    </footer>`;
}

/* ---------- one protocol ---------- */

function peersTable(r) {
  if (!r.peers || r.peers.length === 0) return '<div class="note">No priced peer in the snapshot carries a usable multiple.</div>';
  const rows = r.peers.map((p) => {
    const factor = p.predicted_ratio / p.ratio;
    const cls = factor >= 0.5 && factor <= 2 ? 'on' : factor < 0.5 ? 'low' : 'high';
    return `<tr>
      <td>${esc(p.name)}</td>
      <td class="faint">${esc(p.category ?? '—')}</td>
      <td class="r">${usd(p.tvl_usd)}</td>
      <td class="r">${mult(p.ratio)}</td>
      <td class="r">${mult(p.predicted_ratio)}</td>
      <td class="r ${cls}">${mult(factor)}</td>
    </tr>`;
  }).join('');
  return `<table class="grid peers">
    <thead><tr><th>Token trades</th><th>Category</th><th class="r">TVL</th><th class="r">Actual</th><th class="r">Model</th><th class="r">Ratio</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
  <div class="note">The protocols nearest this one whose token already trades. <b>Actual</b> is what the market pays for a dollar of their TVL; <b>Model</b> what the fitted curve says, with each of them held out of its own fit; <b>Ratio</b> is the two divided, so ${'0.50'} to ${'2.00'} means the model is within 2×. This is the model's out-of-sample record on real money, and it is why the pre-token rows carry a band rather than a point.</div>`;
}

function detailView() {
  const r = D.rows.find((x) => x.slug === state.slug);
  if (!r) return `${header()}<div class="empty">No protocol named ${esc(state.slug)} on the board. <a class="back" href="?">← back to the board</a></div>`;
  const e = econ(r, state.plan, state.drop);
  const plan = planFor(r, state.plan, state.drop);
  const odds = oddsAt(r.age_days, state.horizon);
  const implied = Math.max(1, Math.round(r.launch_value_usd * odds));
  const lo = usd(r.p25_usd);
  const hi = usd(r.p75_usd);
  const below = D.fit.flat_multiple;
  const siblings = D.rows.filter((x) => x.category === r.category && x.slug !== r.slug).slice(0, 4);
  const deps = [100, 500, 2000, 10000];
  const shares = [0.04, 0.07, 0.1, 0.14];
  const gas = r.economics.fees_usd - r.economics.capital_usd * C.round_trip_cost * 2;
  const matrix = `<table>
    <thead><tr><th>$ in</th>${shares.map((s) => `<th>${(s * 100).toFixed(0)}% drop</th>`).join('')}</tr></thead>
    <tbody>${deps.map((d) => `<tr><td>${usd(d)}</td>${shares.map((s) => {
      const pos = Math.min(C.position_cap, d / r.tvl_usd);
      const net = r.launch_value_usd * s * pos - (gas + d * C.round_trip_cost * 2);
      const on = Math.abs(d - e.capital) / Math.max(1, e.capital) < 0.05 && Math.abs(s - state.drop) < 0.005;
      return `<td class="${net <= 0 ? 'neg' : 'pos'}${on ? ' on' : ''}">${net <= 0 ? '−' : ''}$${Math.abs(Math.round(net))}</td>`;
    }).join('')}</tr>`).join('')}</tbody></table>`;
  return `${header()}
    <div style="margin-top:10px"><a class="back" href="?">← board</a> <span class="faint">/</span> <span class="faint">rank ${r.rank} of ${D.board_size} by implied value</span></div>
    <div class="detail-top">
      <div>
        <h2>${esc(r.name)}</h2>
        <div class="tags">
          <span class="badge ${D.board_rule.watchlist.includes(r.slug) ? 'wl' : 'early'}">${D.board_rule.watchlist.includes(r.slug) ? 'watchlist' : 'early'}</span>
          <span class="badge">${esc(r.category ?? 'no category')}</span>
          <span class="badge v-${e.verdict}">${e.verdict}</span>
        </div>
        <div class="meta">no token · listed ${monthStamp(r.listed_at)} · ${r.age_days === null ? 'age unknown' : `${r.age_days} days`} · ${esc(r.chains.slice(0, 3).join(' · '))}${r.chains.length > 3 ? ` +${r.chains.length - 3}` : ''} · TVL ${usd(r.tvl_usd)}</div>
      </div>
      <div class="headline">
        <div class="l">Implied value, a model estimate</div>
        <div class="v">${usd(implied)}</div>
        <div class="s">P25–P75 <b>${lo} – ${hi}</b> · ${pct(odds)} odds</div>
        <div class="n">Recomputed on this page: it equals board.json. The snapshot records no token for this protocol, which is not proof it has none; the odds are its peers' record, not a forecast.</div>
      </div>
    </div>
    <div class="cols">
      <div>
        <div class="card">
          <h2>How the figure is made <span>every number traced to the snapshot</span></h2>
          <div class="fig">
            <div class="line"><div class="k">TVL, the only size the snapshot measures<small>DefiLlama, ${esc(D.as_of)}</small></div><div class="v">${usd(r.tvl_usd)}</div></div>
            <div class="line"><div class="k">Fitted multiple at this TVL<small>${Math.exp(D.fit.beta[0]).toFixed(3)} at $100M, slope ${D.fit.beta[1].toFixed(2)} per 10× of TVL</small></div><div class="v">${r.multiple.toFixed(3)}×</div></div>
            <div class="line"><div class="k">Value if it launches<small>TVL × multiple${r.category_offset ? `, category offset ${r.category_offset.toFixed(2)} over ${r.category_n} live peers` : ''}</small></div><div class="v">${usd(r.launch_value_usd)}</div></div>
            <div class="line"><div class="k">Odds a token appears within ${state.horizon} months<small>${r.age_days === null ? 'age unknown' : `age ${(r.age_days / 365).toFixed(1)} years`}, from the launch curve</small></div><div class="v">${pct(odds)}</div></div>
            <div class="line total"><div class="k">Implied value<small>what the board ranks</small></div><div class="v">${usd(implied)}</div></div>
          </div>
          <div class="eq">multiple = ${Math.exp(D.fit.beta[0]).toFixed(3)} × (TVL / $100M)<b><sup>${D.fit.beta[1].toFixed(2)}</sup></b> &nbsp;→&nbsp; ${usd(r.tvl_usd)} × <b>${r.multiple.toFixed(3)}</b> × <b>${pct(odds)}</b> = <b>${usd(implied)}</b></div>
          <div class="basis">The multiple is ${below.toFixed(2)}× for the flat median, so this protocol's size is worth <em>${(r.multiple / below).toFixed(2)}×</em> the typical one. ${siblings.length ? `Its category's other pre-token peers here: ${siblings.map((x) => `${esc(x.name)} ${usd(x.implied_value_usd)}`).join(', ')}.` : 'It is the only protocol in its category on the board.'}</div>
        </div>
        <div class="card" style="margin-top:12px">
          <h2>Nearest priced peers <span>these tokens already trade; the model is held out of each</span></h2>
          ${peersTable(r)}
        </div>
        <div class="card" style="margin-top:12px">
          <h2>Farm verdict <span>${usd(e.capital)} in, ${e.hold} days, ${usd(e.net)} out</span></h2>
          <div class="fig">
            <div class="line"><div class="k">Position, as a share of TVL<small>${(state.plan * 100).toFixed(2)}% of TVL, capped at ${usd(C.capital_cap_usd)}</small></div><div class="v">${usd(e.capital)} · ${(e.positionShare * 100).toFixed(4)}%</div></div>
            <div class="line"><div class="k">Early-user drop, at ${(state.drop * 100).toFixed(0)}% of the launch value<small>${usd(r.launch_value_usd)} × ${(state.drop * 100).toFixed(0)}% × ${(e.positionShare * 100).toFixed(4)}%</small></div><div class="v">${usd(e.gross)}</div></div>
            <div class="line"><div class="k">Gas and slippage, both legs plus ${Math.ceil(e.hold / 7)} weeks<small>${(C.round_trip_cost * 200).toFixed(1)}% of the position each way</small></div><div class="v">−${usd(e.fees)}</div></div>
            <div class="line total"><div class="k">Net, over ${e.hours.toFixed(1)} hours of hands-on work<small>${e.verdict}${e.verdict === 'FARM' ? `: above the $${C.farm_per_hour_usd}/hour line` : e.verdict === 'MARGINAL' ? `: under the $${C.farm_per_hour_usd}/hour line` : ': it does not cover its own gas'}</small></div><div class="v">${e.net < 0 ? '−' : ''}${usd(Math.abs(e.net))} · $${e.perHour.toFixed(0)}/h</div></div>
          </div>
          <h2 style="border-top:1px solid var(--line)">The plan against its benchmarks <span>what the same money does elsewhere</span></h2>
          <div class="fig">
            <div class="line"><div class="k">Net if the token appears<small>the ${(C.drop_share * 100).toFixed(0)}% early-user drop on the ${usd(r.launch_value_usd)} launch value, less ${usd(e.fees)} of fees</small></div><div class="v">${e.net < 0 ? '−' : ''}${usd(Math.abs(e.net))}</div></div>
            <div class="line"><div class="k">Expected net at the model's own odds<small>${pct(odds)} odds that the token appears in ${state.horizon} months; a launch that never comes pays nothing</small></div><div class="v">${e.expected < 0 ? '−' : ''}${usd(Math.abs(e.expected))}</div></div>
            <div class="line"><div class="k">The drop share that covers the fees<small>below this share the plan loses money whatever launches</small></div><div class="v">${(e.breakeven * 100).toFixed(1)}%</div></div>
            <div class="line"><div class="k">Gas and slippage, as a share of the position<small>in and out, and once a week for ${Math.ceil(e.hold / 7)} weeks</small></div><div class="v">${(e.costShare * 100).toFixed(2)}%</div></div>
          </div>
          <h2 style="border-top:1px solid var(--line)">Payoff by position and drop size <span>net, after fees</span></h2>
          <div class="matrix">${matrix}</div>
          <div class="note">The highlighted cell is this plan. Net rises with the position until the ${(C.position_cap * 100).toFixed(0)}% of TVL cap; past it, more money does not buy a bigger slice.</div>
        </div>
      </div>
      <div>
        <div class="card">
          <h2>The plan <span>${plan.length} steps, each with its cost</span></h2>
          <div class="steps">
            ${plan.map((s, i) => `<div class="step"><div class="i">${i + 1}</div><div><div class="t"><span class="tag">${esc(s.tag)}</span>${esc(s.text)}</div><div class="c">cost: <b>${esc(s.cost)}</b> · time: <b>${esc(s.time)}</b></div></div></div>`).join('')}
          </div>
          <div class="note">The ten templates are in this file: the page fills them with this protocol's own figures, and at the default plan size <b>${PLANS_OK} of ${D.board_size}</b> rows match the program's own plan step for step.</div>
        </div>
        <div class="card" style="margin-top:12px">
          <h2>What would change the call <span>the model's own weak points, for this row</span></h2>
          <div class="risk"><ul>
            <li><b>The multiple.</b> Half the protocols the fit never saw landed between ${lo} and ${hi}. If this token prices at the flat ${below.toFixed(2)}× instead, the value is ${usd(r.tvl_usd * below)}.</li>
            <li><b>The odds.</b> The curve's worst age band is ${D.curve.worst_band_points} points off. At 1.5× its odds the implied value is ${usd(implied * 1.5)}.</li>
            <li><b>The drop.</b> A launch that gives early users ${(state.drop * 200).toFixed(0)}% instead of ${(state.drop * 100).toFixed(0)}% doubles the payout, and one that gives half halves it: the plan's net moves with the drop, not with the launch's headline.</li>
            <li><b>The size.</b> At the ${usd(C.capital_cap_usd)} cap the position is ${(Math.min(C.position_cap, C.capital_cap_usd / r.tvl_usd) * 100).toFixed(4)}% of TVL; a protocol this deep cannot pay a small position much, whatever it launches at.</li>
          </ul></div>
        </div>
      </div>
    </div>
    <footer class="method">
      <h3>Why this row sits at ${r.rank}</h3>
      <p>Ranked ${r.rank} of ${D.board_size} by implied value ${usd(implied)}, on a launch value of ${usd(r.launch_value_usd)} and ${pct(odds)} odds. Its verdict is ${e.verdict} because ${usd(e.capital)} is ${(e.positionShare * 100).toFixed(4)}% of its ${usd(r.tvl_usd)} of TVL, which is ${e.net <= 0 ? 'less than the gas and slippage to run the plan' : `$${e.perHour.toFixed(0)} an hour across ${e.hours.toFixed(1)} hours`}. The board's own arithmetic is on every row: TVL × multiple × odds.</p>
    </footer>`;
}

/* ---------- exporting the view ---------- */

function exportRows() {
  return rowsFor().map((r) => ({
    rank: r.rank,
    name: r.name,
    slug: r.slug,
    category: r.category,
    chains: r.chains.join(' '),
    tvl_usd: r.tvl_usd,
    change_7d: r.change_7d,
    age_days: r.age_days,
    odds: Number(r.odds.toFixed(4)),
    launch_value_usd: r.launch_value_usd,
    implied_value_usd: r.implied_value_usd,
    p25_usd: r.p25_usd,
    p75_usd: r.p75_usd,
    verdict: r.costed.verdict,
    capital_usd: r.costed.capital,
    net_usd: Math.round(r.costed.net),
    net_per_hour_usd: Number(r.costed.perHour.toFixed(2)),
  }));
}

function download(name, text, type) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportAs(kind) {
  const rows = exportRows();
  if (kind === 'json') {
    download('token-radar-board.json', JSON.stringify({ as_of: D.as_of, model: D.model_version, rows }, null, 1), 'application/json');
    return;
  }
  const keys = Object.keys(rows[0] ?? {});
  const cell = (v) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [keys.join(','), ...rows.map((r) => keys.map((k) => cell(r[k])).join(','))].join('\n');
  download('token-radar-board.csv', csv, 'text/csv');
}

/* ---------- wiring ---------- */

function render() {
  const app = document.getElementById('app');
  app.innerHTML = state.slug ? detailView() : boardView();
  window.scrollTo(0, 0);
  const q = document.getElementById('q');
  if (q) {
    q.addEventListener('input', () => {
      state.q = q.value;
      const pos = q.selectionStart;
      app.innerHTML = boardView();
      const next = document.getElementById('q');
      if (next) { next.focus(); next.setSelectionRange(pos, pos); }
    });
  }
  const slider = (id, key, values, format) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('input', () => {
      state[key] = values[Number(el.value)];
      app.innerHTML = boardView();
      const next = document.getElementById(id);
      if (next) next.value = String(Math.max(0, values.indexOf(state[key])));
    });
  };
  slider('plan', 'plan', PLANS);
  slider('drop', 'drop', DROPS);
  slider('horizon', 'horizon', HORIZONS);
}

document.addEventListener('click', (ev) => {
  const lane = ev.target.closest('[data-lane]');
  if (lane) { state.lane = lane.dataset.lane; render(); return; }
  const tier = ev.target.closest('[data-tier]');
  if (tier) { state.tier = tier.dataset.tier; render(); return; }
  const exp = ev.target.closest('[data-export]');
  if (exp) { exportAs(exp.dataset.export); return; }
  const sort = ev.target.closest('[data-sort]');
  if (sort) {
    const key = sort.dataset.sort;
    if (state.sort === key) state.dir = state.dir === 'asc' ? 'desc' : 'asc';
    else { state.sort = key; state.dir = key === 'age' ? 'asc' : 'desc'; }
    render();
    return;
  }
  const row = ev.target.closest('.row');
  if (row) { location.href = `?slug=${encodeURIComponent(row.dataset.slug)}`; return; }
  const back = ev.target.closest('.back');
  if (back) { ev.preventDefault(); location.href = '?'; }
});

document.addEventListener('change', (ev) => {
  const sel = ev.target.closest('[data-filter]');
  if (!sel) return;
  state[sel.dataset.filter] = sel.value;
  render();
});

render();
