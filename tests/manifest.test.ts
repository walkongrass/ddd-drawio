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

const REWARD_URL = "https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.8.1/images/wechat-reward.png";
const REWARD_SHA256 = "a87b5276f8eb352577b24da479a1ba6cc113d491a6062df87a7e8bf5de2f0989";

const plugin = JSON.parse(readFileSync("plugin.json", "utf8")) as PluginManifest;
const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };
const readmeZh = readFileSync("README.zh-CN.md", "utf8");
const readmeEn = readFileSync("README.md", "utf8");
const viteConfig = readFileSync("vite.config.ts", "utf8");

describe("manifest, funding and packaging (v1.12 §21.10, AC-311; 0.8.1)", () => {
    it("plugin.json and package.json are version 0.8.1", () => {
        expect(plugin.version).toBe("0.8.1");
        expect(pkg.version).toBe("0.8.1");
    });

    it("plugin.json carries the 微信赞赏 funding link pinned to tag 0.8.1 (same shape as daily-todo-kanban 1.5.10)", () => {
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

    it("both READMEs are version 0.8.1, pin every image (incl. the reward QR) to @0.8.1 and state the boundary compatibility note", () => {
        expect(readmeZh).toContain("版本 0.8.1");
        expect(readmeEn).toContain("Version 0.8.1");
        expect(readmeZh).toContain(`](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.8.1/images/wechat-reward.png)`);
        expect(readmeEn).toContain(`](https://gcore.jsdelivr.net/gh/walkongrass/ddd-drawio@0.8.1/images/wechat-reward.png)`);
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
    });

    it("plugin.json description (en + zh) is a concise, stable intro — no per-version changelog (0.8.1)", () => {
        // Owner 2026-12-21 09:03: trim the marketplace description; keep the README screenshots.
        expect(plugin.description.default.length).toBeLessThanOrEqual(400);
        expect(plugin.description["zh-CN"].length).toBeLessThanOrEqual(200);
        expect(plugin.description.default).toContain("class diagrams");
        expect(plugin.description.default).toContain("use case diagrams");
        expect(plugin.description.default).toContain(".drawio");
        expect(plugin.description["zh-CN"]).toContain("类图");
        expect(plugin.description["zh-CN"]).toContain("用例图");
        expect(plugin.description["zh-CN"]).toContain(".drawio");
        expect(plugin.description.default).not.toMatch(/Version \d+\.\d+\.\d+|New in \d/);
        expect(plugin.description["zh-CN"]).not.toMatch(/\d+\.\d+\.\d+/);
        expect(plugin.keywords).toContain("boundary drag");
        expect(plugin.keywords).toContain("微信赞赏");
    });
});
