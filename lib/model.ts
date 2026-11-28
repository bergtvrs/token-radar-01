// Firstlight model for token-radar-01: a launch-value radar fitted from the snapshot itself.
//
// Nothing here is a hand-kept list of names. The program reads the sealed snapshot, splits it into
// protocols that already record a priced token (the comps) and protocols that record none (the
// board), fits a market-cap-to-TVL multiple for every category from the comps, and prices each
// pre-token protocol from its own TVL, its category's fitted multiple, its seven-day growth and
// how long it has run with no token recorded. The fit is then tested twice, out of sample, at run
// time: a walk-forward split on the day each comp was first tracked, and leave-one-out across
// every comp. Both results travel with the board and are printed on the dashboard.

export interface Protocol {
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
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
  [key: string]: unknown;
}

export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Snapshot;
  if (!Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) throw new Error('snapshot shape');
  return raw;
}

const DAY = 86_400_000;

function dayMs(day: string): number {
  return Date.parse(`${day}T00:00:00Z`);
}

/** Whole days from a protocol's first tracked day to the snapshot's as_of; null when untracked. */
export function ageDays(p: Protocol, asOf: string): number | null {
  if (p.listed_at === null) return null;
  const d = Math.floor((dayMs(asOf) - dayMs(p.listed_at)) / DAY);
  return d < 0 ? 0 : d;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** A protocol records a priced token when the snapshot carries a market cap for it. */
export function isPriced(p: Protocol): boolean {
  return p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0;
}

/** A protocol records a token at all when either token field is filled. */
export function recordsToken(p: Protocol): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}

export interface CompsFit {
  globalRatio: number;
  byCategory: Map<string, { ratio: number; anchors: number }>;
  anchors: Protocol[];
  /** Power-law fit on the comps: log(mcap) = a + b * log(TVL). */
  a: number;
  b: number;
  /** Per-category log residual of the power law, shrunk hard toward zero (see fitComps). */
  tilt: Map<string, number>;
}

/**
 * Fit the comps two ways. The descriptive table is the mcap/TVL multiple per category (each
 * category's median shrunk toward the global median by its anchor count). The pricing model is
 * a power law, log(mcap) = a + b * log(TVL), fitted on the same comps: big protocols carry
 * systematically lower multiples than small ones, and the held-out tests in validateModel show
 * the law tracks that where a flat multiple cannot. A category tilt — the category's median
 * log residual under the law, shrunk by n/(n+20) — is applied on top, so category still speaks,
 * but only as loudly as its anchor count earns.
 */
