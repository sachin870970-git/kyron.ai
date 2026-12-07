import React, { useState, useMemo } from 'react';
import { Copy, Check, Terminal, ExternalLink, ChevronDown, ChevronRight, Cpu, Sparkles } from 'lucide-react';
import { marked } from 'marked';
import katex from 'katex';
import hljs from 'highlight.js';
import { Artifact } from '../types';

interface MarkdownRendererProps {
  content: string;
  onOpenArtifact?: (artifact: Artifact) => void;
}

const PROMPT_FENCE_LANGS = new Set([
  'prompt',
  'ai-prompt',
  'system-prompt',
  'image-prompt',
  'video-prompt',
]);

export function escapeHtml(input: string): string {
  return String(input || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeUrl(rawUrl: string, kind: 'href' | 'src' = 'href'): string | null {
  const cleaned = String(rawUrl || '')
    .replace(/[\u0000-\u001F\u007F\s]+/g, ' ')
    .trim();
  if (!cleaned) return null;

  // Allow relative URLs and in-page anchors (excluding protocol-relative //evil.com)
  if (cleaned.startsWith('#') || (cleaned.startsWith('/') && !cleaned.startsWith('//'))) {
    return cleaned;
  }

  // Decode entity/whitespace tricks when checking scheme
  const schemeCandidate = cleaned
    .replace(/[\s\u0000-\u001F]+/g, '')
    .toLowerCase();

  if (kind === 'src' && /^data:image\/(?:png|jpeg|jpg|gif|webp);base64,[a-z0-9+/=]+$/i.test(schemeCandidate)) {
    return cleaned;
  }

  if (/^(?:javascript|vbscript|data|file):/i.test(schemeCandidate)) {
    return null;
  }

  try {
    const parsed = new URL(cleaned, 'https://kyron.local');
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return cleaned;
    }
    if (kind === 'href' && parsed.protocol === 'mailto:') {
      return cleaned;
    }
    return null;
  } catch {
    return null;
  }
}

const ALLOWED_TAGS = new Set([
  'a', 'abbr', 'b', 'blockquote', 'br', 'caption', 'code', 'col', 'colgroup',
  'dd', 'del', 'details', 'div', 'dl', 'dt', 'em', 'figcaption', 'figure',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'img', 'ins', 'kbd',
  'li', 'mark', 'ol', 'p', 'pre', 'q', 's', 'samp', 'small', 'span',
  'strong', 'sub', 'summary', 'sup', 'table', 'tbody', 'td', 'th', 'thead',
  'tr', 'u', 'ul',
]);

const STRIP_WITH_CONTENT_TAGS = new Set([
  'script', 'style', 'iframe', 'object', 'embed', 'svg', 'math',
  'noscript', 'template', 'textarea', 'title', 'xmp',
]);

const ALLOWED_ATTRS = new Set([
  'alt', 'aria-label', 'checked', 'class', 'colspan', 'dir', 'disabled',
  'height', 'href', 'lang', 'rel', 'rowspan', 'src', 'start', 'target',
  'title', 'type', 'width',
]);

export function sanitizeRenderedHtml(rawHtml: string): string {
  const html = String(rawHtml || '');
  if (!html.trim()) return '';

  // Strip HTML comments before parsing/cleaning
  const withoutComments = html.replace(/<!--[\s\S]*?-->/g, '');

  if (typeof DOMParser !== 'undefined') {
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(withoutComments, 'text/html');

      const sanitizeNode = (node: Node): void => {
        const children = Array.from(node.childNodes);
        for (const child of children) {
          if (child.nodeType === 1) {
            const el = child as Element;
            const tag = el.tagName.toLowerCase();

            if (STRIP_WITH_CONTENT_TAGS.has(tag)) {
              el.remove();
              continue;
            }

            if (!ALLOWED_TAGS.has(tag)) {
              sanitizeNode(el);
              const frag = doc.createDocumentFragment();
              while (el.firstChild) {
                frag.appendChild(el.firstChild);
              }
              el.replaceWith(frag);
              continue;
            }

            const attrs = Array.from(el.attributes);
            for (const attr of attrs) {
              const name = attr.name.toLowerCase();
              if (name.startsWith('on') || name === 'style' || name === 'srcdoc' || name === 'formaction' || !ALLOWED_ATTRS.has(name)) {
                el.removeAttribute(attr.name);
                continue;
              }
              if (name === 'href') {
                const safeHref = sanitizeUrl(attr.value, 'href');
                if (!safeHref) {
                  el.removeAttribute(attr.name);
                } else {
                  el.setAttribute('href', safeHref);
                  if (/^https?:/i.test(safeHref)) {
                    el.setAttribute('target', '_blank');
                    el.setAttribute('rel', 'noopener noreferrer nofollow');
                  }
                }
              } else if (name === 'src') {
                const safeSrc = sanitizeUrl(attr.value, 'src');
                if (!safeSrc) {
                  el.removeAttribute(attr.name);
                } else {
                  el.setAttribute('src', safeSrc);
                }
              } else if (name === 'type' && tag !== 'input') {
                el.removeAttribute(attr.name);
              }
            }

            if (tag === 'input' && el.getAttribute('type')?.toLowerCase() !== 'checkbox') {
              el.remove();
              continue;
            }

            sanitizeNode(el);
          } else if (child.nodeType === 8) {
            child.parentNode?.removeChild(child);
          }
        }
      };

      sanitizeNode(doc.body);
      return doc.body.innerHTML;
    } catch {
      // Fall through to deterministic tag sanitizer below
    }
  }

  let cleaned = withoutComments
    .replace(/<(script|style|iframe|object|embed|svg|math|noscript|template|textarea|title|xmp)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(script|style|iframe|object|embed|svg|math|form|input|button|select|meta|link|base)\b[^>]*\/?>/gi, '');

  cleaned = cleaned.replace(/<\/?([a-zA-Z0-9:-]+)([^>]*)>/g, (full, rawTag, rawAttrs) => {
    const tag = String(rawTag).toLowerCase();
    if (!ALLOWED_TAGS.has(tag)) return '';
    if (full.startsWith('</')) return `</${tag}>`;

    const safeAttrParts: string[] = [];
    const attrRegex = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
    let attrMatch: RegExpExecArray | null;
    while ((attrMatch = attrRegex.exec(rawAttrs || '')) !== null) {
      const attrName = attrMatch[1].toLowerCase();
      const attrVal = attrMatch[2] ?? attrMatch[3] ?? attrMatch[4] ?? '';
      if (
        attrName.startsWith('on') ||
        attrName === 'style' ||
        attrName === 'srcdoc' ||
        attrName === 'formaction' ||
        !ALLOWED_ATTRS.has(attrName)
      ) {
        continue;
      }
      if (attrName === 'href') {
        const safeHref = sanitizeUrl(attrVal, 'href');
        if (!safeHref) continue;
        safeAttrParts.push(`href="${escapeHtml(safeHref)}"`);
        if (/^https?:/i.test(safeHref)) {
          safeAttrParts.push('target="_blank" rel="noopener noreferrer nofollow"');
        }
      } else if (attrName === 'src') {
        const safeSrc = sanitizeUrl(attrVal, 'src');
        if (!safeSrc) continue;
        safeAttrParts.push(`src="${escapeHtml(safeSrc)}"`);
      } else if (attrVal === '') {
        safeAttrParts.push(attrName);
      } else {
        safeAttrParts.push(`${attrName}="${escapeHtml(attrVal)}"`);
      }
    }

    const selfClosing = /\/\s*>$/.test(full) || tag === 'br' || tag === 'hr' || tag === 'img';
    const attrString = safeAttrParts.length > 0 ? ` ${safeAttrParts.join(' ')}` : '';
    return selfClosing ? `<${tag}${attrString} />` : `<${tag}${attrString}>`;
  });

  return cleaned;
}

