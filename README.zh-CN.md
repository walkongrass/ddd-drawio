# UML-DDD

版本 0.1.1 · 需要思源 3.8.3 或更高版本（桌面端 / 浏览器桌面）

在思源里轻量建模 UML 类图，并一键单向导出为单页 Draw.io（`.drawio`）文件，可在 draw.io / diagrams.net 继续编辑。

> **安装**：在思源里打开 **设置 → 集市 → 插件**，搜索「UML-DDD」安装并启用；也可以从 GitHub 仓库获取 `package.zip`（发布页下载，或克隆仓库后执行 `pnpm install && pnpm build` 生成）后任选一种方式手动安装：
> - **本地包安装**：打开 **设置 → 集市 → 已下载**（首次使用集市需先点「信任」同意第三方插件免责声明），点击工具栏的「安装本地包」按钮选择 `package.zip`（或把 `.zip` 拖到该区域），安装完成后按提示启用「UML-DDD」。更新时同样用这个入口选择新的 `package.zip` 覆盖。
> - **手动安装**：把 `package.zip` 解压到工作空间的 `<workspace>/data/plugins/ddd-drawio/`（目录内含 `plugin.json`、`index.js`、`index.css`、`i18n/`），重启思源后在 **设置 → 集市 → 已下载** 中启用（并信任）插件。
>
> **打开入口**：安装并启用后，点击顶部栏右侧的「UML-DDD」图标打开建模面板；也可以在命令面板（Alt+Shift+P，macOS 为 Option+Shift+P）搜索「打开 UML-DDD 面板」，或搜索「导出 Draw.io (.drawio)」直接打开面板并弹出导出弹窗。面板以独立标签页打开，再次打开会聚焦已有标签页。打开面板即为类图建模工作区，没有图类型切换。

## 单向导出（重要）

每次导出都按**当前模型全量重新生成**一份新的 `.drawio` 文件：布局与坐标由模型确定性计算，同一模型连续导出除 `modified` 时间戳外逐字节一致。在 draw.io / diagrams.net 中对导出文件所做的手工调整**不会回写**到思源模型；再次导出会重新布局，并在系统「另存为」对话框中由你确认是否覆盖。想保留手工修改，请在另存为时换一个文件名。

导出图中会显示：包名与包几何（含手动位置 / 尺寸覆盖）、类 / 接口框的手动位置、类 / 接口名、抽象类标记、所有属性 / 方法行（含可见性符号与 static / abstract 样式）、关系线型、关系标签、起点 / 终点多重度。模型中的原始成员文本（包括 `{static}` / `{abstract}` 标记）保持原样（标记仅不出现在图中）。

## 导出文件说明

- 非压缩 XML，单页 `<diagram id="class-diagram">`（中文界面「类图」/ 英文界面「Class Diagram」）；`agent="siyuan-uml-class-diagram"`，可直接用文本 diff。
- **包**：透明虚线容器 + 左上角 `«package» 包名` 标签页，支持嵌套（子包 / 类框的 `parent` 指向所属包，坐标为相对父包）。手动移动 / 改大小后按覆盖后的相对几何与尺寸导出；根包拖出左 / 上缘时整图已归一化平移，所有页面坐标恒为非负、页面按内容外扩。
- **类 / 接口**：draw.io 原生 `swimlane` 三分区（类名 / 属性 / 方法）；接口为 `«interface»` 双行头，抽象类名斜体；`{static}` 成员下划线、`{abstract}` 成员斜体；空分区保留一条窄带；每个成员行都是独立子 cell，在 draw.io 中可直接双击改字，拖动类框时子行随框移动。手动拖动过的类 / 接口框 `parent` 不变（仍为所属包或根层），几何按最终布局盒写出（包内相对包原点、未分包为根坐标，均为非负页面坐标）；页面尺寸包含手动节点。
- **6 种关系**：draw.io 官方 UML 2.5 线型、箭头与菱形（继承 `endArrow=block;endFill=0`；实现另加 `dashed=1`；聚合 `startArrow=diamondThin;startFill=0`；组合 `startFill=1`；依赖 `endArrow=open;dashed=1`；关联两端无箭头）。未被遮挡的关系为直线，被遮挡的关系为 `orthogonalEdgeStyle` 折线（2 个中间拐点 + 锁定端口）。关系边都在根层，支持跨包连线。
- **关系标签与多重度**：关系边 cell 的 `value` 为空；标签非空时是独立文本顶点（`rel-label-*`），多重度非空时各是独立文本顶点（`rel-mf-*` / `rel-mt-*`），矩形与预览一致（多重度贴近端点、不压类框与标签）。
- 可在 draw.io 桌面版、diagrams.net 网页版或 VS Code Draw.io 插件中打开并继续编辑。

## 数据与隐私

- 模型保存在当前思源工作空间的 `data/storage/petal/ddd-drawio/model.json`，`schemaVersion: 3`（v1.2 新增可选字段 `layout.packages` 保存手动包位置 / 尺寸覆盖；v1.3 新增可选字段 `layout.classifiers[id] = { x, y }` 保存类 / 接口手动位置——包内为相对所属包有效框左上角，未分包为世界坐标（归一化前，可为负），整数 ±100000；`layout` 仅当 `packages` 或 `classifiers` 任一非空时出现，旧 `schemaVersion: 2` 文件与仅含 `packages` 的旧 v3 文件均照常读入、下次保存写回 v3）；文件随工作空间同步与备份，插件不联网、不上传任何数据。
- 导出文件通过系统「另存为」对话框写入你选择的本地目录；导出内容只包含模型数据与固定文案。
- **旧版 DDD 数据**：如工作空间中存在旧 DDD 版模型（`schemaVersion: 1` 或含 `contexts / aggregates / relationships / domainServices` 键），加载时不会崩溃也不会自动转换——空旧模型静默重置为空 UML 模型；非空旧模型先备份到同目录 `model.v1.backup.json`，再以空 UML 模型启动并在面板顶部给出提示。

## 截图

建模面板：左侧模型结构树、中间实时预览、右侧属性表单。

![建模面板](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.1.1/images/panel-class-diagram.png)

拖动类 / 接口框自由定位：拖到其他包时目标包高亮，松手停在落点并保存。

![拖类移入另一个包](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.1.1/images/panel-node-drag.png)

导出效果（在 diagrams.net 中打开）：单页 `.drawio` 类图。

![导出的类图](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.1.1/images/drawio-class-diagram.png)

## 开发

```bash
pnpm install
pnpm test     # 单测（含 golden 7 份：sample-zh / sample-en / special-chars / nested / boundary-empty / overrides / node-overrides）
pnpm check    # 类型检查 + svelte-check
pnpm build    # 生成 dist/ 与 package.zip
```

测试用 `UPDATE_GOLDEN=1 pnpm test tests/model/drawio/classGolden.test.ts` 可重新生成 golden；`.gitattributes` 中已将 `*.drawio` 设为 `-text` 避免换行转换影响逐字节比对。

## 微信赞赏

如果这个插件对你有帮助，欢迎扫码赞赏支持。

![微信赞赏码](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.1.1/images/wechat-reward.png)

## 许可

GPL-3.0-only
