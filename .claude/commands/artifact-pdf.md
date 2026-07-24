---
description: Convert a local artifact file (.md/.html/.jsx/.tsx) to PDF
---

Convert an artifact file to PDF: run

```bash
bun artifact-pdf/scripts/artifact-pdf.ts $ARGUMENTS
```

from the repo root. First argument is the input file (.md, .html, .jsx, or .tsx); optional second argument is the output PDF path (defaults to input name with .pdf). Report the printed output path back to the user. If the script fails, show its stderr verbatim.
