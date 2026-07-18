// server/index.ts — 新媒体 AI 工作流后端服务
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import AdmZip from 'adm-zip';
import pdfParse from 'pdf-parse';
import * as XLSX from 'xlsx';
import mammoth from 'mammoth';
import { createSeedData } from './seed';
import type { Database, Project, GeneratedContent, ViralSample, PerformanceRecord, ImageJob, ReferenceImage, ModelConfig, ImageModuleConfig, VideoModuleConfig, PlatformStrategy, ProductInfoCard, VideoJob, VideoStage, OpenMontageConfig, AssetLibraryItem, PromptTemplate, ModelProvider } from './types';
import { runPreflight, generateImage, runVideoPipeline, getDefaultConfig } from './openmontage';

const app = express();
const PORT = process.env.PORT || 8787;
const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_PATH = path.join(DATA_DIR, 'db.json');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');

// ===== Middleware =====
app.use(cors());
app.use(express.json({ limit: '50mb' }));

// ===== File Upload Setup =====
const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
    filename: (_req, file, cb) => {
      const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
      // 修复：multer 默认用 latin1 编码文件名，中文需转为 utf8
      const originalname = Buffer.from(file.originalname, 'latin1').toString('utf8');
      cb(null, uniqueSuffix + '-' + originalname);
    },
  }),
  limits: { fileSize: 100 * 1024 * 1024 },
});

// 参考图专用上传（保存到 reference-images 目录）
const REF_IMAGES_DIR = path.join(DATA_DIR, 'reference-images');
const ASSET_IMAGES_DIR = path.join(DATA_DIR, 'asset-images');
const uploadRefImage = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, REF_IMAGES_DIR),
    filename: (_req, file, cb) => {
      const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
      const originalname = Buffer.from(file.originalname, 'latin1').toString('utf8');
      cb(null, uniqueSuffix + '-' + originalname);
    },
  }),
  limits: { fileSize: 100 * 1024 * 1024 },
});

// 素材图片专用上传
const uploadAssetImage = multer({ dest: ASSET_IMAGES_DIR, limits: { fileSize: 100 * 1024 * 1024 } });

// ===== 文件文本提取 =====
// 从 PPTX/DOCX/PDF/Excel 等文件中提取纯文本
async function extractTextFromFile(filePath: string, filename: string): Promise<string> {
  const ext = path.extname(filename).toLowerCase();

  try {
    if (ext === '.pptx') {
      return extractTextFromPptx(filePath);
    }
    if (ext === '.docx') {
      return await extractTextFromDocx(filePath);
    }
    if (ext === '.pdf') {
      return extractTextFromPdf(filePath);
    }
    if (ext === '.xlsx' || ext === '.xlsm' || ext === '.xls') {
      return extractTextFromExcel(filePath);
    }
    if (ext === '.txt' || ext === '.md' || ext === '.csv' || ext === '.json') {
      return fs.readFileSync(filePath, 'utf-8').substring(0, 12000);
    }
    // 其他类型尝试以文本读取
    const buffer = fs.readFileSync(filePath);
    const text = buffer.toString('utf-8');
    const printable = text.substring(0, 1000).replace(/[\x20-\x7E\u4e00-\u9fff\u3000-\u303f\n\r\t]/g, '');
    if (printable.length < 200) {
      return text.substring(0, 12000);
    }
    return `[二进制文件] 文件类型 ${ext} 暂不支持直接文本提取，请转换为 PPTX/DOCX/PDF/TXT/XLSX 格式后重新上传。`;
  } catch (err) {
    return `[提取失败] ${(err as Error).message}`;
  }
}

// 从 PPTX 提取文本：PPTX 是 ZIP，幻灯片在 ppt/slides/slideN.xml 中，文本在 <a:t> 标签内
function extractTextFromPptx(filePath: string): string {
  const zip = new AdmZip(filePath);
  const entries = zip.getEntries();
  const slideEntries = entries
    .filter(e => /^ppt\/slides\/slide\d+\.xml$/.test(e.entryName))
    .sort((a, b) => {
      const numA = parseInt(a.entryName.match(/slide(\d+)/)?.[1] || '0');
      const numB = parseInt(b.entryName.match(/slide(\d+)/)?.[1] || '0');
      return numA - numB;
    });

  if (slideEntries.length === 0) {
    return '[PPTX文件] 未找到幻灯片内容，可能是空文件或格式异常。';
  }

  const slides: string[] = [];
  for (let i = 0; i < slideEntries.length; i++) {
    const xmlContent = slideEntries[i].getData().toString('utf-8');
    // 提取 <a:t> 标签内的文本（PowerPoint 文本节点）
    const texts: string[] = [];
    const regex = /<a:t>([\s\S]*?)<\/a:t>/g;
    let match;
    while ((match = regex.exec(xmlContent)) !== null) {
      // 解码 XML 实体
      const text = match[1]
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'");
      if (text.trim()) texts.push(text.trim());
    }
    if (texts.length > 0) {
      slides.push(`【第${i + 1}页】${texts.join(' ')}`);
    }
  }

  const result = slides.join('\n');
  return result.substring(0, 12000) || '[PPTX文件] 幻灯片中未提取到文本内容。';
}

// 从 DOCX 提取文本：使用 mammoth 保留段落结构
async function extractTextFromDocx(filePath: string): Promise<string> {
  try {
    const buffer = fs.readFileSync(filePath);
    const result = await mammoth.extractRawText({ buffer });
    return result.value.substring(0, 12000) || '[DOCX文件] 未提取到文本内容。';
  } catch (err) {
    // mammoth 失败时回退到 adm-zip 正则方式
    try {
      const zip = new AdmZip(filePath);
      const docEntry = zip.getEntry('word/document.xml');
      if (!docEntry) return '[DOCX文件] 未找到文档内容。';
      const xmlContent = docEntry.getData().toString('utf-8');
      const texts: string[] = [];
      const regex = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g;
      let match;
      while ((match = regex.exec(xmlContent)) !== null) {
        const text = match[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'");
        if (text.trim()) texts.push(text.trim());
      }
      return texts.join('').substring(0, 12000) || '[DOCX文件] 未提取到文本内容。';
    } catch (e2) {
      return `[DOCX提取失败] ${(e2 as Error).message}`;
    }
  }
}

// 从 PDF 提取文本：使用 pdf-parse 逐页提取
function extractTextFromPdf(filePath: string): string {
  try {
    const buffer = fs.readFileSync(filePath);
    const data = pdfParse(buffer);
    const pages = data.text.split(/\f/).filter(p => p.trim());
    if (pages.length === 0) {
      return '[PDF文件] 未提取到文本内容，可能是扫描件（图片型PDF），建议转换为文本版PDF或上传PPTX/DOCX格式。';
    }
    const result = pages.map((text, i) => `【第${i + 1}页】${text.trim()}`).join('\n');
    return result.substring(0, 12000);
  } catch (err) {
    return `[PDF提取失败] ${(err as Error).message}`;
  }
}

// 从 Excel 提取文本：使用 SheetJS 读取所有 sheet
function extractTextFromExcel(filePath: string): string {
  try {
    const workbook = XLSX.readFile(filePath);
    const sheets: string[] = [];
    for (const sheetName of workbook.SheetNames) {
      const sheet = workbook.Sheets[sheetName];
      const data = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
      if (data.length === 0) continue;
      const rows = data
        .map(row => (row as any[]).filter(c => c !== '').join('\t'))
        .filter(r => r.length > 0);
      if (rows.length > 0) {
        sheets.push(`【工作表：${sheetName}】\n${rows.join('\n')}`);
      }
    }
    return sheets.join('\n\n').substring(0, 12000) || '[Excel文件] 未提取到数据内容。';
  } catch (err) {
    return `[Excel提取失败] ${(err as Error).message}`;
  }
}

// ===== Database Helper =====
let db: Database;

function loadDatabase(): Database {
  if (fs.existsSync(DB_PATH)) {
    const raw = fs.readFileSync(DB_PATH, 'utf-8');
    return JSON.parse(raw);
  }
  const seed = createSeedData();
  saveDatabase(seed);
  return seed;
}

function saveDatabase(data: Database): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  fs.writeFileSync(DB_PATH, JSON.stringify(data, null, 2), 'utf-8');
}

function generateId(prefix: string): string {
  return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).substring(2, 7);
}

function initPromptTemplates(): PromptTemplate[] {
  return [
    { id: generateId('PT'), name: '小红书种草配图', category: 'image', platform: '小红书', content: '@产品 在@场景中的使用场景，@风格风格，柔光，生活化氛围，产品细节清晰可见，适合小红书种草笔记配图', description: '适用于小红书种草笔记的产品使用场景配图', isBuiltIn: true, createdAt: new Date().toISOString() },
    { id: generateId('PT'), name: '朋友圈海报', category: 'image', platform: '微信朋友圈', content: '@产品的商业宣传海报，@风格视觉风格，品牌色调，产品居中构图，高清细节，精美排版，适合朋友圈传播', description: '适用于微信朋友圈的产品宣传海报', isBuiltIn: true, createdAt: new Date().toISOString() },
    { id: generateId('PT'), name: '公众号封面', category: 'image', platform: '微信公众号', content: '16:9横版封面图，展示@产品在@场景中的使用效果，专业摄影风格，品牌色调，信息传达清晰', description: '适用于微信公众号文章封面图', isBuiltIn: true, createdAt: new Date().toISOString() },
    { id: generateId('PT'), name: '抖音短视频', category: 'video', platform: '抖音', content: '前3秒钩子：展示@产品的核心卖点，快速切入。中段：@人物在@场景中使用@产品的实操演示。结尾：引导点赞评论关注', description: '适用于抖音短视频脚本', isBuiltIn: true, createdAt: new Date().toISOString() },
    { id: generateId('PT'), name: 'B站知识视频', category: 'video', platform: 'B站', content: '开场提问引发思考，@产品功能演示与讲解，@场景实拍画面，知识点穿插，结尾总结+一键三连引导', description: '适用于B站知识类视频脚本', isBuiltIn: true, createdAt: new Date().toISOString() },
  ];
}

function ensureDataDirs(): void {
  const dirs = [
    DATA_DIR, UPLOADS_DIR,
    path.join(DATA_DIR, 'reference-images'),
    path.join(DATA_DIR, 'generated-images'),
    path.join(DATA_DIR, 'video-projects'),
    path.join(DATA_DIR, 'video-assets'),
    path.join(DATA_DIR, 'asset-images'),
  ];
  dirs.forEach(dir => {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  });
}

// ===== Initialize =====
ensureDataDirs();
db = loadDatabase();

// 数据库迁移：补充新增字段（videoModuleConfig）
if (!db.videoModuleConfig) {
  db.videoModuleConfig = {
    provider: 'jiutian-moma',
    baseUrl: 'https://jiutian.10086.cn/largemodel/moma/api/v3/video/generations/tasks',
    apiKey: '',
    model: 'bytedance/seedance-2.0',
    defaultDuration: 30,
    defaultResolution: '1280x720',
    maxUploadSize: '100MB',
  };
  saveDatabase(db);
}
if (!db.videoJobs) {
  db.videoJobs = [];
  saveDatabase(db);
}
if (!db.referenceImages) {
  db.referenceImages = [];
  saveDatabase(db);
}
if (!db.assetLibrary) {
  db.assetLibrary = [];
  saveDatabase(db);
}
if (!db.promptTemplates) {
  db.promptTemplates = initPromptTemplates();
  saveDatabase(db);
}
if (!db.modelProviders) {
  db.modelProviders = [
    { id: 'pollinations', name: 'Pollinations.ai', type: 'image', enabled: true, models: ['flux', 'flux-realism', 'flux-anime', 'flux-3d'], defaultModel: 'flux', supportedRatios: ['1:1', '16:9', '9:16', '4:3', '3:4'], pricing: '免费' },
    { id: 'jiutian', name: '九天大模型', type: 'image', enabled: true, baseUrl: '', apiKey: '', models: ['cntxt2image'], defaultModel: 'cntxt2image', supportedRatios: ['1:1', '16:9', '9:16'], pricing: '按量计费' },
    { id: 'jiutian-video', name: '九天视频', type: 'video', enabled: true, baseUrl: '', apiKey: '', models: ['bytedance/seedance-2.0'], defaultModel: 'bytedance/seedance-2.0', supportedRatios: ['16:9', '9:16'], pricing: '按量计费' },
    { id: 'kling', name: '可灵 Kling', type: 'image', enabled: false, baseUrl: '', apiKey: '', models: ['kling-v1', 'kling-v2'], defaultModel: 'kling-v2', supportedRatios: ['1:1', '16:9', '9:16', '4:3', '3:4'], pricing: '0.005元/次' },
    { id: 'jimeng', name: '即梦 Jimeng', type: 'image', enabled: false, baseUrl: '', apiKey: '', models: ['seedream-3.0', 'seedream-3.1'], defaultModel: 'seedream-3.0', supportedRatios: ['1:1', '16:9', '9:16'], pricing: '按量计费' },
    { id: 'minimax-video', name: 'MiniMax 视频', type: 'video', enabled: false, baseUrl: 'https://platform.minimaxi.com', apiKey: '', models: ['I2V-01', 'I2V-01-live', 'I2V-01-Director'], defaultModel: 'I2V-01', supportedRatios: ['16:9'], pricing: '按量计费' },
  ];
  saveDatabase(db);
}

// ===== Pollinations.ai 图片生成（Node.js 原生，无需 Python 子进程）=====
// 九天图片 API 虽能成功生成图片，但图片文件存储在九天文件服务器上，
// 需要 Keycloak 认证（与 API Key 不同），API Key 无法直接下载。
// 因此使用 Pollinations.ai 作为可靠的图片生成后端（免费、无需 API Key）。
async function generateImageWithPollinations(
  prompt: string,
  outputPath: string,
  width: number = 1024,
  height: number = 1024
): Promise<{ success: boolean; provider: string; error?: string }> {
  const encodedPrompt = encodeURIComponent(prompt.substring(0, 500));
  const url = `https://image.pollinations.ai/prompt/${encodedPrompt}?width=${width}&height=${height}&nologo=true&model=flux`;

  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(120000) });
    if (!response.ok) {
      return { success: false, provider: 'pollinations', error: `HTTP ${response.status}` };
    }
    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('image')) {
      return { success: false, provider: 'pollinations', error: `非图片响应: ${contentType}` };
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    fs.writeFileSync(outputPath, buffer);
    return { success: true, provider: 'pollinations' };
  } catch (err) {
    return { success: false, provider: 'pollinations', error: (err as Error).message };
  }
}

// ===== 九天视觉模型：根据模型类型自动选择 /image/text 或 /chat/completions 端点 =====
function isChatBasedVisionModel(model: string): boolean {
  // LLMImage2Text 是九天专用图片识别接口，走 /image/text
  // 其他模型（如 qwen3.6-35b 等）是多模态Chat模型，走 /chat/completions
  return !!model && model.toLowerCase() !== 'llmimage2text';
}

async function callVisionModel(imagePath: string | null, prompt: string, maxTokens?: number): Promise<string> {
  if (!db.modelConfig.apiKey) {
    return '';
  }
  try {
    const model = db.modelConfig.visionModel || 'LLMImage2Text';
    const baseUrl = db.modelConfig.baseUrl.replace(/\/$/, '');
    const useChatEndpoint = isChatBasedVisionModel(model);

    const userContent: any[] = [
      { type: 'text', text: prompt }
    ];
    if (imagePath) {
      const buffer = fs.readFileSync(imagePath);
      const base64 = buffer.toString('base64');
      const ext = path.extname(imagePath).toLowerCase();
      const mimeType = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
      userContent.push({ type: 'image_url', image_url: { url: `data:${mimeType};base64,${base64}` } });
    }

    const apiUrl = baseUrl + (useChatEndpoint ? '/chat/completions' : '/image/text');
    const response = await fetch(apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + db.modelConfig.apiKey,
      },
      body: JSON.stringify({
        model: model,
        messages: [{ role: 'user', content: userContent }],
        max_tokens: maxTokens || 500,
      }),
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      console.error(`[callVisionModel] ${apiUrl} 返回 ${response.status}: ${errText.substring(0, 200)}`);
      return '';
    }
    const data = await response.json() as any;
    // 兼容两种响应格式：九天 /image/text 返回 result.text，/chat/completions 返回 choices[0].message.content
    return data.result?.text || data.choices?.[0]?.message?.content || '';
  } catch (err) {
    console.error('[callVisionModel] 调用失败:', (err as Error).message);
    return '';
  }
}

