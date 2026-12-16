import { describe, expect, it } from "vitest";
import {
    MXFILE_AGENT,
    MXFILE_HOST,
    MXFILE_VERSION,
    buildMxfile,
    edge,
    escapeAttr,
    escapeHtml,
    legendEdge,
    num,
    vertex
} from "@/model/drawio/xml";

describe("escapeHtml (layer 1)", () => {
    it("escapes the five HTML specials and normalizes newlines/control characters", () => {
        expect(escapeHtml(`Order & Billing <v2>`)).toBe("Order &amp; Billing &lt;v2&gt;");
        expect(escapeHtml(`"quote" 'apostrophe'`)).toBe("&quot;quote&quot; &#39;apostrophe&#39;");
        expect(escapeHtml("a\r\nb\rc")).toBe("a\nb\nc");
        // XML-invalid controls are removed; tab and newline survive.
        const dirty = "a" + String.fromCharCode(0, 8, 11, 12) + "c" + String.fromCharCode(31) + "f\tg\nh";
        expect(escapeHtml(dirty)).toBe("acf\tg\nh");
    });

    it("keeps Chinese, emoji, math symbols and quotes intact after escaping", () => {
        const text = `优惠规则 "满减 & 折扣" <Rule> · 订单金额 = Σ 订单行成交价 − 优惠金额 🚀`;
        const escaped = escapeHtml(text);
        expect(escaped).toContain("&quot;满减 &amp; 折扣&quot;");
        expect(escaped).toContain("&lt;Rule&gt;");
        expect(escaped).toContain("Σ");
        expect(escaped).toContain("🚀");
        // Simulate innerHTML decoding: parse the escaped HTML into a text node.
        const div = document.createElement("div");
        div.innerHTML = escaped;
        expect(div.textContent).toBe(text);
    });
});

describe("escapeAttr (layer 2) and num", () => {
    it("escapes XML attribute characters and encodes newlines", () => {
        expect(escapeAttr(`<b a="x">'y' & z</b>\n`)).toBe(
            "&lt;b a=&quot;x&quot;&gt;&#39;y&#39; &amp; z&lt;/b&gt;&#xa;"
        );
        expect(escapeAttr("a\r\nb")).toBe("a&#xa;b");
    });

    it("formats coordinates deterministically", () => {
        expect(num(40)).toBe("40");
        expect(num(14.5)).toBe("14.5");
        expect(num(14.567)).toBe("14.6");
        expect(num(-0)).toBe("0");
        expect(num(0.04)).toBe("0");
    });
});

describe("two-layer escaping round trip through XML", () => {
    function parseCellValue(xml: string, id: string): string {
        const doc = new DOMParser().parseFromString(xml, "text/xml");
        const cell = doc.querySelector(`mxCell[id="${id}"]`);
        expect(cell).not.toBeNull();
        return cell?.getAttribute("value") ?? "";
    }

    it("XML-decodes to the HTML-escaped markup and innerHTML restores the user text", () => {
        const user = `Order & Billing <v2> "quotes" 'single'`;
        const html = `<b>${escapeHtml(user)}</b>`;
        const xml = buildMxfile({
            modified: "2026-12-16T03:30:00.000Z",
            diagrams: [
                {
                    id: "context-map",
                    name: "上下文映射",
                    width: 400,
                    height: 200,
                    cells: [vertex("v1", "1", html, "text;html=1;", 10, 10, 100, 30)]
                }
            ]
        });

        const value = parseCellValue(xml, "v1");
        // After XML parsing the attribute still holds the HTML markup.
        expect(value).toBe("<b>Order &amp; Billing &lt;v2&gt; &quot;quotes&quot; &#39;single&#39;</b>");
        // Drawing it with html=1 yields exactly the user text.
        const div = document.createElement("div");
        div.innerHTML = value;
        expect(div.textContent).toBe(user);
        // The raw file contains the double-escaped ampersands.
        expect(xml).toContain("&amp;lt;v2&amp;gt;");
        expect(xml).toContain("&amp;quot;quotes&amp;quot;");
        expect(xml).toContain("&amp;#39;single&amp;#39;");
    });

    it("round-trips the spike regression strings", () => {
        for (const text of [
            `优惠规则 "满减 & 折扣" <Rule>`,
            `对接外部物流's 轨迹与面单 & 回传`,
            `ACL · 运单 & 轨迹回传`,
            `订单金额 = Σ 订单行成交价 − 优惠金额`
        ]) {
            const xml = buildMxfile({
                modified: "t",
                diagrams: [
                    {
                        id: "context-map",
                        name: "上下文映射",
                        width: 100,
                        height: 100,
                        cells: [vertex("v1", "1", escapeHtml(text), "text;html=1;", 0, 0, 10, 10)]
                    }
                ]
            });
            const value = parseCellValue(xml, "v1");
            const div = document.createElement("div");
            div.innerHTML = value;
            expect(div.textContent).toBe(text);
        }
    });

    it("strips control characters and keeps emoji in the serialized document", () => {
        const text = `A${String.fromCharCode(1)}B${String.fromCharCode(7)}C\nD 🚀 ${"长".repeat(300)}`;
        const xml = buildMxfile({
            modified: "t",
            diagrams: [
                {
                    id: "context-map",
                    name: "x",
                    width: 100,
                    height: 100,
                    cells: [vertex("v1", "1", `<b>${escapeHtml(text)}</b>`, "text;html=1;", 0, 0, 10, 10)]
                }
            ]
        });
        const value = parseCellValue(xml, "v1");
        const div = document.createElement("div");
        div.innerHTML = value;
        expect(div.textContent).toBe(`ABC\nD 🚀 ${"长".repeat(300)}`);
    });
});

describe("buildMxfile structure", () => {
    it("writes the fixed header, layer cells and both edge forms deterministically", () => {
        const spec = {
            modified: "2026-12-16T03:30:00.000Z",
            diagrams: [
                {
                    id: "context-map",
                    name: "上下文映射",
                    width: 912,
                    height: 530,
                    cells: [
                        vertex("a", "1", "A", "rounded=1;", 10, 20.5, 100, 40),
                        edge("e1", "1", "label", "edgeStyle=none;", "a", "b"),
                        legendEdge("leg", "", "edgeStyle=none;", { x: 1, y: 2 }, { x: 47, y: 2 })
                    ]
                }
            ]
        };
        const first = buildMxfile(spec);
        const second = buildMxfile(spec);
        expect(first).toBe(second);
        expect(first.startsWith("<mxfile ")).toBe(true);
        expect(first).toContain(`host="${MXFILE_HOST}"`);
        expect(first).toContain(`agent="${MXFILE_AGENT}"`);
        expect(first).toContain(`version="${MXFILE_VERSION}"`);
        expect(first).toContain('modified="2026-12-16T03:30:00.000Z"');
        expect(first).toContain('type="device"');
        expect(first).toContain('<mxCell id="0" />');
        expect(first).toContain('<mxCell id="1" parent="0" />');
        expect(first).toContain('<mxGeometry x="10" y="20.5" width="100" height="40" as="geometry" />');
        expect(first).toContain('edge="1" parent="1" source="a" target="b"');
        expect(first).toContain('<mxPoint x="1" y="2" as="sourcePoint" />');
        expect(first).toContain('<mxPoint x="47" y="2" as="targetPoint" />');
        expect(first.endsWith("</mxfile>\n")).toBe(true);
        // No XML declaration and no BOM, per technical plan.
        expect(first.startsWith("<?xml")).toBe(false);
        expect(first.charCodeAt(0)).toBe("<".charCodeAt(0));
    });
});
