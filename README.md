# EdgeMind Platform

企业级 AI 应用平台示例：**知识库 RAG + 工作流 Agent + 多模态识别** 三合一，单仓库、单数据库、单套鉴权。

> 面向真实企业场景：多租户隔离、RBAC、异步任务队列、限流降级、评测闭环，而不是一个只跑通 demo 的脚本。

## 能力总览

| 模块 | 能力 |
| --- | --- |
| 知识库 RAG | 文档上传（PDF/Word/TXT）→ 解析 → 切分 → 向量化 → 混合检索（pgvector + 关键词）→ RRF → MMR → LLM 重排 → 带引用问答（SSE 流式）→ 评测集回归 |
| 工作流 Agent | 流程模板持久化、步骤状态机、`FOR UPDATE SKIP LOCKED` 队列驱动、单步超时与重试、人工审批卡点、SSE 进度推送、死信 |
| 多模态识别 | 图片上传到对象存储 → 异步视觉任务 → 结构化结果回写知识库 / 工作流 |
| 平台治理 | JWT（Access 900s / Refresh 7d 轮换）、RBAC（owner > admin > editor > viewer）、多租户隔离、API Key、全量写操作审计、健康检查与指标 |

## 技术栈

- **前端**：React 18 + TypeScript + Vite 5 + Tailwind CSS（深色控制台风格）
- **后端**：NestJS 10 + TypeScript 5.9，Swagger（`/api/docs`）
- **数据**：PostgreSQL 16 + pgvector（HNSW cosine）+ `pg_trgm`；**本地零依赖模式用 [PGlite](https://github.com/electric-sql/pglite)（WASM Postgres）**，同一套 SQL 与迁移
- **模型**：智谱 GLM（chat / vision / embedding）或本地 Ollama，也可 `mock` 兜底；按能力（chat / vision / embed）分别选择 provider
- **任务**：数据库作业表 + 抢占式消费者的轻量队列（无需 Redis）

## 架构

```mermaid
flowchart LR
  subgraph Web["apps/web · React 控制台"]
    UI[知识库 / 工作流 / 多模态 / 系统]
  end

  subgraph API["apps/api · NestJS"]
    AUTH[JWT + RBAC + 多租户]
    KB[知识库模块]
    FLOW[工作流模块]
    VIS[多模态模块]
    QUEUE[任务队列 Worker]
    GW[模型网关<br/>按能力选 provider + 限流/退避]
  end

  subgraph DATA["数据层"]
    PG[(PostgreSQL / PGlite<br/>pgvector + pg_trgm)]
    FS[(对象存储<br/>local / S3)]
  end

  LLM[[GLM / Ollama / Mock]]

  UI -->|REST + SSE| AUTH
  AUTH --> KB & FLOW & VIS
  KB --> QUEUE
  VIS --> QUEUE
  FLOW --> QUEUE
  QUEUE --> GW
  KB --> GW
  VIS --> GW
  GW --> LLM
  KB --> PG
  FLOW --> PG
  VIS --> PG
  VIS --> FS
```

### RAG 检索链路

```
question
  ├─ 向量召回：pgvector 余弦（HNSW）
  ├─ 关键词召回：tsvector / pg_trgm / ILIKE（动态占位符）
  ├─ 融合：RRF (k=60)
  ├─ 去冗余：MMR (λ=0.7)
  ├─ 精排：LLM rerank（失败自动降级回 RRF）
  └─ 生成：SSE 推送 citations → delta → done；上游不可用时降级为抽取式回答（仍带引用）
```

## 目录结构

```
apps/
  api/                 NestJS 后端
    src/auth/          JWT、RBAC、多租户、密码与令牌轮换
    src/kb/            解析、切分、入库、检索、问答、评测
    src/flow/          流程定义、步骤推进、审批、SSE
    src/vision/        上传、异步识别、结果回写
    src/jobs/          任务队列（SKIP LOCKED、退避、死信）
    src/llm/           模型网关（GLM / Ollama / Mock）
    src/db/            双驱动数据库服务 + 迁移 + 种子数据
    scripts/smoke.ts   端到端冒烟（9 步）
  web/                 React 控制台
infra/                 Docker Compose / Dockerfile / nginx（SSE 友好）
docs/PROJECT_PLAN.md   完整方案文档（架构、数据模型、接口、面试提纲）
```

## 快速开始（本地，零外部依赖）

```bash
npm install

# 后端：复制配置后启动（不配 key 会自动使用 mock 模型，也能跑通全流程）
cp apps/api/.env.example apps/api/.env
npm run dev:api        # http://127.0.0.1:8080/api ，Swagger: /api/docs

# 前端
npm run dev:web        # http://localhost:5173
```

首次启动会自动建表、建默认租户、管理员、流程模板与默认评测集：

```
账号：admin@edgemind.local
密码：Admin@12345
```

未配置 `DATABASE_URL` 时使用 PGlite，数据落在 `apps/api/.data/pglite`，无需安装 PostgreSQL。

## 接入真实模型

在 `apps/api/.env` 中按能力选择 provider（可混搭，例如对话走 GLM、向量走本地）：

```dotenv
MODEL_PROVIDER=glm
CHAT_PROVIDER=glm
VISION_PROVIDER=glm
EMBED_PROVIDER=mock        # GLM embedding 额度不足时可先用本地哈希嵌入
GLM_API_KEY=你的密钥
# 或从外部文件读取，避免密钥落盘进仓库
# GLM_ENV_FILE=F:\path\to\.env
MODEL_MIN_INTERVAL_MS=600  # 免费额度下的串行限流间隔
```

模型网关内置：串行限流、429/空响应指数退避（最多 4 次）、失败降级（问答→抽取式回答，重排→RRF），保证上游抖动时接口仍可用。

本地 Ollama 方案把 `MODEL_PROVIDER=ollama`，并配置 `OLLAMA_BASE_URL` / `OLLAMA_CHAT_MODEL` / `OLLAMA_EMBED_MODEL`。

## 关键接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/auth/login` | 登录，返回 access / refresh |
| POST | `/api/kb/documents` | 上传文档（PDF/Word/TXT），异步入库 |
| POST | `/api/kb/search` | 混合检索（RRF / MMR / 重排可配置） |
| POST | `/api/kb/ask` | 问答，`stream=false` 返回 JSON，默认 SSE 流式 |
| POST | `/api/kb/eval/runs` | 跑评测集，输出 hitRate / MRR / citationRate 等 |
| POST | `/api/flow/runs` | 启动工作流实例 |
| GET | `/api/flow/runs/:id/events` | SSE 订阅流程进度 |
| POST | `/api/flow/runs/:id/approve` | 人工审批卡点 |
| POST | `/api/vision/assets` | 上传图片，异步识别 |
| GET | `/api/health` | 健康检查（含当前 provider 与队列状态） |

完整清单见 Swagger：`http://127.0.0.1:8080/api/docs`。

## 验证

```bash
npm run typecheck   # api + web 类型检查
npm run build       # 双端构建
npm run smoke       # 端到端冒烟：登录→入库→检索→问答→评测→工作流审批→视觉回写→审计
```

## Docker（可选）

```bash
cd 到仓库根目录
docker compose -f infra/docker-compose.yml up -d --build
```

compose 内含 PostgreSQL(pgvector) + API + Web(nginx 反代，已关闭缓冲以支持 SSE)。

## 已知限制

- 向量化默认使用本地哈希嵌入（`EMBED_PROVIDER=mock`），检索链路真实但语义精度有限；充值 embedding 额度或接 Ollama 后即可切换。
- 智谱免费模型在高峰期会返回 `429 / 1305`，网关已做限流与降级，演示时建议使用 `glm-4-flash` 这类稳定档位。
- 单实例队列消费者，适合演示与中小规模；水平扩展需改为外部队列（如 Redis / MQ）。
