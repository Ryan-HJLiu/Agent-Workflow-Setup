#!/usr/bin/env node
/**
 * Agent-Workflow-Setup Host-Primary Mirror & Bootstrap Tool (Zero Dependencies)
 *
 * Design principle:
 *   - Host files (the real files actually read/executed by AGY, Codex, Claude, Paseo, Magpie)
 *     are ALWAYS the Single Source of Truth.
 *   - Files inside this repository are never invoked at runtime; they are hard-linked (same inode)
 *     to the live host files so edits to host files mirror into the repo immediately for Git backup.
 *   - Applies identically on the primary machine (`main`) and other machines (`machine/<hostname>`).
 *
 * Commands (designed for AI Agents):
 *   node scripts/sync-workflow-repo.mjs bind      [--dry-run] [--json]
 *   node scripts/sync-workflow-repo.mjs bootstrap [--branch <name>] [--dry-run] [--skip-hooks] [--json]
 *   node scripts/sync-workflow-repo.mjs status    [--json]
 *   node scripts/sync-workflow-repo.mjs verify    [--repo-only] [--skip-network] [--json]
 */

import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");
const HOME = os.homedir();

const CUSTOM_SKILL_WHITELIST = ["agent-ready-codebase", "align-first", "clean-slop", "evaluate-oss"];

const FILE_MAPPINGS = [
  {
    id: "inst:shared",
    repoRel: "instructions/shared.md",
    hostPath: path.join(HOME, ".config", "magpie", "library", "instructions.md"),
    isHook: false,
    optionalOnHost: true,
  },
  {
    id: "inst:agy-gemini",
    repoRel: "instructions/GEMINI.md",
    hostPath: path.join(HOME, ".gemini", "config", "GEMINI.md"),
    isHook: false,
  },
  {
    id: "inst:codex-agents",
    repoRel: "instructions/codex-AGENTS.md",
    hostPath: path.join(HOME, ".codex", "AGENTS.md"),
    isHook: false,
  },
  {
    id: "inst:claude",
    repoRel: "instructions/CLAUDE.md",
    hostPath: path.join(HOME, ".claude", "CLAUDE.md"),
    isHook: false,
  },
  {
    id: "script:agent-guard-hook",
    repoRel: "guard-scripts/agent-guard-hook.mjs",
    hostPath: path.join(HOME, ".agents", "scripts", "agent-guard-hook.mjs"),
    isHook: false,
  },
  {
    id: "script:workflow-retro",
    repoRel: "guard-scripts/workflow-retro.mjs",
    hostPath: path.join(HOME, ".agents", "scripts", "workflow-retro.mjs"),
    isHook: false,
  },
  {
    id: "hooks:agy",
    repoRel: "hooks/agy-hooks.json",
    hostPath: path.join(HOME, ".gemini", "config", "hooks.json"),
    isHook: true,
  },
  {
    id: "hooks:codex",
    repoRel: "hooks/codex-hooks.json",
    hostPath: path.join(HOME, ".codex", "hooks.json"),
    isHook: true,
  },
];

function parseArgs(argv) {
  const cmd = argv[0] || "";
  const flags = new Set();
  const values = {};
  for (let i = 1; i < argv.length; i++) {
    const token = argv[i];
    if (token === "--branch" && argv[i + 1]) {
      values.branch = argv[++i];
    } else if (token.startsWith("--")) {
      flags.add(token);
    }
  }
  return {
    cmd,
    dryRun: flags.has("--dry-run"),
    asJson: flags.has("--json"),
    repoOnly: flags.has("--repo-only"),
    skipHooks: flags.has("--skip-hooks"),
    onlyHooks: flags.has("--only-hooks"),
    skipNetwork: flags.has("--skip-network"),
    branch: values.branch || null,
  };
}

function tryExec(cmd, args, cwd = REPO_ROOT, timeoutMs = 15000) {
  try {
    const out = execFileSync(cmd, args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: timeoutMs,
    });
    return { ok: true, output: out.trim() };
  } catch (err) {
    return {
      ok: false,
      output: [err.stdout, err.stderr, err.message].filter(Boolean).join(" ").trim().slice(0, 240),
    };
  }
}

