import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";

// ---- 0.8.0 manifest / funding / packaging (product spec v1.12 §21.10, AC-311) + 0.8.1 concise description ----

interface PluginManifest {
    version: string;
    funding?: { links?: Array<{ label?: string; url?: string }> };
    description: { default: string; "zh-CN": string };
    keywords: string[];
}

const REWARD_URL = "https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.16.0/images/wechat-reward.png";
const REWARD_SHA256 = "a87b5276f8eb352577b24da479a1ba6cc113d491a6062df87a7e8bf5de2f0989";

const plugin = JSON.parse(readFileSync("plugin.json", "utf8")) as PluginManifest;
const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };
const readmeZh = readFileSync("README.zh-CN.md", "utf8");
const readmeEn = readFileSync("README.md", "utf8");
const viteConfig = readFileSync("vite.config.ts", "utf8");

describe("manifest, funding and packaging (v1.12 §21.10, AC-311; 0.15.0)", () => {
    it("plugin.json and package.json are version 0.15.0", () => {
        expect(plugin.version).toBe("0.16.0");
        expect(pkg.version).toBe("0.16.0");
    });

    it("plugin.json carries the 微信赞赏 funding link pinned to tag 0.15.0 (same shape as daily-todo-kanban 1.5.10)", () => {
        expect(plugin.funding).toEqual({ links: [{ label: "微信赞赏", url: REWARD_URL }] });
        const url = plugin.funding!.links![0].url!;
        expect(() => new URL(url)).not.toThrow();
        expect(url).toMatch(/^https:\/\//);
    });

    it("images/wechat-reward.png is the owner's reward QR (31,442 B, sha256 a87b5276…)", () => {
        const path = "images/wechat-reward.png";
        expect(statSync(path).size).toBe(31442);
        expect(createHash("sha256").update(readFileSync(path)).digest("hex")).toBe(REWARD_SHA256);
    });

    it("vite copies images/wechat-reward.png into the bounded context as images/wechat-reward.png (dest keeps the images/ folder)", () => {
        // vite-plugin-static-copy keeps the src path under dest → dest "./" produces dist/images/wechat-reward.png
        expect(viteConfig).toMatch(/\{\s*src:\s*"images\/wechat-reward\.png",\s*dest:\s*"\.\/"\s*\}/);
    });

    it("both READMEs are version 0.15.0, pin every image (incl. the reward QR) to @0.15.0 and state the 0.9.0 – 0.15.0 notes", () => {
        expect(readmeZh).toContain("版本 0.16.0");
        expect(readmeEn).toContain("Version 0.16.0");
        expect(readmeZh).toContain(`](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.16.0/images/wechat-reward.png)`);
        expect(readmeEn).toContain(`](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.16.0/images/wechat-reward.png)`);
        expect(readmeZh).not.toContain("@0.14.0/images/");
        expect(readmeEn).not.toContain("@0.14.0/images/");
        expect(readmeZh).not.toContain("@0.13.0/images/");
        expect(readmeEn).not.toContain("@0.13.0/images/");
        expect(readmeZh).not.toContain("@0.12.0/images/");
        expect(readmeEn).not.toContain("@0.12.0/images/");
        expect(readmeZh).not.toContain("@0.11.0/images/");
        expect(readmeEn).not.toContain("@0.11.0/images/");
        expect(readmeZh).not.toContain("@0.10.0/images/");
        expect(readmeEn).not.toContain("@0.10.0/images/");
        expect(readmeZh).not.toContain("@0.9.0/images/");
        expect(readmeEn).not.toContain("@0.9.0/images/");
        expect(readmeZh).not.toContain("@0.8.1/images/");
        expect(readmeEn).not.toContain("@0.8.1/images/");
        expect(readmeZh).not.toContain("@0.8.0/images/");
        expect(readmeEn).not.toContain("@0.8.0/images/");
        expect(readmeZh).not.toContain("@0.7.0/images/");
        expect(readmeEn).not.toContain("@0.7.0/images/");
        expect(readmeZh).toContain("边界手动位置 / 大小仅 0.8.0 及以上识别");
        expect(readmeEn).toContain("manual boundary positions / sizes are recognised by 0.8.0 and later only");
        // 0.8.0 feature description + 13 golden baselines (D1 added use-case-overrides.drawio)
        expect(readmeZh).toContain("0.8.0 用例图「＋」处理与边界处理");
        expect(readmeEn).toContain("0.8.0 use case ＋ handles and boundary handling");
        expect(readmeZh).toContain("13 份 golden");
        expect(readmeEn).toContain("13 golden export baselines");
        // 0.9.0: line styles / add-note menus / update notice + verbatim compatibility note (§22.6.2)
        expect(readmeZh).toContain("0.9.0 连线线型、添加备注菜单与更新提醒");
        expect(readmeEn).toContain("0.9.0 line styles, add-note menus and update notice");
        expect(readmeZh).toContain("连线样式仅 0.9.0 及以上识别；0.8.1 及更早版本打开并保存含连线样式的工程会丢弃「直线」设置（折线与折点、布局、备注等其余内容保留），建议所有设备升级后再编辑。");
        expect(readmeEn).toContain('line styles are recognised only by 0.9.0 and later');
        expect(readmeEn).toContain('saving a project with line styles in 0.8.1 or earlier drops the "Straight" setting (polylines, bend points, layout, notes and other content are kept)');
        expect(readmeZh).toContain("＋ 添加备注");
        expect(readmeEn).toContain("Add note");
        expect(readmeZh).toContain("更新胶囊");
        expect(readmeEn).toContain("update pill");
        // 0.10.0: Shift multi-select group move / batch delete / quick create + scope (spec v1.15 §23.7)
        expect(readmeZh).toContain("0.10.0 多选整体拖动、批量删除与快速创建");
        expect(readmeEn).toContain("0.10.0 multi-select group move, batch delete and quick create");
        expect(readmeZh).toContain("Shift 点击画布元素");
        expect(readmeEn).toContain("Shift+click canvas elements");
        expect(readmeZh).toContain("Delete / Backspace 弹一次确认框");
        expect(readmeEn).toContain("Delete / Backspace opens one confirmation dialog");
        expect(readmeZh).toContain("新建并关联到「源名称」");
        expect(readmeEn).toContain('a "Create and link to" menu opens in place');
        expect(readmeZh).toContain("不做框选，无撤销 / 重做");
        expect(readmeEn).toContain("No marquee selection and no undo / redo");
        // 0.11.0: undo / redo + resize keeps inner shapes + bounded-context naming + line-style shortcuts (spec v1.16 §24.8)
        expect(readmeZh).toContain("0.11.0 撤销 / 重做、调整限界上下文大小内部不动、「限界上下文」称呼与连线样式快捷键");
        expect(readmeEn).toContain('0.11.0 undo / redo, resize keeps inner shapes, "bounded context" naming');
        expect(readmeZh).toContain("兼容说明（0.11.0）");
        expect(readmeEn).toContain("Compatibility (0.11.0)");
        expect(readmeZh).toContain("设置 → 快捷键");
        expect(readmeEn).toContain("Settings → Keymaps");
    });

    it("both READMEs carry the 0.12.0 sequence diagram section + compatibility note (spec v1.17 §25.8, AC-461)", () => {
        expect(readmeZh).toContain("0.12.0 时序图（与类图、用例图并列）");
        expect(readmeEn).toContain("0.12.0 sequence diagram (alongside class and use case diagrams)");
        expect(readmeZh).toContain("**录入式建模 + 自动排版**");
        expect(readmeEn).toContain("Form-based modeling + auto layout");
        expect(readmeZh).toContain("**对象与线型**");
        expect(readmeEn).toContain("Objects & line styles");
        expect(readmeZh).toContain("**激活条自动推导**");
        expect(readmeEn).toContain("Activation bars are derived");
        expect(readmeZh).toContain("**单向引用**");
        expect(readmeEn).toContain("One-way reference");
        expect(readmeZh).toContain("**多张与页序**");
        expect(readmeEn).toContain("Multiple diagrams & page order");
        expect(readmeZh).toContain("**首版不做**");
        expect(readmeEn).toContain("Not in v1");
        expect(readmeZh).toContain("时序图仅 0.12.0 及以上识别；0.11.0 及更早版本打开含时序图的工程能正常显示类图与用例图，但旧版编辑并保存会丢弃 model.sequence（类图 / 用例图保留）；schemaVersion 保持 4。");
        expect(readmeEn).toContain("sequence diagrams are recognised only by 0.12.0 and later");
        expect(readmeEn).toContain("saving in an older version drops model.sequence (the class / use case diagrams are kept); schemaVersion stays 4");
        expect(readmeZh).toContain("15 份）");
        expect(readmeEn).toContain("15 in total");
    });

    it("both READMEs carry the 0.13.0 merge-sample + quick sequence linking / layout section + compatibility note (spec v1.18 §26.2–§26.4, AC-500 / AC-501)", () => {
        expect(readmeZh).toContain("0.13.0 加载示例增量并入与时序图快速联线 / 布局");
        expect(readmeEn).toContain("0.13.0 incremental sample merge and quick sequence linking / layout");
        expect(readmeZh).toContain("**加载示例 = 增量并入**");
        expect(readmeEn).toContain("**Load sample = incremental merge**");
        expect(readmeZh).toContain("**时序图画布拖拽联线**");
        expect(readmeEn).toContain("**Drag-to-link on the sequence canvas**");
        expect(readmeZh).toContain("**链式连续联线**");
        expect(readmeEn).toContain("**Chained linking**");
        expect(readmeZh).toContain("**时序图布局（拖拽换序）**");
        expect(readmeEn).toContain("**Sequence layout (drag to reorder)**");
        expect(readmeZh).toContain("**本版不做**");
        expect(readmeEn).toContain("**Not in this version**");
        // reset layout keeps its meaning + merge pins existing auto elements
        expect(readmeZh).toContain("「重置布局」语义不变（清空全部手动布局，含并入时钉住的既有元素）");
        expect(readmeEn).toContain("Reset layout keeps its meaning (clears all manual layout, including elements pinned by a merge)");
        // compatibility note (AC-501)
        expect(readmeZh).toContain("schemaVersion 保持 4、无新字段");
        expect(readmeEn).toContain("schemaVersion stays 4, no new fields");
        expect(readmeZh).toContain("0.12.0 打开并入后的工程能正常显示三图（新块按手动位置 / override 显示）但无拖拽能力");
        expect(readmeEn).toContain("0.12.0 opens a merged project and shows all three diagrams normally (the new block at its manual position / override) but has no drag gestures");
        expect(readmeZh).toContain("0.12.0 及更早版本打开无问题");
        expect(readmeEn).toContain("0.12.0 and earlier open it without problems");
        // §25.11 revision note: the 0.12.0 read-only wording is superseded
        expect(readmeZh).toContain("0.12.0 的「画布只读 / 无拖动」表述由本节取代");
        expect(readmeEn).toContain('The 0.12.0 wording "read-only canvas / no dragging" is superseded by this section');
    });

    it("both READMEs carry the 0.14.0 white-paper canvas fill section + compatibility note (spec v1.19 §27.9, AC-522)", () => {
        expect(readmeZh).toContain("0.14.0 用例图 / 时序图画布白纸撑满");
        expect(readmeEn).toContain("0.14.0 white-paper canvas fill for the use case / sequence diagrams");
        expect(readmeZh).toContain("**白纸撑满画布可用区**");
        expect(readmeEn).toContain("**the white paper fills the canvas area**");
        expect(readmeZh).toContain("**内容超出照旧滚动**");
        expect(readmeEn).toContain("**Overflow still scrolls**");
        expect(readmeZh).toContain("**不动的部分**");
        expect(readmeEn).toContain("**What does not change**");
        expect(readmeZh).toContain("**已知边界**");
        expect(readmeEn).toContain("**Known limits**");
        // compatibility note: schemaVersion 4, no new fields, 15 goldens unchanged, old versions open fine
        expect(readmeZh).toContain("**兼容提示（0.14.0）**");
        expect(readmeEn).toContain("**Compatibility (0.14.0)**");
        expect(readmeZh).toContain("schemaVersion 保持 4、无新字段");
        expect(readmeEn).toContain("schemaVersion stays 4, no new fields");
        expect(readmeZh).toContain("15 份 golden 逐字节不变");
        expect(readmeEn).toContain("The 15 goldens are byte-identical");
        expect(readmeZh).toContain("0.13.0 及更早版本打开无问题");
        expect(readmeEn).toContain("0.13.0 and earlier open it without problems");
        // white paper is a display layer only, not drawn into the export; class diagram unchanged
        expect(readmeZh).toContain("白纸只是显示层、不把白纸画进导出");
        expect(readmeEn).toContain("the white paper is a display layer only and is never drawn into the export");
        expect(readmeZh).toContain("类图不改");
        expect(readmeEn).toContain("the class diagram is untouched");
    });

    it("both READMEs carry the 0.15.0 lifeline extension + marquee + message drag section + compatibility note (spec v1.20 §28.9, AC-549)", () => {
        expect(readmeZh).toContain("0.15.0 时序图生命线拉长、三图鼠标框选与时序图消息线选中上下拖");
        expect(readmeEn).toContain("0.15.0 sequence lifeline extension, marquee selection in all three diagrams and sequence message-line select / drag");
        expect(readmeZh).toContain("**时序图生命线拉长**");
        expect(readmeEn).toContain("**sequence lifeline extension**");
        expect(readmeZh).toContain("**三图鼠标框选**");
        expect(readmeEn).toContain("**Marquee selection in all three diagrams**");
        expect(readmeZh).toContain("**时序图消息线选中与上下拖体验**");
        expect(readmeEn).toContain("**Sequence message-line selection and drag experience**");
        expect(readmeZh).toContain("**本版不做**");
        expect(readmeEn).toContain("**Not in this version**");
        // compatibility note: schemaVersion 4, one optional field, no-ext projects byte-identical,
        // old versions drop the extension, 15 goldens unchanged
        expect(readmeZh).toContain("**兼容提示（0.15.0）**");
        expect(readmeEn).toContain("**Compatibility (0.15.0)**");
        expect(readmeZh).toContain("schemaVersion 保持 4");
        expect(readmeEn).toContain("schemaVersion stays 4");
        expect(readmeZh).toContain("无 lifelineExt 的工程逐字节不变");
        expect(readmeEn).toContain("a project without lifelineExt is byte-identical");
        expect(readmeZh).toContain("丢失延长量");
        expect(readmeEn).toContain("drops the extension");
        expect(readmeZh).toContain("15 份既有 golden 逐字节不变");
        expect(readmeEn).toContain("the 15 existing goldens are byte-identical");
        // not-in-version list from the spec §28.1
        expect(readmeZh).toContain("自由上下微调消息 y");
        expect(readmeEn).toContain("free vertical message positioning y");
        expect(readmeZh).toContain("向上缩短生命线");
        expect(readmeEn).toContain("shortening a lifeline upwards");
        expect(readmeZh).toContain("全局统一生命线底");
        expect(readmeEn).toContain("one global lifeline bottom");
        expect(readmeZh).toContain("框选关系连线");
        expect(readmeEn).toContain("marquee-selecting relations");
        expect(readmeZh).toContain("Ctrl / ⌘ 框选加减选");
        expect(readmeEn).toContain("Ctrl / ⌘ marquee add / remove");
        expect(readmeZh).toContain("时序图多选批量删除 / 整组拖动");
        expect(readmeEn).toContain("batch delete / group drag of a sequence multi-selection");
        expect(readmeZh).toContain("框选进撤销栈");
        expect(readmeEn).toContain("marquee in the undo stack");
    });

    it("plugin.json description (en + zh) is a concise, stable intro — no per-version changelog (0.8.1)", () => {
        // Owner 2026-12-21 09:03: trim the marketplace description; keep the README screenshots.
        expect(plugin.description.default.length).toBeLessThanOrEqual(400);
        expect(plugin.description["zh-CN"].length).toBeLessThanOrEqual(200);
        expect(plugin.description.default).toContain("class diagrams");
        expect(plugin.description.default).toContain("use case diagrams");
        expect(plugin.description.default).toContain("sequence diagrams");
        expect(plugin.description.default).toContain("drag-to-link");
        expect(plugin.description.default).toContain("drag-to-reorder");
        expect(plugin.description.default).toContain(".drawio");
        expect(plugin.description["zh-CN"]).toContain("类图");
        expect(plugin.description["zh-CN"]).toContain("用例图");
        expect(plugin.description["zh-CN"]).toContain("时序图");
        expect(plugin.description["zh-CN"]).toContain("拖拽快速联线");
        expect(plugin.description["zh-CN"]).toContain("拖拽换序");
        expect(plugin.description["zh-CN"]).toContain(".drawio");
        expect(plugin.description.default).not.toMatch(/Version \d+\.\d+\.\d+|New in \d/);
        expect(plugin.description["zh-CN"]).not.toMatch(/\d+\.\d+\.\d+/);
        expect(plugin.keywords).toContain("boundary drag");
        expect(plugin.keywords).toContain("微信赞赏");
        expect(plugin.keywords).toContain("sequence diagram");
        expect(plugin.keywords).toContain("时序图");
        expect(plugin.keywords).toContain("drag-to-link");
        expect(plugin.keywords).toContain("拖拽联线");
    });
});
