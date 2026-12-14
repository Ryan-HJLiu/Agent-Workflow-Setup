# Agent-Ready Codebase Rubric & Templates

## 1. Five Maturity Levels (80% Gate Rule)

A repository achieves **Level N** when at least **80% of applicable pillars** meet Level N criteria:

| Level | Label | Operational Meaning |
| :--- | :--- | :--- |
| **L1** | **Functional** | Code runs, but validation relies on manual human clicking & tribal knowledge. |
| **L2** | **Documented** | Basic docs or configs exist, but checks are not automated/enforced. |
| **L3** | **Standardized** | **Single-Agent Baseline**: Lint, deterministic build, single-line tests, `AGENTS.md`, `.env.example`, and security hygiene are automated and enforced. |
| **L4** | **Optimized** | **Multi-Agent / Background Ready**: Fast feedback loops, worktree/port/DB isolation, real-app verification driver, glossary/ADRs, observability, and CI enforcement. |
| **L5** | **Autonomous** | End-to-end automated verification & product/runtime feedback enabling near-100% unattended maintenance. |

---

## 2. Starter Templates (Auto-Remediation Reference)

### A. Repo-Root `AGENTS.md` Template

```markdown
# AGENTS.md — Repository Handbook

## Commands (Verified Single-Line)
- **Install**: `<pnpm install | npm ci | uv sync>`
- **Lint & Format**: `<npx biome check --write . | ruff check --fix . && ruff format .>`
- **Typecheck**: `<npm run typecheck | mypy .>`
- **Build**: `<npm run build>`
- **Test (Single-Line)**: `<npm test | pytest | go test ./...>`
- **Dev Server**: `<PORT=3000 npm run dev>`

## Environment & Isolation
- Copy `.env.example` to `.env` for local runs (never commit `.env`).
- Parallel worktrees: override `PORT` (and `DATABASE_URL` / test DB path) per worktree to avoid port/data collisions.

## Architecture & Vocabulary
- Domain terms & ADRs: see `GLOSSARY.md` and `docs/adr/` (if present).
- Active feature specs: `docs/specs/YYYY-MM-DD-<slug>.md`.

## Conventions
- Keep changes minimal and scoped to the spec's Non-Goals.
- Run the single-line lint, typecheck, and test commands before declaring work complete.
```

### B. `lefthook.yml` (Fast 5-Second Pre-Commit Gate)

**JS / TS (Biome)**:
```yaml
pre-commit:
  commands:
    biome:
      glob: "*.{js,ts,jsx,tsx,mjs,cjs,json,jsonc,css}"
      run: npx --no-install biome check --write --no-errors-on-unmatched {staged_files}
      stage_fixed: true
```

**Python (Ruff)**:
```yaml
pre-commit:
  commands:
    ruff-format:
      glob: "*.py"
      run: ruff format {staged_files}
      stage_fixed: true
    ruff-check:
      glob: "*.py"
      run: ruff check --fix {staged_files}
      stage_fixed: true
```

### C. Minimal GitHub Actions CI (`.github/workflows/ci.yml`)

```yaml
name: CI
on:
  push:
    branches: [main]
  pull_request:

jobs:
  verify:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version-file: .nvmrc
          cache: npm
      - run: npm ci
      - run: npm run lint
      - run: npm run typecheck
      - run: npm test
```

### D. `.gitignore` & Static Security Scanning (`gitleaks` / `Semgrep`)

```gitignore
# Environment & Secrets (keep template tracked)
.env
.env.*
!.env.example
*.pem
*.key
id_rsa
id_ed25519
```

**Optional CI Security Job (`.github/workflows/security.yml`)**:
```yaml
name: Security
on: [push, pull_request]
jobs:
  secrets-and-sast:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: gitleaks/gitleaks-action@v2
        env:
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
      - uses: returntocorp/semgrep-action@v1
        with:
          config: p/default
```

### E. Worktree Concurrency Isolation Checklist (For L4 Multi-Agent Runs)
1. **Dynamic Port**: App reads `process.env.PORT` (or CLI `--port`) instead of hardcoding `3000`/`8000`.
2. **Isolated Test Storage**: Unit/integration tests use in-memory SQLite, per-process temp dirs (`os.tmpdir()`), or isolated schema/container rather than a single shared local DB file.
3. **Hermetic Dependencies**: Lockfile committed (`npm ci` / `pnpm i --frozen-lockfile` / `uv sync --frozen`).