async function describeImageWithVision(imagePath: string, category?: string): Promise<string> {
  const categoryHint = category ? `这是一个${category === 'product' ? '产品' : category === 'character' ? '人物' : category === 'scene' ? '场景' : '风格'}素材。` : '';
  return callVisionModel(imagePath,
    `${categoryHint}请详细描述这张图片中的产品或主体对象，包括颜色、形状、材质、关键外观特征、品牌标识、风格等信息。描述应简洁但足以辅助AI图片生成场景融合。限200字以内。`,
    500
  );
}

function resolveAssetReferences(prompt: string): { resolvedPrompt: string; referencedAssets: any[]; referenceImageUrls: string[] } {
  const refPattern = /@(\S{1,20})/g;
  const mentions: string[] = [];
  let match;
  while ((match = refPattern.exec(prompt)) !== null) {
    mentions.push(match[1]);
  }
  if (mentions.length === 0) return { resolvedPrompt: prompt, referencedAssets: [], referenceImageUrls: [] };
  const unique = [...new Set(mentions)];
  let resolved = prompt;
  const referencedAssets: any[] = [];
  const referenceImageUrls: string[] = [];
  for (const name of unique) {
    const asset = db.assetLibrary.find(a => a.name === name);
    if (asset) {
      resolved = resolved.replace(new RegExp('@' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'), asset.description);
      referencedAssets.push(asset);
      if (asset.imageUrl) referenceImageUrls.push(asset.imageUrl);
    }
  }
  return { resolvedPrompt: resolved, referencedAssets, referenceImageUrls };
}

// ===== Routes =====

// --- Health Check ---
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', message: '服务运行中', timestamp: new Date().toISOString() });
});

// --- Dashboard Stats ---
app.get('/api/dashboard/stats', (_req, res) => {
  const activeProjects = db.projects.filter(p => p.status === 'active').length;
  const generatedContents = db.generatedContents.length;
  const viralSamples = db.viralSamples.length;
  const performanceRecords = db.performanceRecords.length;

  const totalViews = db.performanceRecords.reduce((sum, r) => sum + r.views, 0);
  const totalLikes = db.performanceRecords.reduce((sum, r) => sum + r.likes, 0);
  const avgScore = db.performanceRecords.length > 0
    ? db.performanceRecords.reduce((sum, r) => sum + r.score, 0) / db.performanceRecords.length
    : 0;
  const avgCompletionRate = db.performanceRecords.filter(r => r.completionRate > 0).length > 0
    ? db.performanceRecords.filter(r => r.completionRate > 0).reduce((sum, r) => sum + r.completionRate, 0) / db.performanceRecords.filter(r => r.completionRate > 0).length
    : 0;

  res.json({
    activeProjects,
    generatedContents,
    viralSamples,
    performanceRecords,
    totalViews,
    totalLikes,
    avgScore: Number(avgScore.toFixed(1)),
    avgCompletionRate: Number(avgCompletionRate.toFixed(1)),
    recentActivities: [
      { id: '1', text: '智能办公椅 Pro 项目生成了 3 条小红书内容', time: '2 小时前', projectId: 'proj-001' },
      { id: '2', text: '导入了 2 条抖音爆款样本', time: '5 小时前' },
      { id: '3', text: '录入了 1 条效果反馈：微信公众号图文阅读 8200+', time: '1 天前' },
      { id: '4', text: '图片生成模块创建了 5 张配图', time: '2 天前' },
    ],
  });
});

// --- Platform Performance ---
app.get('/api/dashboard/platform-performance', (_req, res) => {
  const platforms = ['小红书', '抖音', '微信公众号', '微博', '微信朋友圈'];
  const performance = platforms.map(platform => {
    const records = db.performanceRecords.filter(r => r.platform === platform);
    return {
      platform,
      views: records.reduce((sum, r) => sum + r.views, 0),
      likes: records.reduce((sum, r) => sum + r.likes, 0),
      favorites: records.reduce((sum, r) => sum + r.favorites, 0),
    };
  });
  res.json(performance);
});

// --- Content Score Dimensions ---
app.get('/api/dashboard/content-score-dimensions', (_req, res) => {
  const highScoreRecords = db.performanceRecords.filter(r => r.score >= 8);
  const lowScoreRecords = db.performanceRecords.filter(r => r.score < 7);

  function avg(records: PerformanceRecord[], field: keyof PerformanceRecord): number {
    if (records.length === 0) return 0;
    return Number((records.reduce((sum, r) => sum + (r[field] as number), 0) / records.length).toFixed(1));
  }

  // 模拟六维度评分数据
  res.json({
    dimensions: ['标题吸引力', '内容深度', '互动引导', '收藏价值', '视觉建议', 'CTA 强度'],
    highScore: [9.2, 8.5, 8.8, 9.0, 8.2, 8.5],
    lowScore: [5.8, 6.5, 5.2, 5.0, 5.5, 4.8],
  });
});

// --- Projects ---
app.get('/api/projects', (_req, res) => {
  res.json(db.projects);
});

app.post('/api/projects', (req, res) => {
  const { name, strategies } = req.body;
  if (!name) {
    return res.status(400).json({ error: '项目名称不能为空' });
  }
  const newProject: Project = {
    id: generateId('proj'),
    name,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    strategies: strategies || [],
    status: 'active',
  };
  db.projects.push(newProject);
  saveDatabase(db);
  res.status(201).json(newProject);
});

app.get('/api/projects/:id', (req, res) => {
  const project = db.projects.find(p => p.id === req.params.id);
  if (!project) {
    return res.status(404).json({ error: '项目不存在' });
  }
  res.json(project);
});

app.patch('/api/projects/:id', (req, res) => {
  const project = db.projects.find(p => p.id === req.params.id);
  if (!project) {
    return res.status(404).json({ error: '项目不存在' });
  }
  Object.assign(project, req.body, { updatedAt: new Date().toISOString() });
  saveDatabase(db);
  res.json(project);
});

// --- Source Files ---

// 解析单个文件：调用大模型提取产品关键信息，更新文件状态和产品信息卡
app.post('/api/source-files/:id/analyze', async (req, res) => {
  const file = db.sourceFiles.find(f => f.id === req.params.id);
  if (!file) {
    return res.status(404).json({ error: '文件不存在' });
  }
  const project = db.projects.find(p => p.id === file.projectId);
  if (!project) {
    return res.status(404).json({ error: '文件所属项目不存在' });
  }

  // 更新文件状态为「解析中」
  file.status = 'parsing';
  saveDatabase(db);

  try {
    // 读取上传的文件内容（使用文本提取器处理 PPTX/DOCX 等格式）
    const uploadDir = UPLOADS_DIR;
    const filesOnDisk = fs.existsSync(uploadDir) ? fs.readdirSync(uploadDir) : [];
    const matchingFile = filesOnDisk.find(name => name.endsWith('-' + file.filename));

    let fileContent = '';
    if (matchingFile) {
      const filePath = path.join(uploadDir, matchingFile);
      fileContent = await extractTextFromFile(filePath, file.filename);
    }

    // 构建大模型解析 Prompt
    const systemPrompt = '你是一个产品资料解析助手。请根据用户提供的文件内容，提取产品关键信息，以 JSON 格式返回以下字段：productName（产品名称）、targetUsers（目标用户群体及画像）、corePainPoints（用户核心痛点/需求）、coreFeatures（核心功能/卖点列表）、useCases（典型使用场景）、differentiation（差异化价值/独特优势）、evidence（支撑性证据/数据/背书）、missingInfo（缺失的关键信息）、brandTone（品牌调性，如"专业可信赖""年轻活力""高端简约""温暖亲切"）、priceRange（价格区间或价位定位）、visualStyle（视觉风格关键词，如"科技蓝+白色""暖木色+米白""黑金高端"）、coreSlogan（一句话核心卖点，10-20字，可直接用于海报主文案或封面标题）、competitorDiff（与竞品的最大不同，一句话概括）、keySellingPoints（3-5个核心卖点关键词，逗号分隔，可用于话题标签）、emotionalTrigger（主要情感触发点，如"省时省力""健康焦虑""品质生活"）。如果某个字段无法从文件内容中提取或推断，请返回"暂无数据"。注意：brandTone、visualStyle、coreSlogan、competitorDiff、keySellingPoints、emotionalTrigger 即使文件中未直接提及，也应根据产品特征合理推断。';
    const userPrompt = `请解析以下文件「${file.filename}」（类型：${file.type}，大小：${file.size}）的内容，提取产品关键信息：\n\n${fileContent || '（文件内容为空或为二进制格式，请根据文件名和类型推测产品信息）'}`;

    let extractedCard: Partial<ProductInfoCard>;
    let llmUsed = false;

    try {
      // 调用大模型 API（OpenAI-compatible 接口）
      if (db.modelConfig.baseUrl && db.modelConfig.apiKey && db.modelConfig.textModel) {
        const response = await fetch(db.modelConfig.baseUrl.replace(/\/$/, '') + '/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': 'Bearer ' + db.modelConfig.apiKey,
          },
          body: JSON.stringify({
            model: db.modelConfig.textModel,
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPrompt },
            ],
            temperature: 0.3,
            max_tokens: db.modelConfig.maxTokens || 2000,
            timeout: db.modelConfig.timeoutMs || 30000,
          }),
        });

        if (response.ok) {
          const llmResult = await response.json() as any;
          const aiContent = llmResult.choices?.[0]?.message?.content || '';
          llmUsed = true;

          // 尝试从 AI 返回内容中提取 JSON
          const jsonMatch = aiContent.match(/\{[\s\S]*\}/);
          if (jsonMatch) {
            extractedCard = JSON.parse(jsonMatch[0]);
          } else {
            throw new Error('AI 返回内容无法解析为 JSON');
          }
        } else {
          throw new Error('大模型 API 返回错误: ' + lastError + (lastError.includes('429') ? '（限流，已重试' + maxRetries + '次仍失败，请稍后再试或减少平台数量）' : ''));
        }
      } else {
        throw new Error('模型配置不完整');
      }
    } catch (llmError) {
      // 大模型调用失败，使用模拟解析（基于文件名和类型推测）
      console.error('大模型调用失败，使用模拟解析:', (llmError as Error).message);
      extractedCard = simulateFileParse(file, project);
    }

    // 更新文件状态为「已解析」
    file.status = 'parsed';
    file.parsedAt = new Date().toISOString();
    file.parsedContent = JSON.stringify(extractedCard);
    file.llmUsed = llmUsed;

    // 合并提取的产品信息到项目的产品信息卡
    if (!project.productInfoCard) {
      project.productInfoCard = {
        productName: '', targetUsers: '', corePainPoints: '', coreFeatures: '',
        useCases: '', differentiation: '', evidence: '', missingInfo: '',
      };
    }
    const card = project.productInfoCard;
    if (extractedCard.productName && extractedCard.productName !== '暂无数据') card.productName = extractedCard.productName;
    if (extractedCard.targetUsers && extractedCard.targetUsers !== '暂无数据') card.targetUsers = extractedCard.targetUsers;
    if (extractedCard.corePainPoints && extractedCard.corePainPoints !== '暂无数据') card.corePainPoints = extractedCard.corePainPoints;
    if (extractedCard.coreFeatures && extractedCard.coreFeatures !== '暂无数据') card.coreFeatures = extractedCard.coreFeatures;
    if (extractedCard.useCases && extractedCard.useCases !== '暂无数据') card.useCases = extractedCard.useCases;
    if (extractedCard.differentiation && extractedCard.differentiation !== '暂无数据') card.differentiation = extractedCard.differentiation;
    if (extractedCard.evidence && extractedCard.evidence !== '暂无数据') card.evidence = extractedCard.evidence;
    if (extractedCard.missingInfo && extractedCard.missingInfo !== '暂无数据') card.missingInfo = extractedCard.missingInfo;
    // 平台策略关键信息字段
    if (extractedCard.brandTone && extractedCard.brandTone !== '暂无数据') card.brandTone = extractedCard.brandTone;
    if (extractedCard.priceRange && extractedCard.priceRange !== '暂无数据') card.priceRange = extractedCard.priceRange;
    if (extractedCard.visualStyle && extractedCard.visualStyle !== '暂无数据') card.visualStyle = extractedCard.visualStyle;
    if (extractedCard.coreSlogan && extractedCard.coreSlogan !== '暂无数据') card.coreSlogan = extractedCard.coreSlogan;
    if (extractedCard.competitorDiff && extractedCard.competitorDiff !== '暂无数据') card.competitorDiff = extractedCard.competitorDiff;
    if (extractedCard.keySellingPoints && extractedCard.keySellingPoints !== '暂无数据') card.keySellingPoints = extractedCard.keySellingPoints;
    if (extractedCard.emotionalTrigger && extractedCard.emotionalTrigger !== '暂无数据') card.emotionalTrigger = extractedCard.emotionalTrigger;

    project.updatedAt = new Date().toISOString();
    saveDatabase(db);

    res.json({
      message: llmUsed ? '大模型解析完成' : '模拟解析完成（大模型不可用）',
      fileId: file.id,
      filename: file.filename,
      status: file.status,
      llmUsed,
      extractedFields: extractedCard,
      productInfoCard: project.productInfoCard,
    });
  } catch (error) {
    file.status = 'failed';
    saveDatabase(db);
    res.status(500).json({ error: '解析失败', message: (error as Error).message, fileId: file.id });
  }
});

// 模拟文件解析（基于文件名和类型推测产品信息）
function simulateFileParse(file: any, project: Project): Partial<ProductInfoCard> {
  const filename = (file.filename || '').toLowerCase();
  const projectName = (project.name || '').replace(/多平台内容矩阵|内容矩阵/g, '').trim();

  if (filename.includes('手册') || filename.includes('manual') || filename.includes('产品')) {
    return {
      productName: projectName || '智能办公椅 Pro',
      coreFeatures: '6 点腰部支撑、自适应重力感应后仰、久坐 45 分钟震动提醒、蓝牙连接 APP 数据追踪',
      useCases: '居家办公、游戏娱乐、长时间编程、线上会议',
      evidence: `文件「${file.filename}」中的功能参数页`,
      missingInfo: '价格区间、售后政策、安装教程视频、材质检测证书',
    };
  }
  if (filename.includes('对比') || filename.includes('compare') || filename.includes('竞品')) {
    return {
      productName: projectName || '智能办公椅 Pro',
      differentiation: '同价位段唯一支持 APP 数据追踪的自适应重力感应办公椅，6 点腰部支撑优于行业普遍 4 点方案',
      evidence: `文件「${file.filename}」中的竞品对比数据`,
    };
  }
  if (filename.includes('调研') || filename.includes('用户') || filename.includes('survey') || filename.includes('report')) {
    return {
      targetUsers: '25-40 岁互联网从业者、长期居家办公人群',
      corePainPoints: '久坐导致腰椎颈椎不适、传统办公椅缺乏智能调节、久坐无法自动提醒活动',
      evidence: `文件「${file.filename}」中的用户调研满意度评分`,
    };
  }
  // 默认推测
  return {
    productName: projectName,
    evidence: `文件「${file.filename}」`,
    missingInfo: '价格区间、售后政策、安装教程视频',
  };
}
app.get('/api/projects/:id/files', (req, res) => {
  const files = db.sourceFiles.filter(f => f.projectId === req.params.id);
  res.json(files);
});

app.post('/api/projects/:id/files', upload.single('file'), (req, res) => {
  const project = db.projects.find(p => p.id === req.params.id);
  if (!project) {
    return res.status(404).json({ error: '项目不存在' });
  }
  if (!req.file) {
    return res.status(400).json({ error: '请上传文件' });
  }
  const newFile = {
    id: generateId('file'),
    projectId: req.params.id,
    filename: req.file.originalname,
    type: path.extname(req.file.originalname).slice(1).toUpperCase(),
    size: (req.file.size / 1024).toFixed(0) + ' KB',
    uploadedAt: new Date().toISOString(),
    status: 'pending' as const,
  };
  db.sourceFiles.push(newFile);
  saveDatabase(db);
  res.status(201).json(newFile);
});

app.patch('/api/source-files/:id', (req, res) => {
  const file = db.sourceFiles.find(f => f.id === req.params.id);
  if (!file) {
    return res.status(404).json({ error: '文件不存在' });
  }
  Object.assign(file, req.body);
  saveDatabase(db);
  res.json(file);
});

app.delete('/api/source-files/:id', (req, res) => {
  const index = db.sourceFiles.findIndex(f => f.id === req.params.id);
  if (index === -1) {
    return res.status(404).json({ error: '文件不存在' });
  }
  db.sourceFiles.splice(index, 1);
  saveDatabase(db);
  res.json({ message: '文件已删除' });
});

