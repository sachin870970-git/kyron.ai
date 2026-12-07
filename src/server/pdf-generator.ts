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
  return /\b(create|generate|make|export|save|prepare|download|write|build|convert|turn)\b[\s\S]{0,60}\bpdf\b|\bpdf\b[\s\S]{0,40}\b(file|document|notes|report|summary|download|banao|bana|banado|banaye|kardo|karo)\b|पीडीएफ/.test(
    normalized
  );
}

export function isVaguePdfGenerationRequest(
  text: string,
  messages?: Array<{ role?: string; content?: string; attachments?: any[] }>
): boolean {
  if (!isExplicitPdfGenerationRequest(text)) return false;

  const stripped = String(text || '')
    .toLowerCase()
    .replace(/पीडीएफ/g, ' ')
    .replace(
      /\b(create|generate|make|export|save|prepare|download|write|build|convert|turn|into|please|pls|kindly|can|you|could|would|i|want|need|give|get|me|my|for|of|on|about|with|a|an|the|this|that|it|pdf|file|document|doc|notes|report|summary|ek|mujhe|mera|meri|ye|yeh|iska|banao|bana|banado|banaye|kardo|kardijiye|kar|do|de|dijiye|hai|ka|ki|ke|in|to|hindi|english|hinglish)\b/g,
      ' '
    )
    .replace(/[^\w\u0900-\u097F]+/g, ' ')
    .trim();

  if (stripped.length >= 3) {
    return false;
  }

  // If user is asking to export existing substantive conversation or attachment (e.g. "export this as pdf", "iskā pdf bana do"), treat as concrete if prior context exists
  if (Array.isArray(messages) && messages.length > 1) {
    const priorMessages = messages.slice(0, -1);
    const hasSubstantivePrior = priorMessages.some(
      (m) =>
        (typeof m.content === 'string' && m.content.trim().length >= 40) ||
        (Array.isArray(m.attachments) && m.attachments.length > 0)
    );
    const referencesContext = /\b(this|that|it|above|previous|chat|conversation|answer|response|summary|notes|iska|isko|yeh|ye|upar)\b|इस|इसका/i.test(
      text
    );
    if (hasSubstantivePrior && referencesContext) {
      return false;
    }
  }

  return true;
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

function estimateSegmentedLineHeight(
  doc: PDFKit.PDFDocument,
  text: string,
  options: { width: number; fontSize: number; bold?: boolean; lineGap?: number }
): number {
  const plain = text.replace(/\*\*/g, '').replace(/__/g, '').replace(/`/g, '') || ' ';
  const hasDev = DEVANAGARI_CHAR_RE.test(plain);
  doc
    .font(hasDev ? (options.bold ? 'NotoDevBold' : 'NotoDevRegular') : options.bold ? 'NotoSansBold' : 'NotoSansRegular')
    .fontSize(options.fontSize);
  return doc.heightOfString(plain, {
    width: options.width,
    lineGap: options.lineGap ?? 2,
  });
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
        lineGap: options.lineGap ?? 2,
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
  const maxContentY = doc.page.height - doc.page.margins.bottom - 10;

  if (doc.y > doc.page.margins.top + 6) {
    doc.y += 4;
  }

  rows.forEach((cells, rowIdx) => {
    const isHeader = rowIdx === 0;
    const rowTextHeights = cells.map((cell) => {
      const hasDev = DEVANAGARI_CHAR_RE.test(cell);
      doc
        .font(hasDev ? (isHeader ? 'NotoDevBold' : 'NotoDevRegular') : isHeader ? 'NotoSansBold' : 'NotoSansRegular')
        .fontSize(9);
      return doc.heightOfString(cell || ' ', { width: colWidth - 8, lineGap: 1.5 });
    });
    const rowHeight = Math.max(17, Math.max(...rowTextHeights) + 7);

    if (doc.y + rowHeight > maxContentY) {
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
        .fontSize(9)
        .fillColor(isHeader ? '#1e1b4b' : '#1f2937')
        .text(cellText, cellX + 4, rowY + 3.5, {
          width: colWidth - 8,
          lineGap: 1.5,
        });
    }

    doc.y = rowY + rowHeight;
    doc.x = startX;
  });

  doc.y += 5;
}

function normalizeMarkdownLinesForPdf(rawMarkdown: string): string[] {
  const rawLines = String(rawMarkdown || '').replace(/\r\n/g, '\n').split('\n');
  const trimmedEnds = [...rawLines];
  while (trimmedEnds.length > 0 && !trimmedEnds[0].trim()) trimmedEnds.shift();
  while (trimmedEnds.length > 0 && !trimmedEnds[trimmedEnds.length - 1].trim()) trimmedEnds.pop();

  const normalized: string[] = [];
  let inCodeBlock = false;
  let lastWasBlank = false;

  for (let idx = 0; idx < trimmedEnds.length; idx += 1) {
    const line = trimmedEnds[idx];
    const t = line.trim();
    if (t.startsWith('```')) {
      inCodeBlock = !inCodeBlock;
      normalized.push(line);
      lastWasBlank = false;
      continue;
    }
    if (inCodeBlock) {
      normalized.push(line);
      lastWasBlank = false;
      continue;
    }
    if (!t) {
      const prev = normalized[normalized.length - 1]?.trim() || '';
      const next = trimmedEnds[idx + 1]?.trim() || '';
      const prevIsBlock = /^#{1,4}\s/.test(prev) || /^([-*_]){3,}$/.test(prev);
      const nextIsBlock = /^#{1,4}\s/.test(next) || next.startsWith('```') || /^([-*_]){3,}$/.test(next);
      if (!lastWasBlank && !prevIsBlock && !nextIsBlock) {
        normalized.push('');
        lastWasBlank = true;
      }
      continue;
    }
    normalized.push(line);
    lastWasBlank = false;
  }

  return normalized;
}

