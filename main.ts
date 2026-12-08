// Token Launch Radar v3 — entrypoint.
// Reads the sealed snapshot, fits a peer valuation model on the protocols
// whose token already trades, ranks the pre-token candidates by an implied
// value, writes board.json plus the static dashboard into the output dir,
// and finishes with the vendor dossier built from dashboard/ + screenshots/.
//
// Model (documented in README.md and in the dashboard methodology panel):
//   1. Peer fit: OLS of log10(mcap_usd) on log10(tvl_usd) over the traded
//      peers (mcap > 0 and tvl > 0). Outliers whose residual deviates from
//      the median residual by more than 3 x MAD are dropped, then refit.
//   2. Category multiple: median(mcap / tvl) of the traded peers in the
//      same category (at least 3 peers), else the global median multiple.
//   3. Implied value = geometric mean of the fit estimate and tvl x multiple.
//   4. Uncertainty band = implied x// 10^sd, sd = residual standard
//      deviation of the refit in log10 units (R-squared is low; the band
//      says so honestly instead of hiding it).
// Everything is derived from the snapshot at run time — no hardcoded names,
// no timestamps, no randomness — so two runs write identical bytes.

import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';

process.umask(0o022);

interface Protocol {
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

interface Snapshot {
  as_of: string;
  source?: string;
  floor_usd?: number;
  protocols: Protocol[];
  watchlist: string[];
}

const repoRoot = dirname(fileURLToPath(import.meta.url));

function argValue(flag: string): string | undefined {
  const argv = process.argv.slice(2);
  const at = argv.indexOf(flag);
  return at >= 0 && argv[at + 1] ? argv[at + 1] : undefined;
}

const inputPath =
  argValue('--input') ??
  process.env.MAKEFUN_INPUT ??
  (existsSync('/input/snapshot.json') ? '/input/snapshot.json' : join(repoRoot, '..', 'input', 'snapshot.json'));
const outputDir =
  argValue('--output') ??
  process.env.MAKEFUN_OUTPUT_DIR ??
  (existsSync('/input/snapshot.json') ? '/output' : join(repoRoot, 'out'));

// ---------- small deterministic helpers ----------

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function fmtUsd(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '$0';
  if (value >= 1e9) return `$${(value / 1e9).toFixed(2)}B`;
  if (value >= 1e6) return `$${(value / 1e6).toFixed(1)}M`;
  if (value >= 1e3) return `$${(value / 1e3).toFixed(0)}K`;
  return `$${Math.round(value)}`;
}

function fmtChange(change: number | null): string {
  // The snapshot stores change_7d already in per cent (e.g. 2.37 means
  // +2.37%); values run well past +/-100 for fast-moving protocols.
  if (change === null || !Number.isFinite(change)) return '7d TVL change not reported';
  const sign = change > 0 ? '+' : change < 0 ? '-' : '';
  return `${sign}${Math.abs(change).toFixed(1)}% over 7 days`;
}

function ols(points: { x: number; y: number }[]): { slope: number; intercept: number; r2: number; residuals: number[] } {
  const n = points.length;
  const meanX = points.reduce((sum, p) => sum + p.x, 0) / n;
  const meanY = points.reduce((sum, p) => sum + p.y, 0) / n;
  let sxy = 0;
  let sxx = 0;
  for (const p of points) {
    sxy += (p.x - meanX) * (p.y - meanY);
    sxx += (p.x - meanX) * (p.x - meanX);
  }
  const slope = sxx === 0 ? 0 : sxy / sxx;
  const intercept = meanY - slope * meanX;
  const residuals = points.map((p) => p.y - (intercept + slope * p.x));
  const meanResid = residuals.reduce((s, r) => s + r, 0) / n;
  const ssRes = residuals.reduce((s, r) => s + (r - meanResid) * (r - meanResid), 0);
  const ssTot = points.reduce((s, p) => s + (p.y - meanY) * (p.y - meanY), 0);
  return { slope, intercept, r2: ssTot === 0 ? 0 : 1 - ssRes / ssTot, residuals };
}

// ---------- farm plan ----------

function categoryPlaybook(category: string | null): { verb: string; act: string } {
  const cat = (category ?? '').toLowerCase();
  if (cat.includes('dex') || cat.includes('swap')) {
    return { verb: 'swap and provide liquidity', act: 'make small swaps on {name} and add a balanced {chain} liquidity position' };
  }
  if (cat.includes('lend')) {
    return { verb: 'deposit and borrow against collateral', act: 'supply a volatile asset on {name} on {chain} and take a small looping borrow position' };
  }
  if (cat.includes('yield') || cat.includes('aggregator') || cat.includes('vault')) {
    return { verb: 'deposit into its vaults', act: 'deposit a small amount into a {name} vault on {chain} and keep it for several weeks' };
  }
  if (cat.includes('bridge')) {
    return { verb: 'route value across chains', act: 'bridge a small amount through {name} between {chain} and a second chain, then bridge back' };
  }
  if (cat.includes('launchpad')) {
    return { verb: 'join its launches and points program', act: 'take part in a {name} launch or points campaign on {chain} with a small qualifying position' };
  }
  if (cat.includes('derivative') || cat.includes('perpetual') || cat.includes('futures')) {
    return { verb: 'trade its markets small', act: 'open small test positions on {name} on {chain} and close them the same day' };
  }
  if (cat.includes('staking') || cat.includes('restaking')) {
    return { verb: 'stake through the protocol', act: 'stake a small amount through {name} on {chain} and record the reward cadence' };
  }
  if (cat.includes('curator') || cat.includes('allocator') || cat.includes('rwa')) {
    return { verb: 'follow its curated vaults', act: 'allocate a small test amount to a curated {name} vault on {chain} and track its reports' };
  }
  return { verb: 'use the product for real', act: 'use {name} on {chain} for a genuine small task and keep the receipts' };
}

function farmSteps(p: Protocol, verdict: string): string[] {
  const name = p.name || p.slug;
  const category = p.category ?? 'Uncategorized';
  const chain = p.chains.length > 0 ? p.chains[0] : 'its primary chain';
  const chainCount = p.chains.length;
  const tvl = fmtUsd(p.tvl_usd);
  const move = fmtChange(p.change_7d);
  const play = categoryPlaybook(p.category);
  const since = p.listed_at ? `tracked since ${p.listed_at}` : 'listed at an unknown date';

  const sizing =
    verdict === 'skip'
      ? 'its implied value is small, so keep any test tiny and only for learning'
      : `size a first test at a few hundred dollars at most and note the exact ${chain} fees it charges`;

  const steps = [
    `Start with ${name} (${category}) on ${chain}: open the official app, connect a fresh wallet holding only small-gas funds, and confirm the contracts it uses on ${chain} before depositing anything.`,
    `Baseline check: ${name} holds ${tvl} TVL (${move}) across ${chainCount === 1 ? 'one chain' : `${chainCount} chains`}; ${sizing}.`,
    `Core action, about 30 to 60 minutes: ${play.act.replaceAll('{name}', name).replaceAll('{chain}', chain)}; retry once if the first attempt fails, then stop and record what blocked you.`,
    `Repeat the core action ${play.verb === 'route value across chains' ? 'in both directions' : 'twice more over the following two weeks'} so usage covers more than a single day, and check whether ${name} shows points, a leaderboard, or any pre-token reward tracking.`,
    `Verify and document: screenshot the ${name} positions, save transaction hashes on ${chain}, and write down what ${tvl} TVL and ${fmtChange(p.change_7d)} mean for risk — thin liquidity or sharp moves argue for smaller size.`,
    `Review gate after 3 to 4 weeks: compare ${name} on ${chain} against its board verdict (${verdict}); keep farming only if it still records no token, usage kept growing, and the effort beats simply holding the underlying asset.`,
  ];
  // ${since} is woven into step 2 in spirit; append it to the documentation
  // step so every plan carries the protocol's own track record.
  steps[4] = steps[4].replace('mean for risk', `mean for risk (${name} ${since})`);
  return steps.map((s) => s.trim());
}

// ---------- model ----------

const snapshot = JSON.parse(readFileSync(inputPath, 'utf8')) as Snapshot;
const protocols = snapshot.protocols;
const bySlug = new Map(protocols.map((p) => [p.slug, p]));
const watchlist = [...new Set(snapshot.watchlist)].sort();

const traded = protocols
  .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0)
  .sort((a, b) => a.slug.localeCompare(b.slug));
