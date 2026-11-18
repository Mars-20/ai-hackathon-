declare module 'pdf-parse' {
  export interface PDFParseOptions {
    data?: Buffer | Uint8Array;
    verbosity?: number;
    normalizeWhitespace?: boolean;
    disableCombinedTextItems?: boolean;
  }

  export interface PDFPageInfo {
    text: string;
    num: number;
  }

  export interface PDFTextResult {
    text?: string;
    pages?: Array<{ text: string; num?: number }>;
  }

  export interface PDFDocInfo {
    Title?: string;
    Author?: string;
    Subject?: string;
    Keywords?: string;
    CreationDate?: string;
    ModDate?: string;
    total?: number;
    [key: string]: unknown;
  }

  export class PDFParse {
    constructor(options: PDFParseOptions);
    load(): Promise<void>;
    getText(): Promise<PDFTextResult | string>;
    getInfo(): Promise<PDFDocInfo>;
    destroy(): Promise<void>;
  }

  export const VerbosityLevel: {
    ERRORS: number;
    WARNINGS: number;
    INFOS: number;
  };
}

declare module 'mammoth' {
  export interface MammothResult {
    value: string;
    messages: Array<{ type: string; message: string }>;
  }

  export interface MammothOptions {
    buffer?: Buffer;
    path?: string;
  }

  export function extractRawText(options: MammothOptions): Promise<MammothResult>;
  export function convertToHtml(options: MammothOptions): Promise<MammothResult>;
  export function convertToMarkdown(options: MammothOptions): Promise<MammothResult>;
}
