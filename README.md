# gemini-cache-saver

English | [简体中文](./README.zh-CN.md)

An open-source Agent Skill (`SKILL.md`) and local transcript diagnostic CLI for optimizing **Prompt Cache hit rate** and reducing **fresh-input token cost** on **Gemini 4 (Neon / Hydrogen)** and other implicit-caching LLMs — without degrading agent capability.

## Why?

On Gemini 4, **Fresh Input costs 20x Cached Input** (`$3.00/M` vs `$0.15/M` on Neon; `$1.50/M` vs `$0.075/M` on Hydrogen). A seemingly decent `83.7%` cache hit rate means the remaining `16.3%` uncached input eats **73.5% of your total bill**.

Three backend behaviors drive most of the surprise spend:
1. **~2,050-token tail recomputation** on short incremental turns (`antigravity-cli#2052`).
2. **Implicit best-effort caching** (5–10 min TTL + occasional replica drift + prefix breaks at fragmented `USER_INPUT` boundaries).
3. **450k–500k auto-compaction cliff** and **sliding-window stuck-at-10k loops**.

## Quick Start

### 1. Install the Skill
Copy `SKILL.md` and `scripts/` into your agent skills directory (compatible with Antigravity CLI, Claude Code, OpenCode, Pi, Codex):

```bash
mkdir -p ~/.agents/skills/gemini-cache-saver/scripts
cp SKILL.md ~/.agents/skills/gemini-cache-saver/SKILL.md
cp scripts/analyze-cache.mjs ~/.agents/skills/gemini-cache-saver/scripts/analyze-cache.mjs
```

### 2. Audit Your Own Cache Loss (Zero External Dependencies)
```bash
node scripts/analyze-cache.mjs --days 7
```

## License

MIT
