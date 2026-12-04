# token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/pwappp66/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/pwappp66/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Reads a sealed snapshot of every protocol DefiLlama tracks, prices the ones whose token does not exist yet
off what the snapshot's own live-token protocols trade at, ranks them, and hands back a dashboard a
farmer can act on: every protocol gets a ten-step farm plan with what each step costs and how long it
takes.

## Run it

```sh
node main.ts --input input/snapshot.json
```

## The model

    implied value = TVL x fitted multiple x launch odds
    multiple      = 0.216 x (TVL / $100M)^-1.11   x chain count^-0.36  x category offset
    launch odds   = 1 - S(a + 24 months) / S(a)

The snapshot prices 119 protocols whose token already trades. Each reports what a dollar of its TVL is
worth, and a median (least-absolute-deviation) fit of that answer against size prices the ones that have
not launched. The fit is a curve, not a constant: a $100M protocol trades at 0.17x its TVL, a $2.7B one
at 0.05x, because a deep protocol cannot grow its token into a large market cap.

Every candidate term has to earn its place twice — leave-one-out over the 119 live protocols, then a
walk-forward that fits the protocols that listed first and tests the 26 that listed after:

| term | LOO miss | forward | verdict |
| --- | --- | --- | --- |
| flat median multiple | 4.88x | 4.88x | the baseline |
| + size curve in TVL | 3.24x | 2.71x | kept whole |
| + seven-day momentum | 3.24x | 2.98x | kept in the formula; its coefficient is +0.045 ± 0.314 |
| + category offset | 3.05x | 2.76x | kept whole; the offsets are the median residual of their own live protocols, capped at a factor of two |
| the same offsets, shrunk toward zero | 3.12x | 3.11x | measured and left out: it is worse on both tests |
| + age in the multiple | 3.39x | 2.81x | left out |
| + chain count | 2.85x | 2.59x | kept whole |

The model as it ships is off by 2.85x held out and 2.59x forward, against 4.88x for a flat multiple;
the number on the page's cover is that error, not the best row of the table.

Age is not left out of the value; it is left out of the *multiple*. It is the whole signal in the launch
odds, where a Weibull curve fitted to the snapshot's age profile beats the flat base rate on Brier score
(0.223 against 0.250). The odds model is tested the same way over ten folds: a week of growth and the
protocol's size both make it worse, so the odds stay a function of age alone.

The printed range is checked, not asserted: the P25–P75 band is fitted on the 93 protocols that listed
first and checked on the 26 that listed after, where 53.8% landed inside it against the 50% it claims.

No protocol is named anywhere in the model. The only inputs are the snapshot's TVL, seven-day change,
listing date, category and chains.

## The board

The 40 watchlist protocols are the floor, and the rules call a floor a floor and never a ceiling. So the
board applies the house's own rule with the $50M floor set aside: every protocol the snapshot records
with no token that is not a bridge, staking or venue category, not a wrapped or versioned name, and not
an exchange. That is 198 protocols — the 40 on the watchlist and 158 below the floor — and the ranking,
not the floor, decides who matters. All 758 protocols land in exactly one accounting lane, each with a
stated reason, and the page prints the same two hashes `main.ts` prints.

## The page

`dashboard/` is a static page: no framework, no network, no font file. It reads `data.js`, written beside
it by `main.ts`. Sortable columns, category and chain facets, a search, live controls for the plan size,
the drop share and the odds horizon, CSV and JSON export, and a detail view that traces one protocol's
number factor by factor, sets the plan against its benchmarks, and puts the nearest protocols whose
token already trades beside it: their real multiple, and what the model says that multiple should be
with each of them held out of its own fit.

The fitted coefficients live in `dashboard/app.js` as literals, so a reader of the source can check the
board against the code that made it rather than against a claim in a comment: the page re-derives all
198 rows from that block and prints how many match `board.json`. `main.ts` refuses to write a board
whose numbers differ from the block, so the two cannot drift apart.

The farm plan's ten templates live in that same file, between the markers `PLAN-START` and `PLAN-END`.
`main.ts` reads them out of `dashboard/app.js` and fills them with each protocol's own figures, the
page fills the same templates in the browser, and the page prints how many of the 198 plans match the
program's own step for step. One copy of the plan's words: the plan in the code and the plan on the
screen cannot disagree.

Node 22, standard library only. `MAKEFUN_OUTPUT_DIR` stands in for `/output` outside the grader.

---

<sub>Entered on [make.fun](https://make.fun/?ref=t28a5sx7&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