// 智能补全：基于已有产品信息推断缺失的平台策略字段
app.post('/api/projects/:id/enrich-info', async (req, res) => {
  const project = db.projects.find(p => p.id === req.params.id);
  if (!project) {
    return res.status(404).json({ message: '项目不存在' });
  }
  const card = project.productInfoCard;
  if (!card || !card.productName) {
    return res.json({ message: '产品信息卡为空，请先上传资料或通过AI对话填写基础信息' });
  }

  const missingFields: string[] = [];
  if (!card.brandTone) missingFields.push('brandTone');
  if (!card.priceRange) missingFields.push('priceRange');
  if (!card.visualStyle) missingFields.push('visualStyle');
  if (!card.coreSlogan) missingFields.push('coreSlogan');
  if (!card.competitorDiff) missingFields.push('competitorDiff');
  if (!card.keySellingPoints) missingFields.push('keySellingPoints');
  if (!card.emotionalTrigger) missingFields.push('emotionalTrigger');

  if (missingFields.length === 0) {
    return res.json({ message: '所有平台策略字段已完整，无需补全', productInfoCard: card });
  }

  if (!db.modelConfig.apiKey || !db.modelConfig.baseUrl) {
    return res.json({ message: '大模型未配置，无法智能补全。请先在模型设置中配置API Key', productInfoCard: card });
  }

  const existingInfo = `产品名称：${card.productName}
目标用户：${card.targetUsers || '未知'}
核心痛点：${card.corePainPoints || '未知'}
核心功能：${card.coreFeatures || '未知'}
使用场景：${card.useCases || '未知'}
差异化价值：${card.differentiation || '未知'}
证据引用：${card.evidence || '未知'}`;

  const fieldsToFill = missingFields.map(f => {
    const labels: Record<string, string> = {
      brandTone: '品牌调性（如"专业可信赖""年轻活力""高端简约""温暖亲切"）',
      priceRange: '价格区间或价位定位（如"¥1999-2999""中高端""百元级"）',
      visualStyle: '视觉风格关键词（如"科技蓝+白色""暖木色+米白""黑金高端"）',
      coreSlogan: '核心卖点短句（10-20字，可直接用于海报主文案或封面标题）',
      competitorDiff: '与竞品的最大不同（一句话概括）',
      keySellingPoints: '3-5个核心卖点关键词（逗号分隔，可用于话题标签）',
      emotionalTrigger: '主要情感触发点（如"省时省力""健康焦虑""品质生活"）',
    };
    return `${f}：${labels[f] || f}`;
  }).join('\n');

  try {
    const response = await fetch(db.modelConfig.baseUrl.replace(/\/$/, '') + '/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + db.modelConfig.apiKey,
      },
      body: JSON.stringify({
        model: db.modelConfig.textModel,
        messages: [
          { role: 'system', content: '你是一个产品营销策略分析助手。请根据已有的产品基础信息，合理推断并补充缺失的平台营销策略字段。推断必须基于产品特征，不要凭空编造。以JSON格式返回需要补充的字段即可。' },
          { role: 'user', content: `已知产品信息：\n${existingInfo}\n\n请补充以下缺失字段：\n${fieldsToFill}\n\n请以JSON格式返回，只返回需要补充的字段。` },
        ],
        temperature: 0.3,
        max_tokens: 1000,
      }),
    });

    let aiContent = '';
    if (response.ok) {
      const llmResult = await response.json() as any;
      aiContent = llmResult.choices?.[0]?.message?.content || '';
    } else {
      const errText = await response.text().catch(() => '');
      throw new Error(`API 返回 HTTP ${response.status}: ${errText.substring(0, 200)}`);
    }

    if (aiContent) {
      try {
        // 尝试提取 JSON
        const jsonMatch = response.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          const enriched = JSON.parse(jsonMatch[0]);
          for (const [key, value] of Object.entries(enriched)) {
            if (value && value !== '暂无数据' && typeof value === 'string') {
              (card as any)[key] = value;
            }
          }
        }
      } catch (e) {
        console.error('[enrich-info] 解析JSON失败:', e);
      }
    }

    project.updatedAt = new Date().toISOString();
    saveDatabase(db);
    res.json({ message: `已智能补全 ${missingFields.length} 个字段`, productInfoCard: card });
  } catch (err) {
    res.status(500).json({ message: '智能补全失败：' + (err as Error).message });
  }
});

app.post('/api/projects/:id/analyze', async (req, res) => {
  const project = db.projects.find(p => p.id === req.params.id);
  if (!project) {
    return res.status(404).json({ error: '项目不存在' });
  }

  // 获取项目下所有文件
  const projectFiles = db.sourceFiles.filter(f => f.projectId === project.id);
  const filesToParse = projectFiles.filter(f => f.status !== 'parsing');  // 重新解析时包含所有非解析中的文件
  
  if (filesToParse.length === 0 && projectFiles.length === 0) {
    return res.json({ message: '暂无可解析的文件，请先上传资料', productInfoCard: project.productInfoCard });
  }

  // 逐个文件调用大模型解析
  const results: any[] = [];
  for (const file of filesToParse) {
    file.status = 'parsing';
    saveDatabase(db);

    try {
      // 读取文件内容
      const uploadDir = UPLOADS_DIR;
      const filesOnDisk = fs.existsSync(uploadDir) ? fs.readdirSync(uploadDir) : [];
      const matchingFile = filesOnDisk.find(name => name.endsWith('-' + file.filename));

      let fileContent = '';
      if (matchingFile) {
        const filePath = path.join(uploadDir, matchingFile);
        fileContent = await extractTextFromFile(filePath, file.filename);
      }

      const systemPrompt = '你是一个产品资料解析助手。请根据用户提供的文件内容，提取产品关键信息，以 JSON 格式返回以下字段：productName（产品名称）、targetUsers（目标用户群体及画像）、corePainPoints（用户核心痛点/需求）、coreFeatures（核心功能/卖点列表）、useCases（典型使用场景）、differentiation（差异化价值/独特优势）、evidence（支撑性证据/数据/背书）、missingInfo（缺失的关键信息）、brandTone（品牌调性，如"专业可信赖""年轻活力""高端简约""温暖亲切"）、priceRange（价格区间或价位定位）、visualStyle（视觉风格关键词，如"科技蓝+白色""暖木色+米白""黑金高端"）、coreSlogan（一句话核心卖点，10-20字）、competitorDiff（与竞品的最大不同）、keySellingPoints（3-5个核心卖点关键词，逗号分隔）、emotionalTrigger（主要情感触发点）。如果某个字段无法提取或推断，请返回"暂无数据"。';
      const userPrompt = `请解析以下文件「${file.filename}」（类型：${file.type}，大小：${file.size}）的内容，提取产品关键信息：\n\n${fileContent || '（文件内容为空或为二进制格式，请根据文件名和类型推测产品信息）'}`;

      let extractedCard: Partial<ProductInfoCard>;
      let llmUsed = false;

      try {
        if (db.modelConfig.baseUrl && db.modelConfig.apiKey && db.modelConfig.textModel) {
          const response = await fetch(db.modelConfig.baseUrl.replace(/\/$/, '') + '/chat/completions', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': 'Bearer ' + db.modelConfig.apiKey,
            },
            body: JSON.stringify({
              model: db.modelConfig.textModel,
              messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: userPrompt },
              ],
              temperature: 0.3,
              max_tokens: db.modelConfig.maxTokens || 2000,
              timeout: db.modelConfig.timeoutMs || 30000,
            }),
          });

          if (response.ok) {
            const llmResult = await response.json() as any;
            const aiContent = llmResult.choices?.[0]?.message?.content || '';
            llmUsed = true;
            const jsonMatch = aiContent.match(/\{[\s\S]*\}/);
            if (jsonMatch) {
              extractedCard = JSON.parse(jsonMatch[0]);
            } else {
              throw new Error('AI 返回内容无法解析为 JSON');
            }
          } else {
            throw new Error('大模型 API 返回错误: ' + response.status);
          }
        } else {
          throw new Error('模型配置不完整');
        }
      } catch (llmError) {
        console.error(`文件「${file.filename}」大模型调用失败，使用模拟解析:`, (llmError as Error).message);
        extractedCard = simulateFileParse(file, project);
      }

      file.status = 'parsed';
      file.parsedAt = new Date().toISOString();
      file.parsedContent = JSON.stringify(extractedCard);
      file.llmUsed = llmUsed;

      // 合并提取的产品信息到产品信息卡
      if (!project.productInfoCard) {
        project.productInfoCard = {
          productName: '', targetUsers: '', corePainPoints: '', coreFeatures: '',
          useCases: '', differentiation: '', evidence: '', missingInfo: '',
        };
      }
      const card = project.productInfoCard;
      if (extractedCard.productName && extractedCard.productName !== '暂无数据') card.productName = extractedCard.productName;
      if (extractedCard.targetUsers && extractedCard.targetUsers !== '暂无数据') card.targetUsers = extractedCard.targetUsers;
      if (extractedCard.corePainPoints && extractedCard.corePainPoints !== '暂无数据') card.corePainPoints = extractedCard.corePainPoints;
      if (extractedCard.coreFeatures && extractedCard.coreFeatures !== '暂无数据') card.coreFeatures = extractedCard.coreFeatures;
      if (extractedCard.useCases && extractedCard.useCases !== '暂无数据') card.useCases = extractedCard.useCases;
      if (extractedCard.differentiation && extractedCard.differentiation !== '暂无数据') card.differentiation = extractedCard.differentiation;
      if (extractedCard.evidence && extractedCard.evidence !== '暂无数据') card.evidence = extractedCard.evidence;
      if (extractedCard.missingInfo && extractedCard.missingInfo !== '暂无数据') card.missingInfo = extractedCard.missingInfo;
      // 平台策略关键信息字段
      if (extractedCard.brandTone && extractedCard.brandTone !== '暂无数据') card.brandTone = extractedCard.brandTone;
      if (extractedCard.priceRange && extractedCard.priceRange !== '暂无数据') card.priceRange = extractedCard.priceRange;
      if (extractedCard.visualStyle && extractedCard.visualStyle !== '暂无数据') card.visualStyle = extractedCard.visualStyle;
      if (extractedCard.coreSlogan && extractedCard.coreSlogan !== '暂无数据') card.coreSlogan = extractedCard.coreSlogan;
      if (extractedCard.competitorDiff && extractedCard.competitorDiff !== '暂无数据') card.competitorDiff = extractedCard.competitorDiff;
      if (extractedCard.keySellingPoints && extractedCard.keySellingPoints !== '暂无数据') card.keySellingPoints = extractedCard.keySellingPoints;
      if (extractedCard.emotionalTrigger && extractedCard.emotionalTrigger !== '暂无数据') card.emotionalTrigger = extractedCard.emotionalTrigger;

      results.push({
        fileId: file.id,
        filename: file.filename,
        status: 'parsed',
        llmUsed,
        extractedFields: extractedCard,
      });
    } catch (error) {
      file.status = 'failed';
      results.push({
        fileId: file.id,
        filename: file.filename,
        status: 'failed',
        error: (error as Error).message,
      });
    }
    saveDatabase(db);
  }

  project.updatedAt = new Date().toISOString();
  saveDatabase(db);

  const llmCount = results.filter(r => r.llmUsed).length;
  const llmDetail = llmCount > 0 ? `（其中 ${llmCount} 个通过大模型解析）` : '（均通过模拟解析，大模型未配置或不可用）';
  const message = `批量解析完成：共解析 ${results.length} 个文件${llmDetail}`;

  res.json({
    message,
    parsedCount: results.length,
    llmUsedCount: llmCount,
    results,
    productInfoCard: project.productInfoCard,
  });
});