async function renderUnicodePdfWithMeta(input: {
  title: string;
  subtitle?: string;
  markdownContent: string;
}): Promise<{ buffer: Buffer; pageCount: number }> {
  const fontsDir = resolveFontsDir();

  return await new Promise<{ buffer: Buffer; pageCount: number }>((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: 42, bottom: 44, left: 44, right: 44 },
      bufferPages: true,
      info: {
        Title: input.title || 'KYRON AI Document',
        Author: 'KYRON AI',
        Creator: 'KYRON AI Unicode PDF Engine',
      },
    });

    const chunks: Buffer[] = [];
    let resolvedPageCount = 1;
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve({ buffer: Buffer.concat(chunks), pageCount: resolvedPageCount }));
    doc.on('error', reject);

    doc.registerFont('NotoSansRegular', path.join(fontsDir, 'NotoSans-Regular.ttf'));
    doc.registerFont('NotoSansBold', path.join(fontsDir, 'NotoSans-Bold.ttf'));
    doc.registerFont('NotoDevRegular', path.join(fontsDir, 'NotoSansDevanagari-Regular.ttf'));
    doc.registerFont('NotoDevBold', path.join(fontsDir, 'NotoSansDevanagari-Bold.ttf'));

    const usableWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
    const maxContentY = doc.page.height - doc.page.margins.bottom - 8;

    const ensureSpace = (neededHeight: number) => {
      if (doc.y + neededHeight > maxContentY && doc.y > doc.page.margins.top + 12) {
        doc.addPage();
      }
    };

    // Document Header
    renderSegmentedLine(doc, input.title || 'KYRON AI Document', {
      fontSize: 16.5,
      color: '#0f172a',
      bold: true,
      lineGap: 2.5,
    });
    if (input.subtitle) {
      renderSegmentedLine(doc, input.subtitle, {
        fontSize: 9.25,
        color: '#475569',
        lineGap: 1.5,
      });
    }
    doc
      .save()
      .moveTo(doc.page.margins.left, doc.y + 3)
      .lineTo(doc.page.width - doc.page.margins.right, doc.y + 3)
      .strokeColor('#cbd5e1')
      .lineWidth(0.85)
      .stroke()
      .restore();
    doc.y += 10;

    const lines = normalizeMarkdownLinesForPdf(input.markdownContent);
    let i = 0;

    while (i < lines.length) {
      const rawLine = lines[i];
      const trimmed = rawLine.trim();

      if (!trimmed) {
        if (doc.y + 8 < maxContentY) {
          doc.y += 5;
        }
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

        // Trim empty leading/trailing lines inside code/prompt fence
        while (codeLines.length > 0 && !codeLines[0].trim()) codeLines.shift();
        while (codeLines.length > 0 && !codeLines[codeLines.length - 1].trim()) codeLines.pop();
        if (codeLines.length === 0) codeLines.push(' ');

        // Split overly tall code blocks cleanly across page chunks so half-pages aren't left blank
        let cursor = 0;
        while (cursor < codeLines.length) {
          const remainingPageHeight = maxContentY - doc.y;
          if (remainingPageHeight < 46 && doc.y > doc.page.margins.top + 12) {
            doc.addPage();
          }
          const availHeight = maxContentY - doc.y - 12;
          const chunkLines: string[] = [];
          while (cursor < codeLines.length) {
            const candidate = [...chunkLines, codeLines[cursor]].join('\n');
            const h = estimateSegmentedLineHeight(doc, candidate, {
              width: usableWidth - 14,
              fontSize: 9,
              lineGap: 1.5,
            });
            if (chunkLines.length > 0 && h + 10 > availHeight) {
              break;
            }
            chunkLines.push(codeLines[cursor]);
            cursor += 1;
            if (h + 10 >= availHeight) break;
          }

          const blockText = chunkLines.join('\n') || ' ';
          const textH = estimateSegmentedLineHeight(doc, blockText, {
            width: usableWidth - 14,
            fontSize: 9,
            lineGap: 1.5,
          });
          const boxHeight = Math.max(20, textH + 10);
          const boxY = doc.y;
          doc
            .save()
            .roundedRect(doc.page.margins.left, boxY, usableWidth, boxHeight, 4)
            .fill('#f1f5f9')
            .stroke('#cbd5e1')
            .restore();
          doc.y = boxY + 5;
          renderSegmentedLine(doc, blockText, {
            x: doc.page.margins.left + 7,
            width: usableWidth - 14,
            fontSize: 9,
            color: '#0f172a',
            lineGap: 1.5,
          });
          doc.y = boxY + boxHeight + 5;
          doc.x = doc.page.margins.left;
          if (cursor < codeLines.length) {
            doc.addPage();
          }
        }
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

      // Headings with orphan-heading prevention
      const headingMatch = trimmed.match(/^(#{1,4})\s+(.*)$/);
      if (headingMatch) {
        const level = headingMatch[1].length;
        const size = level === 1 ? 13.5 : level === 2 ? 12 : 10.75;
        const headingH = estimateSegmentedLineHeight(doc, headingMatch[2], {
          width: usableWidth,
          fontSize: size,
          bold: true,
          lineGap: 2,
        });
        const topPad = doc.y > doc.page.margins.top + 8 ? 5 : 0;
        ensureSpace(topPad + headingH + 22);
        if (doc.y > doc.page.margins.top + 8) {
          doc.y += 5;
        }
        renderSegmentedLine(doc, headingMatch[2], {
          fontSize: size,
          color: '#1e293b',
          bold: true,
          lineGap: 2,
        });
        doc.y += 2;
        i += 1;
        continue;
      }

      // Horizontal rule
      if (/^([-*_]){3,}$/.test(trimmed)) {
        if (doc.y + 12 > maxContentY) {
          doc.addPage();
        }
        doc
          .save()
          .moveTo(doc.page.margins.left, doc.y + 3)
          .lineTo(doc.page.width - doc.page.margins.right, doc.y + 3)
          .strokeColor('#e2e8f0')
          .lineWidth(0.75)
          .stroke()
          .restore();
        doc.y += 8;
        i += 1;
        continue;
      }

      // Bullet or numbered list
      const bulletMatch = trimmed.match(/^[-*•]\s+(.*)$/);
      const numMatch = trimmed.match(/^(\d+\.)\s+(.*)$/);
      if (bulletMatch || numMatch) {
        const marker = bulletMatch ? '• ' : `${numMatch![1]} `;
        const body = bulletMatch ? bulletMatch[1] : numMatch![2];
        const lineText = `${marker}${body}`;
        const needed = estimateSegmentedLineHeight(doc, lineText, {
          width: usableWidth - 10,
          fontSize: 9.75,
          lineGap: 2,
        });
        ensureSpace(Math.min(needed, 42));
        renderSegmentedLine(doc, lineText, {
          x: doc.page.margins.left + 10,
          width: usableWidth - 10,
          fontSize: 9.75,
          color: '#1f2937',
          lineGap: 2,
        });
        doc.y += 1.5;
        i += 1;
        continue;
      }

      // Blockquote
      if (trimmed.startsWith('>')) {
        const quoteText = trimmed.replace(/^>\s*/, '');
        if (!quoteText) {
          i += 1;
          continue;
        }
        const needed = estimateSegmentedLineHeight(doc, quoteText, {
          width: usableWidth - 10,
          fontSize: 9.75,
          lineGap: 2,
        });
        ensureSpace(Math.min(needed, 42));
        renderSegmentedLine(doc, quoteText, {
          x: doc.page.margins.left + 10,
          width: usableWidth - 10,
          fontSize: 9.75,
          color: '#475569',
          lineGap: 2,
        });
        doc.y += 1.5;
        i += 1;
        continue;
      }

      // Standard paragraph line
      const needed = estimateSegmentedLineHeight(doc, trimmed, {
        width: usableWidth,
        fontSize: 9.75,
        lineGap: 2.1,
      });
      ensureSpace(Math.min(needed, 42));
      renderSegmentedLine(doc, trimmed, {
        fontSize: 9.75,
        color: '#1f2937',
        lineGap: 2.1,
      });
      doc.y += 2;
      i += 1;
    }

    // Add page footers with lineBreak: false so footers never overflow onto extra pages
    const pageRange = doc.bufferedPageRange();
    resolvedPageCount = pageRange.count;
    for (let pageIdx = 0; pageIdx < pageRange.count; pageIdx += 1) {
      doc.switchToPage(pageRange.start + pageIdx);
      const footerY = doc.page.height - 28;
      doc
        .font('NotoSansRegular')
        .fontSize(8.25)
        .fillColor('#64748b')
        .text(
          `KYRON AI • Page ${pageIdx + 1} of ${pageRange.count}`,
          doc.page.margins.left,
          footerY,
          { width: usableWidth, align: 'center', lineBreak: false }
        );
    }

    doc.end();
  });
}

export async function renderUnicodePdfBuffer(input: {
  title: string;
  subtitle?: string;
  markdownContent: string;
}): Promise<Buffer> {
  const { buffer } = await renderUnicodePdfWithMeta(input);
  return buffer;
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
  const { buffer, pageCount } = await renderUnicodePdfWithMeta({
    title: input.title,
    subtitle: input.subtitle,
    markdownContent: input.markdownContent,
  });
  const id = `pdf_${crypto.randomBytes(12).toString('hex')}`;
  const fileName = sanitizeFileName(input.fileName || input.title);
  const createdAt = Date.now();
  const previewExcerpt = String(input.markdownContent || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#*_`>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);

  const record: GeneratedPdfRecord = {
    id,
    ownerId: input.ownerId,
    fileName,
    title: input.title,
    subtitle: input.subtitle,
    buffer,
    sizeBytes: buffer.length,
    createdAt,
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
      pageCount,
      previewExcerpt: previewExcerpt || undefined,
      createdAt: record.createdAt,
    },
  };
}

export function getStoredPdfDocument(pdfId: string): GeneratedPdfRecord | null {
  pruneExpiredPdfs();
  return generatedPdfStore.get(pdfId) || null;
}
