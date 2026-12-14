# EdgeMind · 企业级 AI 应用平台（项目规划 v2）

> 一个仓库、一套服务，覆盖「知识库 RAG」「工作流 Agent」「多模态识别」三条能力主线。
> 技术栈：React 18 + Vite（前端）｜NestJS 10 + TypeScript（后端）｜PostgreSQL 16 + pgvector（数据）｜对象存储（本地 / S3 / MinIO）。
> 定位：真实企业架构，而不是边缘函数的降级演示。

---

## 1. 为什么重构

v1 受限于边缘平台（无后端进程、无数据库、无对象存储、CPU 200ms），把解析、向量、状态机全部下沉到浏览器。它能证明"在约束下能跑"，但不符合企业级诉求：

| 能力 | v1（边缘/浏览器） | v2（服务端架构） |
| --- | --- | --- |
| RAG 入库 | 浏览器解析 + IndexedDB | 服务端解析流水线 + 异步任务 + 对象存储 |
| 向量检索 | Float32Array 全量扫描 | pgvector + HNSW 索引，SQL 内完成 Top-K |
| 检索融合 | 客户端手写 BM25 | pgvector 余弦 + `tsvector`/trigram 关键词，RRF 融合 |
| 工作流 | 浏览器状态机 + KV 检查点 | 状态机落库，队列消费，跨进程可恢复 |
| 权限 | 无 | JWT + RBAC + 多租户隔离 + API Key |
| 审计 | 无 | 全量操作审计表 + 管理端查询 |
| 可靠性 | 刷新即丢 | 任务重试/死信、步骤幂等、SSE 进度 |
| 部署 | EdgeOne 静态 + 函数 | Docker Compose（Postgres + MinIO + API + Web） |

---

## 2. 总体架构

```
浏览器 React (Vite)
   │  JWT / REST / SSE
   ▼
Nginx ──► NestJS API（鉴权、知识库、工作流、多模态、评测、审计）
              │
     ┌────────┼───────────────┬────────────────┐
     ▼        ▼               ▼                ▼
PostgreSQL 16  Job Queue   对象存储        模型网关
+ pgvector    (SKIP LOCKED) 本地/S3/MinIO   GLM / Ollama / Mock
+ tsvector    Worker 进程内消费
```

关键设计：

- **单库多能**：关系数据、向量（`vector(1024)` + HNSW）、全文（`tsvector` + `pg_trgm`）都在 PostgreSQL，事务一致、运维简单。
- **不引入 Redis**：任务队列用 `jobs` 表 + `FOR UPDATE SKIP LOCKED` 抢占，天然支持多进程消费与失败重试，减少一套中间件。
- **本地零依赖**：未配置 `DATABASE_URL` 时自动使用 PGlite（WASM PostgreSQL 16 + pgvector），同一套 SQL 与迁移，开发机不需要 Docker。
- **模型可切换**：`MODEL_PROVIDER=glm|ollama|mock`，并支持按能力覆盖（`CHAT_PROVIDER` / `VISION_PROVIDER` / `EMBED_PROVIDER`），例如"对话走 GLM、向量走本地"；密钥只在服务端，无密钥时 Mock 仍可跑通全链路与评测。
- **上游限流防护**：模型调用串行化 + 最小间隔（`MODEL_MIN_INTERVAL_MS`），429 指数退避重试；重试仍失败时问答降级为抽取式回答（保留引用），重排降级为 RRF 排序。
- **SSE 而非轮询前端**：问答与工作流进度都走 SSE；工作流进度基于数据库 `rev` 版本号推送，多实例部署同样可用。

---

## 3. 数据模型（要点）

| 表 | 作用 |
| --- | --- |
| `orgs` / `users` / `memberships` | 多租户与成员角色（owner/admin/editor/viewer） |
| `refresh_tokens` / `api_keys` | 刷新令牌轮换、服务间 API Key |
| `audit_logs` | 操作审计（谁、在哪个租户、做了什么、耗时、结果） |
| `documents` / `chunks` / `embeddings` | 文档、切块（含页码/全文索引）、向量（HNSW） |
| `jobs` | 异步任务（文档入库、视觉识别、工作流推进） |
| `workflow_definitions` / `workflow_runs` / `workflow_steps` / `approvals` | 流程定义、运行、步骤状态、人工决策 |
| `eval_datasets` / `eval_runs` / `eval_results` | 评测集、评测运行、逐条指标 |
| `vision_assets` | 图片资产与识别结果 |

