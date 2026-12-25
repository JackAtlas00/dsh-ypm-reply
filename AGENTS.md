# 哈克回函（ypm-reply）· 工作约定

> v0.3 草稿（2026-12-25，并入第 3、4 轮用户决策；T0 后同步环境事实），待用户确认。读法：先读本文件；接到任务读 `02-施工单.md` 的「本次任务」+ `01-规格.md` 对应章节，不重读整本。
> 产品一句话：把一次不得体的派活，在 DSH 对话框里变成**一句体面、能直接发、能截图的人话**；目标（A–E）与发送场合（群聊/私聊）每次由用户自己选；不是职场厚黑学，不是聊天机器人。
> 命名：中文名「哈克回函」；skill 文件 `.agents/skills/ypm_reply_skill.md`（frontmatter 标识 `ypm-reply-skill`）；插件/仓库 `dsh-ypm-reply`：https://github.com/JackAtlas00/dsh-ypm-reply

## 现在到哪了

- 已有：`01-规格.md` v0.3、`02-施工单.md`、`AGENTS.md` v0.3（均为草稿）。
- **T0 已完成（2026-12-25，A1–A7 PASS）**：flat 探针 skill 可发现/加载；剪贴板文本/图片可读（证据见施工单 §4 / §5.1）。探针已删，`.agents/` 不存在。
- 尚未创建正式 skill/方法卡/脚本/插件。本地 git 已初始化，分支 `t0/env-probe`，PR 见施工单 §6。
- 下一步：等用户评审 T0/PR，指认 T1 方法卡库后再开工（**每完成一个 T 暂停汇报**）。

## 技术栈

| 层 | 选择 | 为什么 |
|---|---|---|
| 主体 | DSH skill：flat 文件 `.agents/skills/ypm_reply_skill.md`（`name: ypm-reply-skill`）+ 资源目录 `.agents/skills/ypm-reply-skill/` | 零构建、按需加载、改话术不碰主流程 |
| 脚本（P1） | Node（用 DSH 自带运行时），纯标准库 | 不装额外依赖 |
| 剪贴板（P1） | PowerShell 5.1 `Get-Clipboard` / WinForms | Windows 自带；T0 已验（`Get-Clipboard -Raw`、WinForms STA `GetImage`） |
| 插件（P2） | DSH 插件（Cordis）`dsh-ypm-reply`，打包 skill | 公开发布用；仓库已建 |
| 模型 | DSH 已配置模型（需支持图片） | 用户无独显，不做本地模型 |

## 命令

| 用途 | 命令 | 状态 |
|---|---|---|
| 看 PowerShell 版本 | `$PSVersionTable.PSVersion` | 已验证（5.1） |
| 看 DSH 版本 | `cordis_inspect` → `platform=host`、`provider=Runtime`、`method=getVersion` | 已验证（0.3.0-rc.5） |
| 用 DSH 自带 Node 跑 .js | 用 `[System.Diagnostics.ProcessStartInfo]` 启动 `$env:DSH_NODE_EXECUTABLE`：`UseShellExecute=$false`，`EnvironmentVariables['ELECTRON_RUN_AS_NODE']='1'`，`Arguments='"' + $jsPath + '"'`，重定向 stdout/stderr，`WaitForExit()` | 已验证（2026-12-25，Node v24.22.3） |
| 读剪贴板（STA） | `powershell.exe -NoProfile -STA -EncodedCommand ...`：`Get-Clipboard -Raw` / WinForms `[System.Windows.Forms.Clipboard]::GetImage()` | 已验证（T0，A4/A5 PASS） |
| 其余 | T1+ 跑通后补；**没跑通的不写** | 待补 |

- 不要用 `& $env:DSH_NODE_EXECUTABLE x.js`：它是 GUI 子系统 exe，PS 不等它结束；脚本在 `-e` 里塞长串会被 PS 5.1 吞引号，写临时 `.js` 再跑。
- PS 5.1 没有 `ProcessStartInfo.ArgumentList`，用 `$s.Arguments = '"' + $path + '"'`。
- 跑脚本、查 skill 目录前先确认 cwd 是工作区 `E:\Testing project\YPM_skill`。

## 目录约定（建成后）

```
YPM_skill/
├─ AGENTS.md / 01-规格.md / 02-施工单.md
├─ .gitignore                  # profile.local.md、*.png、inbox.md
└─ .agents/skills/
   ├─ ypm_reply_skill.md       # 主 skill（flat 文件；frontmatter name: ypm-reply-skill）；≤150 行
   └─ ypm-reply-skill/         # 资源目录（不放 SKILL.md）
      ├─ profile.example.md    # 入库；profile.local.md 运行期由「记我的档」生成，不入库
      ├─ references/           # hacker-media / humphrey-crisis / tone-rules / guardrails / memes / card-index
      │  └─ cases/erp-group.md # 黄金样例；inbox.md 为 P1、不入库
      └─ scripts/              # P1 才建：read_clipboard.ps1、check_reply.mjs
```

