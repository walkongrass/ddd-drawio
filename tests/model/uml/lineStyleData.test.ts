import { describe, expect, it } from "vitest";
import { normalizeModel } from "@/model/uml/normalize";
import {
    addRelation,
    clearLayoutOverrides,
    commitRelationManualRoute,
    commitRelationRoutePointDeletion,
    deleteClassifier,
    deletePackage,
    deleteRelation,
    effectiveLineStyle,
    setRelationAssociationClass,
    setRelationLineStyle,
    setRelationRouteOverride,
    updateRelation
} from "@/model/uml/operations";
import { nextModelFile, parseProjectFile, serializeModelFile } from "@/model/uml/storage";
import { MAX_ROUTE_POINTS, UML_SCHEMA_VERSION, type ClassRelation, type LineStyle, type Model, type ModelFile, type ModelLayout, type RoutePoint } from "@/model/uml/types";
import { validateModel } from "@/model/uml/validate";
import { cls, clone, model, pkg, rel } from "./fixtures";

function pt(x: number, y: number): RoutePoint {
    return { x, y };
}

/** Small model: three classifiers, two relations (both valid line-style / manual-route targets). */
function baseModel(): Model {
    return model({
        classifiers: [cls("c1", "订单"), cls("c2", "支付"), cls("c3", "商品")],
        relations: [rel("r1", "ASSOCIATION", "c1", "c2"), rel("r2", "DEPENDENCY", "c2", "c3")]
    });
}

function withRoute(m: Model, relationId: string, points: RoutePoint[]): Model {
    return { ...m, layout: { ...(m.layout ?? {}), relations: { [relationId]: points } } } as Model;
}

function rawRelation(id: string, lineStyle: unknown): Record<string, unknown> {
    return { id, kind: "ASSOCIATION", fromId: "a", toId: "b", lineStyle };
}