所有业务表带 `org_id`，仓储层查询强制租户条件；跨租户访问在 SQL 层被隔离。

---

## 4. 模块与流程

### 4.1 知识库（RAG 全流程）

`上传 → 对象存储 → jobs 入队 → 解析（PDF/DOCX/TXT/MD）→ 切分（480/80）→ 分批向量化（16/批）→ chunks+embeddings 落库 → ready`

- 解析：`unpdf` 逐页提取保留页码，`mammoth` 处理 DOCX，文本直读；DOCX/文本按单页处理。
- 切分：段落 → 句子 → 字符兜底，块间 80 字重叠；每块冗余页码，支持引用回跳。
- 入库：`kb.ingest` 任务幂等（先删旧 chunks 再写入），进度写回 `documents.progress/stage`，前端轮询展示。
- 检索：查询向量 + 关键词（`tsvector` / trigram / ILIKE 组合）双路召回 → **RRF** 融合 → 可选 **MMR** 去冗余 → 可选 **LLM 重排**。
- 问答：上下文按 `[n] 文档名 · 第N页` 注入，要求只依据资料、必须给引用；SSE 流式输出 + 引用事件。
- 评测：黄金集（问题/期望文档/期望关键词），指标 `hitRate`、`MRR`、关键词覆盖、引用命中率、回答覆盖、LLM 裁判、平均时延；每次运行落库，可回归对比。

### 4.2 工作流 Agent

```
queued → running → waiting_human → running → succeeded
                 ↘ retrying（指数退避）→ failed（死信，可重跑）
```

- 定义：模板以 JSON 存 `workflow_definitions`，支持 `{{input.topic}}`、`{{knowledge}}` 占位符解析。
- 执行：`flow.tick` 任务消费，逐步骤推进，单步独立事务；单任务 20s 预算，超时自动重新入队，避免长时间占用 worker。
- 可靠性：`timeout_ms`（AbortController）+ `max_attempts`（指数退避）+ 失败进 `dead_letter`，支持单步重跑。
- 人工卡点：步骤进入 `waiting_human`，审批接口写入 `approvals` 与步骤 `approval` 字段，再入队续跑。
- 可观测：`logs` 记录每步开始/重试/失败，SSE 按 `rev` 推送快照。
- 内置模板：合同审阅、票据报销、知识库周报；工具注册表：`kb.search`、`llm.generate`、`vision.extract`、`report.compose`、`kb.ingest`。

### 4.3 多模态

- 图片上传到对象存储 → `vision.extract` 任务 → 视觉模型（GLM-4.6V / Ollama 视觉 / Mock）。
- 结果（文本 + 结构化 JSON）落 `vision_assets`，前端轮询状态。
- 回写：①生成知识库文档（`source=vision`）进入检索；②直接发起"票据报销"工作流，实现模块联动。

---

## 5. 安全与治理

| 能力 | 实现 |
| --- | --- |
| 认证 | JWT Access（15min）+ Refresh（7d，轮换并撤销旧令牌） |
| 授权 | `@Roles()` 元数据 + 全局 `RolesGuard`，角色等级 owner > admin > editor > viewer |
| 租户隔离 | token 携带 `orgId`，所有 SQL 强制 `org_id` 条件；切换租户需重新签发令牌 |
| 服务调用 | `x-api-key`（哈希存储，支持吊销与最后使用时间） |
| 审计 | 全局拦截器记录所有写操作：操作者、资源、状态码、IP、耗时 |
| 密钥管理 | 密钥仅存服务端环境变量；支持 `GLM_ENV_FILE` 指向外部 .env，不复制进仓库 |
| 文件安全 | 对象存储键随机化，原图通过鉴权代理读取，不暴露存储地址 |

---

## 6. 可观测与可靠性

- `GET /api/health`：数据库驱动、模型 provider、队列堆积、存储类型、版本。
- `GET /api/system/metrics`（admin）：文档/块/向量/流程/成员/审计计数 + 队列状态。
- 结构化日志（Nest Logger）+ 任务失败告警日志。
- 任务级重试与死信；步骤级幂等（重跑前清理旧数据）。
- 优雅停机：等待在途任务结束（5s 上限）。

---

## 7. 目录结构

