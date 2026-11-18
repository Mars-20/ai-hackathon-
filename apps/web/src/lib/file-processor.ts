import 'server-only';
import { PDFParse } from 'pdf-parse';
import * as mammoth from 'mammoth';
import {
  Document,
  Paragraph,
  TextRun,
  HeadingLevel,
  Table,
  TableRow,
  TableCell,
  WidthType,
  BorderStyle,
  Packer,
  AlignmentType,
} from 'docx';
import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';
import ExcelJS from 'exceljs';

export type SupportedFileType =
  | 'pdf'
  | 'docx'
  | 'xlsx'
  | 'csv'
  | 'json'
  | 'markdown'
  | 'text'
  | 'code'
  | 'image'
  | 'unknown';

export interface FileSection {
  heading?: string;
  content?: string;
  items?: string[];
}

export interface FileGenerateRequest {
  format: 'pdf' | 'docx' | 'xlsx' | 'csv' | 'json' | 'md' | 'txt';
  filename?: string;
  title?: string;
  description?: string;
  sections?: FileSection[];
  headers?: string[];
  rows?: Array<Array<string | number | boolean | null | undefined>>;
  rawContent?: string;
  jsonData?: Record<string, unknown> | Array<unknown>;
}

export interface FileGenerateResult {
  buffer: Buffer;
  mimeType: string;
  filename: string;
  extension: string;
}

export interface ParsedFileResult {
  filename: string;
  mimeType: string;
  detectedType: SupportedFileType;
  extension: string;
  sizeBytes: number;
  text: string;
  previewSnippet: string;
  metadata: {
    pageCount?: number;
    wordCount?: number;
    lineCount?: number;
    rowCount?: number;
    columnCount?: number;
    sheetNames?: string[];
    dimensions?: { width: number; height: number };
    title?: string;
    author?: string;
    headings?: string[];
    sampleData?: Array<Record<string, unknown>> | Array<Array<unknown>>;
    confidence?: string;
    [key: string]: unknown;
  };
}

// ── Magic Bytes Detection ──────────────────────────────────────────────────
export function detectMagicBytes(buffer: Buffer): { mime: string; ext: string; type: SupportedFileType } | null {
  if (!buffer || buffer.length < 4) return null;

  // PDF: %PDF (0x25, 0x50, 0x44, 0x46)
  if (buffer[0] === 0x25 && buffer[1] === 0x50 && buffer[2] === 0x44 && buffer[3] === 0x46) {
    return { mime: 'application/pdf', ext: 'pdf', type: 'pdf' };
  }

  // PNG: \x89PNG\r\n\x1a\n
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { mime: 'image/png', ext: 'png', type: 'image' };
  }

  // JPEG: \xFF\xD8\xFF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mime: 'image/jpeg', ext: 'jpg', type: 'image' };
  }

  // GIF: GIF87a or GIF89a
  if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x38) {
    return { mime: 'image/gif', ext: 'gif', type: 'image' };
  }

  // WEBP: RIFF....WEBP
  if (
    buffer.length >= 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return { mime: 'image/webp', ext: 'webp', type: 'image' };
  }

  // ZIP / OpenXML (docx/xlsx): PK\x03\x04
  if (buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04) {
    return null; // Will be resolved by filename extension or structure
  }

  return null;
}

