# Quadrant Todo（中文说明）

> English version: [README.md](README.md)

一个把艾森豪威尔矩阵和日历装在一起的 Obsidian 插件。任务创建时必须选择象限（Q1~Q4），月视图里可以直接拖动改期，跨天事项会自动变成按周切分的甘特横条。

## 功能

- **四象限**：Q1 立即做 / Q2 计划做 / Q3 委托·简化 / Q4 减少·放弃，名称与配色可在设置里改。
- **月视图**：每格可新建事项；跨天事项按周切成横条并严格对齐日期列；拖动横条整体改期，拖两端改时长；悬停时高亮覆盖的日期。
- **未安排收件箱**：日历下方内联输入框，回车即可添加未排期事项；拖到日历上排期，拖回收件箱取消排期。
- **当日详情**：点日期进入 2×2 四象限卡片，可勾选、编辑，并附带 5 星自评 + 三段式当日复盘。
- **月度 / 年度统计**：KPI、12 个月柱状趋势、四象限汇总、月度×象限分布表、全年清单；点年度柱子直接跳到该月。
- **节假日与节气**：内置国务院办公厅 2025–2027 放假安排（含调休上班）与二十四节气（按太阳视黄经实时推算，任意年份可用，不联网）。
- **每日详情笔记**：每天一个 Markdown 文件写进可配置的库内目录，按四象限列出事项与复盘。只更新 `<!-- qt-daily:start -->` … `<!-- qt-daily:end -->` 托管区块，你手写的内容不会被覆盖。
- **本地数据**：任务、复盘、设置保存在库内 JSON 文件，不在插件目录里。插件重装、换设备、换库后，只要这个文件在，打开插件就会自动读回数据。
- **多语言**：界面自动跟随 Obsidian 系统语言（中文 / English），也可在设置里锁定；插件正式名称固定为 `Quadrant Todo`。

月历与当日详情实时联动：所有写操作都会广播重绘所有已打开的视图。

## 安装

### 从社区插件市场（发布后）

设置 → 第三方插件 → 浏览 → 搜索「Quadrant Todo」→ 安装并启用。

### 手动安装

从 [Releases](https://github.com/JiuYang-cell/quadrant-todo/releases) 下载 `main.js`、`manifest.json`、`styles.css`，放到 `<库>/.obsidian/plugins/quadrant-todo/`，重启 Obsidian 后在「第三方插件」里启用。

## 使用

点左侧日历图标或用命令面板「打开 Quadrant Todo」进入视图；标签页可切换月视图 / 当日详情 / 月度统计 / 年度统计。新建事项时必选象限，日期留空则进入日历下方的「未安排」收件箱。月历中拖动单日事项改期、拖动跨天横条整体平移、拖两端改时长；点日期进入当日详情写复盘，点「📄 每日详情笔记」把当天写进库内笔记。详细步骤见英文版 [Usage](README.md#usage)。

## 数据放在哪里

| 内容 | 位置 | 说明 |
| --- | --- | --- |
| 任务 / 复盘 / 设置 | `四象限计划/数据/quadrant-todo.json` | 库内 JSON，可随 Obsidian Sync / git 同步；路径在设置里可改 |
| 每日详情笔记 | `四象限计划/每日详情/YYYY-MM-DD.md` | 目录可改，可一键批量补建 |
| 插件本地缓存 | `.obsidian/plugins/quadrant-todo/data.json` | 仅兜底，库内文件优先 |

设置页提供「重新载入」「导出到文件」「扫描并导入（从每日详情笔记反向导入事项）」三个按钮。

> 迁移到别的库：把 `quadrant-todo.json` 放到新库的相同路径（或在设置里改成实际路径），点「重新载入」即可。

## 设置

界面语言、每周起始日、默认视图、默认象限、显示已完成、节假日开关、每格上限、统计口径、象限名称与配色、每日详情目录、自动同步、数据文件路径。

## 开发

`main.js` 是手写 CommonJS，只依赖 `obsidian`，无需构建。本地回归测试：

```bash
node --check main.js
node _test.js        # 假 DOM + 假 Obsidian API，100 条断言
```

发版流程见 `.github/workflows/release.yml`：打一个与 `manifest.json` 里 `version` 一致的 tag，工作流先用 `actions/attest` 为三个产物生成构建来源证明（artifact attestation），再创建 Release 附上 `main.js` / `manifest.json` / `styles.css`。

## 上架进度（作者备忘，非插件文档）

1. ✅ GitHub 公开仓库已建立：<https://github.com/JiuYang-cell/quadrant-todo>。
2. ✅ `manifest.json` 的 `author` / `authorUrl` 已与 GitHub 账号一致（`JiuYang` / `JiuYang-cell`）。
3. ✅ 已打 tag `1.3.0` 触发 Release，三个产物齐全并通过 sha256 校验；Actions 工作流 `success`。
   ✅ 随后按社区审核意见修复 README / CSS / 剪贴板 / localStorage，并打 tag `1.3.1` 重新发版（含 artifact attestations）。
4. ⬜ 向 `obsidianmd/obsidian-releases` 提 PR，在 `community-plugins.json` 追加：

   ```json
   {
     "id": "quadrant-todo",
     "name": "Quadrant Todo",
     "author": "JiuYang",
     "description": "Eisenhower-matrix task planner with a draggable month view, multi-day bars, unscheduled inbox, daily review and monthly/yearly stats.",
     "repo": "JiuYang-cell/quadrant-todo"
   }
   ```

5. ⬜ 提 PR 前先搜一下 `community-plugins.json`，确认 `quadrant-todo` 这个 id 没有被占用；被占用就需要改 `manifest.json` 的 id 和文件夹名。

> 网络提示：本机 GitHub HTTPS 直连不通，发布包仓库已配置 `http.proxy` / `https.proxy` 为 `127.0.0.1:7892`，直接 `git push` 即可。

## 许可

MIT
