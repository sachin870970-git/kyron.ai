import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import PDFDocument from 'pdfkit';
import type { PdfArtifact } from '../types/index.ts';

export interface GeneratedPdfRecord {
  id: string;
  ownerId: string;
  fileName: string;
  title: string;
  subtitle?: string;
  buffer: Buffer;
  sizeBytes: number;
  createdAt: number;
}

export interface PdfGenerationInput {
  ownerId: string;
  title: string;
  subtitle?: string;
  markdownContent: string;
  fileName?: string;
}

const PDF_TTL_MS = 60 * 60 * 1000; // 1 hour
const MAX_STORED_PDFS = 150;
const generatedPdfStore = new Map<string, GeneratedPdfRecord>();

function resolveFontsDir(): string {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.join(process.cwd(), 'src/server/assets/fonts'),
    path.join(process.cwd(), 'api/fonts'),
    path.join(__dirname, 'assets/fonts'),
    path.join(__dirname, 'fonts'),
  ];
  for (const dir of candidates) {
    if (
      fs.existsSync(path.join(dir, 'NotoSans-Regular.ttf')) &&
      fs.existsSync(path.join(dir, 'NotoSansDevanagari-Regular.ttf'))
    ) {
      return dir;
    }
  }
  throw new Error('Unicode font assets (NotoSans & NotoSansDevanagari) not found.');
}

function sanitizeFileName(raw: string): string {
  const base = String(raw || 'kyron-document')
    .trim()
    .replace(/\.pdf$/i, '')
    .replace(/[^\w\-\s\u0900-\u097F]+/g, '')
    .replace(/\s+/g, '-')
    .slice(0, 80);
  return `${base || 'kyron-document'}.pdf`;
}

export function isExplicitPdfGenerationRequest(text: string): boolean {
  const normalized = String(text || '').trim().toLowerCase();
  if (!normalized) return false;
  return /\b(create|generate|make|export|save|prepare|download|write|build)\b[\s\S]{0,60}\bpdf\b|\bpdf\b[\s\S]{0,40}\b(file|document|notes|report|summary|download|banao|bana|banaye|kardo)\b|पीडीएफ/.test(
    normalized
  );
}

interface TextSegment {
  text: string;
  isDevanagari: boolean;
  bold: boolean;
  code: boolean;
}

const DEVANAGARI_CHAR_RE = /[\u0900-\u097F\uA8E0-\uA8FF\u1CD0-\u1CFF]/;

