// server/types.ts — 类型定义
export interface Priority {
  level: 'high' | 'mid' | 'low';
}

export interface PlatformStrategy {
  platform: string;
  priority: Priority['level'];
}

export interface ProductInfoCard {
  productName: string;
  targetUsers: string;
  corePainPoints: string;
  coreFeatures: string;
  useCases: string;
  differentiation: string;
  evidence: string;
  missingInfo: string;
  // 平台策略关键信息（各平台内容生成所需）
  brandTone?: string;        // 品牌调性：如"专业可信赖""年轻活力""高端简约""温暖亲切"
  priceRange?: string;      // 价格区间：如"¥1999-2999""中高端""百元级"
  visualStyle?: string;     // 视觉风格关键词：如"科技蓝+白色""暖木色+米白""黑金高端"
  coreSlogan?: string;      // 核心卖点短句：10-20字的一句话卖点（用于海报/封面主文案）
  competitorDiff?: string;  // 竞品差异化：一句话说明与竞品的最大不同
  targetPlatforms?: string;  // 目标平台优先级：如"小红书>抖音>微信"
  keySellingPoints?: string; // 3-5个核心卖点关键词（逗号分隔，用于标签和话题）
  emotionalTrigger?: string; // 情感触发点：如"省时省力""健康焦虑""品质生活""效率提升"
}

export interface Project {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  strategies: PlatformStrategy[];
  productInfoCard?: ProductInfoCard;
  status: 'active' | 'archived';
}

export interface SourceFile {
  id: string;
  projectId: string;
  filename: string;
  type: string;
  size: string;
  uploadedAt: string;
  status: 'pending' | 'parsing' | 'parsed' | 'failed';
}

export interface GeneratedContent {
  id: string;
  projectId: string;
  platform: string;
  title: string;
  excerpt: string;
  originalText: string;
  finalText: string;
  score: number;
  evidence: string;
  priority: Priority['level'];
  hasStoryboard: boolean;
  hasVideoPrompt: boolean;
  hasVisualSuggestion: boolean;
  hasCTA: boolean;
  imagePrompt: string;
  videoPrompt: string;
  shortVideoScript: string;
  storyboard: string;
  createdAt: string;
}

export interface ViralSample {
  id: string;
  platform: string;
  type: string;
  title: string;
  excerpt: string;
  sourceUrl: string;
  tags: string[];
  views: number;
  likes: number;
  comments: number;
  shares: number;
  favorites: number;
  importedAt: string;
}

export interface PerformanceRecord {
  id: string;
  contentId: string;
  platform: string;
  title: string;
  views: number;
  likes: number;
  comments: number;
  shares: number;
  favorites: number;
  conversion: number;
  completionRate: number;
  score: number;
  notes: string;
  recordedAt: string;
}

export interface ImageModuleConfig {
  provider: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  defaultSize: string;
  defaultRatio: string;
  maxReferenceImages: number;
  maxUploadSize: string;
}

export interface ModelConfig {
  baseUrl: string;
  apiKey: string;
  textModel: string;
  visionModel: string;
  timeoutMs: number;
  maxTokens: number;
}

export interface ImageJob {
  id: string;
  prompt: string;
  size: string;
  ratio: string;
  referenceImageCount: number;
  referenceImageIds?: string[];
  enhancedPrompt?: string;
  status: 'pending' | 'running' | 'done' | 'failed';
  resultUrl?: string;
  provider?: string;
  degraded?: boolean;
  costUsd?: number;
  durationSeconds?: number;
  errorMessage?: string;
  createdAt: string;
}

export interface ReferenceImage {
  id: string;
  filename: string;
  originalName: string;
  size: number;
  url: string;
  uploadedAt: string;
}

export interface VideoStage {
  name: string;
  status: 'pending' | 'running' | 'done' | 'failed' | 'skipped';
  startedAt?: string;
  finishedAt?: string;
  message?: string;
  artifacts?: string[];
}

export interface VideoJob {
  id: string;
  projectId?: string;
  brief: string;
  pipeline: string;
  duration: number;
  style?: string;
  status: 'pending' | 'running' | 'done' | 'failed';
  currentStage: string;
  stages: VideoStage[];
  resultUrl?: string;
  costUsd?: number;
  renderRuntime?: string;
  zeroKey: boolean;
  errorMessage?: string;
  createdAt: string;
  updatedAt: string;
}

export interface OpenMontageConfig {
  installPath: string;
  pythonPath: string;
  zeroKeyMode: boolean;
  defaultPipeline: string;
}

export interface VideoModuleConfig {
  provider: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  defaultDuration: number;
  defaultResolution: string;
  maxUploadSize: string;
}

export interface ModelProvider {
  id: string;
  name: string;
  type: 'image' | 'video';
  enabled: boolean;
  baseUrl?: string;
  apiKey?: string;
  models: string[];
  defaultModel: string;
  supportedRatios?: string[];
  pricing?: string;
}

export interface Database {
  projects: Project[];
  sourceFiles: SourceFile[];
  generatedContents: GeneratedContent[];
  viralSamples: ViralSample[];
  performanceRecords: PerformanceRecord[];
  imageJobs: ImageJob[];
  referenceImages: ReferenceImage[];
  modelConfig: ModelConfig;
  imageModuleConfig: ImageModuleConfig;
  videoModuleConfig: VideoModuleConfig;
  videoJobs: VideoJob[];
  openMontageConfig: OpenMontageConfig;
  assetLibrary: AssetLibraryItem[];
  promptTemplates: PromptTemplate[];
  modelProviders: ModelProvider[];
}

// ===== 素材库 =====
export type AssetCategory = 'product' | 'character' | 'scene' | 'style';

export interface AssetLibraryItem {
  id: string;
  category: AssetCategory;
  name: string;                    // @引用名称（唯一）
  description: string;             // AI生成的特征描述（200字，注入Prompt）
  keywords: string[];                // 标签
  imageUrl?: string;               // 图片路径（产品/人物/场景有）
  attributes: Record<string, string>;  // 扩展属性
  createdAt: string;
  updatedAt: string;
}

// ===== Prompt模板 =====
export interface PromptTemplate {
  id: string;
  name: string;
  category: 'image' | 'video';
  platform?: string;
  content: string;                  // 模板内容，支持 @引用占位符
  description: string;
  isBuiltIn: boolean;
  createdAt: string;
}
