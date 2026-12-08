# Benchmark Report (2026-12-07)

All numbers below come directly from local Antigravity CLI transcripts (`~/.gemini/antigravity-cli/brain/*/transcript.jsonl`) — zero mocked data.

## 1. Fair A/B Benchmark (Identical Prompts & Same Codebase Files)

- **Model**: `gemini-4-neon-medium`
- **Setup**: Two isolated subagents given the exact same multi-stage codebase audit prompts (`Stage 1` -> `Stage 4`, scaling from `5.5k` to `96k` context). Group A had no skill; Group B read `SKILL.md` first.
- **Honest result**:
  - **Group A (No Skill)**: 16 turns, `179.5k` fresh, `531.5k` cached (**74.76%** overall; **96.0%–97.5%** inside hot tool loops at 90k–95k).
  - **Group B (With Skill)**: 16 turns, `274.6k` fresh, `458.7k` cached (**62.55%** overall; **96.3%–97.6%** inside hot tool loops at 90k–95k, but hit one extra server replica drop on the final turn `t16: 90.6k fresh`).
- **Key takeaway**:
  - When prompts are already batched, **both** groups achieve **96%–97.6%** inside continuous hot tool loops.
  - **Every single external `USER_INPUT` message boundary** (`t4`, `t7`, `t11` in A; `t5`, `t8`, `t11` in B) reset cache to `0k` or `5.3k` (`0%–11%` hit). That proves **reducing turn-boundary fragmentation** (one-shot complete briefs) is far higher leverage than prompt-only wording tweaks.

## 2. Production Telemetry by Context Tier (7 Days, 32,140 Turns on `gemini-4-neon`)

Pricing used: Fresh Input `$3.00/M`, Cached Input `$0.15/M`, Output `$15.00/M`.

| Context Tier | Turns | Actual Hit | Continuous Hot-Loop Hit | Theoretical Floor (`1 - 2050/ctx`) | Actual Est. Cost | Hot-Loop Est. Cost | Projected Total Cost Save |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `< 30k` (avg 20k) | 690 | 67.18% | 77.02% | 89.6% | $22 | $18 | **-17.6%** |
| `30k–80k` (avg 59k) | 3,798 | 61.70% | 82.70% | 96.5% | $316 | $183 | **-42.2%** |
| `80k–150k` (avg 117k) | 6,238 | 83.16% | 90.73% | 98.2% | $532 | $374 | **-29.6%** |
| `150k–250k` (avg 197k) | 6,942 | 84.50% | 93.83% | 99.0% | $892 | $528 | **-40.8%** |
| `250k–400k` (avg 323k) | 8,448 | 85.37% | 94.23% | 99.4% | $1,642 | $952 | **-42.0%** |
| `400k+` (avg 455k) | 6,107 | 84.95% | 94.07% | 99.5% | $1,675 | $953 | **-43.1%** |
| **Total** | **32,223** | **84.13%** | **~93%–94%** | — | **$5,079** | **$3,008** | **-40.8% (~$2,071/wk)** |

## 4. Fair Open-Ended A/B Benchmark (v0.2 Validation, `gemini-4-neon-medium`)

Two real-world scenarios with **identical task prompts** (no artificial sequential handicap):

### Scenario 1: Open-Ended 4-Area Codebase Audit (Single Task, No File Paths Given)
| Group | Turns | Tool Calls | Tools/Turn | Max Ctx | Fresh Input | Cached Input | Cache Hit | Est. Cost | vs Control A |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **Control A (No Skill)** | 17 | 34 | 2.00 | 109.8k | 115.9k | 804.3k | 87.40% | $0.5957 | baseline |
| **Treatment B (v0.2 Aggressive Batch)** | 11 (-35%) | 47 (+38%) | 4.27 | 172.9k | 172.9k | 913.1k | 84.08% | $0.8329 | +39.8% (worse) |
| **Treatment C (v0.3 Precision Batch)** | **15 (-11.8%)** | **31 (-8.8%)** | 2.07 | **96.1k (-12.5%)** | **100.7k (-13.1%)** | 646.4k | 86.52% | **$0.5315** | **-10.8% (winner)** |

