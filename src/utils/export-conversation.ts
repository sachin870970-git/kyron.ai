import { jsPDF } from 'jspdf';
import { ChatSession } from '../types';

function safeFileName(title: string): string {
  return (title || 'kyron-chat')
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'kyron-chat';
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function exportSessionAsMarkdown(session: ChatSession): void {
  const header = `# ${session.title || 'KYRON AI Conversation'}\nExported: ${new Date().toLocaleString()}\n\n---\n\n`;
  const body = session.messages
    .map((m) => `### ${m.role === 'user' ? 'User' : 'KYRON AI'}\n\n${m.content}\n`)
    .join('\n---\n\n');
  downloadBlob(new Blob([header + body], { type: 'text/markdown;charset=utf-8' }), `${safeFileName(session.title)}.md`);
}

export function exportSessionAsTxt(session: ChatSession): void {
  const header = `KYRON AI CONVERSATION TRANSCRIPT\nTitle: ${session.title || 'Conversation'}\nExported: ${new Date().toLocaleString()}\n${'='.repeat(56)}\n\n`;
  const body = session.messages
    .map((m) => {
      const time = new Date(m.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const label = m.role === 'user' ? 'USER' : 'KYRON AI';
      const clean = (m.content || '').replace(/<thinking>[\s\S]*?<\/thinking>/gi, '').trim();
      return `[${time}] ${label}:\n${clean}\n`;
    })
    .join(`\n${'-'.repeat(40)}\n\n`);
  downloadBlob(new Blob([header + body], { type: 'text/plain;charset=utf-8' }), `${safeFileName(session.title)}.txt`);
}

export function exportSessionAsPdf(session: ChatSession): void {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 44;
  const maxWidth = pageWidth - margin * 2;
  let y = 52;

  const ensureSpace = (needed: number) => {
    if (y + needed > pageHeight - margin) {
      doc.addPage();
      y = margin;
    }
  };

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(76, 29, 149);
  doc.text('KYRON AI — Conversation Export', margin, y);
  y += 20;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(100, 116, 139);
  doc.text(`Session: ${session.title || 'Conversation'}   •   ${new Date().toLocaleString()}`, margin, y);
  y += 14;

  doc.setDrawColor(203, 213, 225);
  doc.line(margin, y, pageWidth - margin, y);
  y += 20;

  for (const msg of session.messages) {
    const clean = (msg.content || '')
      .replace(/<thinking>[\s\S]*?<\/thinking>/gi, '')
      .replace(/\*\*/g, '')
      .trim();
    if (!clean) continue;

    ensureSpace(36);
    const roleLabel = msg.role === 'user' ? 'USER' : 'KYRON AI';
    const timeStr = new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    if (msg.role === 'user') {
      doc.setTextColor(15, 23, 42);
    } else {
      doc.setTextColor(91, 33, 182);
    }
    doc.text(`${roleLabel}  (${timeStr})`, margin, y);
    y += 15;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(30, 41, 59);

    const paragraphs = clean.split('\n');
    for (const para of paragraphs) {
      if (!para.trim()) {
        y += 6;
        continue;
      }
      const wrapped = doc.splitTextToSize(para, maxWidth);
      for (const line of wrapped) {
        ensureSpace(15);
        doc.text(line, margin, y);
        y += 14;
      }
    }
    y += 14;
  }

  doc.save(`${safeFileName(session.title)}.pdf`);
}
