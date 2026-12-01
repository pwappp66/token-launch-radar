# token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/pwappp66/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/pwappp66/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Reads a sealed snapshot of every protocol DefiLlama tracks, prices the ones whose token does not exist
yet off what the snapshot's own live-token protocols trade at, ranks them, and hands back a dashboard a
farmer can act on: every protocol gets a six-step farm plan with what each step costs and how long it
takes.

## Run it

```sh
node main.ts --input input/snapshot.json
```

## The model

The snapshot prices 119 protocols whose token already trades. Each one answers, for its own category,
what a dollar of TVL is worth there. The radar reads that answer and applies it to the protocols that
have not launched:

    multiple(cat) = (n x median(cat) + K x median(all)) / (n + K)
    implied       = TVL x multiple(cat) x momentum x patience

`momentum` is the seven-day change, weighted, and `patience` is how long the protocol has run with no
token on a four-year ramp. `K` borrows the whole market's median into a category with too few
comparables to trust on its own, so a category with one live member cannot set its own multiple.

The model then grades itself: it re-predicts every live protocol's market cap with its own observation
left out of its category, and reports how far off it lands. On this snapshot it is within 2x 56% of the
time, within half 16% of the time, and its median miss is 92%. It ranks; it does not price, and the
dashboard says so.

No protocol is named anywhere in the model. The only inputs are the snapshot's TVL, seven-day change and
listing date.

## The board

The 40 watchlist protocols are the floor. Below them the board carries every pre-token protocol in a
category the watchlist already represents, because the watchlist is the snapshot's own answer to which
protocols are genuinely token-less rather than a wrapped or staked product of one that trades.

## The page

`dashboard/` is a static page: no framework, no network, no font file. It reads `data.js`, written beside
it by `main.ts`. Sortable columns, category facets, a search, and a drawer that shows the arithmetic
behind one protocol's number factor by factor.

Node 22, standard library only. `MAKEFUN_OUTPUT_DIR` stands in for `/output` outside the grader.

---

<sub>Entered on [make.fun](https://make.fun/?ref=t28a5sx7&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