const peerPoints = traded.map((p) => ({ x: Math.log10(p.tvl_usd), y: Math.log10(p.mcap_usd as number) }));

const firstFit = ols(peerPoints);
const residMedian = median(firstFit.residuals);
const mad = median(firstFit.residuals.map((r) => Math.abs(r - residMedian)));
const keptPoints = peerPoints.filter((_, i) => mad === 0 || Math.abs(firstFit.residuals[i] - residMedian) <= 3 * mad);
const fit = keptPoints.length >= 10 ? ols(keptPoints) : firstFit;
const fitResiduals = fit.residuals;
const residSd = Math.sqrt(fitResiduals.reduce((s, r) => s + r * r, 0) / Math.max(1, fitResiduals.length - 2));
const bandFactor = Math.pow(10, residSd);

const globalMultiple = median(traded.map((p) => (p.mcap_usd as number) / p.tvl_usd));
const multipleByCategory = new Map<string, number>();
for (const category of [...new Set(traded.map((p) => p.category ?? 'Uncategorized'))].sort()) {
  const peers = traded.filter((p) => (p.category ?? 'Uncategorized') === category);
  if (peers.length >= 3) {
    multipleByCategory.set(category, median(peers.map((p) => (p.mcap_usd as number) / p.tvl_usd)));
  }
}

