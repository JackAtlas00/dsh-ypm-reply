# 哈克回函（ypm-reply）· 工作约定

> v0.19（2026-12-26；规格 v0.7；T0–T8 完成，T8 已提交 PR #3。T8：`dsh-ypm-reply` v0.1.0 插件 + 对话浮窗 + 封装 skill + 测试 101/101 + OCR 21 轮闭环（最终 0 finding）+ 干净 profile 安装/卸载 E2E；用户更正「T8 可 git commit」并要求提交 PR。此前 T0–T7 + OCR 闭环成果见施工单 §10 / §11）。读法：先读本文件；接到任务读 `02-施工单.md` 的「本次任务」+ `01-规格.md` 对应章节，不重读整本。
> 产品一句话：把一次不得体的派活，在 DSH 对话框里变成**一句体面、能直接发、能截图的人话**；目标（A–E）与发送场合（群聊/私聊）每次由用户自己选；不是职场厚黑学，不是聊天机器人。命名：中文名「哈克回函」；skill 文件 `.agents/skills/ypm_reply_skill.md`（frontmatter 标识 `ypm-reply-skill`）；插件/仓库 `dsh-ypm-reply`：https://github.com/JackAtlas00/dsh-ypm-reply

## 现在到哪了

- 已有：`01-规格.md` v0.7 定稿、`02-施工单.md`、`AGENTS.md` v0.19；`dsh-ypm-reply` v0.1.0（T8，见施工单 §11）；T1 方法卡库三文件（`hacker-media.md`、`humphrey-crisis.md`、`card-index.md`）；**T2 主 skill** `.agents/skills/ypm_reply_skill.md`（150 行；§0 读取协议 + §8 脚本入口 + §10 案例沉淀）；T3 五文件（`profile.example.md`、`tone-rules.md`、`guardrails.md`、`memes.md`、`cases/erp-group.md`）；T6 两脚本（`scripts/read_clipboard.ps1` 211 行、`scripts/check_reply.mjs` 424 行）；`.gitignore`（107 行，T6 附带加固 + OCR 逐轮加固；归档通用忽略、根 zip 不入库）；**`ypm-reply-skill.zip`**（49721 B / 12 条目，旧分享包快照，本地文件并被忽略，不入库；当前完整插件见 `dsh-ypm-reply`）。**T8 前均本地未提交；T8 可 git commit 并按用户要求提交 PR（见施工单 §11）。已提交：commit `2d1a1cf`（`t8/dsh-plugin`）→ PR #3：https://github.com/JackAtlas00/dsh-ypm-reply/pull/3 。**
- **T0 已完成并并入 main（PR #1）**；**T1 方法卡库已完成**（PR #2 已按用户指示关闭、不合并）；**T2 主 skill 已完成（C1–C6 PASS）**；**T3 已完成（2026-12-25，D1–D6 PASS，本地未提交；审核首轮需修改→修后复核 PASS）**。用户已认可 T3 改动；规格 v0.5 修订（去任务编号 / M-02 彩蛋例外 / 力度口径）已执行，E-06 已恢复。**T4 已完成（2026-12-25，本地未提交）：E1–E5 全 PASS；E2 重测 29 / 20 / 37 s → 中位 29 s ≤ 30 s（A 时注明模型推理 max）；R3 首轮占位缺陷 → 4 文件小修 → 复测 PASS；t4-auditor「需修改后通过」→ 已回填；E2 重测暴露缺档 read 报 not found → 主 skill 缺档检查改为精确路径 glob 一次、命中才 read（142 行）。**
- **用户新指示（2026-12-25）：在形成可公开使用的插件前，不要向 git 提交任何内容**（T8 前有效；2026-12-26 用户更正「T8 可 git commit」并要求提交 PR）；之后改动只留本地工作区，T 完成仍暂停汇报（原「每 T 提交 / PR」暂停）。远程仓库已由用户手动清理，只保留 License。**T5 已完成**（第 1 轮「否，3」→ 回炉六文件 → 第 2 轮 G-04「是，5」→ v0.1 定稿）；**T6 已完成（2026-12-25，I1–I5 PASS，本地未提交；OCR 11 finding 全修、t6-auditor 首轮需修改→复核通过、zip 重打）**；**T7 已完成（2026-12-25，J1–J6 PASS，本地未提交；主 skill §10 案例沉淀含「结果」回执明文、inbox 3 条实测已删、zip 重打 43288 B；t7-auditor 首轮「需修改后通过」→ 修后复核（见施工单 §5.1））**。**第 28 轮合并回写已完成（2026-12-26，本地未提交）**：规格升 v0.6、实现文案核对一致、`check_reply.mjs` 336 行回归 63/63 + 个人档边界 5/5、zip 重打；未重跑独立审核（详见施工单 §4 / §8）。**第 29 轮 OCR 全修已完成（2026-12-26，本地未提交）**：用户先让跑 OCR、不动手改，再令「全修」；OCR 审 3 个代码/配置文件得 15 条（2 medium + 13 low）→ 三文件全修（check_reply.mjs 351 行、read_clipboard.ps1 146 行 BOM、.gitignore 17 行）；回归 63/63 + 新 26/26 + PS1 8 项 + git check-ignore 16/16；zip 48184 B 重打；修复后未重跑 OCR（详见施工单 §4 / §9）。**第 30–34 轮 OCR 复审闭环已完成（2026-12-26，本地未提交）**：按用户「修改后重跑OCR验证，OK后打包更新技能包」→ OCR#2–#6 逐轮 finding（8 / 7 / 9 / 8 zero medium + 1 medium+9 low 含临时测试目录）全部修复或随 `_r33tmp` 清理失效；OCR#7（session 93f5445a-40a3-4ac4-8478-ea4e86797900）**0 finding**、3/3 审完、complete；`_r33tmp` 已删、测试脚手架移 `%TEMP%`；最终 `check_reply.mjs` 385 行 / `read_clipboard.ps1` 178 行（BOM）/ `.gitignore` 53 行；回归 93/93 + 第 33 轮 18/18 + 第 34 轮 25/25，git check-ignore 72/72 + 18/18；zip 重打 49721 B / 12 条目 / SHA256 `BF15ADE2…1532`（详见施工单 §4 / §10）。**T8 开工交接已备（2026-12-26，本地未提交）**：`04-交接-T8插件开发.md`（自足交接：可粘贴开场白、环境事实、两项待规格化口径、已验数字）；用户要求插件开发用**创造模式（Creator）+ 干净上下文**。**T8 已完成（2026-12-26）**：`dsh-ypm-reply` v0.1.0（host + client、技能封装、三项必选浮窗、推理档仅 low/high、README 汉弗莱式 + 折叠真意、测试 101/101、OCR 21 轮闭环（最终 0 finding）、干净 profile 安装→目录→ERP 样例→卸载 E2E）；详见施工单 §11。**尚未创建**：T9 热键；等用户指认。

