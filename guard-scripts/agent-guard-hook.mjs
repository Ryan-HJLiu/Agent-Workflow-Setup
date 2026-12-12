#!/usr/bin/env node
/**
 * Unified Deterministic Guard & Linter Hook for Codex and Google Antigravity (AGY).
 * Usage: node agent-guard-hook.mjs <codex|agy> <pre|post|stop>
 *
 * Guarantees:
 * - Always exits 0 (uses explicit JSON contracts; avoids Windows exit-code-2 traps & AGY fail-open).
 * - PreToolUse: Hard-blocks destructive git/rm commands, nested git worktrees inside Paseo/linked
 *   worktrees, and edits to sensitive credentials / hook configs.
 * - PostToolUse: Silently runs fast deterministic formatting (Biome / ESLint / Ruff / gofmt) on
 *   changed files when the repo configures them. Zero token noise.
 * - Stop: Runs deterministic check gate on changed files; blocks turn completion only on unfixable
 *   lint/format errors, with strict infinite-loop guards (stop_hook_active / continuationActive).
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const [runtime = "", phase = ""] = process.argv.slice(2);
const AUDIT_LOG = path.join(os.homedir(), ".agents", "logs", "hook-audit.jsonl");

function readStdinJson() {
  try {
    const raw = fs.readFileSync(0, "utf8").trim();
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function appendAudit(entry) {
  try {
    fs.mkdirSync(path.dirname(AUDIT_LOG), { recursive: true });
    fs.appendFileSync(
      AUDIT_LOG,
      JSON.stringify({ ts: new Date().toISOString(), runtime, phase, ...entry }) + "\n",
      "utf8"
    );
  } catch {
    // Never break the hook on audit logging failures
  }
}

function emitAllow(agyPreDecision = "allow", agyPreReason = "") {
  if (runtime === "agy") {
    if (phase === "pre") {
      const out = { decision: agyPreDecision };
      if (agyPreReason) out.reason = agyPreReason;
      process.stdout.write(JSON.stringify(out) + "\n");
    } else {
      process.stdout.write("{}\n");
    }
  }
  process.exit(0);
}

function emitPreDeny(rule, reason, details = {}) {
  appendAudit({ action: "deny", rule, reason, ...details });
  if (runtime === "codex") {
    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason: `[Hook Guard: ${rule}] ${reason}`,
        },
      }) + "\n"
    );
  } else if (runtime === "agy") {
    process.stdout.write(
      JSON.stringify({
        decision: "deny",
        reason: `[Hook Guard: ${rule}] ${reason}`,
      }) + "\n"
    );
  }
  process.exit(0);
}

function emitStopBlock(reason, details = {}) {
  appendAudit({ action: "stop_block", reason: reason.slice(0, 500), ...details });
  if (runtime === "codex") {
    process.stdout.write(JSON.stringify({ decision: "block", reason }) + "\n");
  } else if (runtime === "agy") {
    process.stdout.write(JSON.stringify({ decision: "continue", reason }) + "\n");
  }
  process.exit(0);
}

function parseToolContext(payload) {
  const cwd = payload.cwd || (Array.isArray(payload.workspacePaths) && payload.workspacePaths[0]) || process.cwd();
  const toolName = String(payload.toolCall?.name || payload.tool_name || payload.toolName || "");
  let args = payload.toolCall?.args ?? payload.tool_input ?? payload.toolInput ?? {};
  if (typeof args === "string") {
    try {
      args = JSON.parse(args);
    } catch {
      args = { raw: args };
    }
  }
  const command = String(args.CommandLine || args.command || args.cmd || "");
  const filePaths = [];
  for (const key of ["Path", "path", "file_path", "filePath", "target_file", "TargetFile"]) {
    if (typeof args[key] === "string" && args[key].trim()) {
      filePaths.push(args[key].trim());
    }
  }
  // Extract file paths from apply_patch payload if present
  const patchText = String(args.patch || args.input || args.raw || "");
  if (patchText.includes("*** ")) {
    const re = /^\*\*\*\s+(?:Add|Update|Delete)\s+File:\s+(.+)$/gm;
    let m;
    while ((m = re.exec(patchText)) !== null) {
      if (m[1]?.trim()) filePaths.push(m[1].trim());
    }
  }
  return { cwd, toolName, args, command, filePaths };
}

function findGitRoot(startDir) {
  let cur = path.resolve(startDir);
  while (true) {
    const gitMarker = path.join(cur, ".git");
    if (fs.existsSync(gitMarker)) {
      let isLinkedWorktree = false;
      try {
        isLinkedWorktree = fs.statSync(gitMarker).isFile();
      } catch {
        isLinkedWorktree = false;
      }
      return { root: cur, isLinkedWorktree };
    }
    const parent = path.dirname(cur);
    if (parent === cur) return null;
    cur = parent;
  }
}

function isSensitiveFile(filePath) {
  const norm = filePath.replace(/\\/g, "/").toLowerCase();
  const base = path.basename(norm);

  // Allow safe env templates
  if (/^\.env\.(example|sample|template|dist)$/.test(base)) return false;

  if (base === ".env" || base.startsWith(".env.")) return "Sensitive environment file (.env)";
  if (/\.(pem|key|p12|pfx)$/.test(base) || base === "id_rsa" || base === "id_ed25519") {
    return "Private key / certificate file";
  }
  if (norm.endsWith("/.codex/auth.json") || norm.endsWith("/.codex/config.toml") || norm.endsWith("/.codex/hooks.json")) {
    return "Protected Codex system config / hook file";
  }
  if (norm.endsWith("/.paseo/config.json")) {
    return "Protected Paseo daemon config file";
  }
  if (norm.endsWith("/.gemini/config/hooks.json") || norm.endsWith("/.gemini/config/pstack-models.md")) {
    return "Protected Antigravity hook / model sheet";
  }
  return null;
}

function isPathInsideAnyRoot(targetPath, roots) {
  const resolvedTarget = path.resolve(targetPath).toLowerCase();
  for (const r of roots) {
    if (!r) continue;
    const resolvedRoot = path.resolve(r).toLowerCase();
    if (resolvedTarget === resolvedRoot || resolvedTarget.startsWith(resolvedRoot + path.sep)) {
      return true;
    }
  }
  return false;
}

function checkPreToolUse(payload) {
  const { cwd, toolName, command, filePaths } = parseToolContext(payload);
  const lowerTool = toolName.toLowerCase();
  const allowedRoots = [cwd, ...(Array.isArray(payload.workspacePaths) ? payload.workspacePaths : [])];
  let outsideWorkspaceWrite = null;

  // 1. File-write / patch tool checks
  const isWriteTool = /write|edit|patch|delete|remove/.test(lowerTool);
  if (isWriteTool && filePaths.length > 0) {
    for (const fp of filePaths) {
      const resolved = path.isAbsolute(fp) ? fp : path.resolve(cwd, fp);
      const reason = isSensitiveFile(resolved);
      if (reason) {
        emitPreDeny("sensitive-file-write", `Blocked modifying protected path (${fp}): ${reason}`, {
          cwd,
          toolName,
          target: fp,
        });
      }
      if (runtime === "agy" && !isPathInsideAnyRoot(resolved, allowedRoots)) {
        outsideWorkspaceWrite = fp;
      }
    }
  }

  // 2. Shell command checks
  const isShellTool = /run_command|bash|shell|exec/.test(lowerTool) || Boolean(command);
  if (isShellTool && command) {
    // 2a. Destructive git force-push (allow --force-with-lease on non-main branches)
    const hasPlainForce =
      /\bgit\s+(?:-[^\s]+\s+)*push\b/.test(command) &&
      (/(?:^|\s)(?:-f|--force)(?=\s|$)/.test(command) && !/--force-with-lease\b/.test(command));
    if (hasPlainForce) {
      emitPreDeny(
        "git-force-push",
        "Blocked `git push --force` / `-f`. Use `--force-with-lease` on a feature branch only if explicitly requested.",
        { cwd, toolName, command: command.slice(0, 200) }
      );
    }

    // 2b. Direct push to main/master
    if (/\bgit\s+(?:-[^\s]+\s+)*push\b[^\r\n]*\b(main|master)\b/.test(command)) {
      emitPreDeny(
        "git-push-main",
        "Blocked pushing directly to `main`/`master`. Push to a feature branch and open a PR instead.",
        { cwd, toolName, command: command.slice(0, 200) }
      );
    }

    // 2b-2. Human Gate #3: Never auto-merge PRs (Codex hard-denied; AGY forced to ask user)
    if (/\b(?:gh|origin)\s+pr\s+merge\b|\bglab\s+mr\s+merge\b/.test(command)) {
      const msg =
        "Human Gate #3: automated PR merge is restricted. Deliver a verified merge-ready PR and let the human approve the final merge.";
      if (runtime === "agy") {
        appendAudit({ action: "ask", rule: "human-gate-no-auto-merge", reason: msg, cwd, toolName, command: command.slice(0, 200) });
        emitAllow("ask", `[Hook Guard: human-gate-no-auto-merge] ${msg}`);
      }
      emitPreDeny("human-gate-no-auto-merge", msg, { cwd, toolName, command: command.slice(0, 200) });
    }

    // 2b-3. Production credential guard in shell commands
    if (/\b(?:sk|rk)_live_[A-Za-z0-9]{16,}\b/.test(command) && !/EXAMPLE|DUMMY|PLACEHOLDER|FAKE_KEY|TEST_SECRET/i.test(command)) {
      emitPreDeny(
        "prod-secret-in-command",
        "Blocked live production credential pattern (`sk_live_` / `rk_live_`) in shell command. Sandboxes must never use production credentials.",
        { cwd, toolName }
      );
    }

    // 2c. git reset --hard / git clean -f*d / -f*x
    if (/\bgit\s+(?:-[^\s]+\s+)*reset\s+--hard\b/.test(command)) {
      emitPreDeny(
        "git-reset-hard",
        "Blocked `git reset --hard` to prevent irreversible loss of uncommitted work.",
        { cwd, toolName, command: command.slice(0, 200) }
      );
    }
    if (/\bgit\s+(?:-[^\s]+\s+)*clean\b[^\r\n]*-(?:[a-z]*f[a-z]*[dx]|[a-z]*[dx][a-z]*f)/i.test(command)) {
      emitPreDeny(
        "git-clean-destructive",
        "Blocked destructive `git clean` with `-f` and `-d`/`-x`.",
        { cwd, toolName, command: command.slice(0, 200) }
      );
    }

    // 2d. Nested `git worktree add` inside a Paseo-managed or linked worktree
    if (/\bgit\s+(?:-[^\s]+\s+)*worktree\s+add\b/.test(command)) {
      const gitInfo = findGitRoot(cwd);
      const inPaseoWorktree = /[\\/]\.paseo[\\/]worktrees(?:[\\/]|$)/i.test(cwd);
      if (inPaseoWorktree || gitInfo?.isLinkedWorktree) {
        emitPreDeny(
          "nested-git-worktree",
          "Blocked nested `git worktree add` inside an already-managed worktree. Work directly in the assigned Paseo workspace.",
          { cwd, toolName, command: command.slice(0, 200) }
        );
      }
    }

    // 2e. Catastrophic rm / Remove-Item targeting root or home
    const catastrophicRm =
      /\brm\s+-[a-z]*r[a-z]*f[a-z]*\s+(?:\/|~|\$HOME|%USERPROFILE%|\.\.)(?:\s|$|\/)/i.test(command) ||
      /\brm\s+-[a-z]*f[a-z]*r[a-z]*\s+(?:\/|~|\$HOME|%USERPROFILE%|\.\.)(?:\s|$|\/)/i.test(command) ||
      /\bRemove-Item\b[^\r\n]*-Recurse[^\r\n]*(?:["']?(?:[A-Za-z]:\\|\/|~|\$HOME|%USERPROFILE%)["']?(?:\s|$))/i.test(
        command
      );
    if (catastrophicRm) {
      emitPreDeny(
        "catastrophic-delete",
        "Blocked recursive forced deletion targeting root, home directory, or parent path.",
        { cwd, toolName, command: command.slice(0, 200) }
      );
    }

    // 2f. Shell modification of protected hook/config files
    const mentionsProtectedHook =
      /\.codex[\\/]hooks\.json|\.gemini[\\/]config[\\/]hooks\.json|\.gemini[\\/]config[\\/]pstack-models\.md|\.paseo[\\/]config\.json/i.test(
        command
      );
    const looksLikeWrite = /(?:>|Set-Content|Out-File|Add-Content|rm\b|Remove-Item|del\b|mv\b|Move-Item|sed\s+-i)/i.test(
      command
    );
    if (mentionsProtectedHook && looksLikeWrite) {
      emitPreDeny(
        "protected-hook-tamper",
        "Blocked shell write/deletion against protected hook or daemon configuration.",
        { cwd, toolName, command: command.slice(0, 200) }
      );
    }
  }

  if (runtime === "agy" && outsideWorkspaceWrite) {
    emitAllow("ask", `File write outside workspace requires confirmation: ${outsideWorkspaceWrite}`);
  }

  emitAllow();
}

function getChangedFiles(repoRoot) {
  try {
    const out = execFileSync("git", ["status", "--porcelain", "-uall"], {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return out
      .split(/\r?\n/)
      .filter((line) => line.length >= 4)
      .map((line) => {
        let p = line.slice(3).trim();
        // Handle rename syntax: "old -> new"
        if (p.includes(" -> ")) p = p.split(" -> ").pop().trim();
        return p.replace(/^"|"$/g, "");
      })
      .filter((rel) => rel && fs.existsSync(path.join(repoRoot, rel)));
  } catch {
    return [];
  }
}

function resolveLocalBin(repoRoot, name) {
  const ext = process.platform === "win32" ? ".cmd" : "";
  const localPath = path.join(repoRoot, "node_modules", ".bin", `${name}${ext}`);
  if (fs.existsSync(localPath)) return localPath;
  return null;
}

function runExec(cmd, args, cwd, timeoutMs = 20000) {
  try {
    const stdout = execFileSync(cmd, args, {
      cwd,
      encoding: "utf8",
      stdio: "pipe",
      timeout: timeoutMs,
      shell: process.platform === "win32" && /\.(cmd|bat)$/i.test(cmd),
    });
    return { ok: true, output: String(stdout || "").trim() };
  } catch (err) {
    if (err.code === "ENOENT") return { ok: true, skipped: true, output: "" };
    const output = [err.stdout, err.stderr].filter(Boolean).join("\n").trim();
    return { ok: false, output: output.slice(0, 3000) };
  }
}

function runLinters(repoRoot, files, autoFix) {
  const jsFiles = files.filter((f) => /\.(js|jsx|ts|tsx|mjs|cjs|mts|cts|json|jsonc|css)$/i.test(f));
  const pyFiles = files.filter((f) => /\.py$/i.test(f));
  const goFiles = files.filter((f) => /\.go$/i.test(f));
  const failures = [];

  // 1. Biome (preferred when biome.json / biome.jsonc exists)
  const hasBiome =
    fs.existsSync(path.join(repoRoot, "biome.json")) || fs.existsSync(path.join(repoRoot, "biome.jsonc"));
  if (jsFiles.length > 0 && hasBiome) {
    const biomeBin = resolveLocalBin(repoRoot, "biome") || "biome";
    const args = autoFix
      ? ["check", "--write", "--no-errors-on-unmatched", ...jsFiles]
      : ["check", "--no-errors-on-unmatched", ...jsFiles];
    const res = runExec(biomeBin, args, repoRoot);
    if (!res.ok) failures.push(`[Biome]\n${res.output}`);
  }
  // 2. ESLint (when no Biome, but eslint config exists)
  else if (
    jsFiles.length > 0 &&
    ["eslint.config.js", "eslint.config.mjs", "eslint.config.ts", "eslint.config.cjs", ".eslintrc.json", ".eslintrc.js"].some(
      (cfg) => fs.existsSync(path.join(repoRoot, cfg))
    )
  ) {
    const eslintBin = resolveLocalBin(repoRoot, "eslint");
    if (eslintBin) {
      const lintable = jsFiles.filter((f) => /\.(js|jsx|ts|tsx|mjs|cjs|mts|cts)$/i.test(f));
      if (lintable.length > 0) {
        const args = autoFix ? ["--fix", ...lintable] : [...lintable];
        const res = runExec(eslintBin, args, repoRoot);
        if (!res.ok) failures.push(`[ESLint]\n${res.output}`);
      }
    }
  }

  // 3. Ruff (Python)
  const hasRuff =
    fs.existsSync(path.join(repoRoot, "ruff.toml")) ||
    fs.existsSync(path.join(repoRoot, ".ruff.toml")) ||
    fs.existsSync(path.join(repoRoot, "pyproject.toml"));
  if (pyFiles.length > 0 && hasRuff) {
    if (autoFix) {
      runExec("ruff", ["format", ...pyFiles], repoRoot);
      runExec("ruff", ["check", "--fix", ...pyFiles], repoRoot);
    } else {
      const r1 = runExec("ruff", ["format", "--check", ...pyFiles], repoRoot);
      const r2 = runExec("ruff", ["check", ...pyFiles], repoRoot);
      if (!r1.ok) failures.push(`[Ruff Format]\n${r1.output}`);
      if (!r2.ok) failures.push(`[Ruff Check]\n${r2.output}`);
    }
  }

  // 4. gofmt (Go)
  if (goFiles.length > 0 && fs.existsSync(path.join(repoRoot, "go.mod"))) {
    if (autoFix) {
      runExec("gofmt", ["-w", ...goFiles], repoRoot);
    } else {
      const r = runExec("gofmt", ["-l", ...goFiles], repoRoot);
      if (r.ok && r.output) {
        failures.push(`[gofmt] Unformatted Go files:\n${r.output}`);
      }
    }
  }

  return failures;
}

function scanHardcodedSecrets(repoRoot, files) {
  const findings = [];
  const patterns = [
    { name: "Private Key Block", re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/ },
    { name: "AWS Access Key ID", re: /\bAKIA[0-9A-Z]{16}\b/ },
    { name: "GitHub Personal Access Token", re: /\b(?:ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{40,})\b/ },
    { name: "OpenAI / Anthropic API Key", re: /\bsk-(?:ant-api\d+-|proj-)[A-Za-z0-9_-]{20,}\b/ },
    { name: "Stripe / Payment Live Production Key", re: /\b(?:sk|rk)_live_[A-Za-z0-9]{16,}\b/ },
    { name: "Google API Key", re: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  ];

  for (const rel of files) {
    const base = path.basename(rel).toLowerCase();
    if (
      /^\.env\.(example|sample|template|dist)$/.test(base) ||
      base === "agent-guard-hook.mjs" ||
      /\.(png|jpg|jpeg|gif|webp|ico|pdf|zip|woff2?|ttf|exe|dll|so|dylib|lock)$/i.test(base)
    ) {
      continue;
    }
    const full = path.join(repoRoot, rel);
    let content = "";
    try {
      const stat = fs.statSync(full);
      if (!stat.isFile() || stat.size > 512 * 1024) continue;
      content = fs.readFileSync(full, "utf8");
    } catch {
      continue;
    }
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/EXAMPLE|DUMMY|PLACEHOLDER|FAKE_KEY|TEST_SECRET/i.test(line)) continue;
      for (const p of patterns) {
        if (p.re.test(line)) {
          findings.push(`${rel}:${i + 1} — Potential hardcoded secret detected (${p.name})`);
          break;
        }
      }
      if (findings.length >= 10) break;
    }
    if (findings.length >= 10) break;
  }

  return findings;
}

function main() {
  const payload = readStdinJson();

  if (phase === "pre") {
    checkPreToolUse(payload);
    return;
  }

  // Infinite-loop guard for Stop hooks
  if (phase === "stop") {
    if (runtime === "codex" && payload.stop_hook_active) {
      process.exit(0);
    }
    if (
      runtime === "agy" &&
      (payload.continuationActive || (payload.terminationReason && payload.terminationReason !== "NO_TOOL_CALL"))
    ) {
      emitAllow();
    }
  }

  const { cwd } = parseToolContext(payload);
  const gitInfo = findGitRoot(cwd);
  if (!gitInfo) {
    emitAllow();
  }

  const files = getChangedFiles(gitInfo.root);
  if (files.length === 0) {
    emitAllow();
  }

  if (phase === "post") {
    runLinters(gitInfo.root, files, true);
    emitAllow();
  }

  if (phase === "stop") {
    // First apply any safe deterministic fixes, then verify read-only
    runLinters(gitInfo.root, files, true);
    const failures = runLinters(gitInfo.root, files, false);
    const secretFindings = scanHardcodedSecrets(gitInfo.root, files);
    if (secretFindings.length > 0) {
      failures.unshift(`[Secret Scan]\n${secretFindings.join("\n")}`);
    }
    if (failures.length > 0) {
      const reason =
        "确定性门禁未通过（可自动修复的格式已静默修复，以下为必须修复的安全/Lint 报错，请修复后再完成交付）：\n\n" +
        failures.join("\n\n");
      emitStopBlock(reason, { cwd: gitInfo.root, filesCount: files.length });
    }
    emitAllow();
  }

  if (runtime === "agy" && outsideWorkspaceWrite) {
    emitAllow("ask", `File write outside workspace requires confirmation: ${outsideWorkspaceWrite}`);
  }

  emitAllow();
}

main();
