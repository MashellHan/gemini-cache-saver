---
name: gemini-cache-saver
description: "Optimize prompt cache hit rate and reduce fresh-input token cost for Gemini 4 (Neon/Hydrogen) and other implicit-caching LLMs without degrading agent capability. Use when running long-lived coding agents, multi-turn tool loops, or diagnosing low cache hit rates (<92%), 2,050-token tail recomputation, turn-boundary cache breaks, mid-session cache drops, or auto-compaction storms."
---

# Gemini Cache Saver

Reduce fresh-input token burn on **Gemini 4 (Neon / Hydrogen)** and other **implicit prompt-caching** backends without sacrificing reasoning quality, thoroughness, or verification coverage.

## Why Gemini 4 Behaves Differently (Routing & KV-Block Model)

Unlike OpenAI Codex (`/responses` + sticky `prompt_cache_key` + 128-token KV blocks), Gemini 4 uses **best-effort load-balanced routing** (no sticky cache key) and a **~2,050-token trailing recomputation window**:

| Dimension | Codex (OpenAI `/responses`) | Gemini 4 (Neon / Hydrogen) | Practical Consequence |
| --- | --- | --- | --- |
| **Routing affinity** | Sticky router (`prompt_cache_key` hashes to same warm GPU node) | Best-effort load balancer (no sticky key; can drift to a cold TPU node) | Any drift drops cache to `0%` for that turn; cost of a drift scales linearly with context size (`100k` vs `400k` = 4x penalty). |
| **KV block / tail floor** | 128-token granularity | ~2,050-token trailing window recomputed whenever new tokens `< 2,050` | Small incremental turns (`+300` tokens) pay `~2,350` fresh tokens regardless of client (`agy`, OpenCode, Pi). |
| **Turn-boundary & TTL** | High stickiness across user turns | 43.5% drop rate on `<120s` turns after `USER_INPUT`; 5–10 min idle eviction | Fragmented user pings and carrying finished 100k+ sessions into new tasks burn massive fresh input. |

> **Honest target & verified A/B results**:
> - **4-Tier Fair A/B Matrix (67k / 123k / 230k / 395k, 8 parallel subagents)**: Treatment B beat Control A in **4/4 tiers** (`-10.1%`, `-6.5%`, `-2.8%`, `-23.3%`; overall **-13.3% cost**, **-15.2% turns**, **-23.5% tool calls**).
> - **Single open-ended audit (Scenario 1)**: v0.3 Precision Batching beat Control A on **fresh input (-13.1%)**, **max context (-12.5%)**, and **total cost (-10.8%: `$0.5315` vs `$0.5957`)**.
> - **Multi-task boundary (Scenario 2)**: Clearing before Task 2 cut cost from `$0.3896` to `$0.0638` (**-83.6%**) with identical answer quality; running the same audit at `69k` vs `397k` cost `$1.31` vs `$4.21` (**-68.8%**).
> - **What a prompt-only skill CANNOT fix**: Google's ~2,050-token tail floor and best-effort TPU replica drift (especially under high parallel concurrency — 8 simultaneous Neon sessions hit repeated `0%` drifts on both A and B). Always optimize for **total fresh tokens & USD per completed task**, not raw `cache_hit %` alone.

---

## The 5 Operating Rules (Zero Capability Loss)

### Rule 1: One-Shot Complete Briefs — Eliminate `USER_INPUT` Fragmentation (Highest Leverage)
Every external `USER_INPUT` / inter-agent ping risks a **43.5% prefix reset** at the turn boundary.
- **DO**: Give workers / subagents a **complete, self-contained brief** (goal, target files, acceptance checks, stop condition) so they execute in **one continuous hot tool loop** (`96%–98.2%` hit rate) instead of 5–10 fragmented back-and-forth turns.
- **DO**: When you are the worker, finish the entire logical slice before returning control — do not pause mid-task to ask trivial confirmation questions that force an extra `USER_INPUT` round-trip.

