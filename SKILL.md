---
name: gemini-cache-saver
description: "Optimize prompt cache hit rate and reduce fresh-input token cost for Gemini 4 (Neon/Hydrogen) and other implicit-caching LLMs without degrading agent capability. Use when running long-lived coding agents, multi-turn tool loops, or diagnosing low cache hit rates (<92%), 2,050-token tail recomputation, turn-boundary cache breaks, mid-session cache drops, or auto-compaction storms."
---

# Gemini Cache Saver

Reduce fresh-input token burn on **Gemini 4 (Neon / Hydrogen)** and other **implicit prompt-caching** backends without sacrificing reasoning quality, thoroughness, or verification coverage.

## What Actually Causes Low Cache Hit Rates on Gemini 4

Controlled A/B benchmarks and 7-day production telemetry (32,140 turns on `gemini-4-neon`, 12,051 turns on `gemini-4-hydrogen`, corroborated by `antigravity-cli#2052`, `#2263`, `#1720`) reveal **what this skill can and cannot fix**:

1. **Inside a continuous hot tool loop, Gemini 4 already hits 96%–98.2% at ≥ 100k context** — paying only the fixed ~2,050-token tail recomputation tax per turn.
2. **The #1 avoidable killer is `USER_INPUT` turn-boundary fragmentation**:
   - In our 7-day telemetry, `<120s` turns immediately after a new `USER_INPUT` suffered a **43.5% cache-drop rate** (`187.0M` fresh tokens) vs only **6.8%** inside continuous tool loops.
   - In our fair A/B benchmark (`9a0cdc1d` vs `b67e8741`), **every single new external message boundary** (`t4`, `t7`, `t11` in Group A; `t5`, `t8`, `t11` in Group B) reset cache to `0k` or `5.3k` (`0%–11%` hit), regardless of prompt text.
3. **The #2 killer is idle TTL expiry + oversized context (>250k–450k)**:
   - Idle gaps `>= 5–10 min` evict implicit cache (`23.6%` of fresh tokens).
   - Sessions bloating past `400k–450k` trigger overlapping auto-compaction storms (`21.7%` of fresh tokens) and turn every random replica drift into a 400k fresh-input bill.
4. **The #3 killer is sliding-window "stuck-at-10k" loops**:
   - When a long session trims early history, every turn hits only the ~10k system prefix (`20.8%` overall hit rate across 759 turns in worst observed session).
5. **What a prompt-only skill CANNOT fix**:
   - Google's fixed ~2,050-token tail recomputation floor (caps `<30k` contexts at ~89%).
   - Server-side replica drift (`cache_read = 0` mid-loop) when running without explicit cache keys.

> **Honest target**: Moving from unmanaged long-lived sessions (`83%–85%` hit) to disciplined session/turn lifecycle (`92%–96%` overall, `96%–98.2%` inside hot loops) cuts **30%–45% of total input cost**. Do not expect a prompt-only skill to eliminate server-side replica drift on its own.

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