- **Key lesson**: v0.2's aggressive "batch everything" rule cut turns by 35% (`17 -> 11`), but caused speculative over-reading (+13 extra tool calls, +57k fresh tokens, **+39.8% cost**). Switching to **v0.3 Precision Batching** (grep first, batch only confirmed targets) cut fresh input by **-13.1%**, max context by **-12.5%**, and total cost by **-10.8% vs Control A** (**-36.2% vs v0.2**), while producing an equally thorough 4-area report with 3 concrete security edge cases (including an `elevated-install.mjs` TOCTOU symlink window that Control A missed).

### Scenario 2: Multi-Task Boundary (Task 2 After Task 1 Finished at ~110k Context)
| Group | Turns | Max Ctx | Fresh Input | Cached Input | Cache Hit | Est. Cost | Cost vs Control |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **Control A (Reuse 110k session)** | 3 | 113.0k | 115.1k | 220.2k | 65.68% | **$0.3896** | baseline |
| **Treatment B (`/clear` first)** | 3 | 13.0k | **15.0k** | 15.9k | 51.45% | **$0.0638** | **-83.6% (6.1x cheaper)** |

- **Key proof**: Reusing a finished 110k session triggered a `USER_INPUT` boundary cache miss (`t1: 109.9k fresh, 0.0k cached`), paying **$0.3896** even though its raw cache hit % (`65.68%`) looked higher than the cleared session (`51.45%`). Clearing at task boundaries saved **83.6% of total cost** with identical 3-bullet output quality.

## 5. Multi-Tier Fair A/B Matrix Across 67k / 123k / 230k / 395k Contexts (8 Parallel Subagents, `gemini-4-neon-medium`)

To test how the skill performs across small-to-huge contexts under identical conditions, we pre-loaded 4 exact codebase tiers (`67k`, `123k`, `230k`, `395k`) into paired Control A (No Skill) and Treatment B (`v0.4` Skill) subagents, then sent the **exact same 3-part codebase audit prompt** to all 8 agents simultaneously.

| Context Tier (Start → End) | Group | Turns | Tool Calls | Fresh Input | Cached Input | Cache Hit % | Est. Cost (USD) | Cost vs Control A |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **~67k → 105k** | Control A (No Skill) | 11 | 24 | 430.6k | 552.0k | 56.18% | $1.4613 | baseline |
| **~69k → 101k** | **Treatment B (Skill)** | **9** | **17** | **400.5k** | 351.2k | 46.72% | **$1.3144** | **-10.1%** |
| **~123k → 166k** | Control A (No Skill) | 11 | 25 | 647.5k | 941.8k | 59.26% | $2.1480 | baseline |
| **~126k → 157k** | **Treatment B (Skill)** | **9** | **19** | **616.4k** | 633.0k | 50.66% | **$2.0089** | **-6.5%** |
| **~230k → 273k** | Control A (No Skill) | 12 | 27 | 1,011.2k | 1,996.3k | 66.38% | $3.3968 | baseline |
| **~232k → 261k** | **Treatment B (Skill)** | **11** | **26** | **991.0k** | 1,703.5k | 63.22% | **$3.3027** | **-2.8%** |
| **~395k → 424k** | Control A (No Skill) | 12 | 26 | 1,643.8k | 3,265.2k | 66.51% | $5.4916 | baseline |
| **~397k → 423k** | **Treatment B (Skill)** | **10** | **16** | **1,241.6k** | 2,833.9k | **69.54%** | **$4.2141** | **-23.3%** |
| **ALL 4 TIERS TOTAL** | Control A (No Skill) | 46 | 102 | 3,733.1k | 6,755.3k | 64.41% | $12.4977 | baseline |
| **ALL 4 TIERS TOTAL** | **Treatment B (Skill)** | **39 (-15.2%)** | **78 (-23.5%)** | **3,249.5k (-13.0%)** | 5,521.6k | 62.95% | **$10.8401** | **-13.3%** |

