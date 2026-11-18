import { NextRequest, NextResponse } from 'next/server';
import { generateFile, FileGenerateRequest } from '@/lib/file-processor';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const VALID_FORMATS = ['pdf', 'docx', 'xlsx', 'csv', 'json', 'md', 'txt'] as const;

export async function POST(request: NextRequest) {
  try {
    const body: FileGenerateRequest = await request.json();

    if (!body || !body.format) {
      return NextResponse.json(
        { error: 'Missing required field "format". Supported: ' + VALID_FORMATS.join(', ') },
        { status: 400 }
      );
    }

    if (!VALID_FORMATS.includes(body.format)) {
      return NextResponse.json(
        { error: `Unsupported format "${body.format}". Supported: ` + VALID_FORMATS.join(', ') },
        { status: 400 }
      );
    }

    const result = await generateFile(body);

    const searchParams = request.nextUrl.searchParams;
    const asJson = searchParams.get('asJson') === 'true' || searchParams.get('download') === 'false';

    if (asJson) {
      return NextResponse.json({
        success: true,
        filename: result.filename,
        mimeType: result.mimeType,
        extension: result.extension,
        sizeBytes: result.buffer.length,
        base64: result.buffer.toString('base64'),
      });
    }

    return new Response(new Uint8Array(result.buffer), {
      status: 200,
      headers: {
        'Content-Type': result.mimeType,
        'Content-Disposition': `attachment; filename="${result.filename}"`,
        'Content-Length': result.buffer.length.toString(),
        'Cache-Control': 'no-store, max-age=0',
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error during file generation';
    return NextResponse.json(
      { error: 'Failed to generate file', details: message },
      { status: 500 }
    );
  }
}

export async function GET() {
  return NextResponse.json({
    name: 'AI-OS File Generator API',
    supportedFormats: VALID_FORMATS,
    capabilities: [
      'Multi-page styled PDF with headers, paragraphs, and tables',
      'Word (.docx) with headings, bullet lists, and styled data tables',
      'Excel (.xlsx) with colored header row, zebra stripes, and auto-width columns',
      'RFC 4180 compliant CSV',
      'Indented formatted JSON',
      'Structured Markdown with tables and blockquotes',
      'Plain formatted text',
    ],
    status: 'ready',
  });
}
