export type AIMode =
  | 'immediate'
  | 'standard'
  | 'deep-reasoning'
  | 'research'
  | 'code'
  | 'agent'
  | 'image'
  | 'video'
  | 'video-editor'
  | 'writing'
  | 'study'
  | 'business'
  | 'data'
  | 'creative';

export type {
  AgentRunStatus,
  AgentStepStatus,
  AgentPhase,
  TaskComplexity,
  TaskPriority,
  ToolSafetyLevel,
  AgentToolId,
  AgentTaskStep,
  AgentExecutionPlan,
  AgentExecutionLogEntry,
  AgentPendingApproval,
  AgentVerificationResult,
  AgentFinalReport,
  AgentRunState,
  AgentStreamEvent,
  AgentActionPreview,
  ToolDescriptorSummary,
  ExternalConnectorSummary,
  ToolAuditLogEntry,
} from '../server/agent-types.ts';

export type {
  MemoryType,
  MemoryCategory,
  MemoryRecord,
  MemorySettings,
  PendingMemoryCandidate,
  MemoryRetrievalItem,
  MemoryRetrievalResult,
  MemoryActivityAction,
  MemoryActivityEntry,
  MemoryStats,
  MemoryBackupPayload,
} from '../server/memory-types.ts';

export type WorkspaceTab =
  | 'chat'
  | 'image-studio'
  | 'video-studio'
  | 'video-editor'
  | 'multiverse'
  | 'scientific-engine'
  | 'ai-agents'
  | 'my-projects'
  | 'memory-center'
  | 'privacy-center';

export interface Attachment {
  id: string;
  name: string;
  size: number;
  mimeType: string;
  data: string; // base64 or data URL
}

export interface Citation {
  title: string;
  url: string;
  domain: string;
  snippet?: string;
}

export interface Artifact {
  id: string;
  type: 'code' | 'html' | 'markdown' | 'table';
  title: string;
  language?: string;
  content: string;
}

export interface GeneratedImageMeta {
  imageUrl: string;
  prompt: string;
  aspectRatio: string;
  style?: string;
  quality?: string;
  seed?: number;
}

export interface LatencyMetrics {
  ttftMs: number;
  totalMs: number;
  tokensPerSec?: number;
}

export interface DualWorkResponse {
  hardWork: string;
  smartWork: string;
  detectedTopic?: string;
}

export interface WatermarkConfig {
  enabled: boolean;
  text: string;
  placement: 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left' | 'center';
  opacity: number;
  style: 'subtle' | 'visible' | 'glow';
  fontSize: number;
}

export interface ContextCompassState {
  enabled: boolean;
  goal: string;
  currentTask: string;
  trackedContext: string[];
  stepIndex: number;
  totalSteps: number;
  suggestedNextStep: string;
  userCorrected?: boolean;
  updatedAt: number;
}

export interface PdfArtifact {
  id: string;
  title: string;
  fileName: string;
  downloadUrl: string;
  sizeBytes?: number;
  pageCount?: number;
  previewExcerpt?: string;
  createdAt: number;
}

export interface Message {
  id: string;
  role: 'user' | 'model' | 'system';
  content: string;
  timestamp: number;
  mode?: AIMode;
  modelUsed?: string;
  attachments?: Attachment[];
  citations?: Citation[];
  artifacts?: Artifact[];
  pdfArtifact?: PdfArtifact;
  imageOutput?: GeneratedImageMeta;
  isStreaming?: boolean;
  error?: string;
  latency?: LatencyMetrics;
  metrics?: LatencyMetrics;
  dualWork?: DualWorkResponse;
  caption?: {
    text: string;
    language: 'english' | 'hindi' | 'hinglish';
    promptLanguage?: 'english' | 'hinglish' | 'hindi';
  };
}

export interface ChatSession {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messages: Message[];
  mode: AIMode;
  customSystemPrompt?: string;
  isPinned?: boolean;
  compass?: ContextCompassState;
}

