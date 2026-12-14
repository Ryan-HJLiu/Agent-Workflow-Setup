#!/usr/bin/env node
/**
 * Deterministic Agent-Readiness Auditor (9 Pillars x 5 Maturity Levels)
 * Based on Stanford CS146S Week 5 & Factory AI Agent Readiness Framework.
 *
 * Usage:
 *   node audit-readiness.mjs [repo-path] [--json]
 *
 * Safety:
 * - Strictly read-only. Never modifies any file.
 * - Never reads `.env` or secret files; only scans source code for env var references.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const args = process.argv.slice(2);
const asJson = args.includes("--json");
const positional = args.filter((a) => !a.startsWith("--"));
const repoRoot = path.resolve(positional[0] || process.cwd());

const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  ".next",
  ".nuxt",
  ".venv",
  "venv",
  "__pycache__",
  "target",
  "vendor",
  "coverage",
  ".turbo",
  ".cache",
]);

function exists(rel) {
  return fs.existsSync(path.join(repoRoot, rel));
}

function readText(rel, maxBytes = 65536) {
  try {
    const full = path.join(repoRoot, rel);
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) return "";
    const buf = fs.readFileSync(full);
    return buf.subarray(0, maxBytes).toString("utf8");
  } catch {
    return "";
  }
}

function readJson(rel) {
  try {
    const txt = readText(rel);
    return txt ? JSON.parse(txt) : null;
  } catch {
    return null;
  }
}

function walkFiles(dir, maxFiles = 2500) {
  const results = [];
  const stack = [dir];
  while (stack.length > 0 && results.length < maxFiles) {
    const cur = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (results.length >= maxFiles) break;
      const full = path.join(cur, ent.name);
      if (ent.isDirectory()) {
        if (!IGNORED_DIRS.has(ent.name)) stack.push(full);
      } else if (ent.isFile()) {
        results.push(path.relative(repoRoot, full).replace(/\\/g, "/"));
      }
    }
  }
  return results;
}

function getTrackedGitFiles() {
  try {
    const out = execFileSync("git", ["ls-files"], {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return out.split(/\r?\n/).filter(Boolean);
  } catch {
    return null;
  }
}

function detectStacks(allFiles) {
  const stacks = [];
  if (exists("package.json")) stacks.push("js-ts");
  if (exists("pyproject.toml") || exists("requirements.txt") || exists("setup.py") || allFiles.some((f) => f.endsWith(".py"))) {
    stacks.push("python");
  }
  if (exists("go.mod")) stacks.push("go");
  if (exists("Cargo.toml")) stacks.push("rust");
  return stacks;
}

function extractEnvVarRefs(sourceFiles) {
  const vars = new Set();
  const sample = sourceFiles
    .filter((f) => /\.(js|jsx|ts|tsx|mjs|cjs|py|go|rs)$/i.test(f))
    .slice(0, 400);
  const patterns = [
    /\bprocess\.env\.([A-Z][A-Z0-9_]{1,})\b/g,
    /\bprocess\.env\[['"]([A-Z][A-Z0-9_]{1,})['"]\]/g,
    /\bimport\.meta\.env\.([A-Z][A-Z0-9_]{1,})\b/g,
    /\bos\.(?:getenv|environ\.get)\(\s*['"]([A-Z][A-Z0-9_]{1,})['"]/g,
    /\bos\.environ\[['"]([A-Z][A-Z0-9_]{1,})['"]\]/g,
    /\bos\.Getenv\(\s*"([A-Z][A-Z0-9_]{1,})"\s*\)/g,
    /\benv::var\(\s*"([A-Z][A-Z0-9_]{1,})"\s*\)/g,
  ];
  for (const rel of sample) {
    const txt = readText(rel, 32768);
    if (!txt) continue;
    for (const re of patterns) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(txt)) !== null) {
        if (!["NODE_ENV", "PATH", "HOME", "USERPROFILE", "CI", "PWD"].includes(m[1])) {
          vars.add(m[1]);
        }
      }
    }
  }
  return [...vars].sort();
}

function parseEnvExampleKeys() {
  const candidates = [".env.example", ".env.sample", ".env.template"];
  const file = candidates.find((c) => exists(c));
  if (!file) return { file: null, keys: [] };
  const txt = readText(file);
  const keys = txt
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#") && l.includes("="))
    .map((l) => l.split("=")[0].trim());
  return { file, keys };
}

function auditRepo() {
  if (!fs.existsSync(repoRoot)) {
    throw new Error(`Path does not exist: ${repoRoot}`);
  }

  const allFiles = walkFiles(repoRoot);
  const trackedFiles = getTrackedGitFiles();
  const isGitRepo = trackedFiles !== null;
  const codeFiles = allFiles.filter((f) => /\.(js|jsx|ts|tsx|mjs|cjs|py|go|rs|java|kt|cs|rb|php)$/i.test(f));
  const repoType = codeFiles.length <= 5 ? "greenfield" : "brownfield";
  const stacks = detectStacks(allFiles);

  const pkg = readJson("package.json");
  const pkgScripts = pkg?.scripts || {};
  const allDeps = { ...(pkg?.dependencies || {}), ...(pkg?.devDependencies || {}) };
  const pyproject = readText("pyproject.toml");
  const makefile = readText("Makefile") || readText("justfile");
  const gitignore = readText(".gitignore");

  const ciWorkflowFiles = allFiles.filter(
    (f) => /^\.github\/workflows\/.+\.ya?ml$/i.test(f) || f === ".gitlab-ci.yml"
  );
  const ciContent = ciWorkflowFiles.map((f) => readText(f)).join("\n");

  const hasGlobalAgentHooks =
    fs.existsSync(path.join(os.homedir(), ".codex", "hooks.json")) ||
    fs.existsSync(path.join(os.homedir(), ".gemini", "config", "hooks.json"));

  // Helper to build pillar result
  const pillars = [];

  // =========================================================================
  // Pillar 1: Style & Validation
  // =========================================================================
  {
    const found = [];
    const missing = [];
    const autoFix = [];
    const hasBiome = exists("biome.json") || exists("biome.jsonc");
    const hasEslint = [
      "eslint.config.js",
      "eslint.config.mjs",
      "eslint.config.ts",
      "eslint.config.cjs",
      ".eslintrc.json",
      ".eslintrc.js",
      ".eslintrc.yml",
    ].some(exists);
    const hasPrettier = [".prettierrc", ".prettierrc.json", "prettier.config.js", "prettier.config.mjs"].some(exists);
    const hasRuff = exists("ruff.toml") || exists(".ruff.toml") || /\[tool\.ruff\]/i.test(pyproject);
    const hasGoOrRust = stacks.includes("go") || stacks.includes("rust");
    const hasLinter = hasBiome || hasEslint || hasRuff || hasGoOrRust;

    if (hasBiome) found.push("Biome config (biome.json)");
    if (hasEslint) found.push("ESLint config");
    if (hasPrettier) found.push("Prettier config");
    if (hasRuff) found.push("Ruff config");
    if (hasGoOrRust) found.push("Built-in language formatter (gofmt/rustfmt)");

    const hasPreCommit = exists("lefthook.yml") || exists(".lefthook.yml") || exists(".husky/pre-commit") || exists(".pre-commit-config.yaml");
    if (hasPreCommit) found.push("Git pre-commit hook config");
    const hasRepoHooks = exists(".codex/hooks.json") || exists(".agents/hooks.json");
    if (hasRepoHooks) found.push("Repo-level agent hooks.json");
    else if (hasGlobalAgentHooks) found.push("Global Codex/AGY deterministic hooks detected");

    const hasLintScript = Boolean(pkgScripts.lint || pkgScripts.check || pkgScripts.format) || /\blint\b/i.test(makefile);
    if (hasLintScript) found.push("Lint/check script command");
    const hasCiLint = /\b(biome|eslint|ruff|golangci-lint|clippy|lint)\b/i.test(ciContent);
    if (hasCiLint) found.push("CI lint enforcement");

    if (!hasLinter) {
      missing.push("Deterministic linter/formatter config (Biome for JS/TS, Ruff for Python)");
      autoFix.push(
        repoType === "greenfield"
          ? "[AUTO-FIXABLE] Initialize Biome (biome.json) or Ruff (ruff.toml)"
          : "[NEEDS-CONFIRMATION] Brownfield repo has no linter; confirm before adding Biome/Ruff"
      );
    }
    if (!hasPreCommit) {
      missing.push("Git pre-commit hook (lefthook.yml)");
      autoFix.push("[AUTO-FIXABLE] Add lightweight lefthook.yml staged lint/format check");
    }
    if (!hasCiLint) {
      missing.push("CI lint check workflow");
      autoFix.push("[AUTO-FIXABLE] Add lint step to CI workflow");
    }

    let level = 1;
    if (hasLinter || hasLintScript) level = 2;
    if (hasLinter && (hasPreCommit || hasCiLint || hasRepoHooks || hasGlobalAgentHooks)) level = 3;
    if (hasLinter && hasPreCommit && hasCiLint && (hasRepoHooks || hasGlobalAgentHooks)) level = 4;

    pillars.push({ id: 1, name: "Style & Validation", applicable: true, level, found, missing, actions: autoFix });
  }

  // =========================================================================
  // Pillar 2: Build System
  // =========================================================================
  {
    const found = [];
    const missing = [];
    const actions = [];
    const lockfiles = [
      "package-lock.json",
      "pnpm-lock.yaml",
      "yarn.lock",
      "bun.lock",
      "bun.lockb",
      "uv.lock",
      "poetry.lock",
      "Cargo.lock",
      "go.sum",
    ].filter(exists);
    if (lockfiles.length > 0) found.push(`Lockfile (${lockfiles.join(", ")})`);
    else if (stacks.length > 0) {
      missing.push("Dependency lockfile for deterministic/hermetic installs");
      actions.push("[AUTO-FIXABLE] Generate & commit dependency lockfile");
    }

    const hasTypecheck =
      Boolean(pkgScripts.typecheck || pkgScripts["type-check"]) ||
      exists("tsconfig.json") ||
      /mypy|pyright/i.test(pyproject) ||
      stacks.includes("go") ||
      stacks.includes("rust");
    if (hasTypecheck) found.push("Static type checking");

    const hasBuildCmd =
      Boolean(pkgScripts.build) || /\bbuild\b/i.test(makefile) || stacks.includes("go") || stacks.includes("rust");
    if (hasBuildCmd) found.push("Single-line build command");
    else if (stacks.includes("js-ts")) {
      missing.push("Single-line build/typecheck script in package.json");
      actions.push("[AUTO-FIXABLE] Add build/typecheck scripts to package.json");
    }

    const hasCiBuild = ciWorkflowFiles.length > 0;
    if (hasCiBuild) found.push(`CI workflows (${ciWorkflowFiles.length})`);
    else {
      missing.push("Automated CI build workflow (.github/workflows/ci.yml)");
      actions.push("[AUTO-FIXABLE] Scaffold GitHub Actions CI workflow (lint + typecheck + test)");
    }

    let level = 1;
    if (hasBuildCmd || hasTypecheck) level = 2;
    if (lockfiles.length > 0 && (hasBuildCmd || hasTypecheck) && hasCiBuild) level = 3;
    if (level === 3 && hasTypecheck && (exists("turbo.json") || exists("nx.json") || /cache/i.test(ciContent))) {
      level = 4;
    }

    pillars.push({ id: 2, name: "Build System", applicable: true, level, found, missing, actions });
  }

  // =========================================================================
  // Pillar 3: Testing
  // =========================================================================
  {
    const found = [];
    const missing = [];
    const actions = [];
    const testFiles = allFiles.filter((f) =>
      /(?:\.(?:test|spec)\.[jt]sx?$|(?:^|\/)test_[^/]+\.py$|_test\.(?:go|py)$|(?:^|\/)tests\/)/i.test(f)
    );
    const hasTestScript =
      (Boolean(pkgScripts.test) && !/no test specified/i.test(pkgScripts.test)) ||
      /\btest\b/i.test(makefile) ||
      stacks.includes("go") ||
      stacks.includes("rust") ||
      /pytest/i.test(pyproject);

    if (hasTestScript) found.push("Single-line test command");
    else {
      missing.push("Single-line test command (e.g., npm test / pytest / go test ./...)");
      actions.push("[AUTO-FIXABLE] Configure test runner & single-line test script");
    }

    if (testFiles.length > 0) found.push(`${testFiles.length} test file(s)`);
    else {
      missing.push("No automated test files found (0 tests)");
      actions.push("[AUTO-FIXABLE] Scaffold initial passing smoke/unit test anchor");
    }

    const hasVerifySkill = allFiles.some((f) =>
      /^\.(?:agents|claude)\/skills\/verify[^/]*\/SKILL\.md$/i.test(f)
    );
    if (hasVerifySkill) found.push("Project verification driver skill (verify*)");
    else {
      missing.push("App-level verification skill (optional, for L4 UI/CLI proof)");
      actions.push("[RECOMMENDED-SKILL] Run /create-verification-skill for real-app driving");
    }

    const hasCiTest = /\b(test|pytest|vitest|jest|playwright|cargo test|go test)\b/i.test(ciContent);
    if (hasCiTest) found.push("CI automated test run");
    else missing.push("Tests not wired into CI");

    const hasCoverage = Boolean(pkgScripts["test:coverage"] || pkgScripts.coverage) || /coverage/i.test(ciContent + pyproject);
    if (hasCoverage) found.push("Coverage reporting");

    let level = 1;
    if (testFiles.length > 0 && hasTestScript) level = 2;
    if (testFiles.length > 0 && hasTestScript && hasCiTest) level = 3;
    if (level === 3 && (hasVerifySkill || hasCoverage) && testFiles.length >= 3) level = 4;

    pillars.push({ id: 3, name: "Testing", applicable: true, level, found, missing, actions });
  }

  // =========================================================================
  // Pillar 4: Documentation
  // =========================================================================
  {
    const found = [];
    const missing = [];
    const actions = [];
    const agentDocs = ["AGENTS.md", "CLAUDE.md", "GEMINI.md"].filter(exists);
    const agentDocText = agentDocs.map((f) => readText(f)).join("\n");
    const agentDocHasCommands = /(?:test|build|lint|dev|run|pytest|npm |pnpm |cargo |go )/i.test(agentDocText);

    if (agentDocs.length > 0) found.push(`Agent handbook (${agentDocs.join(", ")})`);
    else {
      missing.push("Repo-root AGENTS.md (build/test/run commands & conventions)");
      actions.push("[AUTO-FIXABLE] Generate repo-root AGENTS.md with verified commands");
    }
    if (agentDocs.length > 0 && !agentDocHasCommands) {
      missing.push("AGENTS.md lacks explicit build/test/run commands");
      actions.push("[AUTO-FIXABLE] Add concrete single-line build/test/run section to AGENTS.md");
    }

    if (exists("README.md")) found.push("README.md");
    else missing.push("README.md");

    const hasGlossaryOrAdr =
      exists("GLOSSARY.md") ||
      exists("docs/GLOSSARY.md") ||
      exists("CONTEXT.md") ||
      allFiles.some((f) => /^docs\/(?:adr|adrs|architecture)\//i.test(f));
    if (hasGlossaryOrAdr) found.push("Domain glossary / ADR docs");
    else {
      missing.push("Domain glossary (GLOSSARY.md) or ADRs for shared vocabulary");
      actions.push("[AUTO-FIXABLE] Create starter GLOSSARY.md / docs/adr/ (or run /grill-with-docs)");
    }

    let level = 1;
    if (exists("README.md") || agentDocs.length > 0) level = 2;
    if (agentDocs.length > 0 && agentDocHasCommands && exists("README.md")) level = 3;
    if (level === 3 && hasGlossaryOrAdr) level = 4;

    pillars.push({ id: 4, name: "Documentation", applicable: true, level, found, missing, actions });
  }

  // =========================================================================
  // Pillar 5: Dev Environment & Isolation
  // =========================================================================
  {
    const found = [];
    const missing = [];
    const actions = [];
    const envRefs = extractEnvVarRefs(allFiles);
    const envEx = parseEnvExampleKeys();

    if (envEx.file) found.push(`Env template (${envEx.file}, ${envEx.keys.length} keys)`);
    const undocumentedEnvVars = envRefs.filter((k) => !envEx.keys.includes(k));
    if (envRefs.length > 0 && !envEx.file) {
      missing.push(`.env.example missing (${envRefs.length} env var(s) referenced in code: ${envRefs.slice(0, 6).join(", ")})`);
      actions.push("[AUTO-FIXABLE] Generate .env.example from referenced env var names (placeholders only)");
    } else if (undocumentedEnvVars.length > 0) {
      missing.push(`Undocumented env var(s) not in ${envEx.file}: ${undocumentedEnvVars.slice(0, 6).join(", ")}`);
      actions.push(`[AUTO-FIXABLE] Append missing env keys to ${envEx.file}`);
    } else if (envRefs.length === 0) {
      found.push("No external env vars detected in source");
    }

    const hasRuntimePin =
      exists(".nvmrc") ||
      exists(".node-version") ||
      exists(".python-version") ||
      exists(".tool-versions") ||
      exists("mise.toml") ||
      Boolean(pkg?.engines?.node);
    if (hasRuntimePin) found.push("Runtime version pinned");
    else if (stacks.length > 0) {
      missing.push("Runtime version not pinned (.nvmrc / .python-version / package.json engines)");
      actions.push("[AUTO-FIXABLE] Pin runtime version");
    }

    const hasContainerOrDevcontainer =
      exists("Dockerfile") || exists("docker-compose.yml") || exists("compose.yml") || exists(".devcontainer/devcontainer.json");
    if (hasContainerOrDevcontainer) found.push("Container / devcontainer config for isolation");

    const hasConfigurablePort = envRefs.some((v) => /PORT$/i.test(v));
    if (hasConfigurablePort) found.push("Configurable PORT env var (worktree-friendly)");

    let level = 1;
    if (envRefs.length === 0 || envEx.file) level = 2;
    if ((envRefs.length === 0 || (envEx.file && undocumentedEnvVars.length === 0)) && hasRuntimePin) level = 3;
    if (level === 3 && (hasContainerOrDevcontainer || hasConfigurablePort)) level = 4;

    pillars.push({
      id: 5,
      name: "Dev Environment",
      applicable: true,
      level,
      found,
      missing,
      actions,
      meta: { envVarsReferenced: envRefs, undocumentedEnvVars },
    });
  }

  // =========================================================================
  // Pillar 6: Observability
  // =========================================================================
  {
    const found = [];
    const missing = [];
    const actions = [];
    const obsDeps = ["pino", "winston", "bunyan", "consola", "@opentelemetry/api", "@sentry/node", "@sentry/nextjs", "dd-trace"].filter(
      (d) => d in allDeps
    );
    const hasPyObs = /structlog|loguru|opentelemetry|sentry-sdk/i.test(pyproject);
    if (obsDeps.length > 0) found.push(`Structured logging/telemetry (${obsDeps.join(", ")})`);
    if (hasPyObs) found.push("Python structured logging/telemetry");

    const hasHealthRoute = allFiles.some((f) => /health|status/i.test(f) && /\.(ts|js|py|go|rs)$/i.test(f));
    if (hasHealthRoute) found.push("Health/status endpoint or probe file");

    const isAppLike = allFiles.some((f) => /(?:server|app|main|api|routes|pages)\./i.test(f)) || Boolean(pkgScripts.dev || pkgScripts.start);
    if (!isAppLike && obsDeps.length === 0 && !hasPyObs) {
      found.push("Library/script repo (lightweight observability sufficient)");
    } else if (obsDeps.length === 0 && !hasPyObs) {
      missing.push("No structured logging or runtime telemetry detected");
      actions.push("[MANUAL/DESIGN] Add structured logger & clear error logs so agents can self-debug");
    }

    let level = isAppLike ? 1 : 3;
    if (isAppLike && (obsDeps.length > 0 || hasPyObs || hasHealthRoute)) level = 3;
    if (isAppLike && (obsDeps.length > 0 || hasPyObs) && hasHealthRoute) level = 4;

    pillars.push({ id: 6, name: "Observability", applicable: isAppLike, level, found, missing, actions });
  }

  // =========================================================================
  // Pillar 7: Security
  // =========================================================================
  {
    const found = [];
    const missing = [];
    const actions = [];
    const ignoresEnv = /(?:^|\r?\n)\s*\.env(?:\b|\*|\r?\n|$)/.test(gitignore);
    const ignoresKeys = /\*\.pem|\*\.key/i.test(gitignore);
    if (ignoresEnv) found.push(".gitignore ignores .env");
    else {
      missing.push(".gitignore does not explicitly ignore .env");
      actions.push("[AUTO-FIXABLE] Add .env / *.pem / *.key rules to .gitignore");
    }

    const trackedSecrets = (trackedFiles || []).filter(
      (f) => /(?:^|\/)\.env(?:\.[^/]+)?$/i.test(f) && !/\.env\.(?:example|sample|template|dist)$/i.test(f)
    );
    if (trackedSecrets.length > 0) {
      missing.push(`CRITICAL: Tracked secret file(s) in git: ${trackedSecrets.join(", ")}`);
      actions.push("[NEEDS-CONFIRMATION] Untrack committed .env files and rotate secrets");
    }

    const hasSecAutomation =
      exists(".github/dependabot.yml") ||
      exists("renovate.json") ||
      /codeql|gitleaks|trivy|semgrep|npm audit|pip-audit|bandit/i.test(ciContent);
    if (hasSecAutomation) found.push("Automated dependency/security scanning");
    else {
      missing.push("No automated security/secret scanning (Dependabot / gitleaks / audit)");
      actions.push("[AUTO-FIXABLE] Add .github/dependabot.yml or audit step in CI");
    }

    if (hasGlobalAgentHooks) found.push("Deterministic PreToolUse security hook active");

    let level = 1;
    if (ignoresEnv && trackedSecrets.length === 0) level = 2;
    if (ignoresEnv && trackedSecrets.length === 0 && (hasSecAutomation || hasGlobalAgentHooks)) level = 3;
    if (ignoresEnv && ignoresKeys && trackedSecrets.length === 0 && hasSecAutomation && hasGlobalAgentHooks) level = 4;
    if (trackedSecrets.length > 0) level = 1;

    pillars.push({ id: 7, name: "Security", applicable: true, level, found, missing, actions });
  }

  // =========================================================================
  // Pillar 8: Task Discovery
  // =========================================================================
  {
    const found = [];
    const missing = [];
    const actions = [];
    const hasSpecsDir = exists("docs/specs") || exists("docs/plans");
    const hasTemplates = exists(".github/ISSUE_TEMPLATE") || exists(".github/PULL_REQUEST_TEMPLATE.md");
    if (hasSpecsDir) found.push("Spec/plan directory (docs/specs or docs/plans)");
    else {
      missing.push("No docs/specs/ directory for structured specs (Matt to-spec -> pstack)");
      actions.push("[AUTO-FIXABLE] Create docs/specs/ directory for spec handoffs");
    }
    if (hasTemplates) found.push("GitHub Issue/PR templates");

    let level = 1;
    if (hasSpecsDir || hasTemplates) level = 3;
    if (hasSpecsDir && hasTemplates) level = 4;

    pillars.push({ id: 8, name: "Task Discovery", applicable: true, level, found, missing, actions });
  }

  // =========================================================================
  // Pillar 9: Product & Experiments
  // =========================================================================
  {
    const found = [];
    const missing = [];
    const actions = [];
    const prodDeps = [
      "posthog-js",
      "posthog-node",
      "@vercel/analytics",
      "launchdarkly-js-client-sdk",
      "statsig-js",
      "@amplitude/analytics-browser",
      "mixpanel",
    ].filter((d) => d in allDeps);
    const isUserFacingApp =
      allFiles.some((f) => /(?:pages|app|components)\//i.test(f)) ||
      "react" in allDeps ||
      "next" in allDeps ||
      "vue" in allDeps;

    if (prodDeps.length > 0) found.push(`Product analytics/flags (${prodDeps.join(", ")})`);
    else if (!isUserFacingApp) found.push("N/A for non-UI library/CLI/backend utility");
    else {
      missing.push("No product analytics or feature-flag framework detected (L4–L5)");
      actions.push("[MANUAL/DESIGN] Optional: add analytics/feature flags when measuring user impact");
    }

    const level = !isUserFacingApp ? 3 : prodDeps.length > 0 ? 4 : 2;
    pillars.push({ id: 9, name: "Product & Experiments", applicable: isUserFacingApp, level, found, missing, actions });
  }

  // Compute overall maturity level via Factory AI's 80% gate rule across applicable pillars
  const applicablePillars = pillars.filter((p) => p.applicable);
  let overallLevel = 1;
  for (let target = 2; target <= 5; target++) {
    const passing = applicablePillars.filter((p) => p.level >= target).length;
    if (passing / applicablePillars.length >= 0.8) {
      overallLevel = target;
    } else {
      break;
    }
  }

  const levelNames = {
    1: "L1 · Functional",
    2: "L2 · Documented",
    3: "L3 · Standardized (Single-Agent Ready)",
    4: "L4 · Optimized (Multi-Agent / Background Ready)",
    5: "L5 · Autonomous",
  };

  const bottlenecks = [...applicablePillars]
    .sort((a, b) => a.level - b.level)
    .slice(0, 3)
    .map((p) => ({ id: p.id, name: p.name, level: p.level, topMissing: p.missing[0] || "Refine to next level" }));

  return {
    repoRoot,
    isGitRepo,
    repoType,
    stacks,
    totalFilesScanned: allFiles.length,
    overallLevel,
    overallLabel: levelNames[overallLevel],
    applicablePillarsCount: applicablePillars.length,
    pillars,
    bottlenecks,
  };
}

function renderMarkdown(report) {
  const lines = [];
  lines.push(`# Agent-Readiness Audit Report`);
  lines.push("");
  lines.push(`- **Repository**: \`${report.repoRoot}\``);
  lines.push(`- **Type / Stack**: \`${report.repoType}\` | Stacks: ${report.stacks.length ? report.stacks.join(", ") : "unknown/empty"} | Git: ${report.isGitRepo ? "yes" : "no"}`);
  lines.push(`- **Overall Level**: **${report.overallLabel}** (80% gate across ${report.applicablePillarsCount} applicable pillars)`);
  lines.push("");
  lines.push("| # | Pillar | Level | Status | Found | Missing |");
  lines.push("| :--- | :--- | :---: | :---: | :--- | :--- |");
  for (const p of report.pillars) {
    const status = !p.applicable ? "N/A" : p.level >= 3 ? "Ready" : p.level === 2 ? "Partial" : "Gap";
    const foundStr = p.found.length ? p.found.join("; ") : "-";
    const missStr = p.missing.length ? p.missing.join("; ") : "None";
    lines.push(`| ${p.id} | ${p.name} | L${p.level} | ${status} | ${foundStr} | ${missStr} |`);
  }
  lines.push("");
  lines.push("## Top Bottlenecks");
  for (const b of report.bottlenecks) {
    lines.push(`- **Pillar ${b.id} (${b.name}) — L${b.level}**: ${b.topMissing}`);
  }
  const allActions = report.pillars.flatMap((p) => p.actions.map((a) => `- **${p.name}**: ${a}`));
  if (allActions.length > 0) {
    lines.push("");
    lines.push("## Recommended Remediation Plan");
    lines.push(...allActions);
  }
  return lines.join("\n");
}

try {
  const report = auditRepo();
  if (asJson) {
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
  } else {
    process.stdout.write(renderMarkdown(report) + "\n");
  }
} catch (err) {
  process.stderr.write(`audit-readiness error: ${err.message}\n`);
  process.exit(1);
}