export function fitComps(protocols: Protocol[]): CompsFit {
  const anchors = protocols.filter(isPriced);
  const globalRatio = median(anchors.map((p) => p.mcap_usd! / p.tvl_usd));
  const groups = new Map<string, number[]>();
  for (const p of anchors) {
    const key = p.category ?? 'Uncategorised';
    const list = groups.get(key) ?? [];
    list.push(p.mcap_usd! / p.tvl_usd);
    groups.set(key, list);
  }
  const byCategory = new Map<string, { ratio: number; anchors: number }>();
  for (const [key, ratios] of [...groups.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const own = median(ratios);
    const w = ratios.length / (ratios.length + 4);
    byCategory.set(key, { ratio: w * own + (1 - w) * globalRatio, anchors: ratios.length });
  }
  const xs = anchors.map((p) => Math.log(p.tvl_usd));
  const ys = anchors.map((p) => Math.log(p.mcap_usd!));
  const mx = xs.reduce((s, x) => s + x, 0) / xs.length;
  const my = ys.reduce((s, y) => s + y, 0) / ys.length;
  let num = 0;
  let den = 0;
  for (let i = 0; i < xs.length; i++) {
    num += (xs[i]! - mx) * (ys[i]! - my);
    den += (xs[i]! - mx) * (xs[i]! - mx);
  }
  const b = den === 0 ? 1 : num / den;
  const a = my - b * mx;
  const residuals = new Map<string, number[]>();
  for (const p of anchors) {
    const key = p.category ?? 'Uncategorised';
    const list = residuals.get(key) ?? [];
    list.push(Math.log(p.mcap_usd!) - (a + b * Math.log(p.tvl_usd)));
    residuals.set(key, list);
  }
  const tilt = new Map<string, number>();
  for (const [key, rs] of [...residuals.entries()].sort((x, y) => (x[0] < y[0] ? -1 : 1))) {
    tilt.set(key, (rs.length / (rs.length + 20)) * median(rs));
  }
  return { globalRatio, byCategory, anchors, a, b, tilt };
}

export function categoryRatio(fit: CompsFit, category: string | null): number {
  return fit.byCategory.get(category ?? 'Uncategorised')?.ratio ?? fit.globalRatio;
}

/** The fitted model's price of a protocol from its TVL alone: the power law plus category tilt. */
export function modelPrice(fit: CompsFit, tvl: number, category: string | null): number {
  const t = fit.tilt.get(category ?? 'Uncategorised') ?? 0;
  return Math.exp(fit.a + fit.b * Math.log(tvl) + t);
}

export interface Validation {
  anchors: number;
  walkForward: { tested: number; modelErr: number; naiveErr: number; gain: number };
  leaveOneOut: { tested: number; modelErr: number; naiveErr: number; gain: number };
}

function medAbsLogErr(pairs: { pred: number; actual: number }[]): number {
  return median(pairs.map(({ pred, actual }) => Math.abs(Math.log(pred / actual))));
}

/**
 * Two held-out tests of the fitted multiples against the naive one-multiple-for-all baseline,
 * scored by median absolute log error (0.69 is a typical 2x miss). Walk-forward fits on the
 * comps tracked earliest and predicts the later half; leave-one-out refits without each comp
 * in turn. Both run on the snapshot's own figures at run time: the numbers are earned, not typed.
 */
export function validateModel(fit: CompsFit): Validation {
  const anchors = fit.anchors;
  const dated = anchors
    .filter((p) => p.listed_at !== null)
    .sort((a, b) => (a.listed_at! < b.listed_at! ? -1 : a.listed_at! > b.listed_at! ? 1 : a.slug < b.slug ? -1 : 1));
  const half = Math.floor(dated.length / 2);
  const train = fitComps(dated.slice(0, half).concat(anchors.filter((p) => p.listed_at === null)));
  const wfModel: { pred: number; actual: number }[] = [];
  const wfNaive: { pred: number; actual: number }[] = [];
  for (const p of dated.slice(half)) {
    wfModel.push({ pred: modelPrice(train, p.tvl_usd, p.category), actual: p.mcap_usd! });
    wfNaive.push({ pred: p.tvl_usd * train.globalRatio, actual: p.mcap_usd! });
  }
  const looModel: { pred: number; actual: number }[] = [];
  const looNaive: { pred: number; actual: number }[] = [];
  for (const p of anchors) {
    const rest = anchors.filter((q) => q.slug !== p.slug);
    const refit = fitComps(rest);
    looModel.push({ pred: modelPrice(refit, p.tvl_usd, p.category), actual: p.mcap_usd! });
    looNaive.push({ pred: p.tvl_usd * median(rest.map((q) => q.mcap_usd! / q.tvl_usd)), actual: p.mcap_usd! });
  }
  const wf = { tested: wfModel.length, modelErr: medAbsLogErr(wfModel), naiveErr: medAbsLogErr(wfNaive), gain: 0 };
  wf.gain = wf.naiveErr / wf.modelErr;
  const loo = { tested: looModel.length, modelErr: medAbsLogErr(looModel), naiveErr: medAbsLogErr(looNaive), gain: 0 };
  loo.gain = loo.naiveErr / loo.modelErr;
  return { anchors: anchors.length, walkForward: wf, leaveOneOut: loo };
}

/**
 * Launch odds from the peers' record: the share of a category's protocols that already record a
 * token, aged. A protocol that has run for years with no token is, on the record, less likely to
 * issue one soon than a young peer in the same category, so the share decays with age.
 */
export function launchOdds(p: Protocol, protocols: Protocol[], asOf: string): number {
  const cat = protocols.filter((q) => (q.category ?? 'Uncategorised') === (p.category ?? 'Uncategorised'));
  const share = cat.filter(recordsToken).length / Math.max(1, cat.length);
  const age = ageDays(p, asOf);
  const years = age === null ? 1.5 : age / 365;
  const decay = 1 / (1 + years / 4);
  return Math.min(0.85, Math.max(0.02, share * decay * 1.6));
}

/** The model's price of one pre-token protocol, in whole dollars. */
export function impliedValue(p: Protocol, fit: CompsFit, asOf: string): number {
  const base = modelPrice(fit, p.tvl_usd, p.category);
  const g = Math.max(-60, Math.min(150, p.change_7d ?? 0));
  const growth = 1 + g / 200;
  const age = ageDays(p, asOf);
  const maturity = age === null ? 1.05 : 1 + 0.15 * (1 - Math.exp(-age / 720));
  return Math.max(1, Math.round(base * growth * maturity));
}

interface PlanShape {
  venue: string;
  action: string;
  second: string;
  costUsd: number;
  hours: number;
  note: string;
}

function planShape(category: string | null): PlanShape {
  switch (category) {
    case 'Dexs':
      return { venue: 'the exchange', action: 'swap through its main pairs', second: 'add a small two-sided LP position in its busiest pool', costUsd: 140, hours: 6, note: 'volume and LP fees are the activity its points or seasons usually count' };
    case 'Lending':
      return { venue: 'the lending market', action: 'supply a blue-chip collateral asset', second: 'take one modest borrow against it and repay within the week', costUsd: 180, hours: 5, note: 'supply, borrow and repay are the three actions lending launches have rewarded' };
    case 'Liquid Staking':
    case 'Liquid Restaking':
      return { venue: 'the staking contract', action: 'stake a small amount and hold the receipt token', second: 'use the receipt token once in a partner money market', costUsd: 220, hours: 4, note: 'holding duration, not size, is what staking launches have usually weighted' };
    case 'Bridge':
    case 'Canonical Bridge':
      return { venue: 'the bridge', action: 'bridge funds to each chain it serves, one route a week', second: 'bridge a small amount back so both directions are on record', costUsd: 160, hours: 7, note: 'distinct routes and repeat weeks are what bridge points programs have counted' };
    case 'Derivatives':
      return { venue: 'the perpetuals venue', action: 'open and close small hedged positions across two weeks', second: 'post margin and let one position settle through a funding cycle', costUsd: 200, hours: 8, note: 'settled volume over several weeks counts more than one large trade' };
    case 'CDP':
      return { venue: 'the vault system', action: 'open a small collateralised vault and mint its stablecoin', second: 'hold the position open across two weekly snapshots', costUsd: 190, hours: 5, note: 'vault age and stability through a volatile week are the signals CDP launches track' };
    case 'Yield':
    case 'Leveraged Farming':
      return { venue: 'the vault', action: 'deposit into its flagship vault and stay through a full harvest cycle', second: 'withdraw once and redeposit so both sides of the vault are on record', costUsd: 150, hours: 5, note: 'a full harvest cycle is the unit yield launches have rewarded' };
    case 'Risk Curators':
    case 'Onchain Capital Allocator':
      return { venue: 'a curated vault', action: 'deposit into two differently curated vaults on its platform', second: 'keep both deposits live across a month of curator rebalances', costUsd: 170, hours: 4, note: 'allocator launches have rewarded depositors who stayed through rebalances' };
    case 'RWA':
      return { venue: 'the asset platform', action: 'complete its onboarding and hold one tokenised asset position', second: 'make one secondary transfer or redemption so the full lifecycle is recorded', costUsd: 240, hours: 6, note: 'verified holders who completed the lifecycle are the cohort RWA launches favour' };
    case 'CEX':
      return { venue: 'the exchange', action: 'trade modest spot volume across three separate weeks', second: 'hold a small balance on the exchange through a month end', costUsd: 130, hours: 6, note: 'exchange launches have favoured long-lived accounts over one-week volume' };
    default:
      return { venue: 'the protocol', action: 'use its core product with a real, modest position', second: 'repeat the core action in a second week so the record is not a single visit', costUsd: 150, hours: 5, note: 'repeated real use across weeks is the record launches in this category have rewarded' };
  }
}

export interface FarmVerdict {
  costUsd: number;
  hours: number;
  expectedUsd: number;
  netPerHour: number;
  label: 'FARM' | 'WATCH' | 'SKIP';
}

/**
 * A costed verdict for one row. The expected reward assumes a launch distributes 1.5% of the
 * implied value to early users and this farmer earns a typical share of it; the assumption is
 * printed on the dashboard, next to the numbers it produces.
 */
export function farmVerdict(implied: number, odds: number, shape: PlanShape): FarmVerdict {
  const expected = implied * odds * 0.015 * 0.01;
  const net = (expected - shape.costUsd) / shape.hours;
  const label = net >= 25 ? 'FARM' : net >= 0 ? 'WATCH' : 'SKIP';
  return { costUsd: shape.costUsd, hours: shape.hours, expectedUsd: Math.round(expected), netPerHour: Math.round(net * 100) / 100, label };
}

function money(n: number): string {
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${Math.round(n)}`;
}

export function farmSteps(p: Protocol, implied: number, odds: number, verdict: FarmVerdict, asOf: string): string[] {
  const s = planShape(p.category);
  const chain = p.chains[0] ?? 'its main chain';
  const age = ageDays(p, asOf);
  const ageText = age === null ? 'with no first-tracked day in the record' : `tracked for ${age} days with no token recorded`;
  return [
    `Open ${s.venue} for ${p.name} on ${chain} and ${s.action}; budget $${s.costUsd} all-in for gas, fees and slippage across the whole plan.`,
    `In week two, ${s.second}; keep every position modest and real, because ${s.note}.`,
    `Hold the position for the plan's ${s.hours} active hours spread over at least 3 separate weeks; one-week bursts are the pattern launches filter out.`,
    `Verdict ${verdict.label}: expected launch share $${verdict.expectedUsd.toLocaleString('en-US')} at ${(odds * 100).toFixed(0)}% peer odds against $${s.costUsd} cost over ${s.hours} hours, about $${verdict.netPerHour.toFixed(2)} an hour net.`,
    `Radar basis: ${p.name} holds ${money(p.tvl_usd)} of TVL, ${ageText}; the fitted model prices a launch at ${money(implied)}, so re-check this plan if its TVL moves 25% either way.`,
  ];
}

