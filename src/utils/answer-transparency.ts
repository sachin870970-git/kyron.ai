import { AIMode, AnswerTransparencyMeta, Citation } from '../types';

export function buildAnswerTransparency(params: {
  content: string;
  userPrompt: string;
  mode?: AIMode;
  citations?: Citation[];
  hasAttachments?: boolean;
  modelUsed?: string;
}): AnswerTransparencyMeta | undefined {
  const clean = (params.content || '')
    .replace(/<thinking>[\s\S]*?<\/thinking>/gi, '')
    .trim();

  // Only attach Answer Transparency to substantive answers (>= 160 chars or with grounded sources)
  const sources = params.citations || [];
  if (clean.length < 160 && sources.length === 0) {
    return undefined;
  }

  // Extract concise 1-sentence summary from the first meaningful non-heading paragraph
  const lines = clean
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#') && !l.startsWith('```') && !l.startsWith('|') && !l.startsWith('---'));
  const firstSentenceSource = (lines[0] || clean).replace(/\*\*|__|\*|`/g, '');
  const sentenceMatch = firstSentenceSource.match(/^(.{25,200}?[.!?])(?:\s|$)/);
  const summary = sentenceMatch
    ? sentenceMatch[1].trim()
    : firstSentenceSource.slice(0, 180).trim() + (firstSentenceSource.length > 180 ? '...' : '');

  // Identify calibrated qualitative confidence (never fabricated numeric percentages)
  let confidenceLevel: AnswerTransparencyMeta['confidenceLevel'] = 'contextual-synthesis';
  let confidenceReason =
    'Synthesized from model training knowledge and active conversation context. Verify critical numbers or time-sensitive claims.';

  if (sources.length > 0) {
    confidenceLevel = 'verified-search';
    confidenceReason = `Grounded with ${sources.length} retrieved web source${sources.length > 1 ? 's' : ''} during this turn.`;
  } else if (params.mode === 'deep-reasoning' || params.mode === 'code') {
    confidenceLevel = 'reasoning-only';
    confidenceReason =
      'Derived via step-by-step logical or code analysis without live web retrieval. Test executable code in your runtime.';
  } else if (params.hasAttachments) {
    confidenceLevel = 'contextual-synthesis';
    confidenceReason = 'Grounded in the document/image you attached in this conversation turn.';
  }

  // Important assumptions inferred strictly from context
  const assumptions: string[] = [];
  if (sources.length === 0) {
    assumptions.push('No live web search was executed for this turn; relies on model knowledge.');
  }
  if (params.userPrompt.trim().split(/\s+/).length <= 5) {
    assumptions.push('Your prompt was brief, so standard defaults were inferred from prior conversation context.');
  }
  if (params.mode === 'code' || /```/.test(clean)) {
    assumptions.push('Code examples target current standard runtimes and should be tested against your exact dependencies.');
  }
  if (params.hasAttachments) {
    assumptions.push('Analysis is scoped strictly to the readable content of the uploaded attachment(s).');
  }
  if (assumptions.length === 0) {
    assumptions.push('Interpreted literally against your active conversation history and selected mode.');
  }

  const verifiedVsSuggestedNote =
    sources.length > 0
      ? 'Cited facts trace to the linked search sources above; recommendations, next steps, or code adaptations are AI-generated guidance.'
      : 'Core explanations reflect established patterns from model knowledge; action items, estimates, and examples are AI-generated suggestions.';

  return {
    summary,
    sources,
    assumptions,
    confidenceLevel,
    confidenceReason,
    verifiedVsSuggestedNote,
  };
}
