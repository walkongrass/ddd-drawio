# UML-DDD

版本 0.2.0 · 需要思源 3.8.3 或更高版本（桌面端 / 浏览器桌面）

在思源里轻量建模 UML 类图并管理多个工程，一键单向导出为单页 Draw.io（`.drawio`）文件，可在 draw.io / diagrams.net 继续编辑。

> **安装**：在思源里打开 **设置 → 集市 → 插件**，搜索「UML-DDD」安装并启用；也可以从 GitHub 仓库获取 `package.zip`（发布页下载，或克隆仓库后执行 `pnpm install && pnpm build` 生成）后任选一种方式手动安装：
> - **本地包安装**：打开 **设置 → 集市 → 已下载**（首次使用集市需先点「信任」同意第三方插件免责声明），点击工具栏的「安装本地包」按钮选择 `package.zip`（或把 `.zip` 拖到该区域），安装完成后按提示启用「UML-DDD」。更新时同样用这个入口选择新的 `package.zip` 覆盖。
> - **手动安装**：把 `package.zip` 解压到工作空间的 `<workspace>/data/plugins/ddd-drawio/`（目录内含 `plugin.json`、`index.js`、`index.css`、`i18n/`），重启思源后在 **设置 → 集市 → 已下载** 中启用（并信任）插件。
>
> **打开入口**：安装并启用后，点击顶部栏右侧的「UML-DDD」图标打开建模面板；也可以在命令面板（Alt+Shift+P，macOS 为 Option+Shift+P）搜索「打开 UML-DDD 面板」，或搜索「导出 Draw.io (.drawio)」直接打开面板并弹出导出弹窗。面板以独立标签页打开，再次打开会聚焦已有标签页。打开面板即为类图建模工作区，没有图类型切换。

## 0.2.0 新增

- **多 UML 工程**：顶栏「工程 [名称 ▾]」——名称输入框直接改当前工程名；点 ▾ 打开工程列表，可切换 / ✎ 重命名 / ⧉ 复制 / ✕ 删除 / ＋ 新建工程（仅剩 1 个工程时不可删）。新建默认名「未命名工程」、复制默认名「原名 副本」（重名追加序号），都追加到列表末尾并立即切换、聚焦名称输入框；切换前先保存当前工程（保存失败会阻止切换并显示「保存失败 + 重试」），切换后清空选中、缩放回 100%、画布滚动回左上。「加载示例」「清空模型」只作用于当前工程、不改工程名。
- **双击空白新建**：在画布空白处（含包内空白）双击 → 指针旁弹出「类 / 接口 / 包」菜单；新元素落在双击点附近并自动避开已有类 / 接口 / 包框（间隙 ≥ 8px），包内落位可撑大所属包。
- **「＋」连线把手自动隐藏**：平时隐藏、不拦截点击；鼠标悬停在类 / 接口框上或从其拖线时显示；触屏设备选中时显示。
- **画布内联编辑**：双击类 / 接口名称区或包标签（或选中后按 F2）就地改名；双击属性 / 方法分区就地加一行（Enter 连续录入，框与所属包实时长高；关闭时一次保存）。
- **类 / 接口框改大小**：选中后拖 8 个方向手柄，下限为内容自然尺寸；向右 / 下拖大时父包边界实时扩充到「节点 + 16」，祖先包逐级跟随；「重置布局」恢复自然尺寸。
- **包边界自动扩充**：拖包内类 / 接口或子包时不再被旧包框卡住（左 / 上仍保内边距 16 / 34）；改大子包同样撑大外层包。
- **有向关联（第 7 种关系）**：实线 + 指向目标端的开放箭头，可填标签与起 / 终多重度，与「关联」并存。
- **关联类**：选中关系线 → 右栏把第三个类 / 接口挂为该关系的关联类（或「＋ 新建关联类」自动落在关系线中点下方）；关系线中段以灰色虚线连到关联类，导出为独立虚线边。
- **旧模型自动迁移**：升级后首次打开，旧版单模型 `model.json` 自动成为第一个工程（沿用原模型名、空名保持为空；内容与手动布局无损），旧文件原样保留为备份、不再改写。

## 单向导出（重要）

