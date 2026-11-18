import { NextRequest, NextResponse } from 'next/server';
import { parseFile, resolveFileType } from '@/lib/file-processor';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_FILE_SIZE = 25 * 1024 * 1024; // 25 MB

export async function POST(request: NextRequest) {
  try {
    const contentType = request.headers.get('content-type') || '';

    // Handle multipart/form-data
    if (contentType.includes('multipart/form-data')) {
      const formData = await request.formData();
      const file = formData.get('file');

      if (!file || !(file instanceof Blob)) {
        return NextResponse.json(
          { error: 'No file uploaded or invalid form field. Expected "file".' },
          { status: 400 }
        );
      }

      if (file.size > MAX_FILE_SIZE) {
        return NextResponse.json(
          { error: `File size exceeds the 25MB limit (received ${(file.size / 1024 / 1024).toFixed(1)}MB).` },
          { status: 413 }
        );
      }

      const filename = (file as { name?: string }).name || 'uploaded-file.bin';
      const declaredMime = file.type || undefined;
      const arrayBuffer = await file.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);

      const result = await parseFile(buffer, filename, declaredMime);

      return NextResponse.json({
        success: true,
        data: result,
      });
    }

    // Handle raw JSON payload (e.g. text/code or base64 file passed directly)
    if (contentType.includes('application/json')) {
      const body = await request.json();
      const filename = body.filename || 'input.txt';

      let buffer: Buffer;
      if (body.base64) {
        buffer = Buffer.from(body.base64, 'base64');
      } else if (body.content) {
        buffer = Buffer.from(String(body.content), 'utf-8');
      } else {
        return NextResponse.json(
          { error: 'Invalid JSON request. Expected "content" or "base64" string.' },
          { status: 400 }
        );
      }

      if (buffer.length > MAX_FILE_SIZE) {
        return NextResponse.json(
          { error: `Content exceeds the 25MB limit.` },
          { status: 413 }
        );
      }

      const result = await parseFile(buffer, filename, body.mimeType);

      return NextResponse.json({
        success: true,
        data: result,
      });
    }

    return NextResponse.json(
      { error: 'Unsupported Content-Type. Please use multipart/form-data or application/json.' },
      { status: 415 }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error during file analysis';
    return NextResponse.json(
      { error: 'Failed to analyze file', details: message },
      { status: 500 }
    );
  }
}

export async function GET() {
  return NextResponse.json({
    name: 'AI-OS File Analyzer API',
    supportedFormats: ['pdf', 'docx', 'xlsx', 'csv', 'tsv', 'json', 'md', 'txt', 'png', 'jpg', 'webp', 'svg'],
    maxSizeBytes: MAX_FILE_SIZE,
    status: 'ready',
  });
}
