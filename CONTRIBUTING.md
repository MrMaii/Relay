# 参与 Relay

从 [界面预览](tests/README.md) 开始。复现问题时，用虚构账号和最小项目，把会话标题换成「界面布局」一类的示例文字。请先读[数据与安全](SECURITY.md)。

## 报告问题

说明 Relay、Windows 和客户端版本，写清来源、接收端、选择范围、预期结果和实际结果。如果涉及 Codex，请区分「仅原生索引通过」和「桌面归属已核验」。如果涉及动画，请附显示器缩放比例、窗口大小和系统减少动态效果的状态。

## 提交修改

- 一次改一个问题，描述影响的操作和验证办法。请用文字说明界面更新前后的差异，复现步骤只用虚构数据。
- 账号和数据操作请覆盖目标仍在运行、取消、重复执行和中途失败。跨平台改动请覆盖两个方向、项目归属、单条选择、会话分叉与撤销。断言登录资料和未选中的账号保持原状。
- 在项目根目录运行下方命令。只改文档时，核对相对链接、中文文件名、移动端布局和深色背景即可。测试环境和单项命令见 [tests/README.md](tests/README.md)。

```powershell
npm install --no-save --no-package-lock playwright
py -3.12 -B -X utf8 tests/run.py
```

本机具备 Codex 原生运行环境时，加 `--native`。这些测试会打开临时窗口，使用隔离的数据目录。请在提交说明里列出实际运行的组和未验证的客户端。

## 提交前检查

只提交经过逐项检查的代码、测试、说明和必要的界面资源。运行下方命令核对暂存区。提交和推送前请确认没有本机账号、密钥、会话、记忆、日志、截图、视频或制作工程。不要强制添加被忽略的文件，也不要把完整工作目录或用户数据目录打包上传。

```sh
git diff --cached --name-status
git diff --cached
```

## 源码导览

| 改动位置 | 从这里读起 |
| --- | --- |
| 本地服务和启动器 | [relay.py](relay.py) · [Relay.cmd](Relay.cmd) |
| 账号、窗口与退出 | [desktop.py](desktop.py) · [windows.py](windows.py) · [quit_app.py](quit_app.py) |
| 项目、会话、文档 | [library.py](library.py) · [ui/branches.js](ui/branches.js) · [ui/catalog.js](ui/catalog.js) |
| 统一与对象同步 | [unify.py](unify.py) · [exchange.py](exchange.py) · [exchange_text.py](exchange_text.py) |
| 客户端索引 | [codex_sync.py](codex_sync.py) · [project_links.py](project_links.py) · [claude_index.py](claude_index.py) |
| Claude 原有流程 | [scripts/ClaudeMulti.ps1](scripts/ClaudeMulti.ps1) |
| 导航、转场、玻璃材质 | [ui/app.js](ui/app.js) · [ui/motion.js](ui/motion.js) · [ui/refraction.js](ui/refraction.js) |
| 开场与进度 | [ui/registration.js](ui/registration.js) · [ui/startup.js](ui/startup.js) · [ui/sequence.js](ui/sequence.js) |

## 权利与署名

只提交你有权分享的代码和素材。原创贡献按 [Apache-2.0](LICENSE) 提交。引入依赖、字体或图标时，请附原始出处和许可证，并相应更新 [LICENSES.txt](LICENSES.txt)。
