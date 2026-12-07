#!/usr/bin/env node
/**
 * Diagnose Gemini 4 (and other models) prompt-cache losses from Antigravity CLI transcripts.
 * Usage: node analyze-cache.mjs [--days 7] [--model gemini-4-neon] [--brain-dir ~/.gemini/antigravity-cli/brain]
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const args = process.argv.slice(2);
function flag(name, fallback) {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}

const days = Math.max(1, Number(flag("--days", "7")) || 7);
const modelFilter = flag("--model", "");
const brainDir = flag("--brain-dir", join(homedir(), ".gemini", "antigravity-cli", "brain"));
const cutoff = Date.now() - days * 86_400_000;

if (!existsSync(brainDir)) {
  console.error(`Brain directory not found: ${brainDir}`);
  process.exit(1);
}

const stats = new Map();
const topSessions = [];

function getModelBucket(model) {
  let b = stats.get(model);
  if (!b) {
    b = {
      turns: 0,
      fresh: 0,
      cache: 0,
      tailTaxTurns: 0,
      tailTaxFresh: 0,
      idle5mTurns: 0,
      idle5mFresh: 0,
      dropUnder2mTurns: 0,
      dropUnder2mFresh: 0,
      over400kDropTurns: 0,
      over400kDropFresh: 0,
      normalFresh: 0,
    };
    stats.set(model, b);
  }
  return b;
}

for (const id of readdirSync(brainDir)) {
  const log = join(brainDir, id, ".system_generated", "logs", "transcript.jsonl");
  if (!existsSync(log)) continue;
  if (statSync(log).mtimeMs < cutoff) continue;

  const raw = readFileSync(log, "utf8");
  if (!raw.includes("PLANNER_RESPONSE")) continue;

  const prevByModel = new Map();
  let sessionFresh = 0;
  let sessionCache = 0;
  let sessionTurns = 0;
  let sessionMaxCtx = 0;
  let sessionModel = "";

  for (const line of raw.split("\n")) {
    if (!line || !line.includes("PLANNER_RESPONSE")) continue;
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    if (obj.type !== "PLANNER_RESPONSE") continue;
    const ts = Date.parse(obj.created_at);
    if (!Number.isFinite(ts) || ts < cutoff) continue;

    const model = String(obj.model || "unknown").replace(/-(high|medium|low|extra-low|xhigh|1m|256k)$/, "");
    if (modelFilter && !model.includes(modelFilter)) continue;

    const inp = Number(obj.input_tokens) || 0;
    const cache = Number(obj.cache_read_tokens) || 0;
    const ctx = inp + cache;
    if (ctx === 0) continue;

    const b = getModelBucket(model);
    b.turns += 1;
    b.fresh += inp;
    b.cache += cache;

    sessionFresh += inp;
    sessionCache += cache;
    sessionTurns += 1;
    if (ctx > sessionMaxCtx) sessionMaxCtx = ctx;
    if (!sessionModel) sessionModel = model;

    const prev = prevByModel.get(model);
    if (prev) {
      const gapSec = (ts - prev.ts) / 1000;
      const isDrop = prev.ctx > 20_000 && cache < prev.ctx * 0.5 && inp > 20_000;
      if (gapSec >= 300 && inp > 20_000) {
        b.idle5mTurns += 1;
        b.idle5mFresh += inp;
      } else if (isDrop && prev.ctx >= 400_000) {
        b.over400kDropTurns += 1;
        b.over400kDropFresh += inp;
      } else if (isDrop && gapSec < 120) {
        b.dropUnder2mTurns += 1;
        b.dropUnder2mFresh += inp;
      } else if (cache > 0 && inp >= 1_800 && inp <= 2_600) {
        b.tailTaxTurns += 1;
        b.tailTaxFresh += inp;
      } else {
        b.normalFresh += inp;
      }
    } else {
      b.normalFresh += inp;
    }
    prevByModel.set(model, { ts, ctx });
  }

  if (sessionTurns > 0) {
    topSessions.push({ id, model: sessionModel, turns: sessionTurns, fresh: sessionFresh, cache: sessionCache, maxCtx: sessionMaxCtx });
  }
}

const fmtM = (n) => `${(n / 1e6).toFixed(2)}M`;
const pct = (part, total) => (total > 0 ? `${((part / total) * 100).toFixed(1)}%` : "0.0%");

console.log(`=== Prompt Cache Diagnostic (last ${days}d) ===`);
for (const [model, b] of [...stats.entries()].sort((a, c) => c[1].fresh - a[1].fresh)) {
  const totalIn = b.fresh + b.cache;
  console.log(`\nModel: ${model}`);
  console.log(`  Turns: ${b.turns} | Cache Hit: ${pct(b.cache, totalIn)} | Fresh: ${fmtM(b.fresh)} | Cached: ${fmtM(b.cache)}`);
  console.log(`  - ~2,050 tail-tax turns (1.8k-2.6k): ${b.tailTaxTurns} turns, ${fmtM(b.tailTaxFresh)} (${pct(b.tailTaxFresh, b.fresh)})`);
  console.log(`  - Idle >=5m TTL expiry drops:        ${b.idle5mTurns} turns, ${fmtM(b.idle5mFresh)} (${pct(b.idle5mFresh, b.fresh)})`);
  console.log(`  - <2m replica/prefix drops:          ${b.dropUnder2mTurns} turns, ${fmtM(b.dropUnder2mFresh)} (${pct(b.dropUnder2mFresh, b.fresh)})`);
  console.log(`  - >=400k compaction/drop storms:     ${b.over400kDropTurns} turns, ${fmtM(b.over400kDropFresh)} (${pct(b.over400kDropFresh, b.fresh)})`);
}

topSessions.sort((a, b) => b.fresh - a.fresh);
console.log("\n=== Top 5 Sessions by Fresh Input ===");
for (const s of topSessions.slice(0, 5)) {
  console.log(`  ${s.id} [${s.model}] turns=${s.turns} fresh=${fmtM(s.fresh)} hit=${pct(s.cache, s.fresh + s.cache)} maxCtx=${Math.round(s.maxCtx / 1000)}k`);
}