### Rule 2: Precision Batching — Parallelize Known Reads, Never Speculatively Over-Read
Every extra turn pays at least ~2,050 fresh tokens, **but** blindly reading 10 speculative files in parallel inflates fresh input far more than 2,050 tokens per turn (observed in Fair A/B Scenario 1: 47 speculative tool calls cost `$0.83` vs 34 targeted calls at `$0.60`, even with 35% fewer turns).
- **DO**: Batch **only already-identified, directly needed** reads/searches in parallel (e.g., 1 fast `rg`/`git grep` to locate exact files & line ranges, then 1 parallel batch of targeted `read_file` calls with `StartLine`/`EndLine`).
- **DO**: Combine related verification checks into **one compound command** (e.g., focused tests + lint in one shell call).
- **DON'T**: Never dump entire 1,000-line files or speculatively read extra "just in case" files solely to maximize parallelism.
- **DON'T**: Never issue 1 trivial read per turn when the next 3–5 exact targets are already known; never re-read unchanged files.

### Rule 3: Zero Polling Loops (Prevent Context Bloat & Compaction Storms)
Repeated `status` / `sleep` polling pays the 2,050 tail tax every turn AND pushes context toward the 450k compaction cliff.
- **DO**: Use event-driven wakeups, background task notifications, or a single bounded wait.
- **DON'T**: Never poll a running task or CI job in a tight loop.

### Rule 4: Stay in the Sweet-Spot Window (`80k–220k`) & Detect Stuck-at-10k Loops
- Below `50k`, the 2,050 tail tax limits hit rate mathematically (`<95%`).
- Above `280k`, any replica drift re-bills 300k–500k fresh tokens, and `>= 450k` triggers catastrophic auto-compaction storms.
- **DO**: Keep active working sessions under **~220k–250k**. If a single complex task crosses `220k` at a clean phase boundary (e.g., diagnosis done → implementation starting), write a 5-line state summary and `/compact` **once**.
- **DO**: If `cache_read` is pinned to `<= 15k` for **2 consecutive turns** while context `> 50k` (sliding-window prefix mutation), stop immediately, save a 5-line handoff, and `/clear`.

### Rule 5: Hot-Preserve, Cold-Reset (Worker Conservative + Lead Fallback)
- **Hot** (`< 3 min` since last turn, same task): Protect the prefix strictly. Do not mutate system instructions, tool sets, or `/compact` mid-burst.
- **Cold / Task Boundary** (task finished, OR idle `>= 10 min` with context `>= 100k`): Never carry an unrelated 100k–400k task history into a new task. In Fair A/B Scenario 2, starting Task 2 inside a finished 110k session hit a `USER_INPUT` boundary reset and cost **$0.3896** (`115.1k` fresh), whereas `/clear`ing first cost **$0.0638** (`15.0k` fresh) — **-83.6% cost** with identical answer quality.
  - **Worker conservative self-reset**: Once a PR is merged / task closed, handoff receipt sent, and zero blockers remain → `/clear` before taking the next task.
  - **Lead / orchestrator fallback**: Before assigning a new task to a worker idle `>= 10 min` with `>= 100k` context, instruct `/clear` first.
  - **Metric trap warning**: Do not optimize for raw `cache_hit %` alone! Carrying a bloated 110k session had a higher `cache_hit %` (`65.7%` vs `51.5%`) yet cost **6.1x more USD**. Optimize for **total fresh tokens & USD per completed task**.

---

## Diagnostic CLI: Audit Your Own Cache Loss & Context Tiers

Run the zero-dependency analyzer against local Antigravity CLI transcripts (`~/.gemini/antigravity-cli/brain`):

```bash
node scripts/analyze-cache.mjs --days 7
```

It reports:
1. Per-model cache hit rate & failure breakdown (`USER_INPUT` boundary drops, `<2m` replica drops, `>=5m` idle TTL drops, `>=400k` compaction cliffs, stuck-at-10k streaks, and ~2,050 tail-tax turns).
2. Per-context-tier breakdown (`<30k`, `30k–80k`, `80k–150k`, `150k–250k`, `250k–400k`, `400k+`) comparing actual hit rate vs continuous hot-loop hit rate and projected cost savings.
3. Top 5 fresh-input burning sessions.