// ── File Type Resolver ────────────────────────────────────────────────────
export function resolveFileType(
  filename: string,
  declaredMime?: string,
  buffer?: Buffer
): { type: SupportedFileType; ext: string; mime: string } {
  const ext = (filename.split('.').pop() || '').toLowerCase();

  // Check magic bytes first if buffer provided
  if (buffer) {
    const magic = detectMagicBytes(buffer);
    if (magic) {
      return { type: magic.type, ext: magic.ext, mime: magic.mime };
    }
  }

  // Match by extension
  switch (ext) {
    case 'pdf':
      return { type: 'pdf', ext: 'pdf', mime: 'application/pdf' };
    case 'docx':
    case 'doc':
      return {
        type: 'docx',
        ext: 'docx',
        mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      };
    case 'xlsx':
    case 'xls':
      return {
        type: 'xlsx',
        ext: 'xlsx',
        mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      };
    case 'csv':
      return { type: 'csv', ext: 'csv', mime: 'text/csv' };
    case 'tsv':
      return { type: 'csv', ext: 'tsv', mime: 'text/tab-separated-values' };
    case 'json':
    case 'jsonl':
      return { type: 'json', ext: 'json', mime: 'application/json' };
    case 'md':
    case 'markdown':
      return { type: 'markdown', ext: 'md', mime: 'text/markdown' };
    case 'txt':
    case 'log':
    case 'rtf':
      return { type: 'text', ext: 'txt', mime: 'text/plain' };
    case 'png':
    case 'jpg':
    case 'jpeg':
    case 'gif':
    case 'webp':
    case 'svg':
      return { type: 'image', ext, mime: declaredMime || `image/${ext === 'svg' ? 'svg+xml' : ext}` };
    case 'js':
    case 'ts':
    case 'tsx':
    case 'jsx':
    case 'py':
    case 'sql':
    case 'html':
    case 'xml':
    case 'css':
      return { type: 'code', ext, mime: 'text/plain' };
    default:
      if (declaredMime?.startsWith('image/')) {
        return { type: 'image', ext: ext || 'png', mime: declaredMime };
      }
      if (declaredMime?.includes('json')) {
        return { type: 'json', ext: 'json', mime: declaredMime };
      }
      if (declaredMime?.includes('text') || declaredMime?.includes('csv')) {
        return { type: 'text', ext: ext || 'txt', mime: declaredMime };
      }
      return { type: 'unknown', ext: ext || 'bin', mime: declaredMime || 'application/octet-stream' };
  }
}

// ── Basic Image Dimension Extraction ──────────────────────────────────────
function getImageDimensions(buffer: Buffer): { width: number; height: number } | undefined {
  try {
    // PNG: IHDR width (bytes 16-19), height (bytes 20-23)
    if (buffer.length >= 24 && buffer[0] === 0x89 && buffer[1] === 0x50) {
      const width = buffer.readUInt32BE(16);
      const height = buffer.readUInt32BE(20);
      return { width, height };
    }
    // JPEG: Scan for SOF markers (0xFF, 0xC0 .. 0xC3)
    if (buffer.length >= 4 && buffer[0] === 0xff && buffer[1] === 0xd8) {
      let offset = 2;
      while (offset < buffer.length - 8) {
        if (buffer[offset] !== 0xff) {
          offset++;
          continue;
        }
        const marker = buffer[offset + 1];
        // Stop scanning if we hit Start of Scan (0xDA) or End of Image (0xD9)
        if (marker === 0xda || marker === 0xd9) break;
        if (marker >= 0xc0 && marker <= 0xc3) {
          const height = buffer.readUInt16BE(offset + 5);
          const width = buffer.readUInt16BE(offset + 7);
          return { width, height };
        }
        const len = buffer.readUInt16BE(offset + 2);
        if (len < 2) break;
        offset += 2 + len;
      }
    }
  } catch {
    // Fall back gracefully
  }
  return undefined;
}

// ── CSV Parser Helper ─────────────────────────────────────────────────────
export function parseCsvText(text: string): { headers: string[]; rows: string[][]; sampleData: Array<Record<string, unknown>> } {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return { headers: [], rows: [], sampleData: [] };

  // Detect delimiter
  const firstLine = lines[0];
  const delimiter = firstLine.includes('\t') ? '\t' : firstLine.includes(';') ? ';' : ',';

  const parseLine = (line: string): string[] => {
    const row: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === delimiter && !inQuotes) {
        row.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    row.push(cur.trim());
    return row;
  };

  const headers = parseLine(lines[0]);
  const rows: string[][] = [];
  const sampleData: Array<Record<string, unknown>> = [];

  for (let i = 1; i < lines.length; i++) {
    const cells = parseLine(lines[i]);
    rows.push(cells);
    if (sampleData.length < 25) {
      const record: Record<string, unknown> = {};
      headers.forEach((h, idx) => {
        const val = cells[idx];
        const num = Number(val);
        record[h || `col_${idx + 1}`] = !isNaN(num) && val !== '' ? num : val;
      });
      sampleData.push(record);
    }
  }

  return { headers, rows, sampleData };
}