function renderLatexExpressions(rawText: string): { textWithPlaceholders: string; mathHtmlMap: Record<string, string> } {
  const mathHtmlMap: Record<string, string> = {};
  let counter = 0;

  let processed = rawText.replace(/\$\$([\s\S]+?)\$\$/g, (_match, expr) => {
    const token = `@@KYRON_MATH_BLOCK_${counter++}@@`;
    try {
      mathHtmlMap[token] = katex.renderToString(expr.trim(), {
        displayMode: true,
        throwOnError: false,
        strict: false,
        trust: false,
      });
    } catch {
      mathHtmlMap[token] = `<pre>${escapeHtml(expr)}</pre>`;
    }
    return `\n\n${token}\n\n`;
  });

  processed = processed.replace(/(?<!\\)\$(?!\s)(?!\d+(?:[.,]\d+)?(?:\s|\/|$))([^$\n]+?)(?<!\s)\$/g, (match, expr) => {
    const trimmed = expr.trim();
    if (!/[\\^_{}=+\-*/<>a-zA-Z]/.test(trimmed)) {
      return match;
    }
    const token = `@@KYRON_MATH_INLINE_${counter++}@@`;
    try {
      mathHtmlMap[token] = katex.renderToString(trimmed, {
        displayMode: false,
        throwOnError: false,
        strict: false,
        trust: false,
      });
    } catch {
      mathHtmlMap[token] = escapeHtml(match);
    }
    return token;
  });

  return { textWithPlaceholders: processed, mathHtmlMap };
}