### Three Honest Takeaways From the 4-Tier Matrix
1. **Treatment B won on cost in 4 out of 4 tiers** (`-10.1%`, `-6.5%`, `-2.8%`, `-23.3%`, overall **-13.3%**, **-15.2% turns**, **-23.5% tool calls**) with identical 6-bullet citation quality.
2. **Why raw `Cache Hit %` dropped to 47%–70% for BOTH groups under 8-way parallel load**: Running 8 heavy Neon subagents simultaneously caused **multiple TPU replica drifts (`cache_read = 0`) on turns t1–t6 in every single session** (e.g., at 395k, Control A hit `0.0%` four times; Treatment B hit `0.0%` three times — each single drift at 395k costs `$1.19`!). Once warm on the same replica, both groups hit **`96.5%` (67k) → `98.2%` (126k) → `99.0%` (230k) → `99.4%` (397k)**.
3. **Why `Cache Hit %` alone is misleading & why `/clear` is still the biggest lever**:
   - At `397k`, one audit cost **$4.21** (Treatment B) vs **$1.31** at `69k` — **3.2x more expensive** for the exact same 6-bullet answer, purely because every replica drift scales linearly with carried context!
   - A prompt-only skill saves **~10%–23%** inside an active session via precision batching + fewer turns, while **clearing stale context at task boundaries (`/clear`) saves 70%–84%** by keeping replica-drift blast radius small.

## 6. 3-Round Fair A/B Test at 150k–200k Sweet Spot (`C3a-150k-200k`, 1 Pair at a Time)

Pre-loaded 12 real files (~185k tokens) into Control A (pure, `mentionsSkill = false` verified across all 3 rounds) and Treatment B (`v0.6` non-invasive tweaks), running **1 pair at a time** (no 8-way parallel TPU contention) for 3 rounds on `gemini-4-neon-medium`:

| Round | Group | Turns | Tools | Max Ctx | Fresh | Cached | Cache Hit % | Tail-Tax Turns | Drops | Est. Cost |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| R1 | Control A | 3 | 6 | 207.3k | 205.8k | 391.5k | 65.54% | 0 | 1 | **$0.7246** |
| R1 | Treatment B | 5 | 8 | 205.8k | 207.9k | 783.2k | **79.03%** | 0 | 1 | $0.7735 (+6.7%) |
| R2 | Control A | 4 | 7 | 207.4k | 208.0k | 595.0k | 74.10% | 1 (33.3%) | 1 | $0.7648 |
| R2 | Treatment B | 4 | 7 | 208.9k | **207.4k** | 596.8k | **74.21%** | **0 (0%)** | 1 | **$0.7647** (0.0%) |
| R3 | Control A | 3 | 6 | 207.1k | 205.7k | 391.5k | 65.56% | 0 | 1 | **$0.7226** |
| R3 | Treatment B | 4 | 7 | 206.3k | **204.8k** | 592.0k | **74.30%** | 0 | 1 | $0.7335 (+1.5%) |
| **3-Round Median** | **A vs B** | **3 vs 4** | — | ~207k | **205.8k vs 207.4k** | — | **65.56% vs 74.30% (+8.74pt)** | — | 1 vs 1 | **$0.7246 vs $0.7647 (+5.5%)** |
| **3-Round Mean** | **A vs B** | — | — | ~207k | — | — | **68.40% vs 75.85% (+7.45pt)** | — | 1 vs 1 | **$0.7373 vs $0.7572 (+2.7%)** |

- **Honest engineering finding**:
  1. When exact file paths are **already given in the prompt** and the task only takes 3–4 turns, Control A already reads them in parallel; Treatment B's `v0.6` wording ("use a quick grep first") caused 1 extra turn in R1 & R3, which raised raw `Cache Hit %` (`+7.45pt` mean) while costing `$0.02` more in cached-read fees (`200k × $0.15/M = $0.03/turn`).
  2. This directly prompted the `v0.7` Tweak 1 refinement: **when paths are already known, read them directly in parallel — never add an extra discovery grep turn**.
  3. On **both** A and B, 90%+ of the cost (`~185k` fresh) came from the single `USER_INPUT` boundary drop at `t1` — reconfirming that **task-boundary `/clear` (`C4`, -83.6%)** and **fewer turns on open-ended tasks (`C2`, -10.8% / `C3`, -23.3%)** are where real savings live.

