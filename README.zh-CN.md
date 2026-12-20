# UML-DDD

版本 0.7.0 · 需要思源 3.8.3 或更高版本（桌面端 / 浏览器桌面）

在思源里轻量建模 UML（同一工程内含类图与用例图）并管理多个工程，一键导出为多页 Draw.io（`.drawio`）文件，可在 draw.io / diagrams.net 继续编辑。

> **安装**：在思源里打开 **设置 → 集市 → 插件**，搜索「UML-DDD」安装并启用；也可以从 GitHub 仓库获取 `package.zip`（发布页下载，或克隆仓库后执行 `pnpm install && pnpm build` 生成）后任选一种方式手动安装：
> - **本地包安装**：打开 **设置 → 集市 → 已下载**（首次使用集市需先点「信任」同意第三方插件免责声明），点击工具栏的「安装本地包」按钮选择 `package.zip`（或把 `.zip` 拖到该区域），安装完成后按提示启用「UML-DDD」。更新时同样用这个入口选择新的 `package.zip` 覆盖。
> - **手动安装**：把 `package.zip` 解压到工作空间的 `<workspace>/data/plugins/ddd-drawio/`（目录内含 `plugin.json`、`index.js`、`index.css`、`i18n/`），重启思源后在 **设置 → 集市 → 已下载** 中启用（并信任）插件。
>
> **打开入口**：安装并启用后，点击顶部栏右侧的「UML-DDD」图标打开建模面板；也可以在命令面板（Alt+Shift+P，macOS 为 Option+Shift+P）搜索「打开 UML-DDD 面板」，或搜索「导出 Draw.io (.drawio)」直接打开面板并弹出导出弹窗。面板以独立标签页打开，再次打开会聚焦已有标签页。打开面板默认显示类图；顶栏「类图 | 用例图」两个 tab 在同一工程内切换类图与用例图——同一时间只显示一个画布，切换是纯视图状态（不保存，刷新后回到类图）。

## 截图

建模面板：顶栏「工程 [名称 ▾]」——名称输入框直接改当前工程名，▾ 打开工程列表，旁边是「类图 | 用例图」视图 tab；左侧模型结构树顶部固定「类图」「用例图」两行分类行（类图分类下的包 / 类 / 接口整体下沉一级）、中间实时预览、右侧属性表单；画布工具条带「◧ 左栏」「◨ 右栏」侧栏开关；画布上的备注标签以紫色虚线连到挂靠对象。

![建模面板](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.7.0/images/panel-class-diagram.png)

用例图：切到顶栏「用例图」tab，在同一工程里建模第二张图——左栏按「系统边界（其下用例）→ 参与者分组 → 未归属分组」列出用例图树；画布绘制参与者、随内含用例自动定界的系统边界与用例，以及 4 种关系（关联、包含 «include»、扩展 «extend»、泛化）。右栏显示用例图模型信息，或参与者 / 用例 / 系统边界 / 关系表单（图中为「下单」的用例表单：名称、所属系统边界、关系 chips 与「＋ 新建关系」）。双击空白新建、双击名称或 F2 内联改名、悬停右缘 ＋ 把手连线、拖动参与者 / 用例移动或拖入 / 拖出边界改归属、双击用例间连线切换类型、Delete / Backspace 确认后删除，重叠自动避让到最近空位（「重置布局」只清当前激活图的手动位置）。

![用例图](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.7.0/images/panel-usecase.png)

> **兼容提示**：用例图仅 0.7.0 及以上识别；旧版打开并保存含用例图的工程会丢弃用例图数据（类图保留），请升级后再编辑。导出为单个 `.drawio` 多页文件（类图 + 用例图，最多 2 页）；纯类图工程仍与 0.6.0 一样导出单页类图。

双击关系连线切换关系类型：在画布上双击一条关系连线，弹出「切换关系类型」选择器——只列出当前两端节点合法的类型（每项带线型示意），当前类型高亮 ✓ 并默认聚焦，已有同类型同方向关系的类型置灰不可点；点选即切换并提示，右栏同步；只改关系类型，标签、多重度、手动走线、备注与关联类都保留。

