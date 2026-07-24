import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const script = join(root, "scripts", "artifact-pdf.ts");
const outDir = mkdtempSync(join(tmpdir(), "artifact-pdf-test-"));

function render(fixture: string, out: string): string {
  const outPath = join(outDir, out);
  const proc = Bun.spawnSync(["bun", script, join(root, "fixtures", fixture), outPath]);
  if (proc.exitCode !== 0) {
    throw new Error(`render failed: ${proc.stderr.toString()}${proc.stdout.toString()}`);
  }
  return outPath;
}

function assertValidPdf(path: string): void {
  const buf = readFileSync(path);
  expect(buf.length).toBeGreaterThan(1000);
  expect(buf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
  // Page count from the page-tree /Count entry (uncompressed in both
  // Chromium and WeasyPrint output).
  const raw = buf.toString("latin1");
  const counts = [...raw.matchAll(/\/Count\s+(\d+)/g)].map((m) => Number(m[1]));
  expect(counts.length).toBeGreaterThan(0);
  expect(Math.max(...counts)).toBeGreaterThan(0);
}

describe("artifact-pdf smoke", () => {
  test("markdown -> pandoc/weasyprint pdf", () => {
    assertValidPdf(render("sample.md", "sample-md.pdf"));
  }, 60_000);

  test("html -> playwright pdf", () => {
    assertValidPdf(render("sample.html", "sample-html.pdf"));
  }, 60_000);

  test("tsx -> bundle + playwright pdf", () => {
    assertValidPdf(render("sample.tsx", "sample-tsx.pdf"));
  }, 60_000);

  test("unsupported extension fails loudly", () => {
    const proc = Bun.spawnSync(["bun", script, join(root, "fixtures", "sample.md").replace(".md", ".txt")]);
    expect(proc.exitCode).not.toBe(0);
  });
});