describe("normalizeModel — relation lineStyle (§22.2.5, AC-318)", () => {
    it("keeps the exact strings straight / bend; key order is after existing fields and associationClassId", () => {
        const normalized = normalizeModel({
            name: "M",
            classifiers: [{ id: "a", name: "A" }, { id: "b", name: "B" }, { id: "c", name: "C" }],
            relations: [
                { id: "e1", kind: "ASSOCIATION", fromId: "a", toId: "b", associationClassId: "c", lineStyle: "straight" },
                { id: "e2", kind: "DEPENDENCY", fromId: "a", toId: "b", lineStyle: "bend" },
                { id: "e3", kind: "ASSOCIATION", fromId: "b", toId: "c" }
            ]
        });
        expect(normalized.relations.map((r) => r.lineStyle ?? null)).toEqual(["straight", "bend", null]);
        expect(Object.keys(normalized.relations[0])).toEqual([
            "id",
            "kind",
            "fromId",
            "toId",
            "label",
            "fromMultiplicity",
            "toMultiplicity",
            "associationClassId",
            "lineStyle"
        ]);
        expect(Object.keys(normalized.relations[1])).toEqual([
            "id",
            "kind",
            "fromId",
            "toId",
            "label",
            "fromMultiplicity",
            "toMultiplicity",
            "lineStyle"
        ]);
        expect(JSON.stringify(normalized.relations[0])).toContain('"associationClassId":"c","lineStyle":"straight"');
        expect("lineStyle" in normalized.relations[2]).toBe(false);
        expect(JSON.stringify(normalized.relations[2])).toBe(
            '{"id":"e3","kind":"ASSOCIATION","fromId":"b","toId":"c","label":"","fromMultiplicity":"","toMultiplicity":""}'
        );
    });

    it("drops every invalid value (auto, wrong case, whitespace, numbers, booleans, null, objects, arrays)", () => {
        const invalid: unknown[] = [
            "auto",
            "Auto",
            "straight ",
            " straight",
            "Straight",
            "BEND",
            "Bend",
            "",
            1,
            0,
            true,
            false,
            null,
            undefined,
            {},
            [],
            ["straight"],
            { value: "bend" }
        ];
        const raw = {
            classifiers: [{ id: "a", name: "A" }, { id: "b", name: "B" }],
            relations: invalid.map((value, index) => rawRelation(`e${index}`, value))
        };
        const normalized = normalizeModel(raw);
        expect(normalized.relations).toHaveLength(invalid.length);
        for (const relation of normalized.relations) {
            expect("lineStyle" in relation).toBe(false);
        }
        expect(JSON.stringify(normalized)).not.toContain("lineStyle");
        // Valid neighbours in the same array are unaffected.
        const mixed = normalizeModel({
            classifiers: [{ id: "a", name: "A" }, { id: "b", name: "B" }],
            relations: [rawRelation("e1", "auto"), rawRelation("e2", "bend"), rawRelation("e3", 7), rawRelation("e4", "straight")]
        });
        expect(mixed.relations.map((r) => r.lineStyle ?? null)).toEqual([null, "bend", null, "straight"]);
    });

    it("does not backfill lineStyle for old projects with bend points; normalize is idempotent", () => {
        const old = withRoute(baseModel(), "r1", [pt(10, 20), pt(30, 40)]);
        const once = normalizeModel(old);
        const twice = normalizeModel(once);
        expect(twice).toEqual(once);
        expect(JSON.stringify(twice)).toBe(JSON.stringify(once));
        expect("lineStyle" in once.relations[0]).toBe(false);
        expect(once.layout?.relations).toEqual({ r1: [pt(10, 20), pt(30, 40)] });
        // Normalizing a model that already carries lineStyle is idempotent too.
        const withStyles = baseModel();
        withStyles.relations[0].lineStyle = "straight";
        withStyles.relations[1].lineStyle = "bend";
        withStyles.layout = { relations: { r2: [pt(1, 2)] } };
        const first = normalizeModel(withStyles);
        const second = normalizeModel(first);
        expect(second).toEqual(first);
        expect(JSON.stringify(second)).toBe(JSON.stringify(first));
    });

    it("keeps old projects (bend points, no lineStyle) byte-identical through read → save; schemaVersion stays 4", () => {
        expect(UML_SCHEMA_VERSION).toBe(4);
        const m = model({
            classifiers: [cls("c1", "订单"), cls("c2", "支付"), cls("c3", "商品")],
            relations: [rel("r1", "ASSOCIATION", "c1", "c2"), rel("r2", "DEPENDENCY", "c2", "c3")],
            notes: [{ id: "nt-1", text: "一", targetKind: "relation", targetId: "r1" }],
            layout: { relations: { r1: [pt(10, 20), pt(30, 40)] } }
        });
        const prev: ModelFile = { schemaVersion: 4, rev: 3, updatedAt: "2026-12-18T00:00:00.000Z", model: m };
        const text = serializeModelFile(prev);
        const parsed = parseProjectFile(JSON.parse(text));
        expect(parsed.ok).toBe(true);
        if (parsed.ok) {
            expect(parsed.file.schemaVersion).toBe(4);
            expect(serializeModelFile(parsed.file)).toBe(text);
            expect("lineStyle" in parsed.file.model.relations[0]).toBe(false);
            expect(parsed.file.model.layout?.relations).toEqual({ r1: [pt(10, 20), pt(30, 40)] });
        }
        // A relation without lineStyle keeps the exact pre-0.9.0 serialization.
        const plain = normalizeModel(baseModel());
        expect(JSON.stringify(plain)).not.toContain("lineStyle");
        expect(JSON.stringify(plain)).toBe(JSON.stringify(baseModel()));
    });

    it("serializes only straight / bend, in the canonical key order after associationClassId", () => {
        const m = baseModel();
        m.relations[0].associationClassId = "c3";
        m.relations[0].lineStyle = "straight";
        m.relations[1].lineStyle = "bend";
        const normalized = normalizeModel(m);
        expect(JSON.stringify(normalized.relations[0])).toBe(
            '{"id":"r1","kind":"ASSOCIATION","fromId":"c1","toId":"c2","label":"","fromMultiplicity":"","toMultiplicity":"","associationClassId":"c3","lineStyle":"straight"}'
        );
        expect(JSON.stringify(normalized.relations[1])).toBe(
            '{"id":"r2","kind":"DEPENDENCY","fromId":"c2","toId":"c3","label":"","fromMultiplicity":"","toMultiplicity":"","lineStyle":"bend"}'
        );
        const file = nextModelFile({ schemaVersion: 4, rev: 0, updatedAt: "", model: baseModel() }, normalized, new Date("2026-12-21T00:00:00.000Z"));
        const parsed = parseProjectFile(JSON.parse(serializeModelFile(file)));
        expect(parsed.ok).toBe(true);
        if (parsed.ok) {
            expect(parsed.file.schemaVersion).toBe(4);
            expect(parsed.file.model.relations.map((r) => r.lineStyle)).toEqual(["straight", "bend"]);
            expect(serializeModelFile(parsed.file)).toBe(serializeModelFile(file));
        }
    });

    it("clone() and structuredClone() keep lineStyle (project copy is a deep clone)", () => {
        const m = baseModel();
        m.relations[0].lineStyle = "straight";
        m.relations[1].lineStyle = "bend";
        expect(clone(m).relations.map((r) => r.lineStyle)).toEqual(["straight", "bend"]);
        const copy = structuredClone(m);
        expect(copy.relations.map((r) => r.lineStyle)).toEqual(["straight", "bend"]);
        delete copy.relations[0].lineStyle;
        expect(m.relations[0].lineStyle).toBe("straight");
    });
});

