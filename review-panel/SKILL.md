---
name: review-panel
description: Expert review panel for a diff before committing. Detects which change-clusters a diff contains (i18n, perf/media, a11y/visual, build/CI, security, correctness), then dispatches one read-only specialist subagent per relevant cluster in parallel — each primed with that lens's failure-modes AND the target repo's own conventions — and merges findings into a single severity-sorted GO/NO-GO report. Repo-agnostic; works in any git repo. Use when the user asks "review my diff/branch before commit", "which experts should review this", "expert review panel", "panel review", "pre-commit review", or wants more than the single generalist pass that /code-review gives.
allowed-tools: Bash(bash:*), Bash(git:*), Read, Grep, Glob, Task
hidden: false
---

# Review Panel — multi-lens specialist review of a diff

## What this is

A **panel**, not a generalist pass. `/code-review` runs one reviewer over the whole
diff. This routes the diff to **N specialists in parallel**, one per change-cluster
actually present, each carrying its own failure-mode checklist *and* the repo's own
rules. Specialists out-recall a generalist on domain bugs (locale leaks, LCP
regressions, aria misuse, gates that silently no-op).

Read-only. Never edits code. Output is a report; the user decides what to fix and
when to commit.

## Procedure (the main agent executes this)

### 1. Scope the diff deterministically
```bash
bash ~/.claude/skills/review-panel/scripts/scope.sh            # working tree vs HEAD + untracked
bash ~/.claude/skills/review-panel/scripts/scope.sh --staged   # staged only
bash ~/.claude/skills/review-panel/scripts/scope.sh main       # vs a branch/range
```
The script prints the file list, `git diff --stat`, and a **`HIT`/`-` line per lens**
with the matched paths. Route reviewers strictly off the `HIT` lines — do not
re-guess clusters by eye. `correctness` is always `HIT`.

### 2. Read the repo's law (once, shared by all reviewers)
Read whichever exist: `CLAUDE.md`, `AGENTS.md`, `.cursor/rules/*`, `.cursorrules`,
`README`. Pull the **gate commands** from `package.json` `scripts` (or
`justfile` / `Makefile` / `.github/workflows`). These convention + gate excerpts are
passed into every reviewer so it applies project rules as law and does **not** flag
intentional, documented choices (e.g. a DECISIONS-backed deviation).

### 3. Dispatch one reviewer per HIT lens, in parallel
Spawn all reviewers in a **single message** (parallel Task calls). Fill
`REVIEWER_PROMPT.md` with: `{LENS}`, `{FOCUS}` (from the catalog below), `{FILES}`
(that lens's matched paths only), `{REPO_CONVENTIONS}` + `{GATES}` (from step 2).
- Read-only lenses (i18n, perf, a11y, build, security) → `model: haiku`.
- `correctness` → inherit the default model (it reasons over the whole diff).
- Cap: only spawn lenses that hit. A 2-file CSS-only change → 2 reviewers
  (correctness + a11y), not 6.

### 4. Aggregate into one report
Merge all reviewers' findings. Dedup (same `path:line` from two lenses → keep the
sharper one). Sort by severity. Emit:

```
## Review panel — <scope>   (<n> lenses: correctness, i18n, …)

### Blocking  (BLOCKER / MAJOR)
path:line — SEVERITY — problem. fix.
…

### Non-blocking  (MINOR / NIT)
…

### Gates to run before commit
- <cmd>   # what it would catch

### Verdict: GO | NO-GO
<one line: NO-GO if any BLOCKER, else GO with caveats>
```

## Lens catalog (signal → focus)

| Lens | Fires when (see scope.sh regex) | Focus / failure-modes |
|---|---|---|
| **correctness** | always | logic bugs, off-by-one, null/undefined, unhandled error paths, dead/unused code introduced by this change, broken contracts between changed call sites |
| **i18n** | `i18n`, `locale`, `translation`, `messages`, `*.po/.ftl/.xliff`, `content/<xx>/` dirs | key parity across locales, missing or source-language-leaked strings, slug/route wiring, plural/RTL, untranslated fallback |
| **perf** | media/video/image, `prefetch`/`preload`/`lazy`/`precache`, service-worker, `.webm/.mp4/.avif/.webp/.woff2`, bundle/chunk | LCP/INP/CLS regression, oversized/uncompressed assets, render-blocking or main-thread work, eager loads, cache busting |
| **a11y** | `.astro/.tsx/.jsx/.vue/.svelte/.css/.scss/.html` | roles & aria correctness, focus order/trap, keyboard reachability, contrast, dark-mode token leak, layout/stacking/overflow |
| **build** | `package.json` scripts, lockfiles, `*.config.*`, `.github/`, `lefthook`/`husky`, `Dockerfile`, `turbo.json`, gate scripts | a gate that false-passes or never runs, missing `:strict` wiring, gate not added to the aggregate check, broken CI step |
| **security** | dep manifest/lockfile, `auth`/`crypto`/`secret`/`.env`/`token`/`session` paths | new or unpinned deps, injection, leaked secrets, weakened auth/session, over-broad permissions |

## Adding a lens
1. Add one `emit_lens "<name>" '<regex>'` line in `scripts/scope.sh`.
2. Add one row to the catalog above with its focus/failure-modes.
That's it — the procedure picks it up automatically.
