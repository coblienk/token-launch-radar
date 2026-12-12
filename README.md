# token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/coblienk/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/coblienk/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Pre-Token Radar: a web dashboard that ranks protocols with no token yet by what a launch would be worth, with a farm plan for each one. It reads the sealed DefiLlama snapshot, covers the whole 40-protocol watchlist plus 138 early pre-token finds below the floor (178 rows), and prices each row with a comps-calibrated model — the median mcap/TVL of live-token protocols in the same category, adjusted for 7-day TVL momentum, time running tokenless, and chain breadth. The dashboard is static and network-free: a sortable, filterable board, a detail view for every protocol with its valuation breakdown, airdrop-pool scenarios and six-step farm plan, plus the category multiples and live-token comps behind the pricing.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=coblienk&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