function sha256(filePath) {
  if (!fs.existsSync(filePath)) return null;
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function isSameInode(pathA, pathB) {
  if (!fs.existsSync(pathA) || !fs.existsSync(pathB)) return false;
  try {
    const stA = fs.statSync(pathA, { bigint: true });
    const stB = fs.statSync(pathB, { bigint: true });
    return stA.dev === stB.dev && stA.ino === stB.ino && stA.ino !== 0n;
  } catch {
    return false;
  }
}

function listFilesRecursive(rootDir, baseDir = rootDir) {
  if (!fs.existsSync(rootDir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(rootDir, { withFileTypes: true })) {
    if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
    const full = path.join(rootDir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listFilesRecursive(full, baseDir));
    } else if (entry.isFile()) {
      results.push(path.relative(baseDir, full).replace(/\\/g, "/"));
    }
  }
  return results.sort();
}

function resolveHostSkillDir(skillName) {
  // Prefer Magpie's real skill library directory when present, else ~/.agents/skills
  const magpieDir = path.join(HOME, ".config", "magpie", "library", "skills", skillName);
  if (fs.existsSync(path.join(magpieDir, "SKILL.md"))) return magpieDir;
  const agentsDir = path.join(HOME, ".agents", "skills", skillName);
  if (fs.existsSync(path.join(agentsDir, "SKILL.md"))) return agentsDir;
  const agyDir = path.join(HOME, ".gemini", "config", "skills", skillName);
  if (fs.existsSync(path.join(agyDir, "SKILL.md"))) return agyDir;
  return null;
}

/**
 * Bind a repo mirror file -> live host file via hard link (same inode).
 * Never mutates the live host file; only replaces the repo file entry.
 * Git tracks hard-linked regular files as normal 100644 blobs.
 */
function bindRepoFileToHost(hostFile, repoFile, { dryRun, actions }) {
  if (!fs.existsSync(hostFile)) {
    actions.push({ op: "host-missing", repo: repoFile, host: hostFile });
    return { ok: false, reason: "host-missing" };
  }
  if (isSameInode(hostFile, repoFile)) {
    actions.push({ op: "linked-ok", repo: repoFile, host: hostFile });
    return { ok: true, mode: "existing-hardlink" };
  }
  if (dryRun) {
    actions.push({ op: "would-bind-hardlink", repo: repoFile, host: hostFile });
    return { ok: true, mode: "dry-run" };
  }

  fs.mkdirSync(path.dirname(repoFile), { recursive: true });
  if (fs.existsSync(repoFile)) {
    fs.unlinkSync(repoFile);
  }
  try {
    fs.linkSync(hostFile, repoFile);
    actions.push({ op: "bound-hardlink", repo: repoFile, host: hostFile });
    return { ok: true, mode: "hardlink" };
  } catch (err) {
    // Cross-volume fallback: copy bytes into repo mirror and warn user
    fs.copyFileSync(hostFile, repoFile);
    actions.push({ op: "copied-cross-volume", repo: repoFile, host: hostFile, note: err.code || err.message });
    return { ok: true, mode: "copy-fallback" };
  }
}

function scanPublicRepoSafety() {
  const findings = [];
  const secretPatterns = [
    { name: "Private Key Block", re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/ },
    { name: "AWS Access Key", re: /\bAKIA[0-9A-Z]{16}\b/ },
    { name: "GitHub Token", re: /\b(?:ghp_[A-Za-z0-9]{36}|gho_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{40,})\b/ },
    { name: "OpenAI/Anthropic Key", re: /\bsk-(?:ant-api\d+-|proj-)[A-Za-z0-9_-]{20,}\b/ },
    { name: "Live Payment Key", re: /\b(?:sk|rk)_live_[A-Za-z0-9]{16,}\b/ },
    { name: "Google API Key", re: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  ];
  const hardcodedUserPathRe = /(?:[A-Za-z]:[\\/]+Users[\\/]+|\/Users\/)(?!<)[A-Za-z0-9._-]+/g;

  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === ".git" || entry.name === "node_modules") continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.isFile()) continue;
      const rel = path.relative(REPO_ROOT, full).replace(/\\/g, "/");
      const base = path.basename(rel).toLowerCase();
      if (/\.(png|jpg|jpeg|gif|webp|ico|pdf|zip|exe|dll)$/i.test(base)) continue;

      const content = fs.readFileSync(full, "utf8");
      const lines = content.split(/\r?\n/);
      const isGuardRegexSource = base === "agent-guard-hook.mjs" || base === "sync-workflow-repo.mjs";

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!isGuardRegexSource && !/EXAMPLE|DUMMY|PLACEHOLDER|FAKE_KEY|TEST_SECRET/i.test(line)) {
          for (const pat of secretPatterns) {
            if (pat.re.test(line)) {
              findings.push({ file: rel, line: i + 1, issue: `Potential secret (${pat.name})` });
            }
          }
        }
        const pathMatches = line.match(hardcodedUserPathRe);
        if (pathMatches) {
          for (const m of pathMatches) {
            if (!/Users[\\/]+(?:<|your|username|example|user\b)/i.test(m)) {
              findings.push({ file: rel, line: i + 1, issue: `Hardcoded local user path (${m})` });
            }
          }
        }
      }
    }
  }

  walk(REPO_ROOT);
  return findings;
}

