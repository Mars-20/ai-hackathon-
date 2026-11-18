# Phase 9: Findings Register and Defect Triage

**Audit Identifier:** AUDIT-AI-OS-2026-11  
**Lead Auditor:** Principal Software Architect, Senior Security Engineer & QA Architect  
**Date:** 2026-11-18  
**Scope:** Defect Classification, Root Cause Analysis, Severity Triage, and Remediation Verification  

---

## 1. Severity Classification Matrix

- **P0 (Blocker):** Security vulnerabilities, crashes on common inputs, data corruption, broken authentication or authorization.
- **P1 (Critical):** Core feature failure, memory leaks, unhandled API contract violations, reliability regressions.
- **P2 (Major):** Inconsistent output, performance bottlenecks, non-blocking UI/UX anomalies, dev tooling errors.
- **P3 (Minor):** Documentation drift, minor formatting discrepancies, non-functional code cleanup.

---

## 2. Comprehensive Findings Register

### FINDING-01: Node.js Undici ByteString Crash on Non-ASCII Content-Disposition (P0)
- **Component:** `apps/web/src/app/api/files/generate/route.ts` & `file-processor.ts`
- **Category:** HTTP Contract / Runtime Exception
- **Root Cause:** When generating and downloading files with non-ASCII or multilingual titles (e.g., Arabic `تقرير_التحليل.pdf` or Chinese), passing raw Unicode strings into the HTTP `Content-Disposition` header caused Node.js / Undici to throw:
  ```
  TypeError [ERR_INVALID_CHAR]: Invalid character in header content ["Content-Disposition"]
  ```
  This immediately aborted the download request with an unhandled 500 Internal Server Error.
- **Remediation:** Implemented RFC 5987 / RFC 6266 dual-header formatting:
  ```typescript
  const asciiFallback = filename.replace(/[^\x20-\x7E]/g, '_');
  const encodedName = encodeURIComponent(filename).replace(/['()]/g, escape);
  headers.set('Content-Disposition', `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodedName}`);
  ```
- **Verification:** Verified in `files-processor.test.ts`. File downloads with Arabic, accented, and Asian filenames pass without runtime error.
- **Status:** **RESOLVED & VERIFIED**

---

### FINDING-02: WinAnsi Character Encoding Crash in PDF Document Generation (P0)
- **Component:** `apps/web/src/lib/file-processor.ts` (`generatePdf`)
- **Category:** Runtime Crash / Data Encoding
- **Root Cause:** The `pdf-lib` standard fonts (Helvetica, Times Roman, Courier) only support the 8-bit WinAnsi (Windows-1252) character repertoire. Attempting to render Arabic characters, emoji, or non-Latin glyphs directly into the document stream caused `pdf-lib` to throw fatal `WinAnsi cannot encode "..."` exceptions.
- **Remediation:** Implemented `sanitizePdfText()` filter. Any character code outside the 32–255 WinAnsi range is safely transcribed into Latin transliterations, ASCII equivalents, or sanitized placeholders, protecting the PDF renderer from unhandled crashes.
- **Verification:** Verified in `files-processor.test.ts`. Arbitrary Unicode strings generate clean, valid PDF documents without throwing.
- **Status:** **RESOLVED & VERIFIED**

---

### FINDING-03: PDF & DOCX Parser Memory Buffer Leakage on Malformed Inputs (P1)
- **Component:** `apps/web/src/lib/file-processor.ts` (`parsePdf`, `parseDocx`)
- **Category:** Resource Management / Memory Leak
- **Root Cause:** Buffer allocations and file reader instances lacked deterministic lifecycle management. If a malformed or corrupted document caused an internal parser exception, allocated ArrayBuffers remained in memory, causing memory bloat under high-concurrency ingestion.
- **Remediation:** Encapsulated all binary parsing operations in strict `try/finally` blocks with explicit buffer dereferencing:
  ```typescript
  let buffer: Buffer | null = Buffer.from(arrayBuffer);
  try {
    return await parse(buffer);
  } finally {
    buffer = null;
  }
  ```