describe("effectiveLineStyle (§22.2.5, AC-318 / AC-319)", () => {
    const relation = (extra: Partial<ClassRelation> = {}): ClassRelation => rel("r1", "ASSOCIATION", "a", "b", extra);
    const routed: ModelLayout = { relations: { r1: [pt(10, 20)] } };

    it("absent with no bend points → auto; straight → straight; bend → bend", () => {
        expect(effectiveLineStyle(relation(), undefined)).toBe("auto");
        expect(effectiveLineStyle(relation(), {})).toBe("auto");
        expect(effectiveLineStyle(relation({ lineStyle: "straight" }), undefined)).toBe("straight");
        expect(effectiveLineStyle(relation({ lineStyle: "straight" }), {})).toBe("straight");
        expect(effectiveLineStyle(relation({ lineStyle: "bend" }), undefined)).toBe("bend");
        expect(effectiveLineStyle(relation({ lineStyle: "bend" }), {})).toBe("bend");
    });

    it("old data with bend points but no lineStyle → bend", () => {
        expect(effectiveLineStyle(relation(), routed)).toBe("bend");
        // Points stored for another relation do not affect this one.
        expect(effectiveLineStyle(relation(), { relations: { other: [pt(1, 2)] } })).toBe("auto");
        // An empty point list counts as no route.
        expect(effectiveLineStyle(relation(), { relations: { r1: [] } })).toBe("auto");
    });

    it("straight wins over stored bend points; bend with points stays bend", () => {
        expect(effectiveLineStyle(relation({ lineStyle: "straight" }), routed)).toBe("straight");
        expect(effectiveLineStyle(relation({ lineStyle: "bend" }), routed)).toBe("bend");
    });

    it("treats runtime-invalid lineStyle values like an absent field (defensive)", () => {
        for (const bad of ["auto", "Straight", "", 1, null, {}] as unknown[]) {
            const bogus = { ...relation(), lineStyle: bad } as unknown as ClassRelation;
            expect(effectiveLineStyle(bogus, routed)).toBe("bend");
            expect(effectiveLineStyle(bogus, undefined)).toBe("auto");
        }
    });
});

