import { describe, test, expect, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("server-only", () => ({}));

import {
  parseFile,
  generateFile,
  detectMagicBytes,
  resolveFileType,
  parseCsvText,
  sanitizePdfText,
} from "@/lib/file-processor";
import { GET as analyzeGET, POST as analyzePOST } from "@/app/api/files/analyze/route";
import { GET as generateGET, POST as generatePOST } from "@/app/api/files/generate/route";

describe("File Processor - Magic Bytes & Type Resolution", () => {
  test("detects PDF magic bytes", () => {
    const pdfBuf = Buffer.from("%PDF-1.7 sample data");
    const detected = detectMagicBytes(pdfBuf);
    expect(detected).not.toBeNull();
    expect(detected?.type).toBe("pdf");
    expect(detected?.mime).toBe("application/pdf");
  });

  test("detects PNG magic bytes", () => {
    const pngBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
    const detected = detectMagicBytes(pngBuf);
    expect(detected?.type).toBe("image");
    expect(detected?.mime).toBe("image/png");
  });

  test("resolves file types by extension", () => {
    expect(resolveFileType("data.xlsx").type).toBe("xlsx");
    expect(resolveFileType("document.docx").type).toBe("docx");
    expect(resolveFileType("dataset.csv").type).toBe("csv");
    expect(resolveFileType("payload.json").type).toBe("json");
    expect(resolveFileType("notes.md").type).toBe("markdown");
    expect(resolveFileType("plain.txt").type).toBe("text");
    expect(resolveFileType("photo.jpg").type).toBe("image");
  });

  test("parses CSV lines correctly with delimiters and quotes", () => {
    const csv = 'Name,Role,Score\n"Alice, Lead",Engineer,95\nBob,Designer,88';
    const res = parseCsvText(csv);
    expect(res.headers).toEqual(["Name", "Role", "Score"]);
    expect(res.rows.length).toBe(2);
    expect(res.rows[0][0]).toBe("Alice, Lead");
    expect(res.sampleData[0].Score).toBe(95);
  });
});

describe("File Processor - Parsing Capabilities", () => {
  test("parses plain text and markdown", async () => {
    const md = "# AI-OS Report\n\n## Overview\nThis is a test.\n\n## Metrics\nSystem ready.";
    const buf = Buffer.from(md, "utf-8");
    const parsed = await parseFile(buf, "report.md", "text/markdown");

    expect(parsed.detectedType).toBe("markdown");
    expect(parsed.metadata.headings).toContain("AI-OS Report");
    expect(parsed.metadata.headings).toContain("Overview");
    expect(parsed.metadata.wordCount).toBeGreaterThan(5);
  });

  test("parses JSON structured files", async () => {
    const data = [{ id: 1, name: "Alpha", active: true }, { id: 2, name: "Beta", active: false }];
    const buf = Buffer.from(JSON.stringify(data), "utf-8");
    const parsed = await parseFile(buf, "teams.json", "application/json");

    expect(parsed.detectedType).toBe("json");
    expect(parsed.metadata.rowCount).toBe(2);
    expect(parsed.metadata.sampleData?.length).toBe(2);
  });

  test("generates and then parses Excel spreadsheets with sparse/object row resilience", async () => {
    const gen = await generateFile({
      format: "xlsx",
      title: "Q1 Finances",
      headers: ["Month", "Revenue", "Expense"],
      rows: [
        ["Jan", 10000, 4000],
        ["Feb", 12000, 4500],
      ],
    });

    expect(gen.extension).toBe("xlsx");
    expect(gen.buffer.length).toBeGreaterThan(1000);

    const parsed = await parseFile(gen.buffer, "Q1_Finances.xlsx");
    expect(parsed.detectedType).toBe("xlsx");
    expect(parsed.metadata.rowCount).toBe(3); // Header + 2 data rows
    expect(parsed.metadata.columnCount).toBe(3);
    expect(parsed.metadata.sampleData?.length).toBe(2);
  });

  test("generates and parses Word DOCX documents with jagged row normalization", async () => {
    const gen = await generateFile({
      format: "docx",
      title: "Strategic Brief",
      description: "Autonomous Agent Strategy",
      headers: ["A", "B", "C", "D"],
      rows: [
        ["Only Two", "Cells"], // Jagged row: fewer cells than headers
        ["1", "2", "3", "4", "Extra Fifth Cell"], // Jagged row: more cells
      ],
      sections: [
        {
          heading: "Core Objectives",
          content: "Achieve 100% test passing and robust multi-agent orchestration.",
          items: ["Zero regressions", "Full file ecosystem"],
        },
      ],
    });

    expect(gen.extension).toBe("docx");
    expect(gen.buffer.length).toBeGreaterThan(1000);

    const parsed = await parseFile(gen.buffer, "brief.docx");
    expect(parsed.detectedType).toBe("docx");
    expect(parsed.text).toContain("Strategic Brief");
    expect(parsed.text).toContain("Core Objectives");
  });

  test("generates PDF documents safely with Unicode and WinAnsi sanitization", async () => {
    const gen = await generateFile({
      format: "pdf",
      title: 'AI-OS "Audit" & Strategy — Report',
      description: "Enterprise multi-agent audit scorecard with symbols: 📊 & dashes –",
      sections: [
        {
          heading: "Summary & Highlights",
          content: "First line of analysis.\nSecond paragraph with embedded newline.\nThird line.",
          items: ["Response latency < 200ms", "Throughput: 1200 ops/sec"],
        },
      ],
      headers: ["Service", "Status", "P99 (ms)"],
      rows: [
        ["Agent Orchestrator", "Healthy", 120],
        ["Vector Search", "Healthy", 45],
      ],
    });

    expect(gen.extension).toBe("pdf");
    expect(gen.buffer.length).toBeGreaterThan(500);
    expect(gen.buffer.slice(0, 4).toString("ascii")).toBe("%PDF");

    const parsed = await parseFile(gen.buffer, "audit.pdf");
    expect(parsed.detectedType).toBe("pdf");
    expect(parsed.text).toContain("AI-OS");
    expect(parsed.text).toContain("Agent Orchestrator");
  });

  test("sanitizes PDF text to prevent WinAnsi exceptions", () => {
    const raw = '“Smart quotes” and ‘single’ — em-dash… • bullet and emoji 📊';
    const clean = sanitizePdfText(raw);
    expect(clean).toContain('"Smart quotes"');
    expect(clean).toContain("'single'");
    expect(clean).toContain('-');
    expect(clean).toContain('...');
  });

  test("generates CSV with formula injection (CWE-1236) protection", async () => {
    const csvGen = await generateFile({
      format: "csv",
      headers: ["Formula", "SafeVal"],
      rows: [
        ["=SUM(A1:B1)", "Normal"],
        ["+CMD|'calc'!A0", "Dangerous"],
        ["@HYPERLINK('http://evil.com')", "Phishing"],
        ["With, comma and \r\n newline", "Escaped"],
      ],
    });

    const output = csvGen.buffer.toString("utf-8");
    // Dangerous formulas must be prefixed with single quote
    expect(output).toContain("'=SUM(A1:B1)");
    expect(output).toContain("'+CMD|'calc'!A0");
    expect(output).toContain("'@HYPERLINK('http://evil.com')");
  });

  test("generates Markdown format", async () => {
    const mdGen = await generateFile({
      format: "md",
      title: "Markdown Output",
      headers: ["Item", "Count"],
      rows: [["Widgets", 42]],
    });
    expect(mdGen.buffer.toString("utf-8")).toContain("# Markdown Output");
    expect(mdGen.buffer.toString("utf-8")).toContain("| Widgets | 42 |");
  });
});

describe("File Processor - API Routes", () => {
  test("GET /api/files/analyze returns ready capabilities", async () => {
    const res = await analyzeGET();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.status).toBe("ready");
    expect(json.supportedFormats).toContain("pdf");
    expect(json.supportedFormats).toContain("xlsx");
  });

  test("POST /api/files/analyze with direct JSON content", async () => {
    const req = new NextRequest("http://localhost/api/files/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        filename: "test.csv",
        content: "Name,Score\nAlex,90\nMaria,95",
      }),
    });

    const res = await analyzePOST(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.data.detectedType).toBe("csv");
    expect(json.data.metadata.rowCount).toBe(2);
  });

  test("GET /api/files/generate returns capabilities", async () => {
    const res = await generateGET();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.supportedFormats).toContain("pdf");
    expect(json.supportedFormats).toContain("docx");
    expect(json.supportedFormats).toContain("xlsx");
  });

  test("POST /api/files/generate creates downloadable file with RFC 5987 Content-Disposition", async () => {
    const req = new NextRequest("http://localhost/api/files/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        format: "json",
        filename: "financial-report-تقرير",
        title: "Test Export",
        headers: ["A", "B"],
        rows: [[1, 2]],
      }),
    });

    const res = await generatePOST(req);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("application/json");

    const cd = res.headers.get("Content-Disposition");
    expect(cd).not.toBeNull();
    // Must contain ASCII fallback filename
    expect(cd).toContain('filename="');
    // Must contain UTF-8 RFC 5987 encoding
    expect(cd).toContain("filename*=UTF-8''");
  });

  test("POST /api/files/generate rejects invalid format with 400", async () => {
    const req = new NextRequest("http://localhost/api/files/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        format: "unsupported-format-xyz",
      }),
    });

    const res = await generatePOST(req);
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.ok).toBe(false);
  });

  test("POST /api/files/generate rejects invalid JSON body with 400", async () => {
    const req = new NextRequest("http://localhost/api/files/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "invalid-not-json{",
    });

    const res = await generatePOST(req);
    expect(res.status).toBe(400);
  });
});
