---
name: gemini-cache-saver
description: "Non-invasive prompt-cache micro-tweaks for Gemini 4 (Neon/Hydrogen) and other implicit-caching LLMs. Backed by 7-day production telemetry (<60s = 93-95% hit vs 120-300s = 65.7% hit; USER_INPUT boundary = 44% drop), cuts USD cost ~3-10% on already-clean single-shot runs and up to 70-84% (+20pt+ warm-loop hit) when fixing >60s blocking gaps, premature USER_INPUT pauses, or stale cross-task context carry-over."
---

# Gemini Cache Saver

Lightweight, **non-invasive** prompt-cache tweaks for **Gemini 4 (Neon / Hydrogen)**.

**Core principle**: Do **not** change how the agent thinks, plans, or verifies. Apply 5 targeted micro-tweaks backed by 7-day production telemetry (50,000+ turns) that directly exploit Gemini 4's real KV-cache mechanics.

**Honest scope**:
- On an already-clean single-shot prompt with fast parallel reads (no blocking `>60s` commands, no mid-task pauses), Gemini 4 already runs at `93–96%` warm-loop hit; this skill yields a modest **~3%–10% cost reduction** via tighter bounding and fewer turns, and does **not** add +20pt on top of a 94% ceiling.
- The **+20pt+ warm-loop hit lift and 70%–84% cost savings** come specifically from eliminating the three high-leverage failure modes observed in production: blocking `>60s` commands in hot loops, premature mid-task `USER_INPUT` stops, and carrying stale `100k+` context across unrelated tasks without `/clear`.

---

## Gemini 4 Cache Mechanics (Backed by 50k+ Production Turns)

| Mechanism | Measured Production Behavior | What It Means |
| --- | --- | --- |
| **Inter-turn latency decay (TTL cliff)** | Inside a tool loop: `<15s` gap = **94.1%–95.4% hit** (2.7% drop); `60–120s` = **86.6%** (13.1% drop); `120–300s` = **65.7%** (32.9% drop); `300s+` = **37.3%** (59.2% drop). | Slow blocking commands (`>45s`) kill your hot TPU KV cache even while you are actively working. Run slow commands asynchronously (`WaitMsBeforeAsync: 500`) or use fast targeted checks so tool-loop gaps stay `<30s`. |
| **`USER_INPUT` boundary drop** | Even at a `5–15s` gap, a turn immediately after `USER_INPUT` drops cache **43.9%** of the time (**58.3% hit** vs **94.1% hit** inside a continuous tool loop — a **35.8pt** gap!). | Never stop mid-task to ask unnecessary "should I proceed?" / "ready for step 2?" questions when the user's goal is already clear. Complete the full task in one continuous tool burst. |
| **~2,050-token tail recomputation floor** | When a turn adds `< 2,050` new tokens (`<500` delta triggers tail-tax on **85.8%** of turns; `500–2,050` on **29.4%**), Gemini recomputes the trailing ~2,050 tokens at full fresh-input rate (`20x` cached). | Group 2–4 obvious small reads/checks into one parallel turn instead of tiny `+300`-token micro-turns. When exact paths are already known, read them directly in one parallel turn with zero extra discovery turn. |
| **Prefix immutability & sliding-window trap** | Rewriting earlier history or hitting sliding-window trimming traps sessions at `cache_read = 8k–15k` (`15%–20%` hit) for dozens of turns. | Keep active hot prefixes strictly append-only; circuit-break immediately if `cache_read <= 15k` for 2 consecutive turns while context `> 50k`. |
| **Best-effort TPU routing (no sticky key)** | Random replica drift drops one turn to `0%`, and blast radius scales linearly with carried context (`400k` drift = `4x` cost of `100k`). | Never carry a finished unrelated task into the next task (`/clear` at task boundaries only). |

---

## 5 Non-Invasive Micro-Tweaks (Zero Workflow Disruption)

### Tweak 1: Keep Every Active Tool Loop Fast (`< 30s` Per Turn)
- Cache hit rate falls from **94.5%** (`<15s` gap) to **86.6%** (`60–120s`) and **65.7%** (`120–300s`).
- Never block a hot turn on a `60s+` command (full test suite, slow build, `sleep`, or unbounded crawl) when a fast targeted command (`1–3` test files, `git grep`, bounded slice) finishes in `<10s`.
- If a long command (`>30s`) is genuinely required, launch it asynchronously (`WaitMsBeforeAsync: 500`) and do independent fast reads/edits first instead of letting the TPU cache cool down while waiting.

### Tweak 2: Finish Multi-Step Work in One Continuous Tool Burst (Avoid Premature `USER_INPUT` Stops)
- Every unnecessary pause back to `USER_INPUT` incurs a **43.9% cache-drop penalty** (`58.3%` hit vs `94.1%` in a continuous loop).
- When the user has already given a multi-part request or clear goal, execute all parts end-to-end in **one continuous tool loop** without stopping halfway for redundant confirmations or interim status turns.
- Only pause for user input when genuinely blocked by an ambiguous requirement, destructive action, or missing credential.

### Tweak 3: Cross the 2,050-Token Stride Naturally (No Micro-Turns, No Speculative Over-Read)
- **When exact file paths are already known**: read them directly in **one parallel turn** — do **not** burn an extra discovery `grep`/`ls` turn first (at 200k context, even a 98.5% cached turn costs `$0.03`).
- **When you already know 2–4 small independent reads or shell checks**: fire them in **one parallel turn** instead of 3–4 tiny `+300`-token micro-turns that each trigger the ~2,050 tail-recomputation penalty.
- **Guardrail**: Only run a quick `grep`/`rg` first when target paths are genuinely unknown; never read extra "just in case" files or dump whole 1,000-line files just to look batched.

### Tweak 4: Keep Tool Output Clean & Bounded (No Re-Reads, No Polling Loops)
- Prefer `StartLine`/`EndLine` slices and filtered command output (`| head`, `--oneline`, targeted test file) over dumping full logs or huge files.
- Never re-read unchanged files already in context; never poll background tasks in a tight `status` loop (each poll adds a tiny `+300` tail-tax turn).

### Tweak 5: Protect Hot Prefixes & Clean Boundary Resets Only
- While actively working on a task, keep the prefix strictly append-only (never mid-burst compact).
- **Circuit breaker**: If `cache_read <= 15k` for **2 consecutive turns** while context `> 50k`, write a 5-line state note and `/clear` to escape the sliding-window trap.
- **Task boundary**: Only **after** a task/PR is completely finished (or after an idle gap `>= 10 min` with context `>= 100k`), `/clear` before starting an unrelated next task (`-83.6%` cost in A/B test).

---

## Reusable Benchmark & Diagnostic Tools

1. **Audit your last 7 days of local transcripts** (zero dependencies):
   ```bash
   node scripts/analyze-cache.mjs --days 7
   ```
2. **Score any fair Control A vs. Treatment B experiment** against the reusable test suite (`benchmarks/cases.json`):
   ```bash
   node benchmarks/score-ab.mjs --case C2 --a <control-conv-id> --b <treatment-conv-id>
   ```
   Evaluate on **cache hit rate lift, fresh tokens, tail-tax trigger rate, total USD, and output quality**.