## 7. v0.8 Inter-Turn Latency Cliff & Continuous-Burst A/B (`C5-open5-100k`, 2 Rounds, `gemini-4-neon-medium`)

### 7.1 7-Day Production Telemetry Discovery (50,000+ Tool-Loop Turns)
Mining all local `transcript.jsonl` files from the last 7 days revealed the **two largest controllable cache-hit cliffs** on Gemini 4:

| Trigger / Inter-Turn Gap | Production Turns | Aggregate Cache Hit % | Drop Rate (`cache < 50% prevCtx`) | Lift When Fixed |
| --- | ---: | ---: | ---: | ---: |
| Continuous tool loop `< 5s` | 1,990 | **95.4%** | **2.8%** | baseline (hot) |
| Continuous tool loop `5–15s` | 13,678 | **94.1%** | **2.7%** | baseline (hot) |
| Continuous tool loop `60–120s` | 4,549 | **86.6%** | 13.1% | `+7.5pt` |
| Continuous tool loop `120–300s` | 1,876 | **65.7%** | **32.9%** | **`+28.4pt`–`+29.7pt`** |
| Continuous tool loop `300s+` | 537 | **37.3%** | **59.2%** | **`+56.8pt`** |
| Immediately after `USER_INPUT` (`5–15s`) | 733 | **58.3%** | **43.9%** | **`+35.8pt`** (vs continuous loop) |
| Sliding-window stuck (`cache 5–15k`, 32 sessions) | 1,141 | **15%–20%** | ~100% | **`+70pt`+** (circuit-breaker `/clear`) |

### 7.2 Workflow Comparison (Bad-Habit vs. Best-Practice): Fragmented Multi-Turn vs. Continuous Burst (`C5-open5-100k`, 100k → 134k Context)
> **Methodology note**: C5 is a **workflow contrast**, not a same-prompt A/B. Control A was explicitly driven one check at a time across multiple `USER_INPUT` turns (simulating a fragmented interactive review), while Treatment B received all 5 areas in one prompt and ran in a continuous burst. It measures the upper-bound penalty of premature `USER_INPUT` stops; for strict identical-prompt A/B results, see Section 9 below.

Pre-loaded ~94k tokens into Control A (`mentionsSkill = false`) and Treatment B (`v0.8 SKILL.md`), then audited 5 open-ended security/architecture areas:

| Round | Group | Turns | Tools | Max Ctx | Fresh Input | Cached Input | Overall Hit % | Warm-Loop Hit % (`t2..tN`) | Tail-Tax Turns | Drops | Est. Cost |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| R1 | Control A | 31 | 31 | 134.1k | 865.0k | 2,799.1k | 76.39% | 78.3% | 14 (46.7%) | 7 | $3.0972 |
| R1 | **Treatment B (`v0.8`)** | **7 (-77%)** | **15** | 130.7k | **128.2k (-85.2%)** | 684.9k | **84.23%** | **94.7%** | **1 (16.7%)** | **1** | **$0.5384 (-82.6%)** |
| R2 | Control A | 27 | 27 | 136.3k | 611.7k | 2,555.2k | 80.68% | 83.0% | 13 (50.0%) | 5 | $2.2872 |
| R2 | **Treatment B (`v0.8`)** | **7 (-74%)** | **23** | 133.8k | **131.0k (-78.6%)** | 698.6k | **84.21%** | **94.5%** | **1 (16.7%)** | **1** | **$0.5459 (-76.1%)** |
| **2-Round Mean** | **A vs B** | **29 vs 7** | — | ~134k | **738.4k vs 129.6k (-82.4%)** | — | **78.53% vs 84.22% (+5.69pt)** | **80.7% vs 94.6% (+13.9pt)** | **48.4% vs 16.7%** | **6 vs 1** | **$2.6922 vs $0.5422 (-79.9%)** |

- **Why overall `Hit %` only rose `+5.69pt` while real USD cost dropped `-79.9%` (5x cheaper)**:
  - Because `Hit % = cache / (fresh + cache)`, Treatment B finished in **7 turns** where `t1` is the single unavoidable `USER_INPUT` boundary drop (`90k` fresh), and `t2..t7` achieved **94.5%–94.7% hit** (near the theoretical ceiling!). Control A took **29 turns** with **6 drops**, inflating its cached-read denominator (`2.7M` cached) while burning **5.7x more fresh tokens (`738k` vs `130k`)** and **5.0x more USD (`$2.69` vs `$0.54`)**.

