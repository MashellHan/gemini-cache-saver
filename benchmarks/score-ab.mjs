#!/usr/bin/env node
/**
 * Fair A/B transcript scorer for gemini-cache-saver benchmarks.
 *
 * Reads real Antigravity CLI transcript.jsonl files for Control A and Treatment B
 * and computes exact, reproducible metrics (turns, tool calls, fresh/cached/output
 * tokens, cache hit rate, ~2,050 tail-tax trigger rate, replica drops, and USD cost).
 *
 * Usage:
 *   node benchmarks/score-ab.mjs --case C2 --a <convId-or-path> --b <convId-or-path> [--after "Audit task:"] [--model gemini-4-neon] [--json]
 */

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const RATES = {
  "gemini-4-neon": { fresh: 3.0, cached: 0.15, output: 15.0 },
  "gemini-4-hydrogen": { fresh: 1.5, cached: 0.075, output: 7.5 },
};

export function resolveTranscriptPath(idOrPath) {
  if (existsSync(idOrPath)) return idOrPath;
  const candidate = join(homedir(), ".gemini", "antigravity-cli", "brain", idOrPath, ".system_generated", "logs", "transcript.jsonl");
  if (existsSync(candidate)) return candidate;
  throw new Error(`Transcript not found for: ${idOrPath}`);
}

export function scoreTranscriptLines(lines, options = {}) {
  const { afterMarker = null, maxTurns = Infinity, model = "gemini-4-neon" } = options;
  const rate = RATES[model] ?? RATES["gemini-4-neon"];

  let active = !afterMarker;
  let preCtx = 0;
  let turns = 0;
  let toolCalls = 0;
  let fresh = 0;
  let cache = 0;
  let output = 0;
  let maxCtx = 0;
  let tailTaxTurns = 0;
  let replicaDrops = 0;
  let firstTs = null;
  let lastTs = null;
  let prevCtx = 0;
  const steps = [];

  for (const line of lines) {
    if (!line) continue;
    if (!active && afterMarker && line.includes(afterMarker)) {
      active = true;
      continue;
    }
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    if (obj.type !== "PLANNER_RESPONSE") continue;
    const inp = Number(obj.input_tokens) || 0;
    const cac = Number(obj.cache_read_tokens) || 0;
    const out = Number(obj.output_tokens) || 0;
    const ctx = inp + cac;
    if (ctx === 0) continue;

    if (!active) {
      preCtx = ctx;
      prevCtx = ctx;
      continue;
    }
    if (turns >= maxTurns) break;

    const ts = Date.parse(obj.created_at);
    if (Number.isFinite(ts)) {
      if (firstTs === null) firstTs = ts;
      lastTs = ts;
    }

    turns += 1;
    const tc = Array.isArray(obj.tool_calls) ? obj.tool_calls.length : 0;
    toolCalls += tc;
    fresh += inp;
    cache += cac;
    output += out;
    if (ctx > maxCtx) maxCtx = ctx;

    // Detect ~2,050 tail-tax trigger (small increment where inp lands in 1,800..2,600 while cached > 10k)
    const isTailTax = inp >= 1800 && inp <= 2600 && cac > 10_000;
    if (isTailTax) tailTaxTurns += 1;

    // Detect sharp replica/prefix drop (prevCtx > 20k and cache < 50% prevCtx and inp > 20k)
    const isDrop = prevCtx > 20_000 && cac < prevCtx * 0.5 && inp > 20_000;
    if (isDrop) replicaDrops += 1;

    steps.push({
      turn: turns,
      ctx,
      fresh: inp,
      cache: cac,
      hitPct: Number(((cac / ctx) * 100).toFixed(1)),
      tools: tc,
      tailTax: isTailTax,
      drop: isDrop,
    });
    prevCtx = ctx;
  }

  const totalIn = fresh + cache;
  const hitRatePct = totalIn > 0 ? Number(((cache / totalIn) * 100).toFixed(2)) : 0;
  const tailTaxRatePct = turns > 1 ? Number(((tailTaxTurns / (turns - 1)) * 100).toFixed(1)) : 0;
  const estCostUsd = Number(((fresh * rate.fresh + cache * rate.cached + output * rate.output) / 1e6).toFixed(4));
  const wallSec = firstTs !== null && lastTs !== null ? Number(((lastTs - firstTs) / 1000).toFixed(1)) : 0;

  return {
    preCtx,
    maxCtx,
    turns,
    toolCalls,
    toolsPerTurn: turns > 0 ? Number((toolCalls / turns).toFixed(2)) : 0,
    fresh,
    cache,
    output,
    hitRatePct,
    tailTaxTurns,
    tailTaxRatePct,
    replicaDrops,
    wallSec,
    estCostUsd,
    steps,
  };
}