function highlightCode(code: string, lang: string): string {
  const cleanLang = (lang || '').trim().toLowerCase();
  try {
    if (cleanLang && hljs.getLanguage(cleanLang)) {
      return hljs.highlight(code, { language: cleanLang, ignoreIllegals: true }).value;
    }
    return hljs.highlightAuto(code).value;
  } catch {
    return escapeHtml(code);
  }
}

export const MarkdownRenderer: React.FC<MarkdownRendererProps> = React.memo(({ content, onOpenArtifact }) => {
  const [copiedCodeId, setCopiedCodeId] = useState<string | null>(null);
  const [thinkingExpanded, setThinkingExpanded] = useState(false);

  const { thinkingContent, parts, htmlMap, hasMainContent } = useMemo(() => {
    let thinking = '';
    let main = content;

    const thinkingMatch = content.match(/<thinking>([\s\S]*?)<\/thinking>/i);
    if (thinkingMatch) {
      thinking = thinkingMatch[1].trim();
      main = content.replace(/<thinking>[\s\S]*?<\/thinking>/i, '').trim();
    } else {
      const openThinkingMatch = content.match(/<thinking>([\s\S]*)$/i);
      if (openThinkingMatch) {
        thinking = openThinkingMatch[1].trim();
        main = content.replace(/<thinking>[\s\S]*$/i, '').trim();
      }
    }

    const splitParts = splitCodeBlocks(main);
    const htmlObj: Record<number, string> = {};

    splitParts.forEach((p, idx) => {
      if (p.type === 'text') {
        try {
          const { textWithPlaceholders, mathHtmlMap } = renderLatexExpressions(p.text);
          const rawParsedHtml = marked.parse(textWithPlaceholders, {
            async: false,
            gfm: true,
            breaks: true,
          }) as string;

          let safeHtml = sanitizeRenderedHtml(rawParsedHtml);
          for (const [token, renderedMath] of Object.entries(mathHtmlMap)) {
            safeHtml = safeHtml.split(token).join(renderedMath);
          }

          htmlObj[idx] = safeHtml;
        } catch (err) {
          console.warn('Markdown parsing error on chunk:', err);
          htmlObj[idx] = `<p>${escapeHtml(p.text)}</p>`;
        }
      }
    });

    return {
      thinkingContent: thinking,
      parts: splitParts,
      htmlMap: htmlObj,
      hasMainContent: Boolean(main.trim()),
    };
  }, [content]);

  const isExpanded = thinkingExpanded || (!hasMainContent && Boolean(thinkingContent));

  const handleCopy = async (code: string, id: string) => {
    try {
      await navigator.clipboard.writeText(code);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = code;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      try {
        document.execCommand('copy');
      } finally {
        document.body.removeChild(textarea);
      }
    }
    setCopiedCodeId(id);
    setTimeout(() => setCopiedCodeId((prev) => (prev === id ? null : prev)), 2200);
  };

  return (
    <div className="text-slate-800 dark:text-slate-100 leading-relaxed space-y-3 font-sans break-words overflow-hidden text-[15px]">
      {thinkingContent && (
        <div className="mb-3 rounded-xl border border-slate-300/70 dark:border-slate-700/70 bg-slate-100/70 dark:bg-slate-900/50 overflow-hidden transition-all">
          <button
            type="button"
            onClick={() => setThinkingExpanded(!isExpanded)}
            className="w-full flex items-center justify-between px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800/60 transition-colors cursor-pointer"
            aria-expanded={isExpanded}
          >
            <div className="flex items-center gap-2">
              <Cpu className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
              <span>Reasoning Steps</span>
            </div>
            <div className="flex items-center gap-1 text-slate-500 dark:text-slate-400">
              <span>{isExpanded ? 'Collapse' : 'Expand'}</span>
              {isExpanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
            </div>
          </button>
          {isExpanded && (
            <div className="p-3.5 pt-2 text-xs text-slate-700 dark:text-slate-300 border-t border-slate-200 dark:border-slate-800 font-mono whitespace-pre-wrap leading-relaxed max-h-96 overflow-y-auto">
              {thinkingContent}
            </div>
          )}
        </div>
      )}

      {parts.map((part, idx) => {
        if (part.type === 'prompt') {
          const promptId = `prompt-block-${idx}`;
          const isCopied = copiedCodeId === promptId;

          return (
            <div
              key={idx}
              data-kyron-prompt-container="true"
              className="my-3.5 rounded-2xl border border-slate-300/80 dark:border-white/15 bg-white/60 dark:bg-white/[0.04] backdrop-blur-md shadow-sm overflow-hidden"
            >
              <div className="flex items-center justify-between gap-2 px-3.5 sm:px-4 py-2 border-b border-slate-200/80 dark:border-white/10 bg-slate-100/50 dark:bg-white/[0.03]">
                <div className="flex items-center gap-2 min-w-0">
                  <Sparkles className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300 shrink-0" />
                  <span className="text-xs font-semibold tracking-wide text-slate-700 dark:text-slate-200 truncate">
                    Generated Prompt
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopy(part.prompt, promptId)}
                  className="min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1 rounded-xl border border-slate-300/80 dark:border-white/15 bg-white/80 dark:bg-slate-900/70 hover:bg-white dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  aria-label="Copy generated prompt"
                >
                  {isCopied ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      <span className="text-emerald-700 dark:text-emerald-300 font-semibold">
                        Copied successfully
                      </span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>
              <div className="p-3.5 sm:p-4 max-h-[360px] overflow-y-auto whitespace-pre-wrap text-sm sm:text-[15px] leading-relaxed text-slate-800 dark:text-slate-100 font-sans select-text">
                {part.prompt}
              </div>
            </div>
          );
        }

        if (part.type === 'code') {
          const artifactId = `code-block-${idx}`;
          const isCopied = copiedCodeId === artifactId;
          const isInteractive = ['html', 'svg', 'jsx', 'tsx', 'javascript', 'js'].includes(part.lang.toLowerCase());
          const safeLang = (part.lang || 'plaintext').replace(/[^a-zA-Z0-9_-]/g, '') || 'plaintext';
          const highlightedHtml = highlightCode(part.code, part.lang);

          return (
            <div
              key={idx}
              className="my-3 rounded-xl overflow-hidden border border-slate-300 dark:border-slate-700/70 bg-[#0d1117] shadow-sm"
            >
              <div className="flex items-center justify-between px-3.5 py-1.5 bg-slate-900 border-b border-slate-800 text-xs text-slate-300">
                <div className="flex items-center gap-2 font-mono uppercase tracking-wider text-[11px] text-cyan-300">
                  <Terminal className="w-3.5 h-3.5" />
                  <span>{part.lang || 'code'}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  {onOpenArtifact && isInteractive && (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenArtifact({
                          id: artifactId,
                          type: part.lang.toLowerCase() === 'html' || part.lang.toLowerCase() === 'svg' ? 'html' : 'code',
                          title: `${part.lang.toUpperCase()} Interactive Studio`,
                          language: part.lang,
                          content: part.code,
                        })
                      }
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium bg-violet-600/30 text-violet-200 hover:bg-violet-600/50 transition-colors whitespace-nowrap cursor-pointer"
                      title="Open in Sandbox / Artifact Panel"
                    >
                      <ExternalLink className="w-3 h-3" />
                      <span>Preview</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleCopy(part.code, artifactId)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] text-slate-300 hover:text-white hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
                    aria-label="Copy code to clipboard"
                  >
                    {isCopied ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-400" />
                        <span className="text-emerald-400">Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>Copy code</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
              <pre className="p-3.5 text-xs font-mono overflow-x-auto leading-relaxed bg-[#0d1117] text-slate-100">
                <code className={`hljs language-${safeLang}`} dangerouslySetInnerHTML={{ __html: highlightedHtml }} />
              </pre>
            </div>
          );
        }

        const html = htmlMap[idx] || '';
        return (
          <div
            key={idx}
            className="kyron-markdown max-w-none"
            dangerouslySetInnerHTML={{ __html: html }}
          />
        );
      })}
    </div>
  );
});

export interface PromptChunk {
  type: 'prompt';
  lang: string;
  prompt: string;
}

export interface CodeChunk {
  type: 'code';
  lang: string;
  code: string;
}

export interface TextChunk {
  type: 'text';
  text: string;
}

export function splitCodeBlocks(content: string): (PromptChunk | CodeChunk | TextChunk)[] {
  const chunks: (PromptChunk | CodeChunk | TextChunk)[] = [];
  const regex = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(content)) !== null) {
    if (match.index > lastIndex) {
      chunks.push({
        type: 'text',
        text: content.slice(lastIndex, match.index),
      });
    }

    const lang = (match[1] || 'text').trim().toLowerCase();
    const body = match[2].trim();
    if (PROMPT_FENCE_LANGS.has(lang)) {
      chunks.push({
        type: 'prompt',
        lang,
        prompt: body,
      });
    } else {
      chunks.push({
        type: 'code',
        lang: match[1] || 'text',
        code: match[2].trimEnd(),
      });
    }

    lastIndex = regex.lastIndex;
  }

  if (lastIndex < content.length) {
    chunks.push({
      type: 'text',
      text: content.slice(lastIndex),
    });
  }

  return chunks;
}
