# token-radar-v3

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Rizkijack/token-radar-v3/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Rizkijack/token-radar-v3/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Token Launch Radar ranks protocols that record no token in the sealed DefiLlama snapshot by an implied value estimated from the protocols whose token already trades, and gives each row a concrete farm plan.

## Model

- **Peer fit.** OLS of log10(market cap) on log10(TVL) over the 128 traded peers; residuals more than 3×MAD from the median are dropped (118 peers remain) and the fit is redone. The pre-filter fit is slope 0.522, intercept 3.025, R² 0.194; after the MAD filter slope 0.575, intercept 2.614, R² 0.337.
- **Category multiple.** Median market-cap/TVL of traded peers in the same category (at least 3 peers), otherwise the global multiple (0.214).
- **Implied value.** Geometric mean of the fit estimate and TVL × multiple, so neither method alone sets the rank. The uncertainty band divides/multiplies by 10^residual SD (factor ≈ 4.98) — the fit is weak, and the band says so.
- **Candidates.** Protocols recording no token (mcap, gecko id and symbol all null), excluding CEX, bridge and liquid-staking categories, wrapped/staked names, exchange-prefixed and version-suffixed names; all 40 watchlist protocols are always included. The board carries the top 200 by implied value.
- **Verdict.** Worth farming when implied ≥ $25M and TVL ≥ $25M; marginal from $5M implied; otherwise skip.
- **Farm plans.** Six steps per protocol derived from its own fields — name, category playbook (swap+LP for Dexs, deposit/borrow loop for Lending, vault deposits for Yield, cross-chain routes for Bridge), main chain, formatted TVL and 7-day momentum.

All figures are computed from the snapshot at run time; nothing is hardcoded per protocol, and two runs write byte-identical output.

## Dashboard

Static `dashboard/` (no network): summary cards (watchlist coverage, total/median implied, peer fit, largest category), search plus category/chain/verdict filters (also encoded in the URL hash, e.g. `#q=lend&category=Lending`), a sortable board, and a per-protocol detail view (`#p=<slug>`) with the low–implied–high band bar, the six farm steps, the model inputs, and a browser-side recomputation of the implied value checked against `board.json`.

## Run it

```sh
mkdir out
MAKEFUN_OUTPUT_DIR=out node main.ts --input input/snapshot.json
```

In the sandbox the entry reads `/input/snapshot.json` and writes `board.json`, `dashboard/`, `screenshots/` and `dossier.json` to `/output`. To preview the dashboard, serve the output folder over http and open `dashboard/` (the page loads `../board.json`).

---

<sub>Entered on [make.fun](https://make.fun/?ref=37kydg3g&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
