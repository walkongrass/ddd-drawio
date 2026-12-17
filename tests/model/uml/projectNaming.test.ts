import { describe, expect, it } from "vitest";
import {
    PROJECT_NAME_MAX,
    suggestCopyProjectName,
    suggestNewProjectName,
    truncateProjectName
} from "@/model/uml/projectNaming";

describe("truncateProjectName", () => {
    it("keeps names within 60 Unicode code points without splitting surrogate pairs", () => {
        expect(PROJECT_NAME_MAX).toBe(60);
        expect(truncateProjectName("短名")).toBe("短名");
        const exact = "a".repeat(60);
        expect(truncateProjectName(exact)).toBe(exact);
        expect(truncateProjectName("a".repeat(75))).toBe("a".repeat(60));
        const emoji = "😀".repeat(70);
        const cut = truncateProjectName(emoji);
        expect(Array.from(cut)).toHaveLength(60);
        expect(cut).toBe("😀".repeat(60));
    });
});

describe("suggestNewProjectName", () => {
    it("uses the base name when it is free", () => {
        expect(suggestNewProjectName([], "未命名工程")).toBe("未命名工程");
        expect(suggestNewProjectName(["订单", "库存"], "未命名工程")).toBe("未命名工程");
        expect(suggestNewProjectName([], "Untitled")).toBe("Untitled");
    });

    it("appends an increasing number on collisions", () => {
        expect(suggestNewProjectName(["未命名工程"], "未命名工程")).toBe("未命名工程 2");
        expect(suggestNewProjectName(["未命名工程", "未命名工程 2"], "未命名工程")).toBe("未命名工程 3");
        expect(suggestNewProjectName(["未命名工程", "未命名工程 3"], "未命名工程")).toBe("未命名工程 2");
        expect(suggestNewProjectName(["Untitled", "Untitled 2"], "Untitled")).toBe("Untitled 3");
    });

    it("caps the candidate at 60 code points before the collision check", () => {
        const base = "名".repeat(60);
        expect(suggestNewProjectName([], base)).toBe(base);
        const second = suggestNewProjectName([base], base);
        expect(Array.from(second)).toHaveLength(60);
        expect(second.endsWith(" 2")).toBe(true);
        const third = suggestNewProjectName([base, second], base);
        expect(Array.from(third)).toHaveLength(60);
        expect(third.endsWith(" 3")).toBe(true);
        expect(third).not.toBe(second);
    });
});

describe("suggestCopyProjectName", () => {
    it("forms the copy name from the source name and the localized suffix", () => {
        expect(suggestCopyProjectName([], "订单", "未命名工程", " 副本")).toBe("订单 副本");
        expect(suggestCopyProjectName([], "Order", "Untitled", " Copy")).toBe("Order Copy");
        expect(suggestCopyProjectName(["订单", "库存"], "订单", "未命名工程", " 副本")).toBe("订单 副本");
    });

    it("appends an increasing number after the suffix on collisions", () => {
        expect(suggestCopyProjectName(["订单 副本"], "订单", "未命名工程", " 副本")).toBe("订单 副本 2");
        expect(suggestCopyProjectName(["订单 副本", "订单 副本 2"], "订单", "未命名工程", " 副本")).toBe("订单 副本 3");
        expect(suggestCopyProjectName(["Order Copy"], "Order", "Untitled", " Copy")).toBe("Order Copy 2");
    });

    it("falls back to the base name when the source name is empty or blank", () => {
        expect(suggestCopyProjectName([], "", "未命名工程", " 副本")).toBe("未命名工程 副本");
        expect(suggestCopyProjectName([], "   ", "未命名工程", " 副本")).toBe("未命名工程 副本");
        expect(suggestCopyProjectName([], "  ", "Untitled", " Copy")).toBe("Untitled Copy");
        expect(suggestCopyProjectName(["未命名工程 副本"], "", "未命名工程", " 副本")).toBe("未命名工程 副本 2");
    });

    it("trims the source name and keeps the whole candidate within 60 code points", () => {
        expect(suggestCopyProjectName([], "  订单  ", "未命名工程", " 副本")).toBe("订单 副本");
        const longSource = "名".repeat(60);
        const first = suggestCopyProjectName([], longSource, "未命名工程", " 副本");
        expect(Array.from(first)).toHaveLength(60);
        expect(first.endsWith(" 副本")).toBe(true);
        const second = suggestCopyProjectName([first], longSource, "未命名工程", " 副本");
        expect(Array.from(second)).toHaveLength(60);
        expect(second.endsWith(" 副本 2")).toBe(true);
        expect(second).not.toBe(first);
    });
});
