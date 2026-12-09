#!/usr/bin/env bun
// List highest-priority ready beads across every project under $HOME.
// Usage: bun top.ts [--max-priority 1] [--limit 30] [--per-project 3] [--all-open] [--no-human] [--human-only] [--json]
import { $ } from "bun";
import { statSync } from "fs";
import { homedir } from "os";
import { dirname, relative } from "path";

const args = process.argv.slice(2);
const flag = (n: string) => args.includes(n);
const opt = (n: string, d: number) => {
  const i = args.indexOf(n);
  if (i < 0) return d;
  const v = Number(args[i + 1]);
  if (!Number.isInteger(v) || v < 0) {
    console.error(`${n} needs a non-negative integer`);
    process.exit(2);
  }
  return v;
};
const valued = ["--max-priority", "--limit", "--per-project"];
const known = [...valued, "--all-open", "--no-human", "--human-only", "--json"];
for (let i = 0; i < args.length; i++) {
  if (valued.includes(args[i])) { i++; continue; }
  if (!known.includes(args[i])) {
    console.error(`unknown argument: ${args[i]}\nflags: ${known.join(" ")}`);
    process.exit(2);
  }
}
const maxPrio = opt("--max-priority", 1);
const limit = opt("--limit", flag("--json") ? 0 : 30);
// --json defaults to no cap/limit so machine consumers get every bead.
const perProject = opt("--per-project", flag("--json") ? 0 : 3);
const home = homedir();
// Per-machine ignore list: one path per line (~ allowed), # comments.
const ignoreFile = `${home}/.config/beads-top/ignore`;
const ignored = new Set(
  (await Bun.file(ignoreFile).exists() ? await Bun.file(ignoreFile).text() : "")
    .split("\n").map((l) => l.replace(/#.*/, "").trim()).filter(Boolean)
    .map((l) => l.replace(/^~(?=\/|$)/, home).replace(/\/$/, "")),
);

// -I: .beads is often gitignored; fd would skip it otherwise.
const found = await $`fd -H -I -t d ^\.beads$ ${home} --max-depth 6 -E Library -E node_modules -E .Trash -E .git -E .cache -E .bun -E .cargo`
  .nothrow().quiet().text();
const dirs = found.split("\n").filter(Boolean)
  .map((p) => dirname(p.replace(/\/$/, "")))
  .filter((p) => p !== home && !ignored.has(p));

// Dedupe copies/worktrees/snapshots by project_id; prefer a dir that holds the DB,
// then the most recently written DB (stale copies lose), then shortest path.
// Dir mtimes don't move on writes; the noms manifest does. -1 = no DB.
const dbMtime = (d: string) => {
  let m = -1;
  try {
    for (const f of new Bun.Glob("*/.dolt/noms/manifest").scanSync({ cwd: `${d}/.beads/embeddeddolt`, dot: true }))
      m = Math.max(m, statSync(`${d}/.beads/embeddeddolt/${f}`).mtimeMs);
  } catch {}
  return m;
};
const better = (a: string, b: string) => {
  const ma = dbMtime(a), mb = dbMtime(b);
  if ((ma >= 0) !== (mb >= 0)) return ma >= 0;
  return ma !== mb ? ma > mb : a.length < b.length;
};
const byId = new Map<string, string>();
for (const dir of dirs) {
  let id = dir;
  try {
    id = (await Bun.file(`${dir}/.beads/metadata.json`).json()).project_id ?? dir;
  } catch {}
  const prev = byId.get(id);
  if (!prev || better(dir, prev)) byId.set(id, dir);
}
const projects = [...byId.values()];

// One actionable line per failure instead of the last stderr line.
function reason(out: string, err: string, code: number): string {
  let msg = "";
  try { msg = JSON.parse(out).error ?? ""; } catch {}
  msg ||= err.split("\n").find((l) => /error/i.test(l))?.replace(/^Error:\s*/, "") ?? `exit ${code}`;
  if (/unreachable|connection refused/.test(msg)) return "Dolt server down; fix: bd dolt start (in that dir)";
  if (/no beads database/.test(msg)) return "no database here (.beads has config only)";
  if (/column|schema version|behind binary/.test(msg)) return "old schema; fix: bd migrate schema (in that dir, writes)";
  return msg;
}

type Bead = { id: string; title: string; priority: number; issue_type: string; updated_at?: string; labels?: string[]; project: string };

const cmd = flag("--all-open") ? ["list", "--status", "open", "-n", "0"] : ["ready", "-n", "0"];
const failed: string[] = [];
const results = await Promise.all(projects.map(async (dir) => {
  const rel = relative(home, dir);
  const p = Bun.spawn(["bd", "-C", dir, "--readonly", ...cmd, "--brief", "--exclude-type", "epic", "--json"], {
    stdout: "pipe", stderr: "pipe",
    // Read DBs one migration ahead (written by a newer bd elsewhere); read-only, so safe.
    env: { ...process.env, BD_IGNORE_SCHEMA_SKEW: "1" },
  });
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; p.kill(); }, 15000);
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  const code = await p.exited;
  clearTimeout(timer);
  try {
    const data = code === 0 ? JSON.parse(out) : null;
    if (!Array.isArray(data)) throw new Error(timedOut ? "timed out after 15 s" : reason(out, err, code));
    return (data as Bead[]).map((b) => ({ ...b, project: rel }));
  } catch (e) {
    failed.push(`${rel}: ${(e as Error).message.slice(0, 160)}`);
    return [] as Bead[];
  }
}));

let beads = results.flat().filter((b) => b.priority <= maxPrio && b.issue_type !== "epic");
const isHuman = (b: Bead) => b.labels?.includes("human") ?? false;
if (flag("--no-human")) beads = beads.filter((b) => !isHuman(b));
if (flag("--human-only")) beads = beads.filter(isHuman);
beads.sort((a, b) =>
  a.priority - b.priority || (b.updated_at ?? "").localeCompare(a.updated_at ?? "") || a.project.localeCompare(b.project));
const total = beads.length;
// Cap per project so a few busy projects cannot crowd out the rest; 0 = no cap.
const hidden = new Map<string, number>();
if (perProject > 0) {
  const seen = new Map<string, number>();
  beads = beads.filter((b) => {
    const n = (seen.get(b.project) ?? 0) + 1;
    seen.set(b.project, n);
    if (n <= perProject) return true;
    hidden.set(b.project, (hidden.get(b.project) ?? 0) + 1);
    return false;
  });
}
if (limit > 0) beads = beads.slice(0, limit); // 0 = unlimited, like bd

if (flag("--json")) {
  console.log(JSON.stringify(beads, null, 2));
} else {
  for (const b of beads) {
    console.log(`P${b.priority}  ${b.project.padEnd(42)} ${b.id.padEnd(14)} ${isHuman(b) ? "[human] " : ""}${b.title}`);
  }
  console.error(`${beads.length} of ${total} beads (P<=${maxPrio}) from ${projects.length} projects`);
  if (hidden.size) console.error(`per-project cap ${perProject} hid: ${[...hidden].map(([p, n]) => `${p} +${n}`).join(", ")} (--per-project 0 shows all)`);
}
if (failed.length) console.error(`${failed.length} skipped:\n  ${failed.join("\n  ")}`);
