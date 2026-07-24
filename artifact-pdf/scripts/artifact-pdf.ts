#!/usr/bin/env bun
/**
 * artifact-pdf: convert a local Claude artifact (.md / .html / .jsx / .tsx) to PDF.
 *
 * Routing:
 *   .md          -> pandoc --pdf-engine=weasyprint
 *   .html        -> Playwright headless Chromium (file://, print media, A4)
 *   .jsx / .tsx  -> bundled with Bun.build into a self-contained HTML, then Playwright
 *
 * Usage: bun artifact-pdf.ts <input> [output.pdf]
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";

const SUPPORTED = [".md", ".html", ".jsx", ".tsx"] as const;
type SupportedExt = (typeof SUPPORTED)[number];

function fail(msg: string): never {
  console.error(`artifact-pdf: ${msg}`);
  process.exit(1);
}

function parseArgs(argv: string[]): { input: string; output: string; ext: SupportedExt } {
  const [inputArg, outputArg] = argv;
  if (!inputArg) fail("usage: artifact-pdf <input.{md,html,jsx,tsx}> [output.pdf]");
  if (/^https?:\/\//i.test(inputArg)) {
    fail("input is a URL — this script is local-files-only. Fetch it with WebFetch first (it uses the user's claude.ai login and saves the HTML locally), then run this on that file.");
  }
  const input = resolve(inputArg);
  if (!existsSync(input)) fail(`input not found: ${input}`);
  const ext = extname(input).toLowerCase();
  if (!(SUPPORTED as readonly string[]).includes(ext)) {
    fail(`unsupported extension "${ext}" — supported: ${SUPPORTED.join(", ")}`);
  }
  const output = resolve(outputArg ?? input.replace(/\.[^.]+$/, ".pdf"));
  if (!output.endsWith(".pdf")) fail(`output must end in .pdf: ${output}`);
  return { input, output, ext: ext as SupportedExt };
}

async function mdToPdf(input: string, output: string): Promise<void> {
  const proc = Bun.spawn(
    // uncompressed PDF objects keep the page tree greppable for validation
    ["pandoc", input, "--pdf-engine=weasyprint", "--pdf-engine-opt=--uncompressed-pdf", "-V", "margin=1cm", "-o", output],
    { stdout: "inherit", stderr: "inherit" },
  );
  if ((await proc.exited) !== 0) fail("pandoc/weasyprint render failed");
}

async function htmlToPdf(htmlPath: string, output: string): Promise<void> {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(pathToFileURL(htmlPath).href, { waitUntil: "networkidle" });
    // Claude artifacts render inside a sandboxed iframe, so outer-doc CSS can't
    // reach the content. Loop every frame and force-expand collapsed <details>
    // (accordions) — otherwise their answers print blank. Harmless when absent.
    await page.waitForTimeout(1500);
    for (const frame of page.frames()) {
      try {
        await frame.addStyleTag({
          content:
            "details>*{display:block!important;height:auto!important;overflow:visible!important;visibility:visible!important}details{page-break-inside:avoid}summary::marker,summary::-webkit-details-marker{display:none}",
        });
        await frame.evaluate(() => {
          document
            .querySelectorAll("details")
            .forEach((d) => ((d as HTMLDetailsElement).open = true));
        });
      } catch {
        // cross-origin or detached frame — nothing we can inject into; skip
      }
    }
    await page.emulateMedia({ media: "print" });
    await page.pdf({
      path: output,
      format: "A4",
      printBackground: true,
      margin: { top: "1cm", right: "1cm", bottom: "1cm", left: "1cm" },
    });
  } finally {
    await browser.close();
  }
}

/** Bundle a self-contained React artifact (default export = component) into one HTML file. */
async function reactToHtml(input: string, workDir: string): Promise<string> {
  // copy the artifact into the work dir so its react imports resolve from the repo's node_modules
  const localCopy = join(workDir, basename(input));
  writeFileSync(localCopy, readFileSync(input));
  const entry = join(workDir, "entry.tsx");
  writeFileSync(
    entry,
    `import { createRoot } from "react-dom/client";
import App from ${JSON.stringify(localCopy)};
createRoot(document.getElementById("root")!).render(<App />);`,
  );
  const result = await Bun.build({ entrypoints: [entry], minify: true });
  if (!result.success) {
    for (const log of result.logs) console.error(log);
    fail("bundling React artifact failed");
  }
  const js = await result.outputs[0].text();
  const htmlPath = join(workDir, `${basename(input)}.html`);
  writeFileSync(
    htmlPath,
    `<!doctype html><html><head><meta charset="utf-8"></head><body><div id="root"></div><script>${js}</script></body></html>`,
  );
  return htmlPath;
}

const { input, output, ext } = parseArgs(process.argv.slice(2));

if (ext === ".md") {
  await mdToPdf(input, output);
} else if (ext === ".html") {
  await htmlToPdf(input, output);
} else {
  // work dir lives next to this script so Bun.build can resolve react from the repo's node_modules
  const workDir = mkdtempSync(join(import.meta.dir, ".work-"));
  try {
    await htmlToPdf(await reactToHtml(input, workDir), output);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}
console.log(output);
