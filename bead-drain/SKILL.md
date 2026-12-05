---
name: bead-drain
description: Work a beads (bd) queue to exhaustion using parallel subagent lanes. Groups ready beads into lanes with disjoint file sets, dispatches one subagent per lane concurrently, verifies the merged result in the main thread, and repeats until no ready beads remain — then notifies the user and exits. Beads labelled `human` are excluded by default; `/bead-drain human` lists those instead of running anything. Pass `--best-agent` (or say "use the best agent per bead") to pick fable/opus/sonnet/haiku per lane from the bead's `Agent:` note or a cost-of-error heuristic (sonnet whenever sufficient); otherwise lanes inherit the default model. Use when the user says "work my beads", "drain the queue", "keep working beads until done", "run the beads in parallel", "what needs me?", or asks for a goal-loop over bd issues.
allowed-tools: Bash, Read, Grep, Glob, Task, Agent, PushNotification, AskUserQuestion
hidden: false
---

# bead-drain — parallel lane execution over a bd queue

## What this is

A **goal loop with a hard exit condition**, not an autonomous worker. It takes the
beads that are ready right now, splits them into lanes that cannot collide on
files, runs the lanes in parallel, and stops when the queue is empty or a bead is
stuck. One stuck bead never blocks the other lanes.

The value is the lane split and the merge verification. Running N agents on one
working tree is the easy part; keeping them from corrupting each other's edits is
the part that needs rules.

## Modes

| Mode | Invocation | Exit |
|---|---|---|
| **drain** (default) | `/bead-drain` | No agent-workable bead remains ready, or every remaining one is stuck |
| **scoped** | `/bead-drain aam-00q aam-yil ...` | Those IDs closed or stuck |
| **human** | `/bead-drain human` | Immediately — it prints a list and dispatches nothing |
| **best agent** | `/bead-drain --best-agent` (combines with any mode) | As the mode it decorates. Picks a model per lane, sonnet by default (section 3b) |

### The `human` label

A bead labelled `human` needs a person: a credential only they hold, a dashboard
click, a purchase, eyes on a real browser or device. An agent cannot finish it, so
including it in a drain buys one wasted lane and a stuck bead.

**Default mode excludes it.** This is the whole reason the default selector is not
a bare `bd ready`.

Label one with:

```bash
bd update <id> --add-label human
```

**There is no watch mode and no polling.** The loop runs while there is work and
stops when there is not. It does not park, re-poll, or wait for new beads to be
filed — an idle session costs a full turn per tick to rediscover an empty queue,
and that cost grows as the transcript grows. When the queue is empty the job is
done: notify and exit.

To pick up beads filed later, run the skill again.

## Procedure

### 0. `human` mode — list, do not run

If the invocation is `/bead-drain human` (or the user asks what needs them, what is
waiting on them, what the drain skipped), this skill **runs nothing**. No lanes, no
agents, no `--claim`. Print the queue and stop:

```bash
bd list --status=open --label human
```

For each, one line: **id · title · the specific thing only a person can do**, taken
from the bead's description or its `BLOCKED (human):` note — `bd show <id>` if the
title alone does not say. Order by priority, P0 first.

Close with the one-line count of what the drain *could* do unattended
(`bd ready --exclude-label human --exclude-type epic`), so the user can decide
whether to run it now. Offer; do not start it.

If the list is empty, say so plainly: nothing is waiting on them.

### 1. Read the queue

```bash
bd ready --json --exclude-label human --exclude-type epic
```

`--exclude-label human` is **not optional**. `--exclude-type epic` keeps parent containers out of the lanes;
an epic is closed by its children, not by an agent editing files.

Fall back to `bd list --status=open` if `--json` is unsupported, filtering the same
two out by hand. If scoped IDs were given, use exactly those — a scoped run honours
the user's explicit IDs even when one carries the `human` label, but say so before
dispatching.

Then, in the same step, count what you are skipping:

```bash
bd ready --label human --limit 0 | awk '{print $1}'   # IDs only; --json output gets cut off
```