// --- Generated Content ---
app.post('/api/projects/:id/generate', async (req, res) => {
  const project = db.projects.find(p => p.id === req.params.id);
  if (!project) {
    return res.status(404).json({ error: '项目不存在' });
  }

  const platforms = project.strategies || [];
  if (platforms.length === 0) {
    return res.status(400).json({ error: '请先在策略设定中配置平台' });
  }

  const card = project.productInfoCard;
  const viralSamples = db.viralSamples.filter(s => platforms.some(p => p.platform === s.platform)).slice(0, 5);

  // 构建效果反馈分析（注入内容生成 Prompt）
  const perfRecords = db.performanceRecords.filter(r =>
    platforms.some(p => p.platform === r.platform)
  );
  let performanceInsight = '';
  if (perfRecords.length > 0) {
    const highScores = perfRecords.filter(r => r.score >= 8).sort((a, b) => b.score - a.score).slice(0, 5);
    const lowScores = perfRecords.filter(r => r.score < 5 && r.score > 0).sort((a, b) => a.score - b.score).slice(0, 3);
    const platformStats = platforms.map(p => {
      const pR = perfRecords.filter(r => r.platform === p.platform);
      if (!pR.length) return '';
      const avgViews = Math.round(pR.reduce((s, r) => s + r.views, 0) / pR.length);
      const avgLikes = Math.round(pR.reduce((s, r) => s + r.likes, 0) / pR.length);
      const avgScore = (pR.reduce((s, r) => s + r.score, 0) / pR.length).toFixed(1);
      return `${p.platform}：平均阅读${avgViews}、点赞${avgLikes}、评分${avgScore}（${pR.length}条）`;
    }).filter(Boolean);

    performanceInsight = '\n\n【历史效果反馈分析——请据此优化本次内容方向】\n';
    if (highScores.length > 0) {
      performanceInsight += `高分内容（评分≥8，值得借鉴）：\n${highScores.map(r => `「${r.title}」— 阅读${r.views}、点赞${r.likes}、评论${r.comments}、收藏${r.favorites}、评分${r.score}`).join('\n')}\n`;
    }
    if (lowScores.length > 0) {
      performanceInsight += `低分内容（评分<5，需改进）：\n${lowScores.map(r => `「${r.title}」— 阅读${r.views}、评分${r.score}`).join('\n')}\n`;
    }
    if (platformStats.length > 0) {
      performanceInsight += `各平台平均数据：${platformStats.join('；')}\n`;
    }
    performanceInsight += '优化方向：分析高分内容的共同特征（标题公式、话题选择、CTA方式），在本次生成中借鉴。避免低分内容的问题。';
  } else {
    performanceInsight = '\n\n【历史效果反馈】暂无历史效果数据，请按平台最佳实践生成内容。';
  }

  const generated: GeneratedContent[] = [];

  // 平台类型分类
  const VIDEO_PLATFORMS = ['抖音', '视频号', 'B站', '快手'];
  const IMAGE_PLATFORMS = ['小红书', '微信公众号', '微博', '知乎', '微信朋友圈'];

  // 优先级精细化程度
  const PRIORITY_DETAIL: Record<string, string> = {
    'high': '高精细度：脚本含8-12个镜头（每镜头标注时长+画面+运镜+旁白+字幕+音效）；文案800-1200字；文生图提示词3张（每张含主体+场景+构图+光线+色调+风格+质量词）；文生视频提示词含3段分镜（每段含时间戳+画面+运镜+动作+美学控制）',
    'mid': '中精细度：脚本含5-7个镜头；文案400-600字；文生图提示词2张；文生视频提示词含2段分镜',
    'low': '基础精细度：脚本含3-4个镜头；文案200-300字；文生图提示词1张；文生视频提示词含1段分镜',
  };

  // 文生图提示词通用结构指导（嵌入各平台 fieldRequirements）
  const IMG_PROMPT_GUIDE = '每张文生图提示词须按以下结构编写：[主体描述]（产品外观、材质、颜色、细节）+ [场景/背景]（使用环境、道具、氛围）+ [构图/视角]（居中/三分法、俯视/仰视/平视、近景/中景/全景）+ [光线/色调]（自然光/棚光、冷暖色调、明暗对比）+ [风格化]（写实/商业摄影/日系/极简等）+ [质量修饰词]（高清、细节锐利、景深虚化等）。英文提示词更佳，可直接用于AI文生图模型。';

  // 文生视频提示词通用结构指导（嵌入短视频平台 fieldRequirements）
  const VIDEO_PROMPT_GUIDE = '文生视频提示词须按以下结构编写：[总体概述]（15-30秒视频的核心画面和叙事）+ [镜头序列]（每段标注"第N段[M-S秒]"，含画面描述、运镜方式如推/拉/摇/移/跟/升降、主体运动描述）+ [美学控制]（光线环境、色调、景别切换）+ [风格化]（纪实/电影感/快节奏/慢生活等）+ [节奏描述]（快切/慢镜头/变速等）。前3秒必须有强钩子画面（提问/冲突/反常识/悬念）。';

  for (let pIdx = 0; pIdx < platforms.length; pIdx++) {
    const s = platforms[pIdx];
    // 平台之间间隔 2 秒，避免触发 API 限流
    if (pIdx > 0) await new Promise(r => setTimeout(r, 2000));
    const isVideoPlatform = VIDEO_PLATFORMS.includes(s.platform);
    const isImagePlatform = IMAGE_PLATFORMS.includes(s.platform);
    const detailLevel = PRIORITY_DETAIL[s.priority] || PRIORITY_DETAIL['mid'];

    // 构建大模型 Prompt — 根据平台类型差异化（结构化创作指导）
    const platformStyle: Record<string, string> = {
      '小红书': '【小红书创作指导】定位：种草推荐+生活分享，目标用户为18-35岁女性用户为主。标题公式："数字+痛点/场景+解决方案"（如"用了3天就爱上！打工人的续命神器"）。语言风格：第一人称"我"的体验式表达，像闺蜜分享，口语化但不低俗。正文结构：开头抛出痛点→产品体验→分点列举3-5个亮点（用✅💡等emoji标记）→使用前后对比→结尾引导互动。细节要求：注入五维真实感（视觉细节、触感、使用感受、前后对比数据、情绪变化）。标签：文末加3-5个#话题标签。配图方向：产品使用场景图、细节特写图、摆拍氛围图，画面柔和、生活化、小红书审美（奶油色调/日系清新/韩系简约）。',
      '抖音': '【抖音创作指导】定位：15-60秒竖版短视频，追求完播率和互动率。前3秒钩子公式（4选1）：①提问式"你知道XX为什么YY吗？"②冲突式"所有人都以为XX，其实…"③反常识"XX居然也能ZZ"④悬念式"看到最后你会发现…"。口播节奏：每秒3-4个字，短句为主，避免书面语。画面节奏：前3秒快速切入+中间信息密度高+结尾CTA收尾。BGM要求：描述适合的音乐风格和节奏感。文生视频重点：强调运镜（推拉摇移跟）、画面切换节奏、主体运动幅度，前3秒画面必须有视觉冲击力。',
      '微信公众号': '【微信公众号创作指导】定位：深度长文/品牌内容，目标用户为关注品牌的精准用户。标题公式（3选1）：①"数字+痛点+价值"（如"3个方法解决XX，第2个最有效"）②"权威背书+趋势洞察"（如"业内人士揭秘：2026年XX趋势"）③"反常识+揭秘"（如"90%的人都不知道的XX真相"）。开头3行钩子：第一句制造共鸣/提问，第二句给出关键信息，第三句引导继续阅读。正文结构：逻辑递进（总-分-总），每段200-300字，小标题分隔，金句点缀。配图方向：16:9横版封面图（信息传达+专业感）+ 正文配图（数据图表/产品场景图/信息图）。',
      '微博': '【微博创作指导】定位：短平快信息传播+话题营销，追求转发和评论互动。标题/开头：一句话切入，要么情绪共鸣要么信息增量要么观点鲜明。语言风格：简洁有力，140字内说清一件事，适当使用表情包和语气词。话题标签：文末加3-5个#话题#（含品牌话题+行业热词+蹭热点话题）。互动策略：提问引导评论（"你们觉得呢？""评论区说说你的看法"）、转发抽奖/福利预告。配图方向：适合手机竖屏浏览的九宫格/四宫格，色彩醒目，信息密度高，可含数据可视化图或梗图。',
      'B站': '【B站创作指导】定位：中长视频（3-15分钟），追求弹幕互动和"一键三连"。内容策略：知识密度与娱乐性平衡，"有用又有趣"。开头10秒：抛出有趣问题或反常识现象，激发好奇心。正文节奏：每2-3分钟一个信息模块，配合画面切换保持注意力。弹幕预期：在脚本中标注"此处弹幕会刷XXX"来预埋梗。结尾：总结升华+引导"一键三连"（点赞/投币/收藏）。文生视频重点：强调画面信息量（可叠加文字标注/图表动画）、运镜丰富度（推拉摇移+升降跟拍）、风格化（可以是科普动画/实拍+字幕/图文混剪等）。',
      '快手': '【快手创作指导】定位：接地气的真实分享，追求信任感和转化。人设建立：强调"真人真事真实用"，口播者像邻家大哥/大姐。语言风格：口语化、方言元素、接地气的表达，避免精致感的广告腔。内容策略：直接展示使用场景和效果，"说不如做"——用实操演示代替语言描述。评论区预埋：在脚本中设计"老铁们觉得怎么样""有没有同感的朋友"。文生视频重点：强调真实场景（家居/厨房/车间/户外等）、自然光线、手持拍摄感（轻微晃动）、中近景为主（像朋友在你面前演示）。',
      '知乎': '【知乎创作指导】定位：专业深度内容，追求赞同和收藏。开头公式：可直接切入"谢邀"或用"先说结论：XXX"开头建立专业感。正文结构：逻辑递进，每论点用"数据+案例+引用"三重支撑。数据要求：具体数字优于模糊描述（"提升了37%"优于"提升了很多"）。案例要求：真实可验证，避免编造。排版：长段落拆分为小节，每节有清晰小标题。结尾：总结核心观点+延伸思考+引导赞同（"觉得有帮助的可以点个赞同"）。配图方向：数据图表/流程示意图/对比图/信息图，强调信息清晰和专业可信。',
      '视频号': '【视频号创作指导】定位：微信生态内短视频，追求实用价值和社交分享。内容策略：实用干货型（教程/测评/科普），完播率优先于炫技。语言风格：简洁稳重，语速适中（每秒2-3字），适合30-50岁用户群体。微信生态联动：在文案中提及"关注公众号看详细教程""点击链接了解详情"等。文生视频重点：强调信息传达清晰（可叠加字幕/标注）、画面干净专业（避免过度花哨的特效）、适合微信朋友圈传播的场景感。',
      '微信朋友圈': '微信朋友圈风格：个人化表达，真实生活感，社交信任感强。文字简短精炼（50-150字），配图为主。重点产出产品商业海报文生图提示词，海报需体现产品卖点、品牌调性、促销信息（如有），画面精美有冲击力，适合在朋友圈传播',
    };

    const styleGuide = platformStyle[s.platform] || '通用社交媒体风格';
    const viralRef = viralSamples.filter(v => v.platform === s.platform).map(v => `「${v.title}」`).join('、');
    const productInfo = card ? `产品名称：${card.productName}\n目标用户：${card.targetUsers}\n核心痛点：${card.corePainPoints}\n核心功能：${card.coreFeatures}\n使用场景：${card.useCases}\n差异化价值：${card.differentiation}` + (card.brandTone ? `\n品牌调性：${card.brandTone}` : '') + (card.priceRange ? `\n价格区间：${card.priceRange}` : '') + (card.visualStyle ? `\n视觉风格：${card.visualStyle}` : '') + (card.coreSlogan ? `\n核心卖点短句：${card.coreSlogan}` : '') + (card.competitorDiff ? `\n竞品差异化：${card.competitorDiff}` : '') + (card.keySellingPoints ? `\n卖点关键词：${card.keySellingPoints}` : '') + (card.emotionalTrigger ? `\n情感触发点：${card.emotionalTrigger}` : '') : `项目：${project.name}`;

    // 根据平台类型构建不同的字段要求和 JSON 模板
    let fieldRequirements = '';
    let jsonTemplate = '';

    if (isVideoPlatform) {
      // 短视频平台：重点生成视频相关内容（结构化文生视频提示词）
      fieldRequirements = `本次为短视频平台（${s.platform}），请重点生成以下内容：
- title：吸引人的视频标题（${s.platform === '抖音' ? '使用抖音标题公式：数字+痛点/场景+悬念' : s.platform === 'B站' ? '使用B站标题风格：有趣+信息量，可带副标题' : s.platform === '快手' ? '接地气的口语化标题，像朋友在说话' : '简洁实用的标题'}）
- excerpt：100字以内的视频简介（含核心看点）
- finalText：视频的整体描述文案（100-200字，含推荐理由和使用场景）
- shortVideoScript：完整的短视频口播脚本，${detailLevel}
- storyboard：脚本分镜表，每镜头标注"镜头N（M-S秒）：[画面描述] | [运镜方式] | [旁白/字幕] | [音效/配乐]"，${detailLevel}
- videoPrompt：文生视频提示词（核心），${VIDEO_PROMPT_GUIDE}${s.priority === 'high' ? '请包含3段分镜序列，每段标注时间戳。' : s.priority === 'mid' ? '请包含2段分镜序列。' : '请包含1段分镜描述。'}
- imagePrompt：封面图提示词（1张），${IMG_PROMPT_GUIDE}
- cta：行动号召（${s.platform === 'B站' ? '引导一键三连（点赞/投币/收藏）+关注' : s.platform === '快手' ? '引导评论区互动+关注' : s.platform === '抖音' ? '引导点赞+评论+关注+点击链接' : '引导点赞+评论+转发'}）
- score：0-10评分
请将 videoPrompt（文生视频提示词）和 shortVideoScript 作为绝对核心重点打磨。videoPrompt 必须包含运镜方式、画面切换节奏和前3秒钩子画面。`;
      jsonTemplate = '{"title":"","excerpt":"","finalText":"","shortVideoScript":"","storyboard":"","videoPrompt":"","imagePrompt":"","cta":"","score":0}';
    } else if (s.platform === '微信朋友圈') {
      // 朋友圈：文字简短，重点产出商业海报文生图提示词
      fieldRequirements = `本次为微信朋友圈平台，文字需简短精炼（50-150字），配图为核心。请重点生成以下内容：
- title：简短的标题或卖点短语（10-20字，用于海报主文案）
- excerpt：30字以内的副标题或补充信息
- finalText：朋友圈正文文案，${s.priority === 'high' ? '100-150字，包含2-3个产品卖点，语气真实自然，像朋友推荐' : s.priority === 'mid' ? '50-100字，突出1-2个核心卖点' : '30-60字，一句话亮点'}
- imagePrompt：产品商业海报文生图提示词（核心），${s.priority === 'high' ? '请提供3张不同场景的海报提示词：1)产品主图海报（白色/纯色背景产品展示）、2)使用场景海报（生活化场景+产品融入）、3)促销海报（含价格/优惠信息+产品图），用"---"分隔。每张提示词须详细描述：画面构图（主体位置、视角）、风格调性（商业/简约/高端/活泼等）、色彩搭配、文字排版位置、产品细节展示要求' : s.priority === 'mid' ? '请提供2张海报提示词：1)产品主图海报、2)使用场景海报，用"---"分隔。每张提示词须详细描述构图、风格、色调、产品展示方式' : '请提供1张产品主图海报提示词，详细描述构图和风格'}
- cta：引导互动的结尾，如"私聊了解详情""评论区扣1"
- score：0-10评分
请将 imagePrompt（商业海报文生图提示词）作为绝对核心重点打磨。海报提示词需足够详细，可直接复制到AI文生图模块生成精美商业海报。finalText 要简短自然，像朋友分享而非广告。`;
      jsonTemplate = '{"title":"","excerpt":"","finalText":"","imagePrompt":"","cta":"","score":0,"shortVideoScript":"","storyboard":"","videoPrompt":""}';
    } else if (s.platform === '小红书') {
      // 小红书：种草文案 + 种草配图提示词
      fieldRequirements = `本次为小红书平台，请按种草笔记风格生成以下内容：
- title：小红书风格标题（使用公式"数字+痛点/场景+解决方案"，如"用了3天就爱上！打工人的续命神器"，15字以内）
- excerpt：50字以内的笔记摘要（含核心卖点+使用场景）
- finalText：完整的种草笔记正文，${detailLevel}。要求：第一人称体验式表达、分点列举3-5个亮点（用✅💡🔥等emoji）、使用前后对比描述、结尾引导收藏/点赞/关注
- imagePrompt：种草配图文生图提示词（核心），${IMG_PROMPT_GUIDE}${s.priority === 'high' ? '请提供3张配图提示词，用"---"分隔：1)产品使用场景图（产品融入日常生活场景，柔光，奶油色调/日系清新风格，体现使用氛围）、2)产品细节特写图（近景特写，展示材质/做工/功能细节，简洁纯色背景）、3)使用前后对比图（左右分屏构图，体现效果对比）。' : s.priority === 'mid' ? '请提供2张配图提示词，用"---"分隔：1)产品使用场景图、2)产品细节特写图。' : '请提供1张产品使用场景图提示词。'}配图风格强调：小红书审美、生活化、柔和光线、温馨氛围。
- cta：引导收藏/点赞/关注的结尾（如"姐妹们冲！""真的会回购""收藏慢慢看"）
- score：0-10评分
请将 finalText（种草笔记）和 imagePrompt（配图提示词）作为核心重点打磨。不需要生成视频脚本和分镜。shortVideoScript、storyboard、videoPrompt 字段返回空字符串。`;
      jsonTemplate = '{"title":"","excerpt":"","finalText":"","imagePrompt":"","cta":"","score":0,"shortVideoScript":"","storyboard":"","videoPrompt":""}';
    } else if (s.platform === '微信公众号') {
      // 微信公众号：深度长文 + 信息图/配图提示词
      fieldRequirements = `本次为微信公众号平台，请按深度长文风格生成以下内容：
- title：公众号标题（使用公式"数字+痛点+价值"或"权威+趋势洞察"，15-25字，有信息量但不标题党）
- excerpt：100字以内的内容摘要（含核心观点和价值主张）
- finalText：完整的公众号正文，${detailLevel}。要求：开头3行钩子（共鸣/提问+关键信息+引导阅读），正文逻辑递进（总-分-总），小标题分隔，每段200-300字，金句点缀，结尾CTA引导关注/转发/留言
- imagePrompt：公众号配图文生图提示词，${IMG_PROMPT_GUIDE}${s.priority === 'high' ? '请提供3张配图提示词，用"---"分隔：1)封面图（16:9横版，体现文章主题，信息传达+专业感，品牌色调）、2)正文配图1（产品场景图/数据可视化图，配合正文第一段）、3)正文配图2（产品细节图/对比图，配合正文核心段落）。' : s.priority === 'mid' ? '请提供2张配图提示词，用"---"分隔：1)封面图（16:9横版）、2)正文配图。' : '请提供1张封面图提示词（16:9横版）。'}配图风格强调：专业感、品牌色调一致、适合文章排版。
- cta：引导关注公众号/转发/留言的行动号召
- score：0-10评分
请将 finalText（公众号正文）和 imagePrompt（配图提示词）作为核心重点打磨。不需要生成视频脚本和分镜。shortVideoScript、storyboard、videoPrompt 字段返回空字符串。`;
      jsonTemplate = '{"title":"","excerpt":"","finalText":"","imagePrompt":"","cta":"","score":0,"shortVideoScript":"","storyboard":"","videoPrompt":""}';
    } else if (s.platform === '微博') {
      // 微博：短平快 + 九宫格/信息图提示词
      fieldRequirements = `本次为微博平台，请按短平快传播风格生成以下内容：
- title：微博话题标题或开篇金句（一句话切入，要么情绪共鸣要么信息增量，15字以内）
- excerpt：50字以内的补充信息
- finalText：微博正文，${s.priority === 'high' ? '280字以内' : s.priority === 'mid' ? '200字以内' : '100字以内'}。要求：简洁有力，信息密度高，观点鲜明，适当使用表情包和语气词。${s.priority === 'high' ? '文末加3-5个#话题标签#（含品牌话题+行业热词+蹭热点话题）。' : '文末加2-3个相关话题标签。'}
- imagePrompt：微博配图文生图提示词，${IMG_PROMPT_GUIDE}${s.priority === 'high' ? '请提供3张配图提示词，用"---"分隔：1)信息图（核心数据可视化，色彩醒目，适合手机竖屏）、2)产品场景图（产品融入真实使用场景）、3)梗图/对比图（带有趣味性的产品对比或效果展示）。' : s.priority === 'mid' ? '请提供2张配图提示词，用"---"分隔：1)信息图、2)产品场景图。' : '请提供1张产品场景图提示词。'}配图风格强调：色彩醒目、适合手机竖屏浏览、九宫格排版友好。
- cta：引导评论/转发的结尾（如"你们觉得呢？评论区聊聊""转发让更多人知道"）
- score：0-10评分
请将 finalText（微博正文）和 imagePrompt（配图提示词）作为核心重点打磨。不需要生成视频脚本和分镜。shortVideoScript、storyboard、videoPrompt 字段返回空字符串。`;
      jsonTemplate = '{"title":"","excerpt":"","finalText":"","imagePrompt":"","cta":"","score":0,"shortVideoScript":"","storyboard":"","videoPrompt":""}';
    } else if (s.platform === '知乎') {
      // 知乎：专业深度 + 信息图/示意图提示词
      fieldRequirements = `本次为知乎平台，请按专业问答/文章风格生成以下内容：
- title：知乎风格标题（可直接用"谢邀"开头，或"先说结论：XXX"式开头，15-30字）
- excerpt：100字以内的摘要（含核心论点和结论）
- finalText：完整的知乎正文，${detailLevel}。要求：逻辑递进，每论点用"数据+案例+引用"三重支撑，数据要求具体数字（如"提升了37%"而非"提升了很多"），案例要求真实可验证，长段落拆分为小节+清晰小标题，结尾总结+引导赞同
- imagePrompt：知乎配图文生图提示词，${IMG_PROMPT_GUIDE}${s.priority === 'high' ? '请提供3张配图提示词，用"---"分隔：1)数据图表（柱状图/折线图/饼图，展示核心数据对比）、2)流程示意图（产品使用流程或原理图，信息清晰）、3)对比图（产品与其他方案的优劣对比，专业排版）。' : s.priority === 'mid' ? '请提供2张配图提示词，用"---"分隔：1)数据图表、2)流程示意图。' : '请提供1张数据图表提示词。'}配图风格强调：信息清晰、专业可信、适合长文配图、简洁大方。
- cta：引导赞同/收藏的结尾（如"觉得有帮助的可以点个赞同""欢迎在评论区交流讨论"）
- score：0-10评分
请将 finalText（知乎正文）和 imagePrompt（配图提示词）作为核心重点打磨。不需要生成视频脚本和分镜。shortVideoScript、storyboard、videoPrompt 字段返回空字符串。`;
      jsonTemplate = '{"title":"","excerpt":"","finalText":"","imagePrompt":"","cta":"","score":0,"shortVideoScript":"","storyboard":"","videoPrompt":""}';
    } else {
      // 通用后备
      fieldRequirements = `本次为图文平台，请重点生成以下内容：
- title：吸引人的文章标题
- excerpt：100字以内的内容摘要
- finalText：完整的图文正文文案，${detailLevel}
- imagePrompt：文生图提示词，${IMG_PROMPT_GUIDE}${s.priority === 'high' ? '请提供3张不同场景的配图提示词，用"---"分隔。' : s.priority === 'mid' ? '请提供2张配图提示词，用"---"分隔。' : '请提供1张配图提示词。'}
- cta：行动号召
- score：0-10评分
请将 finalText 和 imagePrompt 作为核心内容重点打磨，不需要生成视频脚本和分镜。shortVideoScript、storyboard、videoPrompt 字段返回空字符串。`;
      jsonTemplate = '{"title":"","excerpt":"","finalText":"","imagePrompt":"","cta":"","score":0,"shortVideoScript":"","storyboard":"","videoPrompt":""}';
    }

    const systemPrompt = `你是一个新媒体内容创作专家。请根据产品信息和平台风格，生成一条高质量的${s.platform}平台内容。${styleGuide}。参考爆款：${viralRef || '暂无'}。优先级：${s.priority}（${detailLevel}）。\n\n${fieldRequirements}\n\n请严格以 JSON 格式返回，字段如下：${jsonTemplate}`;

    const userPrompt = `请为以下产品生成${s.platform}平台内容：\n\n${productInfo}\n\n要求：内容要紧扣产品特点，符合${s.platform}平台调性。${styleGuide}。${performanceInsight}`;

    let content: Partial<GeneratedContent>;
    let llmUsed = false;

    try {
      if (db.modelConfig.baseUrl && db.modelConfig.apiKey && db.modelConfig.textModel) {
        // 带重试的 LLM 调用（429 限流时自动等待重试）
        const maxRetries = 3;
        let response: Response | null = null;
        let lastError = '';
        for (let attempt = 0; attempt < maxRetries; attempt++) {
          if (attempt > 0) {
            // 429 限流后等待，逐次加长（3s, 6s, 9s）
            const waitMs = 3000 * attempt;
            await new Promise(r => setTimeout(r, waitMs));
          }
          response = await fetch(db.modelConfig.baseUrl.replace(/\/$/, '') + '/chat/completions', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': 'Bearer ' + db.modelConfig.apiKey,
            },
            body: JSON.stringify({
              model: db.modelConfig.textModel,
              messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: userPrompt },
              ],
              temperature: 0.7,
              max_tokens: s.priority === 'high' ? 4000 : s.priority === 'mid' ? 2500 : 1500,
            }),
          });
          if (response.ok) break;
          lastError = 'HTTP ' + response.status;
          if (response.status === 429) {
            // 限流，等待后重试
            continue;
          }
          // 非 429 错误不重试
          break;
        }

        if (response && response.ok) {
          const llmResult = await response.json() as any;
          const aiContent = llmResult.choices?.[0]?.message?.content || '';
          llmUsed = true;
          const jsonMatch = aiContent.match(/\{[\s\S]*\}/);
          if (jsonMatch) {
            const parsed = JSON.parse(jsonMatch[0]);
            content = {
              title: parsed.title || `${project.name} - ${s.platform}内容`,
              excerpt: parsed.excerpt || '',
              finalText: parsed.finalText || parsed.content || '',
              imagePrompt: parsed.imagePrompt || '',
              videoPrompt: parsed.videoPrompt || '',
              shortVideoScript: parsed.shortVideoScript || '',
              storyboard: parsed.storyboard || '',
              cta: parsed.cta || '',
              score: typeof parsed.score === 'number' ? parsed.score : 7.5,
            };
          } else {
            throw new Error('AI 返回内容无法解析为 JSON');
          }
        } else {
          throw new Error('大模型 API 返回错误: ' + response.status);
        }
      } else {
        throw new Error('模型配置不完整');
      }
    } catch (llmError) {
      console.error(`${s.platform} 内容生成失败，使用降级内容:`, (llmError as Error).message);
      const pn = card?.productName || project.name;
      content = {
        title: `${pn} - ${s.platform}平台内容（降级生成）`,
        excerpt: `${card?.coreFeatures || '产品功能介绍'}。${styleGuide.substring(0, 50)}...`,
        finalText: `产品：${pn}\n目标用户：${card?.targetUsers || '通用'}\n核心卖点：${card?.differentiation || card?.coreFeatures || ''}\n\n（大模型不可用，以上为基于产品信息卡的降级内容，请在模型设置中配置 API Key 后重新生成）`,
        imagePrompt: '',
        videoPrompt: '',
        shortVideoScript: '',
        storyboard: '',
        cta: '',
        score: 5.0,
      };
    }

    generated.push({
      id: generateId('content'),
      projectId: project.id,
      platform: s.platform,
      title: content.title || '',
      excerpt: content.excerpt || '',
      originalText: content.finalText || '',
      finalText: content.finalText || '',
      score: content.score || 7.5,
      evidence: llmUsed ? `大模型生成（${s.priority}优先级 | 参考爆款：${viralRef || '无'}）` : '降级生成（大模型不可用）',
      priority: s.priority,
      hasStoryboard: isVideoPlatform && !!(content.storyboard),
      hasVideoPrompt: isVideoPlatform && !!(content.videoPrompt),
      hasVisualSuggestion: !!(content.imagePrompt),
      hasCTA: !!(content.cta),
      imagePrompt: content.imagePrompt || '',
      videoPrompt: isVideoPlatform ? (content.videoPrompt || '') : '',
      shortVideoScript: isVideoPlatform ? (content.shortVideoScript || '') : '',
      storyboard: isVideoPlatform ? (content.storyboard || '') : '',
      createdAt: new Date().toISOString(),
    } as GeneratedContent);
  }

  // 替换该项目旧的内容（避免平台重复）
  db.generatedContents = db.generatedContents.filter(c => c.projectId !== project.id);
  db.generatedContents.push(...generated);
  project.updatedAt = new Date().toISOString();
  saveDatabase(db);
  res.status(201).json(generated);
});