function splitInlineFormatting(line: string): Array<{ text: string; bold: boolean; code: boolean }> {
  const out: Array<{ text: string; bold: boolean; code: boolean }> = [];
  // Match **bold**, __bold__, or `code`
  const tokenRe = /(\*\*[^*]+\*\*|__[^_]+__|`[^`]+`)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(line)) !== null) {
    if (match.index > lastIndex) {
      out.push({ text: line.slice(lastIndex, match.index), bold: false, code: false });
    }
    const raw = match[0];
    if (raw.startsWith('`') && raw.endsWith('`')) {
      out.push({ text: raw.slice(1, -1), bold: false, code: true });
    } else {
      out.push({ text: raw.slice(2, -2), bold: true, code: false });
    }
    lastIndex = tokenRe.lastIndex;
  }
  if (lastIndex < line.length) {
    out.push({ text: line.slice(lastIndex), bold: false, code: false });
  }
  return out;
}

function segmentByScriptAndStyle(line: string, forceBold = false): TextSegment[] {
  const styledChunks = splitInlineFormatting(line);
  const segments: TextSegment[] = [];

  for (const chunk of styledChunks) {
    const clean = chunk.text.replace(/\r/g, '');
    if (!clean) continue;

    let currentText = '';
    let currentIsDevanagari = DEVANAGARI_CHAR_RE.test(clean[0]);

    for (let i = 0; i < clean.length; i += 1) {
      const ch = clean[i];
      // Spaces and shared punctuation stay with the active script run to prevent awkward mid-run font flips
      const isNeutral = /[\s.,;:!?()[\]{}"'\/\-+*%#@&=<>|~^0-9]/.test(ch);
      const charIsDev = isNeutral ? currentIsDevanagari : DEVANAGARI_CHAR_RE.test(ch);
      if (charIsDev !== currentIsDevanagari && currentText.length > 0) {
        segments.push({
          text: currentText,
          isDevanagari: currentIsDevanagari,
          bold: forceBold || chunk.bold,
          code: chunk.code,
        });
        currentText = ch;
        currentIsDevanagari = charIsDev;
      } else {
        currentText += ch;
      }
    }

    if (currentText.length > 0) {
      segments.push({
        text: currentText,
        isDevanagari: currentIsDevanagari,
        bold: forceBold || chunk.bold,
        code: chunk.code,
      });
    }
  }

  return segments;
}

function renderSegmentedLine(
  doc: PDFKit.PDFDocument,
  text: string,
  options: {
    x?: number;
    width?: number;
    fontSize: number;
    color?: string;
    bold?: boolean;
    lineGap?: number;
    align?: 'left' | 'center' | 'right';
  }
): void {
  const segments = segmentByScriptAndStyle(text, Boolean(options.bold));
  if (segments.length === 0) {
    doc.moveDown(0.35);
    return;
  }

  const baseColor = options.color || '#111827';
  const startX = options.x ?? doc.page.margins.left;
  const maxWidth =
    options.width ??
    doc.page.width - doc.page.margins.left - doc.page.margins.right - (startX - doc.page.margins.left);

  segments.forEach((seg, idx) => {
    const isLast = idx === segments.length - 1;
    const fontName = seg.isDevanagari
      ? seg.bold
        ? 'NotoDevBold'
        : 'NotoDevRegular'
      : seg.bold
        ? 'NotoSansBold'
        : 'NotoSansRegular';

    doc
      .font(fontName)
      .fontSize(options.fontSize)
      .fillColor(seg.code ? '#0369a1' : baseColor)
      .text(seg.text, idx === 0 ? startX : undefined, idx === 0 ? doc.y : undefined, {
        width: maxWidth,
        continued: !isLast,
        lineGap: options.lineGap ?? 3,
        align: options.align ?? 'left',
      });
  });
}

function renderMarkdownTable(doc: PDFKit.PDFDocument, tableLines: string[]): void {
  const rows = tableLines
    .filter((line) => !/^\s*\|?[\s:-]+\|[\s|:-]*$/.test(line))
    .map((line) =>
      line
        .trim()
        .replace(/^\|/, '')
        .replace(/\|$/, '')
        .split('|')
        .map((cell) => cell.trim())
    )
    .filter((cells) => cells.length > 0);

  if (rows.length === 0) return;

  const usableWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  const colCount = Math.max(...rows.map((r) => r.length));
  const colWidth = usableWidth / colCount;
  const startX = doc.page.margins.left;

  doc.moveDown(0.3);

  rows.forEach((cells, rowIdx) => {
    const isHeader = rowIdx === 0;
    const rowTextHeights = cells.map((cell) => {
      const hasDev = DEVANAGARI_CHAR_RE.test(cell);
      doc.font(hasDev ? (isHeader ? 'NotoDevBold' : 'NotoDevRegular') : isHeader ? 'NotoSansBold' : 'NotoSansRegular').fontSize(9.5);
      return doc.heightOfString(cell || ' ', { width: colWidth - 10 });
    });
    const rowHeight = Math.max(22, Math.max(...rowTextHeights) + 10);

    if (doc.y + rowHeight > doc.page.height - doc.page.margins.bottom - 18) {
      doc.addPage();
    }

    const rowY = doc.y;
    doc
      .save()
      .rect(startX, rowY, usableWidth, rowHeight)
      .fillColor(isHeader ? '#eef2ff' : rowIdx % 2 === 1 ? '#ffffff' : '#f8fafc')
      .fill()
      .strokeColor('#cbd5e1')
      .lineWidth(0.5)
      .rect(startX, rowY, usableWidth, rowHeight)
      .stroke()
      .restore();

    for (let colIdx = 0; colIdx < colCount; colIdx += 1) {
      const cellText = cells[colIdx] || '';
      const cellX = startX + colIdx * colWidth;
      if (colIdx > 0) {
        doc
          .save()
          .moveTo(cellX, rowY)
          .lineTo(cellX, rowY + rowHeight)
          .strokeColor('#cbd5e1')
          .lineWidth(0.5)
          .stroke()
          .restore();
      }
      const hasDev = DEVANAGARI_CHAR_RE.test(cellText);
      doc
        .font(hasDev ? (isHeader ? 'NotoDevBold' : 'NotoDevRegular') : isHeader ? 'NotoSansBold' : 'NotoSansRegular')
        .fontSize(9.5)
        .fillColor(isHeader ? '#1e1b4b' : '#1f2937')
        .text(cellText, cellX + 5, rowY + 5, {
          width: colWidth - 10,
          lineGap: 2,
        });
    }

    doc.y = rowY + rowHeight;
    doc.x = startX;
  });

  doc.moveDown(0.5);
}

export async function renderUnicodePdfBuffer(input: {
  title: string;
  subtitle?: string;
  markdownContent: string;
}): Promise<Buffer> {
  const fontsDir = resolveFontsDir();

  return await new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: 54, bottom: 54, left: 50, right: 50 },
      bufferPages: true,
      info: {
        Title: input.title || 'KYRON AI Document',
        Author: 'KYRON AI',
        Creator: 'KYRON AI Unicode PDF Engine',
      },
    });

    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.registerFont('NotoSansRegular', path.join(fontsDir, 'NotoSans-Regular.ttf'));
    doc.registerFont('NotoSansBold', path.join(fontsDir, 'NotoSans-Bold.ttf'));
    doc.registerFont('NotoDevRegular', path.join(fontsDir, 'NotoSansDevanagari-Regular.ttf'));
    doc.registerFont('NotoDevBold', path.join(fontsDir, 'NotoSansDevanagari-Bold.ttf'));

    const usableWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;

    // Header
    renderSegmentedLine(doc, input.title || 'KYRON AI Document', {
      fontSize: 18,
      color: '#0f172a',
      bold: true,
      lineGap: 4,
    });
    if (input.subtitle) {
      renderSegmentedLine(doc, input.subtitle, {
        fontSize: 10,
        color: '#475569',
        lineGap: 2,
      });
    }
    doc
      .save()
      .moveTo(doc.page.margins.left, doc.y + 4)
      .lineTo(doc.page.width - doc.page.margins.right, doc.y + 4)
      .strokeColor('#cbd5e1')
      .lineWidth(1)
      .stroke()
      .restore();
    doc.y += 14;

    const lines = String(input.markdownContent || '').replace(/\r\n/g, '\n').split('\n');
    let i = 0;

    while (i < lines.length) {
      const rawLine = lines[i];
      const trimmed = rawLine.trim();

      if (!trimmed) {
        doc.moveDown(0.35);
        i += 1;
        continue;
      }

      if (trimmed.startsWith('```')) {
        const codeLines: string[] = [];
        i += 1;
        while (i < lines.length && !lines[i].trim().startsWith('```')) {
          codeLines.push(lines[i]);
          i += 1;
        }
        i += 1; // closing fence

        const blockText = codeLines.join('\n') || ' ';
        doc.font('NotoSansRegular').fontSize(9.5);
        const boxHeight = Math.max(24, doc.heightOfString(blockText, { width: usableWidth - 16 }) + 14);
        if (doc.y + boxHeight > doc.page.height - doc.page.margins.bottom - 18) {
          doc.addPage();
        }
        const boxY = doc.y;
        doc
          .save()
          .roundedRect(doc.page.margins.left, boxY, usableWidth, boxHeight, 4)
          .fill('#f1f5f9')
          .stroke('#cbd5e1')
          .restore();
        renderSegmentedLine(doc, blockText, {
          x: doc.page.margins.left + 8,
          width: usableWidth - 16,
          fontSize: 9.5,
          color: '#0f172a',
          lineGap: 2,
        });
        doc.y = Math.max(doc.y + 6, boxY + boxHeight + 6);
        doc.x = doc.page.margins.left;
        continue;
      }

      // Markdown table
      if (trimmed.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|/.test(lines[i + 1])) {
        const tableLines: string[] = [];
        while (i < lines.length && lines[i].includes('|') && lines[i].trim() !== '') {
          tableLines.push(lines[i]);
          i += 1;
        }
        renderMarkdownTable(doc, tableLines);
        continue;
      }

      // Headings
      const headingMatch = trimmed.match(/^(#{1,4})\s+(.*)$/);
      if (headingMatch) {
        const level = headingMatch[1].length;
        const size = level === 1 ? 15 : level === 2 ? 13 : 11.5;
        doc.moveDown(0.35);
        renderSegmentedLine(doc, headingMatch[2], {
          fontSize: size,
          color: '#1e293b',
          bold: true,
          lineGap: 3,
        });
        doc.moveDown(0.2);
        i += 1;
        continue;
      }

      // Horizontal rule
      if (/^([-*_]){3,}$/.test(trimmed)) {
        doc
          .save()
          .moveTo(doc.page.margins.left, doc.y + 4)
          .lineTo(doc.page.width - doc.page.margins.right, doc.y + 4)
          .strokeColor('#e2e8f0')
          .lineWidth(0.75)
          .stroke()
          .restore();
        doc.y += 10;
        i += 1;
        continue;
      }

      // Bullet or numbered list
      const bulletMatch = trimmed.match(/^[-*•]\s+(.*)$/);
      const numMatch = trimmed.match(/^(\d+\.)\s+(.*)$/);
      if (bulletMatch || numMatch) {
        const marker = bulletMatch ? '• ' : `${numMatch![1]} `;
        const body = bulletMatch ? bulletMatch[1] : numMatch![2];
        renderSegmentedLine(doc, `${marker}${body}`, {
          x: doc.page.margins.left + 12,
          width: usableWidth - 12,
          fontSize: 10.5,
          color: '#1f2937',
          lineGap: 3,
        });
        i += 1;
        continue;
      }

      // Blockquote
      if (trimmed.startsWith('>')) {
        const quoteText = trimmed.replace(/^>\s*/, '');
        renderSegmentedLine(doc, quoteText, {
          x: doc.page.margins.left + 12,
          width: usableWidth - 12,
          fontSize: 10.5,
          color: '#475569',
          lineGap: 3,
        });
        i += 1;
        continue;
      }

      // Standard paragraph line
      renderSegmentedLine(doc, trimmed, {
        fontSize: 10.5,
        color: '#1f2937',
        lineGap: 3.5,
      });
      i += 1;
    }

    // Add page footers
    const pageRange = doc.bufferedPageRange();
    for (let pageIdx = 0; pageIdx < pageRange.count; pageIdx += 1) {
      doc.switchToPage(pageRange.start + pageIdx);
      const footerY = doc.page.height - 36;
      doc
        .font('NotoSansRegular')
        .fontSize(8.5)
        .fillColor('#64748b')
        .text(
          `KYRON AI • Page ${pageIdx + 1} of ${pageRange.count}`,
          doc.page.margins.left,
          footerY,
          { width: usableWidth, align: 'center' }
        );
    }

    doc.end();
  });
}

