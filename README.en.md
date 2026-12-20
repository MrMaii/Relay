<p align="center">
  <a href="#get-started">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset=".github/poster.svg#still">
      <img src=".github/poster.svg" width="100%" alt="Relay for Windows. Four conversation threads travel between glass account cards for Claude Code and Codex.">
    </picture>
  </a>
</p>

<h3 align="center">Switch accounts. Pick up the thread.</h3>

<p align="center">Run Claude Code and Codex side by side. Keep separate logins and sync conversations by project.</p>

<p align="center">
  <a href="https://github.com/MrMaii/Relay/archive/refs/heads/main.zip"><strong>Download ZIP</strong></a> ·
  <a href="#try-the-demo">Demo</a> ·
  <a href="#sync-by-project">Sync</a> ·
  <a href="使用说明.md">Manual</a> ·
  <a href="README.md">中文</a>
</p>

## Get started

On **Windows**, install **Python 3.12** and **Edge or Chrome**. Extract the ZIP and double-click **`Relay.cmd`** in the root folder.

1. Add accounts in **账号管理** (Accounts). Sign in through each desktop client. To open a group of accounts, filter the list and click **全部打开** (Open all).
2. On **中枢** (Home), use <kbd>1</kbd> through <kbd>9</kbd> to select an account. Press <kbd>Enter</kbd> to open it or switch to its window.
3. Press <kbd>Ctrl</kbd> + <kbd>K</kbd> to search accounts, projects, conversations and notes. Open **项目会话** (Projects) to follow a thread through its branches.

<details>
<summary><b>First launch</b>　What does each desktop client need?</summary>

- **Claude Code**　Install Claude Desktop and make sure Windows PowerShell is available. Start at least one Code session per participating sign-in. Sync excludes Claude Chat, Cowork and cloud-only history.
- **Codex**　Open a project in the desktop app to initialize its index. Compressed history also requires `libzstd.dll` from Git for Windows.
- **Relay**　Everyday use requires no Node.js or third-party Python packages. You can also run `py -3.12 -B -X utf8 relay.py` from the project root. The server listens on loopback. A flat interface is available without WebGL 2. Copies of Relay under the same Windows user share account data. Use one copy for writes and undo.

</details>

<details>
<summary><b>Accounts and windows</b>　How do I manage multiple logins?</summary>

Use **账号管理** to rename, reorder, pin or hide accounts, open their folders, and open or close several windows. Hiding an account keeps its files. If a green dot remains after you close a window, check for a tray process.

On Home, open 最近会话 (Recent) for the last seven days of activity. Press <kbd>Alt</kbd> + <kbd>←</kbd> to go back.

</details>

### Try the demo

With Node.js 20 or later, run this command from the extracted folder. Open the local address printed in the terminal. Press <kbd>Ctrl</kbd> + <kbd>C</kbd> to stop the preview.

```sh
node tests/preview.cjs
```

The demo uses fictional accounts in memory. On Home, choose **按项目同步** (Sync by project) to try handing work from 设计工作室 (Design Studio) to 开发组 (Development).

<details>
<summary><b>Two projects, five threads.</b> Which chat is excluded?</summary>

- **光学实验室 · Optics Lab**　3 threads
  - Prism refraction and light sampling
    - Redrawing sidebar icons
    - Comparing lighting setups
- **设计图鉴 · Design Atlas**　2 threads
  - Organizing the design catalog
  - Updating layout guidelines

“未归档的灵感” (Unfiled ideas) is a standalone thread, so the shortcut leaves it unchecked. The source keeps all six conversations. Open Optics Lab in **项目会话** to see the two branches from the original thread.

Development starts out running, so you can only preview changes. In **账号管理**, select Development and choose **关闭窗口 → 完全退出** (Close window → Quit fully). Return to Home and try again. Restart the demo to reset it. [More demo steps](tests/README.md)

</details>

## Sync by project

In **同步** (Sync), transfer between accounts on one platform or across <img src="ui/claude.svg" width="16" height="16" alt=""> **Claude Code** and <img src="ui/codex.svg" width="16" height="16" alt=""> **Codex**.