app.get('/api/projects/:id/contents', (req, res) => {
  const contents = db.generatedContents.filter(c => c.projectId === req.params.id);
  res.json(contents);
});

app.patch('/api/generated-content/:id', (req, res) => {
  const content = db.generatedContents.find(c => c.id === req.params.id);
  if (!content) {
    return res.status(404).json({ error: '内容不存在' });
  }
  Object.assign(content, req.body);
  saveDatabase(db);
  res.json(content);
});

app.get('/api/projects/:id/export', (req, res) => {
  const format = (req.query.format as string) || 'markdown';
  const project = db.projects.find(p => p.id === req.params.id);
  if (!project) {
    return res.status(404).json({ error: '项目不存在' });
  }
  const contents = db.generatedContents.filter(c => c.projectId === req.params.id);

  const safeFilename = project.name.replace(/[^\x00-\x7F]/g, '_').replace(/["\\]/g, '') || 'export';

  if (format === 'docx') {
    // 模拟 docx 导出
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}.docx"`);
    res.send(Buffer.from('模拟 docx 文件内容'));
  } else {
    // Markdown 导出
    let markdown = `# ${project.name}\n\n`;
    markdown += `> 创建时间：${project.createdAt}\n\n`;
    if (project.productInfoCard) {
      markdown += `## 产品信息卡\n\n`;
      markdown += `- **产品名称**：${project.productInfoCard.productName}\n`;
      markdown += `- **目标用户**：${project.productInfoCard.targetUsers}\n`;
      markdown += `- **核心痛点**：${project.productInfoCard.corePainPoints}\n\n`;
    }
    markdown += `## 内容矩阵\n\n`;
    contents.forEach((c, i) => {
      markdown += `### ${i + 1}. ${c.platform} - ${c.title}\n\n`;
      markdown += `${c.excerpt}\n\n`;
      markdown += `> 评分：${c.score} | 优先级：${c.priority}\n\n`;
    });
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}.md"`);
    res.send(markdown);
  }
});

// --- Viral Samples ---
app.get('/api/viral-samples', (_req, res) => {
  res.json(db.viralSamples);
});

app.post('/api/viral-samples', (req, res) => {
  const newSample: ViralSample = {
    id: generateId('VS'),
    importedAt: new Date().toISOString(),
    ...req.body,
  };
  db.viralSamples.push(newSample);
  saveDatabase(db);
  res.status(201).json(newSample);
});

app.post('/api/viral-samples/import', (req, res) => {
  const samples: ViralSample[] = (Array.isArray(req.body) ? req.body : [req.body]).map(s => ({
    id: generateId('VS'),
    importedAt: new Date().toISOString(),
    ...s,
  }));
  db.viralSamples.push(...samples);
  saveDatabase(db);
  res.status(201).json({ message: `成功导入 ${samples.length} 条爆款样本`, samples });
});

app.post('/api/viral-samples/crawler-agent', (req, res) => {
  // 模拟爬虫抓取
  const { platform, keywords } = req.body;
  res.json({
    message: '爬虫任务已启动',
    platform,
    keywords,
    estimatedTime: '5-10 分钟',
  });
});

// --- Performance Records ---
app.get('/api/performance-records', (_req, res) => {
  res.json(db.performanceRecords);
});

app.post('/api/performance-records', (req, res) => {
  const newRecord: PerformanceRecord = {
    id: generateId('PR'),
    recordedAt: new Date().toISOString(),
    score: req.body.score || 0,
    ...req.body,
  };
  db.performanceRecords.push(newRecord);
  saveDatabase(db);
  res.status(201).json(newRecord);
});

app.post('/api/performance-records/import', (req, res) => {
  const records: PerformanceRecord[] = (Array.isArray(req.body) ? req.body : [req.body]).map(r => ({
    id: generateId('PR'),
    recordedAt: new Date().toISOString(),
    ...r,
  }));
  db.performanceRecords.push(...records);
  saveDatabase(db);
  res.status(201).json({ message: `成功导入 ${records.length} 条效果记录`, records });
});

// AI 自动从链接获取效果数据：用大模型分析页面快照提取互动数据
app.post('/api/performance-records/fetch-from-url', async (req, res) => {
  const url = (req.body.url || '').trim();
  if (!url) {
    return res.status(400).json({ message: '请输入链接地址' });
  }
  if (!db.modelConfig.apiKey || !db.modelConfig.baseUrl) {
    return res.status(400).json({ message: '大模型未配置，无法自动分析。请先在模型设置中配置API Key。' });
  }

  // 根据链接识别平台
  let platform = '';
  const urlLower = url.toLowerCase();
  if (urlLower.includes('xiaohongshu.com') || urlLower.includes('xhs.cn') || urlLower.includes('xhslink.com')) platform = '小红书';
  else if (urlLower.includes('douyin.com') || urlLower.includes('tiktok.com')) platform = '抖音';
  else if (urlLower.includes('mp.weixin.qq.com') || urlLower.includes('weixin.qq.com')) platform = '微信公众号';
  else if (urlLower.includes('weibo.com') || urlLower.includes('weibo.cn')) platform = '新浪微博';
  else if (urlLower.includes('zhihu.com')) platform = '知乎';
  else if (urlLower.includes('bilibili.com') || urlLower.includes('b23.tv') || urlLower.includes('bili.cn')) platform = 'B站';
  else if (urlLower.includes('kuaishou.com') || urlLower.includes('v.kuaishou.com') || urlLower.includes('kw.ai') || urlLower.includes('gifshow.com')) platform = '快手';
  else if (urlLower.includes('channels.weixin.qq.com') || urlLower.includes('weishi')) platform = '视频号';

  try {
    // 使用大模型分析链接（让LLM基于URL和平台推断可能的数据结构）
    const systemPrompt = `你是一个社交媒体数据分析助手。用户会提供一篇社交媒体内容的链接，你需要：
1. 根据链接域名识别平台类型
2. 根据平台特性，分析该内容可能包含的互动数据
3. 如果能从链接中提取内容标题或ID，请提取
4. 给出合理的数据估算建议

请以JSON格式返回以下字段：
- platform：平台名称
- title：内容标题（如果链接中能推断出来，否则根据平台特征给出建议）
- views：阅读/播放量（估算范围的中值，如果无法获取则返回0）
- likes：点赞数（估算，如果无法获取则返回0）
- comments：评论数（估算，如果无法获取则返回0）
- shares：转发/分享数（估算，如果无法获取则返回0）
- favorites：收藏数（估算，如果无法获取则返回0）
- conversion：转化率（0-100，如果无法获取则返回0）
- completionRate：完播率（0-100，视频平台专用，其他平台返回0）
- score：内容质量评分（0-10，根据平台和链接特征综合评估）
- notes：分析备注（说明数据来源和可信度，如"链接分析结果，实际数据请手动确认"）
- sourceUrl：原始链接

注意：由于你无法直接访问URL，请基于链接结构和平台特征进行合理推断。所有数值字段返回数字类型。如果无法获取某个字段，返回0。`;

    const userMessage = `请分析以下社交媒体链接的互动数据：\n链接：${url}\n${platform ? '识别到的平台：' + platform : '平台：未能识别，请根据域名判断'}`;

    const response = await fetch(db.modelConfig.baseUrl.replace(/\/$/, '') + '/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + db.modelConfig.apiKey,
      },
      body: JSON.stringify({
        model: db.modelConfig.textModel,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userMessage },
        ],
        temperature: 0.2,
        max_tokens: 1000,
      }),
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw new Error(`API 返回 HTTP ${response.status}: ${errText.substring(0, 200)}`);
    }

    const llmResult = await response.json() as any;
    const content = llmResult.choices?.[0]?.message?.content || '';

    // 提取 JSON
    const jsonMatch = content.match(/\{[\s\S]*\}/);
    let analysisResult: Record<string, any> = {
      platform: platform || '未知平台',
      title: '',
      views: 0,
      likes: 0,
      comments: 0,
      shares: 0,
      favorites: 0,
      conversion: 0,
      completionRate: 0,
      score: 0,
      notes: 'AI基于链接分析的结果，实际数据请手动确认',
      sourceUrl: url,
    };

    if (jsonMatch) {
      try {
        const parsed = JSON.parse(jsonMatch[0]);
        Object.assign(analysisResult, parsed);
        analysisResult.sourceUrl = url;
      } catch (e) {
        analysisResult.notes = 'AI分析返回格式异常，请手动填写：' + content.substring(0, 200);
      }
    } else {
      analysisResult.notes = 'AI未能提取结构化数据，分析内容：' + content.substring(0, 200);
    }

    res.json({
      success: true,
      message: analysisResult.notes,
      data: analysisResult,
    });
  } catch (err) {
    res.status(500).json({ message: 'AI分析失败：' + (err as Error).message });
  }
});

// 高分效果反馈自动沉淀为爆款样本
function promoteToSample(record: PerformanceRecord): ViralSample | null {
  if (record.score < 7) return null;
  return {
    id: generateId('VS'),
    platform: record.platform,
    type: record.platform === '抖音' || record.platform === '视频号' || record.platform === 'B站' || record.platform === '快手' ? '视频' : '图文',
    title: record.title,
    excerpt: record.notes || `效果评分${record.score}，阅读${record.views}，点赞${record.likes}`,
    sourceUrl: (record as any).sourceUrl || '',
    tags: [record.platform, record.score >= 9 ? '高赞' : '优质', ...record.title.split(/[\s,，、]+/).filter(w => w.length >= 2 && w.length <= 6).slice(0, 3)],
    views: record.views,
    likes: record.likes,
    comments: record.comments,
    shares: record.shares,
    favorites: record.favorites,
    importedAt: new Date().toISOString(),
  };
}

