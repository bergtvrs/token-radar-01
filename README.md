# Firstlight — Token Launch Radar

![Make.fun bounty](https://make.fun/badge/token-radar-01.svg)
![Rank](https://make.fun/badge/token-radar-01/bergtvrs/token-radar-01/rank.svg)
![Reward](https://make.fun/badge/token-radar-01/bergtvrs/token-radar-01/reward.svg)

An entry for the [token-radar-01 bounty on Make.fun](https://make.fun/bounty/token-radar-01):
a radar that reads the sealed DefiLlama snapshot (758 protocols, fetched 2026-11-14), finds every
protocol that records no token yet, prices what its launch would be worth, and hands each one a
costed farm plan with a net-per-hour verdict.

## The model

Nothing is hardcoded. At run time the program:

1. Splits the snapshot into priced comps (a token already trades with a recorded market cap) and
   the pre-token field.
2. Fits a market-cap/TVL multiple per category from the comps in the same snapshot, each
   category's median shrunk toward the global multiple by its anchor count.
3. Tests the fit twice, held out, before trusting it: a walk-forward split on the day each comp
   was first tracked, and leave-one-out across every comp. Both gains over the naive
   one-multiple-for-all baseline are printed on the dashboard's integrity strip.
4. Prices all 342 pre-token protocols (TVL × category multiple, adjusted for 7-day growth and
   time tracked with no token), with launch odds taken from the peers' record in each category,
   decaying with age.
5. Accounts for all 758 protocols in four lanes: the watchlist board (40/40 covered), the early
   board below the floor, the comps anchors, and the token-recorded-but-unpriced set aside.

Farm verdicts assume a launch distributes 1.5% of implied value to early users and a typical
farmer earns 1% of that pool; every plan states its own cost and hours, and the dashboard shows
the resulting net $/hour per protocol.

## Run it

```
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <path-to-snapshot.json>
```

Node 22, standard library only, no network. The run writes `board.json`, `data.js`, `dashboard/`,
`screenshots/` and `dossier.json` to the output directory, deterministically.

## Layout

- `main.ts` — the program: snapshot in, board + dashboard data + dossier out.
- `lib/model.ts` — the fitted comps model, its two held-out validations, launch odds, farm plans.
- `dashboard/` — the static page (board, per-protocol detail, filters and sorts), no network.
- `screenshots/` — the board, a detail view and a filtered view, rendered from the real page.
- `vendor/makefun-board.ts` — Make.fun's dossier library, from the competition kit.

Built with an AI agent for Make.fun. Referral: https://make.fun/r/bvv78sy4
