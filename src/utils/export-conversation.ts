import { ChatSession } from '../types/index.ts';

function safeFileName(title: string): string {
  return (title || 'kyron-chat')
    .toLowerCase()
    .replace(/[^a-z0-9-_\u0900-\u097F]+/g, '-')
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

export async function exportSessionAsPdf(
  session: ChatSession,
  getAuthHeaders?: () => Promise<Record<string, string>>
): Promise<void> {
  const bodyMarkdown = session.messages
    .map((m) => {
      const time = new Date(m.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const label = m.role === 'user' ? 'User' : 'KYRON AI';
      const clean = (m.content || '').replace(/<thinking>[\s\S]*?<\/thinking>/gi, '').trim();
      if (!clean) return '';
      return `### ${label} (${time})\n\n${clean}`;
    })
    .filter(Boolean)
    .join('\n\n---\n\n');

  const authHeaders = getAuthHeaders ? await getAuthHeaders().catch(() => ({})) : {};
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...authHeaders,
  };
  const res = await fetch('/api/pdf/generate?format=binary', {
    method: 'POST',
    headers,
    credentials: 'include',
    body: JSON.stringify({
      title: session.title || 'KYRON AI — Conversation Export',
      subtitle: `Exported ${new Date().toLocaleString()}`,
      content: bodyMarkdown || 'Empty conversation.',
      fileName: `${safeFileName(session.title)}.pdf`,
    }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'PDF export failed' }));
    throw new Error(err.error || 'Failed to generate Unicode PDF');
  }

  const blob = await res.blob();
  downloadBlob(blob, `${safeFileName(session.title)}.pdf`);
}