// ── Main File Parser ──────────────────────────────────────────────────────
export async function parseFile(
  buffer: Buffer,
  filename: string,
  declaredMime?: string
): Promise<ParsedFileResult> {
  const { type, ext, mime } = resolveFileType(filename, declaredMime, buffer);
  const sizeBytes = buffer.length;

  let text = '';
  const metadata: ParsedFileResult['metadata'] = {
    confidence: 'high',
  };

  try {
    switch (type) {
      case 'pdf': {
        const parser = new PDFParse({ data: buffer });
        try {
          await parser.load();
          const textResult = await parser.getText();
          const docInfo = ((await parser.getInfo().catch(() => ({}))) || {}) as Record<string, unknown>;

          if (typeof textResult === 'string') {
            text = textResult;
          } else if (textResult && Array.isArray(textResult.pages)) {
            text = textResult.pages.map((p) => p.text).join('\n\n');
            metadata.pageCount = textResult.pages.length;
          } else {
            text = String(textResult?.text || '');
          }

          if (docInfo && typeof docInfo === 'object') {
            if (docInfo.Title) metadata.title = String(docInfo.Title);
            if (docInfo.Author) metadata.author = String(docInfo.Author);
            if (docInfo.total && !metadata.pageCount) metadata.pageCount = Number(docInfo.total);
          }
        } finally {
          await parser.destroy().catch(() => {});
        }
        break;
      }

      case 'docx': {
        const rawRes = await mammoth.extractRawText({ buffer });
        text = rawRes.value || '';
        // Extract basic headings from lines starting with uppercase or short title
        const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
        const headings = lines.filter((l) => l.length < 60 && !l.endsWith('.') && /^[A-Z0-9\u0600-\u06FF]/.test(l));
        if (headings.length > 0) {
          metadata.headings = headings.slice(0, 10);
        }
        break;
      }

      case 'xlsx': {
        const workbook = new ExcelJS.Workbook();
        await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);

        const sheetNames: string[] = [];
        let totalRows = 0;
        let totalCols = 0;
        const textParts: string[] = [];
        const sampleRecords: Array<Record<string, unknown>> = [];

        workbook.eachSheet((sheet, sheetId) => {
          sheetNames.push(sheet.name);
          textParts.push(`--- Sheet: ${sheet.name} ---`);
          totalRows += sheet.rowCount;

          const sheetHeaders: string[] = [];
          sheet.eachRow((row, rowNumber) => {
            let cleanValues: string[] = [];
            if (Array.isArray(row.values)) {
              // row.values is 1-indexed in ExcelJS when an array
              cleanValues = (row.values as unknown[])
                .slice(1)
                .map((v) => (v === null || v === undefined ? '' : String(v)));
            } else if (typeof row.values === 'object' && row.values !== null) {
              cleanValues = Object.values(row.values).map((v) =>
                v === null || v === undefined ? '' : String(v)
              );
            }

            if (rowNumber === 1) {
              cleanValues.forEach((v, idx) => sheetHeaders.push(v || `Col${idx + 1}`));
              totalCols = Math.max(totalCols, sheetHeaders.length);
            } else if (sheetId === 1 && sampleRecords.length < 25) {
              const record: Record<string, unknown> = {};
              sheetHeaders.forEach((h, idx) => {
                const cellVal = cleanValues[idx];
                const num = Number(cellVal);
                record[h] = !isNaN(num) && cellVal !== '' && cellVal !== undefined ? num : cellVal;
              });
              sampleRecords.push(record);
            }
            textParts.push(cleanValues.join('\t'));
          });
        });

        text = textParts.join('\n');
        metadata.sheetNames = sheetNames;
        metadata.rowCount = totalRows;
        metadata.columnCount = totalCols;
        metadata.sampleData = sampleRecords;
        break;
      }

      case 'csv': {
        text = buffer.toString('utf-8');
        const parsed = parseCsvText(text);
        metadata.rowCount = parsed.rows.length;
        metadata.columnCount = parsed.headers.length;
        metadata.sampleData = parsed.sampleData;
        break;
      }

      case 'json': {
        text = buffer.toString('utf-8');
        try {
          const parsedJson = JSON.parse(text);
          if (Array.isArray(parsedJson)) {
            metadata.rowCount = parsedJson.length;
            metadata.sampleData = parsedJson.slice(0, 20);
          } else if (typeof parsedJson === 'object' && parsedJson !== null) {
            metadata.headings = Object.keys(parsedJson).slice(0, 20);
            metadata.sampleData = [parsedJson];
          }
        } catch {
          // If JSON parse fails, raw text remains
        }
        break;
      }

      case 'markdown':
      case 'text':
      case 'code': {
        text = buffer.toString('utf-8');
        const lines = text.split('\n');
        metadata.lineCount = lines.length;
        if (type === 'markdown') {
          const mdHeadings = lines
            .filter((l) => l.startsWith('#'))
            .map((l) => l.replace(/^#+\s*/, '').trim())
            .slice(0, 15);
          metadata.headings = mdHeadings;
        }
        break;
      }

      case 'image': {
        const dims = getImageDimensions(buffer);
        if (dims) metadata.dimensions = dims;
        text = `[Image File: ${filename}, Size: ${(sizeBytes / 1024).toFixed(1)} KB${
          dims ? `, Dimensions: ${dims.width}x${dims.height}px` : ''
        }]`;
        break;
      }

      default: {
        // Unknown or binary: try utf-8, fallback to printable characters
        const candidate = buffer.toString('utf-8');
        const isMostlyText = candidate.slice(0, 500).split('').every((ch) => {
          const code = ch.charCodeAt(0);
          return code === 9 || code === 10 || code === 13 || (code >= 32 && code <= 65535);
        });

        if (isMostlyText) {
          text = candidate;
        } else {
          text = `[Binary File: ${filename}, MIME: ${mime}, Size: ${(sizeBytes / 1024).toFixed(1)} KB]`;
          metadata.confidence = 'low';
        }
        break;
      }
    }
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : String(error);
    text = `[Error parsing ${filename}: ${errMsg}]`;
    metadata.error = errMsg;
    metadata.confidence = 'error';
  }

  // Derive general metrics
  const words = text.trim().split(/\s+/).filter(Boolean);
  metadata.wordCount = words.length;
  if (!metadata.lineCount) {
    metadata.lineCount = text.split('\n').length;
  }

  const previewSnippet = text.length > 500 ? text.slice(0, 500) + '...' : text;

  return {
    filename,
    mimeType: mime,
    detectedType: type,
    extension: ext,
    sizeBytes,
    text,
    previewSnippet,
    metadata,
  };
}

// ── PDF Text Sanitizer (WinAnsi Safe) ─────────────────────────────────────
export function sanitizePdfText(str: string): string {
  if (!str) return '';
  return str
    .replace(/[\u2018\u2019]/g, "'") // curly single quotes
    .replace(/[\u201C\u201D]/g, '"') // curly double quotes
    .replace(/[\u2013\u2014]/g, '-') // en/em dashes
    .replace(/[\u2026]/g, '...')     // ellipsis
    .replace(/[\u2022\u25E6\u2043]/g, '-') // bullets
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '?'); // replace unencodable glyphs with safe fallback
}