```
apps/
  api/                      NestJS 服务
    src/
      auth/                 登录、刷新、RBAC 守卫、API Key
      audit/                审计服务与全局拦截器
      db/                   DatabaseService（pg / PGlite）、迁移、种子
      jobs/                 SKIP LOCKED 任务队列与消费者
      kb/                   解析/切分/入库/检索/问答/评测
      flow/                 模板、状态机、工具注册表、SSE
      vision/               图片资产与识别任务
      system/               health / config / metrics / overview
      users/                成员与角色管理
      llm/                  GLM / Ollama / Mock 模型网关
      storage/              本地 / S3 / MinIO 对象存储
  web/                      React 前端（登录、总览、知识库、工作流、多模态、设置）
infra/
  docker-compose.yml        Postgres(pgvector) + MinIO + API + Web
  Dockerfile.api / Dockerfile.web / nginx.conf
docs/PROJECT_PLAN.md
```

---

## 8. 接口一览

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/auth/register` / `login` / `refresh` / `logout` | 账号体系 |
| GET | `/api/auth/me` | 当前用户与租户列表 |
| POST | `/api/auth/switch-org` | 切换租户并重签令牌 |
| GET/POST | `/api/users` | 成员列表 / 添加成员（admin） |
| POST | `/api/kb/documents` | 上传文档（multipart，异步入库） |
| POST | `/api/kb/documents/text` / `samples` | 文本入库 / 载入示例 |
| GET | `/api/kb/documents` / `:id` / `:id/chunks` | 文档与切块 |
| POST | `/api/kb/documents/:id/reindex` | 重建索引 |
| POST | `/api/kb/search` | 混合检索（可重排/MMR） |
| POST | `/api/kb/ask` | 问答（SSE 或 JSON） |
| GET/POST | `/api/kb/eval/datasets` / `runs` | 评测集与评测运行 |
| GET | `/api/flow/templates` / `runs` / `runs/:id` | 模板与运行详情 |
| POST | `/api/flow/runs` | 发起流程 |
| GET | `/api/flow/runs/:id/events` | SSE 进度推送 |
| POST | `/api/flow/runs/:id/approve` / `cancel` | 人工审批 / 取消 |
| POST | `/api/flow/runs/:id/steps/:key/retry` | 单步重跑 |
| POST | `/api/vision/assets` | 上传图片并发起识别 |
| POST | `/api/vision/assets/:id/writeback` | 回写知识库或发起流程 |
| GET | `/api/health` / `/api/system/overview` / `metrics` | 健康与运营指标 |
| GET | `/api/audit/logs` | 审计流水（admin） |

Swagger：`http://127.0.0.1:8080/api/docs`

---

## 9. 运行方式

**本地（零依赖）**

```bash
npm install
npm run dev:api      # 默认 PGlite，自动迁移 + 种子数据
npm run dev:web      # http://127.0.0.1:5173
```

默认账号：`admin@edgemind.local / Admin@12345`（可用 `SEED_ADMIN_*` 覆盖）。

**Docker Compose（生产形态）**

```bash
copy apps/api/.env.example .env   # 填 GLM_API_KEY 等
docker compose -f infra/docker-compose.yml up -d --build
# Web: http://127.0.0.1:3000   API: http://127.0.0.1:8080
```

**端到端自检**

```bash
npm run smoke   # 登录 → 入库 → 检索 → 问答 → 评测 → 工作流审批 → 多模态回写
```

---

## 10. 面试讲解提纲

1. **业务**：一个平台三种能力，知识库供料、工作流编排、多模态补入口，数据闭环（视觉结果回写知识库、知识库驱动流程）。
2. **架构取舍**：为什么用 PostgreSQL 一把梭（向量+全文+关系）、为什么用 `SKIP LOCKED` 任务队列代替 Redis、为什么本地用 PGlite 而线上用真实 PG。
3. **检索质量**：RRF 融合解决异构分数不可比、MMR 解决冗余、LLM 重排兜底降级、引用可追溯。
4. **可靠性**：任务幂等、指数退避、死信重跑、人工卡点、SSE 版本推送、跨进程恢复。
5. **治理**：多租户 SQL 隔离、RBAC 分级、审计留痕、Refresh Token 轮换、API Key 哈希。
6. **可度量**：Hit@K、MRR、关键词覆盖、引用命中率、端到端时延，全部有评测页可复现。