describe("clearLayoutOverrides — reset layout also resets line styles (§22.2.4, AC-317)", () => {
    it("clears layout and every relation's lineStyle; returns true only when something was cleared", () => {
        const m = baseModel();
        m.relations[0].lineStyle = "straight";
        m.relations[1].lineStyle = "bend";
        m.layout = { classifiers: { c1: { x: 1, y: 2 } }, relations: { r2: [pt(3, 4)] } };
        expect(clearLayoutOverrides(m)).toBe(true);
        expect(m).not.toHaveProperty("layout");
        expect(m.relations.every((r) => !("lineStyle" in r))).toBe(true);
        expect(JSON.stringify(m)).not.toContain("lineStyle");
        expect(clearLayoutOverrides(m)).toBe(false);
    });

    it("clears line styles even when there is no layout, and leaves relations without lineStyle untouched", () => {
        const onlyStyle = baseModel();
        onlyStyle.relations[0].lineStyle = "straight";
        expect(clearLayoutOverrides(onlyStyle)).toBe(true);
        expect(onlyStyle).not.toHaveProperty("layout");
        expect("lineStyle" in onlyStyle.relations[0]).toBe(false);
        expect("lineStyle" in onlyStyle.relations[1]).toBe(false);
        expect(clearLayoutOverrides(onlyStyle)).toBe(false);

        const onlyLayout = baseModel();
        onlyLayout.layout = { packages: { p1: { x: 1, y: 2 } } };
        expect(clearLayoutOverrides(onlyLayout)).toBe(true);
        expect(onlyLayout).not.toHaveProperty("layout");
        expect(clearLayoutOverrides(onlyLayout)).toBe(false);
    });

    it("kind / label / multiplicity edits keep lineStyle; deleted relations leave no dangling lineStyle data", () => {
        const m = baseModel();
        m.packages.push(pkg("p1", "限界上下文"));
        m.classifiers[0].packageId = "p1";
        m.relations[0].lineStyle = "straight";
        m.relations[1].lineStyle = "bend";
        expect(updateRelation(m, "r1", { label: "下单", fromMultiplicity: "1", toMultiplicity: "0..*" }).ok).toBe(true);
        expect(updateRelation(m, "r1", { kind: "DIRECTED_ASSOCIATION" }).ok).toBe(true);
        expect(m.relations[0].lineStyle).toBe("straight");

        // deleteRelation removes the relation object (lineStyle goes with it).
        expect(deleteRelation(m, "r1")).toBe(true);
        expect(m.relations).toHaveLength(1);
        expect(m.relations[0].id).toBe("r2");
        expect(m.relations[0].lineStyle).toBe("bend");
        expect(JSON.stringify(m)).not.toContain("straight");

        // deleteClassifier cascades: removing c3 removes r2 (with its lineStyle).
        expect(deleteClassifier(m, "c3")).toBe(1);
        expect(m.relations).toEqual([]);
        expect(JSON.stringify(m)).not.toContain("lineStyle");

        // deletePackage cascade: removing the package removes its classifiers and their relations.
        const p = baseModel();
        p.packages.push(pkg("p1", "限界上下文"));
        p.classifiers[0].packageId = "p1";
        p.relations[0].lineStyle = "straight";
        p.relations[1].lineStyle = "bend";
        setRelationRouteOverride(p, "r1", [pt(5, 6)]);
        expect(deletePackage(p, "p1")).not.toBeNull();
        expect(p.relations.map((r) => r.id)).toEqual(["r2"]);
        expect(p.relations[0].lineStyle).toBe("bend");
        expect(p.layout?.relations?.r1).toBeUndefined();
        expect(JSON.stringify(p)).not.toContain("straight");
    });
});