app.post('/api/performance-records/promote-to-sample', (req, res) => {
  const { id } = req.body;
  const record = db.performanceRecords.find(r => r.id === id);
  if (!record) return res.status(404).json({ message: '效果记录不存在' });
  if (record.score < 7) return res.json({ message: `该内容评分${record.score}（<7），未达到沉淀阈值。仅评分≥7的优质内容会沉淀为爆款样本。` });
  const sample = promoteToSample(record);
  if (!sample) return res.json({ message: '沉淀失败' });
  db.viralSamples.push(sample);
  saveDatabase(db);
  res.status(201).json({ message: `已将「${record.title}」（评分${record.score}）沉淀为${record.platform}爆款样本`, sample });
});

// 效果反馈批量导入（高分自动沉淀）
app.post('/api/performance-records/batch-import', (req, res) => {
  const records: PerformanceRecord[] = (Array.isArray(req.body) ? req.body : [req.body]).map(r => ({
    id: generateId('PR'),
    recordedAt: new Date().toISOString(),
    score: r.score || 0,
    ...r,
  }));
  db.performanceRecords.push(...records);
  // 自动沉淀高分内容
  let promoted = 0;
  for (const record of records) {
    if (record.score >= 8) {
      const sample = promoteToSample(record);
      if (sample) { db.viralSamples.push(sample); promoted++; }
    }
  }
  saveDatabase(db);
  res.status(201).json({ message: `成功导入 ${records.length} 条效果记录，其中 ${promoted} 条高分内容已自动沉淀为爆款样本` });
});

// 爆款样本链接获取（AI自动提取）
app.post('/api/viral-samples/fetch-from-url', async (req, res) => {
  const url = (req.body.url || '').trim();
  if (!url) return res.status(400).json({ message: '请输入链接地址' });
  if (!db.modelConfig.apiKey || !db.modelConfig.baseUrl) return res.status(400).json({ message: '大模型未配置' });

  let platform = '';
  const urlLower = url.toLowerCase();
  if (urlLower.includes('xiaohongshu.com') || urlLower.includes('xhs.cn') || urlLower.includes('xhslink.com')) platform = '小红书';
  else if (urlLower.includes('douyin.com')) platform = '抖音';
  else if (urlLower.includes('mp.weixin.qq.com')) platform = '微信公众号';
  else if (urlLower.includes('weibo.com')) platform = '新浪微博';
  else if (urlLower.includes('zhihu.com')) platform = '知乎';
  else if (urlLower.includes('bilibili.com') || urlLower.includes('b23.tv')) platform = 'B站';
  else if (urlLower.includes('kuaishou.com') || urlLower.includes('kw.ai')) platform = '快手';

  try {
    const response = await fetch(db.modelConfig.baseUrl.replace(/\/$/, '') + '/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + db.modelConfig.apiKey },
      body: JSON.stringify({
        model: db.modelConfig.textModel,
        messages: [
          { role: 'system', content: '你是社交媒体内容分析助手。请根据用户提供的链接，提取爆款样本信息，以JSON格式返回：platform（平台）、title（标题）、excerpt（内容摘要50-100字）、type（"图文"或"视频"）、tags（3-5个话题标签数组）、views（估算阅读/播放量）、likes（估算点赞）、comments（估算评论）、shares（估算转发）、favorites（估算收藏）。如果无法准确获取数据，给出合理估算。所有数值返回数字类型。' },
          { role: 'user', content: `请分析以下链接的爆款样本信息：\n链接：${url}\n${platform ? '识别平台：' + platform : ''}` },
        ],
        temperature: 0.2,
        max_tokens: 800,
      }),
    });
    if (!response.ok) throw new Error(`API HTTP ${response.status}`);
    const llmResult = await response.json() as any;
    const content = llmResult.choices?.[0]?.message?.content || '';
    const jsonMatch = content.match(/\{[\s\S]*\}/);
    let sampleData: Record<string, any> = {
      platform: platform || '未知平台', title: '', excerpt: '', type: '图文', tags: [],
      views: 0, likes: 0, comments: 0, shares: 0, favorites: 0, sourceUrl: url,
    };
    if (jsonMatch) {
      try { Object.assign(sampleData, JSON.parse(jsonMatch[0])); sampleData.sourceUrl = url; } catch (e) { /* ignore */ }
    }
    const newSample: ViralSample = {
      id: generateId('VS'),
      importedAt: new Date().toISOString(),
      platform: sampleData.platform,
      type: sampleData.type,
      title: sampleData.title,
      excerpt: sampleData.excerpt,
      sourceUrl: sampleData.sourceUrl || url,
      tags: sampleData.tags || [],
      views: sampleData.views || 0,
      likes: sampleData.likes || 0,
      comments: sampleData.comments || 0,
      shares: sampleData.shares || 0,
      favorites: sampleData.favorites || 0,
    };
    db.viralSamples.push(newSample);
    saveDatabase(db);
    res.json({ success: true, message: `已添加「${newSample.title}」到${newSample.platform}爆款样本库`, sample: newSample });
  } catch (err) {
    res.status(500).json({ message: 'AI分析失败：' + (err as Error).message });
  }
});

// ===== Asset Library Module =====
app.get('/api/asset-library', (req, res) => {
  const { category, search } = req.query;
  let items = db.assetLibrary || [];
  if (category && category !== 'all') items = items.filter(a => a.category === category);
  if (search) {
    const q = (search as string).toLowerCase();
    items = items.filter(a => a.name.toLowerCase().includes(q) || a.keywords.some(k => k.toLowerCase().includes(q)) || a.description.toLowerCase().includes(q));
  }
  res.json(items);
});

app.post('/api/asset-library', async (req, res) => {
  const { category, name, imageUrl, attributes } = req.body;
  if (!category || !name) return res.status(400).json({ message: '缺少分类或名称' });
  const item: AssetLibraryItem = {
    id: generateId('ASSET'),
    category,
    name,
    description: '',
    keywords: [],
    imageUrl: imageUrl || '',
    attributes: attributes || {},
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  // 如果有图片，用视觉模型生成描述
  if (item.imageUrl && db.modelConfig.apiKey) {
    try {
      item.description = await describeImageWithVision(item.imageUrl, category);
    } catch (e) { /* ignore */ }
  }
  if (!item.description) {
    item.description = `${category === 'product' ? '产品' : category === 'character' ? '人物' : category === 'scene' ? '场景' : '风格'}素材：${name}`;
  }
  db.assetLibrary.push(item);
  saveDatabase(db);
  res.status(201).json(item);
});

app.put('/api/asset-library/:id', (req, res) => {
  const item = db.assetLibrary.find(a => a.id === req.params.id);
  if (!item) return res.status(404).json({ message: '素材不存在' });
  if (req.body.name !== undefined) item.name = req.body.name;
  if (req.body.description !== undefined) item.description = req.body.description;
  if (req.body.keywords !== undefined) item.keywords = req.body.keywords;
  if (req.body.imageUrl !== undefined) item.imageUrl = req.body.imageUrl;
  if (req.body.attributes !== undefined) item.attributes = req.body.attributes;
  if (req.body.category !== undefined) item.category = req.body.category;
  item.updatedAt = new Date().toISOString();
  saveDatabase(db);
  res.json(item);
});

app.delete('/api/asset-library/:id', (req, res) => {
  const idx = db.assetLibrary.findIndex(a => a.id === req.params.id);
  if (idx === -1) return res.status(404).json({ message: '素材不存在' });
  db.assetLibrary.splice(idx, 1);
  saveDatabase(db);
  res.json({ message: '素材已删除' });
});

app.post('/api/asset-library/upload', (req, res) => {
  // 使用 multer 存储素材图片
  res.json({ message: '请通过图片生成模块的参考图上传功能上传' });
});

app.get('/api/asset-library/assets/:filename', (req, res) => {
  const filename = path.basename(req.params.filename);
  const filePath = path.resolve(ASSET_IMAGES_DIR, filename);
  const assetDir = path.resolve(ASSET_IMAGES_DIR);
  if (!filePath.startsWith(assetDir + path.sep)) {
    return res.status(403).json({ message: '非法文件路径' });
  }
  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ message: '图片不存在' });
  }
  res.sendFile(filePath);
});

app.post('/api/asset-library/:id/describe', async (req, res) => {
  const item = db.assetLibrary.find(a => a.id === req.params.id);
  if (!item) return res.status(404).json({ message: '素材不存在' });
  if (!item.imageUrl) return res.json({ message: '该素材没有图片，无法生成描述' });
  if (!db.modelConfig.apiKey) return res.json({ message: '大模型未配置' });
  try {
    item.description = await describeImageWithVision(item.imageUrl, item.category);
    item.updatedAt = new Date().toISOString();
    saveDatabase(db);
    res.json(item);
  } catch (err) {
    res.status(500).json({ message: '描述生成失败' });
  }
});