function pruneExpiredPdfs(): void {
  const now = Date.now();
  for (const [id, rec] of generatedPdfStore.entries()) {
    if (now - rec.createdAt > PDF_TTL_MS) {
      generatedPdfStore.delete(id);
    }
  }
  while (generatedPdfStore.size > MAX_STORED_PDFS) {
    const oldestKey = generatedPdfStore.keys().next().value;
    if (!oldestKey) break;
    generatedPdfStore.delete(oldestKey);
  }
}

export async function createStoredPdfDocument(input: PdfGenerationInput): Promise<{
  record: GeneratedPdfRecord;
  artifact: PdfArtifact;
}> {
  pruneExpiredPdfs();
  const buffer = await renderUnicodePdfBuffer({
    title: input.title,
    subtitle: input.subtitle,
    markdownContent: input.markdownContent,
  });
  const id = `pdf_${crypto.randomBytes(12).toString('hex')}`;
  const fileName = sanitizeFileName(input.fileName || input.title);
  const record: GeneratedPdfRecord = {
    id,
    ownerId: input.ownerId,
    fileName,
    title: input.title,
    subtitle: input.subtitle,
    buffer,
    sizeBytes: buffer.length,
    createdAt: Date.now(),
  };
  generatedPdfStore.set(id, record);
  return {
    record,
    artifact: {
      id,
      title: input.title,
      fileName,
      downloadUrl: `/api/pdf/${id}`,
      sizeBytes: buffer.length,
      createdAt: record.createdAt,
    },
  };
}

export function getStoredPdfDocument(pdfId: string): GeneratedPdfRecord | null {
  pruneExpiredPdfs();
  return generatedPdfStore.get(pdfId) || null;
}