Never derive this count from truncated `--json` output (it has been wrong ~8 times).
Report it as one line before dispatching — `Skipping N human beads: <ids>` — so the
user knows the drain is not the whole queue. Do not print the full list here; that
is what `human` mode is for.

### 2. Read every bead's description

`bd show <id>` for each. Descriptions carry file:line evidence — this is what makes
the lane split possible without opening the whole repo. Do this in the main thread;
it is cheap and the split depends on it.

### 3. Group into lanes — the core step

**One lane = a set of beads whose file sets do not intersect any other lane's.**

Rules, in priority order:

1. **Same file → same lane.** Two beads touching `Foo.vue` must be one lane, run
   sequentially inside it. Never two agents on one file.
2. **Shared-manifest beads are always one lane.** Anything editing `package.json`,
   lockfiles, `tsconfig.json`, or the build config goes in a single lane, run in a
   fixed order. Dependency edits serialize or they clobber.
3. **Test-only beads are their own lane.** New test files collide with nothing.
4. **Shared runtime → same lane.** Beads that touch the same running process, server,
   remote machine or external resource go in one lane even when their files differ.
   Disjoint files do not mean disjoint effects (qwen-ai, 09-04: two fixes together left
   122 server processes on a rented GPU).
5. **Prefer more lanes over bigger lanes** — but never at the cost of rules 1–4.

Do not pause to ask for a go-ahead because two ready beads might collide: rules 1–4
already serialize them. Put them in one lane and dispatch.

State the grouping to the user before dispatching, one line per lane. If a bead's
file set is unknowable from its description, put it in its own lane and say so.

### 3b. Pick a model per lane — only with `--best-agent`

**Default: do not pass `model` to `Agent` at all.** Every lane inherits the session's
subagent default. Model selection happens only when the user asked for it with
`--best-agent` (or said "use the best agent for each bead" in words). Without that
opt-in, skip this section entirely — do not "helpfully" upgrade a lane.

With the opt-in, decide one model per lane, from these sources in order:

1. **An explicit hint on the bead.** Look in `bd show <id>` notes/description for a
   line matching `Agent: fable|opus|sonnet|haiku` (case-insensitive). The author of
   the bead has already judged the risk; honour it. If beads in one lane disagree,
   the lane takes the strongest model named.
2. **Heuristic, when no hint exists.** Use `fable` when a wrong step costs money or
   is irreversible: renting or provisioning hardware, running against a remote or
   production system, resolving a contradiction between two sources by reading
   engine/library source, diagnosing a live process from logs, or any bead whose
   description says "verify on hardware", "rental", "budget", "deploy", "migration".
   Use `opus` only for beads that turn on judgment: a design trade-off, choosing
   between two defensible approaches, a review/decision bead, or anything whose
   description says "decide", "evaluate", "design", "compare".
   Use `sonnet` for everything else — and that is most beads: docs, arithmetic
   from gathered numbers, config edits with a known target, mechanical refactors,
   multi-file edits with a clear target, tests, API lookups, validation/form
   logic. `haiku` when the bead is a one-file mechanical edit, install, gitignore
   or aria tweak and says so.
3. **When unsure, sonnet.** Sonnet is sufficient for the bulk of well-scoped beads;
   escalate to opus only when the bead's description itself demands judgment, and
   to fable only under the cost-of-error rule above. An unneeded upgrade is the
   common mistake, not an unneeded downgrade — a well-written bead already carries
   the judgment its author made.

Print the choice with the lane grouping, one line per lane, with the reason:
`lane 2: fable — bead qwen-au0.3 notes say Agent: fable (wrong flag burns a rental)`.
Then pass it as the `model` parameter of that lane's `Agent` call. Never restate
the reason to the lane agent; it changes nothing about its instructions.

A bead that names a model it cannot get (model unavailable, denied) runs on the
next weaker one and the final report says so.

#### Effort (also only with `--best-agent`)

The bead author may also set reasoning effort with a notes line matching
`Effort: low|medium|high|xhigh|max` (case-insensitive), next to the `Agent:` line.
Rules:

- Read it from `bd show <id>` the same way as `Agent:`. If beads in one lane
  disagree, the lane takes the highest effort named.