## 技术栈

| 层 | 选择 | 为什么 |
|---|---|---|
| 主体 | DSH skill：flat 文件 `.agents/skills/ypm_reply_skill.md`（`name: ypm-reply-skill`）+ 资源目录 `.agents/skills/ypm-reply-skill/` | 零构建、按需加载、改话术不碰主流程 |
| 脚本（P1） | Node（用 DSH 自带运行时），纯标准库；已建 `scripts/check_reply.mjs`（424 行）、`scripts/read_clipboard.ps1`（211 行，STA，BOM） | 不装额外依赖；T6 已验；第 29 轮 63/63 + 26/26；第 30–34 轮复审后 93/93 + 18/18 + 25/25；T8 收尾修复后 `npm test` 101/101 |
| 剪贴板（P1） | PowerShell 5.1 `Get-Clipboard` / WinForms | Windows 自带；T0/T6 已验（`Get-Clipboard -Raw`、WinForms STA `GetImage`） |
| 插件（P2） | DSH 插件（Cordis）`dsh-ypm-reply`，打包 skill | 公开发布用；仓库已建 |
| 模型 | DSH 已配置模型（需支持图片） | 用户无独显，不做本地模型 |

## 命令

| 用途 | 命令 | 状态 |
|---|---|---|
| 看 PowerShell 版本 | `$PSVersionTable.PSVersion` | 已验证（5.1） |
| 看 DSH 版本 | `cordis_inspect` → `platform=host`、`provider=Runtime`、`method=getVersion` | 已验证（0.3.0-rc.5） |
| 用 DSH 自带 Node 跑 .js | 用 `[System.Diagnostics.ProcessStartInfo]` 启动 `$env:DSH_NODE_EXECUTABLE`：`UseShellExecute=$false`，`EnvironmentVariables['ELECTRON_RUN_AS_NODE']='1'`，`Arguments='"' + $jsPath + '"'`，重定向 stdout/stderr，`WaitForExit()` | 已验证（2026-12-25，Node v24.22.3） |
| 读剪贴板（STA） | `powershell.exe -NoProfile -STA -EncodedCommand ...`：`Get-Clipboard -Raw` / WinForms `[System.Windows.Forms.Clipboard]::GetImage()` | 已验证（T0，A4/A5 PASS） |
| 其余 | 没跑通的不写 | 待补 |

- 不要用 `& $env:DSH_NODE_EXECUTABLE x.js`：它是 GUI 子系统 exe，PS 不等它结束；脚本在 `-e` 里塞长串会被 PS 5.1 吞引号，写临时 `.js` 再跑。PS 5.1 没有 `ProcessStartInfo.ArgumentList`，用 `$s.Arguments = '"' + $path + '"'`。跑脚本、查 skill 目录前先确认 cwd 是工作区 `E:\Testing project\YPM_skill`。T6 已验证：`powershell.exe -NoProfile -STA -File .agents\skills\ypm-reply-skill\scripts\read_clipboard.ps1 -Kind text`（图片用 `-Kind image -Out <不存在的 png>`，相对路径按 cwd 算）；`check_reply.mjs --text "..."` 或 `--file <txt>`（用 DSH Node 跑，`--help` 看用法）。第 28 轮实测：PATH 上的 `node`（v24.22.1）可直接跑 `check_reply.mjs`；本沙箱里不要用 Node `child_process` 的管道派生子进程（见坑表）。第 29 轮实测：`pwsh` 工具实为 Windows PowerShell 5.1（默认 STA）；要捕获子进程 UTF-8 stdout 用 `[System.Diagnostics.ProcessStartInfo]`（`StandardOutputEncoding` 设 strict UTF8），`Start-Process -RedirectStandardOutput` 在沙箱报 Access is denied；`$env:TEMP` 是 8.3 短路径（`ADMINI~1`），与 `Get-ChildItem` 返回的长路径不同形，算相对路径前先 `(Get-Item -LiteralPath $dir).FullName.TrimEnd('\')`。第 30–34 轮实测：中文用例不内联在 pwsh 命令里（PS 5.1 编码坑），写 `%TEMP%` 下 UTF-8 的 `cases.json` + 纯 ASCII `run.ps1` 逐条 `& node check_reply.mjs …` 读 `$LASTEXITCODE` 与输出；`git check-ignore` 判是否忽略看 `-q` 的 exit code（`-v` 对 `!` 否定规则也会打印命中行 → 误判）；zip 重打含 README 时旧包 README 读出失败会得 0 字节（`MISMATCH`），须重读验哈希并核对字节数。

## 目录约定（建成后）