describe("updateRelation — lineStyle patch (§22.2.4, AC-318 / AC-320)", () => {
    it("addRelation never writes a lineStyle key", () => {
        const m = baseModel();
        const res = addRelation(m, { kind: "ASSOCIATION", fromId: "c1", toId: "c3", label: "另一条" });
        expect(res.ok).toBe(true);
        if (res.ok) {
            expect("lineStyle" in res.relation).toBe(false);
            expect(res.relation.lineStyle).toBeUndefined();
        }
    });

    it("writes straight / bend, deletes on null, leaves unchanged on undefined (never leaves an undefined own key)", () => {
        const m = baseModel();
        const r1 = m.relations[0];
        expect(updateRelation(m, "r1", { lineStyle: "straight" }).ok).toBe(true);
        expect(r1.lineStyle).toBe("straight");
        expect(JSON.stringify(r1)).toBe(
            '{"id":"r1","kind":"ASSOCIATION","fromId":"c1","toId":"c2","label":"","fromMultiplicity":"","toMultiplicity":"","lineStyle":"straight"}'
        );
        expect(updateRelation(m, "r1", { lineStyle: "bend" }).ok).toBe(true);
        expect(r1.lineStyle).toBe("bend");

        // undefined leaves the current value unchanged.
        expect(updateRelation(m, "r1", { lineStyle: undefined, label: "改" }).ok).toBe(true);
        expect(r1.lineStyle).toBe("bend");
        expect(r1.label).toBe("改");

        // null deletes the field entirely (auto).
        expect(updateRelation(m, "r1", { lineStyle: null }).ok).toBe(true);
        expect("lineStyle" in r1).toBe(false);
        expect(r1.lineStyle).toBeUndefined();
        expect(updateRelation(m, "r1", { lineStyle: null }).ok).toBe(true);
        expect("lineStyle" in r1).toBe(false);

        // undefined on a relation without lineStyle never creates an own key.
        expect(updateRelation(m, "r2", { lineStyle: undefined, label: "依赖" }).ok).toBe(true);
        expect("lineStyle" in m.relations[1]).toBe(false);
        expect(m.relations[1].label).toBe("依赖");

        // Rejected updates leave lineStyle untouched.
        m.relations.push(rel("r3", "DIRECTED_ASSOCIATION", "c1", "c2"));
        expect(updateRelation(m, "r1", { lineStyle: "straight" }).ok).toBe(true);
        const before = JSON.stringify(m);
        expect(updateRelation(m, "r1", { toId: "c1", lineStyle: null }).ok).toBe(false);
        expect(updateRelation(m, "r1", { fromId: "ghost", lineStyle: "bend" }).ok).toBe(false);
        expect(updateRelation(m, "r1", { kind: "DIRECTED_ASSOCIATION", lineStyle: null }).ok).toBe(false);
        expect(updateRelation(m, "missing", { lineStyle: "bend" }).ok).toBe(false);
        expect(JSON.stringify(m)).toBe(before);
        expect(m.relations[0].lineStyle).toBe("straight");
    });

    it("keeps lineStyle when endpoints change while clearing the manual route (§22.2.4)", () => {
        const m = baseModel();
        m.classifiers.push(cls("c4", "库存"));
        m.relations[0].lineStyle = "straight";
        m.relations[1].lineStyle = "bend";
        setRelationRouteOverride(m, "r1", [pt(10, 20)]);
        setRelationRouteOverride(m, "r2", [pt(30, 40)]);
        // r1 (ASSOCIATION c1→c2) keeps its style when the endpoint changes to c4; its route is cleared.
        const changed = updateRelation(m, "r1", { toId: "c4" });
        expect(changed.ok).toBe(true);
        expect(m.relations[0].lineStyle).toBe("straight");
        expect(m.layout?.relations?.r1).toBeUndefined();
        // r2 (DEPENDENCY c2→c3) stays a valid DEPENDENCY with fromId c1, keeps "bend" and has no points left.
        const switched = updateRelation(m, "r2", { fromId: "c1" });
        expect(switched.ok).toBe(true);
        expect(m.relations[1].lineStyle).toBe("bend");
        expect(m.layout?.relations?.r2).toBeUndefined();
        expect(m).not.toHaveProperty("layout");
    });

    it("keeps lineStyle and bend points for kind / label / multiplicity / association class changes", () => {
        const m = baseModel();
        m.relations[0].lineStyle = "straight";
        m.relations[1].lineStyle = "bend";
        setRelationRouteOverride(m, "r1", [pt(10, 20)]);
        setRelationRouteOverride(m, "r2", [pt(30, 40)]);
        expect(updateRelation(m, "r1", { kind: "DIRECTED_ASSOCIATION" }).ok).toBe(true);
        expect(updateRelation(m, "r1", { label: "下单", fromMultiplicity: "1", toMultiplicity: "0..*" }).ok).toBe(true);
        expect(setRelationAssociationClass(m, "r1", "c3").ok).toBe(true);
        expect(m.relations[0].lineStyle).toBe("straight");
        expect(m.layout?.relations?.r1).toEqual([pt(10, 20)]);
        expect(updateRelation(m, "r2", { label: "依赖" }).ok).toBe(true);
        expect(m.relations[1].lineStyle).toBe("bend");
        expect(m.layout?.relations?.r2).toEqual([pt(30, 40)]);
        // Canonical key order is kept: associationClassId before lineStyle even when lineStyle came first.
        expect(Object.keys(m.relations[0])).toEqual([
            "id",
            "kind",
            "fromId",
            "toId",
            "label",
            "fromMultiplicity",
            "toMultiplicity",
            "associationClassId",
            "lineStyle"
        ]);
        const fresh = baseModel();
        expect(updateRelation(fresh, "r1", { lineStyle: "straight" }).ok).toBe(true);
        expect(setRelationAssociationClass(fresh, "r1", "c3").ok).toBe(true);
        expect(Object.keys(fresh.relations[0])).toEqual([
            "id",
            "kind",
            "fromId",
            "toId",
            "label",
            "fromMultiplicity",
            "toMultiplicity",
            "associationClassId",
            "lineStyle"
        ]);
    });
});