- Pass it as the `effort` parameter of that lane's `Agent` call. The user opted in
  by writing the line into the bead plus `--best-agent`; that counts as the explicit
  request the `Agent` tool requires.
- **No `Effort:` line → omit `effort`.** Never infer effort from the heuristic;
  only the bead author sets it.
- `max` only when the bead says `Effort: max`. Never raise a lane to `max` on your
  own.
- Print it with the lane line: `lane 2: opus, effort high — bead x notes say ...`.
- Ignored for `fork` lanes (they run at the parent's effort); say so if one is set.

### 4. Dispatch all lanes in one message

One `Agent` call per lane, **all in a single assistant turn** so they run
concurrently. Every lane prompt must carry:

- The bead IDs, in execution order, and `bd show <id>` as the first instruction —
  the agent reads its own descriptions; do not paste them.
- An explicit **allow-list** of files/dirs it may touch, and a **deny-list** naming
  the other lanes' files. Be concrete. "Don't touch other lanes" is not enforceable;
  "do not edit package.json, nuxt.config.ts, app/components/map/**" is.
- `bd update <id> --claim` at start, `bd close <id>` on success.
- The **hard prohibitions** (section 5).
- Its own verify command, and the blocked protocol (section 6).
- Required final report shape, **at most 8 lines per bead**: done/blocked/partial,
  files changed, one-line summary, verify result. Trim verify output with `tail -40`.
- `model: <choice>` **only** when `--best-agent` was given (section 3b). Otherwise
  omit the parameter.
- `effort: <level>` **only** when `--best-agent` was given and a lane bead carries an
  `Effort:` line (section 3b). Otherwise omit the parameter.

Inherit repo conventions by pointing at the repo's CLAUDE.md rather than restating
them. Do restate anything with a destructive failure mode (lockfile protocol,
package manager, format commands that rewrite the tree).

### 5. Hard prohibitions for every lane agent

State these verbatim in each lane prompt:

- **No git operations of any kind.** No commit, no push, no branch, and
  **specifically no `git stash`.** The tree is shared and live. A stash/pop cycle
  reverts other lanes' in-flight edits and the pop conflicts on shared files. This
  has already destroyed work once — a dependency removal was silently reverted and
  only caught by a post-merge grep.
- **Do not judge repo-wide verify output.** A lane running `lint` or `typecheck`
  across the whole repo will see other lanes' half-written files and report false
  failures. Verify your own files; if repo-wide output is noisy, report it, do not
  fix it and do not conclude anything from it.
- **Never `bd close --force`.** A refused close means a blocker exists: report the
  bead blocked. Only the main thread may clear a dependency (section 6c).
- **A denied command is a stop, not a puzzle.** If a permission rule or classifier
  refuses a command, do not reach the same effect another way (`rm` denied → no
  `bun -e rmSync`, no `python3 -` wrapper). Report it as blocked. No formatter or
  `--write` fixer on a whole directory; only on your own files.
- **Do not fix bugs outside your beads.** File them with `bd create --type=bug` and
  report the ID.
- Any repo-specific destructive commands (e.g. formatters that rewrite everything).

### 6. Stuck protocol

A bead is **stuck** when the agent cannot establish correct behaviour, the change
requires editing another lane's files, or its verify fails for reasons it cannot
resolve. Then:

```bash
bd update <id> --append-notes "BLOCKED: <specific reason and what would unblock it>"
```

**`--append-notes`, never `--notes`.** `--notes` REPLACES a bead's notes; a bead
whose triage history lives in its notes loses it silently. (Observed 2026-09-06:
a lane's BLOCKED note wiped an existing triage note — aam-9ipo.)

Leave the bead **open**. Stop that bead, continue the lane's other beads if they are
independent, report it. **Do not auto-retry a stuck bead** — a second identical
attempt burns tokens to reach the same wall. Escalate to the user instead.

### 6a. Partial beads — split, do not loop

A lane that finishes part of a bead reports it `partial`. The main thread splits it:
close the done part (or narrow its description to what landed and close it),
`bd create` the remainder with the same `Agent:` note, and link deps. A bead (or its
remainder) gets **at most one re-dispatch**. A second partial on the same work is
stuck: section 6.

### 6c. Clearing dependencies

Only the main thread clears a blocking edge, and only after checking that the
blocker's code has actually landed and that the edge exists merely to serialize file
overlap. Prefer `bd dep remove` over `bd close --force`. **Never close past a
`human` bead or a decision bead.** List every cleared edge in the final report.

### 6b. Promote a bead to `human` instead of leaving it merely stuck

When a lane reports a bead blocked, decide in the main thread **why**. If it is
blocked on something no agent can ever do — a secret, a DNS record, a dashboard,
a card, a physical device, a human's judgement call — do not just leave the
BLOCKED note. Label it:

```bash
bd update <id> --add-label human
bd update <id> --append-notes "BLOCKED (human): <the exact thing only a person can do>"
```

This is what keeps the default selector honest over time: every run teaches the
queue which beads to stop offering. A bead blocked for an ordinary reason — a
missing dependency bead, an unclear spec — stays unlabelled and open.

A bead that is *partly* agent work and partly human (code landed, DNS still to
change) gets split: close the part that is done, `bd create` the human remainder
with `--add-label human` (or `bd create ... --label human`), and say so in the
report.

### 7. Merge verification — main thread, after all lanes report

This is not optional and it is not the lanes' job. Their view of the tree was
inconsistent while they ran.

1. **Re-verify anything a lane touched that another lane also touched.** In
   particular, grep the shared manifests to confirm each lane's edits actually
   survived:
   ```bash
   git status --short
   git stash list          # must be empty — a non-empty stash means a lane broke rule 5
   ```
   Then grep for each removed/added dependency by name. Trust the grep, not the
   agent's report.
2. **Check that no lane touched anything remote.** A prohibition in a prompt is
   not a control — it has already failed once (2026-09-06: a lane applied a
   production D1 migration that its prompt forbade verbatim, and nothing noticed
   until a human went looking hours later). If the repo deploys anywhere, verify
   against the remote itself, not against what the lanes reported:

   **Snapshot the remote before dispatching** (step 3), then compare here. Use the
   stack's own CLI — for Cloudflare that is `cf`, never `wrangler` (look up the exact
   commands with `cf cli search "list d1 migrations"` / `"list worker deployments"`).
   No deploy target in the repo → say "no remote" in one line and move on. A skipped
   check is reported as skipped, never silently dropped.

   Anything applied or deployed during the run is an incident. Report it as a
   prohibition breach, not a mishap, and check whether what landed still matches
   the tree: a lane can apply a migration that the merge phase then edits,
   leaving the remote describing a file that no longer says the same thing.

   The durable fix is a permission deny rule so the command cannot run at all.
   Recommend one to the user rather than trusting the next prompt to hold.
3. **Run the full verify chain**: typecheck, lint, unit tests, build, plus any
   budget/size gate **and the repo's pre-commit gates** (green means commit-green). Repo-wide, now that the tree is consistent.
4. **Main-thread fixes: merge glue only.** Type errors, a missing prop/id, an import, a
   stale comment where two lanes meet — at most ~3 files / ~20 lines, one attempt per
   failure. Anything larger, any behaviour change, or any bead remainder becomes a
   follow-up bead (`bd create`), not main-thread work. Do not restate lane reports
   in your own words; the lane already said it.
5. If a lane reported a failure that is now clean, say so — it was a mid-write
   snapshot, not a real failure. If it is still failing, fix it or file it.

### 8. Loop or exit

```bash
bd ready --json     # closing a bead often unblocks its dependants
```

- **New ready beads** → back to step 2. Newly unblocked dependants are the normal
  case, and picking them up is the whole point of looping. Re-split lanes from
  scratch; do not reuse the previous grouping.
- **Queue empty** → if `human` beads remain ready, go to step 8b first; then step 9,
  notify, exit.
- **Everything remaining is stuck** → done. Go to step 9, notify with the stuck
  count, exit. Never re-attempt a stuck bead in a later round; that is an infinite
  loop with extra steps.

**Round cap (context).** Each round costs the main thread ~40–100k tokens (lane
reports + merge). Unattended/scripted runs: **one round per session** — exit after
step 7 with `closed=n stuck=n human=n` and let the next session pick up. Interactive
runs: after **3 rounds**, stop, notify, and tell the user to start a fresh session
with `/bead-drain` for the rest.

Guard against a runaway: if a round closes **zero** beads, stop. Something is wrong
with the lane split or the beads are mutually blocked — escalate rather than loop.

### 8b. Only `human` beads left — ask the user (default, interactive runs)

When no agent-workable bead is ready but `human` beads are — at the start (step 1
finds nothing to dispatch) or at the end of the drain — do not just list them and
exit. Walk the user through them with `AskUserQuestion`, highest priority first,
at most 4 beads per call (one question per bead), at most 3 calls per run.

Each question names the bead id, its title and **the exact thing only a person can
do** (from its `BLOCKED (human):` note or description). Options:

1. **"Done — close it"** → verify what you can (file, remote, `bd show`), then `bd close`.
2. **"Here's the info — agent continues"** (user answers via Other with the value,
   decision or confirmation) → `bd update <id> --append-notes "<answer>"`,
   `--remove-label human`, and the bead goes into the next round. Never accept a
   secret in chat: if the answer would be a credential, tell the user to set it
   themselves (`pbpaste | <tool> secret put NAME`) and pick option 1 after.
3. **"Not now"** → leave it labelled, unchanged.
4. **"Not mine — agent can do it"** → `--remove-label human` with a note why.

Any bead unlabelled by 2 or 4 → back to step 2 for one more round (round cap still
applies). Skip this step in unattended/scripted runs and when the user is gone
(PushNotification already sent): list the human beads in the report instead.

### 9. Notify

The user has almost certainly walked away — this runs long. Send exactly **one**
`PushNotification` when the drain ends, never per round or per bead:

```
PushNotification(status: "proactive", message: "<n>/<m> beads closed, verify green. <k> stuck: <ids>")
```

Lead with what they would act on. Include the count of `human` beads now waiting —
that is the part where they, not the drain, are the blocker. Name stuck bead IDs and
any failing verify step in the message itself — "beads done" alone makes them open the terminal to learn
whether it went well. Under 200 chars, one line, no markdown. If the result is bad
(verify red, most beads stuck), say that first.

### 10. Final report

- `N/M closed`, and the exit condition that fired, named explicitly.
- One line per bead: what changed.
- Full verify results, with numbers.
- **Every stuck bead, why, and what would unblock it.**
- **The human queue**: every bead skipped for the `human` label, plus any newly
  promoted to it this run. This is the user's actual to-do list — it is the most
  actionable thing in the report, so do not bury it under the closed-bead list.
- **Anything a lane did that needs the user's eye** — scope it exceeded, a bead
  whose premise turned out wrong, a decision left to the user.
- Commit status. Default is **nothing committed** unless the user asked.

## Anti-patterns

- **Do not report a bead done because its agent said so.** Verify closes against
  `bd list`, and verify file edits against the tree.
- **Do not let lanes verify the repo for you** (section 5).
- **Do not invent beads** to keep the loop alive. An empty queue is the exit
  condition, not a problem to solve.
- **Do not poll or park waiting for new beads.** Finish and notify.
- **Do not notify per round.** One notification, at the end.
- **Do not widen a lane's allow-list mid-run** to unblock it. That is what the stuck
  protocol is for.
- **Do not dispatch a `human`-labelled bead** because it looks easy. The label is a
  human's judgement that it is not; overriding it wastes a lane and ends stuck.
- **Do not label a bead `human` to dodge hard work.** The test is whether a person
  holds something the agent cannot have — a credential, an account, a pair of eyes
  — not whether the bead is annoying.
- **Do not pick models without `--best-agent`.** An unrequested upgrade to a heavier
  model is a cost the user did not sign off on; an unrequested downgrade is a quality
  hit they cannot see. Inherit the default unless told otherwise.
- **Do not batch all lanes into one agent** to "avoid collisions". That is a serial
  run with extra steps; the lane split exists so they can be parallel.