```
YPM_skill/
├─ AGENTS.md / 01-规格.md / 02-施工单.md
├─ .gitignore                  # 已建（T3；T6/OCR 逐轮加固，107 行）：profile.local.md / inbox.md 大小写无关前缀（全仓）、图片 10 类（png/jpg/jpeg/webp/gif/bmp/tif/tiff/heic/heif/avif + svg/ico）、录屏 8 类（mp4/mov/webm/m4v/mkv/avi/wmv/flv）、元数据、归档（通用大小写无关匹配 zip/zipx/tar*/tgz/xz/bz2/7z/rar；分享包也不入库）
└─ .agents/skills/
   ├─ ypm_reply_skill.md       # 主 skill（T2 建、T3–T7 及第 28 轮更新，flat，name: ypm-reply-skill，150 行；§0 读取协议 + §8 脚本入口 + §10 案例沉淀）
   └─ ypm-reply-skill/         # 资源目录（不放 SKILL.md）
      ├─ profile.example.md    # T3 已建（缺档模板，21 行）；profile.local.md 运行期由用户授权写入，不入库
      ├─ references/           # T1 三文件 + T3 的 tone-rules / guardrails / memes（均已建）
      │  └─ cases/erp-group.md # T3 已建（黄金样例，80 行）；inbox.md 为 T7 运行期生成、不入库（测后已删）
      └─ scripts/              # T6 已建、OCR 逐轮修复：read_clipboard.ps1（211 行，UTF-8 BOM）、check_reply.mjs（424 行）
```

- skill 发现（DSH 0.3.0-rc.5，已查 `docs/subsystems/skills.md` 与 `dsh-skill-filesystem` 源码）：项目根 = 最近 `.git` 祖先，无则 cwd；`.agents/skills/` 下 **flat 文件 `<任意名>.md`** 或目录包 `<name>/SKILL.md`，**不递归** `**/SKILL.md`。标识取自 frontmatter `name`（必须 kebab-case），**可≠文件名**：`ypm_reply_skill.md` 里写 `name: ypm-reply-skill` 合法。
- flat skill 的 resourceBase 是 `.agents/skills`，正文/卡片互相引用一律写 `ypm-reply-skill/references/...`（不写裸 `references/...`）。
- 目录只把 `name`+`description` 给模型；正文要调用 `skill(name="ypm-reply-skill")` 才读。改正文/卡片不重启；改名字或描述才会变目录。

## 编码约定（话术也是代码）

- **生成前必选（P0）**：发送场合（群聊/私聊）与目标（A–E）必须由用户自己选；缺任一项 → 只回一条合成短问（「发群聊还是私聊？想怎么处理：A 隐晦点题 / B 礼貌推掉 / C 拖一下 / D 改范围 / E 要资源？」），不出主稿；不设默认、不替用户选；标签中明确写出的两项=用户自选，其余标签只作背景；不得从截图或未写明两项的标签推断；不判断对方是否直属。
- 简体中文；主稿 1–2 句、**≤90 字（含标点）**，可复制；短版 ≤40 字；【换挡】两行各 1 句、**每行 ≤90 字（含标点）**；块内无 markdown、emoji、`@`（合法邮箱除外）、解释。
- 主稿用「我/我们」，不用「你们」；不攻击人品、不阴阳怪气；不替用户道歉、不替用户答应没确认的事；群聊照顾围观者，私聊可更短。
- 事实只写输入/个人档里有的；制度、时限、职级不明 → 不写进主稿，放【发之前】「需你确认」。
- 方法卡只用编号 H-01…H-08 / M-01 / M-02；卡片必须在 `ypm-reply-skill/references/`，标出处，区分**影视 / 小说 / 转译**；待核的标「待核」。
- 选卡只用 F-04 映射：H-01…H-07 与 M-01 按表进主卡组 / 辅卡；H-08 不作可点选卡，只作所有主稿的通用写法自检；M-02 仅识别，不进主稿/短版/换挡/方法依据，唯一例外是 E-06 彩蛋（仅触发词点名时）。
- 引文短引（逐句计，每句英文 ≤40 词；按句分条，不整段成块抄）；不整段抄剧本；「四阶段/三选项」已核到 S1E6《A Victory for Democracy》（沃顿与汉弗莱交替，以带说话人镜像为准）；书版八条 = 小说版，不采用 1/2/6/7/8。
- 输出次序固定：`【可发】` → `【短版】` → `【换挡】` → `【发之前】`（可省）→ 一行 `—— H-xx …` → 缺档/档损时唯一包外附问（方法依据后、彩蛋前）→ 彩蛋（仅本条出现触发词时）。
- **目标 A 的点题（T5 回炉硬口径）**：先给台阶（先应承能配合的部分）+ 主稿写出对方原话里的失当词（如「抽空」；不写=H-04 挂名，依据不成立）；用「此前没收到对口安排」「没走流程」「不归我管」这类背景事实点题=划界/翻旧账，不是 A（只放【发之前】）；没有失当词就改 H-05 / H-02，不挂 H-04 的名。
- 【发之前】不写发送场合（生成前已选）；只写需确认的事实/禁忌，0–2 条。
- 彩蛋定死「仅本条点名才出」：触发词只有 `来点彩蛋` 或 `r/ypm`（大小写不敏感；带方括号写成【来点彩蛋】【r/ypm】同样算；只出现「彩蛋」二字不算）；本条出现才在包末加 1 行（≤40 字）；旧说法「来点剧梗」「彩蛋」「r/YesMinister 一下」不再触发；不设档案开关，永不进主稿。
- 个人档字段：称呼、岗位/部门、常见的「对方」、力度、禁用词、禁忌；**不存**目标、发送场合、彩蛋开关。缺档时在方法依据后、彩蛋前包外附问一次「要我记下你的档案吗？」；只有用户明确授权（说「记我的档」或对附问明确答「要/好」）才写 `ypm-reply-skill/profile.local.md`，写前展示内容。
- 目标 C 的回音时点≠任务完成时限；无输入依据用保守的「今天/明天/本周内」并在【发之前】写「回音时点需你确认」；其它目标 / 拒写模式无依据时改成动作句（如「我先核对排期，回音时点跟您确认」）或把时点确认问在【可发】里，不编时点、不残留〈…〉占位。方法依据双卡 `—— H-xx 名称 · H-yy 名称`，单卡 `—— H-05 反问把球踢回`。彩蛋读 `memes.md`（10 条：E-01…E-10；E-05 为 M-01 主题彩蛋、E-06 为 M-02 彩蛋例外，均不作方法依据）；只取已核影视条目，行内格式 `彩蛋·<中文短改或转述>。对应 H-xx/M-xx`，不加版本标签。分析/展开可用 A/B/领导 A 代号；可发文本用「同事」「那边」或略去。
- **拒写模式**：用户明确要求违规 → 不出违规稿；仍需先有场合+目标（缺则只回合成短问）；只出 `【可发】`（1 条合规替代，1–2 句 ≤90 字）+ 空行 + `说明：≤20 字`，不出其它块；替代本身也过四红线与事实规则；**不得残留〈…〉占位符**（时点没给 → 动作句或问在【可发】里）。
- 力度只调同一目标内的措辞软硬：目标 A 在任何力度（含 -1）下都保留 1 处「隐晦点题」；只有目标 B / C 且用户明示「完全不提方式问题」才省略。用户说「更软 / 更硬」→ 保持原目标与事实，只输出重写后的 `【可发】` + `【短版】` + 原方法依据 1 行；说「换 B（或 A/C/D/E）」→ 按新目标 F-04 重选主卡组并同步更新方法依据，只输出重写后的 `【可发】` + `【短版】`（目标 C 无时点补【发之前】提醒）+ 新依据，不重发整包。
- 文件写作用 write/edit 工具；不许用 shell 重定向整文件覆盖（Windows 编码坑）。脚本按需：`read_clipboard.ps1` 仅用户说「读剪贴板」时调用（不自动读剪贴板）；`check_reply.mjs` 仅作可选自检，只传【可发】块内纯正文，自检不过最多重写 ≤2 轮（不自动发）。案例沉淀只在用户说「记下来」或「结果：…」时处理 `ypm-reply-skill/references/cases/inbox.md`（不套回复包；新建=标题+空行+10 列表头；「记下来」能确定则填、拿不准写「待补」、只回 1 行回执；「结果：…」本轮刚记过只改后三列、没记过则追加；代称 + 原话 ≤60 字，inbox 不入库）。