function cmdBind(opts) {
  const actions = [];
  const warnings = [];

  // 1. Bind top-level mirrored files (repo -> host live file, never mutating host)
  for (const m of FILE_MAPPINGS) {
    const repoFile = path.join(REPO_ROOT, m.repoRel);
    const res = bindRepoFileToHost(m.hostPath, repoFile, { dryRun: opts.dryRun, actions });
    if (!res.ok && !m.optionalOnHost) {
      warnings.push(`Missing live host file for ${m.id}: ${m.hostPath}`);
    } else if (res.mode === "copy-fallback") {
      warnings.push(`Cross-volume copy fallback used for ${m.id} (put repo on same drive as HOME for live hard links)`);
    }
  }

  // 2. Bind whitelisted custom skill files (repo/skills/<name>/** -> host Magpie/agents skill files)
  for (const skill of CUSTOM_SKILL_WHITELIST) {
    const hostSkillDir = resolveHostSkillDir(skill);
    const repoSkillDir = path.join(REPO_ROOT, "skills", skill);
    if (!hostSkillDir) {
      warnings.push(`Missing live host skill directory for ${skill}`);
      continue;
    }

    const hostFiles = listFilesRecursive(hostSkillDir);
    const repoFilesBefore = listFilesRecursive(repoSkillDir);
    const hostSet = new Set(hostFiles);

    for (const rel of hostFiles) {
      const res = bindRepoFileToHost(path.join(hostSkillDir, rel), path.join(repoSkillDir, rel), {
        dryRun: opts.dryRun,
        actions,
      });
      if (res.mode === "copy-fallback") {
        warnings.push(`Cross-volume copy fallback used for skill:${skill}/${rel}`);
      }
    }

    // Prune stale files in repo skill dir that no longer exist in host skill dir
    for (const rel of repoFilesBefore) {
      if (!hostSet.has(rel)) {
        const stale = path.join(repoSkillDir, rel);
        if (opts.dryRun) {
          actions.push({ op: "would-prune-stale", repo: stale });
        } else {
          fs.unlinkSync(stale);
          actions.push({ op: "pruned-stale", repo: stale });
        }
      }
    }
  }

  const safetyFindings = opts.dryRun ? [] : scanPublicRepoSafety();
  const ok = safetyFindings.length === 0;
  const result = { command: "bind", dryRun: opts.dryRun, ok, actions, warnings, safetyFindings };

  if (opts.asJson) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`# Bind Repo -> Live Host Files ${opts.dryRun ? "(DRY-RUN) " : ""}Summary`);
    for (const a of actions) {
      const repoLabel = a.repo ? path.relative(REPO_ROOT, a.repo) : "";
      console.log(`- [${a.op}] ${repoLabel}${a.host ? ` -> ${a.host}` : ""}`);
    }
    if (warnings.length) {
      console.log("\nWarnings:");
      for (const w of warnings) console.log(`- ${w}`);
    }
    if (safetyFindings.length) {
      console.error("\nSAFETY GATE FAILED:");
      for (const f of safetyFindings) console.error(`- ${f.file}:${f.line} — ${f.issue}`);
    } else if (!opts.dryRun) {
      console.log("\nSafety scan: PASS (0 secrets, 0 hardcoded user paths)");
    }
  }
  if (!ok) process.exit(1);
}