| 对象同步 · Object sync | 统一同步 · Unified sync |
| :--- | :--- |
| **Send to one account** | **Update a group** |
| Pick a source and recipient. Choose a project or expand 选择会话 for individual threads. | Choose at least two accounts and click 预览统一范围. Use 只选项目 to exclude standalone threads. |
| Review folders and counts in 核对范围. Relay writes only to the recipient. | Review each recipient and click 确认统一. This runs once. |

> [!IMPORTANT]
> Start with a small, non-sensitive project. Save your work and **fully quit each receiving client**, including tray processes and terminals using its profile. Check that each destination account has permission to receive the selected content.

<details>
<summary><b>Scope</b>　What happens to logins, files and conversation history?</summary>

Credentials, account settings and project files stay in place. Sync sends no messages to a model. Continuing a thread in the receiving client may send context to its provider.

- **Between platforms**　Relay converts visible user and assistant text and keeps conversation IDs, titles and project paths. It excludes system instructions, tool calls, attachments and memory files. Claude shows multi-root Codex projects by working directory.
- **Between Codex accounts**　Relay preserves native history where possible and checks project membership. The original history can include commands, tool output and embedded content.
- **Between Claude accounts**　Several sign-ins may share a Code transcript. To append to it, select and close all affected accounts. Unified sync excludes hidden accounts by default. The legacy full merge may include them.

Message text, paths, backups and clipboard history may contain sensitive data. [Data handling and reporting](SECURITY.md)

</details>

<details>
<summary><b>Projects and branches</b>　Why is a synced thread still in Recent?</summary>

Codex can show one conversation under both Projects and Recent. Look for **桌面归属已核验** (desktop grouping verified) and check the counts. If you see 仅原生索引通过 (native index only), initialize the receiving desktop client, fully quit and check again.

**同步 → 对象同步** starts with an empty selection. The Codex shortcut **按项目同步** on Home preselects changed projects. Pick standalone threads separately. Selecting a branch leaves its parent unselected. Relay draws links only for confirmed relationships within the same account and project.

</details>

<details>
<summary><b>Updates and undo</b>　What if both accounts continued the same conversation?</summary>

Relay appends only when it can verify a shared history. If edits diverge, both versions stay intact. On Home, you can set pre-launch sync for Claude and Codex independently.

Review results in **设置 → 操作记录** (Settings → Activity). Keep the recipient closed and undo the last batch in the corresponding sync mode. Relay protects later edits and archives newly added Codex threads. To restore a reverted copy, check the source and destination in the [recovery guide](使用说明.md#codex-按项目同步).

</details>

## Transfer selected memory

To share a design decision without the whole chat, open a thread and choose **接续对话** (Continue). Pick a destination and set the range to **只带记忆** (Memory only).

| Source | Example excerpt |
| :--- | :--- |
| Project notes · `玻璃参数.md` | Keep the card 3 mm thick with blue dispersion at the edges. |
| Project rules · `AGENTS.md` | After a material change, check text contrast on light and dark backgrounds. |
| Global preferences · `CLAUDE.md` | Start reviews with the conclusion, then list open questions. |

Select the documents and click **预览接续内容** (Preview). Remove sensitive or irrelevant passages and copy the result into a new chat. Original files stay on disk.

<details>
<summary><b>Memory library</b>　Where do I find a document?</summary>

Open **记忆库** (Memory). Start with project notes, global preferences, defaults, skill documentation or AGENTS.md. Browse by project, source or skill folder. Use the arrow keys to navigate, <kbd>Enter</kbd> to open and <kbd>Esc</kbd> to go back. Switch between formatted text and Markdown source.

The index lists files found on disk. It cannot tell which ones a model read.

</details>

---

[Manual](使用说明.md) · [Contribute](CONTRIBUTING.md) · [Tests](tests/README.md) · [Security](SECURITY.md)

Relay is independent of Anthropic and OpenAI. Original work is licensed under [Apache-2.0](LICENSE). See [NOTICE](NOTICE) and [third-party terms](LICENSES.txt) for attribution and bundled assets.