每次导出都按**当前模型全量重新生成**一份新的 `.drawio` 文件：布局与坐标由模型确定性计算，同一模型连续导出除 `modified` 时间戳外逐字节一致。在 draw.io / diagrams.net 中对导出文件所做的手工调整**不会回写**到思源模型；再次导出会重新布局，并在系统「另存为」对话框中由你确认是否覆盖。想保留手工修改，请在另存为时换一个文件名。

导出图中会显示：包名与包几何（含手动位置 / 尺寸覆盖）、类 / 接口框的手动位置与手动宽高、类 / 接口名、抽象类标记、所有属性 / 方法行（含可见性符号与 static / abstract 样式）、关系线型、关系标签、起点 / 终点多重度、关联类连接虚线。模型中的原始成员文本（包括 `{static}` / `{abstract}` 标记）保持原样（标记仅不出现在图中）。

## 导出文件说明

- 非压缩 XML，单页 `<diagram id="class-diagram">`（中文界面「类图」/ 英文界面「Class Diagram」）；`agent="siyuan-uml-class-diagram"`，可直接用文本 diff。
- **包**：透明虚线容器 + 左上角 `«package» 包名` 标签页，支持嵌套（子包 / 类框的 `parent` 指向所属包，坐标为相对父包）。手动移动 / 改大小后按覆盖后的相对几何与尺寸导出；根包拖出左 / 上缘时整图已归一化平移，所有页面坐标恒为非负、页面按内容外扩。
- **类 / 接口**：draw.io 原生 `swimlane` 三分区（类名 / 属性 / 方法）；接口为 `«interface»` 双行头，抽象类名斜体；`{static}` 成员下划线、`{abstract}` 成员斜体；空分区保留一条窄带；每个成员行都是独立子 cell，在 draw.io 中可直接双击改字，拖动类框时子行随框移动。手动拖动过的类 / 接口框 `parent` 不变（仍为所属包或根层），几何按最终布局盒写出（包内相对包原点、未分包为根坐标，均为非负页面坐标）；手动改过大小的类 / 接口框（`layout.classifiers[id].w / h`，有效尺寸 = max(自然尺寸, 手动宽高)）按最终有效宽高写出；页面尺寸包含手动节点。
- **7 种关系**：draw.io 官方 UML 2.5 线型、箭头与菱形——继承 `endArrow=block;endFill=0`；实现另加 `dashed=1`；聚合 `startArrow=diamondThin;startFill=0`；组合 `startFill=1`；依赖 `endArrow=open;dashed=1`；关联与有向关联两端 / 起点无箭头，其中有向关联为实线 + 目标端开放箭头 `startArrow=none;endArrow=open;endFill=0;endSize=10`（无 `dashed`）。未被遮挡的关系为直线，被遮挡的关系为 `orthogonalEdgeStyle` 折线（2 个中间拐点 + 锁定端口）。关系边都在根层，支持跨包连线。
- **关联类**：被挂为关联类（`relations[].associationClassId`）的关系额外导出一条自由端点虚线边 `rel-assoc-{edgeId}`（`edgeStyle=none;rounded=0;html=1;startArrow=none;endArrow=none;dashed=1;dashPattern=6 4;strokeColor=#475569;strokeWidth=1.5`；`sourcePoint` 为关系线中段锚点、`targetPoint` 为关联类框最近落点；无 `value` / `source` / `target`）；原关系边不变，页面尺寸包含关联类。
- **关系标签与多重度**：关系边 cell 的 `value` 为空；标签非空时是独立文本顶点（`rel-label-*`），多重度非空时各是独立文本顶点（`rel-mf-*` / `rel-mt-*`），矩形与预览一致（多重度贴近端点、不压类框与标签）。
- 可在 draw.io 桌面版、diagrams.net 网页版或 VS Code Draw.io 插件中打开并继续编辑。

## 数据与隐私

