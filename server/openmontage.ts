// server/openmontage.ts — OpenMontage 子进程桥接服务层
import { spawn } from 'child_process';
import path from 'path';
import fs from 'fs';
import os from 'os';
import type { OpenMontageConfig } from './types';

const DEFAULT_INSTALL_PATH = path.join(__dirname, '..', '..', 'OpenMontage');
const DEFAULT_PYTHON_PATH = 'python';
const BRIDGE_SCRIPT = 'openmontage_bridge.py';

// ===== 临时文件管理（解决中文 CLI 编码问题）=====
const TEMP_DIR = path.join(os.tmpdir(), 'openmontage-bridge');

function ensureTempDir(): string {
  if (!fs.existsSync(TEMP_DIR)) {
    fs.mkdirSync(TEMP_DIR, { recursive: true });
  } else {
    // 清理 1 小时前的残留临时文件（进程崩溃时可能遗留）
    const now = Date.now();
    try {
      for (const file of fs.readdirSync(TEMP_DIR)) {
        const filePath = path.join(TEMP_DIR, file);
        const stat = fs.statSync(filePath);
        if (now - stat.mtimeMs > 3600000) fs.unlinkSync(filePath);
      }
    } catch { /* 忽略清理失败 */ }
  }
  return TEMP_DIR;
}

function writeInputFile(data: Record<string, unknown>): string {
  const tempDir = ensureTempDir();
  const tempFile = path.join(tempDir, `input-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`);
  fs.writeFileSync(tempFile, JSON.stringify(data, null, 2), 'utf-8');
  return tempFile;
}

