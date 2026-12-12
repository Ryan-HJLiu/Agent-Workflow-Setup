#!/usr/bin/env node
/**
 * Agent-Workflow-Setup Single-Source-of-Truth Link & Sync Tool (Zero Dependencies)
 *
 * Commands (designed for AI Agents):
 *   node scripts/sync-workflow-repo.mjs adopt   [--dry-run] [--skip-hooks] [--json]
 *   node scripts/sync-workflow-repo.mjs link    [--dry-run] [--branch <name>] [--skip-hooks] [--only-hooks] [--json]
 *   node scripts/sync-workflow-repo.mjs status  [--json]
 *   node scripts/sync-workflow-repo.mjs verify  [--repo-only] [--skip-network] [--json]
 *
 * Linking strategy (Single Source of Truth, zero drift):
 *   - Directories (skills): Windows NTFS Junction (no admin required) / POSIX symlink.
 *   - Files (scripts, instructions, hooks): POSIX symlink; on Windows tries file symlink first,
 *     then falls back to NTFS hard link (same volume, no admin required, identical inode).
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");
const HOME = os.homedir();

const MAGPIE_BEGIN_RE = /<!--\s*magpie:begin\b[^>]*-->/;
const MAGPIE_END_RE = /<!--\s*magpie:end\s*-->/;
const CUSTOM_SKILL_WHITELIST = ["clean-slop", "evaluate-oss"];

const FILE_BINDINGS = [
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

function extractMagpieShared(content) {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const beginIdx = lines.findIndex((l) => MAGPIE_BEGIN_RE.test(l));
  const endIdx = lines.findIndex((l, idx) => idx > beginIdx && MAGPIE_END_RE.test(l));
  if (beginIdx === -1 || endIdx === -1) return null;
  return lines.slice(beginIdx + 1, endIdx).join("\n").trim() + "\n";
}

function isSameFileEntity(pathA, pathB) {
  if (!fs.existsSync(pathA) || !fs.existsSync(pathB)) return false;
  try {
    const realA = fs.realpathSync.native(pathA);
    const realB = fs.realpathSync.native(pathB);
    if (realA.toLowerCase() === realB.toLowerCase()) return true;
    const stA = fs.statSync(pathA, { bigint: true });
    const stB = fs.statSync(pathB, { bigint: true });
    return stA.dev === stB.dev && stA.ino === stB.ino && stA.ino !== 0n;
  } catch {
    return false;
  }
}

function isDirLinkedTo(linkPath, targetDir) {
  if (!fs.existsSync(linkPath) || !fs.existsSync(targetDir)) return false;
  try {
    const realLink = fs.realpathSync.native(linkPath);
    const realTarget = fs.realpathSync.native(targetDir);
    return realLink.toLowerCase() === realTarget.toLowerCase();
  } catch {
    return false;
  }
}

function backupFile(targetPath, backupDir) {
  if (!backupDir || !fs.existsSync(targetPath)) return;
  const rel = path.relative(HOME, targetPath);
  const safeRel = rel.startsWith("..") ? path.basename(targetPath) : rel;
  const dst = path.join(backupDir, safeRel);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(targetPath, dst);
}

function createFileLink(repoFile, hostFile, { dryRun, backupDir, actions }) {
  if (isSameFileEntity(repoFile, hostFile)) {
    actions.push({ op: "linked-ok", link: hostFile, target: repoFile });
    return { ok: true, mode: "existing" };
  }
  if (dryRun) {
    actions.push({ op: "would-link-file", link: hostFile, target: repoFile });
    return { ok: true, mode: "dry-run" };
  }

  fs.mkdirSync(path.dirname(hostFile), { recursive: true });
  if (fs.existsSync(hostFile) || isBrokenLink(hostFile)) {
    if (fs.existsSync(hostFile)) backupFile(hostFile, backupDir);
    fs.unlinkSync(hostFile);
  }

  // Prefer symlink; on Windows without Developer Mode, fall back to NTFS hard link (same inode, zero admin)
  try {
    fs.symlinkSync(repoFile, hostFile, "file");
    actions.push({ op: "symlinked-file", link: hostFile, target: repoFile });
    return { ok: true, mode: "symlink" };
  } catch {
    try {
      fs.linkSync(repoFile, hostFile);
      actions.push({ op: "hardlinked-file", link: hostFile, target: repoFile });
      return { ok: true, mode: "hardlink" };
    } catch (err) {
      actions.push({ op: "link-failed", link: hostFile, target: repoFile, error: err.message });
      return { ok: false, error: err.message };
    }
  }
}

function isBrokenLink(p) {
  try {
    fs.lstatSync(p);
    return !fs.existsSync(p);
  } catch {
    return false;
  }
}

function createDirLink(repoDir, hostLink, { dryRun, actions }) {
  if (isDirLinkedTo(hostLink, repoDir)) {
    actions.push({ op: "dir-linked-ok", link: hostLink, target: repoDir });
    return { ok: true };
  }
  if (dryRun) {
    actions.push({ op: "would-link-dir", link: hostLink, target: repoDir });
    return { ok: true };
  }

  fs.mkdirSync(path.dirname(hostLink), { recursive: true });
  if (fs.existsSync(hostLink) || isBrokenLink(hostLink)) {
    const lst = fs.lstatSync(hostLink);
    if (lst.isSymbolicLink()) {
      fs.rmSync(hostLink, { recursive: false, force: true });
    } else {
      fs.rmSync(hostLink, { recursive: true, force: true });
    }
  }

  const linkType = process.platform === "win32" ? "junction" : "dir";
  fs.symlinkSync(repoDir, hostLink, linkType);
  actions.push({ op: `linked-dir(${linkType})`, link: hostLink, target: repoDir });
  return { ok: true };
}

function copyDirToRepo(srcDir, repoDir, { dryRun, actions }) {
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
    const src = path.join(srcDir, entry.name);
    const dst = path.join(repoDir, entry.name);
    if (entry.isDirectory()) {
      copyDirToRepo(src, dst, { dryRun, actions });
    } else if (entry.isFile()) {
      const content = fs.readFileSync(src, "utf8").replace(/\r\n/g, "\n");
      if (fs.existsSync(dst) && fs.readFileSync(dst, "utf8").replace(/\r\n/g, "\n") === content) {
        actions.push({ op: "unchanged", path: dst });
        continue;
      }
      if (dryRun) {
        actions.push({ op: "would-write", path: dst });
      } else {
        fs.mkdirSync(path.dirname(dst), { recursive: true });
        fs.writeFileSync(dst, content, "utf8");
        actions.push({ op: "seeded-repo", path: dst });
      }
    }
  }
}

function resolveSkillSourceOnHost(skillName) {
  const candidates = [
    path.join(HOME, ".config", "magpie", "library", "skills", skillName),
    path.join(HOME, ".agents", "skills", skillName),
    path.join(HOME, ".gemini", "config", "skills", skillName),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "SKILL.md"))) return dir;
  }
  return null;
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

function cmdAdopt(opts) {
  const actions = [];
  const warnings = [];
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const backupDir = opts.dryRun ? null : path.join(HOME, ".agents", "backups", `workflow-adopt-${stamp}`);

  let sharedExtracted = null;

  for (const b of FILE_BINDINGS) {
    const repoFile = path.join(REPO_ROOT, b.repoRel);
    if (!fs.existsSync(b.hostPath)) {
      warnings.push(`Missing host file: ${b.hostPath}`);
      continue;
    }

    const hostContent = fs.readFileSync(b.hostPath, "utf8").replace(/\r\n/g, "\n");
    if ((b.id === "inst:agy-gemini" || b.id === "inst:codex-agents") && !sharedExtracted) {
      sharedExtracted = extractMagpieShared(hostContent);
    }

    // Seed repo file if not yet identical / not yet same entity
    if (!isSameFileEntity(repoFile, b.hostPath)) {
      if (opts.dryRun) {
        actions.push({ op: "would-seed-repo", path: repoFile });
      } else {
        fs.mkdirSync(path.dirname(repoFile), { recursive: true });
        fs.writeFileSync(repoFile, hostContent, "utf8");
        actions.push({ op: "seeded-repo", path: repoFile });
      }
    }

    // Convert host path into a live link pointing to repo file (Single Source of Truth)
    if (b.isHook && opts.skipHooks) {
      warnings.push(`Skipped live-linking protected hook ${b.hostPath} (--skip-hooks); run \`link --only-hooks\` in an interactive terminal to bind same inode.`);
      continue;
    }
    const res = createFileLink(repoFile, b.hostPath, { dryRun: opts.dryRun, backupDir, actions });
    if (!res.ok) warnings.push(`Could not link ${b.hostPath}: ${res.error}`);
  }

  if (sharedExtracted) {
    const sharedFile = path.join(REPO_ROOT, "instructions", "shared.md");
    if (opts.dryRun) {
      actions.push({ op: "would-write", path: sharedFile });
    } else {
      fs.mkdirSync(path.dirname(sharedFile), { recursive: true });
      fs.writeFileSync(sharedFile, sharedExtracted, "utf8");
      actions.push({ op: "seeded-shared", path: sharedFile });
    }
  }

  // Seed whitelisted custom skills into repo & link ~/.claude/skills/* directly to repo
  for (const skill of CUSTOM_SKILL_WHITELIST) {
    const hostSkillDir = resolveSkillSourceOnHost(skill);
    const repoSkillDir = path.join(REPO_ROOT, "skills", skill);
    if (!hostSkillDir) {
      warnings.push(`Missing host skill: ${skill}`);
      continue;
    }
    if (!isDirLinkedTo(hostSkillDir, repoSkillDir)) {
      copyDirToRepo(hostSkillDir, repoSkillDir, { dryRun: opts.dryRun, actions });
    }
    // Bind ~/.claude/skills/<skill> directly to repo skill directory (zero drift)
    const claudeLink = path.join(HOME, ".claude", "skills", skill);
    if (fs.existsSync(path.join(HOME, ".claude", "skills"))) {
      createDirLink(repoSkillDir, claudeLink, { dryRun: opts.dryRun, actions });
    }
  }

  const safetyFindings = opts.dryRun ? [] : scanPublicRepoSafety();
  const ok = safetyFindings.length === 0;
  const result = { command: "adopt", dryRun: opts.dryRun, ok, backupDir: backupDir && fs.existsSync(backupDir) ? backupDir : null, actions, warnings, safetyFindings };

  if (opts.asJson) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`# Adopt ${opts.dryRun ? "(DRY-RUN) " : ""}Summary`);
    for (const a of actions) {
      console.log(`- [${a.op}] ${a.link || a.path}${a.target ? ` -> ${a.target}` : ""}`);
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
    actions.push({ op: "branch-ok", path: branchName });
    return;
  }
  if (dryRun) {
    actions.push({ op: "would-checkout-branch", path: branchName });
    return;
  }
  const exists = tryExec("git", ["rev-parse", "--verify", branchName]);
  const res = exists.ok
    ? tryExec("git", ["checkout", branchName])
    : tryExec("git", ["checkout", "-b", branchName]);
  if (!res.ok) throw new Error(`Failed to switch branch ${branchName}: ${res.output}`);
  actions.push({ op: exists.ok ? "checked-out-branch" : "created-branch", path: branchName });
}

function cmdLink(opts) {
  const actions = [];
  const warnings = [];
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const backupDir = opts.dryRun ? null : path.join(HOME, ".agents", "backups", `workflow-link-${stamp}`);

  if (opts.branch) {
    ensureBranch(opts.branch, opts.dryRun, actions);
  }

  for (const b of FILE_BINDINGS) {
    if (opts.onlyHooks && !b.isHook) continue;
    if (opts.skipHooks && b.isHook) continue;
    const repoFile = path.join(REPO_ROOT, b.repoRel);
    if (!fs.existsSync(repoFile)) {
      warnings.push(`Missing repo file: ${repoFile}`);
      continue;
    }
    const res = createFileLink(repoFile, b.hostPath, { dryRun: opts.dryRun, backupDir, actions });
    if (!res.ok) warnings.push(`Failed to link ${b.hostPath}: ${res.error}`);
  }

  if (!opts.onlyHooks) {
    // Ensure ~/.agents/logs/run-history.jsonl baseline exists without overwriting
    const runHistoryPath = path.join(HOME, ".agents", "logs", "run-history.jsonl");
    if (!fs.existsSync(runHistoryPath)) {
      if (opts.dryRun) {
        actions.push({ op: "would-create", path: runHistoryPath });
      } else {
        fs.mkdirSync(path.dirname(runHistoryPath), { recursive: true });
        fs.writeFileSync(runHistoryPath, "", "utf8");
        actions.push({ op: "created", path: runHistoryPath });
      }
    }

    // Link custom skills as live directory junctions/symlinks into ~/.agents/skills and ~/.claude/skills
    // (Do NOT directly touch ~/.config/magpie/library/skills; import from repo in Magpie UI to avoid Magpie reconciliation conflict)
    for (const skill of CUSTOM_SKILL_WHITELIST) {
      const repoSkillDir = path.join(REPO_ROOT, "skills", skill);
      if (!fs.existsSync(repoSkillDir)) continue;
      createDirLink(repoSkillDir, path.join(HOME, ".agents", "skills", skill), { dryRun: opts.dryRun, actions });
      createDirLink(repoSkillDir, path.join(HOME, ".claude", "skills", skill), { dryRun: opts.dryRun, actions });
    }
  }

  const result = {
    command: "link",
    dryRun: opts.dryRun,
    backupDir: backupDir && fs.existsSync(backupDir) ? backupDir : null,
    actions,
    warnings,
  };

  if (opts.asJson) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`# Link ${opts.dryRun ? "(DRY-RUN) " : ""}Summary`);
    if (result.backupDir) console.log(`Backup directory: ${result.backupDir}`);
    for (const a of actions) {
      console.log(`- [${a.op}] ${a.link || a.path}${a.target ? ` -> ${a.target}` : ""}`);
    }
    if (warnings.length) {
      console.log("\nWarnings:");
      for (const w of warnings) console.log(`- ${w}`);
    }
  }
}

function getBindingStatuses() {
  const rows = [];
  for (const b of FILE_BINDINGS) {
    const repoFile = path.join(REPO_ROOT, b.repoRel);
    let state = "MISSING";
    let detail = "";
    if (!fs.existsSync(repoFile)) {
      state = "REPO_MISSING";
      detail = repoFile;
    } else if (!fs.existsSync(b.hostPath)) {
      state = "HOST_MISSING";
      detail = b.hostPath;
    } else if (isSameFileEntity(repoFile, b.hostPath)) {
      const lst = fs.lstatSync(b.hostPath);
      state = "LINKED";
      detail = lst.isSymbolicLink() ? "symlink (live)" : "hardlink/same-inode (live)";
    } else {
      const sameBytes = fs.readFileSync(repoFile, "utf8") === fs.readFileSync(b.hostPath, "utf8");
      state = sameBytes ? "COPY_IN_SYNC" : "DRIFTED_COPY";
      detail = sameBytes ? "separate file (identical bytes; re-run link to restore same inode)" : "separate file with content drift";
    }
    rows.push({ id: b.id, state, detail, repoRel: b.repoRel, hostPath: b.hostPath });
  }

  for (const skill of CUSTOM_SKILL_WHITELIST) {
    const repoDir = path.join(REPO_ROOT, "skills", skill);
    const claudeDir = path.join(HOME, ".claude", "skills", skill);
    const agentsDir = path.join(HOME, ".agents", "skills", skill);
    const magpieDir = path.join(HOME, ".config", "magpie", "library", "skills", skill);
    const linked = isDirLinkedTo(claudeDir, repoDir) || isDirLinkedTo(agentsDir, repoDir) || isDirLinkedTo(magpieDir, repoDir);
    rows.push({
      id: `skill:${skill}`,
      state: linked ? "LINKED" : fs.existsSync(magpieDir) ? "MAGPIE_MANAGED" : "UNLINKED",
      detail: linked
        ? `live link active (claude=${isDirLinkedTo(claudeDir, repoDir)}, agents=${isDirLinkedTo(agentsDir, repoDir)}, magpie=${isDirLinkedTo(magpieDir, repoDir)})`
        : fs.existsSync(magpieDir)
          ? "currently copied inside Magpie library (re-import from repo folder in Magpie for live link)"
          : "not linked on host",
      repoRel: `skills/${skill}`,
      hostPath: magpieDir,
    });
  }
  return rows;
}

function cmdStatus(opts) {
  const branch = tryExec("git", ["rev-parse", "--abbrev-ref", "HEAD"]);
  const rows = getBindingStatuses();
  const result = { command: "status", branch: branch.ok ? branch.output : "unknown", bindings: rows };
  if (opts.asJson) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`# Single-Source-of-Truth Link Status (branch: ${result.branch})`);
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

    for (const row of getBindingStatuses()) {
      const status =
        row.state === "LINKED"
          ? "PASS"
          : row.state === "COPY_IN_SYNC" || row.state === "MAGPIE_MANAGED"
            ? "WARN"
            : "FAIL";
      add(`binding:${row.id}`, status, `${row.state} — ${row.detail}`);
    }

    const retroScript = path.join(HOME, ".agents", "scripts", "workflow-retro.mjs");
    if (fs.existsSync(retroScript)) {
      const r = tryExec("node", [retroScript, "report"], REPO_ROOT, 10000);
      add("smoke:workflow-retro", r.ok ? "PASS" : "FAIL", r.ok ? "Report generated (exit 0)" : r.output);
    }

    if (!opts.skipNetwork) {
      const scoreScript = path.join(REPO_ROOT, "skills", "evaluate-oss", "scripts", "score-repo.mjs");
      if (fs.existsSync(scoreScript)) {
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
  if (opts.cmd === "adopt") return cmdAdopt(opts);
  if (opts.cmd === "link") return cmdLink(opts);
  if (opts.cmd === "status") return cmdStatus(opts);
  if (opts.cmd === "verify") return cmdVerify(opts);
  console.error("Usage: node scripts/sync-workflow-repo.mjs <adopt|link|status|verify> [--dry-run] [--branch <name>] [--repo-only] [--skip-hooks] [--only-hooks] [--skip-network] [--json]");
  process.exit(1);
}

main();