![双击连线切换关系类型](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.7.0/images/panel-kind-picker.png)

模型结构树折叠 / 展开：左栏有子项的包行与「未分包」分组行首有 ▾ / ▸ 折叠箭头（点箭头不改变选中），整行双击或聚焦后按 ← / → 也可折叠 / 展开；无子项的行留等宽占位；折叠只隐藏子孙行、不持久化，选中 / 新建 / 移入折叠包内的对象时自动展开祖先（手动折叠含当前选中项的包时保持折叠）。

![模型结构树折叠 / 展开](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.7.0/images/panel-tree-collapse.png)

快捷键删除：选中类 / 接口 / 包 / 关系后按 Delete 或 Backspace 弹出与右栏「删除」按钮相同的确认框（含级联数量）；备注无确认框直接删除并回到挂靠对象。

![快捷键删除](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.7.0/images/panel-keyboard-delete.png)

左右栏隐藏：点画布工具条「◧ 左栏」「◨ 右栏」可分别收起左侧模型树 / 右侧属性表单，画布随之变宽；隐藏后按钮高亮并变为「显示左栏 / 显示右栏」，再点恢复；不持久化，全屏下按钮隐藏并在退出全屏时恢复原侧栏状态。

![左右栏隐藏](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.7.0/images/panel-pane-hide.png)

防重叠自动避让：把类 / 接口框或包拖到已有图形上松手，被拖者自动避让到最近空位（间隙 ≥ 8px）并写回手动位置，toast 提示避让结果；改大小、内容变大、打开旧工程同样自动避让，「重置布局」清空。拖动包（根包或嵌套包，移动或改大小）松手后，其它包、类 / 接口保持原位不动、不重排（其余自动元素按拖动前位置固定为手动位置；落点重叠仍由被拖者让位，嵌套包拖动使父包长大压到别的图形时由被拖的嵌套包让位；之后新增或调整若与固定位置冲突，按避让规则由手动位置方让位，「重置布局」恢复自动布局）。

![防重叠自动避让](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.7.0/images/panel-avoid.png)

画布全屏：点工具条右端的「⤢ 全屏」（或按 Alt+Shift+F），顶栏 / 左树 / 右栏收起，只剩顶部窄工具条 + 全幅画布；可再点「退出全屏」、按 Esc 或再按 Alt+Shift+F 退出，工具条里还有可选的「⛶ 系统全屏」。

![画布全屏](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.7.0/images/panel-fullscreen.png)

「＋」把手：鼠标停在节点框或把手热区约 90ms 才显示、移出后延迟约 400ms 才隐藏；可点热区直径 24px、缩放不缩水，选中节点时 ＋ 热区优先于缩放手柄。

![＋ 把手](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.7.0/images/panel-link-handle.png)

连线自由拖动：按住关系连线拖动可改走线；选中拖过的关系后显示折点手柄（可单拖微调或双击删除），右栏关系表单显示「手动走线 · N 个折点」与「恢复自动走线」按钮。

![连线自由拖动](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.7.0/images/panel-route-drag.png)

备注：在画布上选中备注标签（蓝色描边）后右栏打开备注表单——显示挂靠对象与备注内容（输入即保存），可删除备注；在目标表单底部点「＋ 添加备注」新建，双击标签（或按 F2）就地改字，拖动标签调整位置。

![备注](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.7.0/images/panel-notes.png)

多工程：点 ▾ 打开工程列表（✓ 当前 + 高亮，行内 ✎ 重命名 / ⧉ 复制 / ✕ 删除，底部「＋ 新建工程」）；新建 / 复制立即切换并聚焦名称。

![工程列表](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.7.0/images/panel-project-switcher.png)

## 开发

```bash
pnpm install
pnpm build    # 生成 dist/ 与 package.zip
```

测试用两个部分：

```bash
pnpm test     # 单元测试（含 12 份 golden 导出基准）
pnpm check    # 类型检查 + svelte-check
```

## 微信赞赏

如果这个插件对你有帮助，欢迎扫码赞赏支持。

![微信赞赏码](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.7.0/images/wechat-reward.png)

## 许可

GPL-3.0-only