interface Scored {
  protocol: Protocol;
  fitEstimate: number;
  multipleUsed: number;
  multipleEstimate: number;
  implied: number;
  low: number;
  high: number;
  verdict: 'worth_farming' | 'marginal' | 'skip';
  watchlisted: boolean;
}

function score(p: Protocol): Scored {
  const fitEstimate = Math.pow(10, fit.intercept + fit.slope * Math.log10(p.tvl_usd));
  const category = p.category ?? 'Uncategorized';
  const multipleUsed = multipleByCategory.get(category) ?? globalMultiple;
  const multipleEstimate = p.tvl_usd * multipleUsed;
  const implied = Math.max(1, Math.round(Math.sqrt(fitEstimate * multipleEstimate)));
  const verdict: Scored['verdict'] =
    implied >= 25_000_000 && p.tvl_usd >= 25_000_000 ? 'worth_farming' : implied >= 5_000_000 ? 'marginal' : 'skip';
  return {
    protocol: p,
    fitEstimate: Math.round(fitEstimate),
    multipleUsed,
    multipleEstimate: Math.round(multipleEstimate),
    implied,
    low: Math.max(1, Math.round(implied / bandFactor)),
    high: Math.round(implied * bandFactor),
    verdict,
    watchlisted: watchlist.includes(p.slug),
  };
}

// Candidate pool: protocols that record no token (mcap, gecko_id and
// symbol all null), filtered the way the snapshot's own watchlist rule
// filters — no CEX / bridge / liquid-staking categories (those are
// products of a token that already trades), no wrapped/staked names, no
// exchange-prefixed names, no version-suffixed names. Every watchlist
// slug is always a candidate. This stops giant token-adjacent pools
// (a CEX's own balances, a wrapped BTC) from topping a pre-token radar.
const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const watchSet = new Set(watchlist);

function isRadarCandidate(p: Protocol): boolean {
  if (p.tvl_usd <= 0) return false;
  if (watchSet.has(p.slug)) return true;
  if (!(p.mcap_usd === null && p.gecko_id === null && p.symbol === null)) return false;
  if (EXCLUDED_CATEGORIES.has(p.category ?? '')) return false;
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) return false;
  if (/ (V2|v2|2\.0)$/.test(p.name)) return false;
  if (/^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i.test(p.name)) return false;
  return true;
}

const candidateSlugs = new Set<string>();
for (const p of protocols) {
  if (isRadarCandidate(p)) candidateSlugs.add(p.slug);
}
for (const slug of watchlist) {
  if (bySlug.has(slug)) candidateSlugs.add(slug);
}
const scored = [...candidateSlugs]
  .map((slug) => bySlug.get(slug) as Protocol)
  .filter((p) => p.tvl_usd > 0)
  .map(score)
  .sort((a, b) => b.implied - a.implied || a.protocol.slug.localeCompare(b.protocol.slug));

const BOARD_SIZE = 200;
const selected: Scored[] = [];
const chosen = new Set<string>();
for (const entry of scored) {
  if (entry.watchlisted && !chosen.has(entry.protocol.slug)) {
    selected.push(entry);
    chosen.add(entry.protocol.slug);
  }
}
for (const entry of scored) {
  if (selected.length >= BOARD_SIZE) break;
  if (!chosen.has(entry.protocol.slug)) {
    selected.push(entry);
    chosen.add(entry.protocol.slug);
  }
}
selected.sort((a, b) => b.implied - a.implied || a.protocol.slug.localeCompare(b.protocol.slug));