export interface UserConversationRecord extends ChatSession {
  conversationId: string;
  ownerUid: string;
}

export interface UserSettings {
  defaultMode: AIMode;
  theme: 'dark' | 'light' | 'system' | 'midnight';
  voice: 'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr' | 'Aoede';
  temperature: number;
  customSystemPrompt: string;
  preferredModel?: string;
  language?: string;
  autoSpeak?: boolean;
  speechSpeed?: number;
  contextTurnLimit?: number;
  subtitlesEnabled?: boolean;
  subtitleLanguage?: 'english' | 'hindi' | 'hinglish' | 'auto';
  notifySound?: boolean;
  notifyResponses?: boolean;
  notifyUpdates?: boolean;
}

export interface UserAccount {
  id: string;
  name: string;
  email: string;
  avatar: string;
  role: 'admin' | 'user' | 'pro';
  plan: PlanTier;
  isAuthenticated: boolean;
  twoFactorEnabled: boolean;
  autoLockMinutes: number; // 0 = disabled, 5, 15, 30
  incognitoMode: boolean;
  localEncryption: boolean;
  piiMasking: boolean;
  noTrainingPolicy: boolean;
  dataRetentionDays: number; // 0 = permanent, 1, 7, 30
  createdAt: number;
  lastLoginAt: number;
  sessionToken?: string;
  authMethod?: 'firebase' | 'email_otp' | 'guest';
}

export interface AuthSession {
  id: string;
  device: string;
  browser: string;
  os: string;
  ip: string;
  location: string;
  lastActiveAt: number;
  isCurrent: boolean;
}

// Subscription & Billing Types
export type PlanTier = 'free' | 'basic' | 'pro' | 'premium' | 'ultra' | 'ultra-max' | 'enterprise';
export type BillingInterval = 'monthly' | 'yearly';

export interface PlanLimits {
  dailyMessages: number;
  dailyImages: number;
  videoGenerations: number;
  maxFileUploadMb: number;
  allow4k: boolean;
  allowResearchMode: boolean;
  priorityProcessing: boolean;
}

export interface PlanCatalogEntry {
  id: PlanTier;
  name: string;
  badge: string;
  description: string;
  monthlyPriceINR: number;
  yearlyPriceINR: number;
  monthlyPriceUSD: number;
  yearlyPriceUSD: number;
  monthlyCredits: number;
  dailyMessageLimit: number;
  maxResolution: string;
  voiceQuality: string;
  features: string[];
  isActive: boolean;
}

export interface DailyUsageSummary {
  userId: string;
  utcDate: string;
  used: number;
  limit: number;
  remaining: number;
  isUnlimited: boolean;
  resetDateUtc: string;
}

export interface UserEntitlements {
  tier: PlanTier;
  isOwnerUnlimited: boolean;
  allPlansUnlocked: boolean;
  unlockedPlans?: PlanTier[];
  unlockedFeatures?: string[];
  unlimitedAiUsage: boolean;
  unlimitedCredits: boolean;
  unlimitedImageGeneration: boolean;
  unlimitedVoice: boolean;
  bypassPayment: boolean;
  maxResolution: string;
  allow4k: boolean;
  allow8k: boolean;
  allowResearchMode: boolean;
  priorityProcessing: boolean;
}

export interface SubscriptionState {
  plan: PlanTier;
  interval: BillingInterval;
  status: 'active' | 'expired' | 'canceled' | 'cancelled' | 'pending' | 'trialing';
  renewalDate: string;
  expiryDateMs?: number;
  gateway?: string;
  isOwnerUnlimited?: boolean;
  dailyMessagesUsed: number;
  dailyMessagesDate?: string;
  dailyMessageLimit?: number;
  imageGenerationsUsed: number;
  videoGenerationsUsed: number;
}

export interface CreditWallet {
  userId: string;
  balance: number;
  monthlyAllowance: number;
  isUnlimited?: boolean;
  totalSpent: number;
  voiceSecondsUsed: number;
  updatedAt: number;
}

