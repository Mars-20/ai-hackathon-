import { NextRequest, NextResponse } from 'next/server';
import { parseFile } from '@/lib/file-processor';
import { checkRateLimit, resolveRateLimitKey, getClientIp } from '@/lib/rate-limit';
import { apiError, apiRateLimited } from '@/lib/api-response';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_FILE_SIZE = 15 * 1024 * 1024; // 15 MB safe memory threshold

export async function POST(request: NextRequest) {
  // 1. Sliding window rate limiting
  const ip = getClientIp(request.headers);
  const rateLimit = await checkRateLimit({
    key: resolveRateLimitKey({ ip, route: '/api/files/analyze' }),
    limit: 30,
  });
  if (rateLimit.limited) {
    return apiRateLimited(rateLimit.retryAfter);
  }

  try {
    const contentType = request.headers.get('content-type') || '';

    // Handle multipart/form-data
    if (contentType.includes('multipart/form-data')) {
      const formData = await request.formData();
      const file = formData.get('file');

      if (!file || !(file instanceof Blob)) {
        return apiError(
          'INVALID_FORM_FIELD',
          'No file uploaded or invalid form field. Expected "file".',
          { status: 400 }
        );
      }

      if (file.size > MAX_FILE_SIZE) {
        return apiError(
          'FILE_TOO_LARGE',
          `File size exceeds the 15MB limit (received ${(file.size / 1024 / 1024).toFixed(1)}MB).`,
          { status: 413 }
        );
      }

      const filename = (file as { name?: string }).name || 'uploaded-file.bin';
      const declaredMime = file.type || undefined;
      const arrayBuffer = await file.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);

      const result = await parseFile(buffer, filename, declaredMime);

      return NextResponse.json({
        ok: true,
        success: true,
        data: result,
      });
    }

    // Handle raw JSON payload (e.g. text/code or base64 file passed directly)
    if (contentType.includes('application/json')) {
      let body: Record<string, unknown>;
      try {
        body = await request.json();
      } catch {
        return apiError('INVALID_JSON', 'Invalid JSON request body', { status: 400 });
      }

      const filename = typeof body.filename === 'string' ? body.filename : 'input.txt';

      let buffer: Buffer;
      if (typeof body.base64 === 'string') {
        buffer = Buffer.from(body.base64, 'base64');
      } else if (body.content !== undefined && body.content !== null) {
        buffer = Buffer.from(String(body.content), 'utf-8');
      } else {
        return apiError(
          'INVALID_PAYLOAD',
          'Invalid JSON request. Expected "content" or "base64" string.',
          { status: 400 }
        );
      }

      if (buffer.length > MAX_FILE_SIZE) {
        return apiError(
          'CONTENT_TOO_LARGE',
          `Content exceeds the 15MB limit.`,
          { status: 413 }
        );
      }

      const mimeType = typeof body.mimeType === 'string' ? body.mimeType : undefined;
      const result = await parseFile(buffer, filename, mimeType);

      return NextResponse.json({
        ok: true,
        success: true,
        data: result,
      });
    }

    return apiError(
      'UNSUPPORTED_MEDIA_TYPE',
      'Unsupported Content-Type. Please use multipart/form-data or application/json.',
      { status: 415 }
    );
  } catch (err) {
    return apiError('ANALYSIS_FAILED', 'Failed to analyze file', {
      status: 500,
      details: err instanceof Error ? err.message : String(err),
    });
  }
}

export async function GET() {
  return NextResponse.json({
    ok: true,
    name: 'AI-OS File Analyzer API',
    supportedFormats: ['pdf', 'docx', 'xlsx', 'csv', 'tsv', 'json', 'md', 'txt', 'png', 'jpg', 'webp', 'svg'],
    maxSizeBytes: MAX_FILE_SIZE,
    status: 'ready',
  });
}