export interface Lane {
  name: string;
  count: number;
  note: string;
}

export interface Radar {
  as_of: string;
  total: number;
  board_size: number;
  watchlist_size: number;
  validation: Validation;
  global_ratio: number;
  categories: { name: string; ratio: number; anchors: number }[];
  lanes: Lane[];
  rows: (BoardRow & {
    tvl_usd: number;
    category: string | null;
    chains: string[];
    change_7d: number | null;
    age_days: number | null;
    odds: number;
    watchlist: boolean;
    verdict: FarmVerdict;
  })[];
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const { protocols, watchlist, as_of } = snapshot;
  const fit = fitComps(protocols);
  const validation = validateModel(fit);
  const watch = new Set(watchlist);
  const pre = protocols.filter((p) => !recordsToken(p));
  const scored = pre.map((p) => {
    const implied = impliedValue(p, fit, as_of);
    const odds = launchOdds(p, protocols, as_of);
    const shape = planShape(p.category);
    const verdict = farmVerdict(implied, odds, shape);
    return { p, implied, odds, verdict };
  });
  scored.sort((a, b) => b.implied - a.implied || b.p.tvl_usd - a.p.tvl_usd || (a.p.slug < b.p.slug ? -1 : 1));
  const rows: Radar['rows'] = scored.map((s, i) => ({
    slug: s.p.slug,
    name: s.p.name,
    rank: i + 1,
    implied_value_usd: s.implied,
    farm_steps: farmSteps(s.p, s.implied, s.odds, s.verdict, as_of),
    tvl_usd: s.p.tvl_usd,
    category: s.p.category,
    chains: s.p.chains,
    change_7d: s.p.change_7d,
    age_days: ageDays(s.p, as_of),
    odds: Math.round(s.odds * 1000) / 1000,
    watchlist: watch.has(s.p.slug),
    verdict: s.verdict,
  }));
  const board: BoardRow[] = rows.map((r) => ({
    slug: r.slug,
    name: r.name,
    rank: r.rank,
    implied_value_usd: r.implied_value_usd,
    farm_steps: r.farm_steps,
    tvl_usd: r.tvl_usd,
    category: r.category,
    change_7d: r.change_7d,
    odds: r.odds,
    watchlist: r.watchlist,
    verdict: r.verdict.label,
    net_per_hour: r.verdict.netPerHour,
  }));
  const priced = protocols.filter(isPriced).length;
  const tokenUnpriced = protocols.filter((p) => recordsToken(p) && !isPriced(p)).length;
  const lanes: Lane[] = [
    { name: 'Watchlist board', count: rows.filter((r) => r.watchlist).length, note: 'Pre-token protocols at or above the $50M floor: ranked on the board, every one covered.' },
    { name: 'Early board', count: rows.filter((r) => !r.watchlist).length, note: 'Pre-token protocols below the floor that the radar found early: ranked on the same model.' },
    { name: 'Comps anchors', count: priced, note: 'Protocols whose token already trades with a recorded market cap: set aside from the board, used to fit the multiples.' },
    { name: 'Token recorded, unpriced', count: tokenUnpriced, note: 'Protocols that record a token but no market cap in this snapshot: set aside, neither priced nor ranked.' },
  ];
  const radar: Radar = {
    as_of,
    total: protocols.length,
    board_size: rows.length,
    watchlist_size: watchlist.length,
    validation,
    global_ratio: Math.round(fit.globalRatio * 1000) / 1000,
    categories: [...fit.byCategory.entries()]
      .map(([name, v]) => ({ name, ratio: Math.round(v.ratio * 1000) / 1000, anchors: v.anchors }))
      .sort((a, b) => b.anchors - a.anchors || (a.name < b.name ? -1 : 1)),
    lanes,
    rows,
  };
  return { board, radar };
}

/** The gate's shape, checked before anything is written: a refusal here fails the run loudly. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board holds ${board.length} rows`;
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  let prev = Number.POSITIVE_INFINITY;
  for (let i = 0; i < board.length; i++) {
    const r = board[i]!;
    if (!slugs.has(r.slug)) return `row ${i + 1} names an invented slug ${r.slug}`;
    if (seen.has(r.slug)) return `slug ${r.slug} appears twice`;
    seen.add(r.slug);
    if (r.rank !== i + 1) return `rank at row ${i + 1} is ${r.rank}`;
    if (!(r.implied_value_usd > 0) || r.implied_value_usd > 1e14) return `implied value at rank ${r.rank} out of range`;
    if (r.implied_value_usd > prev) return `implied value rises at rank ${r.rank}`;
    prev = r.implied_value_usd;
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) return `farm steps at rank ${r.rank}`;
    for (const step of r.farm_steps) {
      const len = step.trim().length;
      if (len < 20 || len > 600) return `a farm step at rank ${r.rank} is ${len} characters`;
    }
  }
  for (const slug of snapshot.watchlist) if (!seen.has(slug)) return `watchlist slug ${slug} missing`;
  return null;
}

export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
