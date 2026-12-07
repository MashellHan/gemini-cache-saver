import assert from "node:assert/strict";
import test from "node:test";
import { analyzeTranscriptLines, normalizeModel } from "./analyze-cache.mjs";

test("normalizeModel strips effort and window suffixes", () => {
  assert.equal(normalizeModel("gemini-4-neon-high"), "gemini-4-neon");
  assert.equal(normalizeModel("gemini-4-hydrogen-medium"), "gemini-4-hydrogen");
  assert.equal(normalizeModel("gemini-4-neon-1m"), "gemini-4-neon");
});

test("analyzeTranscriptLines classifies USER_INPUT boundary drops, replica drops, idle TTL, stuck-10k, and tail-tax turns", () => {
  const lines = [
    JSON.stringify({ type: "PLANNER_RESPONSE", created_at: "2026-12-07T08:00:00Z", model: "gemini-4-neon-medium", input_tokens: 60000, cache_read_tokens: 0, output_tokens: 300 }),
    // Normal hot tool turn paying ~2,050 tail tax
    JSON.stringify({ type: "PLANNER_RESPONSE", created_at: "2026-12-07T08:00:15Z", model: "gemini-4-neon-medium", input_tokens: 2300, cache_read_tokens: 58000, output_tokens: 200 }),
    // USER_INPUT boundary drop (<120s)
    JSON.stringify({ type: "USER_INPUT", created_at: "2026-12-07T08:00:40Z", content: "next step" }),
    JSON.stringify({ type: "PLANNER_RESPONSE", created_at: "2026-12-07T08:00:45Z", model: "gemini-4-neon-medium", input_tokens: 55000, cache_read_tokens: 5500, output_tokens: 200 }),
    // Idle >= 5m TTL drop
    JSON.stringify({ type: "PLANNER_RESPONSE", created_at: "2026-12-07T08:07:00Z", model: "gemini-4-neon-medium", input_tokens: 61000, cache_read_tokens: 0, output_tokens: 200 }),
    // Stuck-at-10k streak (2 consecutive turns with cache <= 15k and ctx > 50k)
    JSON.stringify({ type: "PLANNER_RESPONSE", created_at: "2026-12-07T08:07:20Z", model: "gemini-4-neon-medium", input_tokens: 52000, cache_read_tokens: 9900, output_tokens: 200 }),
    JSON.stringify({ type: "PLANNER_RESPONSE", created_at: "2026-12-07T08:07:40Z", model: "gemini-4-neon-medium", input_tokens: 53000, cache_read_tokens: 9900, output_tokens: 200 }),
  ];

  const events = analyzeTranscriptLines(lines, Date.parse("2026-12-07T00:00:00Z"));
  assert.equal(events.length, 6);
  assert.equal(events[0].category, "normal");
  assert.equal(events[1].category, "tail_tax_2050");
  assert.equal(events[1].isHotTool, true);
  assert.equal(events[2].category, "user_boundary_drop");
  assert.equal(events[2].isHotTool, false);
  assert.equal(events[3].category, "idle_5m_ttl");
  assert.equal(events[4].category, "replica_drop_2m");
  assert.equal(events[5].category, "stuck_10k");
});