describe("setRelationLineStyle — line-style switch helper (§22.2.4, AC-315 / AC-316 / AC-319)", () => {
    it("returns ok: false and leaves the model untouched for unknown relations or styles", () => {
        const m = baseModel();
        const before = JSON.stringify(m);
        expect(setRelationLineStyle(m, "missing", "straight")).toEqual({ ok: false, clearedPoints: 0, changed: false });
        expect(setRelationLineStyle(m, "r1", "bogus" as LineStyle)).toEqual({ ok: false, clearedPoints: 0, changed: false });
        expect(JSON.stringify(m)).toBe(before);
    });

    it("auto ↔ straight without bend points writes / deletes the field without touching layout", () => {
        const m = baseModel();
        const r1 = m.relations[0];
        expect(setRelationLineStyle(m, "r1", "straight")).toEqual({ ok: true, clearedPoints: 0, changed: true });
        expect(r1.lineStyle).toBe("straight");
        expect(m).not.toHaveProperty("layout");
        // Re-selecting the style already in effect is a no-op.
        const straightJson = JSON.stringify(m);
        expect(setRelationLineStyle(m, "r1", "straight")).toEqual({ ok: true, clearedPoints: 0, changed: false });
        expect(JSON.stringify(m)).toBe(straightJson);
        // straight → bend keeps everything, no points created.
        expect(setRelationLineStyle(m, "r1", "bend")).toEqual({ ok: true, clearedPoints: 0, changed: true });
        expect(r1.lineStyle).toBe("bend");
        expect(m).not.toHaveProperty("layout");
        // bend → auto deletes the field (no own key left behind).
        expect(setRelationLineStyle(m, "r1", "auto")).toEqual({ ok: true, clearedPoints: 0, changed: true });
        expect("lineStyle" in r1).toBe(false);
        // auto → auto is a no-op.
        expect(setRelationLineStyle(m, "r1", "auto")).toEqual({ ok: true, clearedPoints: 0, changed: false });
        expect(JSON.stringify(m)).toBe(JSON.stringify(baseModel()));
    });

    it("switching to auto / straight clears bend points and reports how many were removed", () => {
        const m = baseModel();
        m.relations[0].lineStyle = "bend";
        m.relations[1].lineStyle = "bend";
        setRelationRouteOverride(m, "r1", [pt(1, 2), pt(3, 4), pt(5, 6)]);
        setRelationRouteOverride(m, "r2", [pt(7, 8)]);
        expect(setRelationLineStyle(m, "r1", "straight")).toEqual({ ok: true, clearedPoints: 3, changed: true });
        expect(m.relations[0].lineStyle).toBe("straight");
        expect(m.layout?.relations?.r1).toBeUndefined();
        expect(m.layout?.relations?.r2).toEqual([pt(7, 8)]);
        expect(setRelationLineStyle(m, "r2", "auto")).toEqual({ ok: true, clearedPoints: 1, changed: true });
        expect("lineStyle" in m.relations[1]).toBe(false);
        expect(m).not.toHaveProperty("layout");

        const m2 = baseModel();
        m2.relations[0].lineStyle = "straight";
        setRelationRouteOverride(m2, "r1", [pt(1, 2), pt(3, 4)]);
        expect(setRelationLineStyle(m2, "r1", "auto")).toEqual({ ok: true, clearedPoints: 2, changed: true });
        expect("lineStyle" in m2.relations[0]).toBe(false);
        expect(m2).not.toHaveProperty("layout");
    });

    it("old projects with bend points but no lineStyle: bend is a no-op, auto / straight clear the points", () => {
        const old = withRoute(baseModel(), "r1", [pt(10, 20), pt(30, 40)]);
        const before = JSON.stringify(old);
        expect(setRelationLineStyle(old, "r1", "bend")).toEqual({ ok: true, clearedPoints: 0, changed: false });
        expect(JSON.stringify(old)).toBe(before);
        expect("lineStyle" in old.relations[0]).toBe(false);

        const toStraight = withRoute(baseModel(), "r1", [pt(10, 20), pt(30, 40)]);
        expect(setRelationLineStyle(toStraight, "r1", "straight")).toEqual({ ok: true, clearedPoints: 2, changed: true });
        expect(toStraight.relations[0].lineStyle).toBe("straight");
        expect(toStraight).not.toHaveProperty("layout");

        const toAuto = withRoute(baseModel(), "r1", [pt(10, 20)]);
        expect(setRelationLineStyle(toAuto, "r1", "auto")).toEqual({ ok: true, clearedPoints: 1, changed: true });
        expect("lineStyle" in toAuto.relations[0]).toBe(false);
        expect(toAuto).not.toHaveProperty("layout");
    });

    it("hand-edited straight + bend points: straight is a no-op and keeps points; bend activates the existing points", () => {
        const m = withRoute(baseModel(), "r1", [pt(10, 20), pt(30, 40)]);
        m.relations[0].lineStyle = "straight";
        const before = JSON.stringify(m);
        expect(setRelationLineStyle(m, "r1", "straight")).toEqual({ ok: true, clearedPoints: 0, changed: false });
        expect(JSON.stringify(m)).toBe(before);
        expect(m.layout?.relations?.r1).toEqual([pt(10, 20), pt(30, 40)]);

        expect(setRelationLineStyle(m, "r1", "bend")).toEqual({ ok: true, clearedPoints: 0, changed: true });
        expect(m.relations[0].lineStyle).toBe("bend");
        expect(m.layout?.relations?.r1).toEqual([pt(10, 20), pt(30, 40)]);
        // Switching from the hand-edited state to auto clears the leftover points too.
        const m2 = withRoute(baseModel(), "r1", [pt(10, 20), pt(30, 40)]);
        m2.relations[0].lineStyle = "straight";
        expect(setRelationLineStyle(m2, "r1", "auto")).toEqual({ ok: true, clearedPoints: 2, changed: true });
        expect("lineStyle" in m2.relations[0]).toBe(false);
        expect(m2).not.toHaveProperty("layout");
    });

    it("keeps other layout overrides and never leaves undefined keys", () => {
        const m = baseModel();
        m.relations[0].lineStyle = "bend";
        setRelationRouteOverride(m, "r1", [pt(1, 2)]);
        m.layout = { ...(m.layout ?? {}), classifiers: { c1: { x: 5, y: 6 } } };
        expect(setRelationLineStyle(m, "r1", "straight").clearedPoints).toBe(1);
        expect(m.layout).toEqual({ classifiers: { c1: { x: 5, y: 6 } } });
        expect(m.relations[0].lineStyle).toBe("straight");
        expect(Object.values(m.relations[0]).every((value) => value !== undefined)).toBe(true);
    });
});

