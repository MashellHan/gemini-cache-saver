---
name: gemini-cache-saver
description: "Non-invasive prompt-cache micro-tweaks for Gemini 4 (Neon/Hydrogen) and other implicit-caching LLMs. Exploit Gemini's 2,050-token tail-recomputation threshold and prefix-stability mechanics to cut fresh-input token cost without changing how the agent thinks, plans, or solves tasks."
---

# Gemini Cache Saver

Lightweight, **non-invasive** prompt-cache tweaks for **Gemini 4 (Neon / Hydrogen)**.

**Core principle**: Do **not** change how the agent plans, reasons, or verifies. Only apply targeted micro-tweaks that exploit Gemini 4's actual KV-cache mechanics.

---

## Gemini 4 Cache Mechanics (What You Can Actually Exploit)

| Mechanism | Behavior on Gemini 4 | What It Means |
| --- | --- | --- |
| **~2,050-token tail floor** | When a turn adds `< 2,050` new tokens, Gemini recomputes the trailing ~2,050 tokens at full fresh-input price (`20x` cached rate). When a turn adds `>= 2,050` tokens, you pay **zero extra tail penalty**. | Avoid tiny `+200`–`+500` token "micro-turns" when the next step is already obvious; group adjacent tiny tool calls so each turn carries real work (`>= ~2,100` tokens when natural). |
| **Prefix immutability** | Any mutation to earlier messages, system reminders, tool schemas, or sliding-window trimming breaks the entire prefix (`cache_read` drops to ~10k or `0`). | Never rewrite or compact an active **hot** prefix; never ignore a stuck-at-10k loop. |
| **Best-effort TPU routing + 5–10 min TTL** | No sticky `prompt_cache_key`. Random replica drift drops one turn to `0%`, and `>= 5–10 min` idle evicts cache. Drift penalty scales linearly with carried context (`400k` drift = `4x` cost of `100k` drift). | Keep finished unrelated tasks out of the next task's prefix (`/clear` only after a task is truly done). |

---

## 4 Non-Invasive Micro-Tweaks (Zero Workflow Disruption)

### Tweak 1: Cross the 2,050-Token Stride Naturally (No Speculative Over-Reading & No Redundant Discovery Turns)
- **When exact file paths are already known**: read them directly in **one parallel turn** — do **not** burn an extra discovery `grep`/`ls` turn first (at 200k context, even a 98.5% cached turn costs `$0.03` in cached-read fees).
- **When you already know 2–4 small independent reads or shell checks**: fire them in **one parallel turn** instead of 3 tiny `+300`-token turns that each trigger the ~2,050 tail-recomputation penalty.
- **Guardrail**: Only run a quick `grep`/`rg` first when target paths are genuinely unknown; never read extra "just in case" files or dump whole 1,000-line files just to look batched.

### Tweak 2: Keep Tool Output Clean & Bounded
- Every extra kilobyte dumped into context is re-billed in full if a TPU replica drift hits on a later turn.
- Prefer `StartLine`/`EndLine` slices and filtered command output (`| head`, `--oneline`, targeted test file) over dumping full logs or un-truncated files.
- Never re-read unchanged files already in context; never poll background tasks in a tight `status` loop.

### Tweak 3: Protect Hot Prefixes — Never Mid-Burst Compact
- While actively working on a task (turns `< 3 min` apart), keep the prefix strictly append-only.
- **Circuit breaker only**: If you observe `cache_read <= 15k` for **2 consecutive turns** while context `> 50k` (sliding-window prefix corruption), write a 5-line state note and `/clear` to stop bleeding 100k+ fresh tokens per turn.

### Tweak 4: Clean Boundary Reset (Between Unrelated Tasks Only)
- Never alter your workflow *inside* a task.
- Only **after** a task/PR is completely finished (or after an idle gap `>= 10 min` with context `>= 100k` when cache is already cold), `/clear` before starting an unrelated next task. Carrying a finished 110k session into an unrelated Task 2 cost **6.1x more** in our A/B test (`$0.3896` vs `$0.0638`, `-83.6%`).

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
   Always evaluate on **total USD & fresh tokens + output quality**, not raw `cache_hit %` alone (carrying stale context inflates `cache_hit %` while multiplying real USD cost).