// ── File Generator ────────────────────────────────────────────────────────
export async function generateFile(req: FileGenerateRequest): Promise<FileGenerateResult> {
  const sanitizedInput = (req.filename || 'ai-document')
    .replace(/[/\\?%*:|"<>]/g, '-')
    .replace(/[\r\n\t]/g, '')
    .trim();
  const baseName = (sanitizedInput.replace(/\.[^.]+$/, '') || 'document').slice(0, 100);
  const title = req.title || 'AI-OS Generated Document';
  const description = req.description || '';
  const sections = req.sections || [];
  const headers = req.headers || [];
  const rows = req.rows || [];

  switch (req.format) {
    case 'pdf': {
      const pdfDoc = await PDFDocument.create();
      const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
      const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

      const pageWidth = 595.28; // A4
      const pageHeight = 841.89;
      const margin = 50;
      const contentWidth = pageWidth - margin * 2;

      let currentPage = pdfDoc.addPage([pageWidth, pageHeight]);
      let y = pageHeight - margin;

      const ensureSpace = (needed: number) => {
        if (y - needed < margin) {
          currentPage = pdfDoc.addPage([pageWidth, pageHeight]);
          y = pageHeight - margin;
        }
      };

      // Header decoration
      currentPage.drawRectangle({
        x: margin,
        y: y - 2,
        width: contentWidth,
        height: 3,
        color: rgb(0.24, 0.45, 0.98), // Brand Blue
      });
      y -= 25;

      // Title
      ensureSpace(40);
      currentPage.drawText(sanitizePdfText(title), {
        x: margin,
        y,
        size: 20,
        font: boldFont,
        color: rgb(0.09, 0.12, 0.18),
      });
      y -= 25;

      // Description / Subtitle
      if (description) {
        ensureSpace(30);
        currentPage.drawText(sanitizePdfText(description), {
          x: margin,
          y,
          size: 11,
          font,
          color: rgb(0.39, 0.45, 0.55),
        });
        y -= 20;
      }

      // Metadata line
      ensureSpace(20);
      currentPage.drawText(sanitizePdfText(`Generated on ${new Date().toLocaleDateString()} | AI-OS Engine`), {
        x: margin,
        y,
        size: 9,
        font,
        color: rgb(0.6, 0.65, 0.7),
      });
      y -= 25;

      // Sections
      for (const section of sections) {
        if (section.heading) {
          ensureSpace(30);
          currentPage.drawText(sanitizePdfText(section.heading), {
            x: margin,
            y,
            size: 14,
            font: boldFont,
            color: rgb(0.15, 0.2, 0.3),
          });
          y -= 20;
        }

        if (section.content) {
          // Multi-paragraph wrap handling embedded newlines
          const paragraphs = section.content.split(/\r?\n/).filter((p) => p.trim().length > 0);
          for (const para of paragraphs) {
            const safePara = sanitizePdfText(para);
            const wordsList = safePara.split(/\s+/).filter(Boolean);
            let currentLine = '';
            for (const word of wordsList) {
              const testLine = currentLine ? `${currentLine} ${word}` : word;
              const textWidth = font.widthOfTextAtSize(testLine, 10);
              if (textWidth > contentWidth && currentLine) {
                ensureSpace(16);
                currentPage.drawText(currentLine, {
                  x: margin,
                  y,
                  size: 10,
                  font,
                  color: rgb(0.2, 0.25, 0.3),
                });
                y -= 14;
                currentLine = word;
              } else {
                currentLine = testLine;
              }
            }
            if (currentLine) {
              ensureSpace(16);
              currentPage.drawText(currentLine, {
                x: margin,
                y,
                size: 10,
                font,
                color: rgb(0.2, 0.25, 0.3),
              });
              y -= 18;
            }
          }
        }

        if (section.items && section.items.length > 0) {
          for (const item of section.items) {
            ensureSpace(16);
            currentPage.drawText(`-  ${sanitizePdfText(item)}`, {
              x: margin + 10,
              y,
              size: 10,
              font,
              color: rgb(0.25, 0.3, 0.35),
            });
            y -= 14;
          }
          y -= 8;
        }
      }

      // Tabular data if present
      if (headers.length > 0 && rows.length > 0) {
        ensureSpace(40);
        currentPage.drawText('Data Table', {
          x: margin,
          y,
          size: 12,
          font: boldFont,
          color: rgb(0.15, 0.2, 0.3),
        });
        y -= 18;

        const colWidth = contentWidth / headers.length;

        // Header row background
        currentPage.drawRectangle({
          x: margin,
          y: y - 4,
          width: contentWidth,
          height: 18,
          color: rgb(0.92, 0.94, 0.98),
        });

        // Headers
        headers.forEach((h, i) => {
          currentPage.drawText(sanitizePdfText(String(h)).slice(0, 18), {
            x: margin + i * colWidth + 4,
            y,
            size: 9,
            font: boldFont,
            color: rgb(0.1, 0.15, 0.25),
          });
        });
        y -= 18;

        // Rows
        for (const row of rows.slice(0, 40)) {
          ensureSpace(16);
          headers.forEach((_, i) => {
            const rawCell = row[i];
            const val = rawCell === null || rawCell === undefined ? '' : String(rawCell);
            currentPage.drawText(sanitizePdfText(val).slice(0, 20), {
              x: margin + i * colWidth + 4,
              y,
              size: 9,
              font,
              color: rgb(0.3, 0.35, 0.4),
            });
          });
          y -= 15;
        }
      }

      const pdfBytes = await pdfDoc.save();
      return {
        buffer: Buffer.from(pdfBytes),
        mimeType: 'application/pdf',
        filename: `${baseName}.pdf`,
        extension: 'pdf',
      };
    }

    case 'docx': {
      const docChildren: Array<Paragraph | Table> = [];

      // Document Title
      docChildren.push(
        new Paragraph({
          text: title,
          heading: HeadingLevel.TITLE,
          alignment: AlignmentType.START,
          spacing: { after: 120 },
        })
      );

      // Subtitle / Description
      if (description) {
        docChildren.push(
          new Paragraph({
            children: [
              new TextRun({
                text: description,
                italics: true,
                color: '64748B',
              }),
            ],
            spacing: { after: 200 },
          })
        );
      }

      // Sections
      for (const section of sections) {
        if (section.heading) {
          docChildren.push(
            new Paragraph({
              text: section.heading,
              heading: HeadingLevel.HEADING_2,
              spacing: { before: 240, after: 120 },
            })
          );
        }

        if (section.content) {
          docChildren.push(
            new Paragraph({
              text: section.content,
              spacing: { after: 140 },
            })
          );
        }

        if (section.items && section.items.length > 0) {
          for (const item of section.items) {
            docChildren.push(
              new Paragraph({
                text: item,
                bullet: { level: 0 },
                spacing: { after: 60 },
              })
            );
          }
        }
      }

      // Table if present
      if (headers.length > 0 && rows.length > 0) {
        docChildren.push(
          new Paragraph({
            text: 'Data Summary',
            heading: HeadingLevel.HEADING_3,
            spacing: { before: 200, after: 100 },
          })
        );

        const tableRows: TableRow[] = [
          new TableRow({
            tableHeader: true,
            children: headers.map(
              (h) =>
                new TableCell({
                  children: [new Paragraph({ children: [new TextRun({ text: h, bold: true, color: 'FFFFFF' })] })],
                  shading: { fill: '1E293B' },
                })
            ),
          }),
        ];

        for (const row of rows.slice(0, 100)) {
          // Normalize row cells to match headers.length exactly to prevent corrupt OpenXML table grids
          const cells = headers.map((_, colIdx) => {
            const raw = row[colIdx];
            return new TableCell({
              children: [new Paragraph(raw === null || raw === undefined ? '' : String(raw))],
            });
          });
          tableRows.push(new TableRow({ children: cells }));
        }

        docChildren.push(
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: tableRows,
            borders: {
              top: { style: BorderStyle.SINGLE, size: 1, color: 'E2E8F0' },
              bottom: { style: BorderStyle.SINGLE, size: 1, color: 'E2E8F0' },
              left: { style: BorderStyle.NONE },
              right: { style: BorderStyle.NONE },
              insideHorizontal: { style: BorderStyle.SINGLE, size: 1, color: 'F1F5F9' },
              insideVertical: { style: BorderStyle.NONE },
            },
          })
        );
      }

      const doc = new Document({
        sections: [{ children: docChildren }],
      });

      const buffer = await Packer.toBuffer(doc);
      return {
        buffer,
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        filename: `${baseName}.docx`,
        extension: 'docx',
      };
    }

    case 'xlsx': {
      const workbook = new ExcelJS.Workbook();
      workbook.creator = 'AI-OS Engine';
      workbook.created = new Date();

      const worksheet = workbook.addWorksheet(title.slice(0, 30) || 'DataSheet', {
        views: [{ showGridLines: true }],
      });

      // Prepare headers
      const effectiveHeaders =
        headers.length > 0
          ? headers
          : rows[0]
          ? rows[0].map((_, idx) => `Column ${idx + 1}`)
          : ['Col1', 'Col2'];

      worksheet.columns = effectiveHeaders.map((h) => ({
        header: h,
        key: h,
        width: Math.max(h.length + 4, 15),
      }));

      // Header row styling
      const headerRow = worksheet.getRow(1);
      headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      headerRow.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF1E293B' },
      };
      headerRow.alignment = { vertical: 'middle', horizontal: 'center' };
      headerRow.height = 26;

      // Add data rows with alternating stripes
      rows.forEach((row, index) => {
        const addedRow = worksheet.addRow(row);
        addedRow.height = 20;
        if (index % 2 === 1) {
          addedRow.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: 'FFF8FAFC' },
          };
        }
      });

      const arrayBuffer = await workbook.xlsx.writeBuffer();
      return {
        buffer: Buffer.from(arrayBuffer),
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        filename: `${baseName}.xlsx`,
        extension: 'xlsx',
      };
    }

    case 'csv': {
      let csvContent = '';
      const escapeCell = (val: unknown): string => {
        if (val === null || val === undefined) return '';
        let s = String(val);
        // CWE-1236: Prevent CSV formula injection by prefixing with a single quote
        if (/^[=+\-@\t\r]/.test(s)) {
          s = `'${s}`;
        }
        if (s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
          return `"${s.replace(/"/g, '""')}"`;
        }
        return s;
      };

      if (headers.length > 0) {
        csvContent += headers.map(escapeCell).join(',') + '\n';
      }

      rows.forEach((row) => {
        csvContent += row.map(escapeCell).join(',') + '\n';
      });

      if (!headers.length && !rows.length && req.rawContent) {
        csvContent = req.rawContent;
      }

      return {
        buffer: Buffer.from(csvContent, 'utf-8'),
        mimeType: 'text/csv; charset=utf-8',
        filename: `${baseName}.csv`,
        extension: 'csv',
      };
    }

    case 'json': {
      let jsonPayload: unknown;
      if (req.jsonData) {
        jsonPayload = req.jsonData;
      } else if (headers.length > 0 && rows.length > 0) {
        jsonPayload = rows.map((r) => {
          const item: Record<string, unknown> = {};
          headers.forEach((h, i) => {
            item[h] = r[i];
          });
          return item;
        });
      } else if (req.rawContent) {
        try {
          jsonPayload = JSON.parse(req.rawContent);
        } catch {
          jsonPayload = { content: req.rawContent };
        }
      } else {
        jsonPayload = {
          title,
          description,
          sections,
          metadata: { generatedAt: new Date().toISOString() },
        };
      }

      const formatted = JSON.stringify(jsonPayload, null, 2);
      return {
        buffer: Buffer.from(formatted, 'utf-8'),
        mimeType: 'application/json; charset=utf-8',
        filename: `${baseName}.json`,
        extension: 'json',
      };
    }

    case 'md': {
      let md = `# ${title}\n\n`;
      if (description) md += `> ${description}\n\n`;

      for (const section of sections) {
        if (section.heading) md += `## ${section.heading}\n\n`;
        if (section.content) md += `${section.content}\n\n`;
        if (section.items && section.items.length > 0) {
          section.items.forEach((item) => {
            md += `- ${item}\n`;
          });
          md += '\n';
        }
      }

      if (headers.length > 0 && rows.length > 0) {
        md += `### Data Table\n\n`;
        md += `| ${headers.join(' | ')} |\n`;
        md += `| ${headers.map(() => '---').join(' | ')} |\n`;
        rows.forEach((row) => {
          md += `| ${row.map((c) => (c === null || c === undefined ? '' : String(c))).join(' | ')} |\n`;
        });
        md += '\n';
      }

      if (req.rawContent) {
        md += req.rawContent + '\n';
      }

      return {
        buffer: Buffer.from(md, 'utf-8'),
        mimeType: 'text/markdown; charset=utf-8',
        filename: `${baseName}.md`,
        extension: 'md',
      };
    }

    case 'txt':
    default: {
      let txt = `${title}\n${'='.repeat(title.length)}\n\n`;
      if (description) txt += `${description}\n\n`;

      for (const section of sections) {
        if (section.heading) txt += `[${section.heading}]\n`;
        if (section.content) txt += `${section.content}\n\n`;
        if (section.items && section.items.length > 0) {
          section.items.forEach((item) => {
            txt += `  * ${item}\n`;
          });
          txt += '\n';
        }
      }

      if (headers.length > 0 && rows.length > 0) {
        txt += `Data:\n${headers.join('\t')}\n`;
        rows.forEach((row) => {
          txt += `${row.join('\t')}\n`;
        });
        txt += '\n';
      }

      if (req.rawContent) {
        txt += req.rawContent + '\n';
      }

      return {
        buffer: Buffer.from(txt, 'utf-8'),
        mimeType: 'text/plain; charset=utf-8',
        filename: `${baseName}.txt`,
        extension: 'txt',
      };
    }
  }
}
