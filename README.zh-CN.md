# gemini-cache-saver

[English](./README.md) | 简体中文

一个开源的 Agent Skill（`SKILL.md`）与本地会话记录诊断 CLI，用于在不降低 Agent 能力的前提下，优化 **Gemini 4（Neon / Hydrogen）** 及其他隐式缓存大模型的 **Prompt Cache 命中率**，降低**未命中输入 Token 成本**。

## 为什么需要它？

在 Gemini 4 上，**未命中输入（Fresh Input）的价格是缓存命中输入（Cached Input）的 20 倍**（Neon 为 `$3.00/M` vs `$0.15/M`；Hydrogen 为 `$1.50/M` vs `$0.075/M`）。表面看似不错的 `83.7%` 缓存命中率，意味着剩下的 `16.3%` 未命中输入吃掉了**总账单的 73.5%**。

造成意外开销的主要有三类后端行为：
1. 短增量轮次中的 **~2,050 Token 尾部重算**（`antigravity-cli#2052`）。
2. **隐式尽力而为缓存**（5–10 分钟 TTL、偶发副本漂移，以及碎片化 `USER_INPUT` 边界导致的前缀失效）。
3. **450k–500k 自动压缩悬崖**与**卡在 10k 的滑动窗口死循环**。

## 快速开始

### 1. 安装 Skill
将 `SKILL.md` 和 `scripts/` 复制到你的 Agent Skills 目录（兼容 Antigravity CLI、Claude Code、OpenCode、Pi、Codex）：

```bash
mkdir -p ~/.agents/skills/gemini-cache-saver/scripts
cp SKILL.md ~/.agents/skills/gemini-cache-saver/SKILL.md
cp scripts/analyze-cache.mjs ~/.agents/skills/gemini-cache-saver/scripts/analyze-cache.mjs
```

### 2. 审计自己的缓存损耗（零外部依赖）
```bash
node scripts/analyze-cache.mjs --days 7
```

## 许可

MIT