- skill 发现（DSH 0.3.0-rc.5，已查 `docs/subsystems/skills.md` 与 `dsh-skill-filesystem` 源码）：项目根 = 最近 `.git` 祖先，无则 cwd；`.agents/skills/` 下 **flat 文件 `<任意名>.md`** 或目录包 `<name>/SKILL.md`，**不递归** `**/SKILL.md`。标识取自 frontmatter `name`（必须 kebab-case），**可≠文件名**：`ypm_reply_skill.md` 里写 `name: ypm-reply-skill` 合法。
- flat skill 的 resourceBase 是 `.agents/skills`，正文/卡片互相引用一律写 `ypm-reply-skill/references/...`（不写裸 `references/...`）。
- 目录只把 `name`+`description` 给模型；正文要调用 `skill(name="ypm-reply-skill")` 才读。改正文/卡片不重启；改名字或描述才会变目录。

## 编码约定（话术也是代码）

- **生成前必选（P0）**：发送场合（群聊/私聊）与目标（A–E）必须由用户自己选；缺任一项 → 只回一条合成短问（「发群聊还是私聊？想怎么处理：A 隐晦点题 / B 礼貌推掉 / C 拖一下 / D 改范围 / E 要资源？」），不出主稿；不设默认、不替用户选、不凭截图猜、不判断对方是否直属。
- 简体中文；主稿 1–2 句、**≤90 字（含标点）**，可复制；短版 ≤40 字；块内无 markdown、emoji、`@`、解释。
- 主稿用「我/我们」，不用「你们」；不攻击人品、不阴阳怪气；不替用户道歉、不替用户答应没确认的事；群聊照顾围观者，私聊可更短。
- 事实只写输入/个人档里有的；制度、时限、职级不明 → 不写进主稿，放【发之前】「需你确认」。
- 方法卡只用编号 H-01…H-08 / M-01 / M-02；卡片必须在 `ypm-reply-skill/references/`，标出处，区分**影视 / 小说 / 转译**；待核的标「待核」。
- 引文短引（单句 ≤40 词/短句）；不整段抄剧本；「四阶段/三选项」核对到集名后才可进卡。
- 输出次序固定：`【可发】` → `【短版】` → `【换挡】` → `【发之前】`（可省）→ 一行 `—— H-xx …` → 彩蛋（仅本条出现触发词时）。
- 【发之前】不写发送场合（生成前已选）；只写需确认的事实/禁忌，0–2 条。
- 彩蛋定死「仅本条点名才出」：触发词只有 `来点彩蛋` 或 `r/ypm`（大小写不敏感；带方括号写成【来点彩蛋】【r/ypm】同样算；只出现「彩蛋」二字不算）；本条出现才在包末加 1 行（≤40 字）；旧说法「来点剧梗」「彩蛋」「r/YesMinister 一下」不再触发；不设档案开关，永不进主稿。
- 个人档字段：称呼、岗位/部门、常见的「对方」、力度、禁用词、禁忌；**不存**目标、发送场合、彩蛋开关。只有用户说「记我的档」才写 `ypm-reply-skill/profile.local.md`，写前展示内容。
- 文件写作用 write/edit 工具；不许用 shell 重定向整文件覆盖（Windows 编码坑）。

## 禁区

1. 四条红线（规格 F-06）：不背刺同事、不转嫁压力、不说空话、不接实现不了的需求；诱导时拒绝那段并给合规替代，不说教。
2. 不自动发送、不读微信、不录屏、不读用户没给的目录；用户没说「记我的档」→ 不写 `profile.local.md`；不改 DSH 配置/profile。
3. 不把真实姓名、公司名、未打码截图存入工作区或 `inbox.md`；不把截图复制入库。
4. 不教撒谎、不伪造规定/时限/职级；「拖」必须是带动作与回音时间的程序性动作。
5. 用户未给出当前 T 的开工指令前不自行动工；每完成一个 T 暂停汇报，等用户指认下一步。用户 2026-12-25 已批准 T0 并授权本地 git/PR 流程。
6. 不删改 `01-规格.md` 已确认的内容；要改，先写进施工单 5.3 让用户拍板。
7. 不把未跑通的命令、未核实的引文或集名写成事实。
8. 不替用户选目标或发送场合；不猜「是否直属」；不把目标 A 写死为默认。

## 已知的坑

