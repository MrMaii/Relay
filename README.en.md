<p align="center">
  <a href="#environment">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset=".github/poster.svg#still">
      <img src=".github/poster.svg" width="100%" alt="Relay · A Windows workspace for Claude Code and Codex accounts">
    </picture>
  </a>
</p>

<h3 align="center">Switch accounts. Keep going.</h3>

<p align="center">Run Claude Code and Codex side by side. Keep separate logins and move a project's conversations together.</p>

<p align="center">
  <a href="#environment">Setup</a> ·
  <a href="#let-your-ai-install-relay"><strong>AI install</strong></a> ·
  <a href="#feature-tour">Tour</a> ·
  <a href="https://github.com/MrMaii/Relay/archive/refs/heads/main.zip">ZIP</a> ·
  <a href="README.md">中文</a>
</p>

## Environment

**Run on Windows** with built-in Windows PowerShell, [Python 3.12](https://www.python.org/downloads/windows/) and Edge or Chrome. We recommend x64. Just exploring? Skip to the [demo](#demo).

| Task | Setup |
| :--- | :--- |
| Run Relay | In Windows PowerShell, run `py -3.12 --version` and look for `Python 3.12.x`. See the installation notes below if Python is missing. |
| Claude Code | Install [Claude Desktop](https://claude.com/download) and create one local **Code** conversation per sign-in. |
| Codex | Install the [Windows desktop app](https://developers.openai.com/codex/app/windows), open a local project and start a thread to initialize the index. Sync uses the bundled `app-server`. |
| History | For compressed Codex files (`.jsonl.zst`) only, install [Git for Windows x64](https://git-scm.com/download/win) to its default location. Check `Zstd` below. |
| Demo | [Node.js 20+](https://nodejs.org/en/download/) and a browser. Check `node --version`. No Python or real accounts required. |

**Install only the clients you use.** Cross-platform sync needs both desktop apps. A CLI alone is insufficient. Everyday use requires no `.env` file, API key, pip dependencies or npm packages.

<details>
<summary><b>Install Python and troubleshoot startup</b></summary>

- With the [Python install manager](https://docs.python.org/3/using/windows.html), run `pymanager install 3.12`, then open a new PowerShell window. The legacy launcher does not provide this command.
- If `py` is missing, run `python --version`. If it reports 3.12, replace `py -3.12` with `python` in the test and launch commands.
- Relay opens an app window using the default Edge or Chrome install locations. Otherwise it uses your default browser. A flat interface is available without WebGL 2.
- The interface listens on `127.0.0.1` only. Its full local URL includes an access token. Keep it out of public reports.

</details>

<details>
<summary><b>Copy the environment check</b> · Six installation checks</summary>

Run this in **Windows PowerShell**. It checks the Python launcher, install locations and packages without installing anything or reading account directories.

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

- **PyLauncher312** checks whether `py` lists Python 3.12. If it returns `False`, also check `python --version` as described above.
- **BrowserApp** checks the Edge and Chrome locations Relay uses first.
- **Claude / Codex** check for the app launchers or packages. Ignore the platform you don't use.
- **CodexSync** checks for `app\resources\codex.exe` in the package. If missing, check the desktop installation. A standalone CLI cannot supply this path.
- **Zstd** checks for `%ProgramFiles%\Git\mingw64\bin\libzstd.dll`.

These checks cannot verify logins, project indexes or history.

</details>

## Let your AI install Relay

Use the copy button at the top right of this block. Paste the prompt into an AI agent with access to your Windows computer.

```text
Install Relay on Windows.
Use only the following repo.
https://github.com/MrMaii/Relay
Use the main branch.

Check the README requirements.
Ask before installing anything
else or using admin rights.
Use a new folder under my home.
Extract the ZIP in full.
Review the test script, then
run this in the project root:
py -3.12 -B tests\portable.py

Do not overwrite files, access
account data, launch apps,
sign in or sync. Stop on error
and explain what went wrong.
Report the result and the full
path to Relay.cmd.
```

<details>
<summary><b>Manual installation</b> · Download, verify, launch and update</summary>

1. [Download the source ZIP](https://github.com/MrMaii/Relay/archive/refs/heads/main.zip). Extract it to a writable folder. Open the folder containing `Relay.cmd`, `relay.py`, `scripts` and `ui`. Do not launch from inside the ZIP.
2. Open Windows PowerShell in that folder. This test uses a temporary profile to check files, interface assets, PowerShell syntax and initial state.

```powershell
py -3.12 -B tests\portable.py
```

3. Look for `PASS Relay`, then double-click **`Relay.cmd`**. Add a profile in **账号管理** (Accounts) and sign in through the corresponding desktop app.
4. If the launcher does not open a window, run `py -3.12 -B -X utf8 relay.py` to see errors.

To update, extract the new version into a fresh folder. Keep the old version for rollback. Copies under the same Windows user share account data. Use one copy for writes and undo.

</details>

## Feature tour

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset=".github/tour/flight.svg#still">
    <img src=".github/tour/flight.svg" width="100%" alt="Twelve-second opening. A paper plane takes shape and the Atlas project travels between account cards.">
  </picture>
</p>

<p align="center"><b>Claude Code to Codex</b> · Select a project, check its folders and pick up your conversations in another account.</p>

<p align="center">
  <a href="#accounts-and-windows">Accounts</a> ·
  <a href="#activity-and-search">Find</a> ·
  <a href="#projects-and-threads">Projects</a> ·
  <a href="#cross-platform-and-unified-sync">Sync</a> ·
  <a href="#memory-library-and-handoff">Memory</a> ·
  <a href="#pre-launch-sync-and-undo">Undo</a>
</p>

### Accounts and windows

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset=".github/tour/multi.svg#still">
    <img src=".github/tour/multi.svg" width="49%" alt="01 Multiple Claude and Codex profiles open together.">
  </picture>
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset=".github/tour/windows.svg#still">
    <img src=".github/tour/windows.svg" width="49%" alt="02 Close a window, fully quit or restart.">
  </picture>
</p>

**01　Run multiple accounts**　Keep work and personal profiles open side by side. On Home, select an account with <kbd>1</kbd> to <kbd>9</kbd>, then press <kbd>Enter</kbd> to open or switch windows. Choose 分层查看 to separate the glass card into shortcuts for the account, its projects and its memory library.

**02　Manage windows**　Rename, pin, reorder, hide or open or close groups of accounts. Choose 仅关窗口 to close a window while allowing background processes. To release the profile for sync, save your work, then choose **关闭窗口 → 完全退出** (Quit fully). Check the tray, too.

<details>
<summary>Can I restart while the green dot is on?</summary>

The green dot means the directory is in use, possibly by a tray process. Check for active tasks and save prompts first. Restart waits for the process to exit and release its directory, then reopens the account with its pre-launch settings. Hiding an account keeps its files.

</details>

### Activity and search

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset=".github/tour/activity.svg#still">
    <img src=".github/tour/activity.svg" width="49%" alt="03 Seven bars show the past week of conversation activity.">
  </picture>
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset=".github/tour/search.svg#still">
    <img src=".github/tour/search.svg" width="49%" alt="04 Press Ctrl and K to search.">
  </picture>
</p>

**03　Seven days of activity**　Forgot which account you used yesterday? Open 最近会话 (Recent) in the lower left of Home. Review the latest three conversations or click a day in 会话活动 to see threads updated on that date.

**04　Search everything**　Use <kbd>Ctrl</kbd> + <kbd>K</kbd> to find accounts, projects, conversations and notes. Press <kbd>Alt</kbd> + <kbd>←</kbd> to return to the previous view.

### Projects and threads

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset=".github/tour/projects.svg#still">
    <img src=".github/tour/projects.svg" width="49%" alt="05 Follow two branches from a parent thread.">
  </picture>
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset=".github/tour/object.svg#still">
    <img src=".github/tour/object.svg" width="49%" alt="06 Only the second of three threads is selected.">
  </picture>
</p>

**05　Follow a branch**　Open a project in 项目会话. Follow the lines from a conversation to its branches. Use <kbd>←</kbd> to visit the parent and <kbd>→</kbd> to visit the first child. Switch to the chronological list for recent updates.

**06　Object sync**　In **同步 → 对象同步**, select a source on the left and a recipient on the right. Choose a whole project or expand 选择会话 to pick individual threads. Check folders, counts and direction in 核对范围. Relay writes only to the recipient.

> [!IMPORTANT]
> Start with a small, non-sensitive project. Save your work and fully quit the receiving client and terminals using its profile. Running recipients can only preview changes. Check that the recipient is allowed to see your selection.

<details>
<summary><b>Why does Codex still show synced threads in Recent?</b></summary>

The same thread can appear under both Projects and Recent. Check the counts next to 桌面归属已核验 (desktop grouping verified). If you see 仅原生索引通过 (native index only), open the receiving desktop client to initialize its index, fully quit, then check again. Verify the folder before using 补登侧栏 to register a missing sidebar entry.

The Codex shortcut 按项目同步 on Home preselects changed projects. Pick standalone threads separately. Object sync starts empty when opened from the sync center. Selecting a branch leaves its parent unchecked. Relay draws lines only for confirmed relationships within one account and project. [Project verification and recovery](使用说明.md#codex-按项目同步)

</details>

### Cross-platform and unified sync

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset=".github/tour/exchange.svg#still">
    <img src=".github/tour/exchange.svg" width="49%" alt="07 Two-way text sync between Claude Code and Codex.">
  </picture>
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset=".github/tour/unified.svg#still">
    <img src=".github/tour/unified.svg" width="49%" alt="08 Three selected accounts exchange projects. The fourth stays out.">
  </picture>
</p>

**07　Claude Code ⇄ Codex**　Discuss a glass material in Claude Code, then continue in the same project in Codex. Relay carries the thread ID, title and visible text. Work on one side at a time. Swap the source and destination to bring changes back.

**08　Unified sync**　Select at least two accounts, including a mix of platforms if needed. Choose **预览统一范围 → 只选项目** (Preview → Projects only) to exclude standalone threads. Review each recipient, then click 确认统一. Hidden accounts are excluded by default. This runs once.

<details>
<summary><b>What travels?</b> Do logins, project files and memory move with a conversation?</summary>

Logins, account settings and project files stay in place. Sync excludes memory files and skill folders. It sends no messages to a model.

- **Between platforms**　Relay converts visible user and assistant text and keeps project paths. System instructions, tool calls, attachments, Claude Chat, Cowork and cloud-only history are excluded. Claude displays multi-root Codex projects by working directory.
- **Between Codex accounts**　Native history can include commands, code, tool output and embedded content. Relay preserves both versions when edits diverge and appends only to a verified shared history.
- **Between Claude accounts**　Several sign-ins may share a Code transcript. To append, select and close all affected accounts. The legacy full merge may include hidden accounts.

Messages, paths, backups and clipboard history may contain sensitive data. Continuing a conversation in the receiving client may send context to its provider. [Data handling](SECURITY.md)

</details>

### Memory library and handoff

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset=".github/tour/library.svg#still">
    <img src=".github/tour/library.svg" width="49%" alt="09 Five categories in the memory library.">
  </picture>
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset=".github/tour/handoff.svg#still">
    <img src=".github/tour/handoff.svg" width="49%" alt="10 Only the selected excerpt from AGENTS.md goes into the new conversation.">
  </picture>
</p>

**09　Explore the library**　In 记忆库, choose project notes, global preferences, defaults, skill documents or `AGENTS.md`. Browse by project, source or folder. Use the arrow keys to navigate, <kbd>Enter</kbd> to open and <kbd>Esc</kbd> to return. Switch between formatted text and Markdown source.

**10　Hand off selected context**　Open a thread, choose **接续对话** (Continue) and pick a destination. Include recent messages, all readable messages or 只带记忆 (Memory only). Use 预览接续内容 to review the result, remove sensitive passages and copy it into a new chat.

<details>
<summary><b>Example</b> · Share the glass card specification while keeping personal preferences private</summary>

| Source | Excerpt |
| :--- | :--- |
| Project | **Include** the 3 mm thickness and blue edge dispersion. |
| `AGENTS.md` | **Include** instructions to test contrast on light and dark backgrounds. |
| Global | **Omit** the reminder to draft a personal update on Fridays. |

Original files stay in place. The library indexes files found on disk. It cannot tell which files a model actually read. When you create a Codex profile, the inheritance option adds guidance in `AGENTS.md` for reading existing rules, memory summaries and project notes.

For Codex, 恢复原会话 resumes the original thread in the source account's terminal. 在终端接续 starts a new thread with your selection. To continue the original in a different desktop account, use [object sync](#projects-and-threads).

</details>

### Pre-launch sync and undo

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset=".github/tour/startup.svg#still">
    <img src=".github/tour/startup.svg" width="49%" alt="11 Independent pre-launch controls for Claude and Codex.">
  </picture>
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset=".github/tour/restore.svg#still">
    <img src=".github/tour/restore.svg" width="49%" alt="12 Review a batch before undoing it.">
  </picture>
</p>

**11　Update before launch**　Home has separate switches for Claude and Codex. Codex checks previously linked threads only. Use 按项目同步 for new threads or the first import. Pausing the main switch keeps your saved directions.

**12　History and recovery**　Review the last 100 operations in **设置 → 操作记录** (Settings → Activity). Keep the recipient closed and undo the last batch in the corresponding sync mode. Relay protects later edits and archives newly added Codex threads.

<details>
<summary>Background runs, stopping after a group and restoring reverted copies</summary>

Keep Relay open when you choose 后台运行 (Run in background). 本组完成后停止 stops after the current group and preserves completed work. If a run fails, check 同步备份 and the activity log.

To restore an undone Codex copy, choose the original source and recipient. The restore option appears only for unchanged copies reverted by Relay. Review projects and counts before confirming. Manual archives and later edits stay protected. [Full instructions](使用说明.md)

</details>

## Demo

Install [Node.js 20 or later](https://nodejs.org/en/download/). Run the command below from the extracted project root and open the local address printed in the terminal. Press <kbd>Ctrl</kbd> + <kbd>C</kbd> to stop.

```sh
node tests/preview.cjs
```

The demo uses fictional accounts in memory. On Home, choose 按项目同步 to try sending work from 设计工作室 (Design Studio) to 开发组 (Development). Inspect the read-only preview. In Accounts, simulate quitting Development fully, then return to Home and preview again.

<details>
<summary><b>Check the selection</b> · Why two projects and five threads?</summary>

- **光学实验室 · Optics Lab** has a thread about refraction and two branches covering sidebar icons and lighting.
- **设计图鉴 · Design Atlas** has a conversation about organizing the catalog and another on layout guidelines.

未归档的灵感 (Unfiled ideas) is standalone, so it stays unchecked. The source retains all six conversations. Restart the preview to reset it. The illustrations above explain workflows. The demo shows the actual Chinese interface.

</details>

---

[Manual (中文)](使用说明.md) · [Contribute](CONTRIBUTING.md) · [Tests](tests/README.md) · [Security](SECURITY.md) · [Setup](#environment)

Relay is independent of Anthropic and OpenAI. Original work is licensed under [Apache-2.0](LICENSE). See [NOTICE](NOTICE) and [third-party terms](LICENSES.txt) for attribution and bundled assets.