function ensureBranch(branchName, dryRun, actions) {
  if (!branchName) return;
  const cur = tryExec("git", ["rev-parse", "--abbrev-ref", "HEAD"]);
  if (cur.ok && cur.output === branchName) {
    actions.push({ op: "branch-ok", host: branchName });
    return;
  }
  if (dryRun) {
    actions.push({ op: "would-checkout-branch", host: branchName });
    return;
  }
  const exists = tryExec("git", ["rev-parse", "--verify", branchName]);
  const res = exists.ok
    ? tryExec("git", ["checkout", branchName])
    : tryExec("git", ["checkout", "-b", branchName]);
  if (!res.ok) throw new Error(`Failed to switch branch ${branchName}: ${res.output}`);
  actions.push({ op: exists.ok ? "checked-out-branch" : "created-branch", host: branchName });
}

function backupHostFile(hostPath, backupDir) {
  if (!backupDir || !fs.existsSync(hostPath)) return;
  const rel = path.relative(HOME, hostPath);
  const safeRel = rel.startsWith("..") ? path.basename(hostPath) : rel;
  const dst = path.join(backupDir, safeRel);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(hostPath, dst);
}

function seedHostFileFromRepo(repoFile, hostFile, { dryRun, backupDir, actions }) {
  if (!fs.existsSync(repoFile)) return;
  if (isSameInode(hostFile, repoFile)) {
    actions.push({ op: "already-bound", repo: repoFile, host: hostFile });
    return;
  }
  if (dryRun) {
    actions.push({ op: "would-seed-and-bind", repo: repoFile, host: hostFile });
    return;
  }
  if (fs.existsSync(hostFile)) backupHostFile(hostFile, backupDir);
  fs.mkdirSync(path.dirname(hostFile), { recursive: true });
  fs.copyFileSync(repoFile, hostFile);
  actions.push({ op: "seeded-host", repo: repoFile, host: hostFile });
  bindRepoFileToHost(hostFile, repoFile, { dryRun: false, actions });
}

function cmdBootstrap(opts) {
  const actions = [];
  const warnings = [];
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const backupDir = opts.dryRun ? null : path.join(HOME, ".agents", "backups", `workflow-bootstrap-${stamp}`);

  if (opts.branch) {
    ensureBranch(opts.branch, opts.dryRun, actions);
  }

  for (const m of FILE_MAPPINGS) {
    if (opts.onlyHooks && !m.isHook) continue;
    if (opts.skipHooks && m.isHook) continue;
    const repoFile = path.join(REPO_ROOT, m.repoRel);
    if (!fs.existsSync(repoFile)) {
      warnings.push(`Missing repo source: ${m.repoRel}`);
      continue;
    }
    seedHostFileFromRepo(repoFile, m.hostPath, { dryRun: opts.dryRun, backupDir, actions });
  }

  if (!opts.onlyHooks) {
    // Ensure ~/.agents/logs/run-history.jsonl exists without overwriting history
    const runHistoryPath = path.join(HOME, ".agents", "logs", "run-history.jsonl");
    if (!fs.existsSync(runHistoryPath)) {
      if (opts.dryRun) {
        actions.push({ op: "would-create", host: runHistoryPath });
      } else {
        fs.mkdirSync(path.dirname(runHistoryPath), { recursive: true });
        fs.writeFileSync(runHistoryPath, "", "utf8");
        actions.push({ op: "created", host: runHistoryPath });
      }
    }

    // Seed custom skills to host (Magpie library if present, else ~/.agents/skills), then bind repo -> host
    const magpieBase = path.join(HOME, ".config", "magpie", "library", "skills");
    const useMagpie = fs.existsSync(magpieBase);
    for (const skill of CUSTOM_SKILL_WHITELIST) {
      const repoSkillDir = path.join(REPO_ROOT, "skills", skill);
      const hostSkillDir = useMagpie
        ? path.join(magpieBase, skill)
        : path.join(HOME, ".agents", "skills", skill);
      for (const rel of listFilesRecursive(repoSkillDir)) {
        seedHostFileFromRepo(path.join(repoSkillDir, rel), path.join(hostSkillDir, rel), {
          dryRun: opts.dryRun,
          backupDir,
          actions,
        });
      }
    }
  }

  const result = {
    command: "bootstrap",
    dryRun: opts.dryRun,
    backupDir: backupDir && fs.existsSync(backupDir) ? backupDir : null,
    actions,
    warnings,
  };

  if (opts.asJson) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`# Bootstrap New Machine (Seed Host + Bind Repo -> Host) ${opts.dryRun ? "(DRY-RUN) " : ""}Summary`);
    if (result.backupDir) console.log(`Backup directory: ${result.backupDir}`);
    for (const a of actions) {
      const repoLabel = a.repo ? path.relative(REPO_ROOT, a.repo) : "";
      console.log(`- [${a.op}] ${repoLabel ? `${repoLabel} -> ` : ""}${a.host || ""}`);
    }
    if (warnings.length) {
      console.log("\nWarnings:");
      for (const w of warnings) console.log(`- ${w}`);
    }
  }
}

