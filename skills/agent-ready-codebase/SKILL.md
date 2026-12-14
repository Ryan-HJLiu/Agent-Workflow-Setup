---
name: agent-ready-codebase
description: >-
  Audit a repository's Agent-Readiness across Factory AI's 9 Pillars and 5 Maturity Levels,
  identify exact missing pieces and bottlenecks, and automatically bootstrap or remediate
  missing Agent-Ready infrastructure (AGENTS.md, .env.example, single-line test/build commands,
  deterministic linters/pre-commit hooks, worktree isolation, security hygiene, and docs/specs).
  Use when asked to assess Agent-Readiness, run a readiness report, onboard a new/brownfield repo
  for AI agents, or make a codebase agent-ready.
---

# Agent-Ready Codebase Auditor & Remediator

Evaluate how ready a repository is for reliable autonomous AI agent workflows ("guess-and-check" loops), pinpoint its exact maturity level and missing pieces, and automatically fill gaps safely without breaking existing conventions.

Core philosophy: **If you can verify it, an agent can solve it.** Improve the environment's deterministic feedback loops before blaming the model.

---

## Workflow

### Phase 1: Deterministic Audit (Read-Only)

1. Run the bundled deterministic audit script against the target repository root:
   ```powershell
   node "<skill-dir>/scripts/audit-readiness.mjs" "<repo-path>"
   ```
   *(Pass `--json` when you need machine-readable output for diffing Before/After scores.)*
2. **Never read real `.env` or secret files.** The script safely scans source code for referenced environment variable names without touching `.env`.
3. **Verify commands actually work (`Prove It Works`):**
   - If the repo already declares single-line `lint`, `typecheck`, `build`, or `test` commands, run the fast read-only checks (or ask before running heavy integration tests) to verify they actually succeed rather than trusting config files on paper.
   - Flag any broken/flaky command as a **Build/Test Red Flag** (drops that pillar's effective level).

---

### Phase 2: Readiness Scorecard & Gap Plan

Present a concise, scannable **Agent-Readiness Report** (see [rubric-and-templates.md](./references/rubric-and-templates.md) for the exact 9-Pillar × 5-Level rubric):

1. **Overall Maturity Level (`L1`–`L5`)** — computed via Factory AI's **80% gate rule** (unlocking Level `N` requires ≥80% of applicable pillars at `≥ N`) plus repo classification (**Greenfield** vs **Brownfield**).
2. **9-Pillar Scorecard Table**:
   - Pillar name, current level, concrete evidence found, and exact missing pieces.
   - Clearly mark pillars that are `N/A` (e.g., Pillar 9 Product/Experiments on a pure internal library/CLI).
3. **Top Bottlenecks (木桶短板)**: Highlight the 1–3 lowest-scoring pillars blocking single-agent reliability (L3) or multi-agent background concurrency (L4).
4. **Actionable Remediation Plan**, grouped by safety:
   - **Auto-Fixable Now**: Safe, additive improvements (e.g., generating `AGENTS.md`, `.env.example`, `.gitignore` hygiene, `docs/specs/` layout, single-line scripts, `lefthook.yml`, starter smoke test, and on Greenfield repos: Biome/Ruff init).
   - **Needs Confirmation First (Brownfield Guard)**: Adding a brand-new formatter/linter to a Brownfield repo without one (could cause huge formatting diffs), modifying CI pipelines, or refactoring port/DB coupling for Worktree concurrency.
   - **Recommended Follow-Up Skills**:
     - Missing real app/UI driver → offer `/create-verification-skill`
     - Missing issue/spec tracking conventions → offer `/setup-matt-pocock-skills`
     - Complex concurrency/state invariants → offer `/create-formal-verification-skill`

If the user asked **only for an assessment**, stop here and ask which items from the remediation plan they want applied. If the user asked to **assess and auto-fix/configure**, proceed directly to Phase 3 for all **Auto-Fixable Now** items (and ask only on Brownfield Guard items).

---

### Phase 3: Automated Remediation & Before/After Verification

Apply fixes in strict priority order (fast feedback loops first). Reference [rubric-and-templates.md](./references/rubric-and-templates.md) for clean starter templates.

1. **Pillar 4 — `AGENTS.md` & Docs Hygiene**:
   - Create or update repo-root `AGENTS.md` with exact, verified single-line commands (`install`, `build`, `typecheck`, `lint`, `test`, `dev`), architecture map, and `GLOSSARY.md` / `docs/specs/` pointers.
   - Flag any stale/broken commands in `README.md` for cleanup.
2. **Pillar 5 — `.env.example` & Worktree Isolation**:
   - Generate or update `.env.example` from the script's detected `envVarsReferenced` list (placeholder values only, never real secrets).
   - Pin runtime version if missing (`.nvmrc` / `.python-version` / `engines`).
   - For multi-agent concurrency (L4): ensure dev server port and test DB path accept env overrides (`PORT`, `DATABASE_URL` / isolated SQLite path) so parallel Git Worktrees do not collide.
3. **Pillar 1 — Deterministic Style & Validation**:
   - **Existing linter**: Respect and wire it into `package.json` / `lefthook.yml` / CI; never overwrite.
   - **Greenfield JS/TS**: Install `@biomejs/biome` + `npx biome init` (immediately activates global deterministic hooks).
   - **Greenfield Python**: Add `ruff.toml` or `[tool.ruff]` in `pyproject.toml`.
   - **Pre-commit**: Add lightweight `lefthook.yml` (5-second staged lint/format gate).
4. **Pillar 2 & 3 — Single-Line Build/Test & Anchor Test**:
   - Converge test/build/typecheck into single-line scripts (`npm test` / `pnpm test` / `pytest` / `go test ./...`) and record them in `AGENTS.md`.
   - If the repo has **0 tests**, scaffold one real, passing smoke/characterization test (or delegate test/code scaffolding to Codex via Paseo when in orchestrator mode) so the feedback loop exists immediately.
5. **Pillar 7 & 8 — Security Hygiene & Task Discovery**:
   - Ensure `.gitignore` excludes `.env`, `.env.*` (except `!.env.example`), `*.pem`, `*.key`.
   - Warn immediately if any `.env` or key file is already tracked in git.
   - Create `docs/specs/` (with `.gitkeep` or index) and `GLOSSARY.md` starter if absent.
6. **Prove It Works (Mandatory Re-Audit)**:
   - Re-run `node "<skill-dir>/scripts/audit-readiness.mjs" "<repo-path>"` after all changes.
   - Run the configured single-line `lint`, `build`/`typecheck`, and `test` commands and observe real exit codes.
   - Report the **Before → After** scorecard delta, exact files created/modified, and verified command outputs.

---

## Guardrails

- **Brownfield Respect**: Never bulk-reformat an existing Brownfield repository or overwrite an existing ESLint/Prettier/Ruff setup without explicit user approval.
- **No Secret Leakage**: Never read `.env`, `*.pem`, `*.key`, or credential files when generating `.env.example`.
- **No Fake Passing**: Never mark a pillar as L3+ solely because a config file exists if its command fails when executed.
- **Multi-Agent Delegation**: If running as an orchestrator agent, handle audit/docs/config directly and delegate substantial code/test/CI scaffolding to a coding worker per your environment's delegation rules.
