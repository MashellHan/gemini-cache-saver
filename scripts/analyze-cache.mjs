#!/usr/bin/env node
/**
 * Analyze local Antigravity CLI transcripts to break down Gemini 4 prompt-cache
 * misses by root cause and context-size tier.
 *
 * Usage:
 *   node scripts/analyze-cache.mjs [--days 7] [--brain-dir ~/.gemini/antigravity-cli/brain] [--json]
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const TIERS = [
  { label: "< 30k", min: 0, max: 30_000 },
  { label: "30k-80k", min: 30_000, max: 80_000 },
  { label: "80k-150k", min: 80_000, max: 150_000 },
  { label: "150k-250k", min: 150_000, max: 250_000 },
  { label: "250k-400k", min: 250_000, max: 400_000 },
  { label: "400k+", min: 400_000, max: Infinity },
];

const MODEL_RATES = {
  "gemini-4-neon": { fresh: 3.0, cached: 0.15, output: 15.0 },
  "gemini-4-hydrogen": { fresh: 1.5, cached: 0.075, output: 7.5 },
};

export function normalizeModel(raw) {
  return String(raw || "unknown").replace(/-(high|medium|low|extra-low|xhigh|1m|256k)$/, "");
}

export function analyzeTranscriptLines(lines, cutoffMs = 0) {
  const events = [];
  let seenUser = false;
  let seenErr = false;
  let stuckStreak = 0;
  const prevByModel = new Map();

  for (const line of lines) {
    if (!line) continue;
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    if (obj.type === "USER_INPUT") {
      seenUser = true;
      continue;
    }
    if (obj.type === "ERROR_MESSAGE") {
      seenErr = true;
      continue;
    }
    if (obj.type !== "PLANNER_RESPONSE") continue;

    const ts = Date.parse(obj.created_at);
    if (!Number.isFinite(ts) || ts < cutoffMs) {
      prevByModel.clear();
      seenUser = false;
      seenErr = false;
      stuckStreak = 0;
      continue;
    }

    const model = normalizeModel(obj.model);
    if (!model.includes("gemini")) continue;

    const inp = Number(obj.input_tokens) || 0;
    const cac = Number(obj.cache_read_tokens) || 0;
    const out = Number(obj.output_tokens) || 0;
    const ctx = inp + cac;
    if (ctx === 0) continue;

    const onlySys = ctx > 50_000 && cac > 0 && cac <= 15_000 && inp > 30_000;
    stuckStreak = onlySys ? stuckStreak + 1 : 0;

    const prev = prevByModel.get(model);
    let category = "normal";
    let isHotTool = false;

    if (prev) {
      const gapSec = (ts - prev.ts) / 1000;
      const isSharpDrop = prev.ctx > 20_000 && cac < prev.ctx * 0.5 && inp > 20_000;
      if (gapSec < 120 && !seenUser && !seenErr && stuckStreak < 2) {
        isHotTool = true;
      }
      if (stuckStreak >= 2) {
        category = "stuck_10k";
      } else if (ctx >= 400_000 && isSharpDrop) {
        category = "over_400k_cliff";
      } else if (gapSec >= 300 && inp > 20_000) {
        category = "idle_5m_ttl";
      } else if (gapSec < 120 && seenUser && isSharpDrop) {
        category = "user_boundary_drop";
      } else if (gapSec < 120 && isSharpDrop) {
        category = "replica_drop_2m";
      } else if (inp >= 1800 && inp <= 2600 && cac > 10_000) {
        category = "tail_tax_2050";
      }
    }

    events.push({ model, inp, cac, out, ctx, category, isHotTool });
    prevByModel.set(model, { ts, ctx });
    seenUser = false;
    seenErr = false;
  }

  return events;
}

export function aggregateBrainDir(brainDir, days = 7) {
  const cutoffMs = Date.now() - days * 86_400_000;
  const models = new Map();
  const sessions = [];

  function getModel(name) {
    let m = models.get(name);
    if (!m) {
      m = {
        turns: 0,
        fresh: 0,
        cache: 0,
        out: 0,
        buckets: {
          user_boundary_drop: { turns: 0, fresh: 0 },
          replica_drop_2m: { turns: 0, fresh: 0 },
          idle_5m_ttl: { turns: 0, fresh: 0 },
          over_400k_cliff: { turns: 0, fresh: 0 },
          stuck_10k: { turns: 0, fresh: 0 },
          tail_tax_2050: { turns: 0, fresh: 0 },
          normal: { turns: 0, fresh: 0 },
        },
        tiers: TIERS.map((t) => ({
          label: t.label,
          min: t.min,
          max: t.max,
          all: { turns: 0, fresh: 0, cache: 0, out: 0 },
          hot: { turns: 0, fresh: 0, cache: 0, out: 0 },
        })),
      };
      models.set(name, m);
    }
    return m;
  }

  for (const id of readdirSync(brainDir)) {
    const logPath = join(brainDir, id, ".system_generated", "logs", "transcript.jsonl");
    if (!existsSync(logPath)) continue;
    if (statSync(logPath).mtimeMs < cutoffMs) continue;
    const raw = readFileSync(logPath, "utf8");
    if (!raw.includes("PLANNER_RESPONSE")) continue;

    const events = analyzeTranscriptLines(raw.split("\n"), cutoffMs);
    if (events.length === 0) continue;

    let sessFresh = 0;
    let sessCache = 0;
    let sessMaxCtx = 0;
    let primaryModel = events[0].model;

    for (const ev of events) {
      const m = getModel(ev.model);
      m.turns += 1;
      m.fresh += ev.inp;
      m.cache += ev.cac;
      m.out += ev.out;
      m.buckets[ev.category].turns += 1;
      m.buckets[ev.category].fresh += ev.inp;

      const tier = m.tiers.find((t) => ev.ctx >= t.min && ev.ctx < t.max);
      if (tier) {
        tier.all.turns += 1;
        tier.all.fresh += ev.inp;
        tier.all.cache += ev.cac;
        tier.all.out += ev.out;
        if (ev.isHotTool) {
          tier.hot.turns += 1;
          tier.hot.fresh += ev.inp;
          tier.hot.cache += ev.cac;
          tier.hot.out += ev.out;
        }
      }

      sessFresh += ev.inp;
      sessCache += ev.cac;
      if (ev.ctx > sessMaxCtx) sessMaxCtx = ev.ctx;
      primaryModel = ev.model;
    }

    sessions.push({
      id,
      model: primaryModel,
      turns: events.length,
      fresh: sessFresh,
      cache: sessCache,
      maxCtx: sessMaxCtx,
    });
  }

  sessions.sort((a, b) => b.fresh - a.fresh);
  return { days, models, sessions };
}

function fmtM(n) {
  return `${(n / 1e6).toFixed(2)}M`;
}

function pct(a, b) {
  return b > 0 ? `${((a / b) * 100).toFixed(1)}%` : "0.0%";
}

function main() {
  const args = process.argv.slice(2);
  let days = 7;
  let brainDir = join(homedir(), ".gemini", "antigravity-cli", "brain");
  let asJson = false;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--days" && args[i + 1]) days = Math.max(1, Number(args[++i]) || 7);
    else if (args[i] === "--brain-dir" && args[i + 1]) brainDir = args[++i];
    else if (args[i] === "--json") asJson = true;
  }

  if (!existsSync(brainDir)) {
    console.error(`Brain directory not found: ${brainDir}`);
    process.exit(1);
  }

  const report = aggregateBrainDir(brainDir, days);
  if (asJson) {
    console.log(JSON.stringify({
      days: report.days,
      models: Object.fromEntries(report.models),
      topSessions: report.sessions.slice(0, 10),
    }, null, 2));
    return;
  }

  console.log(`=== Gemini Cache Diagnostic (last ${days}d) ===\n`);
  for (const [name, m] of [...report.models.entries()].sort((a, b) => b[1].fresh - a[1].fresh)) {
    const totalIn = m.fresh + m.cache;
    console.log(`Model: ${name}`);
    console.log(`  Turns: ${m.turns} | Cache Hit: ${pct(m.cache, totalIn)} | Fresh: ${fmtM(m.fresh)} | Cached: ${fmtM(m.cache)}`);
    console.log(`  - USER_INPUT boundary drops (<2m): ${m.buckets.user_boundary_drop.turns} turns, ${fmtM(m.buckets.user_boundary_drop.fresh)} (${pct(m.buckets.user_boundary_drop.fresh, m.fresh)})`);
    console.log(`  - Replica/prefix drops (<2m):      ${m.buckets.replica_drop_2m.turns} turns, ${fmtM(m.buckets.replica_drop_2m.fresh)} (${pct(m.buckets.replica_drop_2m.fresh, m.fresh)})`);
    console.log(`  - Idle >=5m TTL expiry drops:      ${m.buckets.idle_5m_ttl.turns} turns, ${fmtM(m.buckets.idle_5m_ttl.fresh)} (${pct(m.buckets.idle_5m_ttl.fresh, m.fresh)})`);
    console.log(`  - >=400k compaction/drop cliff:    ${m.buckets.over_400k_cliff.turns} turns, ${fmtM(m.buckets.over_400k_cliff.fresh)} (${pct(m.buckets.over_400k_cliff.fresh, m.fresh)})`);
    console.log(`  - Stuck-at-10k sliding window:     ${m.buckets.stuck_10k.turns} turns, ${fmtM(m.buckets.stuck_10k.fresh)} (${pct(m.buckets.stuck_10k.fresh, m.fresh)})`);
    console.log(`  - ~2,050 tail-tax turns:           ${m.buckets.tail_tax_2050.turns} turns, ${fmtM(m.buckets.tail_tax_2050.fresh)} (${pct(m.buckets.tail_tax_2050.fresh, m.fresh)})`);

    const rate = MODEL_RATES[name];
    if (rate && m.turns >= 50) {
      console.log("  Context-tier breakdown (actual vs continuous hot-loop):");
      for (const t of m.tiers) {
        if (t.all.turns === 0) continue;
        const tot = t.all.fresh + t.all.cache;
        const hitAll = t.all.cache / tot;
        const hotTot = t.hot.fresh + t.hot.cache;
        const hitHot = hotTot > 0 ? t.hot.cache / hotTot : hitAll;
        const costAll = (t.all.fresh * rate.fresh + t.all.cache * rate.cached + t.all.out * rate.output) / 1e6;
        const costHot = (tot * (1 - hitHot) * rate.fresh + tot * hitHot * rate.cached + t.all.out * rate.output) / 1e6;
        const savePct = costAll > 0 ? ((1 - costHot / costAll) * 100).toFixed(1) : "0.0";
        console.log(`    ${t.label.padEnd(10)} turns=${String(t.all.turns).padStart(5)} | actual=${(hitAll * 100).toFixed(1).padStart(5)}% -> hot=${(hitHot * 100).toFixed(1).padStart(5)}% | estCost=$${costAll.toFixed(0).padStart(4)} -> $${costHot.toFixed(0).padStart(4)} (-${savePct}%)`);
      }
    }
    console.log("");
  }

  console.log("=== Top 5 Sessions by Fresh Input ===");
  for (const s of report.sessions.slice(0, 5)) {
    console.log(`  ${s.id} [${s.model}] turns=${s.turns} fresh=${fmtM(s.fresh)} hit=${pct(s.cache, s.fresh + s.cache)} maxCtx=${Math.round(s.maxCtx / 1000)}k`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
