import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";

// ---- 0.8.0 manifest / funding / packaging (product spec v1.12 §21.10, AC-311) ----

interface PluginManifest {
    version: string;
    funding?: { links?: Array<{ label?: string; url?: string }> };
    description: { default: string; "zh-CN": string };
    keywords: string[];
}

const REWARD_URL = "https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.8.0/images/wechat-reward.png";
const REWARD_SHA256 = "a87b5276f8eb352577b24da479a1ba6cc113d491a6062df87a7e8bf5de2f0989";

const plugin = JSON.parse(readFileSync("plugin.json", "utf8")) as PluginManifest;
const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };
const readmeZh = readFileSync("README.zh-CN.md", "utf8");
const readmeEn = readFileSync("README.md", "utf8");
const viteConfig = readFileSync("vite.config.ts", "utf8");

describe("0.8.0 manifest, funding and packaging (v1.12 §21.10, AC-311)", () => {
    it("plugin.json and package.json are version 0.8.0", () => {
        expect(plugin.version).toBe("0.8.0");
        expect(pkg.version).toBe("0.8.0");
    });

    it("plugin.json carries the 微信赞赏 funding link pinned to tag 0.8.0 (same shape as daily-todo-kanban 1.5.10)", () => {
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

    it("vite copies images/wechat-reward.png into the package as images/wechat-reward.png (dest keeps the images/ folder)", () => {
        // vite-plugin-static-copy keeps the src path under dest → dest "./" produces dist/images/wechat-reward.png
        expect(viteConfig).toMatch(/\{\s*src:\s*"images\/wechat-reward\.png",\s*dest:\s*"\.\/"\s*\}/);
    });

    it("both READMEs are version 0.8.0, pin every image (incl. the reward QR) to @0.8.0 and state the boundary compatibility note", () => {
        expect(readmeZh).toContain("版本 0.8.0");
        expect(readmeEn).toContain("Version 0.8.0");
        expect(readmeZh).toContain(`](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.8.0/images/wechat-reward.png)`);
        expect(readmeEn).toContain(`](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.8.0/images/wechat-reward.png)`);
        expect(readmeZh).not.toContain("@0.7.0/images/");
        expect(readmeEn).not.toContain("@0.7.0/images/");
        expect(readmeZh).toContain("边界手动位置 / 大小仅 0.8.0 及以上识别");
        expect(readmeEn).toContain("manual boundary positions / sizes are recognised by 0.8.0 and later only");
        // 0.8.0 feature description + 13 golden baselines (D1 added use-case-overrides.drawio)
        expect(readmeZh).toContain("0.8.0 用例图「＋」处理与边界处理");
        expect(readmeEn).toContain("0.8.0 use case ＋ handles and boundary handling");
        expect(readmeZh).toContain("13 份 golden");
        expect(readmeEn).toContain("13 golden export baselines");
    });

    it("plugin.json description (en + zh) documents the 0.8.0 additions", () => {
        expect(plugin.description.default).toContain("Version 0.8.0 aligns the use case diagram's ＋ handles with the class diagram");
        expect(plugin.description.default).toContain("system boundaries draggable and resizable");
        expect(plugin.description.default).toContain("WeChat reward funding link");
        expect(plugin.description["zh-CN"]).toContain("0.8.0 把用例图 ＋ 把手对齐类图");
        expect(plugin.description["zh-CN"]).toContain("系统边界可拖动与 8 方向手柄改大小");
        expect(plugin.description["zh-CN"]).toContain("「微信赞赏」funding");
        expect(plugin.keywords).toContain("boundary drag");
        expect(plugin.keywords).toContain("微信赞赏");
    });
});
