import assert from "node:assert/strict";
import test from "node:test";
import { compareAB, median, scoreTranscriptLines, summarizeRounds } from "./score-ab.mjs";

test("median and summarizeRounds aggregate multi-round A/B pairs", () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 2, 3]), 2.5);
  const summary = summarizeRounds([
    { a: { estCostUsd: 0.72, fresh: 205000, hitRatePct: 65.5, turns: 3 }, b: { estCostUsd: 0.77, fresh: 207000, hitRatePct: 79.0, turns: 5 } },
    { a: { estCostUsd: 0.76, fresh: 208000, hitRatePct: 74.1, turns: 4 }, b: { estCostUsd: 0.75, fresh: 206000, hitRatePct: 74.2, turns: 4 } },
    { a: { estCostUsd: 0.72, fresh: 205000, hitRatePct: 65.6, turns: 3 }, b: { estCostUsd: 0.70, fresh: 200000, hitRatePct: 74.3, turns: 3 } },
  ]);
  assert.equal(summary.rounds, 3);
  assert.equal(summary.winsB, 2);
  assert.equal(summary.median.costA, 0.72);
  assert.equal(summary.median.costB, 0.75);
});

test("scoreTranscriptLines and compareAB compute exact cost, hit rate, tail-tax, and drops", () => {
  const mk = (ts, inp, cac, out = 200, tools = 1) =>
    JSON.stringify({
      type: "PLANNER_RESPONSE",
      created_at: ts,
      model: "gemini-4-neon-medium",
      input_tokens: inp,
      cache_read_tokens: cac,
      output_tokens: out,
      tool_calls: Array.from({ length: tools }, (_, i) => ({ name: `t${i}` })),
    });

  const aLines = [
    mk("2026-12-07T10:00:00Z", 50000, 0, 100, 1),
    "Audit task: start",
    mk("2026-12-07T10:00:10Z", 2300, 48000, 200, 1),
    mk("2026-12-07T10:00:20Z", 2400, 48200, 200, 1),
    mk("2026-12-07T10:00:30Z", 51000, 0, 200, 1),
  ];
  const bLines = [
    mk("2026-12-07T10:00:00Z", 50000, 0, 100, 1),
    "Audit task: start",
    mk("2026-12-07T10:00:10Z", 3500, 50000, 200, 3),
    mk("2026-12-07T10:00:20Z", 3200, 53500, 200, 0),
  ];

  const a = scoreTranscriptLines(aLines, { afterMarker: "Audit task:" });
  const b = scoreTranscriptLines(bLines, { afterMarker: "Audit task:" });
  const diff = compareAB(a, b);

  assert.equal(a.turns, 3);
  assert.equal(a.tailTaxTurns, 2);
  assert.equal(a.replicaDrops, 1);
  assert.equal(b.turns, 2);
  assert.equal(b.tailTaxTurns, 0);
  assert.equal(b.replicaDrops, 0);
  assert.ok(a.warmHitRatePct < 55);
  assert.ok(b.warmHitRatePct > 90);
  assert.ok(diff.warmHitRateDeltaPts > 35);
  assert.ok(diff.costDeltaPct < -70);
  assert.ok(diff.hitRateDeltaPts > 20);
});