function collectMirrorStatuses() {
  const rows = [];

  for (const m of FILE_MAPPINGS) {
    const repoFile = path.join(REPO_ROOT, m.repoRel);
    rows.push(inspectFilePair(m.id, m.repoRel, repoFile, m.hostPath));
  }

  for (const skill of CUSTOM_SKILL_WHITELIST) {
    const hostSkillDir = resolveHostSkillDir(skill);
    const repoSkillDir = path.join(REPO_ROOT, "skills", skill);
    const repoFiles = listFilesRecursive(repoSkillDir);
    const hostFiles = hostSkillDir ? listFilesRecursive(hostSkillDir) : [];
    const allRels = [...new Set([...repoFiles, ...hostFiles])].sort();
    for (const rel of allRels) {
      rows.push(
        inspectFilePair(
          `skill:${skill}/${rel}`,
          `skills/${skill}/${rel}`,
          path.join(repoSkillDir, rel),
          hostSkillDir ? path.join(hostSkillDir, rel) : path.join(HOME, ".config", "magpie", "library", "skills", skill, rel)
        )
      );
    }
  }
  return rows;
}

function inspectFilePair(id, repoRel, repoFile, hostFile) {
  let state = "MISSING";
  let detail = "";
  if (!fs.existsSync(repoFile)) {
    state = "REPO_MISSING";
    detail = `repo missing: ${repoRel}`;
  } else if (!fs.existsSync(hostFile)) {
    state = "HOST_MISSING";
    detail = `host missing: ${hostFile}`;
  } else if (isSameInode(hostFile, repoFile)) {
    state = "LINKED";
    detail = `same-inode live mirror (${sha256(hostFile).slice(0, 12)})`;
  } else {
    const sameBytes = sha256(repoFile) === sha256(hostFile);
    state = sameBytes ? "UNLINKED_SAME_BYTES" : "DRIFTED";
    detail = sameBytes
      ? "separate inode (same content; run `bind` to re-attach live hardlink)"
      : "separate inode with content drift (run `bind` to mirror live host file)";
  }
  return { id, state, detail, repoRel, hostPath: hostFile };
}

function cmdStatus(opts) {
  const branch = tryExec("git", ["rev-parse", "--abbrev-ref", "HEAD"]);
  const rows = collectMirrorStatuses();
  const linked = rows.filter((r) => r.state === "LINKED").length;
  const result = {
    command: "status",
    branch: branch.ok ? branch.output : "unknown",
    linked,
    total: rows.length,
    mirrors: rows,
  };
  if (opts.asJson) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`# Host-Primary Mirror Status (branch: ${result.branch}, linked: ${linked}/${rows.length})`);
    for (const r of rows) {
      console.log(`- [${r.state}] ${r.id}: ${r.detail}`);
    }
  }
}

