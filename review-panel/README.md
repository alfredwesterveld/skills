# review-panel

Expert **review panel** for a diff before committing. Repo-agnostic.

`/code-review` runs one generalist over the whole diff. `review-panel` detects which
change-clusters the diff actually contains and dispatches **one read-only specialist
subagent per cluster in parallel**, each primed with that lens's failure-modes *and*
the target repo's own conventions, then merges everything into one severity-sorted
**GO / NO-GO** report.

## Quick start

```bash
/review-panel            # working tree vs HEAD (+ untracked)
/review-panel --staged   # staged changes only
/review-panel main       # vs a branch or range (HEAD~3, origin/main...HEAD, …)
```

You can also dry-run just the routing:

```bash
bash ~/.claude/skills/review-panel/scripts/scope.sh
```

It prints the changed files, `git diff --stat`, and a `HIT/-` line per lens — the
deterministic basis the panel routes off (no model guessing).

## Lenses

| Lens | Fires on | Looks for |
|---|---|---|
| correctness | always | logic bugs, null/undefined, error paths, dead code from the change |
| i18n | locale/translation files, `content/<xx>/` | key parity, leaked source strings, slug/route wiring |
| perf | media, prefetch/preload/lazy, workers, bundles | LCP/INP/CLS regressions, oversized assets, blocking work |
| a11y | component & style files | aria/roles, focus, contrast, dark-mode leak, layout breaks |
| build | scripts, lockfiles, configs, CI, gates | gates that no-op/false-pass, broken CI wiring |
| security | dep manifests, auth/crypto/secrets | unpinned deps, injection, leaked secrets, weak auth |

Only lenses that **HIT** spawn a reviewer — a CSS-only change runs 2 reviewers, not 6.

## Files

```
review-panel/
├── SKILL.md            # the dispatch procedure the agent follows
├── REVIEWER_PROMPT.md  # parametrized template each specialist receives
├── scripts/scope.sh    # deterministic diff scope + per-lens HIT detection
└── README.md
```

## Add a lens

1. Add one `emit_lens "<name>" '<regex>'` line in `scripts/scope.sh`.
2. Add one row to the lens catalog in `SKILL.md`.

## Install

From the skills repo root:

```bash
./install.sh
```

Symlinks `review-panel` into `~/.claude/skills/`.