describe("commitRelationManualRoute — drag commit writes points + lineStyle bend (§22.2.4, AC-315)", () => {
    it("stores rounded / clamped / truncated points and marks the relation bend (also from straight / auto)", () => {
        const m = baseModel();
        m.relations[0].lineStyle = "straight";
        expect(commitRelationManualRoute(m, "r1", [{ x: 1.4, y: 2.6 }, { x: 200000, y: -200000 }])).toBe(true);
        expect(m.relations[0].lineStyle).toBe("bend");
        expect(m.layout?.relations?.r1).toEqual([pt(1, 3), pt(100000, -100000)]);
        const many: RoutePoint[] = [];
        for (let i = 0; i < 40; i += 1) {
            many.push(pt(i, -i));
        }
        expect(commitRelationManualRoute(m, "r2", many)).toBe(true);
        expect(m.layout?.relations?.r2).toHaveLength(MAX_ROUTE_POINTS);
        expect(m.relations[1].lineStyle).toBe("bend");
        // Already bend → unchanged.
        expect(commitRelationManualRoute(m, "r1", [pt(9, 9)])).toBe(true);
        expect(m.relations[0].lineStyle).toBe("bend");
        expect(m.layout?.relations?.r1).toEqual([pt(9, 9)]);
        expect(validateModel(m)).toEqual([]);
    });

    it("returns false without touching points or lineStyle for missing relations, empty or all-invalid points", () => {
        const m = baseModel();
        m.relations[0].lineStyle = "straight";
        const before = JSON.stringify(m);
        expect(commitRelationManualRoute(m, "missing", [pt(1, 2)])).toBe(false);
        expect(commitRelationManualRoute(m, "r1", [])).toBe(false);
        expect(commitRelationManualRoute(m, "r1", [{ x: Number.NaN, y: 0 }, { x: "1", y: 2 }] as unknown as RoutePoint[])).toBe(false);
        expect(JSON.stringify(m)).toBe(before);
        expect(m.relations[0].lineStyle).toBe("straight");
        expect(m).not.toHaveProperty("layout");

        // Existing bend route + lineStyle are kept when an invalid commit arrives.
        const withRouteModel = withRoute(baseModel(), "r1", [pt(5, 6)]);
        const beforeRoute = JSON.stringify(withRouteModel);
        expect(commitRelationManualRoute(withRouteModel, "r1", [])).toBe(false);
        expect(JSON.stringify(withRouteModel)).toBe(beforeRoute);
    });

    it("keeps the canonical key order (associationClassId before lineStyle)", () => {
        const m = baseModel();
        expect(setRelationAssociationClass(m, "r1", "c3").ok).toBe(true);
        expect(commitRelationManualRoute(m, "r1", [pt(10, 20)])).toBe(true);
        expect(Object.keys(m.relations[0])).toEqual([
            "id",
            "kind",
            "fromId",
            "toId",
            "label",
            "fromMultiplicity",
            "toMultiplicity",
            "associationClassId",
            "lineStyle"
        ]);
    });
});

