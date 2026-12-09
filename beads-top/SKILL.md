---
name: beads-top
description: List the highest-priority beads (bd) across ALL projects on this machine, not just the current folder. Use when the user asks "what's most important across my projects", "top beads everywhere", "highest priority beads", "what should I work on next" (globally), "most urgent tasks/issues in all my repos", "which project needs attention", or "/beads-top".
allowed-tools: Bash
---

# beads-top — cross-project priority list

One script, no LLM fan-out. Finds every `.beads` dir under `$HOME` with `fd` (~0.5 s), runs `bd --readonly ready --json` in all of them in parallel (~2 s total), merges, sorts by priority.

```bash
bun ~/github/alfredwesterveld/skills/beads-top/top.ts
```

Flags:
- `--max-priority N` (default 1 → P0+P1)
- `--limit N` (default 30, 0 = all)
- `--per-project N` (default 3, 0 = no cap) — keeps busy projects from crowding out the rest; hidden counts go to stderr; `--json` defaults both caps to 0
- `--all-open` — open beads incl. blocked, not just ready
- `--no-human` / `--human-only` — filter `human`-labelled beads
- `--json` — machine output

Excludes epics. Dedupes copies, worktrees and snapshots by `project_id` in `.beads/metadata.json` (prefers the dir holding the most recently written DB). Unknown flags exit 2. Projects bd cannot read are listed on stderr as "skipped". To hide a project for good, add its path to `~/.config/beads-top/ignore` (one per line, `~` ok, `#` comments).

Report the output as-is (one line per bead), grouped mentally by P0 first. Do not open each bead unless asked; `bd -C ~/<project> show <id>` for detail.

Skipped projects carry a fix hint. `bd migrate schema` and `bd dolt start` change that project's state: suggest them, never run them unasked. Copies under `~/Downloads` are kept on purpose: dedupe picks whichever copy holds the database.