export function compareAB(a, b) {
  const deltaPct = (base, next) => (base > 0 ? Number((((next - base) / base) * 100).toFixed(1)) : 0);
  return {
    turnsDeltaPct: deltaPct(a.turns, b.turns),
    freshDeltaPct: deltaPct(a.fresh, b.fresh),
    maxCtxDeltaPct: deltaPct(a.maxCtx, b.maxCtx),
    costDeltaPct: deltaPct(a.estCostUsd, b.estCostUsd),
    hitRateDeltaPts: Number((b.hitRatePct - a.hitRatePct).toFixed(2)),
    tailTaxDeltaPts: Number((b.tailTaxRatePct - a.tailTaxRatePct).toFixed(1)),
  };
}

function main() {
  const args = process.argv.slice(2);
  let caseId = "custom";
  let aArg = "";
  let bArg = "";
  let afterMarker = null;
  let model = "gemini-4-neon";
  let maxTurnsA = Infinity;
  let maxTurnsB = Infinity;
  let asJson = false;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--case" && args[i + 1]) caseId = args[++i];
    else if (args[i] === "--a" && args[i + 1]) aArg = args[++i];
    else if (args[i] === "--b" && args[i + 1]) bArg = args[++i];
    else if (args[i] === "--after" && args[i + 1]) afterMarker = args[++i];
    else if (args[i] === "--model" && args[i + 1]) model = args[++i];
    else if (args[i] === "--max-turns-a" && args[i + 1]) maxTurnsA = Number(args[++i]) || Infinity;
    else if (args[i] === "--max-turns-b" && args[i + 1]) maxTurnsB = Number(args[++i]) || Infinity;
    else if (args[i] === "--json") asJson = true;
  }

  if (!aArg || !bArg) {
    console.error("Usage: node benchmarks/score-ab.mjs --case <id> --a <convId|path> --b <convId|path> [--after <marker>] [--model gemini-4-neon] [--json]");
    process.exit(1);
  }

  const aLines = readFileSync(resolveTranscriptPath(aArg), "utf8").split("\n");
  const bLines = readFileSync(resolveTranscriptPath(bArg), "utf8").split("\n");
  const a = scoreTranscriptLines(aLines, { afterMarker, maxTurns: maxTurnsA, model });
  const b = scoreTranscriptLines(bLines, { afterMarker, maxTurns: maxTurnsB, model });
  const diff = compareAB(a, b);

  if (asJson) {
    console.log(JSON.stringify({ caseId, model, afterMarker, a, b, diff }, null, 2));
    return;
  }

  const k = (n) => `${(n / 1000).toFixed(1)}k`;
  console.log(`\n=== Fair A/B Score: ${caseId} (${model}) ===`);
  console.log(`Control A:   turns=${a.turns} tools=${a.toolCalls} maxCtx=${k(a.maxCtx)} fresh=${k(a.fresh)} cache=${k(a.cache)} hit=${a.hitRatePct}% tailTax=${a.tailTaxTurns}(${a.tailTaxRatePct}%) drops=${a.replicaDrops} cost=$${a.estCostUsd}`);
  console.log(`Treatment B: turns=${b.turns} tools=${b.toolCalls} maxCtx=${k(b.maxCtx)} fresh=${k(b.fresh)} cache=${k(b.cache)} hit=${b.hitRatePct}% tailTax=${b.tailTaxTurns}(${b.tailTaxRatePct}%) drops=${b.replicaDrops} cost=$${b.estCostUsd}`);
  console.log(`Delta (B vs A): cost=${diff.costDeltaPct}% | fresh=${diff.freshDeltaPct}% | turns=${diff.turnsDeltaPct}% | maxCtx=${diff.maxCtxDeltaPct}% | hit=${diff.hitRateDeltaPts >= 0 ? "+" : ""}${diff.hitRateDeltaPts}pt | tailTax=${diff.tailTaxDeltaPts >= 0 ? "+" : ""}${diff.tailTaxDeltaPts}pt`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
