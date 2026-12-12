# Global Codex Engineering Rules (pstack + Paseo Worker)

## Skill Precedence
- When executing engineering tasks (especially when dispatched by Paseo / AGY with a spec under `docs/specs/`), **always prefer the `pstack` plugin skills** (`$pstack:poteto-mode`, `$pstack:tdd`, `$pstack:how`, `$pstack:architect`, `$pstack:interrogate`, `$pstack:no-comments`, `$pstack:unslop`) over standalone `tdd`, `code-review`, `implement`, or `implement-spec` skills in `~/.codex/skills/`.

## pstack model configuration
feature, refactoring: gpt-6.2-sol @high
bug-fix: gpt-6.2-astra @xhigh
perf-issue: gpt-6.2-astra @xhigh
hillclimb: gpt-6.2-astra @xhigh
judgment and prose: gpt-6.2-astra @high
strongest judgment: gpt-6.2-astra @xhigh
arena runners: gpt-6.2-astra @xhigh, gpt-6.2-sol @high, gpt-6.1-terra @high
arena cross-judge pool: gpt-6.2-astra @xhigh, gpt-6.1-terra @high
swarm workers: gpt-6.2-sol @high
interrogate reviewers: gpt-6.2-astra @xhigh, gpt-6.2-sol @high, gpt-6.1-terra @high, gpt-6-luna @high
thermos reviewers: gpt-6.2-astra @xhigh
no-comments reviewer: gpt-6.2-sol @medium

default effort: high
session hook: on
