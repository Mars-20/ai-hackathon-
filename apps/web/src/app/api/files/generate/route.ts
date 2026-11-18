import { NextRequest, NextResponse } from 'next/server';
import { generateFile, FileGenerateRequest } from '@/lib/file-processor';
import { checkRateLimit, resolveRateLimitKey, getClientIp } from '@/lib/rate-limit';
import { apiError, apiRateLimited } from '@/lib/api-response';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const VALID_FORMATS = ['pdf', 'docx', 'xlsx', 'csv', 'json', 'md', 'txt'] as const;

export async function POST(request: NextRequest) {
  // 1. Sliding window rate limiting
  const ip = getClientIp(request.headers);
  const rateLimit = await checkRateLimit({
    key: resolveRateLimitKey({ ip, route: '/api/files/generate' }),
    limit: 30,
  });
  if (rateLimit.limited) {
    return apiRateLimited(rateLimit.retryAfter);
  }

  try {
    let body: FileGenerateRequest;
    try {
      body = await request.json();
    } catch {
      return apiError('INVALID_JSON', 'Invalid JSON request body', { status: 400 });
    }

    if (!body || !body.format) {
      return apiError(
        'MISSING_FORMAT',
        'Missing required field "format". Supported: ' + VALID_FORMATS.join(', '),
        { status: 400 }
      );
    }

    if (!VALID_FORMATS.includes(body.format)) {
      return apiError(
        'UNSUPPORTED_FORMAT',
        `Unsupported format "${body.format}". Supported: ` + VALID_FORMATS.join(', '),
        { status: 400 }
      );
    }

    const result = await generateFile(body);

    const searchParams = request.nextUrl.searchParams;
    const asJson = searchParams.get('asJson') === 'true' || searchParams.get('download') === 'false';

    if (asJson) {
      return NextResponse.json({
        ok: true,
        success: true,
        filename: result.filename,
        mimeType: result.mimeType,
        extension: result.extension,
        sizeBytes: result.buffer.length,
        base64: result.buffer.toString('base64'),
      });
    }

    // RFC 5987 / RFC 6266 encoding: ASCII fallback in `filename` + UTF-8 in `filename*`
    // This strictly prevents ByteString conversion crashes on non-Latin filenames (Arabic, etc.)
    const safeBase = result.filename.replace(/[^\x20-\x7E]/g, '_').replace(/["\r\n\\]/g, '');
    const utf8Encoded = encodeURIComponent(result.filename);

    return new Response(new Uint8Array(result.buffer), {
      status: 200,
      headers: {
        'Content-Type': result.mimeType,
        'Content-Disposition': `attachment; filename="${safeBase}"; filename*=UTF-8''${utf8Encoded}`,
        'Content-Length': result.buffer.length.toString(),
        'Cache-Control': 'no-store, max-age=0',
      },
    });
  } catch (err) {
    return apiError('GENERATION_FAILED', 'Failed to generate file', {
      status: 500,
      details: err instanceof Error ? err.message : String(err),
    });
  }
}

export async function GET() {
  return NextResponse.json({
    ok: true,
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
