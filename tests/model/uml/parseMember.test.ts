import { describe, expect, it } from "vitest";
import { isEmptyParsedMember, memberFontStyle, parseMember, singleLineText } from "@/model/uml/parseMember";

describe("parseMember — visibility and display (spec §3.1)", () => {
    it("parses the four visibility marks and keeps the canonical display", () => {
        expect(parseMember("- id: UUID")).toEqual({ display: "- id: UUID", vis: "-", isStatic: false, isAbstract: false });
        expect(parseMember("+ addItem(productId: UUID, qty: int): void")).toEqual({
            display: "+ addItem(productId: UUID, qty: int): void",
            vis: "+",
            isStatic: false,
            isAbstract: false
        });
        expect(parseMember("# protectedField: int")).toMatchObject({ display: "# protectedField: int", vis: "#" });
        expect(parseMember("~ pkgField: int")).toMatchObject({ display: "~ pkgField: int", vis: "~" });
    });

    it("adds the space after the visibility mark when the user wrote none", () => {
        expect(parseMember("-id: UUID")).toMatchObject({ display: "- id: UUID", vis: "-" });
        expect(parseMember("+   method(): void")).toMatchObject({ display: "+ method(): void", vis: "+" });
    });

    it("returns vis null and the text unchanged when no mark is present", () => {
        expect(parseMember("id: UUID")).toEqual({ display: "id: UUID", vis: null, isStatic: false, isAbstract: false });
        expect(parseMember("addItem(): void")).toMatchObject({ display: "addItem(): void", vis: null });
    });

    it("keeps types, defaults, parameter lists and generics verbatim", () => {
        expect(parseMember("- retry: int = 3").display).toBe("- retry: int = 3");
        expect(parseMember("- items: List<OrderItem>").display).toBe("- items: List<OrderItem>");
        expect(parseMember("+ addItem(productId: UUID, qty: int): void").display).toBe("+ addItem(productId: UUID, qty: int): void");
        expect(parseMember("+ isAvailable(): boolean").display).toBe("+ isAvailable(): boolean");
    });

    it("collapses whitespace runs and trims around the line", () => {
        expect(parseMember("   -   id  :   UUID   ").display).toBe("- id : UUID");
        expect(parseMember("+   pay( orderId:  UUID )  :  Result").display).toBe("+ pay( orderId: UUID ) : Result");
    });

    it("handles empty and whitespace-only lines", () => {
        expect(parseMember("")).toEqual({ display: "", vis: null, isStatic: false, isAbstract: false });
        expect(parseMember("   ")).toEqual({ display: "", vis: null, isStatic: false, isAbstract: false });
        expect(isEmptyParsedMember(parseMember(""))).toBe(true);
        expect(isEmptyParsedMember(parseMember("- x"))).toBe(false);
    });
});

describe("parseMember — {static} / {abstract} markers", () => {
    it("removes {static} anywhere (case-insensitive) and reports isStatic", () => {
        expect(parseMember("{static} + create(customerId: UUID): Order")).toEqual({
            display: "+ create(customerId: UUID): Order",
            vis: "+",
            isStatic: true,
            isAbstract: false
        });
        expect(parseMember("+ {STATIC} create(): Order")).toMatchObject({ display: "+ create(): Order", isStatic: true, vis: "+" });
        expect(parseMember("+ create(): Order {Static}")).toMatchObject({ display: "+ create(): Order", isStatic: true });
    });

    it("removes {abstract} anywhere (case-insensitive) and reports isAbstract", () => {
        expect(parseMember("~ {abstract} + validate(): boolean")).toMatchObject({
            display: "~ + validate(): boolean",
            vis: "~",
            isAbstract: true
        });
        expect(parseMember("validate(): boolean {ABSTRACT}")).toMatchObject({ display: "validate(): boolean", isAbstract: true });
    });

    it("sets both flags when both markers appear; italic wins over underline", () => {
        const parsed = parseMember("{abstract} {static} + run(): void");
        expect(parsed).toMatchObject({ display: "+ run(): void", isStatic: true, isAbstract: true });
        expect(memberFontStyle(parsed)).toEqual({ italic: true, underline: false });
    });

    it("maps static-only to underline and plain lines to neither", () => {
        expect(memberFontStyle(parseMember("{static} + x(): void"))).toEqual({ italic: false, underline: true });
        expect(memberFontStyle(parseMember("{abstract} + x(): void"))).toEqual({ italic: true, underline: false });
        expect(memberFontStyle(parseMember("+ x(): void"))).toEqual({ italic: false, underline: false });
    });

    it("removes every occurrence and leaves a marker-only line empty", () => {
        const parsed = parseMember("{static} {static} + go()");
        expect(parsed).toMatchObject({ display: "+ go()", isStatic: true });
        const onlyMarker = parseMember("{static}");
        expect(onlyMarker).toEqual({ display: "", vis: null, isStatic: true, isAbstract: false });
        expect(isEmptyParsedMember(onlyMarker)).toBe(true);
    });

    it("accepts arbitrary non-empty text without throwing", () => {
        expect(() => parseMember("- ??? ((( <<< >>>")).not.toThrow();
        expect(parseMember("- ??? ((( <<< >>>").display).toBe("- ??? ((( <<< >>>");
        expect(parseMember("weird {notamarker} text").display).toBe("weird {notamarker} text");
    });
});

describe("singleLineText", () => {
    it("turns newlines, tabs and control characters into spaces and preserves empty text", () => {
        expect(singleLineText("a\nb")).toBe("a b");
        expect(singleLineText("a\r\nb\rc\td")).toBe("a b c d");
        expect(singleLineText("a\u0000b\u001fc")).toBe("a b c");
        expect(singleLineText("")).toBe("");
        expect(singleLineText("- id: UUID")).toBe("- id: UUID");
    });
});