export type PaymentGatewayId = 'razorpay' | 'cashfree' | 'phonepe' | 'stripe';

export interface PaymentGatewayStatus {
  id: PaymentGatewayId;
  name: string;
  region: 'India' | 'International' | 'Global';
  methods: string[];
  configured: boolean;
  isLiveMode: boolean;
  missingEnvVars: string[];
  webhookConfigured?: boolean;
  missingWebhookEnvVars?: string[];
  recommendedCurrency: 'INR' | 'USD';
}

export type PaymentTxStatus = 'created' | 'pending' | 'paid' | 'failed' | 'cancelled' | 'refunded';

export interface VerifiedTransactionRecord {
  transactionId: string;
  orderId: string;
  userId: string;
  userEmail?: string;
  gateway: PaymentGatewayId | 'admin_grant';
  gatewayPaymentId: string;
  planId: PlanTier;
  interval: BillingInterval;
  amountMinor: number;
  amount: number;
  currency: 'INR' | 'USD';
  method: string;
  status: PaymentTxStatus;
  invoiceNumber: string;
  createdAt: number;
  verifiedAt?: number;
  failureReason?: string;
}

export interface PaymentTransaction {
  id: string;
  orderId?: string;
  gatewayPaymentId?: string;
  gateway?: string;
  method?: string;
  date: string;
  amount: number;
  currency?: 'INR' | 'USD';
  plan: PlanTier;
  interval: BillingInterval;
  invoiceNumber: string;
  status: 'succeeded' | 'paid' | 'pending' | 'failed' | 'cancelled' | 'refunded';
}

// Voice Providers & Preferences Types
export type VoiceProviderId =
  | 'gemini'
  | 'sarvam'
  | 'google_cloud'
  | 'elevenlabs'
  | 'azure'
  | 'openai'
  | 'polly';

export type VoiceGender = 'female' | 'male' | 'neutral';
export type VoiceOutputMode = 'premium' | 'text_only';
export type VoiceEmotionTone =
  | 'warm'
  | 'professional'
  | 'cheerful'
  | 'calm'
  | 'empathetic'
  | 'energetic';

export interface VoiceProviderStatus {
  id: VoiceProviderId;
  displayName: string;
  isEnabled: boolean;
  configured: boolean;
  available: boolean;
  priority: number;
  supportsHindi: boolean;
  supportsStreaming: boolean;
  missingEnvVars: string[];
  description: string;
}

export interface VoiceModelInfo {
  id: string;
  provider: VoiceProviderId;
  providerName: string;
  providerVoiceId: string;
  name: string;
  gender: VoiceGender;
  language: string;
  languageCode: string;
  accent: string;
  style: string;
  supportedTones: VoiceEmotionTone[];
  isHindiNative: boolean;
  supportsStreaming: boolean;
  samplePreviewText: string;
  creditsPer1kChars: number;
}

export interface VoicePreferences {
  userId: string;
  preferredVoiceId: string;
  preferredProvider: VoiceProviderId;
  language: string;
  accent: string;
  gender: VoiceGender;
  tone: VoiceEmotionTone;
  speed: number;
  pitch: number;
  volume: number;
  autoLanguageDetect: boolean;
  autoPunctuation: boolean;
  autoPlay: boolean;
  subtitlesEnabled?: boolean;
  subtitleLanguage?: 'english' | 'hindi' | 'hinglish' | 'auto';
  updatedAt: number;
}

export interface VoiceUsageHistoryEntry {
  usageId: string;
  userId: string;
  providerId: string;
  voiceId: string;
  language: string;
  characterCount: number;
  creditsUsed: number;
  latencyMs: number;
  status: 'success' | 'failed' | 'fallback';
  errorMessage?: string;
  createdAt: number;
}

