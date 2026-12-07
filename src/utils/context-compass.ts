import { AIMode, ContextCompassState, Message } from '../types/index.ts';

const TASK_LABELS: Record<AIMode, string> = {
  immediate: 'Rapid Q&A & Direct Execution',
  standard: 'General Problem Solving',
  'deep-reasoning': 'Deep Analytical Reasoning',
  research: 'Web Research & Verification',
  code: 'Software Engineering & Debugging',
  agent: 'Autonomous Multi-Step Agent',
  creative: 'Creative Writing & Ideation',
  study: 'Guided Learning & Study',
  writing: 'Editorial Writing & Drafting',
  image: 'Visual Concept Generation',
  video: 'Video Direction & Storyboarding',
  'video-editor': 'Timeline Video Editing',
  business: 'Strategy & Business Analysis',
  data: 'Data & Quantitative Analysis',
};

function cleanGoalSnippet(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 96);
}

function extractContextKeywords(messages: Message[]): string[] {
  const keywords = new Set<string>();
  const joined = messages
    .slice(-6)
    .map((m) => m.content || '')
    .join(' ');

  const patterns: [RegExp, string][] = [
    [/\b(typescript|ts|tsx)\b/i, 'TypeScript'],
    [/\b(javascript|js|node\.js|express)\b/i, 'JavaScript / Node'],
    [/\b(react|next\.js|tailwind|css|html)\b/i, 'Frontend UI'],
    [/\b(python|django|fastapi|pandas|numpy)\b/i, 'Python'],
    [/\b(sql|postgres|database|schema|api)\b/i, 'Backend & Data'],
    [/\b(hindi|hinglish)\b|[\u0900-\u097F]/i, 'Multilingual (Hindi/Hinglish)'],
    [/\b(pdf|csv|json|file|document)\b/i, 'Document Analysis'],
    [/\b(math|equation|calculus|physics|proof)\b/i, 'STEM & Math'],
  ];

  for (const [regex, label] of patterns) {
    if (regex.test(joined)) {
      keywords.add(label);
    }
  }

  for (const msg of messages.slice(-4)) {
    if (msg.attachments && msg.attachments.length > 0) {
      msg.attachments.forEach((a) => keywords.add(`File: ${a.name}`));
    }
  }

  return Array.from(keywords).slice(0, 4);
}

function suggestNextAction(mode: AIMode, userTurnCount: number, lastReply: string): string {
  const lowerReply = lastReply.toLowerCase();
  if (mode === 'code' || /```/.test(lastReply)) {
    return 'Ask to write unit tests or walk through edge cases for this code';
  }
  if (mode === 'research') {
    return 'Request a side-by-side comparison table or deeper verification';
  }
  if (mode === 'study') {
    return 'Ask for a quick 3-question quiz to check your understanding';
  }
  if (mode === 'deep-reasoning') {
    return 'Ask to stress-test the assumptions or show an alternative proof';
  }
  if (userTurnCount <= 1 && lowerReply.length > 250) {
    return 'Ask for a concrete real-world example or concise action checklist';
  }
  return 'Continue with a follow-up question or narrow down the next deliverable';
}

export function createDefaultCompassState(mode: AIMode): ContextCompassState {
  return {
    enabled: true,
    goal: '',
    currentTask: TASK_LABELS[mode] || 'Active Conversation',
    trackedContext: [],
    stepIndex: 0,
    totalSteps: 3,
    suggestedNextStep: '',
    userCorrected: false,
    updatedAt: Date.now(),
  };
}

export function deriveContextCompass(
  messages: Message[],
  mode: AIMode,
  existing?: ContextCompassState
): ContextCompassState {
  if (existing && !existing.enabled) {
    return existing;
  }

  const userMessages = messages.filter((m) => m.role === 'user' && !m.error);
  const assistantMessages = messages.filter((m) => m.role === 'model' && !m.isStreaming && !m.error);
  const firstUser = userMessages[0]?.content || '';
  const latestUser = userMessages[userMessages.length - 1]?.content || '';
  const latestAssistant = assistantMessages[assistantMessages.length - 1]?.content || '';

  const goal =
    existing?.userCorrected && existing.goal
      ? existing.goal
      : cleanGoalSnippet(firstUser) || 'Clarify objective';

  const currentTask =
    existing?.userCorrected && existing.currentTask
      ? existing.currentTask
      : userMessages.length > 1 && latestUser
      ? cleanGoalSnippet(latestUser)
      : TASK_LABELS[mode] || 'Answering query';

  const trackedContext = extractContextKeywords(messages);
  const totalSteps = mode === 'study' || mode === 'deep-reasoning' || mode === 'code' ? 4 : 3;
  const stepIndex = Math.min(totalSteps, Math.max(1, assistantMessages.length));

  return {
    enabled: true,
    goal,
    currentTask,
    trackedContext,
    stepIndex,
    totalSteps,
    suggestedNextStep: suggestNextAction(mode, userMessages.length, latestAssistant),
    userCorrected: existing?.userCorrected,
    updatedAt: Date.now(),
  };
}
