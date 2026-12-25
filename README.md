# 🎁 3D 生日惊喜娃娃机（Birthday Claw 3D）

全栈 TypeScript 移动端 3D 物理抓娃娃机 Web 应用，专为给朋友定制专属生日盲盒礼物设计。基于 Three.js + Rapier 3D 物理引擎与 Express + Node.js 内置 SQLite，支持多用户独立建机、短链与 6 位生日口令分享、礼物实物图上传及完整的保底/库存抽奖策略。

---

## 核心特性

- **3D 物理抓取体验**：Three.js + React Three Fiber + Rapier 3D 刚体物理，支持移动端虚拟摇杆、俯视小地图点按瞄准、键盘操控、独立「摇晃」（1.2 秒冷却）与「补盒」（满盒或奖品耗尽时锁定）、Web Audio 合成音效与 750×1040 PNG 礼物留念卡导出。
- **多用户独立娃娃机**：首页默认机供公开试玩；创作者注册/登录后在「我的娃娃机」工作台创建、编辑、管理、删除名下多台机器，数据与权限按账号隔离，支持可选**访客访问密码**与纯净防剧透模式。
- **移动端极速 3 步建机**：`1 祝福` → `2 礼物` → `3 分享`，进阶玩法与保底参数默认折叠收纳，开箱即用。
- **实物图上传 & 可选 3D 透明橱窗**：前端 Canvas 自动裁切压缩，后端鉴权并校验 MIME 与文件头魔数后持久化至 `data/uploads/`；支持盲盒保密模式或 3D 透明礼盒直显实物图。
- **短链 · 二维码 · 6 位生日口令**：每台机器分配 `/m/<shortId>` 短链、按需生成的二维码 PNG 及 `【#SR8K92#】` 生日口令（可选附带短链）；支持页面粘贴或输满 6 位口令码自动跳转。
- **服务端事务抽奖策略**：支持指定第 N 次必出、前 N 次区间保底、库存限量原子扣减、防重复，以及不限次 / 限定总次数 / 限定每人次数切换。

---

## 技术栈

| 层级 | 选型 |
| --- | --- |
| 前端 | React 19、TypeScript、Vite 5、Zustand、Three.js / R3F / Rapier |
| 后端 | Node.js（>= 22.13）、TypeScript、Express 5 |
| 持久化 | Node.js 内置 `node:sqlite`（`data/claw.db`，WAL 模式，零原生编译依赖）+ 本地图片目录（`data/uploads/`） |
| 测试与校验 | TypeScript、ESLint 10、Vitest 4、Playwright |

---

## 快速开始

前置条件：**Node.js >= 22.13**（推荐 **Node.js 24 LTS**）。

```bash
# 安装依赖
npm install

# 本地开发（两个终端分别启动后端热重载与 Vite 前端）
npm run dev:server
npm run dev

# 生产构建与启动
npm run build
npm start
```

> 本地开发（非 `NODE_ENV=production`）默认初始化体验账号 `demo` / `demo1234`（含 1 台示例机）；生产环境自动禁用并隐藏该入口。

---

## Docker 部署

```bash
docker compose up -d --build
```

- 持久化：宿主机 `./data` 挂载至 `/app/data`，保存 `claw.db` 与 `uploads/`。
- 生产安全：容器默认 `NODE_ENV=production`，自动禁用 Demo 账号。
- 反向代理：将域名反代至容器 `3000` 端口即可，建议将反代 `client_max_body_size` 设为 `5m` 以上以支持礼物图片上传。

---

## 环境变量

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `3000` | 服务监听端口 |
| `NODE_ENV` | `development`（Docker 中为 `production`） | 为 `production` 时默认禁用 Demo 账号 |
| `DATA_DIR` | `./data` | 数据根目录（SQLite 与上传图片） |
| `DB_PATH` | `<DATA_DIR>/claw.db` | SQLite 文件路径 |
| `UPLOADS_DIR` | `<DATA_DIR>/uploads` | 上传图片存储目录 |
| `DISABLE_DEMO_USER` | 未设置 | 设为 `1` 时强制禁用 Demo 账号 |
| `ENABLE_DEMO_USER` | 未设置 | 设为 `1` 时可在生产环境显式启用 Demo 账号 |
| `DEMO_USER_PASSWORD` | `demo1234` | Demo 账号初始化密码 |

---

## 项目结构

```text
.
├── shared/               # 共享 TypeScript 类型、口令解析与抽奖策略引擎
├── server/               # Express + node:sqlite 后端与图片上传服务
├── src/                  # React + Three.js 前端（3D 场景、UI、状态、音效）
├── public/               # 本地 3D 模型与字体静态资源
├── Dockerfile            # 生产多阶段构建
└── docker-compose.yml    # 容器编排配置
```

---

## 常用命令

```bash
npm run check     # TypeScript 类型检查 + ESLint + Vitest 全量测试
npm run build     # 构建前端 (dist/) 与后端 (dist-server/)
npm run test:e2e  # Playwright 端到端测试
```

---

## 开源致谢与许可

- 基于 MIT 开源项目 [neciszhang/claw3d](https://github.com/neciszhang/claw3d) 二次开发与全栈重构。
- 遵循 [MIT License](./LICENSE)。
