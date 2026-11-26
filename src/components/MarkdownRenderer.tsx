import React, { useState, useMemo } from 'react';
import { Copy, Check, Terminal, ExternalLink, ChevronDown, ChevronRight, Cpu } from 'lucide-react';
import { marked } from 'marked';
import katex from 'katex';
import hljs from 'highlight.js';
import { Artifact } from '../types';

interface MarkdownRendererProps {
  content: string;
  onOpenArtifact?: (artifact: Artifact) => void;
}

function renderLatexExpressions(rawText: string): { textWithPlaceholders: string; mathHtmlMap: Record<string, string> } {
  const mathHtmlMap: Record<string, string> = {};
  let counter = 0;

  // 1. Block display math: $$...$$
  let processed = rawText.replace(/\$\$([\s\S]+?)\$\$/g, (_match, expr) => {
    const token = `@@KYRON_MATH_BLOCK_${counter++}@@`;
    try {
      mathHtmlMap[token] = katex.renderToString(expr.trim(), {
        displayMode: true,
        throwOnError: false,
        strict: false,
      });
    } catch {
      mathHtmlMap[token] = `<pre>${expr}</pre>`;
    }
    return `\n\n${token}\n\n`;
  });

  // 2. Inline math: $...$ (safely ignores currency like $9 or $50/mo)
  processed = processed.replace(/(?<!\\)\$(?!\s)(?!\d+(?:[.,]\d+)?(?:\s|\/|$))([^$\n]+?)(?<!\s)\$/g, (match, expr) => {
    const trimmed = expr.trim();
    // Require math-like tokens (operators, backslash commands, letters, braces, subscripts/superscripts)
    if (!/[\\^_{}=+\-*/<>a-zA-Z]/.test(trimmed)) {
      return match;
    }
    const token = `@@KYRON_MATH_INLINE_${counter++}@@`;
    try {
      mathHtmlMap[token] = katex.renderToString(trimmed, {
        displayMode: false,
        throwOnError: false,
        strict: false,
      });
    } catch {
      mathHtmlMap[token] = match;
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
    return code
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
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
          let parsedHtml = marked.parse(textWithPlaceholders, {
            async: false,
            gfm: true,
            breaks: true,
          }) as string;

          for (const [token, renderedMath] of Object.entries(mathHtmlMap)) {
            parsedHtml = parsedHtml.split(token).join(renderedMath);
          }

          htmlObj[idx] = parsedHtml;
        } catch (err) {
          console.warn('Markdown parsing error on chunk:', err);
          htmlObj[idx] = `<p>${p.text.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`;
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

  const handleCopy = (code: string, id: string) => {
    navigator.clipboard.writeText(code);
    setCopiedCodeId(id);
    setTimeout(() => setCopiedCodeId(null), 2000);
  };

  return (
    <div className="text-slate-800 dark:text-slate-100 leading-relaxed space-y-3 font-sans break-words overflow-hidden text-[15px]">
      {/* Reasoning / Thinking Process Disclosure */}
      {thinkingContent && (
        <div className="mb-3 rounded-xl border border-violet-300/60 dark:border-violet-500/25 bg-violet-50/70 dark:bg-violet-950/20 overflow-hidden transition-all">
          <button
            type="button"
            onClick={() => setThinkingExpanded(!isExpanded)}
            className="w-full flex items-center justify-between px-3.5 py-2 text-xs font-medium text-violet-700 dark:text-violet-300 hover:bg-violet-100/70 dark:hover:bg-violet-900/30 transition-colors cursor-pointer"
            aria-expanded={isExpanded}
          >
            <div className="flex items-center gap-2">
              <Cpu className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
              <span>Reasoning Steps</span>
            </div>
            <div className="flex items-center gap-1 text-violet-600/80 dark:text-violet-400/80">
              <span>{isExpanded ? 'Collapse' : 'Expand'}</span>
              {isExpanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
            </div>
          </button>
          {isExpanded && (
            <div className="p-3.5 pt-2 text-xs text-violet-900 dark:text-violet-200/90 border-t border-violet-200 dark:border-violet-500/15 font-mono whitespace-pre-wrap leading-relaxed max-h-96 overflow-y-auto">
              {thinkingContent}
            </div>
          )}
        </div>
      )}

      {/* Main Content Parsed */}
      {parts.map((part, idx) => {
        if (part.type === 'code') {
          const artifactId = `code-block-${idx}`;
          const isCopied = copiedCodeId === artifactId;
          const isInteractive = ['html', 'svg', 'jsx', 'tsx', 'javascript', 'js'].includes(part.lang.toLowerCase());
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
                    onClick={() => handleCopy(part.code, artifactId)}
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
                <code className={`hljs language-${part.lang || 'plaintext'}`} dangerouslySetInnerHTML={{ __html: highlightedHtml }} />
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

interface CodeChunk {
  type: 'code';
  lang: string;
  code: string;
}

interface TextChunk {
  type: 'text';
  text: string;
}

function splitCodeBlocks(content: string): (CodeChunk | TextChunk)[] {
  const chunks: (CodeChunk | TextChunk)[] = [];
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

    chunks.push({
      type: 'code',
      lang: match[1] || 'text',
      code: match[2].trimEnd(),
    });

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
