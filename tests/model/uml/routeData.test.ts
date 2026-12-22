import { describe, expect, it } from "vitest";
import { normalizeModel } from "@/model/uml/normalize";
import {
    clearLayoutOverrides,
    clearNoteLayoutOverride,
    clearRelationRouteOverride,
    deleteClassifier,
    deleteNote,
    deletePackage,
    deleteRelation,
    hasRelationRoute,
    setNoteLayoutOverride,
    setRelationRouteOverride,
    updateRelation
} from "@/model/uml/operations";
import { nextModelFile, parseProjectFile, serializeModelFile } from "@/model/uml/storage";
import { MAX_ROUTE_POINTS, UML_SCHEMA_VERSION, type Model, type RoutePoint } from "@/model/uml/types";
import { validateModel } from "@/model/uml/validate";
import { localizeReason } from "@/ui/reasonI18n";
import { cls, clone, model, pkg, rel } from "./fixtures";

function pt(x: number, y: number): RoutePoint {
    return { x, y };
}

/** Small model: two packages, three classifiers, two relations (both valid manual-route targets). */
function baseModel(): Model {
    return model({
        packages: [pkg("p1", "订单"), pkg("p2", "支付")],
        classifiers: [cls("c1", "订单", "class", "p1"), cls("c2", "支付", "class", "p2"), cls("c3", "商品", "class", "p1")],
        relations: [rel("r1", "ASSOCIATION", "c1", "c2"), rel("r2", "DEPENDENCY", "c2", "c3")]
    });
}

function withRoute(m: Model, relationId: string, points: unknown): Model {
    return { ...m, layout: { ...(m.layout ?? {}), relations: { [relationId]: points } } } as Model;
}

describe("normalizeModel — layout.relations (§14.4, AC-155)", () => {
    it("keeps valid route points in order, rounds and clamps them to ±100000", () => {
        const normalized = normalizeModel(
            withRoute(baseModel(), "r1", [
                { x: 12.6, y: -3.4 },
                { x: 0, y: 0 },
                { x: 999999, y: -999999 }
            ])
        );
        expect(normalized.layout).toEqual({
            relations: {
                r1: [pt(13, -3), pt(0, 0), pt(100000, -100000)]
            }
        });
        expect(normalizeModel(normalized)).toEqual(normalized);
    });

    it("drops unknown relation ids, non-array values and bad points while keeping the rest of the route", () => {
        const raw = baseModel() as unknown as Record<string, unknown>;
        raw.layout = {
            relations: {
                "r-missing": [pt(1, 2)],
                r1: [
                    null,
                    "nope",
                    { x: 1 },
                    { x: Number.NaN, y: 1 },
                    { x: 1, y: Number.POSITIVE_INFINITY },
                    { x: "1", y: 2 },
                    { x: 5.4, y: 6.6 },
                    { x: 7, y: 8 }
                ],
                r2: { x: 1, y: 2 }
            }
        };
        const normalized = normalizeModel(raw);
        expect(normalized.layout).toEqual({ relations: { r1: [pt(5, 7), pt(7, 8)] } });
    });

    it("keeps the first 32 valid points (bad items are skipped and do not count) and ignores the rest", () => {
        const points: unknown[] = [];
        for (let i = 0; i < 40; i += 1) {
            points.push({ x: i, y: i * 2 });
            if (i % 10 === 0) {
                points.push({ x: Number.NaN, y: 0 });
            }
        }
        const normalized = normalizeModel(withRoute(baseModel(), "r1", points));
        const kept = normalized.layout?.relations?.r1 ?? [];
        expect(MAX_ROUTE_POINTS).toBe(32);
        expect(kept).toHaveLength(32);
        expect(kept[0]).toEqual(pt(0, 0));
        expect(kept[31]).toEqual(pt(31, 62));
    });

    it("omits relations when empty / all-bad / dangling, and drops the whole layout when nothing remains", () => {
        expect(normalizeModel(withRoute(baseModel(), "r1", []))).not.toHaveProperty("layout");
        expect(normalizeModel(withRoute(baseModel(), "r1", [{ x: "x", y: "y" }]))).not.toHaveProperty("layout");
        expect(normalizeModel(withRoute(baseModel(), "r-missing", [pt(1, 2)]))).not.toHaveProperty("layout");
        const raw = baseModel() as unknown as Record<string, unknown>;
        raw.layout = { packages: { ghost: { x: 1, y: 2 } }, relations: { r1: [] } };
        expect(normalizeModel(raw)).not.toHaveProperty("layout");
    });

    it("serializes layout keys in the fixed order bounded contexts → classifiers → notes → relations", () => {
        const m = baseModel();
        m.notes = [{ id: "nt-1", text: "挂线", targetKind: "relation", targetId: "r1" }];
        m.layout = { relations: { r1: [pt(10, 20)] }, notes: { "nt-1": { x: 5, y: 6 } }, classifiers: { c1: { x: 1, y: 2 } }, packages: { p1: { x: 3, y: 4 } } };
        const normalized = normalizeModel(m);
        expect(Object.keys(normalized.layout ?? {})).toEqual(["packages", "classifiers", "notes", "relations"]);
        expect(normalized.layout?.relations).toEqual({ r1: [pt(10, 20)] });
    });

    it("keeps models without manual routes byte-identical (no relations key; schemaVersion stays 4)", () => {
        expect(UML_SCHEMA_VERSION).toBe(4);
        const plain = normalizeModel(baseModel());
        expect(plain).not.toHaveProperty("layout");
        expect(JSON.stringify(plain)).not.toContain("relations\":{");
        const withNotes = normalizeModel({
            ...baseModel(),
            notes: [{ id: "nt-1", text: "一", targetKind: "classifier", targetId: "c1" }],
            layout: { notes: { "nt-1": { x: 5, y: 6 } } }
        });
        expect(Object.keys(withNotes.layout ?? {})).toEqual(["notes"]);
        expect(JSON.stringify(withNotes)).toBe(
            '{"name":"测试模型","packages":[{"id":"p1","parentId":null,"name":"订单"},{"id":"p2","parentId":null,"name":"支付"}],"classifiers":[{"id":"c1","kind":"class","packageId":"p1","name":"订单","abstract":false,"attributes":[],"methods":[]},{"id":"c2","kind":"class","packageId":"p2","name":"支付","abstract":false,"attributes":[],"methods":[]},{"id":"c3","kind":"class","packageId":"p1","name":"商品","abstract":false,"attributes":[],"methods":[]}],"relations":[{"id":"r1","kind":"ASSOCIATION","fromId":"c1","toId":"c2","label":"","fromMultiplicity":"","toMultiplicity":""},{"id":"r2","kind":"DEPENDENCY","fromId":"c2","toId":"c3","label":"","fromMultiplicity":"","toMultiplicity":""}],"notes":[{"id":"nt-1","text":"一","targetKind":"classifier","targetId":"c1"}],"layout":{"notes":{"nt-1":{"x":5,"y":6}}}}'
        );
    });
});