| 现象 | 首选做法 | 试过不通的 | 为什么 | 怎么验 |
|---|---|---|---|---|
| 新 skill 没出现在目录 | 放 `.agents/skills/<file>.md`（flat）或 `<name>/SKILL.md`；frontmatter `name` kebab-case | 嵌套子目录、放 `references/` 下、以为文件名带下划线不合法 | 只扫一层；标识取 frontmatter，与文件名无关 | 新开步骤看目录；`skill(name=...)` |
| 加载后看不到正文 | 调用 `skill` 工具 | 等目录刷新 | 目录只有 name+description | 工具结果含正文 `<skill_instructions>` |
| 用 `& $env:DSH_NODE_EXECUTABLE file.js` 报错/提前返回 | 用 `ProcessStartInfo`（见「命令」） | `&` 直接调；`-e "长串"` | GUI 子系统 exe 不被等待；PS 5.1 吞引号 | 退出码 0 + stdout 可见 |
| 输出变 AI 小作文 | 先出 `【可发】`、卡字数、方法只 1 行 | 加更多解释 | 模型默认爱解释 | 手工数字数、看块序 |
| 把小说/转译当剧里原话 | 卡片标版本，不肯定就不引 | — | 影视/小说/转译三者不同 | 回查附录 A 链接 |
| 输出里出现同事名/私聊 | 生成后过 F-06 四条红线 | — | 不背刺是用户硬约束 | 盲读主稿找姓名/私聊词 |
| 写文件乱码 | 用 write/edit 工具 | Set-Content 默认编码 | PS 5.1 默认 ANSI | 读回文件中文正常 |
| 外部读不到 `$env:DSH_INSTALL_DIR\package.json`（app.asar 虚拟路径） | 用 `cordis_inspect` → host/Runtime/getVersion | 外部 `Test-Path` / 读 package.json | asar 是虚拟路径 | 返回 0.3.0-rc.5 |
| 剪贴板是 Chrome 富文本 | 测前快照 UnicodeText + HTML Format，测后用 `DataObject` 恢复并校验 SHA256 | 直接 `Set-Clipboard` 覆盖（会丢原文） | 剪贴板含多种格式 | 恢复后长度/哈希一致 |
| WinForms 剪贴板需 STA | `powershell.exe -NoProfile -STA -EncodedCommand ...` | 未验证 pwsh 工具默认 STA | WinForms 剪贴板 API 依赖 STA | A4/A5 PASS |

### 待确认（只碰过一次或还没试）

- 「四阶段/三选项」的准确集名（T1 核）。
- 已验（T0，见施工单 §4 / §5.1）：flat skill 被发现/加载（`ypm-probe`）；`ELECTRON_RUN_AS_NODE=1` + `$env:DSH_NODE_EXECUTABLE` 取 Node v24.22.3；`Get-Clipboard -Raw` 文本往返；WinForms STA `Clipboard.GetImage()` 64×32 位图；模型可读 ERP 截图。
- 已决（2026-12-25 第 3、4 轮，见规格 §10）：名字、无默认目标、允许「记我的档」、生成前二选一发送场合、彩蛋仅点名；第 4 轮确认前两项，并把彩蛋触发词定为 `来点彩蛋` / `r/ypm`。

## 踩坑记录规则

- 当下记一行到上表，不等到收尾；不确定/只碰过一次的放「待确认」。
- 每行写现象、首选、试过不通的、为什么、怎么验；同一坑重复出现就更新原行，不新增重复行。
- 每完成一个 T，把新验证的环境事实同步到施工单 5.1。

## 与其它文件的关系

- `01-规格.md`：做成什么样（较稳定）；`AGENTS.md`：怎么干活（长期）；`02-施工单.md`：这次做到哪（每 T 重写本次部分）。
- 三者冲突时：用户口头确认 > 规格 > 施工单 > 本文件；**发现冲突先停下来说**。
- 规格改动走施工单 5.3；不同步就不在代码里先实现。

## 自检

1. 生成前是否已拿到用户自己选的发送场合 + 目标？缺两项时是否只问了那一条、没先出草稿？
2. 主稿 ≤90 字、短版 ≤40 字、块序对、彩蛋未出现触发词则 0 次、只有 1 个 `【可发】`？【发之前】没有再问发送场合？
3. 四条红线过了吗？有没有写截图里没有的制度/时限/职级？有没有同事名或私聊内容？
4. 改档是否只在用户说「记我的档」时发生？个人档有没有混入目标/场合/彩蛋字段？
5. 改了哪些文件、有没有越出本 T「只做」？施工单的现状/验收记录对得上磁盘吗？
6. 引用的集名/台词/版本核对了吗？未核的标「待核」了吗？

## 补充

- 先想清楚再动手：不确定就问，最多问 1 个问题；
- 能简单就别复杂：先 Markdown，再脚本，最后才插件；
- 只改该改的内容：一个 T 不顺手重构别的；
- 先定目标再执行：先看验收项，再写东西。