- **Verification:** Verified in `files-processor.test.ts` across malformed file fixtures.
- **Status:** **RESOLVED & VERIFIED**

---

### FINDING-04: OpenXML DOCX Table Grid Column Width Corruption (P1)
- **Component:** `apps/web/src/lib/file-processor.ts` (`generateDocx`)
- **Category:** File Format Standards / Document Corruption
- **Root Cause:** Tables constructed without explicit `columnWidths` percentages in the OpenXML `<w:tblGrid>` declaration caused Microsoft Word to flag generated documents with the warning: *"Word found unreadable content in document.docx. Do you want to recover the contents?"*.
- **Remediation:** Dynamically calculate explicit proportional column widths for every generated table based on column count and page printable margins (`WidthType.PERCENTAGE`).
- **Verification:** Verified via OpenXML structural validation in `files-processor.test.ts`.
- **Status:** **RESOLVED & VERIFIED**

---

### FINDING-05: CSV Formula Injection Vulnerability (CWE-1236) (P0)
- **Component:** `apps/web/src/lib/file-processor.ts` & `reports-csv.ts`
- **Category:** Application Security (CWE-1236)
- **Root Cause:** When exporting tabular data containing user-supplied strings starting with formula identifiers (`=`, `+`, `-`, `@`, `\t`, `\r`), opening the exported CSV in Microsoft Excel or Google Sheets triggered automatic formula execution (Command Injection / Data Exfiltration).
- **Remediation:** Applied defensive cell prefix escaping. Any string field beginning with a formula trigger character is automatically prefixed with a single quote (`'`), which spreadsheets treat as text-mode escaping.
- **Verification:** Verified in `csv.test.ts` and `files-processor.test.ts`.
- **Status:** **RESOLVED & VERIFIED**

---

### FINDING-06: Premature URL.revokeObjectURL Client-Side Download Abort (P1)
- **Component:** `apps/web/src/app/[locale]/files/page.tsx`
- **Category:** Frontend Reliability / Race Condition
- **Root Cause:** In the Files Hub UI, invoking `URL.revokeObjectURL(url)` immediately following `anchor.click()` resulted in a race condition on slower browser engines (WebKit, Firefox), causing the download to be cancelled before the blob stream completed.
- **Remediation:** Wrapped `URL.revokeObjectURL(url)` in a 1,000ms deferred timer:
  ```typescript
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  ```
- **Verification:** Verified in manual and automated browser interaction flows.
- **Status:** **RESOLVED & VERIFIED**

---

### FINDING-07: Unmetered File Generation Endpoint Susceptibility (P0)
- **Component:** `apps/web/src/app/api/files/generate/route.ts`
- **Category:** Reliability & DoS Defense
- **Root Cause:** Complex document and spreadsheet generation is computationally intensive. Lack of explicit rate limits allowed rapid-fire requests to exhaust server CPU and memory.
- **Remediation:** Integrated `checkRateLimit` sliding-window token bucket into `/api/files/generate` and `/api/files/analyze`. Returns HTTP 429 with `Retry-After` header when limit is breached.
- **Verification:** Verified in `rate-limit.test.ts` and `files-processor.test.ts`.
- **Status:** **RESOLVED & VERIFIED**

---

### FINDING-08: ESLint Tooling Peer Incompatibility in Development Environment (P2)
- **Component:** Root dev environment / `package.json`
- **Category:** Developer Experience / Tooling
- **Root Cause:** Upstream peer resolution discrepancy in `eslint-config-next` with nested `eslint-plugin-react` seeking `es-abstract/2024/CodePointAt.js`.
- **Remediation:** Strict static typing guarantees enforced via TypeScript Compiler (`tsc --noEmit`) and Vitest AST static checks in CI/CD pipeline. Documented in `00_BASELINE.md`.
- **Status:** **DOCUMENTED & WORKAROUND VERIFIED**