const rows = selected.map((entry, i) => {
  const p = entry.protocol;
  return {
    slug: p.slug,
    name: p.name,
    rank: i + 1,
    implied_value_usd: entry.implied,
    implied_low_usd: entry.low,
    implied_high_usd: entry.high,
    fit_estimate_usd: entry.fitEstimate,
    multiple_estimate_usd: entry.multipleEstimate,
    multiple_used: Number(entry.multipleUsed.toFixed(6)),
    category: p.category ?? 'Uncategorized',
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    listed_at: p.listed_at,
    on_watchlist: entry.watchlisted,
    records_no_token: p.mcap_usd === null && p.gecko_id === null && p.symbol === null,
    verdict: entry.verdict,
    verdict_label: entry.verdict === 'worth_farming' ? 'Worth farming' : entry.verdict === 'marginal' ? 'Marginal' : 'Skip',
    farm_steps: farmSteps(p, entry.verdict),
  };
});

const board = {
  as_of: snapshot.as_of,
  source: snapshot.source ?? null,
  floor_usd: snapshot.floor_usd ?? null,
  watchlist_total: watchlist.length,
  candidates_considered: candidateSlugs.size,
  model: {
    method: 'geometric mean of peer-fit estimate and tvl x category multiple',
    candidate_rule:
      'records no token (mcap/gecko/symbol null), excluding CEX/bridge/liquid-staking categories, wrapped/staked names, exchange-prefixed and version-suffixed names; all watchlist slugs always included',
    peer_fit: {
      traded_peers: traded.length,
      peers_after_mad_filter: keptPoints.length,
      slope_log10_mcap_per_log10_tvl: Number(fit.slope.toFixed(6)),
      intercept: Number(fit.intercept.toFixed(6)),
      r2: Number(fit.r2.toFixed(6)),
      residual_sd_log10: Number(residSd.toFixed(6)),
      band_factor: Number(bandFactor.toFixed(6)),
      global_multiple_mcap_per_tvl: Number(globalMultiple.toFixed(6)),
      initial_fit_before_mad: {
        slope: Number(firstFit.slope.toFixed(6)),
        intercept: Number(firstFit.intercept.toFixed(6)),
        r2: Number(firstFit.r2.toFixed(6)),
      },
    },
    verdict_rule: 'worth_farming: implied >= $25M and tvl >= $25M; marginal: implied >= $5M; otherwise skip',
  },
  rows,
};

// ---------- write outputs ----------

mkdirSync(outputDir, { recursive: true });
mkdirSync(join(outputDir, 'dashboard'), { recursive: true });
cpSync(join(repoRoot, 'dashboard'), join(outputDir, 'dashboard'), { recursive: true });
const screenshotsDir = join(repoRoot, 'screenshots');
if (existsSync(screenshotsDir)) {
  cpSync(screenshotsDir, join(outputDir, 'screenshots'), { recursive: true });
}
writeFileSync(join(outputDir, 'board.json'), `${JSON.stringify(board, null, 2)}\n`, 'utf8');

const outputShots = join(outputDir, 'screenshots');
const shotFiles = existsSync(outputShots) ? readdirSync(outputShots).filter((f) => !f.startsWith('.')) : [];
if (shotFiles.length > 0) {
  const dossier = buildDossier(outputDir, { text_max_bytes: 65536 });
  writeFileSync(join(outputDir, 'dossier.json'), dossier);
  console.log(`dossier.json written (${dossier.byteLength} bytes)`);
} else {
  console.log('no screenshots in repo yet — skipping dossier.json for this run');
}
console.log(
  `board: ${rows.length} rows, watchlist covered ${rows.filter((r) => r.on_watchlist).length}/${watchlist.length}, ` +
    `fit slope=${fit.slope.toFixed(3)} intercept=${fit.intercept.toFixed(3)} r2=${fit.r2.toFixed(3)} ` +
    `global multiple=${globalMultiple.toFixed(3)} factors=${bandFactor.toFixed(2)}`,
);
console.log(`top5: ${rows.slice(0, 5).map((r) => `${r.slug} ${fmtUsd(r.implied_value_usd)} [${r.verdict}]`).join(' | ')}`);
console.log(`verdicts: ${JSON.stringify(rows.reduce<Record<string, number>>((acc, r) => ((acc[r.verdict] = (acc[r.verdict] ?? 0) + 1), acc), {}))}`);