// 素材图片专用上传端点
app.post('/api/asset-library/upload-image', uploadAssetImage.single('image'), (req, res) => {
  const file = req.file as Express.Multer.File;
  if (!file) return res.status(400).json({ error: '请上传一个图片文件' });
  const imageUrl = `${req.protocol}://${req.get('host')}/api/asset-library/assets/${encodeURIComponent(file.filename)}`;

  const fileInfo = {
    id: generateId('ast'),
    filename: file.filename,
    originalName: file.originalname,
    size: file.size,
    url: imageUrl,
  };

  // 创建临时的 AssetLibraryItem，前端可获取 id 用于后续 AI 描述
  const assetItem: AssetLibraryItem = {
    id: fileInfo.id,
    category: 'product',
    name: '未命名素材',
    description: '待AI描述',
    keywords: [],
    imageUrl,
    attributes: {},
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  if (!db.assetLibrary) db.assetLibrary = [];
  db.assetLibrary.push(assetItem);
  saveDatabase(db);

  res.status(201).json(fileInfo);
});

// 素材图片 AI 自动描述端点
app.post('/api/asset-library/:id/auto-describe', async (req, res) => {
  const item = db.assetLibrary.find(a => a.id === req.params.id);
  if (!item) return res.status(404).json({ message: '素材不存在' });

  const { imageUrl } = req.body;
  const imageToAnalyze = imageUrl || item.imageUrl;
  if (!imageToAnalyze) return res.json({ message: '没有图片可供分析' });
  if (!db.modelConfig.apiKey) return res.json({ message: '大模型未配置' });

  try {
    let imageAbsPath = path.resolve(DATA_DIR, imageToAnalyze);
    const assetUrlMatch = String(imageToAnalyze).match(/\/api\/asset-library\/assets\/([^/?#]+)/);
    if (assetUrlMatch) {
      imageAbsPath = path.resolve(ASSET_IMAGES_DIR, decodeURIComponent(assetUrlMatch[1]));
    }

    // 调用视觉模型分析图片，获取详细描述
    const description = await callVisionModel(imageAbsPath,
      '请详细分析这张图片，返回JSON格式（不要用markdown代码块包裹）：' +
      '{"description":"详细描述（200字以内，包含颜色、形状、材质、风格等关键特征）",' +
      '"keywords":["关键词1","关键词2","关键词3","关键词4","关键词5"],' +
      '"suggestedName":"推荐的素材名称（简洁，2-8字）",' +
      '"suggestedCategory":"推荐分类（product/character/scene/style）"}',
      1000
    );

    // 尝试解析 JSON
    let result: any;
    try {
      // 处理可能的 markdown 代码块包裹
      const cleaned = description.replace(/```json?\n?/g, '').replace(/```/g, '').trim();
      result = JSON.parse(cleaned);
    } catch {
      result = {
        description: description.substring(0, 200),
        keywords: [],
        suggestedName: item.name,
        suggestedCategory: item.category,
      };
    }

    // 更新素材库条目
    if (result.description) item.description = result.description;
    if (result.keywords?.length) item.keywords = result.keywords;
    if (result.suggestedName) item.name = result.suggestedName;
    if (result.suggestedCategory && ['product', 'character', 'scene', 'style'].includes(result.suggestedCategory)) {
      item.category = result.suggestedCategory;
    }
    item.updatedAt = new Date().toISOString();
    saveDatabase(db);

    res.json({
      description: result.description || item.description,
      keywords: result.keywords || [],
      suggestedName: result.suggestedName || item.name,
      suggestedCategory: result.suggestedCategory || item.category,
      item,
    });
  } catch (err: any) {
    res.status(500).json({ message: 'AI描述生成失败', error: err.message });
  }
});

// ===== Prompt Templates Module =====
app.get('/api/prompt-templates', (req, res) => {
  const { category } = req.query;
  let templates = db.promptTemplates || [];
  if (category) templates = templates.filter(t => t.category === category);
  res.json(templates);
});

app.post('/api/prompt-templates', (req, res) => {
  const { name, category, platform, content, description } = req.body;
  if (!name || !category || !content) return res.status(400).json({ message: '缺少必要字段' });
  const template: PromptTemplate = {
    id: generateId('PT'), name, category, platform: platform || '', content,
    description: description || '', isBuiltIn: false, createdAt: new Date().toISOString(),
  };
  db.promptTemplates.push(template);
  saveDatabase(db);
  res.status(201).json(template);
});

// --- Image Module ---
// 参考图上传（无需 contentId，独立上传，保存到 reference-images 目录）
app.post('/api/image-module/reference-images', uploadRefImage.array('images', 8), (req, res) => {
  const files = (req.files as Express.Multer.File[]).map(f => {
    const refImage: ReferenceImage = {
      id: generateId('ref'),
      filename: f.filename,
      originalName: f.originalname,
      size: f.size,
      url: `reference-images/${f.filename}`,
      uploadedAt: new Date().toISOString(),
    };
    db.referenceImages.push(refImage);
    return refImage;
  });
  saveDatabase(db);
  res.status(201).json({ message: '参考图上传成功', files });
});

// 参考图列表
app.get('/api/image-module/reference-images', (_req, res) => {
  res.json(db.referenceImages || []);
});

// 参考图删除
app.delete('/api/image-module/reference-images/:id', (req, res) => {
  const idx = db.referenceImages.findIndex(r => r.id === req.params.id);
  if (idx >= 0) {
    const filePath = path.join(DATA_DIR, db.referenceImages[idx].url);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
    db.referenceImages.splice(idx, 1);
    saveDatabase(db);
  }
  res.json({ message: '参考图已删除', id: req.params.id });
});

// 核心生成 — 异步调用 OpenMontage 真实工具层
app.post('/api/image-module/generated-content/:id/jobs', (req, res) => {
  const prompt = req.body.prompt || '';
  if (!prompt.trim()) {
    return res.status(400).json({ error: '提示词不能为空' });
  }

  const referenceImageIds: string[] = req.body.referenceImageIds || [];
  const jobId = generateId('job');
  const newJob: ImageJob = {
    id: jobId,
    prompt,
    size: req.body.size || db.imageModuleConfig.defaultSize,
    ratio: req.body.ratio || db.imageModuleConfig.defaultRatio,
    referenceImageCount: referenceImageIds.length,
    referenceImageIds,
    status: 'running',
    createdAt: new Date().toISOString(),
  };
  db.imageJobs.push(newJob);
  saveDatabase(db);
  res.status(201).json(newJob);

  // 异步生成图片
  const outputPath = path.join(DATA_DIR, 'generated-images', `${jobId}.png`);
  const sizeParts = (req.body.size || '1024x1024').split('x');
  const imgWidth = parseInt(sizeParts[0]) || 1024;
  const imgHeight = parseInt(sizeParts[1]) || 1024;

  // 如果有参考图，先用九天视觉模型描述参考图，然后增强提示词
  (async () => {
    let enhancedPrompt = prompt;

    if (referenceImageIds.length > 0) {
      const descriptions: string[] = [];
      for (const refId of referenceImageIds) {
        const refImage = db.referenceImages.find(r => r.id === refId);
        if (refImage) {
          const refPath = path.join(DATA_DIR, refImage.url);
          if (fs.existsSync(refPath)) {
            const desc = await describeImageWithVision(refPath);
            if (desc) {
              descriptions.push(desc);
            }
          }
        }
      }
      if (descriptions.length > 0) {
        enhancedPrompt = `${prompt}\n\n参考产品图描述（请在生成的场景中融入此产品特征）：\n${descriptions.join('\n')}`;
        const jobToUpdate = db.imageJobs.find(j => j.id === jobId);
        if (jobToUpdate) {
          jobToUpdate.enhancedPrompt = enhancedPrompt;
          saveDatabase(db);
        }
      }
    }

    // @引用解析：将 prompt 中的 @素材名 替换为素材描述
    const { resolvedPrompt: assetResolvedPrompt } = resolveAssetReferences(enhancedPrompt);

    // 1. 尝试 Pollinations.ai
    const pollResult = await generateImageWithPollinations(assetResolvedPrompt, outputPath, imgWidth, imgHeight);
    const job = db.imageJobs.find(j => j.id === jobId);
    if (!job) return;

    if (pollResult.success) {
      job.status = 'done';
      job.resultUrl = `generated-images/${jobId}.png`;
      job.provider = pollResult.provider;
      job.degraded = false;
      job.durationSeconds = 0;
      saveDatabase(db);
      return;
    }

    // 2. Pollinations 失败，回退到 OpenMontage bridge
    const omConfig = db.openMontageConfig || getDefaultConfig();
    const resolvedConfig: OpenMontageConfig = {
      ...omConfig,
      installPath: path.resolve(__dirname, '..', omConfig.installPath || '../OpenMontage'),
    };

    try {
      const result = await generateImage(resolvedConfig, assetResolvedPrompt, outputPath, {
        width: imgWidth, height: imgHeight, timeoutMs: 120000,
        imageConfig: {
          apiUrl: db.imageModuleConfig.baseUrl,
          apiKey: db.imageModuleConfig.apiKey,
          model: db.imageModuleConfig.model,
        },
      });

      const job2 = db.imageJobs.find(j => j.id === jobId);
      if (!job2) return;
      if (result.success) {
        job2.status = 'done';
        job2.resultUrl = `generated-images/${jobId}.png`;
        job2.provider = result.provider;
        job2.degraded = result.degraded;
        job2.costUsd = result.cost_usd;
        job2.durationSeconds = result.duration_seconds;
      } else {
        job2.status = 'failed';
        job2.errorMessage = result.error || '生成失败';
      }
      saveDatabase(db);
    } catch (bridgeErr) {
      const job3 = db.imageJobs.find(j => j.id === jobId);
      if (job3) {
        job3.status = 'failed';
        job3.errorMessage = `Pollinations: ${pollResult.error}; Bridge: ${(bridgeErr as Error).message}`;
        saveDatabase(db);
      }
    }
  })().catch((err) => {
    const job = db.imageJobs.find(j => j.id === jobId);
    if (job) {
      job.status = 'failed';
      job.errorMessage = err.message;
      saveDatabase(db);
    }
  });
});

// 局部重绘 — 基于原始生成图 + 重绘指令，生成新图片
app.post('/api/image-module/generated-images/:id/inpaint', (req, res) => {
  const originalJob = db.imageJobs.find(j => j.id === req.params.id);
  if (!originalJob) {
    return res.status(404).json({ error: '原始图片不存在' });
  }
  const inpaintPrompt = req.body.prompt || '';
  if (!inpaintPrompt.trim()) {
    return res.status(400).json({ error: '重绘提示词不能为空' });
  }

  const originalPrompt = originalJob.prompt || '';
  // 组合提示词：原始场景 + 重绘指令
  const combinedPrompt = `${originalPrompt}\n\n局部修改要求：${inpaintPrompt}`;

  const inpaintJobId = generateId('job');
  const inpaintJob: ImageJob = {
    id: inpaintJobId,
    prompt: combinedPrompt,
    size: originalJob.size,
    ratio: originalJob.ratio,
    referenceImageCount: 0,
    status: 'running',
    createdAt: new Date().toISOString(),
  };
  db.imageJobs.push(inpaintJob);
  saveDatabase(db);
  res.status(201).json({
    id: inpaintJobId,
    originalImageId: req.params.id,
    prompt: inpaintPrompt,
    status: 'running',
    createdAt: inpaintJob.createdAt,
  });

  // 异步生成重绘图片
  const outputPath = path.join(DATA_DIR, 'generated-images', `${inpaintJobId}.png`);
  const sizeParts = (originalJob.size || '1024x1024').split('x');
  const imgWidth = parseInt(sizeParts[0]) || 1024;
  const imgHeight = parseInt(sizeParts[1]) || 1024;

  generateImageWithPollinations(combinedPrompt, outputPath, imgWidth, imgHeight)
    .then((pollResult) => {
      const job = db.imageJobs.find(j => j.id === inpaintJobId);
      if (!job) return;
      if (pollResult.success) {
        job.status = 'done';
        job.resultUrl = `generated-images/${inpaintJobId}.png`;
        job.provider = pollResult.provider;
        job.degraded = false;
        job.durationSeconds = 0;
      } else {
        job.status = 'failed';
        job.errorMessage = pollResult.error || '重绘生成失败';
      }
      saveDatabase(db);
    })
    .catch((err) => {
      const job = db.imageJobs.find(j => j.id === inpaintJobId);
      if (job) {
        job.status = 'failed';
        job.errorMessage = err.message;
        saveDatabase(db);
      }
    });
});

app.get('/api/image-module/assets/:kind/:id/file', (req, res) => {
  const filePath = path.join(DATA_DIR, req.params.kind, req.params.id);
  if (fs.existsSync(filePath)) {
    res.sendFile(filePath);
  } else {
    res.status(404).json({ error: '素材文件不存在' });
  }
});

app.get('/api/image-module/jobs', (_req, res) => {
  res.json(db.imageJobs.slice(-20).reverse());
});

app.get('/api/image-module/jobs/:id', (req, res) => {
  const job = db.imageJobs.find(j => j.id === req.params.id);
  if (!job) {
    return res.status(404).json({ error: '任务不存在' });
  }
  res.json(job);
});

// --- OpenMontage Preflight ---
app.get('/api/openmontage/preflight', async (_req, res) => {
  try {
    const omConfig = db.openMontageConfig || getDefaultConfig();
    const resolvedConfig: OpenMontageConfig = {
      ...omConfig,
      installPath: path.resolve(__dirname, '..', omConfig.installPath || '../OpenMontage'),
    };
    const result = await runPreflight(resolvedConfig);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: 'Preflight 失败', message: (err as Error).message });
  }
});

// --- OpenMontage Pipelines ---
app.get('/api/openmontage/pipelines', (_req, res) => {
  res.json([
    { id: 'animated-explainer', name: '动画讲解', bestFor: '教育内容、教程、主题分解', zeroKeyCapable: true, stability: 'production' },
    { id: 'cinematic', name: '电影感剪辑', bestFor: '预告片、氛围剪辑', zeroKeyCapable: true, stability: 'production' },
    { id: 'animation', name: '动效动画', bestFor: '社交媒体、产品演示', zeroKeyCapable: true, stability: 'production' },
    { id: 'talking-head', name: '口播视频', bestFor: '演讲者出镜视频', zeroKeyCapable: false, stability: 'beta' },
    { id: 'screen-demo', name: '屏幕录制', bestFor: '屏幕录制和演示', zeroKeyCapable: true, stability: 'production' },
    { id: 'clip-factory', name: '短切片批量', bestFor: '从长视频批量切短切片', zeroKeyCapable: false, stability: 'beta' },
    { id: 'hybrid', name: '混合编辑', bestFor: '素材+辅助视觉混合', zeroKeyCapable: true, stability: 'production' },
  ]);
});

// --- OpenMontage Config ---
app.get('/api/openmontage-config', (_req, res) => {
  const config = { ...(db.openMontageConfig || getDefaultConfig()) };
  res.json(config);
});

app.patch('/api/openmontage-config', (req, res) => {
  const updates = { ...req.body };
  db.openMontageConfig = { ...(db.openMontageConfig || getDefaultConfig()), ...updates };
  saveDatabase(db);
  res.json(db.openMontageConfig);
});

// --- Video Production ---
app.get('/api/video-production/jobs', (_req, res) => {
  res.json((db.videoJobs || []).slice(-20).reverse());
});

app.get('/api/video-production/jobs/:id', (req, res) => {
  const job = (db.videoJobs || []).find(j => j.id === req.params.id);
  if (!job) {
    return res.status(404).json({ error: '视频任务不存在' });
  }
  res.json(job);
});

app.post('/api/video-production/jobs', (req, res) => {
  const brief = req.body.brief || '';
  if (!brief.trim()) {
    return res.status(400).json({ error: '视频主题不能为空' });
  }

  const pipeline = req.body.pipeline || (db.openMontageConfig?.defaultPipeline || 'animated-explainer');
  const duration = req.body.duration || 30;
  const style = req.body.style || '';

  const jobId = generateId('vid');
  const stageNames = ['research', 'proposal', 'script', 'scene_plan', 'assets', 'edit', 'compose', 'publish'];
  const newJob: VideoJob = {
    id: jobId,
    projectId: req.body.projectId,
    brief,
    pipeline,
    duration,
    style,
    status: 'running',
    currentStage: 'research',
    stages: stageNames.map(name => ({ name, status: 'pending' as const })),
    zeroKey: db.openMontageConfig?.zeroKeyMode ?? true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  if (!db.videoJobs) db.videoJobs = [];
  db.videoJobs.push(newJob);
  saveDatabase(db);
  res.status(201).json(newJob);

  // @引用解析：将 brief 中的 @素材名 替换为素材描述
  const { resolvedPrompt: resolvedBrief } = resolveAssetReferences(brief);

  // 异步运行视频生产管线
  const outputDir = path.join(DATA_DIR, 'video-projects', jobId);
  const omConfig = db.openMontageConfig || getDefaultConfig();
  const resolvedConfig: OpenMontageConfig = {
    ...omConfig,
    installPath: path.resolve(__dirname, '..', omConfig.installPath || '../OpenMontage'),
  };

  const updateStage = (stageName: string, status: VideoStage['status'], message?: string, artifacts?: string[]) => {
    const job = db.videoJobs.find(j => j.id === jobId);
    if (!job) return;
    const stage = job.stages.find(s => s.name === stageName);
    if (stage) {
      stage.status = status;
      if (status === 'running') stage.startedAt = new Date().toISOString();
      if (status === 'done' || status === 'failed') stage.finishedAt = new Date().toISOString();
      if (message) stage.message = message;
      if (artifacts) stage.artifacts = artifacts;
    }
    job.currentStage = stageName;
    job.updatedAt = new Date().toISOString();
    saveDatabase(db);
  };

  runVideoPipeline(resolvedConfig, resolvedBrief, outputDir, {
    pipeline,
    duration,
    style,
    llmBaseUrl: db.modelConfig.baseUrl,
    llmApiKey: db.modelConfig.apiKey,
    llmModel: db.modelConfig.textModel,
    imageConfig: {
      apiUrl: db.imageModuleConfig.baseUrl,
      apiKey: db.imageModuleConfig.apiKey,
      model: db.imageModuleConfig.model,
    },
    onProgress: (progress) => {
      if (progress.type === 'progress' && progress.stage) {
        // 将绝对路径的 artifacts 转换为相对于项目目录的相对路径
        const projectDir = path.join(DATA_DIR, 'video-projects', jobId);
        const relativeArtifacts = progress.artifacts?.map(a => {
          try { return path.relative(projectDir, a).replace(/\\/g, '/'); }
          catch { return a; }
        });
        updateStage(progress.stage, progress.status as VideoStage['status'], progress.message, relativeArtifacts);
      } else if (progress.type === 'final') {
        const job = db.videoJobs.find(j => j.id === jobId);
        if (job) {
          if (progress.success) {
            job.status = 'done';
            job.resultUrl = progress.output ? path.relative(DATA_DIR, progress.output) : '';
            job.renderRuntime = progress.render_runtime;
            job.costUsd = progress.cost_usd || 0;
          } else {
            job.status = 'failed';
            job.errorMessage = progress.error || '视频生产失败';
          }
          job.updatedAt = new Date().toISOString();
          saveDatabase(db);
        }
      }
    },
  }).catch((err) => {
    const job = db.videoJobs.find(j => j.id === jobId);
    if (job) {
      job.status = 'failed';
      job.errorMessage = err.message;
      job.updatedAt = new Date().toISOString();
      saveDatabase(db);
    }
  });
});

app.get('/api/video-production/assets/:projectId/*', (req, res) => {
  const projectId = req.params.projectId;
  const relativePath = req.params[0]; // 通配符匹配的部分，如 "assets/images/scene_000.png"

  // 安全检查：防止路径遍历攻击
  if (relativePath.includes('..')) {
    return res.status(400).json({ error: '非法路径' });
  }

  const filePath = path.join(DATA_DIR, 'video-projects', projectId, relativePath);
  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    res.sendFile(filePath);
  } else {
    res.status(404).json({ error: '资产文件不存在' });
  }
});

// 视频文件服务（支持 renders/final.mp4 路径）
app.get('/api/video-production/jobs/:id/video', (req, res) => {
  const job = (db.videoJobs || []).find(j => j.id === req.params.id);
  if (!job || !job.resultUrl) {
    return res.status(404).json({ error: '视频不存在' });
  }
  const filePath = path.join(DATA_DIR, job.resultUrl);
  if (fs.existsSync(filePath)) {
    res.sendFile(filePath);
  } else {
    res.status(404).json({ error: '视频文件不存在' });
  }
});

// --- Model Config ---
app.get('/api/model-config', (_req, res) => {
  const config = { ...db.modelConfig };
  config.apiKey = config.apiKey ? '***' : '';
  res.json(config);
});

app.patch('/api/model-config', (req, res) => {
  const updates = { ...req.body };
  // apiKey 为 '***' 或未传时保持原值；传入新值时正常保存
  if (updates.apiKey === '***' || updates.apiKey === undefined) {
    delete updates.apiKey;
  }
  db.modelConfig = { ...db.modelConfig, ...updates };
  saveDatabase(db);
  const config = { ...db.modelConfig };
  config.apiKey = config.apiKey ? '***' : '';
  res.json(config);
});

// --- Model Config: Test Connection ---
app.post('/api/model-config/test', async (req, res) => {
  const { baseUrl, apiKey, textModel } = req.body;
  // 优先使用请求体中的值，其次使用已保存的配置
  const testBaseUrl = baseUrl || db.modelConfig.baseUrl;
  const testApiKey = apiKey && apiKey !== '***' ? apiKey : db.modelConfig.apiKey;
  const testModel = textModel || db.modelConfig.textModel;

  if (!testBaseUrl || !testApiKey || !testModel) {
    return res.json({ success: false, message: '配置不完整：请填写 Base URL、API Key 和文本模型' });
  }

  try {
    const url = testBaseUrl.replace(/\/$/, '') + '/chat/completions';
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + testApiKey,
      },
      body: JSON.stringify({
        model: testModel,
        messages: [{ role: 'user', content: '你好' }],
        max_tokens: 50,
      }),
    });

    if (response.ok) {
      const data = await response.json() as any;
      const reply = data.choices?.[0]?.message?.content || '';
      res.json({ success: true, message: `连接成功！模型回复：${reply.substring(0, 50)}` });
    } else {
      const errorText = await response.text().catch(() => '');
      let errorMsg = `HTTP ${response.status}`;
      try { const ej = JSON.parse(errorText); errorMsg = ej.error?.message || errorMsg; } catch {}
      res.json({ success: false, message: `API 返回错误: ${errorMsg}` });
    }
  } catch (err) {
    res.json({ success: false, message: '连接失败: ' + (err as Error).message });
  }
});

// --- Image Module Config ---
app.get('/api/image-module-config', (_req, res) => {
  const config = { ...db.imageModuleConfig };
  config.apiKey = config.apiKey ? '***' : '';
  res.json(config);
});

app.patch('/api/image-module-config', (req, res) => {
  const updates = { ...req.body };
  if (updates.apiKey === '***' || updates.apiKey === undefined) {
    delete updates.apiKey;
  }
  db.imageModuleConfig = { ...db.imageModuleConfig, ...updates };
  saveDatabase(db);
  const config = { ...db.imageModuleConfig };
  config.apiKey = config.apiKey ? '***' : '';
  res.json(config);
});

// --- Image Module Config: Test Connection ---
app.post('/api/image-module-config/test', async (req, res) => {
  const { baseUrl, apiKey, model } = req.body;
  const testBaseUrl = baseUrl || db.imageModuleConfig.baseUrl;
  const testApiKey = apiKey && apiKey !== '***' ? apiKey : db.imageModuleConfig.apiKey;
  const testModel = model || db.imageModuleConfig.model;

  if (!testBaseUrl || !testApiKey || !testModel) {
    return res.json({ success: false, message: '配置不完整：请填写 Base URL、API Key 和模型名称' });
  }

  try {
    const response = await fetch(testBaseUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + testApiKey,
      },
      body: JSON.stringify({
        model: testModel,
        prompt: 'test',
        n: 1,
        size: '1024x1024',
      }),
    });

    if (response.ok) {
      res.json({ success: true, message: '图片生成 API 连接成功' });
    } else {
      const errorText = await response.text().catch(() => '');
      let errorMsg = `HTTP ${response.status}`;
      try { const ej = JSON.parse(errorText); errorMsg = ej.error?.message || errorMsg; } catch {}
      res.json({ success: false, message: `API 返回错误: ${errorMsg}` });
    }
  } catch (err) {
    res.json({ success: false, message: '连接失败: ' + (err as Error).message });
  }
});

