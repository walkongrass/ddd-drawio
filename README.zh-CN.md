# UML-DDD

版本 0.5.1 · 需要思源 3.8.3 或更高版本（桌面端 / 浏览器桌面）

在思源里轻量建模 UML 类图并管理多个工程，一键单向导出为单页 Draw.io（`.drawio`）文件，可在 draw.io / diagrams.net 继续编辑。

> **安装**：在思源里打开 **设置 → 集市 → 插件**，搜索「UML-DDD」安装并启用；也可以从 GitHub 仓库获取 `package.zip`（发布页下载，或克隆仓库后执行 `pnpm install && pnpm build` 生成）后任选一种方式手动安装：
> - **本地包安装**：打开 **设置 → 集市 → 已下载**（首次使用集市需先点「信任」同意第三方插件免责声明），点击工具栏的「安装本地包」按钮选择 `package.zip`（或把 `.zip` 拖到该区域），安装完成后按提示启用「UML-DDD」。更新时同样用这个入口选择新的 `package.zip` 覆盖。
> - **手动安装**：把 `package.zip` 解压到工作空间的 `<workspace>/data/plugins/ddd-drawio/`（目录内含 `plugin.json`、`index.js`、`index.css`、`i18n/`），重启思源后在 **设置 → 集市 → 已下载** 中启用（并信任）插件。
>
> **打开入口**：安装并启用后，点击顶部栏右侧的「UML-DDD」图标打开建模面板；也可以在命令面板（Alt+Shift+P，macOS 为 Option+Shift+P）搜索「打开 UML-DDD 面板」，或搜索「导出 Draw.io (.drawio)」直接打开面板并弹出导出弹窗。面板以独立标签页打开，再次打开会聚焦已有标签页。打开面板即为类图建模工作区，没有图类型切换。

## 单向导出（重要）

每次导出都按**当前模型全量重新生成**一份新的 `.drawio` 文件：布局与坐标由模型确定性计算，同一模型连续导出除 `modified` 时间戳外逐字节一致。在 draw.io / diagrams.net 中对导出文件所做的手工调整**不会回写**到思源模型；再次导出会重新布局，并在系统「另存为」对话框中由你确认是否覆盖。想保留手工修改，请在另存为时换一个文件名。

导出图中会显示：包名与包几何（含手动位置 / 尺寸覆盖）、类 / 接口框的手动位置与手动宽高、类 / 接口名、抽象类标记、所有属性 / 方法行（含可见性符号与 static / abstract 样式）、关系线型、关系标签、起点 / 终点多重度、关联类连接虚线。模型中的原始成员文本（包括 `{static}` / `{abstract}` 标记）保持原样（标记仅不出现在图中）。

## 截图

建模面板：顶栏「工程 [名称 ▾]」——名称输入框直接改当前工程名，▾ 打开工程列表；左侧模型结构树、中间实时预览、右侧属性表单；画布工具条新增「◧ 左栏」「◨ 右栏」侧栏开关；画布上的备注标签以紫色虚线连到挂靠对象。

![建模面板](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.5.1/images/panel-class-diagram.png)

快捷键删除：选中类 / 接口 / 包 / 关系后按 Delete 或 Backspace 弹出与右栏「删除」按钮相同的确认框（含级联数量）；备注无确认框直接删除并回到挂靠对象。

![快捷键删除](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.5.1/images/panel-keyboard-delete.png)

左右栏隐藏：点画布工具条「◧ 左栏」「◨ 右栏」可分别收起左侧模型树 / 右侧属性表单，画布随之变宽；隐藏后按钮高亮并变为「显示左栏 / 显示右栏」，再点恢复；不持久化，全屏下按钮隐藏并在退出全屏时恢复原侧栏状态。

![左右栏隐藏](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.5.1/images/panel-pane-hide.png)

防重叠自动避让：把类 / 接口框或包拖到已有图形上松手，被拖者自动避让到最近空位（间隙 ≥ 8px）并写回手动位置，toast 提示避让结果；改大小、内容变大、打开旧工程同样自动避让，「重置布局」清空。

![防重叠自动避让](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.5.1/images/panel-avoid.png)

画布全屏：点工具条右端的「⤢ 全屏」（或按 Alt+Shift+F），顶栏 / 左树 / 右栏收起，只剩顶部窄工具条 + 全幅画布；可再点「退出全屏」、按 Esc 或再按 Alt+Shift+F 退出，工具条里还有可选的「⛶ 系统全屏」。

![画布全屏](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.5.1/images/panel-fullscreen.png)

「＋」把手：鼠标停在节点框或把手热区约 90ms 才显示、移出后延迟约 400ms 才隐藏；可点热区直径 24px、缩放不缩水，选中节点时 ＋ 热区优先于缩放手柄。

![＋ 把手](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.5.1/images/panel-link-handle.png)

连线自由拖动：按住关系连线拖动可改走线；选中拖过的关系后显示折点手柄（可单拖微调或双击删除），右栏关系表单显示「手动走线 · N 个折点」与「恢复自动走线」按钮。

![连线自由拖动](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.5.1/images/panel-route-drag.png)

备注：在画布上选中备注标签（蓝色描边）后右栏打开备注表单——显示挂靠对象与备注内容（输入即保存），可删除备注；在目标表单底部点「＋ 添加备注」新建，双击标签（或按 F2）就地改字，拖动标签调整位置。

![备注](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.5.1/images/panel-notes.png)

多工程：点 ▾ 打开工程列表（✓ 当前 + 高亮，行内 ✎ 重命名 / ⧉ 复制 / ✕ 删除，底部「＋ 新建工程」）；新建 / 复制立即切换并聚焦名称。

![工程列表](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.5.1/images/panel-project-switcher.png)

## 开发

```bash
pnpm install
pnpm test     # 单测（含 golden 10 份：sample-zh / sample-en / special-chars / nested / boundary-empty / overrides / node-overrides / directed-association / notes / manual-route）
pnpm check    # 类型检查 + svelte-check
pnpm build    # 生成 dist/ 与 package.zip
```

测试用 `UPDATE_GOLDEN=1 pnpm test tests/model/drawio/classGolden.test.ts` 可重新生成 golden；`.gitattributes` 中已将 `*.drawio` 设为 `-text` 避免换行转换影响逐字节比对。第 8 份 golden `directed-association.drawio` 同时覆盖有向关联样式与关联类 `rel-assoc-{edgeId}` 自由端点虚线边；第 9 份 golden `notes.drawio` 覆盖备注标签与连接虚线（类 / 包 / 连线备注、手动位置与页面归一化）；第 10 份 golden `manual-route.drawio` 覆盖手动走线（`edgeStyle=none` + 固定端口 + 折点 `waypoints`、负坐标归一化、关联类与备注沿走线跟随）。

## 微信赞赏

如果这个插件对你有帮助，欢迎扫码赞赏支持。

![微信赞赏码](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.5.1/images/wechat-reward.png)

## 许可

GPL-3.0-only
