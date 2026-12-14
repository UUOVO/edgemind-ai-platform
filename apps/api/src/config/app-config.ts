import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

export const APP_CONFIG = Symbol('APP_CONFIG')

/** 轻量 .env 加载：不引入额外依赖，cwd 与仓库根目录都会尝试 */
function loadEnvFiles(): void {
  const candidates = ['.env', '../.env', '../../.env'].map((file) => resolve(process.cwd(), file))
  for (const file of candidates) {
    if (!existsSync(file)) continue
    for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
      const matched = line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
      if (!matched) continue
      const [, key, rawValue] = matched
      if (process.env[key] !== undefined) continue
      process.env[key] = rawValue.replace(/^['"]|['"]$/g, '').trim()
    }
  }
}

loadEnvFiles()

export type ModelProvider = 'glm' | 'ollama' | 'mock'

export interface AppConfig {
  env: string
  port: number
  version: string
  embedDim: number
  provider: ModelProvider
  /** 按能力选择的 provider：允许"对话走 GLM、向量走本地"这类混合部署 */
  providers: { chat: ModelProvider; vision: ModelProvider; embed: ModelProvider }
  glm: {
    apiKey: string
    baseUrl: string
    chatModel: string
    visionModel: string
    embedModel: string
  }
  ollama: {
    baseUrl: string
    chatModel: string
    visionModel: string
    embedModel: string
  }
  jwt: {
    secret: string
    accessTtlSeconds: number
    refreshTtlSeconds: number
  }
  database: {
    url?: string
    pgliteDir: string
  }
  storage: {
    driver: 'local' | 's3'
    localDir: string
    bucket?: string
    endpoint?: string
    region?: string
    accessKeyId?: string
    secretAccessKey?: string
  }
  worker: {
    enabled: boolean
    pollIntervalMs: number
    concurrency: number
  }
  /** 上游模型调用最小间隔（毫秒），防止免费额度触发 1302 速率限制 */
  modelMinIntervalMs: number
  uploadMaxBytes: number
  seed: {
    orgName: string
    orgSlug: string
    adminEmail: string
    adminPassword: string
  }
}

/** 从外部 .env 文件读取密钥，避免把密钥复制进仓库 */
function readKeyFromEnvFile(filePath: string | undefined): string | undefined {
  if (!filePath) return undefined
  const target = resolve(filePath)
  if (!existsSync(target)) return undefined
  const content = readFileSync(target, 'utf8')
  for (const line of content.split(/\r?\n/)) {
    const matched = line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (!matched) continue
    const [, key, rawValue] = matched
    if (key !== 'GLM_API_KEY' && key !== 'ZHIPU_API_KEY') continue
    return rawValue.replace(/^['"]|['"]$/g, '').trim() || undefined
  }
  return undefined
}

function num(value: string | undefined, fallback: number): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

function pickProvider(value: string | undefined, hasKey: boolean): ModelProvider {
  const normalized = (value ?? '').toLowerCase()
  if (normalized === 'glm' || normalized === 'ollama' || normalized === 'mock') {
    return normalized as ModelProvider
  }
  return hasKey ? 'glm' : 'mock'
}

export function loadConfig(): AppConfig {
  const apiKey =
    process.env.GLM_API_KEY ||
    process.env.ZHIPU_API_KEY ||
    readKeyFromEnvFile(process.env.GLM_ENV_FILE) ||
    ''

  const provider = pickProvider(process.env.MODEL_PROVIDER, Boolean(apiKey))
  const pickCapability = (value: string | undefined, fallback: ModelProvider): ModelProvider => {
    const normalized = (value ?? '').toLowerCase()
    if (normalized === 'glm' || normalized === 'ollama') return Boolean(apiKey) || normalized === 'ollama' ? normalized : 'mock'
    if (normalized === 'mock') return 'mock'
    return fallback
  }

  return {
    env: process.env.NODE_ENV ?? 'development',
    port: num(process.env.PORT, 8080),
    version: '2.0.0',
    embedDim: num(process.env.EMBED_DIM, 1024),
    provider,
    providers: {
      chat: pickCapability(process.env.CHAT_PROVIDER, provider),
      vision: pickCapability(process.env.VISION_PROVIDER, provider),
      embed: pickCapability(process.env.EMBED_PROVIDER, provider)
    },
    glm: {
      apiKey: provider === 'glm' ? apiKey : '',
      baseUrl: process.env.GLM_BASE_URL ?? 'https://open.bigmodel.cn/api/paas/v4',
      chatModel: process.env.CHAT_MODEL ?? 'glm-4.7-flash',
      visionModel: process.env.VISION_MODEL ?? 'glm-4.6v-flash',
      embedModel: process.env.EMBED_MODEL ?? 'embedding-3'
    },
    ollama: {
      baseUrl: process.env.OLLAMA_BASE_URL ?? 'http://127.0.0.1:11434/v1',
      chatModel: process.env.OLLAMA_CHAT_MODEL ?? 'qwen2.5:7b',
      visionModel: process.env.OLLAMA_VISION_MODEL ?? 'qwen2.5vl:7b',
      embedModel: process.env.OLLAMA_EMBED_MODEL ?? 'nomic-embed-text'
    },
    jwt: {
      secret: process.env.JWT_SECRET ?? 'edgemind-dev-secret-change-me',
      accessTtlSeconds: num(process.env.JWT_ACCESS_TTL, 900),
      refreshTtlSeconds: num(process.env.JWT_REFRESH_TTL, 604800)
    },
    database: {
      url: process.env.DATABASE_URL,
      pgliteDir: process.env.PGLITE_DIR ?? resolve(process.cwd(), '.data/pglite')
    },
    storage: {
      driver: (process.env.STORAGE_DRIVER as 'local' | 's3') ?? 'local',
      localDir: process.env.STORAGE_DIR ?? resolve(process.cwd(), '.data/files'),
      bucket: process.env.S3_BUCKET,
      endpoint: process.env.S3_ENDPOINT,
      region: process.env.S3_REGION ?? 'us-east-1',
      accessKeyId: process.env.S3_ACCESS_KEY_ID,
      secretAccessKey: process.env.S3_SECRET_ACCESS_KEY
    },
    worker: {
      enabled: process.env.WORKER_ENABLED !== 'false',
      pollIntervalMs: num(process.env.WORKER_POLL_MS, 400),
      concurrency: num(process.env.WORKER_CONCURRENCY, 2)
    },
    modelMinIntervalMs: num(process.env.MODEL_MIN_INTERVAL_MS, 350),
    uploadMaxBytes: num(process.env.UPLOAD_MAX_BYTES, 40 * 1024 * 1024),
    seed: {
      orgName: process.env.SEED_ORG_NAME ?? 'EdgeMind 演示企业',
      orgSlug: process.env.SEED_ORG_SLUG ?? 'edgemind',
      adminEmail: process.env.SEED_ADMIN_EMAIL ?? 'admin@edgemind.local',
      adminPassword: process.env.SEED_ADMIN_PASSWORD ?? 'Admin@12345'
    }
  }
}
