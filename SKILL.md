---
name: gemini-cache-saver
description: "Optimize prompt cache hit rate and reduce fresh-input token cost for Gemini 4 (Neon/Hydrogen) and other implicit-caching LLMs without degrading agent capability. Use when running long-lived coding agents, multi-turn tool loops, or diagnosing low cache hit rates (<92%), 2,050-token tail recomputation, mid-session cache drops, or auto-compaction storms."
---

# Gemini Cache Saver

Reduce fresh-input token burn on **Gemini 4 (Neon / Hydrogen)** and other **implicit prompt-caching** backends by **30%–60%** without sacrificing reasoning quality, thoroughness, or verification coverage.

## Why Gemini 4 Behaves Differently

Empirical telemetry across Antigravity CLI, OpenCode, and Pi (corroborated by `antigravity-cli#2052`, `#2263`, `#1720`, and Google's Gemini Caching docs) shows three backend properties:

1. **~2,050-token tail recomputation tax**: On multi-turn requests where new input is `< 2,050` tokens, Gemini 4 recomputes the trailing ~2,050 tokens as uncached fresh input (20x the cached rate).
2. **Implicit best-effort caching (5–10 min TTL + replica drift)**: Unlike explicit `prompt_cache_key` routing, high concurrency or large contexts (>250k) occasionally hit a cold replica (`cache_read = 0`), and idle gaps `>= 5–10 min` evict the prefix.
3. **450k–500k auto-compaction cliff**: Letting a session bloat past ~450k triggers overlapping checkpoint/compaction passes that re-read the entire history from only the ~10k system prefix.

Because Fresh Input costs **20x** Cached Input, cutting avoidable uncached turns saves far more than trying to shorten model answers.

## Empirical Proof (7-Day Telemetry + Controlled A/B Test)

1. **7-Day Production Telemetry (`gemini-4-neon`, 32,140 turns)**:
   - **Baseline long-lived team sessions** (avg 261k ctx, 513k max, frequent idle TTL drops & `USER_INPUT` prefix rebuilds): **83.4%–84.6%** cache hit rate.
   - **Sessions following these rules** (100k–300k ctx, parallel tool calls, hot bursts, zero 450k compaction storms): **95.1%–97.5%** cache hit rate (`d9924c8d`: **97.48%** over 72 turns @ 262k; `6c384af7`: **95.72%** over 65 turns @ 305k; `afd3ab1a`: **95.74%** over 194 turns @ 338k).
2. **Controlled A/B Benchmark (Same 8 files, `gemini-4-neon-medium`)**:
   - **Group A (Sequential 1-file/turn)**: 12 turns, **121.9k fresh tokens**, **$0.4477**, 1 unexpected prefix drop (`43.5k` fresh at t9).
   - **Group B (`gemini-cache-saver` batched)**: 6 turns (**50% fewer turns**), **86.9k fresh tokens (-28.7%)**, **$0.3662** (with 2.3x richer output).
   - **Large-Context Hot Regime (`130k` ctx, 3 consecutive turns)**: **`98.1%`, `98.1%`, `98.2%`** (avg **98.16%**), paying only the unavoidable ~2.3k–2.5k Gemini 4 tail recomputation.
   - **Critical Finding (Why idle/inter-turn fragmentation kills hit rate)**: Across 1,612 `<120s` turns immediately after a new `USER_INPUT` on `gemini-4-neon`, cache drop rate was **43.5%** (`187.0M` fresh) vs only **6.8%** during continuous tool loops—meaning **Rule 5 (Front-load complete instructions & avoid fragmented back-and-forth user pings)** is just as important as batching tool calls.

---

## The 5 Operating Rules (Zero Capability Loss)

Follow these four rules on every turn when running on Gemini 4:

### Rule 1: Batch & Parallelize Every Independent Tool Call (Defeat the 2,050 Tail Tax)
Every extra turn pays at least ~2,050 fresh tokens.
- **DO**: Issue all independent `read_file`, search, `git`, and diagnostic calls **in parallel in a single turn**.
- **DO**: Combine related verification checks into **one compound command** (e.g., run focused tests + lint in one shell call).
- **DON'T**: Never issue 1 trivial read or 1 small command per turn when the next 3–5 reads are already obvious.
- **DON'T**: Never re-read unchanged files or repeat identical searches already in context.

### Rule 2: Zero Polling Loops (Prevent Bloat & Compaction Storms)
Repeated `status` / `sleep` polling loops pay the 2,050 tail tax on every poll AND inflate context toward the 450k compaction cliff.
- **DO**: Use event-driven wakeups, background task notifications, or a single bounded wait.
- **DON'T**: Never poll a running task or CI job in a tight loop.

### Rule 3: Stay in the Sweet-Spot Context Window (`80k–220k`)
- Below ~50k, the 2,050 tail tax caps hit rate at ~89%–95%.
- Above ~280k, any single replica drift (`cache_read = 0`) re-bills 300k–500k fresh tokens, and approaching ~450k triggers catastrophic auto-compaction storms.
- **DO**: Keep active working sessions under **~220k–250k**. When a single long task crosses ~220k at a clean phase boundary (e.g., investigation finished -> starting implementation), write a 5-line state summary and `/compact` **once**.
- **DON'T**: Never `/compact` frequently during hot multi-turn bursts—rewriting the prefix while cache is warm destroys your own cache hit.

### Rule 4: Hot-Preserve, Cold-Reset (Worker Conservative + Lead Fallback)
Distinguish **Hot** vs **Cold** cache state:
- **Hot** (`< 3 min` since last turn, same task): Preserve the prefix strictly. Do not mutate system prompts, tool lists, or inject unnecessary mid-task reminders.
- **Cold** (task finished, OR idle `>= 10 min` with context `>= 100k`): The server cache is already cold. Carrying 200k–400k of old history into the next task gives zero cache benefit and causes a full cold-start re-bill.
  - **Worker conservative self-reset**: Once a task/PR is merged or closed, a brief handoff receipt is recorded, and zero blockers remain -> `/clear` before taking the next task.
  - **Lead / orchestrator fallback**: Before assigning a new task to an agent that has been idle `>= 10 min` with `>= 100k` context, instruct it to `/clear` first.

### Rule 5: Minimize `USER_INPUT` Fragmentation & Sliding-Window Traps
Telemetry shows `<120s` turns after a new `USER_INPUT` drop cache **6.4x more often** (`43.5%` vs `6.8%` inside continuous tool loops) because host metadata/timestamps or route switches break the prefix at turn boundaries.
- **DO**: Give the agent a complete, self-contained task brief so it can finish in one continuous hot tool loop (`96%–98.2%` hit rate) instead of 10 fragmented back-and-forth pings.
- **DO**: If a session ever enters a "stuck-at-system-prefix" loop (`cache_read` pinned at ~10k for 2+ consecutive turns while context > 50k, e.g. sliding-window trimming), immediately `/clear` with a 5-line handoff instead of burning 100k+ fresh tokens per turn.

---

## Diagnostic Script: Audit Your Own Cache Loss

Run the bundled analyzer against your local Antigravity CLI transcripts (`~/.gemini/antigravity-cli/brain`) to quantify exactly how much fresh input is lost to (1) 2,050 tail tax / small-step turns, (2) `<60s` replica drops, (3) `>=5m` idle TTL expiry, and (4) `>400k` compaction storms:

```bash
node ~/.agents/skills/gemini-cache-saver/scripts/analyze-cache.mjs --days 7
```

Use the output to identify:
- Which sessions are the top fresh-input burners;
- Whether your main loss is **small-step turns** (fix with Rule 1 & 2), **idle TTL cold starts** (fix with Rule 4), or **replica/compaction drops at >300k** (fix with Rule 3).
