---
name: artifact-pdf
description: Convert a local Claude artifact file (markdown, self-contained HTML, or a self-contained React .jsx/.tsx component) into a PDF. Use whenever the user asks to "make a PDF of", "export to PDF", "print", or "convert" an artifact/report/page they have as a local file. Routes .md through pandoc+weasyprint and .html/.jsx/.tsx through headless Chromium (A4, print media, backgrounds on, 1cm margins). Do NOT use for authenticated artifact URLs — local files only.
---

# artifact-pdf

Single entry point (run from repo root):

```bash
bun artifact-pdf/scripts/artifact-pdf.ts <input> [output.pdf]
```

- Input must be a local `.md`, `.html`, `.jsx`, or `.tsx` file. Any other extension fails loudly — do not work around it; tell the user.
- Output defaults to the input path with `.pdf`.
- `.md` → `pandoc --pdf-engine=weasyprint`. Requires `pandoc` and `weasyprint` on PATH (`brew install pandoc pango && uv tool install weasyprint`).
- `.html` → Playwright headless Chromium: `file://` load with `networkidle`, `emulateMedia({media:'print'})`, A4, `printBackground: true`, 1cm margins.
- `.jsx`/`.tsx` → bundled with `Bun.build` (default export must be the component), wrapped in HTML, then the same Chromium path. React artifacts needing external CDNs won't work — inline everything.

If a rendered PDF looks wrong (blank page, missing styles), open the source HTML in a browser first to separate content bugs from render bugs.

Smoke test: `bun test artifact-pdf/tests/smoke.test.ts` (also runs in Lefthook pre-push).