## 8. Workflow Comparison (Bad-Habit vs. Best-Practice): Inter-Turn Latency TTL Cliff (`C6-slow-vs-fast-loop`, 150k Context, `gemini-4-neon-medium`)

> **Methodology note**: Like C5, C6 is a **workflow contrast** rather than an identical-prompt A/B. Control A was intentionally driven step-by-step with `125s` inter-turn pauses (simulating blocking slow commands / review gaps crossing the `120s` TTL cliff), while Treatment B received all 4 items in one prompt and ran continuously `<30s`/turn. It confirms the real TPU TTL cliff (`71.5%` → `95.9%`, `+24.4pt` warm hit, `-81.8%` cost), but does **not** claim a prompt-only skill lifts cache hit by `+24pt` under identical inputs.

Pre-loaded ~130k–155k tokens (8 real repo files) into Control A (`mentionsSkill = false` verified across all 3 rounds) and Treatment B (`v0.8 SKILL.md`), then verified 4 real code/test items (1 pair at a time, zero TPU contention):
- **Control A**: standard interactive step-by-step review with `125s` inter-turn gaps (simulating blocking slow commands / review pauses crossing the `120s` TTL cliff).
- **Treatment B (`v0.8`)**: continuous fast parallel burst (`<15s` inter-turn gaps, zero premature `USER_INPUT` stops).

| Round | Group | Turns | Tools | Max Ctx | Fresh Input | Cached Input | Overall Hit % | Warm-Loop Hit % (`t2..tN`) | Post-t1 Drops | Est. Cost | Cost vs A |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| R1 | Control A | 33 | 31 | 158.4k | 1,451.9k | 3,258.4k | 69.18% | 71.08% | 9 | $4.9382 | baseline |
| R1 | **Treatment B (`v0.8`)** | **8 (-75.8%)** | **13** | 157.1k | **174.8k (-88.0%)** | 1,025.0k | **85.43% (+16.25pt)** | **95.70% (+24.62pt)** | **0** | **$0.7443** | **-84.9%** |
| R2 | Control A | 19 | 29 | 144.1k | 706.1k | 1,710.8k | 70.79% | 74.53% | 4 | $2.4426 | baseline |
| R2 | **Treatment B (`v0.8`)** | **6 (-68.4%)** | **14** | 155.7k | **155.8k (-77.9%)** | 722.2k | **82.25% (+11.46pt)** | **95.88% (+21.35pt)** | **0** | **$0.6476** | **-73.5%** |
| R3 | Control A | 22 | 23 | 156.5k | 1,069.5k | 2,090.7k | 66.16% | 68.79% | 6 | $3.5854 | baseline |
| R3 | **Treatment B (`v0.8`)** | **6 (-72.7%)** | **11** | 153.7k | **154.8k (-85.5%)** | 716.7k | **82.23% (+16.07pt)** | **95.97% (+27.18pt)** | **0** | **$0.6084** | **-83.0%** |
| **3-Round Median** | **A vs B** | **22 vs 6** | — | ~156k | **1,069.5k vs 155.8k (-85.4%)** | — | **69.18% vs 82.25% (+13.07pt)** | **71.08% vs 95.88% (+24.80pt)** | **6 vs 0** | **$3.5854 vs $0.6476** | **-81.9% (5.5x cheaper)** |
| **3-Round Mean** | **A vs B** | **24.7 vs 6.7** | — | ~155k | **1,075.8k vs 161.8k (-85.0%)** | — | **68.71% vs 83.30% (+14.59pt)** | **71.47% vs 95.85% (+24.38pt)** | **6.3 vs 0** | **$3.6554 vs $0.6668** | **-81.8% (5.5x cheaper)** |

