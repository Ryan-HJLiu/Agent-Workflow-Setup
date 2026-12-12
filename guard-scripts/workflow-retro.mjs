#!/usr/bin/env node
/**
 * Workflow Run History & Retrospective Aggregator (Cross-Agent / Cross-Project)
 *
 * Records outcome-oriented metrics for any task, project, or development run into
 * ~/.agents/logs/run-history.jsonl, detects repeated bottlenecks automatically,
 * and aggregates ~/.agents/logs/hook-audit.jsonl for periodic workflow retrospectives.
 *
 * Usage:
 *   node workflow-retro.mjs log --repo <name> --slug <slug> --risk <trivial|standard|high>
 *     --playbook <name> --worker <profile> --compliance <1.0|0.5|0.0> --review-rounds <n>
 *     --human-touches <n> --outcome <ready|merged|blocked|abandoned>
 *     [--cycle-mins <n>] [--bugs <tag1,tag2>] [--judgment-calls <n>] [--note <text>]
 *
 *   node workflow-retro.mjs report [--days 30] [--json] [--file <custom-jsonl>]
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const LOG_DIR = path.join(os.homedir(), ".agents", "logs");
const DEFAULT_RUNS_LOG = path.join(LOG_DIR, "run-history.jsonl");
const DEFAULT_HOOK_LOG = path.join(LOG_DIR, "hook-audit.jsonl");

function parseFlags(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        flags[key] = true;
      } else {
        flags[key] = next;
        i++;
      }
    }
  }
  return flags;
}

function readJsonl(filePath) {
  if (!fs.existsSync(filePath)) return [];
  const raw = fs.readFileSync(filePath, "utf8");
  const rows = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      rows.push(JSON.parse(trimmed));
    } catch {
      // Skip malformed lines safely
    }
  }
  return rows;
}

function summarizeRepeatedPatterns(runs) {
  const counts = new Map();
  for (const r of runs) {
    for (const tag of r.bugsCaught || []) {
      counts.set(tag, (counts.get(tag) || 0) + 1);
    }
    if (r.compliance === 0.5) counts.set("scope-creep(0.5)", (counts.get("scope-creep(0.5)") || 0) + 1);
    if (r.testQuality === "fail") counts.set("slop-tests", (counts.get("slop-tests") || 0) + 1);
  }
  return [...counts.entries()]
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1])
    .map(([pattern, count]) => ({ pattern, count }));
}

function cmdLog(flags) {
  const filePath = flags.file ? path.resolve(flags.file) : DEFAULT_RUNS_LOG;
  const risk = String(flags.risk || "standard").toLowerCase();
  if (!["trivial", "standard", "high"].includes(risk)) {
    throw new Error(`Invalid --risk "${risk}" (expected trivial|standard|high)`);
  }

  const compliance = Number(flags.compliance ?? 1.0);
  if (![0, 0.5, 1].includes(compliance)) {
    throw new Error(`Invalid --compliance "${flags.compliance}" (expected 1.0|0.5|0.0)`);
  }

  const outcome = String(flags.outcome || "ready").toLowerCase();
  if (!["ready", "merged", "blocked", "abandoned"].includes(outcome)) {
    throw new Error(`Invalid --outcome "${outcome}" (expected ready|merged|blocked|abandoned)`);
  }

  const bugs = flags.bugs
    ? String(flags.bugs)
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean)
    : [];

  const record = {
    ts: new Date().toISOString(),
    repo: String(flags.repo || path.basename(process.cwd())),
    slug: String(flags.slug || "unnamed-task"),
    risk,
    playbook: String(flags.playbook || "feature"),
    worker: String(flags.worker || "pstack-codex-sol"),
    compliance,
    behaviorProof: String(flags["behavior-proof"] || "pass").toLowerCase(),
    testQuality: String(flags["test-quality"] || "pass").toLowerCase(),
    reviewRounds: Number(flags["review-rounds"] ?? 0),
    humanTouches: Number(flags["human-touches"] ?? 1),
    judgmentCalls: Number(flags["judgment-calls"] ?? 0),
    cycleMins: flags["cycle-mins"] !== undefined ? Number(flags["cycle-mins"]) : null,
    bugsCaught: bugs,
    outcome,
    note: flags.note ? String(flags.note) : "",
  };

  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.appendFileSync(filePath, JSON.stringify(record) + "\n", "utf8");

  // Check whether recent runs warrant suggesting a lightweight workflow retrospective
  const recentRuns = readJsonl(filePath).slice(-20);
  const currentTags = new Set(bugs);
  if (compliance === 0.5) currentTags.add("scope-creep(0.5)");
  if (record.testQuality === "fail") currentTags.add("slop-tests");

  const repeatedNow = summarizeRepeatedPatterns(recentRuns).filter((x) => currentTags.has(x.pattern));
  const hitCadence = recentRuns.length > 0 && recentRuns.length % 10 === 0;
  const suggestRetro = repeatedNow.length > 0 || hitCadence;

  process.stdout.write(
    JSON.stringify({
      ok: true,
      file: filePath,
      record,
      suggestRetro,
      retroTriggerReasons: [
        ...repeatedNow.map((x) => `Repeated issue "${x.pattern}" (${x.count}x in recent runs)`),
        ...(hitCadence ? [`Reached ${recentRuns.length} logged runs`] : []),
      ],
    }) + "\n"
  );
}

function cmdReport(flags) {
  const filePath = flags.file ? path.resolve(flags.file) : DEFAULT_RUNS_LOG;
  const hookPath = flags["hook-file"] ? path.resolve(flags["hook-file"]) : DEFAULT_HOOK_LOG;
  const days = Number(flags.days ?? 30);
  const cutoffMs = Date.now() - days * 24 * 60 * 60 * 1000;

  const runs = readJsonl(filePath).filter((r) => !r.ts || Date.parse(r.ts) >= cutoffMs);
  const hooks = readJsonl(hookPath).filter((h) => !h.ts || Date.parse(h.ts) >= cutoffMs);

  const total = runs.length;
  const avg = (arr) => (arr.length ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(2)) : 0);

  const compliantCount = runs.filter((r) => r.compliance === 1).length;
  const partialCount = runs.filter((r) => r.compliance === 0.5).length;
  const nonCompliantCount = runs.filter((r) => r.compliance === 0).length;
  const firstPassCount = runs.filter(
    (r) => r.compliance === 1 && (r.reviewRounds ?? 0) <= 1 && r.outcome !== "blocked"
  ).length;

  const repeatedFailures = summarizeRepeatedPatterns(runs);

  const hookRuleCounts = new Map();
  for (const h of hooks) {
    const key = h.rule || h.action || "unknown";
    hookRuleCounts.set(key, (hookRuleCounts.get(key) || 0) + 1);
  }

  const repeatedHookBlocks = [...hookRuleCounts.entries()]
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1])
    .map(([rule, count]) => ({ rule, count }));

  const cycleValues = runs.map((r) => r.cycleMins).filter((v) => typeof v === "number" && !Number.isNaN(v));

  const summary = {
    windowDays: days,
    totalRuns: total,
    complianceRatePct: total ? Number(((compliantCount / total) * 100).toFixed(1)) : 0,
    firstPassRatePct: total ? Number(((firstPassCount / total) * 100).toFixed(1)) : 0,
    complianceBreakdown: {
      compliant_1_0: compliantCount,
      partial_0_5: partialCount,
      non_compliant_0_0: nonCompliantCount,
    },
    avgReviewRounds: avg(runs.map((r) => Number(r.reviewRounds || 0))),
    avgHumanTouches: avg(runs.map((r) => Number(r.humanTouches || 0))),
    avgCycleMins: cycleValues.length ? avg(cycleValues) : null,
    totalJudgmentCalls: runs.reduce((s, r) => s + Number(r.judgmentCalls || 0), 0),
    hookEventsCount: hooks.length,
    repeatedFailures,
    repeatedHookBlocks,
  };

  if (flags.json) {
    process.stdout.write(JSON.stringify(summary, null, 2) + "\n");
    return;
  }

  const lines = [
    `# Workflow Retrospective Report (Last ${days} Days)`,
    "",
    `- **Total Runs**: ${summary.totalRuns}`,
    `- **Spec Compliance 1.0 Rate**: ${summary.complianceRatePct}% (1.0: ${compliantCount} | 0.5 scope-creep: ${partialCount} | 0.0: ${nonCompliantCount})`,
    `- **First-Pass Clean Rate**: ${summary.firstPassRatePct}%`,
    `- **Avg Review Rounds**: ${summary.avgReviewRounds} | **Avg Human Touches**: ${summary.avgHumanTouches}` +
      (summary.avgCycleMins !== null ? ` | **Avg Cycle Time**: ${summary.avgCycleMins} mins` : ""),
    `- **Judgment Calls Escalated**: ${summary.totalJudgmentCalls} | **Hook Events Logged**: ${summary.hookEventsCount}`,
    "",
    "## Repeated Bottlenecks (>= 2 occurrences — Workflow Improvement Candidates)",
    ...(repeatedFailures.length
      ? repeatedFailures.map((x) => `- **${x.pattern}**: ${x.count}x → Encode into Lint/Hook, AGENTS.md, or Skill`)
      : ["- None detected yet."]),
    "",
    "## Repeated Hook Blocks (>= 2 occurrences)",
    ...(repeatedHookBlocks.length
      ? repeatedHookBlocks.map((x) => `- **${x.rule}**: ${x.count}x`)
      : ["- None detected yet."]),
  ];
  process.stdout.write(lines.join("\n") + "\n");
}

const [cmd, ...rest] = process.argv.slice(2);
const flags = parseFlags(rest);

try {
  if (cmd === "log") {
    cmdLog(flags);
  } else if (cmd === "report") {
    cmdReport(flags);
  } else {
    process.stderr.write("Usage: node workflow-retro.mjs <log|report> [options]\n");
    process.exit(1);
  }
} catch (err) {
  process.stderr.write(`workflow-retro error: ${err.message}\n`);
  process.exit(1);
}