describe("validateModel — routes (§14.4, AC-155)", () => {
    it("accepts valid manual routes (including exactly 32 points)", () => {
        const points = Array.from({ length: MAX_ROUTE_POINTS }, (_, i) => pt(i, i));
        expect(validateModel(withRoute(baseModel(), "r1", points))).toEqual([]);
    });

    it("reports route.relation.invalid with ownerKind relation / ownerId the key", () => {
        const issues = validateModel(withRoute(baseModel(), "r-ghost", [pt(1, 2)]));
        expect(issues).toHaveLength(1);
        expect(issues[0]).toMatchObject({
            severity: "error",
            code: "route.relation.invalid",
            message: "关系不存在",
            ownerKind: "relation",
            ownerId: "r-ghost"
        });
    });

    it("reports route.point.invalid for each non-object or non-finite point with its indexed path", () => {
        const raw = baseModel() as unknown as Record<string, unknown>;
        raw.layout = {
            relations: {
                r1: [pt(1, 2), null, { x: 1 }, { x: "1", y: 2 }, { x: Number.NaN, y: 0 }, { x: 0, y: Number.POSITIVE_INFINITY }, pt(3, 4)],
                r2: "bad"
            }
        };
        const issues = validateModel(raw as unknown as Model);
        expect(issues.map((issue) => [issue.code, issue.ownerKind, issue.ownerId, issue.path])).toEqual([
            ["route.point.invalid", "relation", "r1", "layout.relations.r1[1]"],
            ["route.point.invalid", "relation", "r1", "layout.relations.r1[2]"],
            ["route.point.invalid", "relation", "r1", "layout.relations.r1[3]"],
            ["route.point.invalid", "relation", "r1", "layout.relations.r1[4]"],
            ["route.point.invalid", "relation", "r1", "layout.relations.r1[5]"],
            ["route.point.invalid", "relation", "r2", "layout.relations.r2"]
        ]);
        expect(issues.every((issue) => issue.message === "折点坐标无效")).toBe(true);
        expect(issues.every((issue) => issue.severity === "error")).toBe(true);
    });

    it("reports route.tooMany above 32 points with ownerKind relation / ownerId the key", () => {
        const points = Array.from({ length: MAX_ROUTE_POINTS + 1 }, (_, i) => pt(i, i));
        const issues = validateModel(withRoute(baseModel(), "r1", points));
        expect(issues).toHaveLength(1);
        expect(issues[0]).toMatchObject({
            severity: "error",
            code: "route.tooMany",
            message: "折点不能超过 32 个",
            ownerKind: "relation",
            ownerId: "r1"
        });
    });

    it("emits route errors after note errors in a fixed order", () => {
        const m = baseModel();
        m.notes = [{ id: "nt-1", text: "  ", targetKind: "classifier", targetId: "c1" }];
        m.layout = { relations: { "r-ghost": [pt(1, 2)], r1: [{ x: "bad", y: 0 }] } } as unknown as Model["layout"];
        const codes = validateModel(m).map((issue) => issue.code);
        expect(codes).toEqual(["note.text.required", "route.relation.invalid", "route.point.invalid"]);
        expect(codes.indexOf("route.relation.invalid")).toBeGreaterThan(codes.indexOf("note.text.required"));
    });
});