function cmdVerify(opts) {
  const checks = [];
  const add = (name, status, detail) => checks.push({ name, status, detail });

  const requiredRepoFiles = [
    "README.md",
    "AGENTS.md",
    "docs/01-workflow-and-stack.md",
    "docs/02-config-and-asset-inventory.md",
    "docs/03-bootstrap-blueprint.md",
    "docs/04-new-machine-checklist.md",
    "instructions/shared.md",
    "instructions/GEMINI.md",
    "instructions/codex-AGENTS.md",
    "instructions/CLAUDE.md",
    "guard-scripts/agent-guard-hook.mjs",
    "guard-scripts/workflow-retro.mjs",
    "hooks/agy-hooks.json",
    "hooks/codex-hooks.json",
    "profiles/paseo-profiles.json",
    "skills/external-skills.json",
    "skills/agent-ready-codebase/SKILL.md",
    "skills/align-first/SKILL.md",
    "skills/clean-slop/SKILL.md",
    "skills/evaluate-oss/SKILL.md",
    "skills/evaluate-oss/scripts/score-repo.mjs",
  ];
  const missingRepoFiles = requiredRepoFiles.filter((f) => !fs.existsSync(path.join(REPO_ROOT, f)));
  add(
    "repo-structure",
    missingRepoFiles.length === 0 ? "PASS" : "FAIL",
    missingRepoFiles.length === 0 ? `All ${requiredRepoFiles.length} required files present` : `Missing: ${missingRepoFiles.join(", ")}`
  );

  const safetyFindings = scanPublicRepoSafety();
  add(
    "public-safety-scan",
    safetyFindings.length === 0 ? "PASS" : "FAIL",
    safetyFindings.length === 0
      ? "0 secrets, 0 hardcoded local user paths"
      : safetyFindings.map((f) => `${f.file}:${f.line} ${f.issue}`).join("; ")
  );

  if (!opts.repoOnly) {
    for (const [label, cmd, args, required] of [
      ["cli:node", "node", ["-v"], true],
      ["cli:git", "git", ["--version"], true],
      ["cli:gh", "gh", ["--version"], true],
      ["cli:agy", "agy", ["--version"], false],
      ["cli:codex", "codex", ["--version"], false],
    ]) {
      const r = tryExec(cmd, args, REPO_ROOT, 5000);
      add(label, r.ok ? "PASS" : required ? "FAIL" : "WARN", r.ok ? r.output.split(/\r?\n/)[0] : "Not found in PATH");
    }

    const ghAuth = tryExec("gh", ["auth", "status"], REPO_ROOT, 8000);
    add("gh-auth", ghAuth.ok ? "PASS" : "WARN", ghAuth.ok ? "Authenticated" : "Run `gh auth login`");

    for (const row of collectMirrorStatuses()) {
      const status = row.state === "LINKED" ? "PASS" : row.state === "UNLINKED_SAME_BYTES" ? "WARN" : "FAIL";
      add(`mirror:${row.id}`, status, `${row.state} — ${row.detail}`);
    }

    const retroScript = path.join(HOME, ".agents", "scripts", "workflow-retro.mjs");
    if (fs.existsSync(retroScript)) {
      const r = tryExec("node", [retroScript, "report"], REPO_ROOT, 10000);
      add("smoke:workflow-retro", r.ok ? "PASS" : "FAIL", r.ok ? "Report generated (exit 0)" : r.output);
    }

    if (!opts.skipNetwork) {
      const hostEvalDir = resolveHostSkillDir("evaluate-oss");
      const scoreScript = hostEvalDir ? path.join(hostEvalDir, "scripts", "score-repo.mjs") : null;
      if (scoreScript && fs.existsSync(scoreScript)) {
        const r = tryExec("node", [scoreScript, "anilbeesetti/nextplayer", "--json"], REPO_ROOT, 20000);
        if (r.ok) {
          try {
            const parsed = JSON.parse(r.output)?.[0];
            add(
              "smoke:evaluate-oss",
              parsed && typeof parsed.openssf_criticality_score === "number" ? "PASS" : "FAIL",
              parsed ? `score=${parsed.openssf_criticality_score}, ext_pr=${parsed.external_prs_1y?.external_pr_contributors_1y}` : "Invalid JSON"
            );
          } catch {
            add("smoke:evaluate-oss", "FAIL", "Non-JSON output");
          }
        } else {
          add("smoke:evaluate-oss", "WARN", r.output);
        }
      }
    }
  }

  const failed = checks.filter((c) => c.status === "FAIL");
  const warned = checks.filter((c) => c.status === "WARN");
  const ok = failed.length === 0;
  const result = { command: "verify", ok, failed: failed.length, warned: warned.length, checks };

  if (opts.asJson) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`# Verify Summary (PASS=${checks.length - failed.length - warned.length}, WARN=${warned.length}, FAIL=${failed.length})`);
    for (const c of checks) console.log(`- [${c.status}] ${c.name}: ${c.detail}`);
  }
  if (!ok) process.exit(1);
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.cmd === "bind") return cmdBind(opts);
  if (opts.cmd === "bootstrap") return cmdBootstrap(opts);
  if (opts.cmd === "status") return cmdStatus(opts);
  if (opts.cmd === "verify") return cmdVerify(opts);
  console.error("Usage: node scripts/sync-workflow-repo.mjs <bind|bootstrap|status|verify> [--branch <name>] [--dry-run] [--repo-only] [--skip-hooks] [--only-hooks] [--skip-network] [--json]");
  process.exit(1);
}

main();