describe("commitRelationRoutePointDeletion — delete a bend point helper (§22.2.4, AC-316)", () => {
    it("remaining > 0 keeps the points and marks the relation bend", () => {
        const m = baseModel();
        m.relations[0].lineStyle = "bend";
        setRelationRouteOverride(m, "r1", [pt(1, 2), pt(3, 4)]);
        expect(commitRelationRoutePointDeletion(m, "r1", [pt(3, 4)])).toBe(true);
        expect(m.relations[0].lineStyle).toBe("bend");
        expect(m.layout?.relations?.r1).toEqual([pt(3, 4)]);
        // Works from a hand-edited straight + points relation too.
        m.relations[0].lineStyle = "straight";
        expect(commitRelationRoutePointDeletion(m, "r1", [pt(9, 9), pt(10, 10)])).toBe(true);
        expect(m.relations[0].lineStyle).toBe("bend");
        expect(m.layout?.relations?.r1).toEqual([pt(9, 9), pt(10, 10)]);
    });

    it("remaining 0 clears the route and returns the relation to auto (lineStyle deleted)", () => {
        const m = baseModel();
        m.relations[0].lineStyle = "bend";
        m.relations[1].lineStyle = "bend";
        setRelationRouteOverride(m, "r1", [pt(1, 2)]);
        setRelationRouteOverride(m, "r2", [pt(3, 4)]);
        expect(commitRelationRoutePointDeletion(m, "r1", [])).toBe(true);
        expect(m.layout?.relations?.r1).toBeUndefined();
        expect(m.layout?.relations?.r2).toEqual([pt(3, 4)]);
        expect("lineStyle" in m.relations[0]).toBe(false);
        expect(m.relations[1].lineStyle).toBe("bend");
        expect(commitRelationRoutePointDeletion(m, "r2", [])).toBe(true);
        expect(m).not.toHaveProperty("layout");
        expect("lineStyle" in m.relations[1]).toBe(false);
        expect(JSON.stringify(m)).not.toContain("lineStyle");

        // Hand-edited straight + points: deleting the last point still returns to auto.
        const straight = withRoute(baseModel(), "r1", [pt(1, 2)]);
        straight.relations[0].lineStyle = "straight";
        expect(commitRelationRoutePointDeletion(straight, "r1", [])).toBe(true);
        expect("lineStyle" in straight.relations[0]).toBe(false);
        expect(straight).not.toHaveProperty("layout");
    });

    it("returns false without touching the model for missing relations or all-invalid remaining points", () => {
        const m = baseModel();
        m.relations[0].lineStyle = "straight";
        const before = JSON.stringify(m);
        expect(commitRelationRoutePointDeletion(m, "missing", [])).toBe(false);
        expect(commitRelationRoutePointDeletion(m, "r1", [{ x: Number.NaN, y: 0 }] as unknown as RoutePoint[])).toBe(false);
        expect(JSON.stringify(m)).toBe(before);
        expect(m.relations[0].lineStyle).toBe("straight");
    });
});