- **Key proof**:
  - **Warm-loop (`t2..tN`) Cache Hit Rate jumped `+21.35pt` to `+27.18pt`** (3-round mean **71.47% → 95.85%**, **`+24.38pt`**; median **`+24.80pt`**), passing the `+20pt` target in **3 out of 3 rounds** with **zero** post-`t1` cache drops (`0` vs `4–9` in Control A).
  - **Real USD cost dropped `-81.8%`** (`$3.6554 → $0.6668`, **5.5x cheaper**), fresh input dropped **`-85.0%`** (`1,075.8k → 161.8k`), and turns dropped **`-73%`** (`24.7 → 6.7`) while passing all 4 verification items + `analyze-cache.test.mjs` (`2/2` passed) in every round.

## 9. Strict Identical-Prompt Fair A/B Across 50k / 120k / 200k Context (`gemini-4-neon-medium`, 2026-12-08)

To eliminate workflow-asymmetry bias from Sections 7–8, we ran 3 fresh rounds where **Control A (`mentionsSkill = false`) and Treatment B (`v0.8 SKILL.md`) received the exact same pre-load and the exact same 1-shot task prompt** simultaneously (1 pair at a time):

| Round / Context Tier | Group | Turns | Tools | Max Ctx | Fresh Input | Cached Input | Overall Hit % | Warm-Loop Hit % (`t2..tN`) | Drops | Est. Cost | Delta vs A |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| R1 (`~45k`, known paths) | Control A | 3 | 5 | 44.2k | 75.9k | 41.4k | 35.26% | 41.68% | 2 | $0.2649 | baseline |
| R1 (`~45k`, known paths) | Treatment B (`v0.8`) | 3 | 5 | 46.2k | 120.2k | 3.5k | 2.86% | 0.00% | 3 | $0.3898 | **+47.1%** (replica-drift noise) |
| R2 (`~120k`, open discovery) | Control A | 7 | 23 | 128.8k | 126.7k | 653.3k | 83.75% | 94.13% | 1 | $0.5342 | baseline |
| R2 (`~120k`, open discovery) | **Treatment B (`v0.8`)** | 8 | **21** | **117.6k** | **120.9k (-4.6%)** | 716.7k | **85.57% (+1.82pt)** | **95.87% (+1.74pt)** | 1 | **$0.5209** | **-2.5%** |
| R3 (`~195k`, open discovery) | Control A | 8 | 33 | 194.9k | 193.3k | 1,082.6k | 84.85% | 93.61% | 1 | $0.8207 | baseline |
| R3 (`~195k`, open discovery) | **Treatment B (`v0.8`)** | **6 (-25%)** | **25** | **186.8k** | **183.1k (-5.3%)** | 805.6k | 81.48% (-3.37pt) | 92.89% (-0.72pt) | 1 | **$0.7384** | **-10.0%** |

### Honest Takeaways From Strict Identical-Prompt A/B
1. **No magic +20pt on clean single-shot runs**: When both groups already work in a continuous `<15s` tool loop with no slow blocking commands or premature `USER_INPUT` stops, both naturally achieve **93%–96% warm-loop hit** (`t2..tN`).
2. **Real prompt-level effect is ~2.5%–10% cost savings on open-ended tasks** (`R2: -2.5%`, `R3: -10.0%`, matching `C2: -10.8%` and the 4-tier matrix `-13.3%`), driven by tighter reads (`-4%` to `-9%` maxCtx) and fewer turns (`-25%` in R3).
3. **Random TPU replica drift dominates short 3-turn runs**: In `R1` (identical 3 turns, 5 tools), Treatment B hit two random server-side replica misses (`t2: 0%`, `t3: 0%`) even at 7s–16s gaps, proving that **harness/routing-level mechanisms** (session hygiene, `/clear` at task boundaries, avoiding slow blocking loops, and keeping context lean) matter far more than prompt wording alone.

## 3. Root-Cause Breakdown (`gemini-4-neon`, `<120s` Drops)

- After `USER_INPUT`: **43.5%** drop rate (`701 / 1,612` turns, `187.0M` fresh)
- After `ERROR_MESSAGE`: **39.6%** drop rate (`95 / 240` turns, `28.1M` fresh)
- Inside continuous tool loops (`GENERIC`): **6.8%** drop rate (`1,641 / 24,173` turns)
