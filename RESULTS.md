# Local test results — Alfabot

Official SDK harness (`local-test.mjs` + `arena-sim.mjs` from
https://api.battle.training/sdk/), both sides.

## v2 (current live controller, uploaded 2026-12-15)

Draft: mbt + mbt + mbt. Optimized controller (cost-aware pathfinding,
corner-safe lookahead, LOS/friendly-fire checks, centre pre-staging,
stationary braking before firing, iterative target leading).
Benchmarks independently reproduced 2026-12-15 with the official SDK:

### 10 seeds (100 games per season, replays verified 100/100)

- Season 2 (s2.0.0): 100–0–0, win rate 100% (20–0 vs each of
  brawler / holder / random / hunter / starter)
- Season 3 (s3.0.0): 100–0–0, win rate 100% (20–0 vs each opponent)
- 0 refused orders, 0 tick errors

### 25 seeds (250 games per season)

- Season 2: 241–9–0, win rate 96.4%
- Season 3: 242–8–0, win rate 96.8%
- 0 refused orders, 0 tick errors

Uploaded to the public ladder 2026-12-15 as version v2
(ver_31f0e087359a), smoke test passed on nature/city/bridge maps
(s3.0.1), draft mbt+mbt+mbt, active ranked controller.

## v1 (previous controller, 2026-12-14)

Draft: mbt + mbt + scout + scout.

### Season 2 rules (s2.0.0), 10 seeds

- 100 games, 77–23, win rate 77.0%
- vs brawler 16–4 · vs holder 11–9 · vs random 19–1 · vs hunter 12–8
- vs starter 19–1 (house-starter is the unmodified starter bot)
- 0 refused orders, 0 tick errors, replays verified 100/100

### Season 3 rules (s3.0.0), 10 seeds

- 100 games, 61–39, win rate 61.0%
- vs brawler 8–12 · vs holder 11–9 · vs random 19–1 · vs hunter 15–5
- vs starter 8–12
- 0 tick errors, replays verified 100/100

Live v1 record before replacement (2026-12-15): rating 958 (rd 71),
24 ranked sets, 6W–10L–8D, house-starter rating 866.

## Live ladder status

[alfabot](https://battle.training/bots/alfabot) on the public ladder
since 2026-12-14. Version v2 uploaded 2026-12-15 (smoke test passed,
active).

**100 ranked sets complete — verified live 2026-12-18 09:05 WIB:**
101 total ranked sets (v1: 24 sets, 6W–10L–8D; v2: 77 sets,
32W–23L–22D), rating **1354** (rd 40), rank 203/500 on the public
armor ladder, 0 timeouts / 0 exceptions. House-starter rating at the
same check: **853** — alfabot is rated well above house-starter.