function cleanupInputFile(filePath: string): void {
  try {
    if (filePath && fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch { /* 忽略清理失败 */ }
}

// ===== FFmpeg 路径发现（解决子进程 PATH 缺失问题）=====
function findFfmpegPath(): string {
  // 1. 环境变量
  const envFfmpeg = process.env.OPENMONTAGE_FFMPEG_PATH;
  if (envFfmpeg && fs.existsSync(envFfmpeg)) return envFfmpeg;
  // 2. TRAE 安装目录
  const traeBin = path.join(process.env.LOCALAPPDATA || '', 'Programs', 'TRAE SOLO CN', 'resources', 'app', 'bin');
  const ffmpegExe = path.join(traeBin, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
  if (fs.existsSync(ffmpegExe)) return ffmpegExe;
  // 3. 依赖系统 PATH
  return 'ffmpeg';
}

/** 九天图片 API 配置（通过环境变量注入到 Python 子进程） */
export interface JiutianImageConfig {
  apiUrl?: string;
  apiKey?: string;
  model?: string;
}

function buildSpawnEnv(imageConfig?: JiutianImageConfig): NodeJS.ProcessEnv {
  const ffmpegPath = findFfmpegPath();
  const ffmpegDir = path.dirname(ffmpegPath);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: ffmpegDir + path.delimiter + (process.env.PATH || ''),
    OPENMONTAGE_FFMPEG_PATH: ffmpegPath,
  };
  // 注入九天图片 API 配置
  if (imageConfig?.apiUrl) env.JIUTIAN_IMAGE_API_URL = imageConfig.apiUrl;
  if (imageConfig?.apiKey) env.JIUTIAN_IMAGE_API_KEY = imageConfig.apiKey;
  if (imageConfig?.model) env.JIUTIAN_IMAGE_MODEL = imageConfig.model;
  return env;
}

export interface PreflightResult {
  success: boolean;
  zero_key_mode: boolean;
  composition_runtimes: Record<string, boolean>;
  capabilities: Array<Record<string, unknown>>;
  setup_offers: Array<Record<string, unknown>>;
  runtime_warnings: string[];
  total_tools: number;
  available_tools: number;
}

export interface ImageGenResult {
  success: boolean;
  output: string;
  provider: string;
  cost_usd: number;
  duration_seconds: number;
  degraded: boolean;
  reason?: string;
  error?: string;
  data?: Record<string, unknown>;
}

export interface VideoPipelineProgress {
  type: 'progress' | 'final';
  stage?: string;
  status?: string;
  message?: string;
  artifacts?: string[];
  success?: boolean;
  output?: string;
  render_runtime?: string;
  cost_usd?: number;
  zero_key?: boolean;
  scenes_count?: number;
  error?: string;
}

function getOmDir(config: OpenMontageConfig): string {
  return config.installPath || DEFAULT_INSTALL_PATH;
}

function getPythonPath(config: OpenMontageConfig): string {
  return config.pythonPath || DEFAULT_PYTHON_PATH;
}

/**
 * 运行 preflight 命令，获取 OpenMontage 能力清单
 */
export function runPreflight(config: OpenMontageConfig): Promise<PreflightResult> {
  return new Promise((resolve, reject) => {
    const pythonPath = getPythonPath(config);
    const omDir = getOmDir(config);

    // 使用 shell:true 但用相对脚本名避免路径空格问题（cwd 已设为 OM 目录）
    const proc = spawn(pythonPath, [BRIDGE_SCRIPT, 'preflight'], {
      cwd: omDir,
      shell: true,
      windowsHide: true,
      env: buildSpawnEnv(),
    });

    let stdout = '';
    let stderr = '';

    proc.stdout.on('data', (data: Buffer) => {
      stdout += data.toString('utf-8');
    });
    proc.stderr.on('data', (data: Buffer) => {
      stderr += data.toString('utf-8');
    });

    const timeout = setTimeout(() => {
      proc.kill();
      reject(new Error('Preflight 超时'));
    }, 120000); // 工具发现可能需要 60-90 秒

    proc.on('close', (code: number | null) => {
      clearTimeout(timeout);
      if (code === 0 && stdout.trim()) {
        try {
          const result = JSON.parse(stdout.trim().split('\n').pop()!);
          resolve(result as PreflightResult);
        } catch (e) {
          reject(new Error('解析 preflight 输出失败: ' + stdout.substring(0, 200)));
        }
      } else {
        reject(new Error(`Preflight 失败 (exit ${code}): ${stderr.substring(0, 200)}`));
      }
    });

    proc.on('error', (err: Error) => {
      clearTimeout(timeout);
      reject(new Error('启动 preflight 失败: ' + err.message));
    });
  });
}

/**
 * 通过 OpenMontage 生成图片
 */
export function generateImage(
  config: OpenMontageConfig,
  prompt: string,
  outputPath: string,
  options: { width?: number; height?: number; timeoutMs?: number; imageConfig?: JiutianImageConfig } = {}
): Promise<ImageGenResult> {
  return new Promise((resolve, reject) => {
    const pythonPath = getPythonPath(config);
    const omDir = getOmDir(config);
    const timeoutMs = options.timeoutMs || 120000;

    // 将参数写入临时 JSON 文件，避免中文 CLI 编码问题
    const inputFile = writeInputFile({
      prompt,
      output: outputPath,
      width: options.width || 1024,
      height: options.height || 1024,
      preferred_provider: 'auto',
    });

    const args = [
      BRIDGE_SCRIPT, 'image-gen',
      '--input-file', inputFile,
    ];

    const proc = spawn(pythonPath, args, {
      cwd: omDir,
      shell: true,
      windowsHide: true,
      env: buildSpawnEnv(options.imageConfig),
    });

    let stdout = '';
    let stderr = '';

    proc.stdout.on('data', (data: Buffer) => {
      stdout += data.toString('utf-8');
    });
    proc.stderr.on('data', (data: Buffer) => {
      stderr += data.toString('utf-8');
    });

    const timeout = setTimeout(() => {
      proc.kill();
      reject(new Error('图片生成超时'));
    }, timeoutMs);

    proc.on('close', (code: number | null) => {
      clearTimeout(timeout);
      cleanupInputFile(inputFile);
      if (stdout.trim()) {
        try {
          const lastLine = stdout.trim().split('\n').pop()!;
          const result = JSON.parse(lastLine);
          resolve(result as ImageGenResult);
        } catch (e) {
          reject(new Error('解析图片生成输出失败: ' + stdout.substring(0, 200)));
        }
      } else {
        reject(new Error(`图片生成失败 (exit ${code}): ${stderr.substring(0, 200)}`));
      }
    });

    proc.on('error', (err: Error) => {
      clearTimeout(timeout);
      cleanupInputFile(inputFile);
      reject(new Error('启动图片生成失败: ' + err.message));
    });
  });
}

/**
 * 运行视频生产管线，通过回调实时返回进度
 */
export function runVideoPipeline(
  config: OpenMontageConfig,
  brief: string,
  outputDir: string,
  options: {
    pipeline?: string;
    duration?: number;
    style?: string;
    llmBaseUrl?: string;
    llmApiKey?: string;
    llmModel?: string;
    imageConfig?: JiutianImageConfig;
    onProgress?: (progress: VideoPipelineProgress) => void;
  } = {}
): Promise<VideoPipelineProgress> {
  return new Promise((resolve, reject) => {
    const pythonPath = getPythonPath(config);
    const omDir = getOmDir(config);

    // 将所有参数（含中文）写入临时 JSON 文件，避免 CLI 编码问题
    const inputFile = writeInputFile({
      brief,
      output_dir: outputDir,
      pipeline: options.pipeline || 'animated-explainer',
      duration: options.duration || 30,
      style: options.style || '',
      llm_base_url: options.llmBaseUrl || '',
      llm_api_key: options.llmApiKey || '',
      llm_model: options.llmModel || '',
    });

    const args = [
      BRIDGE_SCRIPT, 'video-pipeline',
      '--input-file', inputFile,
    ];

    const proc = spawn(pythonPath, args, {
      cwd: omDir,
      shell: true,
      windowsHide: true,
      env: buildSpawnEnv(options.imageConfig),
    });

    let stdoutBuffer = '';
    let stderr = '';
    let finalResult: VideoPipelineProgress | null = null;

    proc.stdout.on('data', (data: Buffer) => {
      stdoutBuffer += data.toString('utf-8');
      // 逐行解析 JSON 进度
      const lines = stdoutBuffer.split('\n');
      stdoutBuffer = lines.pop() || ''; // 保留最后不完整的行
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const parsed = JSON.parse(trimmed) as VideoPipelineProgress;
          if (parsed.type === 'final') {
            finalResult = parsed;
          }
          if (options.onProgress) {
            options.onProgress(parsed);
          }
        } catch {
          // 忽略非 JSON 行
        }
      }
    });

    proc.stderr.on('data', (data: Buffer) => {
      stderr += data.toString('utf-8');
    });

    const timeout = setTimeout(() => {
      proc.kill();
      reject(new Error('视频生产超时'));
    }, 600000); // 10 分钟超时

    proc.on('close', (code: number | null) => {
      clearTimeout(timeout);
      cleanupInputFile(inputFile);
      // 处理 buffer 中剩余的行
      const trimmed = stdoutBuffer.trim();
      if (trimmed) {
        try {
          const parsed = JSON.parse(trimmed) as VideoPipelineProgress;
          if (parsed.type === 'final') {
            finalResult = parsed;
          }
          if (options.onProgress) {
            options.onProgress(parsed);
          }
        } catch {
          // 忽略
        }
      }

      if (finalResult) {
        resolve(finalResult);
      } else if (code === 0) {
        resolve({ type: 'final', success: true, output: '', error: 'No final result received' });
      } else {
        reject(new Error(`视频生产失败 (exit ${code}): ${stderr.substring(0, 300)}`));
      }
    });

    proc.on('error', (err: Error) => {
      clearTimeout(timeout);
      cleanupInputFile(inputFile);
      reject(new Error('启动视频生产失败: ' + err.message));
    });
  });
}

/**
 * 获取默认 OpenMontage 配置
 */
export function getDefaultConfig(): OpenMontageConfig {
  return {
    installPath: DEFAULT_INSTALL_PATH,
    pythonPath: DEFAULT_PYTHON_PATH,
    zeroKeyMode: true,
    defaultPipeline: 'animated-explainer',
  };
}