// --- Video Module Config ---
app.get('/api/video-module-config', (_req, res) => {
  const config = { ...db.videoModuleConfig };
  config.apiKey = config.apiKey ? '***' : '';
  res.json(config);
});

app.patch('/api/video-module-config', (req, res) => {
  const updates = { ...req.body };
  if (updates.apiKey === '***' || updates.apiKey === undefined) {
    delete updates.apiKey;
  }
  db.videoModuleConfig = { ...db.videoModuleConfig, ...updates };
  saveDatabase(db);
  const config = { ...db.videoModuleConfig };
  config.apiKey = config.apiKey ? '***' : '';
  res.json(config);
});

// --- Video Module Config: Test Connection ---
app.post('/api/video-module-config/test', async (req, res) => {
  const { baseUrl, apiKey, model } = req.body;
  const testBaseUrl = baseUrl || db.videoModuleConfig.baseUrl;
  const testApiKey = apiKey && apiKey !== '***' ? apiKey : db.videoModuleConfig.apiKey;
  const testModel = model || db.videoModuleConfig.model;

  if (!testBaseUrl || !testApiKey || !testModel) {
    return res.json({ success: false, message: '配置不完整：请填写 Base URL、API Key 和模型名称' });
  }

  try {
    // 视频生成 API 通常是异步任务模式：POST 创建任务
    const response = await fetch(testBaseUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + testApiKey,
      },
      body: JSON.stringify({
        model: testModel,
        prompt: 'test video generation',
        duration: 5,
      }),
    });

    if (response.ok) {
      const data = await response.json().catch(() => ({}));
      const taskId = data.id || data.taskId || data.task_id || '';
      res.json({ success: true, message: taskId ? `视频生成 API 连接成功，任务ID: ${taskId}` : '视频生成 API 连接成功' });
    } else if (response.status === 400 || response.status === 422) {
      // 400/422 说明 API 可达，只是参数不匹配
      res.json({ success: true, message: '视频生成 API 连接成功（参数格式待调整）' });
    } else {
      const errorText = await response.text().catch(() => '');
      let errorMsg = `HTTP ${response.status}`;
      try { const ej = JSON.parse(errorText); errorMsg = ej.error?.message || ej.message || errorMsg; } catch {}
      res.json({ success: false, message: `API 返回错误: ${errorMsg}` });
    }
  } catch (err) {
    res.json({ success: false, message: '连接失败: ' + (err as Error).message });
  }
});

// --- Multimodal Interface Config ---
app.get('/api/multimodal-config', (_req, res) => {
  const baseUrl = db.modelConfig.baseUrl || '';
  const apiKey = db.modelConfig.apiKey || '';
  const visionModel = db.modelConfig.visionModel || 'LLMImage2Text';
  res.json({
    interfaces: [
      {
        name: '图片识别',
        type: '内容理解',
        url: baseUrl ? baseUrl.replace(/\/$/, '') + '/image/text' : '',
        model: visionModel,
        status: (baseUrl && apiKey && visionModel) ? 'configured' : 'unconfigured',
      },
      {
        name: '视频识别',
        type: '内容理解',
        url: baseUrl ? baseUrl.replace(/\/$/, '') + (isChatBasedVisionModel(visionModel) ? '/chat/completions' : '/video/text') : '',
        model: isChatBasedVisionModel(visionModel) ? visionModel : 'video_to_text',
        status: (baseUrl && apiKey) ? 'configured' : 'unconfigured',
      },
      {
        name: '图片生成',
        type: '内容生成',
        url: 'https://image.pollinations.ai/prompt/',
        model: 'flux (Pollinations.ai)',
        status: 'configured',
        note: '使用 Pollinations.ai 免费图片生成服务，无需 API Key',
      },
      {
        name: '视频生成',
        type: '内容生成',
        url: db.videoModuleConfig?.baseUrl || 'https://jiutian.10086.cn/largemodel/moma/api/v3/video/generations/tasks',
        model: db.videoModuleConfig?.model || 'bytedance/seedance-2.0',
        status: db.videoModuleConfig?.apiKey ? 'configured' : 'unconfigured',
      },
    ],
    note: '图片识别和视频识别直接调用模型设置中配置的视觉模型。图片生成使用 Pollinations.ai，视频生成使用模型设置中配置的视频生成模型。',
  });
});

// 图片识别测试 — 根据模型类型自动选择 /image/text 或 /chat/completions 端点
app.post('/api/multimodal-config/test-image', async (req, res) => {
  const baseUrl = (req.body.baseUrl || db.modelConfig.baseUrl || '').replace(/\/$/, '');
  const apiKey = req.body.apiKey && req.body.apiKey !== '***' ? req.body.apiKey : db.modelConfig.apiKey;
  const model = req.body.model || db.modelConfig.visionModel || 'LLMImage2Text';

  if (!baseUrl || !apiKey) {
    return res.json({ success: false, message: '模型设置中未配置 Base URL 或 API Key，请先在模型设置页面填写' });
  }

  // 生成一张简单的测试图片（1x1 红色像素 PNG 的 base64）
  const testImageBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';

  try {
    const useChatEndpoint = isChatBasedVisionModel(model);
    const apiUrl = baseUrl + (useChatEndpoint ? '/chat/completions' : '/image/text');
    const response = await fetch(apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + apiKey,
      },
      body: JSON.stringify({
        model: model,
        messages: [{
          role: 'user',
          content: [
            { type: 'text', text: '请简要描述这张图片的内容。' },
            { type: 'image_url', image_url: { url: `data:image/png;base64,${testImageBase64}` } }
          ]
        }],
        max_tokens: 100,
      }),
      signal: AbortSignal.timeout(db.modelConfig.timeoutMs || 60000),
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      // /chat/completions 端点 403 "内容不合规" 说明接口可达，只是测试图片太小被安全审核拦截
      if (response.status === 403 && useChatEndpoint) {
        return res.json({ success: true, message: `连接成功！${model} 是多模态Chat模型，通过 /chat/completions 端点调用。测试图片被安全审核拦截（正常，实际使用时会正常返回）` });
      }
      return res.json({ success: false, message: `API 返回 HTTP ${response.status}${errText ? ': ' + errText.substring(0, 200) : ''}` });
    }

    const data = await response.json() as any;
    // 九天 /image/text 返回格式: { result: { text: "..." } }
    const content = data.result?.text || data.choices?.[0]?.message?.content || '';
    if (content) {
      return res.json({ success: true, message: `连接成功！视觉模型返回：${content.substring(0, 200)}` });
    } else {
      return res.json({ success: false, message: '连接成功但返回内容为空，请检查模型名称是否正确' });
    }
  } catch (err) {
    const msg = (err as Error).message;
    if (msg.includes('timeout') || msg.includes('abort')) {
      return res.json({ success: false, message: '请求超时，请检查网络或增加超时时间' });
    }
    return res.json({ success: false, message: '连接失败：' + msg });
  }
});

// 视频识别测试 — 根据模型类型自动选择端点：多模态Chat模型走 /chat/completions，专用模型走 /video/text
app.post('/api/multimodal-config/test-video', async (req, res) => {
  const baseUrl = (req.body.baseUrl || db.modelConfig.baseUrl || '').replace(/\/$/, '');
  const apiKey = req.body.apiKey && req.body.apiKey !== '***' ? req.body.apiKey : db.modelConfig.apiKey;
  const visionModel = req.body.model || db.modelConfig.visionModel || 'LLMImage2Text';

  if (!baseUrl || !apiKey) {
    return res.json({ success: false, message: '模型设置中未配置 Base URL 或 API Key，请先在模型设置页面填写' });
  }

  // 如果视觉模型是多模态Chat模型（如 qwen3.6-35b），视频识别也走 /chat/completions
  const useChatEndpoint = isChatBasedVisionModel(visionModel);

  try {
    const apiUrl = baseUrl + (useChatEndpoint ? '/chat/completions' : '/video/text');
    const response = await fetch(apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + apiKey,
      },
      body: JSON.stringify({
        model: useChatEndpoint ? visionModel : 'video_to_text',
        messages: [{
          role: 'user',
          content: useChatEndpoint
            ? '这是一个视频识别接口的连接测试，请回复"视频识别接口正常"。'
            : '测试连接，请回复"视频识别接口正常"',
        }],
        max_tokens: 50,
      }),
      signal: AbortSignal.timeout(db.modelConfig.timeoutMs || 60000),
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      if (response.status === 400 && errText.includes('video')) {
        return res.json({ success: true, message: '视频识别接口（/video/text）可达，认证通过（需要上传视频文件才能进行识别）' });
      }
      return res.json({ success: false, message: `API 返回 HTTP ${response.status}${errText ? ': ' + errText.substring(0, 200) : ''}` });
    }

    const data = await response.json() as any;
    const content = data.result?.text || data.choices?.[0]?.message?.content || '';
    if (useChatEndpoint) {
      return res.json({ success: true, message: `连接成功！${visionModel} 通过 /chat/completions 端点支持视频识别。${content ? '返回：' + content.substring(0, 200) : ''}` });
    }
    return res.json({ success: true, message: `连接成功！${content ? '返回：' + content.substring(0, 200) : ''}` });
  } catch (err) {
    const msg = (err as Error).message;
    if (msg.includes('timeout') || msg.includes('abort')) {
      return res.json({ success: false, message: '请求超时，请检查网络或增加超时时间' });
    }
    return res.json({ success: false, message: '连接失败：' + msg });
  }
});

// --- AI Chat for Product Info Matching ---
app.post('/api/projects/:id/chat-match', (req, res) => {
  const project = db.projects.find(p => p.id === req.params.id);
  if (!project) {
    return res.status(404).json({ error: '项目不存在' });
  }
  const { messages, userMessage } = req.body;
  const conversationHistory = messages || [];

  // 模拟大模型对话：根据用户描述提取产品关键信息
  // 在实际部署中，这里会调用 OpenAI-compatible API（如九天大模型）
  const lowerMsg = (userMessage || '').toLowerCase();

  // 模拟 AI 匹配逻辑
  let matchedFields: Partial<ProductInfoCard> = {};
  let aiReply = '';

  // 基于关键词匹配产品信息卡字段
  if (lowerMsg.includes('椅') || lowerMsg.includes('办公') || lowerMsg.includes('坐')) {
    matchedFields = {
      productName: '智能办公椅 Pro',
      targetUsers: '25-40 岁互联网从业者、长期居家办公人群',
      coreFeatures: '6 点腰部支撑、自适应重力感应后仰、久坐 45 分钟震动提醒',
      useCases: '居家办公、游戏娱乐、长时间编程、线上会议',
    };
    aiReply = '根据您的描述，我已匹配到以下产品关键信息：\n\n**产品名称**：智能办公椅 Pro\n**目标用户**：25-40 岁互联网从业者、长期居家办公人群\n**核心功能**：6 点腰部支撑、自适应重力感应后仰、久坐 45 分钟震动提醒\n**使用场景**：居家办公、游戏娱乐、长时间编程、线上会议\n\n请问还需要补充哪些信息？例如产品的核心痛点、差异化卖点、价格区间等。';
  } else if (lowerMsg.includes('腰') || lowerMsg.includes('痛') || lowerMsg.includes('久坐')) {
    matchedFields = {
      corePainPoints: '久坐导致腰椎颈椎不适、传统办公椅缺乏智能调节、久坐无法自动提醒活动',
    };
    aiReply = '已匹配到核心痛点信息：\n\n**核心痛点**：久坐导致腰椎颈椎不适、传统办公椅缺乏智能调节、久坐无法自动提醒活动\n\n这个痛点很精准！建议进一步补充差异化价值，例如：同价位段唯一支持 APP 数据追踪的自适应重力感应办公椅，6 点腰部支撑优于行业普遍 4 点方案。';
  } else if (lowerMsg.includes('价格') || lowerMsg.includes('售后') || lowerMsg.includes('安装') || lowerMsg.includes('证书')) {
    matchedFields = {
      missingInfo: '价格区间、售后政策、安装教程视频、材质检测证书',
    };
    aiReply = '已识别到缺失信息字段：\n\n**缺失信息**：价格区间、售后政策、安装教程视频、材质检测证书\n\n建议尽快补充这些信息以完善产品信息卡，特别是价格区间和售后政策对消费者决策影响较大。';
  } else if (lowerMsg.includes('差异') || lowerMsg.includes('优势') || lowerMsg.includes('卖点') || lowerMsg.includes('unique')) {
    matchedFields = {
      differentiation: '同价位段唯一支持 APP 数据追踪的自适应重力感应办公椅，6 点腰部支撑优于行业普遍 4 点方案',
    };
    aiReply = '已匹配差异化价值：\n\n**差异化价值**：同价位段唯一支持 APP 数据追踪的自适应重力感应办公椅，6 点腰部支撑优于行业普遍 4 点方案\n\n这个差异化定位很清晰，建议在内容矩阵中重点突出「APP 数据追踪」和「6 点腰部支撑」这两个差异化卖点。';
  } else {
    // 默认回复：综合匹配
    matchedFields = {
      productName: '智能办公椅 Pro',
      targetUsers: '25-40 岁互联网从业者、长期居家办公人群',
      corePainPoints: '久坐导致腰椎颈椎不适、传统办公椅缺乏智能调节',
      coreFeatures: '6 点腰部支撑、自适应重力感应后仰、久坐震动提醒',
      useCases: '居家办公、游戏娱乐、长时间编程',
      differentiation: '同价位段唯一支持 APP 数据追踪的自适应重力感应办公椅',
      evidence: '产品手册功能参数页、用户调研报告满意度评分',
      missingInfo: '价格区间、售后政策、安装教程视频、材质检测证书',
    };
    aiReply = '已根据您的描述综合匹配产品信息卡全部字段：\n\n**产品名称**：智能办公椅 Pro\n**目标用户**：25-40 岁互联网从业者、长期居家办公人群\n**核心痛点**：久坐导致腰椎颈椎不适、传统办公椅缺乏智能调节\n**核心功能**：6 点腰部支撑、自适应重力感应后仰、久坐震动提醒\n**使用场景**：居家办公、游戏娱乐、长时间编程\n**差异化价值**：同价位段唯一支持 APP 数据追踪的自适应重力感应办公椅\n**证据引用**：产品手册功能参数页、用户调研报告满意度评分\n**缺失信息**：价格区间、售后政策、安装教程视频、材质检测证书\n\n可点击下方「应用匹配结果到信息卡」按钮一键填入产品信息卡。';
  }

  // 合并已匹配字段（支持多轮对话累积）
  const existingMatched = conversationHistory.length > 0
    ? conversationHistory.find((m: any) => m.role === 'assistant' && m.matchedFields)
    : null;
  const mergedFields = existingMatched
    ? { ...existingMatched.matchedFields, ...matchedFields }
    : matchedFields;

  res.json({
    reply: aiReply,
    matchedFields: mergedFields,
    conversationHistory: [
      ...conversationHistory,
      { role: 'user', content: userMessage },
      { role: 'assistant', content: aiReply, matchedFields: mergedFields },
    ],
  });
});

// --- Model Providers Module ---
app.get('/api/model-providers', (_req, res) => {
  // 隐藏 apiKey 字段，只显示是否已配置
  const providers = (db.modelProviders || []).map(p => ({
    ...p,
    apiKey: p.apiKey ? '***已配置***' : '',
  }));
  res.json(providers);
});

app.put('/api/model-providers/:id', (req, res) => {
  const provider = db.modelProviders?.find(p => p.id === req.params.id);
  if (!provider) return res.status(404).json({ error: 'Provider 不存在' });

  const { enabled, apiKey, baseUrl, defaultModel, models } = req.body;
  if (typeof enabled === 'boolean') provider.enabled = enabled;
  if (typeof apiKey === 'string') provider.apiKey = apiKey;
  if (typeof baseUrl === 'string') provider.baseUrl = baseUrl;
  if (typeof defaultModel === 'string' && provider.models.includes(defaultModel)) provider.defaultModel = defaultModel;
  if (Array.isArray(models)) provider.models = models;

  saveDatabase(db);
  // 返回时隐藏 apiKey
  res.json({
    ...provider,
    apiKey: provider.apiKey ? '***已配置***' : '',
  });
});

// --- 404 Handler ---
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API 接口不存在' });
});

// --- Error Handler ---
app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('服务器错误:', err.message);
  res.status(500).json({ error: '服务器内部错误', message: err.message });
});

// --- Start Server ---
app.listen(PORT, () => {
  console.log(`[新媒体 AI 工作流] 后端服务已启动`);
  console.log(`  API 地址: http://127.0.0.1:${PORT}`);
  console.log(`  健康检查: http://127.0.0.1:${PORT}/api/health`);
  console.log(`  数据目录: ${DATA_DIR}`);
});
