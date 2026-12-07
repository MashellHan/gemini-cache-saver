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

## 3. Root-Cause Breakdown (`gemini-4-neon`, `<120s` Drops)

- After `USER_INPUT`: **43.5%** drop rate (`701 / 1,612` turns, `187.0M` fresh)
- After `ERROR_MESSAGE`: **39.6%** drop rate (`95 / 240` turns, `28.1M` fresh)
- Inside continuous tool loops (`GENERIC`): **6.8%** drop rate (`1,641 / 24,173` turns)