describe("route reason localization", () => {
    it("localizes the two new validate messages for the English UI and passes zh through", () => {
        expect(localizeReason("折点坐标无效", true)).toBe("Invalid route point coordinates");
        expect(localizeReason("折点不能超过 32 个", true)).toBe("At most 32 route points are allowed");
        expect(localizeReason("关系不存在", true)).toBe("Relation does not exist");
        expect(localizeReason("折点坐标无效", false)).toBe("折点坐标无效");
        expect(localizeReason("折点不能超过 32 个", false)).toBe("折点不能超过 32 个");
    });
});

describe("route operations (§14.4, AC-155)", () => {
    it("setRelationRouteOverride rounds, clamps, truncates to 32 valid points and writes layout.relations", () => {
        const m = baseModel();
        const points: unknown[] = [{ x: 1.4, y: 2.6 }, { x: "bad", y: 0 }, { x: 200000, y: -200000 }];
        for (let i = 0; i < 40; i += 1) {
            points.push({ x: i, y: -i - 1 });
        }
        expect(setRelationRouteOverride(m, "r1", points as RoutePoint[])).toBe(true);
        const stored = m.layout?.relations?.r1 ?? [];
        expect(stored).toHaveLength(MAX_ROUTE_POINTS);
        expect(stored[0]).toEqual(pt(1, 3));
        expect(stored[1]).toEqual(pt(100000, -100000));
        expect(stored[2]).toEqual(pt(0, -1));
        expect(stored[31]).toEqual(pt(29, -30));
        expect(normalizeModel(m)).toEqual(m);
    });

    it("setRelationRouteOverride returns false and leaves the model untouched for missing relations, empty or all-invalid points (never clears an existing route)", () => {
        const m = baseModel();
        const before = JSON.stringify(m);
        expect(setRelationRouteOverride(m, "r-missing", [pt(1, 2)])).toBe(false);
        expect(setRelationRouteOverride(m, "r1", [])).toBe(false);
        expect(setRelationRouteOverride(m, "r1", [{ x: Number.NaN, y: 0 }, { x: "1", y: 2 }] as unknown as RoutePoint[])).toBe(false);
        expect(JSON.stringify(m)).toBe(before);
        expect(m).not.toHaveProperty("layout");

        expect(setRelationRouteOverride(m, "r1", [pt(10, 20)])).toBe(true);
        const withRouteJson = JSON.stringify(m);
        expect(setRelationRouteOverride(m, "r1", [])).toBe(false);
        expect(JSON.stringify(m)).toBe(withRouteJson);
        expect(m.layout?.relations?.r1).toEqual([pt(10, 20)]);
    });

    it("hasRelationRoute reports manual routes, and overwriting replaces the stored array", () => {
        const m = baseModel();
        expect(hasRelationRoute(m, "r1")).toBe(false);
        expect(setRelationRouteOverride(m, "r1", [pt(10, 20), pt(30, 40)])).toBe(true);
        expect(hasRelationRoute(m, "r1")).toBe(true);
        expect(hasRelationRoute(m, "r2")).toBe(false);
        expect(setRelationRouteOverride(m, "r1", [pt(50, 60)])).toBe(true);
        expect(m.layout?.relations?.r1).toEqual([pt(50, 60)]);
        // Stored order is preserved (no sorting / dedup).
        expect(setRelationRouteOverride(m, "r2", [pt(1, 2), pt(1, 2), pt(0, 0)])).toBe(true);
        expect(m.layout?.relations?.r2).toEqual([pt(1, 2), pt(1, 2), pt(0, 0)]);
    });

    it("keeps layout.relations after notes when serialized, and clear cleans up empty layout", () => {
        const m = baseModel();
        m.notes = [{ id: "nt-1", text: "挂线", targetKind: "relation", targetId: "r1" }];
        setNoteLayoutOverride(m, "nt-1", { x: 5, y: 6 });
        setRelationRouteOverride(m, "r1", [pt(10, 20)]);
        expect(Object.keys(m.layout ?? {})).toEqual(["notes", "relations"]);

        expect(clearRelationRouteOverride(m, "r1")).toBe(true);
        expect(m.layout).toEqual({ notes: { "nt-1": { x: 5, y: 6 } } });
        expect(clearRelationRouteOverride(m, "r1")).toBe(false);

        setRelationRouteOverride(m, "r2", [pt(1, 2)]);
        setRelationRouteOverride(m, "r1", [pt(3, 4)]);
        expect(clearRelationRouteOverride(m, "r1")).toBe(true);
        expect(m.layout?.relations).toEqual({ r2: [pt(1, 2)] });
        expect(clearNoteLayoutOverride(m, "nt-1")).toBe(true);
        expect(clearRelationRouteOverride(m, "r2")).toBe(true);
        expect(m).not.toHaveProperty("layout");
    });

    it("clearLayoutOverrides deletes every manual route", () => {
        const m = baseModel();
        setRelationRouteOverride(m, "r1", [pt(1, 2)]);
        expect(hasRelationRoute(m, "r1")).toBe(true);
        expect(clearLayoutOverrides(m)).toBe(true);
        expect(m).not.toHaveProperty("layout");
        expect(hasRelationRoute(m, "r1")).toBe(false);
    });

    it("deleteRelation clears that relation's route and keeps the others", () => {
        const m = baseModel();
        setRelationRouteOverride(m, "r1", [pt(1, 2)]);
        setRelationRouteOverride(m, "r2", [pt(3, 4)]);
        expect(deleteRelation(m, "r1")).toBe(true);
        expect(m.layout?.relations).toEqual({ r2: [pt(3, 4)] });
        expect(deleteRelation(m, "r2")).toBe(true);
        expect(m).not.toHaveProperty("layout");
    });

    it("deleteClassifier clears routes of every removed relation and keeps the rest", () => {
        const m = baseModel();
        setRelationRouteOverride(m, "r1", [pt(1, 2)]);
        setRelationRouteOverride(m, "r2", [pt(3, 4)]);
        // c3 only touches r2 → r2 is removed, r1 survives.
        expect(deleteClassifier(m, "c3")).toBe(1);
        expect(m.layout?.relations).toEqual({ r1: [pt(1, 2)] });
        // c1 touches r1 only → last route removed along with the whole layout.
        expect(deleteClassifier(m, "c1")).toBe(1);
        expect(m).not.toHaveProperty("layout");
    });

    it("deleteBounded Context clears routes of relations removed in the cascade and keeps surviving ones", () => {
        const m = baseModel();
        m.classifiers.push(cls("c4", "库存", "class", null));
        m.relations.push(rel("r3", "ASSOCIATION", "c4", "c2"));
        setRelationRouteOverride(m, "r1", [pt(1, 2)]);
        setRelationRouteOverride(m, "r2", [pt(3, 4)]);
        setRelationRouteOverride(m, "r3", [pt(5, 6)]);
        // p2 holds c2 → r1 (c1→c2) and r2 (c2→c3) removed; r3 (c4→c2) also removed.
        expect(deletePackage(m, "p2")).not.toBeNull();
        expect(m.relations).toEqual([]);
        expect(m).not.toHaveProperty("layout");

        const m2 = baseModel();
        m2.classifiers.push(cls("c4", "库存", "class", null));
        m2.relations.push(rel("r3", "ASSOCIATION", "c4", "c1"));
        setRelationRouteOverride(m2, "r1", [pt(1, 2)]);
        setRelationRouteOverride(m2, "r3", [pt(5, 6)]);
        // Deleting p2 removes c2 → r1 and r2; r3 (c4→c1) survives with its route.
        expect(deletePackage(m2, "p2")).not.toBeNull();
        expect(m2.layout?.relations).toEqual({ r3: [pt(5, 6)] });
    });

    it("updateRelation clears the route only when endpoints change and the update succeeds", () => {
        // Endpoint change (fromId) → route cleared; kind auto-switches to ASSOCIATION.
        const m = baseModel();
        setRelationRouteOverride(m, "r1", [pt(10, 20)]);
        const changed = updateRelation(m, "r1", { fromId: "c3" });
        expect(changed.ok).toBe(true);
        expect(m.layout?.relations?.r1).toBeUndefined();
        expect(m).not.toHaveProperty("layout");

        // Endpoint change (toId) → cleared.
        const m2 = baseModel();
        setRelationRouteOverride(m2, "r2", [pt(10, 20)]);
        expect(updateRelation(m2, "r2", { toId: "c1" }).ok).toBe(true);
        expect(m2.layout?.relations?.r2).toBeUndefined();

        // kind / label / multiplicity changes keep the route.
        const m3 = baseModel();
        setRelationRouteOverride(m3, "r1", [pt(10, 20)]);
        expect(updateRelation(m3, "r1", { kind: "DIRECTED_ASSOCIATION" }).ok).toBe(true);
        expect(updateRelation(m3, "r1", { label: "下单", fromMultiplicity: "1", toMultiplicity: "0..*" }).ok).toBe(true);
        expect(m3.layout?.relations?.r1).toEqual([pt(10, 20)]);

        // Rejected updates (self-loop, missing endpoint, duplicate) leave the model and route untouched.
        const m4 = baseModel();
        m4.relations.push(rel("r3", "DIRECTED_ASSOCIATION", "c1", "c2"));
        setRelationRouteOverride(m4, "r1", [pt(10, 20)]);
        const before = JSON.stringify(m4);
        expect(updateRelation(m4, "r1", { toId: "c1" }).ok).toBe(false);
        expect(updateRelation(m4, "r1", { fromId: "ghost" }).ok).toBe(false);
        expect(updateRelation(m4, "r1", { kind: "DIRECTED_ASSOCIATION" }).ok).toBe(false);
        expect(updateRelation(m4, "r1", { fromId: "c3", kind: "REALIZATION" }).ok).toBe(false);
        expect(JSON.stringify(m4)).toBe(before);
        expect(m4.layout?.relations?.r1).toEqual([pt(10, 20)]);
    });

    it("deleting a note or an unrelated classifier leaves routes intact", () => {
        const m = baseModel();
        m.notes = [
            { id: "nt-1", text: "挂线", targetKind: "relation", targetId: "r1" },
            { id: "nt-2", text: "挂类", targetKind: "classifier", targetId: "c1" }
        ];
        setRelationRouteOverride(m, "r1", [pt(10, 20)]);
        setRelationRouteOverride(m, "r2", [pt(30, 40)]);
        expect(deleteNote(m, "nt-1")).toBe(true);
        expect(m.layout?.relations).toEqual({ r1: [pt(10, 20)], r2: [pt(30, 40)] });
        expect(deleteClassifier(m, "c3")).toBe(1);
        expect(m.layout?.relations).toEqual({ r1: [pt(10, 20)] });
    });

    it("project file round-trip keeps layout.relations (schemaVersion stays 4) and deep-clones cleanly", () => {
        const m = baseModel();
        setRelationRouteOverride(m, "r1", [pt(-15, 40), pt(80, 120)]);
        const file = nextModelFile({ schemaVersion: 4, rev: 0, updatedAt: "", model: baseModel() }, m, new Date("2026-12-18T00:00:00Z"));
        expect(file.schemaVersion).toBe(4);
        const parsed = parseProjectFile(JSON.parse(serializeModelFile(file)));
        expect(parsed.ok).toBe(true);
        if (parsed.ok) {
            expect(parsed.file.schemaVersion).toBe(4);
            expect(parsed.file.model.layout?.relations).toEqual({ r1: [pt(-15, 40), pt(80, 120)] });
            expect(parsed.file.model).toEqual(normalizeModel(m));
            const reparsed = parseProjectFile(JSON.parse(serializeModelFile(parsed.file)));
            expect(reparsed.ok).toBe(true);
            if (reparsed.ok) {
                expect(serializeModelFile(reparsed.file)).toBe(serializeModelFile(parsed.file));
            }
        }
        const copied = structuredClone(m);
        setRelationRouteOverride(copied, "r1", [pt(1, 1)]);
        expect(m.layout?.relations?.r1).toEqual([pt(-15, 40), pt(80, 120)]);
    });

    it("route overrides survive clone() and validate without issues", () => {
        const m = clone(baseModel());
        setRelationRouteOverride(m, "r1", [pt(1, 2), pt(3, 4)]);
        expect(validateModel(m)).toEqual([]);
        expect(setRelationRouteOverride(m, "r2", [pt(5, 6)])).toBe(true);
        expect(m.layout?.relations).toEqual({ r1: [pt(1, 2), pt(3, 4)], r2: [pt(5, 6)] });
    });
});