## 禁区

1. 四条红线（规格 F-06）：不背刺同事、不转嫁压力、不说空话、不接实现不了的需求；诱导时拒绝那段并给合规替代，不说教。
2. 不自动发送、不读微信、不录屏、不读用户没给的目录；用户未明确授权（说「记我的档」或对附问明确答「要/好」）→ 不写 `profile.local.md`；不改 DSH 配置/profile。
3. 不把真实姓名、工号、公司名、未打码截图存入工作区或 `inbox.md`；不把截图复制入库。
4. 不教撒谎、不伪造规定/时限/职级；「拖」必须是带动作与回音时点的程序性动作（回音时点≠任务完成时限）。
5. 用户未给出当前 T 的开工指令前不自行动工；每完成一个 T 暂停汇报，等用户指认下一步。用户 2026-12-25 曾批准 T0–T7 并驳回 PR #2、要求插件成形前不提交；**2026-12-26 已更正：T8 可 git commit，并须提交 pull request**。T9 未获开工指令，不自动开工。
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
| 引文凭记忆/二手归名/按段计词（哈克教伯纳德、整段沃顿、四步 54 词） | 回带说话人来源逐句核；影视与小说场景分开；短引逐句计并写页首说明；书版八条只作对照 | 凭记忆、只引无说话人转录、按段计 | 影视 vs 小说场景不同；转录有简写 | 审核子代理 + 逐句对照 |
| 输出里出现同事名/私聊 | 生成后过 F-06 四条红线 | — | 不背刺是用户硬约束 | 盲读主稿找姓名/私聊词 |
| 写文件乱码 | 用 write/edit 工具 | Set-Content 默认编码 | PS 5.1 默认 ANSI | 读回文件中文正常 |
| 外部读不到 `$env:DSH_INSTALL_DIR\package.json`（app.asar 虚拟路径） | 用 `cordis_inspect` → host/Runtime/getVersion | 外部 `Test-Path` / 读 package.json | asar 是虚拟路径 | 返回 0.3.0-rc.5 |
| 剪贴板是 Chrome 富文本 | 测前快照 UnicodeText + HTML Format，测后用 `DataObject` 恢复并校验 SHA256 | 直接 `Set-Clipboard` 覆盖（会丢原文） | 剪贴板含多种格式 | 恢复后长度/哈希一致 |
| WinForms 剪贴板需 STA | `powershell.exe -NoProfile -STA -EncodedCommand ...` | 未验证 pwsh 工具默认 STA | WinForms 剪贴板 API 依赖 STA | A4/A5 PASS |
| 卡片写「不进入输出」却在转译里给可发建议（M-02） | 「仅识别」卡只写识别，不给建议句 | 转译里顺手写「请对方补…」 | 与 M-02 定位冲突 | 盲读 + 审核 |
| 纯 .md 变更 OCR 又 skipped（selected=0） | 先 preview 看 reviewableCount；改人工对账 + 独立审核子代理 | 直接跑正式 review | OCR 只选代码扩展名 | 记 session 与 skipped 原因 |
| 用户驳回中间 PR 并要求插件形成前不要提交 | 关闭 PR、改动留在本地工作区，每 T 只汇报不提交 | 继续每 T commit/push/开 PR | 公开仓库不应堆中间产物 | git log 无新提交；PR 已 closed |
| 审核：「标签只作背景」把标签里写明的选择也当成推断 | 标签中明确写出的发送场合/目标=用户自选；其余标签只作背景；截图或未写明两项的标签不得推断 | 一概不认标签 | 明示选择≠推断 | 审核复核 PASS |
| 缺档附问无落点 + 「只有说记我的档才写」与对附问回答「要/好」冲突 | 唯一包外附问位（方法依据后、彩蛋前）；对附问明确答「要/好」视为授权 | 放主稿前 / 塞【发之前】 / 追加到包尾 | 破块序或超名额 | 审核复核 PASS |
| 目标 C 的「回音时间」与「时限不明不写主稿」冲突；彩蛋未就位无源可回退 | C 用回音时点（≠任务时限），无依据用保守今天/明天/本周内+【发之前】确认；彩蛋未就位不出并说明 | 硬编时限 / 编一句剧梗 | F-06 要程序性回音；F-07 要已核来源 | 审核复核 PASS |
| 审核：主文件字面冲突（可选 `- ` 与「不用 markdown」并写、方法依据仅双卡示例、力度 -1 会删 A 必点题） | 明确 `- ` 仅【发之前】例外；补单卡示例（B=H-05，C=M-01）；力度只调措辞、A 任何力度保留 1 处点题 | 把「更软」=不点题 / 悬空示例 | 字面冲突 + 目标 A 必点题是 P0 | 审核复核 PASS |
| 审核：无依据的「明天中午」被写成可直接照抄的合规替代；T4 实测 R3 的【可发】残留「〈用户确认的回音时点〉」占位 | 无依据时：C 用保守时点+【发之前】确认（常规包）；其它目标/拒写模式改成动作句或把时点问在【可发】里；〈…〉只作写作说明，绝不出现在最终输出 | 写死时间 / 把示例占位直接抄进可发 | F-05 不确定事实不能写肯定句；主稿要可直接复制 | 复核 + T4 复测 R3 无占位 |
| 审核：违规请求的合规替代没有块序落点；替代自身也过界 | 拒写模式（只出【可发】+说明），先决仍是场合+目标；4 条替代逐条过四红线 | 塞【发之前】 / 写「我这边统一接」 | 固定块序 + 红线优先 | 复核 PASS |
| 审核：E-06（M-02 三选项）作彩蛋撞「M-02 不进任何输出」 | 规格 v0.5 开唯一例外：E-06 仅作彩蛋（仅点名时），M-02 仍不进主稿/短版/换挡/方法依据 | 擅自让 M-02 进正文，或直接删掉 E-06 | 用户 2026-12-25 裁定保留 E-06 | memes 10 条；规格 F-04/F-07 + 主 skill 一致 |
| 测速未达 G-02 线：空白子代理上界中位 52.340 s；真实 DSH 补测 38 s / 2m3s / 62 s（中位 62 s）且无卡顿 | 记「未达验收线、不判 PASS、非话术失败」；加载阶段不检索：主 skill §0 读取协议（不 glob/grep/列目录/找证据；常规不读参考，按需直读固定 references；个人档直读失败即缺档）；重测首个【可发】可见时刻 | 让模型自行找文件/找证据；把 G-02「模型原因不算话术失败」当达标 | 每次检索多一轮模型往返；外因免责≠达标 | 施工单 §4 E2 / §5.1 |
| 缺档检查用 `read` 直接试读 `profile.local.md` → 思考里每次出现 `Error: cannot read ... not found`（用户反馈浪费时间） | 先用 `glob` 只匹配精确路径 `.agents/skills/ypm-reply-skill/profile.local.md`（未命中显示 `No files found`）；命中才 `read`；其余文件仍不检索 | 直接 read 缺失文件做存在性探测 | `read` 对缺失文件返回 Error，违背 F-02「文件缺失不报错」 | 复核 skill 文本；下次实测无红字 |
| 沙箱会话执行命令时报 `windows-acl workspace grant failed ... Win32 5 ... grantWrite(E:\Testing project\YPM_skill)` | 跑 `diagnose-windows-sandbox-acl` 技能脚本（备份、只给当前用户补完全控制） | 直接重试命令 / 手工改权限 | 工作区缺「更改所有者」权限（owner=当前用户但 writeOwner=false），DSH 无法授予临时写权限 | 脚本报告 writeDac=true、writeOwner=true；重跑同一沙箱操作 |
| T5 第 1 轮 A 主稿「太硬太直」：拿「此前没收到对口安排」点题，像当众划界没台阶；方法行写 H-04 却没点「抽空」 | A 点题只落在对方原话失当词上：先给台阶 + 主稿写出该词（可加引号）；背景事实只放【发之前】；没词就改 H-05/H-02，不挂 H-04 | 用背景事实当点题句 / 方法行挂名 | 用户说问题在对方口气上，要抓住那个词；A 要隐晦不要划界 | T5 第 1 轮「否，3」→ 回炉六文件 → 第 2 轮用户自评「是，5」→ G-04 通过、v0.1 定稿 |
| 检查器首轮自加严 / 漏报（换行判 FAIL、闭合引号计句、`*…*` 等漏、`--profile` 指目录静默 PASS） | 检查器规则先对契约：允许偶两行、按字数句数查；计句过滤仅闭合引号片段；补 `*…*` / `_…_` / `~~…~~` 与 `Regional_Indicator`；显式个人档非文件 exit 2；保留原失败样例回归 | 在脚本里自加严 / 漏测边界 | 检查器不是契约所有者；漏报会误放行 | 施工单 §4 I3；t6-auditor 复核通过；336 行版第 28 轮实测 63/63 + 个人档边界 5/5；351 行版第 29 轮 63/63 + 新 26/26 |
| 首版脚本 OCR 11 finding / write 工具丢 .ps1 BOM / 测试脚手架 STA 挂起 | 按 OCR + 审核逐项重写；`WriteAllBytes` 回填 EF BB BF；独立 STA 进程清空后再测；`.gitignore` 顺手加固 jpg/jpeg/webp/gif/bmp（§5.2 附带加固） | 父进程 Clear 后 IPC 子进程（疑挂起）/ 不再查 BOM | PS 5.1 读中文脚本要 BOM；STA 共享状态不可靠 | 回归 + 二轮复核通过；§5.1 |
| T7 加 §10 后 151 行超限 / zip 条目名曾为反斜杠 / 审核：结果分支未明文回执 / 测试期 inbox 需清理 | 删空行回 150 行；ZipArchive 逐条以 `/` 写入；§10 两分支都写明只回 1 行回执（更新「已更新案例本（N 条）」/ 追加「已记入案例本（N 条）」）；测试 inbox 已删除 | 让 T7 突破 150 行 / 用旧方式打包 / 把结果当新一轮派活 / 只在一分支写明回执 | 主 skill 有行数上限；zip 标准分隔；F-08 是记录不是回复；回执须两分支一致 | 施工单 §5.1 / §5.2；t7-auditor 首轮 → 修后复核 |
| 第 28 轮回归脚手架：Node `spawnSync` 派生子进程在沙箱里全部无输出失败；PS 单元素数组 `@(@('t'))` 被解包、`$n[0]` 取到首字 | 由 PowerShell 逐条 `& node check_reply.mjs --no-profile --text …` 读 `$LASTEXITCODE` 和输出；用例改 hashtable 列表 `@{t=…; a=@()}` | 误以为脚本吞参 / 报错 | 沙箱子进程管道被限制（工具说明的 EPERM 边界），非脚本缺陷；PS 数组会解包 | 施工单 §5.1 第 28 轮 |
| 第 29 轮 OCR：URL 正则“吞掉”紧跟其后的 `@` / `*` / `_` / 中文（如 `https://a.com/x@王哥`、`…x*重点*`）→ 绕过 @ / markdown 检查；占位符正则对原文匹配把 `<合法邮箱>` 误报；邮箱 lookbehind 字符类 `[A-Za-z0-9._%+-@]` 的 `+-` 成区间把 `<` `>` 也当词内字符 → `<hr.team@corp.com>` 匹配不上 | URL 字符集收窄为 ASCII URL 字符（不含 `@` `*` `_` 中文与全角标点），尾随标点剥离；裸查询串仅认含 `=` / `&` / `/` 的；占位符检测先剥合法邮箱、邮箱 lookbehind 改 `[A-Za-z0-9._%+@-]`（`-` 放末尾） | 只看「URL 是无害的」就把整类串从检查里摘掉 / 字符类里 `-` 放中间 | 被摘掉的不只是 URL，还有粘在后面的违规字符；字符类区间是隐形炸弹 | check_reply 回归 63/63 + 新 26/26；`<hr.team@corp.com>` PASS、`<下周一>` FAIL；施工单 §9 |
| 第 29 轮工具坑：`Start-Process -RedirectStandardOutput` 在沙箱 `Access is denied`；写工具改 `.agents` 文件易丢 `.ps1` BOM；`$env:TEMP` 为 `C:\Users\ADMINI~1\…` 而 `Get-ChildItem` 的 `FullName` 是长路径 → `Substring($stage.Length+1)` 得 `pack/…` 错前缀，zip 首打 12 条 BAD（未覆盖旧包） | 子进程捕获改 `ProcessStartInfo`；用 write/edit 工具改文件（.ps1 首行前用 edit 插 U+FEFF 恢复 BOM `EF BB BF`）；相对路径用 `(Get-Item -LiteralPath $dir).FullName.TrimEnd('\')` 作前缀；zip 重打后解压 12/12 哈希校验 | 误以为沙箱能写所有子目录 / 相信 `$env:TEMP` 与 FullName 同形 | Access is denied 是沙箱边界不是代码 bug；短路径与长路径混用会静默算错 substring | 施工单 §9；zip SHA256 `5C80352B…D257DA` |
| 第 30–34 轮 OCR 复审：每轮全修后重跑又出新 low（8→7→9→8→0），临时目录 `_r33tmp` 被 OCR 当可审代码审出 1 medium（p_*.md 假个人档副本风险） | 每轮 OCR 前清掉工作区临时文件（测试脚手架移 `%TEMP%`）；逐轮全修低危；「fix → 回归（基线+新增）→ 重跑 OCR」直至 0 finding；finding 只取当前磁盘事实，失效项随文件清理 | 把临时测试目录留在工作区（含 p_*.md 假个人档 + 旧 cases.json）→ 被审出且旧 cases 过期；改完不重跑 OCR | OCR 审全仓可审文件（3 代码/配置 + 测试目录），临时文件也在内；复审 0 才算「OK」 | OCR#7 session 93f5445a-40a3-4ac4-8478-ea4e86797900，3 files，0 finding，complete；施工单 §10 |
| 第 30–34 轮 OCR：URL 尾点 / `...` 剥离后误报「标点堆叠」FAIL；`<https://…>` 自动链接被当占位符 FAIL；`**抽空**` 加粗 bullet 漏报；全角 `＠` / 全角括号占位符漏报；profile.local UTF-16 致禁用词静默丢失；`--file` UTF-16 无报错；`\p{Emoji}` 把 ✓★☆ 误报 | URL 尾随标点保留 `(?<!\.)[.,!?;:](?![.,!?;:])$`；占位符/自动链接负向断言 `(?!(?:https?:\/\/|www\.))`；bullet 先剥 `**`/`__`；@ 检查 `[@＠]` + 全角括号；统一 `decodeUtf8OrDie`（BOM/NUL/FFFD → usageError）；emoji 用 `\p{Emoji_Presentation}|[\u{1F000}-\u{1FAFF}]|\p{Regional_Indicator}|[0-9#*]\uFE0F?\u20E3|\uFE0F` | 只测 ASCII `@` / 半角 `<>` / 半角括号；用 `\p{Emoji}` 而非 Emoji_Presentation | 隐含约定漏测一类输入；Unicode 属性范围比想象宽 | 第 33 轮 18/18、第 34 轮 25/25、93/93 基线；OCR#7 零 finding；施工单 §10 |
| 第 30–34 轮工具坑：`--banned` 中文参数在 PS 5.1 内联命令里易被编码转义；`git check-ignore -v` 对 `!` 否定规则也输出命中行（exit 0）→ 误判「被忽略」；旧 zip 的 README 用 `ZipArchive.Entries` 读得 0 字节 MISMATCH | 用 UTF-8 `cases.json` + ASCII `run.ps1` 跑用例；判忽略看 `git check-ignore -q --no-index -- <path>` 的 exit code 或 `git status --short --ignored`；读旧 zip 用 `[IO.Compression.ZipFile]::OpenRead` 全名（先 `Add-Type -AssemblyName System.IO.Compression.FileSystem`）并验哈希 | 以为 `-v` 无输出才叫未忽略、以为 exit 0 = 被忽略；没验证 zip 条目读取 | 否定规则在 `-v` 下也打印命中行；PowerShell 5.1 类型加速器不全 | 施工单 §10.5 zip 12/12 哈希一致；check-ignore 72/72 + 18/18 |
| 第 30–34 轮：README 在磁盘上不存在（只存在于旧 zip） | 重打 zip 时从上一版 zip 提取 README 到 staging 再入新包，逐条解压校验 12/12 | 直接按磁盘文件打包会少 README；用 `ZipFile.CreateFromDirectory` 会带外层目录 | README 只存在于包里、不在仓库磁盘 | zip entries=12 + README 2332 B 哈希一致；施工单 §10.5 |
| 第 30–34 轮：未填的 `〈占位示例：辛苦了、麻烦您了、随便——按自己的习惯填〉` 被 splitBanned 按 `、` 拆开 → 中段被当禁用词；加粗 bullet 的标签剥离正则早期不可达 | 整串占位符（`PLACEHOLDER_WRAP_RE`，含 〈<〔【［｛{ 包裹）先判 → 返回 []；再按分隔符拆并过滤 `BANNED_PLACEHOLDERS`（无/暂无/没有/无。）；label 正则 `/^[^:：\n]{1,20}\s*[:：]/`；用例覆盖未填占位符不误拆 | 只按行首/词边界拆整段占位符；只把「无」当过滤词 | 占位符本身含分隔符与禁用词，拆开前要先识别整段 | 第 34 轮 25/25 含占位符含禁用词 split PASS |
| T8：空的新会话（hero composer）里看不到浮窗按钮 | `conversation.composer.dock` 只在真实会话的 `composer` 输入区渲染；打开已选模型的真实会话再验收 | 在空白新会话页反复查 DOM | 空页是另一套 hero 输入区 | E2E 真实会话 launcher=1 |
| T8：想每请求换 reasoning effort 时改 `llm/stream` 参数或 `agent.model.select()` | 用 `ctx.llm.stream` 的 `reasoningEffort` 本次覆盖；provider/model 取 `invocation.agent.model.current()`，不调用 `select()` | 改已 prepared 的选项会被 adapter 校验拒绝；`select()` 会写会话模型事件（改持久选择） | 只允许本次请求覆盖，F-11 要「不改全局 / 用户 profile」 | E2E 结果后底栏仍显示 High；模型事件无新增 |
| T8：`apply_patch` 会拿掉 `.ps1` 的 UTF-8 BOM → PS 5.1 读中文乱码 | 改完用字节检查确认 EF BB BF，丢了用 `[IO.File]::WriteAllBytes` 前缀回填 | 依赖 edit 工具保留 BOM | 该工具按文本处理会丢 BOM | `[IO.File]::ReadAllBytes` 前三字节 EF BB BF |
| T8：沙箱下 `node --test` 的 spawn EPERM；旧 Node 不认 `--test-isolation` | 先分清是沙箱子进程限制还是代码；切到允许子进程的权限再跑默认 `node --test` | 把 `--test-isolation=none` 当长期方案 | Node 22.8 无此旗标，最终 package `npm test` 不依赖它 | 101/101 pass |
| 2026-12-27 v0.2.0 阶段3：`client.test.js` 看似在 #72 后挂起，实际是 `assert.equal(document.activeElement, textareaHost)` 失败后 Node 格式化 harness 的循环引用大对象，内存涨到约 10.8 GB；`job_kill` 后 `node` 子进程仍残留 | 断言前把对象变成稳定标识或布尔值（如 `active === textarea`），失败消息只带短文本；测试限时限内存；停止后 `Get-Process node` 复核并强制结束残留 PID | 用 `job_kill` 就以为子进程已死；让 `assert.equal` 直接吞整个 host/harness DOM 对象；未定位就重跑全量测试 | `ps`/`assert` 差异输出会序列化循环结构；PowerShell 的 `job_kill` 只结束外层作业，子进程可能成为孤儿 | 复现脚本不再触发内存暴涨；测试正常失败退出；`job_list` 与 `Get-Process node` 均无残留 |
### 待确认（只碰过一次或还没试）

- 已决（2026-12-25 用户批准，规格 v0.4）：§5.3 三项——D-03 数据字典改「职场转译」等；F-04 改「1 组主卡（1–2 张，按映射表）+ 0–2 张辅卡」、方法依据只列主卡组（1–2 张卡）；附录 A / E-06 去掉「待核」，写明沃顿与汉弗莱交替。用户认可改动后（规格 v0.5）：规格里去任务编号/进度引用（只在施工单管理）；给 M-02 开唯一彩蛋例外（E-06 恢复）；§6.5 更软口径对齐。
- 已决（2026-12-25 用户指示，T8 前有效；2026-12-26 用户更正 T8 可 commit 并交 PR）：PR #2 关闭、不合并；形成可公开使用的插件前不再向 git 提交任何内容。用户随后手动清理远程仓库，只保留 License。
- 已验（T2，见施工单 §4 / §5.1）：主 skill 126 行、`name: ypm-reply-skill`、description 92 字符；目录出现且 `skill(name="ypm-reply-skill")` 返回正文；OCR preview reviewableCount=0；`t2-auditor` 首轮「需修改」→ 修复后复核 PASS；无 git 提交。
- 已验（T3，见施工单 §4）：五文件 + .gitignore；主 skill 131 行、缺档读 profile.example、彩蛋读 memes、无「T3 补入」残留；memes 10 条（含 E-06/M-02 彩蛋例外；E-05 仅主题彩蛋）；t3-auditor 首轮「需修改」→ 修后复核 PASS；用户已认可改动；规格 v0.5 已执行；OCR preview reviewableCount=0；无提交。T4 已验（见施工单 §4/§5.1）：E1–E5 全 PASS；E2 重测 29/20/37 s → 中位 29 s ≤ 30 s（A 时注明模型推理 max）；R3 占位修复后复测 PASS；OCR 审 `.gitignore` 得 1 条 low；t4-auditor「需修改后通过」→ 已回填；无提交。E2 重测出现缺档 read 报错 → 主 skill 已改精确路径 glob 一次、命中才 read（140 行）。
- 已验（T5，见施工单 §4 / §5.1）：第 1 轮「否，3」→ 六文件回炉 → 第 2 版 `t5-blind-r2` 用户自评「是，5」→ G-04 通过、v0.1 定稿；主 skill 142、hacker-media 110、tone-rules 97、guardrails 91、card-index 60、erp-group 80；无提交。T6 已验（见施工单 §4/§5.1）：I1–I5 PASS；主 skill 144 行；read_clipboard 121 / check_reply 272 行；OCR review 11 finding 全修；t6-auditor 首轮需修改→复核通过；zip 12 条目 42317 B；无提交。T7 已验（见施工单 §4/§5.1）：J1–J6 PASS；主 skill 150 行；inbox 3 条盲测（新建/追加/更新；测试文件已删）；zip 43288 B / 12 条目；t7-auditor 首轮「需修改后通过」→ 修后复核；无提交。第 28 轮已验（2026-12-26，见施工单 §4/§8）：规格 v0.6（621 行）；实现文案（主 skill 150 + references）已含全部口径；check_reply 63/63 + 个人档边界 5/5；未重跑独立审核 / OCR；无提交。第 29 轮已验（2026-12-26，见施工单 §4/§9）：OCR workspace 审 3 文件 15 finding（2 medium + 13 low）全修；check_reply 351 行、read_clipboard 146 行、.gitignore 17 行；回归 63/63 + 新 26/26 + PS1 8 项 + git check-ignore 16/16；zip 48184 B / 12 条目 / SHA256 `5C80352B…D257DA`；无提交。第 30–34 轮已验（2026-12-26，见施工单 §4 / §10）：OCR#2–#6 逐轮 8 / 7 / 9 / 8（0 medium）+ 1 medium + 9 low（含 `_r33tmp` 临时目录，已删）全修/清理；OCR#7（session 93f5445a-40a3-4ac4-8478-ea4e86797900）0 finding、3/3、complete；check_reply 385 行 / read_clipboard 178 行（BOM）/ .gitignore 53 行；回归 93/93 + 第 33 轮 18/18 + 第 34 轮 25/25，check-ignore 72/72 + 18/18；zip 49721 B / 12 条目 / SHA256 `BF15ADE2…1532`；无提交。
- 已验（T8，2026-12-26，见施工单 §11）：`dsh-ypm-reply` v0.1.0；`npm test` 101/101；T8 21 轮 OCR 最终 0 finding；干净 profile 安装 / 卸载与 ERP 样例 E2E；浮窗 3 下拉默认空、low/high 仅插件界面、真实两轮生成/复制/不自动发送；未改 desktop profile、未做 T9、未 npm publish；提交与 PR 见 §11.6。
- 已决（2026-12-25 第 3、4 轮，见规格 §10）：名字、无默认目标、允许「记我的档」、生成前二选一发送场合、彩蛋仅点名；第 4 轮确认前两项，并把彩蛋触发词定为 `来点彩蛋` / `r/ypm`。2026-12-25 用户实测：推理 low / high 更快、质量差别不大，max 思考链路偏长 → 插件阶段推理档只提供 low / high 二选一；已规格化为 F-11（v0.7），施工单 §5.3 已拍板并执行。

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
2. 主稿 ≤90 字、短版 ≤40 字、块序对、彩蛋未出现触发词则 0 次、只有 1 个 `【可发】`？【发之前】没有再问发送场合？拒写模式只有【可发】+说明、无〈…〉占位？
3. 四条红线过了吗？有没有写截图里没有的制度/时限/职级？有没有真实姓名/工号/公司名或私聊内容？
4. 缺档附问是否在方法依据后、彩蛋前？改档是否只在「记我的档」或对附问明确答「要/好」时发生？个人档有没有混入目标/场合/彩蛋字段？
5. 改了哪些文件、有没有越出本 T「只做」？施工单的现状/验收记录对得上磁盘吗？
6. 引用的集名/台词/版本核对了吗？影视 / 小说不混、说话人按带说话人来源？未核的标「待核」了吗？
7. T8 是否只提交插件成形后的源码、测试与文档，未把 `.tmp-e2e` / `refined_by_gemini` / 个人档 / 真实截图 / 缓存 / 分享 zip 混入提交？T9 是否仍未擅自开工？

## 补充

- 先想清楚再动手：不确定就问，最多问 1 个问题；
- 能简单就别复杂：先 Markdown，再脚本，最后才插件；
- 只改该改的内容：一个 T 不顺手重构别的；先定目标再执行：先看验收项，再写东西。
