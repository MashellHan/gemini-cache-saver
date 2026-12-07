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

## 3. Root-Cause Breakdown (`gemini-4-neon`, `<120s` Drops)

- After `USER_INPUT`: **43.5%** drop rate (`701 / 1,612` turns, `187.0M` fresh)
- After `ERROR_MESSAGE`: **39.6%** drop rate (`95 / 240` turns, `28.1M` fresh)
- Inside continuous tool loops (`GENERIC`): **6.8%** drop rate (`1,641 / 24,173` turns)