export interface AdminConfig {
  freeDailyMessages: number;
  freeDailyImages: number;
  proPriceMonthly: number;
  proPriceYearly: number;
  proDailyMessages: number;
  proDailyImages: number;
  ultraPriceMonthly: number;
  ultraPriceYearly: number;
  ultraDailyMessages: number;
  ultraDailyImages: number;
  activeModelOverride: string;
  maintenanceMode: boolean;
  watermarkConfig: WatermarkConfig;
}

// Image Studio Types
export interface GeneratedImageItem {
  id: string;
  url: string;
  prompt: string;
  enhancedPrompt?: string;
  negativePrompt?: string;
  cameraSettings?: string;
  style: string;
  aspectRatio: string;
  quality: string;
  width?: number;
  height?: number;
  seed: number;
  engine?: string;
  createdAt: number;
  isFavorite?: boolean;
  isUpscaled?: boolean;
  originalUrl?: string;
}

// Video Studio & Editor Types
export interface VideoStoryboardScene {
  sceneIndex: number;
  duration: number;
  description: string;
  subtitle: string;
  cameraMotion: 'zoom-in' | 'zoom-out' | 'pan-left' | 'pan-right' | 'orbit' | 'tilt-up' | 'dolly-in';
  visualParticles: string;
  subject: string;
  imageUrl?: string | null;
}

export interface VideoQualityScorecard {
  promptAdherence: number;
  temporalConsistency: number;
  sharpness: number;
  visualSharpness?: number;
  motionFluidity: number;
  overallRating: string;
  inspectionPassed: boolean;
}

export interface VideoStoryboard {
  title: string;
  mood: string;
  colorPalette: {
    background: string;
    primary: string;
    accent: string;
    text: string;
  };
  audioCue: string;
  scenes: VideoStoryboardScene[];
  qualityScorecard?: VideoQualityScorecard;
}

export interface GeneratedVideoClip {
  id: string;
  title: string;
  videoUrl: string;
  duration: number;
  aspectRatio: '16:9' | '9:16' | '1:1';
  style: string;
  prompt: string;
  enhancedPrompt?: string;
  cameraMovement?: string;
  motionIntensity?: string;
  resolution?: string;
  qualityScorecard?: VideoQualityScorecard;
  storyboard?: VideoStoryboard;
  createdAt: number;
}

export interface SubtitleCue {
  id: string;
  start: number;
  end: number;
  text: string;
}

export interface TextOverlay {
  id: string;
  text: string;
  position: 'top' | 'center' | 'bottom';
  color: string;
  fontSize: number;
  start: number;
  end: number;
}

export interface VideoTrackClip {
  id: string;
  type: 'video' | 'audio' | 'text' | 'image';
  title: string;
  start: number;
  duration: number;
  color?: string;
  src?: string;
  volume?: number;
  content?: string;
}

export interface VideoEditorState {
  trimStart: number;
  trimEnd: number;
  filter: 'none' | 'cinematic' | 'cyberpunk' | 'vhs' | 'noir' | 'vintage' | 'matrix' | 'warm';
  aspectRatio: '16:9' | '9:16' | '1:1' | '4:5';
  playbackSpeed: number;
  volume: number;
  isMuted: boolean;
  brightness: number;
  contrast: number;
  saturation: number;
  vignette: number;
  subtitles: SubtitleCue[];
  textOverlays: TextOverlay[];
  tracks: VideoTrackClip[];
}

export interface MultiverseAgentResult {
  model: string;
  profile: {
    name: string;
    role: string;
    color: string;
    badge: string;
    model: string;
  };
  status: 'success' | 'error';
  content: string;
  latencyMs: number;
  wordCount: number;
  estimatedTokens: number;
  error?: string;
  timestamp: number;
}

export interface MultiverseCouncilResponse {
  success: boolean;
  prompt: string;
  mode: 'compare' | 'debate' | 'collaborate' | 'consensus';
  totalDurationMs: number;
  agents: MultiverseAgentResult[];
  arbiter: {
    recommendedBestModel: string;
    evaluationSummary: string;
    masterSynthesis: string;
  };
}
