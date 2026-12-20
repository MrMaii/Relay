# Relay 界面预览与回归

在 Windows 的项目根目录运行。界面测试需要 Node.js 20 或更高版本、Edge 和 Playwright。完整测试还需要 Python 3.12 和 Windows PowerShell。

## 模拟预览

```powershell
node tests/preview.cjs
```

在浏览器打开终端打印的本机地址。预览使用独立端口，只读取 `ui/` 中的静态文件和 `relay.py` 中的版本号。账号、项目、对话和文档均为示例。模拟数据只保留在内存中，按 Ctrl+C 停止并重启预览即可复位。

「开发组」初始状态为运行中。可以点「按项目同步」查看只读状态。然后在「账号管理」中模拟完全退出「开发组」，再回到中枢点「按项目同步」。默认勾选 2 个项目、5 条会话，排除独立会话。

## 自动检查

需要 Microsoft Edge 和 Playwright。已安装 Playwright 时可跳过第一行。

```powershell
npm install --no-save --no-package-lock playwright
node tests/smoke.cjs
node tests/boot.cjs
```

脚本独立启动模拟服务和临时浏览器。检查项目选择与只读保护、账号退出、统一范围、结果核验界面、会话分支、记忆库下钻、窄屏、开场和跳过。成功时终端显示 PASS，失败时退出码为 1。

第二个脚本模拟延迟索引和慢速引擎，检查预热的八次点亮、预热图形位置、五段开场、进度单调递增、提前跳过、重播和减少动态效果。从首次预热到中枢首帧，逐帧比对相机投影和姿态、卡片容器和三层模型的坐标、转角与缩放，检查索引更新时的绘制次数。

这两个用例仅验证前端交互。预览不调用桌面应用、账户登录、本机同步引擎或文件管理器。

## 一次运行整套检查

```powershell
# 仅浏览器测试
py -3.12 -B -X utf8 tests/run.py --only ui

# Windows 临时用户目录、服务和界面
py -3.12 -B -X utf8 tests/run.py

# 加入本机 Codex 原生接口测试并保存各组结果
py -3.12 -B -X utf8 tests/run.py --native --report test-report.json
```

整套测试按顺序运行。某一组失败后仍继续后续组，最后以非零退出码报告具体名称。`--only local` 只执行本机测试。请保留 Python 的断言，测试脚本会拒绝优化模式。

| 测试组 | 核对内容 |
| --- | --- |
| `service`、`portable`、`poll` | 临时服务启动，快捷方式使用的 pythonw，项目目录隔离，重复启动和轻量刷新 |
| `native-window`、`window-control`、`claude` | 临时窗口与目录锁、正常退出、合成 Claude 文件的冲突和撤销 |
| `native-sync`、`native-edges`、`native-unify`、`native-upgrade` | 临时 Codex 项目、侧栏、分支、双向追加、撤销、统一及补登记 |
| `native-exchange`、`sync-page` | 混选多个账号、项目内单选、父子会话分批抵达与转传、撤销后移除连线、两端文字转换、原生回读、重复执行、分叉保护、失败回滚、撤销和恢复 |
| `boot`、`handoff`、`gestures`、`layout`、`navigation` | 延迟索引、窗口隐藏后恢复开场、交接时的八组控件及选中线、打断入场、跳过和重播、卡片旋转、不同宽度下的点击区域、无框顶栏和反向切页 |
| `tree`、`large-tree`、`library`、`atlas`、`finder` | 曲线与端点、长列表、项目范围、档案模型和快速搜索 |
| `workflows`、`activity`、`races`、`reports` 等 | 选择范围、停止、后台进度、请求返回次序和核验结果 |

`--native` 使用本机已安装的 Codex 命令行，在临时用户目录生成测试项目、SQLite 数据库和历史。完整运行时也会从临时 Edge 窗口操作真实的 Relay 服务，验证单个会话、反向项目、统一和撤销。测试不登录，不提交模型请求。Windows 窗口测试针对自己创建的测试进程。它们无法代替已登录桌面客户端的实际侧栏和托盘操作。

## 后端迁移自检

在项目根目录运行 `py -3.12 -B -X utf8 tests/portable.py`。测试在临时目录里模拟一个 Windows 用户，检查包含空格和中文的迁移路径、版本、界面资源、PowerShell 语法及初始状态读取。测试结束会清理临时副本。
