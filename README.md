# Case Desk · 开源案件管理系统底座

一套面向企业法务与律师团队的**可二次开发案件管理开源底座**（Vue 3 + TypeScript + Express + PostgreSQL）。

> **先说一个核心认知**：案件管理这件事**几乎不存在真正“开箱即用”的通用系统**。每位法务负责人或执业律师都有自己的办案节奏、台账字段、审批习惯和保密边界。本项目并不试图替所有团队做唯一标准答案，而是先把**权限隔离、材料脱敏预览、任务/日程/提醒闭环、扫描件 OCR 归类重命名、企业 AI 接口、S3 云存储和多套部署模板**这些最耗时的底层底座做完整、做扎实，方便你拿回去交给自己的 AI 助手，按团队习惯快速裁剪和重组。

业务设计参考[案齐](https://github.com/bluntvoice/anjuan)，本项目独立实现，采用 **MIT 协议**开源。

> **文档导航**
> - 二开微调、代码地图与安全红线：[交付说明与后续清单.md](./交付说明与后续清单.md)
> - 4 套部署方案对比、Docker 模板、IT 评估单与备份脚本：[deploy/部署方案指南.md](./deploy/部署方案指南.md)
> - 本地验收记录：[验收记录.md](./验收记录.md)

---

## 核心能力一览

- **按案分工与严格权限隔离**：经办人（`worker`，按案担任负责人/执行人）、上层阅览者（`reader`，全局看进度但敏感材料默认仅见编号和申请入口）、管理员（`admin`）三类角色；支持在线改密、成员增改停用、登录限流与操作留痕。
- **办案协作与提醒闭环**：建档、分工、交接、需审/直通双路径任务、庭期与法定/约定外部期限独立管理、去重提醒与 7 类误操作恢复（重开案件、调整/取消任务、撤回提交、撤销办结、删除日程/错传材料/联系人）。
- **电子卷宗与精细授权**：PDF、图片、Word（DOCX）、Excel（XLSX 多工作表冻结）在线转换与预览；按人、按份管理预览权与原件下载权；敏感材料默认脱敏且撤销即时拦截。
- **压缩包与扫描件 OCR 自动归类重命名**：支持导入 `.zip` 压缩包（兼容 Windows `GB18030` 中文文件名）与图片型/乱码扫描件 PDF，自动 OCR 识别并按 `YYYY-MM-DD-案号-文书类型.ext` 重命名、归入 7 类标准案卷目录。
- **企业 AI API 与云存储接口**：内置 OpenAI 兼容协议接口（通义千问 / DeepSeek / 豆包 / 内网 Ollama 等）、独立 OCR 接口与 AWS SigV4 S3 兼容私有对象存储（OSS / COS / MinIO / S3）；无密钥时自动降级本地规则引擎与本地 Tesseract OCR。
- **案情分析与辅助起草**：案件详情「智能助手」页签（仅经办人可见），支持 6 大模块案情分析与 7 类法律文书起草、在线编辑、导出 `.docx` 或一键归档入卷。

---

## 如果你现在用的是公共盘 Excel 台账，可以这样快速重组

很多法务团队和律所原本就是靠公共盘里的一张 Excel 台账管案件。你完全不需要强行适应本项目的默认字段，**把现有 Excel 的表头截图或复制下来，连同本仓库交给你的 AI 助手（Cursor / Codex / Claude Code / Antigravity 等）**，就能按自己的工作习惯重新组合字段、筛选器和页面模块。

可以直接复制以下提示词开始：

```text
请先阅读本仓库的 README.md 和 交付说明与后续清单.md（尤其是代码地图和「按 Excel 表头重组」一节）。
我们团队目前用公共盘里的 Excel 台账管案件，表头字段如下：
【在这里粘贴你的 Excel 第一行表头，并注明哪些字段必填、哪些需要按人过滤、哪些是敏感信息】

请帮我：
1. 对照 shared/types.ts、server/domain.ts、web/Workspace.vue、web/Detail.vue、web/Dialog.vue 给出字段映射与裁剪/新增方案（复用现有字段优先，确实缺的再扩展）；
2. 保留原有的案件事务锁（FOR UPDATE）、权限隔离、敏感材料脱敏和 history 操作留痕约束；
3. 先列出修改清单等我确认，再修改代码并运行 npm run build 验证。
```

更多字段到源码文件的映射细节与注意事项见 [交付说明与后续清单.md](./交付说明与后续清单.md)。

---

## 部署方案总览（方便直接交给 IT 评估）

不同团队的网络和安全要求差异很大——有的只能跑在内网，有的希望外勤/手机随时 HTTPS 访问。仓库已准备多套模板，完整说明与 **《给 IT / 运维同事的一页纸部署评估单》** 见 [deploy/部署方案指南.md](./deploy/部署方案指南.md)。

| 方案 | 部署形态 | 外网 / 手机访问 | 适用场景 | 模板位置 |
| --- | --- | --- | --- | --- |
| **方案一** | 办公室常开 Windows 电脑直接运行（可选加密组网） | 局域网直连；装组网客户端后外勤可访问 | 3~10 人小团队，数据严禁出办公室 | `启动系统.cmd` + [backup-task.ps1](./deploy/scripts/backup-task.ps1) |
| **方案二** | 内网 NAS / 迷你 Linux 主机 Docker Compose + 加密组网 | 连入 WireGuard / Tailscale 后浏览器打开 | 3~15 人，数据留自有 RAID 存储、免备案 | [deploy/lan-nas/](./deploy/lan-nas/docker-compose.yml) + [backup-cron.sh](./deploy/scripts/backup-cron.sh) |
| **方案三** | 单台云服务器 Docker Compose + Caddy 自动 HTTPS | 浏览器打开域名 HTTPS 直连 | 3~20 人经常异地/开庭协同 | [deploy/cloud-https/](./deploy/cloud-https/docker-compose.yml) + [backup-cron.sh](./deploy/scripts/backup-cron.sh) |
| **方案四** | 应用容器 + 云托管 PostgreSQL（RDS）+ S3/OSS 私有桶 | 公网域名 HTTPS 直连，支持容灾扩容 | 20+ 人或多办公室长期运行 | 见部署方案指南第六、八节 |

---

## 快速本地体验（演示模式）

> **仅使用模拟数据。** 正式环境务必设置 `DEMO=false` 并创建独立账号与全新数据目录。

以下命令在 Windows x64 PowerShell 中执行（先安装 Node.js 24 LTS；其他系统需自行提供 PostgreSQL 与 LibreOffice，或直接使用 Docker 模板）：

~~~powershell
Set-Location -LiteralPath '<项目目录>'
npm ci
npm run build
npm start
~~~

启动后打开 `http://127.0.0.1:47821`（Windows 也可直接双击 **启动系统.cmd**）。首次启动自动初始化 PostgreSQL 表结构并写入 7 件模拟案件与 5 个体验账号（登录页底部点击姓名即可切换，手动登录密码为 `demo2026`）：

| 体验人 | 登录名 | 推荐尝试的操作 |
| --- | --- | --- |
| 林知夏 | lin | 管理员/1268 号案负责人：审核任务、处理材料申请、登记庭期、体验团队与设置。 |
| 周明远 | zhou | 在 1268 号案提交办理结果；在 1255 号案担任负责人分派任务。 |
| 陈景和 | chen | 在案件列表核对未参与的案件不可见。 |
| 沈清和 | shen | 上层阅览者：查看全部案件进度，1268 号案已模拟提交查看申请。 |
| 许文静 | xu | 上层阅览者：验证授权给沈清和后，其他阅览者仍看不到敏感原件。 |

> 提示：使用不同浏览器或无痕/独立配置文件可同时扮演多个角色；同一浏览器的普通标签页共享登录会话。

### 推荐演练路径
1. 以林知夏登录，从站内提醒进入材料申请。打开「电子卷宗」，预览目录并切换两张工作表，再点「材料授权」，为沈清和选择「允许在线预览」。
2. 换沈清和查看同一案件核对在线阅读权限；换许文静查看仍只见编号和申请入口。回到负责人账号可额外授予原件下载权。
3. 负责人在「任务」退回证据目录并写明原因；执行人重新提交并审核通过后，进度从 1/2 变为 2/2。庭期、案件期限和结案仍分别办理。
4. 在「日程」登记开庭地点或案件期限依据，在「办理记录」写明沟通结果和下一步；在「智能助手」体验案情分析与文书草稿生成。
5. 可新建一件模拟案件复演完整流程。已结案案件保留资料和授权维护，未办任务仍可提交和审核，未办日程仍可单独办结。

---

## 项目结构

| 位置 | 用途 |
| --- | --- |
| `web/` | Vue 3 工作台、案件详情、日历、表单与预览组件 |
| `shared/types.ts` | 业务类型、计划日与截止日、日历和提醒规则 |
| `server/` | Express 接口、会话、权限、OCR、AI、S3 存储、文件转换与初始化数据 |
| `server/001.sql` | PostgreSQL 幂等表结构与索引 |
| `deploy/` | 4 套部署方案指南、Docker Compose 模板与定时备份脚本 |
| `tools/` | 账号初始化、快照备份与恢复工具 |
| `tests/` | 模拟材料、权限和浏览器联调、重启恢复测试 |
| `.local/`（本地运行生成，不入库） | 默认数据库、随机本地口令、文件原件及预览副本 |
| `backups/`（本地运行生成，不入库） | 备份快照目录 |

---

## 环境配置与初始化独立团队

可复制 `.env.example` 为 `.env` 进行配置：
- `PORT` 默认为 `47821`，`LOCAL_PG_PORT` 默认为 `55437`，`DATA_DIR` 默认为 `.local/data`。
- 若提供 `DATABASE_URL`，系统连接外部 PostgreSQL，不再启停内置实例。请勿让两套环境共用同一材料目录。
- Word 预览需 LibreOffice（Linux Docker 镜像已预置；Windows 可通过 `SOFFICE` 指定 `soffice.com` 路径）。
- 企业 AI、独立 OCR 与 S3 云存储环境变量详见 [deploy/部署方案指南.md](./deploy/部署方案指南.md)。

初始化独立非演示团队时，使用全新数据目录与端口，设置 `DEMO=false`，并通过命令行创建管理员或成员（`worker` / `reader` / `admin`）：

~~~powershell
$env:DEMO='false'
$env:DATA_DIR='.local/team-test'
$env:LOCAL_PG_PORT='55441'
$env:PORT='47822'
$env:ACCOUNT_PASSWORD=Read-Host '请输入至少 12 位的测试口令' -MaskInput
try { npm run account -- admin01 '管理员' admin } finally { Remove-Item Env:ACCOUNT_PASSWORD }
~~~

账号使用随机盐和 `scrypt` 校验口令；不要直接把带体验密码的模拟库切换为非演示模式。开发时后端运行期间可另开终端执行 `npm run dev`（Vite 默认代理到 `47821`）。

---

## 数据结构、备份与恢复

人员和会话保存在独立表中；每个案件及其成员、任务、庭期、日志、授权与操作历史保存在一条 PostgreSQL JSONB 记录内，按案号建立唯一索引并在事务中用 `FOR UPDATE` 加锁更新。

- **备份**：运行 `npm run backup` 会新建时间戳快照（也可 `npm run backup -- backups/before-upgrade`）。备份含口令校验值与材料，**未加密**，请按原件同等保密条件保管。
- **恢复**：在启动新环境 Web 服务**之前**执行恢复（避免自动写入模拟数据），恢复工具会拒绝非空目标环境：

~~~powershell
$env:DATA_DIR='.local/recovered-demo'
$env:LOCAL_PG_PORT='55442'
$env:PORT='47823'
npm run restore -- backups/指定快照目录
npm start
~~~

> 升级前务必停服、备份并在独立空环境验证恢复；不要将旧物理数据库目录直接交给另一 PostgreSQL 主版本。

---

## 测试

```bash
npm run build
npm test
```

`npm test` 会在 `.local/accept-*` 临时目录及独立端口（`55438`、`55439`）启动隔离环境，执行 HTTP 校验、无头 Chrome 3 会话协作联调、重启与空库恢复测试，不会影响已有工作台。不要同时并发运行两套验收。

---

## 致谢与开源协议

- 业务设计参考：[案齐（bluntvoice/anjuan）](https://github.com/bluntvoice/anjuan)
- 开源协议：[MIT License](./LICENSE)
- **安全提醒**：请勿将 `.env`、`.local/`、`backups/` 或任何真实案卷材料提交到公开代码仓库。
