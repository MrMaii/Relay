<h1 align="center">Relay</h1>

<p align="center"><b>Switch accounts and pick up the thread.</b><br>Run Claude Code and Codex side by side on Windows. Keep conversations grouped by project.</p>

<p align="center">
  <a href="#get-started">Get started</a> ·
  <a href="#sync-by-project">Sync</a> ·
  <a href="#transfer-memory">Memory</a> ·
  <a href="使用说明.md">Manual in Chinese</a> ·
  <a href="README.md">简体中文</a>
</p>

---

You tuned a brightness curve in Claude Code. Now you want to build night mode in Codex. Select the project once to take its conversations with you. Each account keeps its own sign-in.

| What you need | Where to go in the Chinese interface |
| --- | --- |
| Open work and personal accounts together | **账号管理** → select accounts → open together |
| Send one project or selected conversations | **同步** → [对象同步](#sync-by-project) |
| Bring a group of accounts up to date | **同步** → [统一同步](#unified-sync) → 只选项目 |
| Start a new chat with selected project notes | **接续对话** → [只带记忆](#transfer-memory) |
| Find a project rule or a personal preference | **记忆库** → [browse by category](#memory-library) |

## Get started

**Try the interface.** From the repository root, run the following command with Node.js 20 or later. Open the loopback address printed in your terminal. The preview uses fictional accounts in memory and does not read your desktop profiles. Press <kbd>Ctrl</kbd> + <kbd>C</kbd> to stop it.

```sh
node tests/preview.cjs
```

**Use your own accounts.** On Windows, install Python 3.12 and Edge or Chrome. Extract the source and double-click [Relay.cmd](Relay.cmd). Normal use requires no Node.js or third-party Python packages.

1. Open **账号管理** (Accounts). Add or open a profile, then sign in through the corresponding desktop client.
2. Switch windows from **中枢** (Home). Press <kbd>Ctrl</kbd> + <kbd>K</kbd> to find accounts, projects, conversations and notes.
3. Start with a small, non-sensitive project. Save your work and **fully quit the recipient**, including tray processes and terminals using its profile. Running recipients can only preview incoming changes.

<details>
<summary><b>Check your setup</b> · Desktop clients, compressed history and command-line launch</summary>

- Claude needs the desktop application, Windows PowerShell and at least one initialized Code session per participating sign-in. Claude Chat, Cowork and cloud-only history are outside the supported scope.
- Codex needs the desktop application and an initialized project index. Reading compressed history also requires `libzstd.dll` from Git for Windows.
- You can also launch Relay with `py -3.12 -B -X utf8 relay.py`. Its server listens on loopback. A flat interface is available on systems without WebGL 2.
- Separate copies of Relay under the same Windows user access the same profile data. Use one copy for writes and undo.

</details>

## Sync by project

**Object sync** sends a selection from one account to another. **Unified sync** brings a group of accounts up to date with each other. Both modes work within one platform and across Claude Code and Codex.

Suppose you're handing the **Lumen** project to a developer. It has three top-level conversations. Night mode branched from Tone curve.

```text
Claude Code  →  Codex
                Lumen
                ├─ Layout
                ├─ Tone curve
                │  └─ Night mode
                └─ Icon export
```

1. In **同步 → 对象同步**, choose a source on the left and a destination on the right.
2. Select **Lumen** for all four conversations. To send only Night mode, expand **选择会话** and select that thread. Selecting a child leaves its parent unselected.
3. Click **核对范围**. Check the direction, folders, counts and sharing permissions before confirming. If both accounts have continued the same conversation independently, Relay preserves both versions.

The sync center starts with an empty selection. The Codex shortcut **按项目同步** on Home preselects changed projects. Select standalone threads separately. The branch view in Relay shows confirmed relationships within one account and project. Desktop clients have their own sidebar layouts.

### Unified sync

Choose at least two accounts, then click **预览统一范围**. To share only projects across accounts, choose **只选项目**. Review the changes for each recipient before pressing **确认统一**.

Quit each account that should receive updates. Hidden profiles start excluded. This runs once. You can still set the Claude and Codex pre-launch options independently on Home.

<details>
<summary><b>Verify or undo a transfer</b> · Check project grouping even if a thread appears in Recent</summary>

Codex can show one thread under both Projects and Recent. Look for **桌面归属已核验** and check the project and thread counts. If only the native index passed, initialize the receiving desktop client, fully quit and check again.

Open **设置 → 操作记录** for the log. To undo, keep the recipient closed and select **撤销最近一批** in the corresponding sync mode. Later edits are protected. New Codex threads go to the archive. For resyncing a reverted copy, see the [recovery instructions](使用说明.md).

</details>

<details>
<summary><b>What travels between accounts?</b></summary>

| Route | Scope |
| --- | --- |
| Claude Code ↔ Codex | Visible user and assistant text, thread IDs, titles and project directories. Conversion excludes system instructions, tool calls, attachments and memory files. |
| Codex ↔ Codex | Native history where possible, with project checks. History can include commands, tool output and embedded content. |
| Claude ↔ Claude | Local Code transcripts and per-login desktop indexes. Appending to a shared transcript requires selecting and closing every affected sign-in. The legacy full merge can include hidden profiles. |

</details>

> [!IMPORTANT]
> Sync leaves credentials and project files in place and submits no new model messages. Text, local paths, backups and clipboard history can contain sensitive information. Only transfer data you are authorized to share. Continuing a conversation in a destination client may send context to its provider. [Data handling and reporting](SECURITY.md)

## Transfer memory

A developer needs the project's testing conventions. A designer may only need to know which screen is ready for review. Choose the excerpts each person needs.

| Source | Example | When to include it |
| --- | --- | --- |
| Global · `CLAUDE.md` | Start answers with the conclusion. | Keep a personal preference |
| Project instructions · `AGENTS.md` | Run contrast tests after changing colors. | Hand over implementation |
| Project notes · `夜间模式.md` | Check the contrast of disabled buttons. | Ask for design review |

Open Night mode, click **接续对话**, choose a destination and select **只带记忆**. Check the preselected project files and add global notes as needed. Use **预览接续内容** to review the excerpt, remove private or irrelevant passages and copy it into a new conversation. Original files stay on disk.

## Memory library

Open **记忆库** to explore project memory, global memory, defaults, skill documentation and AGENTS.md. Browse by project, source or skill folder. Navigate with the arrow keys, press <kbd>Enter</kbd> to open and <kbd>Esc</kbd> to go back. Switch between formatted text and Markdown source.

The library lists files found on disk. It cannot determine which ones a model actually read during a conversation.

<details>
<summary><b>Accounts and windows</b> · Open, switch and quit</summary>

Use **账号管理** to rename, reorder, pin and hide accounts, open their folders, and manage multiple windows. Hiding a profile keeps its files. If a green dot remains after closing a window, check the client in the system tray.

From **中枢**, select an account with <kbd>1</kbd> through <kbd>9</kbd>, then press <kbd>Enter</kbd> to open or switch windows. Open Recent to review activity over the last seven days. Press <kbd>Alt</kbd> + <kbd>←</kbd> to go back.

</details>

---

[Manual](使用说明.md) · [Source map and contributing](CONTRIBUTING.md) · [Isolated tests](tests/README.md) · [Security reports](SECURITY.md)

Relay is an independent project with no affiliation to Anthropic or OpenAI. Original work is licensed under [Apache-2.0](LICENSE). See [NOTICE](NOTICE) and [third-party terms](LICENSES.txt) for attribution and bundled assets.