- **多工程存储**（`data/storage/petal/ddd-drawio/`）：工程索引 `index.json`（`schemaVersion: 4`，`rev`、`activeProjectId`、`projects[]` 每项 `{ id, name, createdAt }`；`name` 是 `model.name` 的列表镜像，权威值在工程文件里）+ 滚动备份 `index.bak.json`（`index.json` 损坏时自动从备份恢复、重写索引并在面板顶部提示）+ 每工程一个文件 `projects/<projectId>.json`（`{ schemaVersion: 4, rev, updatedAt, model }`）。每工程独立 `rev`：写前重读该工程文件的磁盘 `rev`，较新则以最后保存为准并在顶部提示冲突；索引写入一律读-改-写合并，多窗口新建 / 重命名工程不会互相覆盖。文件随工作空间同步与备份，插件不联网、不上传任何数据。
- **旧单模型迁移**：升级后首次打开若只有旧 `model.json`（v2 / v3 或裸模型），自动迁移为第一个工程 `prj-legacy`（沿用原模型名，空名保持为空；内容、`layout`、`rev` 与 `updatedAt` 无损）；`model.json` 原样保留为只读备份、不再改写；迁移幂等，中途写失败时内存中的模型仍可用，重试即可完成（不产生重复工程）；`index.json` 与 `index.bak.json` 均损坏时若有 `model.json` 会据此重建 `prj-legacy`（其余 `projects/*.json` 不删除）。
- **模型字段**：`Model` 既有结构不变；0.2.0 新增可选字段 `relations[].associationClassId`（关联类节点 id；缺省 / 无关联类时不序列化）与 `layout.classifiers[id].w / h`（类 / 接口手动宽高；有限数取整并钳 [1, 100000]，实际生效下限为内容自然尺寸；无此字段时按自然尺寸）；`layout.packages[id]` 仍保存手动包位置 / 尺寸；`layout.classifiers[id]` 的 `x / y` 为包内相对所属包有效框左上角的坐标，未分包为世界坐标（归一化前，可为负，整数 ±100000）；`layout` 仅当 `packages` 或 `classifiers` 任一非空时出现。旧 `schemaVersion: 2 / 3` 的工程文件照常读入，下次保存写回 v4（旧 v3 `model.json` 由迁移路径升级）。
- **兼容说明**：有向关联与关联类仅 0.2.0+ 识别——旧版 0.1.x 打开含新字段的工程会忽略关联类虚线、有向关联退化为普通关联（原关系本身不受影响）。
- 导出文件通过系统「另存为」对话框写入你选择的本地目录；导出内容只包含模型数据与固定文案。
- **旧版 DDD 数据**：如工作空间中存在旧 DDD 版模型（`schemaVersion: 1` 或含 `contexts / aggregates / relationships / domainServices` 键），加载时不会崩溃也不会自动转换——空旧模型静默重置为空 UML 模型；非空旧模型先备份到同目录 `model.v1.backup.json`，再以空工程启动并在面板顶部给出提示。

## 截图

建模面板：顶栏「工程 [名称 ▾]」——名称输入框直接改当前工程名，▾ 打开工程列表；左侧模型结构树、中间实时预览、右侧属性表单；「＋」连线把手悬停才显示。

![建模面板](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.2.0/images/panel-class-diagram.png)

多工程：点 ▾ 打开工程列表（✓ 当前 + 高亮，行内 ✎ 重命名 / ⧉ 复制 / ✕ 删除，底部「＋ 新建工程」）；新建 / 复制立即切换并聚焦名称。

![工程列表](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.2.0/images/panel-project-switcher.png)

画布直接编辑：选中类 / 接口框拖 8 个手柄改大小；双击名称或包标签就地改名、双击属性 / 方法分区就地加一行；双击空白处新建类 / 接口 / 包。

![画布直接编辑](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.2.0/images/panel-canvas-edit.png)

## 开发

```bash
pnpm install
pnpm test     # 单测（含 golden 8 份：sample-zh / sample-en / special-chars / nested / boundary-empty / overrides / node-overrides / directed-association）
pnpm check    # 类型检查 + svelte-check
pnpm build    # 生成 dist/ 与 package.zip
```

测试用 `UPDATE_GOLDEN=1 pnpm test tests/model/drawio/classGolden.test.ts` 可重新生成 golden；`.gitattributes` 中已将 `*.drawio` 设为 `-text` 避免换行转换影响逐字节比对。第 8 份 golden `directed-association.drawio` 同时覆盖有向关联样式与关联类 `rel-assoc-{edgeId}` 自由端点虚线边。

## 微信赞赏

如果这个插件对你有帮助，欢迎扫码赞赏支持。

![微信赞赏码](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.2.0/images/wechat-reward.png)

## 许可

GPL-3.0-only
