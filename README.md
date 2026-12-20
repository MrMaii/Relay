<p align="center">
  <a href="#环境配置">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset=".github/poster.svg#still">
      <img src=".github/poster.svg" width="100%" alt="Relay · Claude Code 与 Codex 的 Windows 多账号中枢">
    </picture>
  </a>
</p>

<h3 align="center">换个账号，接着做。</h3>

<p align="center">Claude Code 和 Codex 可以同时开着，各自保持登录。选一个项目，把整组对话带到另一个账号。</p>

<p align="center">
  <a href="#环境配置">环境</a> ·
  <a href="#让-ai-帮你安装"><strong>AI 安装</strong></a> ·
  <a href="#功能巡览">功能</a> ·
  <a href="https://github.com/MrMaii/Relay/archive/refs/heads/main.zip">下载 ZIP</a> ·
  <a href="README.en.md">English</a>
</p>

## 环境配置

**Windows 桌面版**　准备好系统自带的 Windows PowerShell、[Python 3.12](https://www.python.org/downloads/windows/) 和 Edge 或 Chrome。推荐 x64。只想看界面，可直接跳到[模拟预览](#模拟预览)。

| 要用的功能 | 准备工作 |
| :--- | :--- |
| 启动 Relay | 在 Windows PowerShell 运行 `py -3.12 --version`，确认显示 `Python 3.12.x`。没有装 Python 时，展开下方的安装说明。 |
| Claude Code | 安装 [Claude 桌面应用](https://claude.com/download)，每个登录先在 **Code** 建一条本地会话。 |
| Codex | 安装 [Windows 桌面应用](https://developers.openai.com/codex/app/windows)，打开本地项目，建立会话并等待索引初始化。同步依赖桌面包内的 `app-server`。 |
| 压缩历史 | 读取 Codex 的 `.jsonl.zst` 时，需在默认位置安装 [Git for Windows x64](https://git-scm.com/download/win)。 |
| 模拟预览 | [Node.js 20+](https://nodejs.org/en/download/) 和浏览器即可。用 `node --version` 检查版本。无需 Python 或真实账号。 |

**只装你使用的平台。** 跨平台同步需要两个桌面客户端。仅安装 CLI 不够。日常使用无需配置 `.env`、API Key、pip 依赖或 npm 包。

<details>
<summary><b>安装 Python 与排查启动问题</b></summary>

- 已安装 [Python 安装管理器](https://docs.python.org/3/using/windows.html) 时，用 `pymanager install 3.12` 安装指定版本，再打开新的 PowerShell 窗口。传统启动器不提供这个安装命令。
- 没有 `py` 时运行 `python --version`。确认是 3.12 后，可以在下方自检与启动命令中用 `python` 替换 `py -3.12`。
- 找到默认路径下的 Edge 或 Chrome 时，Relay 会打开独立窗口。否则会调用默认浏览器。没有 WebGL 2 时仍能使用平面界面。
- Relay 的界面服务只监听 `127.0.0.1`。完整本机地址包含访问令牌，请勿公开或粘贴到问题报告。

</details>

<details>
<summary><b>复制环境自检命令</b>　核对六项安装状态</summary>

在 **Windows PowerShell** 中运行。检查 Python 启动器、安装位置和应用包，不读取账号目录，也不会安装软件。

```powershell
$has312 = $false
if (Get-Command py.exe -CommandType Application -ErrorAction SilentlyContinue) {
  $has312 = [bool](py.exe -0 2>$null | Select-String '\b3\.12\b')
}
$edge = "\Microsoft\Edge\Application\msedge.exe"
$chrome = "\Google\Chrome\Application\chrome.exe"
$claude = "$env:LOCALAPPDATA\Microsoft\WindowsApps\claude-desktop.exe"
$classic = "$env:LOCALAPPDATA\AnthropicClaude\claude.exe"
$codex = Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1
$zstd = "$env:ProgramFiles\Git\mingw64\bin\libzstd.dll"
[pscustomobject]@{
  PyLauncher312 = $has312
  BrowserApp = (Test-Path ("${env:ProgramFiles(x86)}" + $edge)) -or
               (Test-Path ($env:ProgramFiles + $chrome))
  Claude     = (Test-Path $claude) -or (Test-Path $classic)
  Codex      = [bool]$codex
  CodexSync  = [bool]$codex -and
               (Test-Path "$($codex.InstallLocation)\app\resources\codex.exe")
  Zstd       = Test-Path $zstd
}
```

- **PyLauncher312**　`py` 能否列出 Python 3.12。若为 `False`，可用上方的 `python --version` 进一步确认。
- **BrowserApp**　是否找到 Relay 会优先使用的 Edge 或 Chrome。
- **Claude / Codex**　是否找到对应桌面应用的入口或安装包。只用一个平台时，可以忽略另一个。
- **CodexSync**　是否找到安装包内的 `app\resources\codex.exe`。如果缺少，请检查桌面版安装。单独安装命令行工具无法替代这个文件。
- **Zstd**　是否找到 `%ProgramFiles%\Git\mingw64\bin\libzstd.dll`。

这些检查无法判断登录状态、项目索引或历史是否完整。

</details>

## 让 AI 帮你安装

复制下面整段提示词，发给能操作这台 Windows 电脑的 AI。代码块右上角有复制按钮。

```text
请在 Windows 上帮我安装 Relay。
只从这个仓库的 main 分支获取源码。
https://github.com/MrMaii/Relay

先读 README，核对运行环境。
安装依赖或提权前先征得我同意。
完整解压到用户目录下的新文件夹。
先检查脚本，再到项目根目录运行：
py -3.12 -B tests\portable.py

不要覆盖文件或访问真实账号数据。
不启动应用，不登录，不同步。
失败时停止并说明原因。
报告结果并给出 Relay.cmd 路径。
```

<details>
<summary><b>手动安装</b>　下载、验证、启动与更新</summary>

1. [下载源码 ZIP](https://github.com/MrMaii/Relay/archive/refs/heads/main.zip)，完整解压到可写目录。进入同时包含 `Relay.cmd`、`relay.py`、`scripts` 和 `ui` 的那一层。不要直接在 ZIP 中双击启动。
2. 在该目录打开 Windows PowerShell，执行下面的隔离自检。脚本在临时用户目录检查文件、界面资源、PowerShell 语法和初始状态。

```powershell
py -3.12 -B tests\portable.py
```

3. 看到 `PASS Relay` 后，双击 **`Relay.cmd`**。在 **账号管理** 添加账号，到对应桌面客户端完成登录。
4. 若双击没有反应，运行 `py -3.12 -B -X utf8 relay.py` 查看报错。

更新时把新版解压到新目录，保留旧版以便回退。同一 Windows 用户下的多个版本共享资料，只在一份 Relay 里执行写入和撤销。

</details>

## 功能巡览

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset=".github/tour/flight.svg#still">
    <img src=".github/tour/flight.svg" width="100%" alt="12 秒开场动画。纸飞机逐线成形，飞出后两张账号卡接力传递 Atlas 项目。">
  </picture>
</p>

<p align="center"><b>从 Claude Code 到 Codex</b>　·　选中项目，核对目录，在另一个账号继续原会话。</p>

<p align="center">
  <a href="#账号与窗口">账号</a> ·
  <a href="#最近活动与全局搜索">查找</a> ·
  <a href="#项目与会话">项目</a> ·
  <a href="#跨平台与统一同步">同步</a> ·
  <a href="#记忆库与记忆迁移">记忆</a> ·
  <a href="#启动前更新与撤销">撤销</a>
</p>

### 账号与窗口

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset=".github/tour/multi.svg#still">
    <img src=".github/tour/multi.svg" width="49%" alt="01 多开。两组 Claude 和 Codex 账号卡同时展开。">
  </picture>
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset=".github/tour/windows.svg#still">
    <img src=".github/tour/windows.svg" width="49%" alt="02 关闭窗口、完全退出和重启。">
  </picture>
</p>

**01　多开与切换**　工作和个人账号可以同时开着。在中枢按 <kbd>1</kbd> 至 <kbd>9</kbd> 预选，按 <kbd>Enter</kbd> 打开或切换窗口。点「分层查看」，从玻璃卡直接进入账号、项目或记忆。

**02　窗口管理**　在账号管理里可以改名、置顶、排序、隐藏，也能筛选后全部打开或批量关闭。只想收起界面就选「仅关窗口」。要释放接收账号的目录，先保存工作，再选 **关闭窗口 → 完全退出**，确认托盘进程也已退出。

<details>
<summary>绿点还亮着，能直接重启吗？</summary>

绿点表示目录仍在使用，托盘进程也算。先检查正在执行的任务和保存提示。选择「重启」后，Relay 会等原进程退出、目录释放，再按该账号的启动前同步设置重新打开。隐藏账号会保留本地文件。

</details>

### 最近活动与全局搜索

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset=".github/tour/activity.svg#still">
    <img src=".github/tour/activity.svg" width="49%" alt="03 活动柱标出过去七天更新的会话。">
  </picture>
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset=".github/tour/search.svg#still">
    <img src=".github/tour/search.svg" width="49%" alt="04 按下 Ctrl 与 K 键，打开全局搜索。">
  </picture>
</p>

**03　七天活动**　忘了昨天在哪个账号做的？点中枢左下角「最近会话」，先看最近三条，或在「会话活动」点某一天的柱子，筛出当天更新的对话。

**04　全局搜索**　按 <kbd>Ctrl</kbd> + <kbd>K</kbd> 查账号、项目、会话和记忆。打开结果后用 <kbd>Alt</kbd> + <kbd>←</kbd> 回到刚才的位置。

### 项目与会话

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset=".github/tour/projects.svg#still">
    <img src=".github/tour/projects.svg" width="49%" alt="05 从项目沿连线找到主会话和两个分支。">
  </picture>
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset=".github/tour/object.svg#still">
    <img src=".github/tour/object.svg" width="49%" alt="06 三条会话里只选第二条传给目标账号。">
  </picture>
</p>

**05　会话分支**　在「项目会话」里点项目，沿连线查看主会话和分支。按 <kbd>←</kbd> 回到父会话，按 <kbd>→</kbd> 进入第一条分支。需要找最新进展时切换到时间列表。

**06　对象同步**　打开 **同步 → 对象同步**，左侧选来源，右侧选目标。勾一个项目就能整组传，也能展开「选择会话」只传其中几条。在「核对范围」确认项目路径、数量和方向，只写入接收端。

> [!IMPORTANT]
> 第一次先试一个不含敏感内容的小项目。写入前保存工作，完全退出接收端及使用同一目录的终端。运行中的目标只能预览。请确认接收账号有权查看所选内容。

<details>
<summary><b>同步后，为什么 Codex 的「最近」里也有这些会话？</b></summary>

同一条会话可以同时出现在「项目」和「最近」。请看同步结果中的 **桌面归属已核验**，核对项目和会话数量。若只显示「仅原生索引通过」，先打开接收端初始化桌面索引，完全退出再重新检测。出现「补登侧栏」时先核对目录。

中枢的 Codex「按项目同步」会预选有变更的项目，独立会话需另选。从同步中心进入「对象同步」则从空选开始。单选分支不会自动带上父会话。只有同一账号、同一项目中存在明确的父子关系时，Relay 才画连线。[项目核验与恢复](使用说明.md#codex-按项目同步)

</details>

### 跨平台与统一同步

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset=".github/tour/exchange.svg#still">
    <img src=".github/tour/exchange.svg" width="49%" alt="07 在 Claude Code 和 Codex 之间双向传递文字。">
  </picture>
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset=".github/tour/unified.svg#still">
    <img src=".github/tour/unified.svg" width="49%" alt="08 选择三个账号互相补齐项目，未选账号保持原状。">
  </picture>
</p>

**07　Claude Code ⇄ Codex**　两个方向都能传。比如在 Claude Code 讨论了玻璃材质，换到 Codex 打开同一项目，就能沿用原会话编号、标题和可见文字。只在一端续写，再对调来源和目标带回进度。

**08　统一同步**　选择至少两个账号，可以混选平台。点 **预览统一范围 → 只选项目**，排除独立会话，逐个检查接收端后点「确认统一」。隐藏账号默认不参与。统一只执行这一次。

<details>
<summary><b>哪些内容会同步？</b>　登录、工程文件和记忆会一起过去吗？</summary>

登录、账号设置和工程文件留在原处。会话同步不会搬运记忆文档或技能目录，也不会自动向模型发送消息。

- **跨平台**　转换可见的用户与助手文字，保留项目目录。系统指令、工具调用、附件、Claude Chat、Cowork 和云端专属历史不参与转换。Codex 多根项目在 Claude 中按实际工作目录显示。
- **Codex 之间**　原生历史可能包含命令、代码、工具输出和内嵌内容。双方已分开续写时保留各自版本，只在历史可核实时追加。
- **Claude 之间**　多个登录可能共用一份 Code 正文。追加时要选齐并退出受影响的账号。旧版全量合并可能包含隐藏账号。

正文、路径、备份和剪贴板可能含敏感信息。继续对话时，目标客户端可能把上下文发给对应服务。[数据与安全](SECURITY.md)

</details>

### 记忆库与记忆迁移

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset=".github/tour/library.svg#still">
    <img src=".github/tour/library.svg" width="49%" alt="09 记忆库的五类文档。">
  </picture>
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset=".github/tour/handoff.svg#still">
    <img src=".github/tour/handoff.svg" width="49%" alt="10 从 AGENTS.md 摘录选中的内容交给新对话。">
  </picture>
</p>

**09　逐层浏览**　从「全部」进入项目记忆、全局记忆、默认记忆、Skill 文档或 `AGENTS.md`，再选项目、来源或目录。用方向键翻阅，<kbd>Enter</kbd> 打开，<kbd>Esc</kbd> 返回。可切换排版视图与 Markdown 原文。

**10　只带需要的内容**　打开会话，点 **接续对话**，选目标账号。在「对话范围」选最近几条消息、全部可读消息或「只带记忆」。点「预览接续内容」，删去敏感段落，再复制到新对话。

<details>
<summary><b>示例</b>　把玻璃卡的设计约定交给开发账号，保留私人偏好</summary>

| 来源 | 摘录 | 这次怎么选 |
| :--- | :--- | :--- |
| 项目记忆 | 卡片厚度为 3 mm，边缘保留蓝色色散。 | 带上材质参数 |
| `AGENTS.md` | 改动材质后，在深浅背景上检查文字对比度。 | 带上验收规则 |
| 全局记忆 | 每周五整理个人周报。 | 不勾选 |

原文件保持不变。记忆库能列出本机发现的文档，无法判断模型实际读过哪些文件。新建 Codex 账号时，也可以选择继承默认 Codex 全局规则、记忆摘要和当前项目记忆。这个选项只在新账号的 `AGENTS.md` 中写入读取指引。

Codex 的「恢复原会话」会在来源账号的终端打开原会话。「在终端接续」会用选好的参考内容新建会话。要在另一个桌面账号继续原会话，请用[对象同步](#项目与会话)。

</details>

### 启动前更新与撤销

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset=".github/tour/startup.svg#still">
    <img src=".github/tour/startup.svg" width="49%" alt="11 Claude 与 Codex 的启动前同步独立设置。">
  </picture>
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset=".github/tour/restore.svg#still">
    <img src=".github/tour/restore.svg" width="49%" alt="12 核对操作记录，撤销最近一批。">
  </picture>
</p>

**11　启动前同步**　中枢右下角可分别控制 Claude 和 Codex。Codex 只检查之前已关联的会话，首次导入或新增会话用「按项目同步」。暂停总开关会保留已保存的方向。

**12　操作记录与恢复**　在 **设置 → 操作记录** 查看最近 100 条操作。保持接收端退出，在对应模式撤销最近一批。撤销会保护后来修改过的记录，Codex 新增会话会进入归档。

<details>
<summary>后台执行、中途停止和重新同步</summary>

统一同步可以「后台运行」，请保持 Relay 打开。「本组完成后停止」会保留已完成的组。遇到异常，先检查「同步备份」和操作记录。

要恢复已撤销的 Codex 副本，请选回原来的来源和目标。检测到由 Relay 撤销且内容未变的副本时，才会出现「允许恢复 Relay 撤销的副本」。核对项目与数量后确认。手动归档和后续修改过的记录会受保护。[完整说明](使用说明.md)

</details>

## 模拟预览

安装 [Node.js 20 或更高版本](https://nodejs.org/en/download/)，在解压后的项目根目录运行下面的命令。打开终端显示的本机地址，按 <kbd>Ctrl</kbd> + <kbd>C</kbd> 停止预览。

```sh
node tests/preview.cjs
```

预览使用内存里的虚构数据。点中枢的「按项目同步」，试着把「设计工作室」的项目交给「开发组」。先观察只读状态，再到账号管理模拟「开发组」完全退出，回到中枢重新预览。

<details>
<summary><b>核对结果</b>　为什么选中了两个项目、五条会话？</summary>

- **光学实验室**　「棱镜折射与光线采样」和两个分支「重绘侧栏图标」「比较照明方案」。
- **设计图鉴**　「设计图鉴的目录结构」和「增补版式规范」。

「未归档的灵感」是独立会话，默认不勾选。来源账号保留全部六条会话。重启预览即可复位。上方动画是功能示意，实际操作和文字以本机界面为准。

</details>

---

[使用手册](使用说明.md) · [贡献](CONTRIBUTING.md) · [测试](tests/README.md) · [安全](SECURITY.md) · [回到安装](#环境配置)

Relay 是独立项目，与 Anthropic 和 OpenAI 无隶属关系。原创部分按 [Apache-2.0](LICENSE) 授权。署名与随附资源的许可见 [NOTICE](NOTICE) 和[第三方声明](LICENSES.txt)。
