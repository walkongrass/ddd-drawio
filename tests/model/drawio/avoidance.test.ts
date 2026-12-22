import { describe, expect, it } from "vitest";
import {
    AVOID_GAP,
    AVOID_MAX_MOVES,
    AVOID_RINGS,
    AVOID_STEP,
    layoutConflicts,
    legalizeModel,
    type LegalizeResult
} from "@/model/drawio/avoidance";
import { computeClassLayout, type Box } from "@/model/drawio/classLayout";
import { clearLayoutOverrides, setClassifierLayoutOverride, setPackageLayoutOverride } from "@/model/uml/operations";
import { createSampleModel } from "@/model/uml/sample";
import type { Classifier, MemberLine, Model, Note, PackageNode } from "@/model/uml/types";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function lines(prefix: string, texts: string[]): MemberLine[] {
    return texts.map((text, index) => ({ id: `${prefix}-${index + 1}`, text }));
}

function cls(
    id: string,
    name: string,
    packageId: string | null,
    attrs: string[] = [],
    methods: string[] = [],
    kind: "class" | "interface" = "class"
): Classifier {
    return {
        id,
        kind,
        packageId,
        name,
        abstract: false,
        attributes: lines(`${id}-a`, attrs),
        methods: lines(`${id}-m`, methods)
    };
}

function pkg(id: string, name: string, parentId: string | null = null): PackageNode {
    return { id, parentId, name };
}

function note(id: string, targetId: string, text = "备注"): Note {
    return { id, text, targetKind: "classifier", targetId };
}

function clone<T>(value: T): T {
    return JSON.parse(JSON.stringify(value)) as T;
}

/** Applies a legalize result the way the commit layer will: one existing operations setter per entry. */
function applyResult(model: Model, result: LegalizeResult): Model {
    const next = clone(model);
    for (const [id, override] of Object.entries(result.classifiers)) {
        setClassifierLayoutOverride(next, id, override);
    }
    for (const [id, patch] of Object.entries(result.packages)) {
        setPackageLayoutOverride(next, id, patch);
    }
    return next;
}

/**
 * Independent conflict oracle (§17.2): shapes = classifier boxes (model order) then package boxes
 * (pkgOrder); two non-containment shapes conflict when their gap is < 8px.
 */
function oracleConflicts(model: Model, lang: "zh" | "en" = "zh"): Array<[string, string]> {
    const lay = computeClassLayout(model, lang);
    const parentOf = new Map(model.packages.map((p) => [p.id, p.parentId]));
    const pkgOfClassifier = new Map(model.classifiers.map((c) => [c.id, c.packageId]));
    interface OShape {
        key: string;
        kind: "node" | "pkg";
        id: string;
        box: Box;
    }
    const shapes: OShape[] = [];
    for (const c of model.classifiers) {
        const box = lay.boxes[c.id];
        if (box) {
            shapes.push({ key: `node:${c.id}`, kind: "node", id: c.id, box });
        }
    }
    for (const id of lay.pkgOrder) {
        const box = lay.pkgBoxes[id];
        if (box) {
            shapes.push({ key: `pkg:${id}`, kind: "pkg", id, box });
        }
    }
    const isInPkg = (pkgId: string, sh: OShape): boolean => {
        let cur: string | null = sh.kind === "node" ? (pkgOfClassifier.get(sh.id) ?? null) : (parentOf.get(sh.id) ?? null);
        let guard = 0;
        while (cur !== null && guard++ < 100) {
            if (cur === pkgId) {
                return true;
            }
            cur = parentOf.get(cur) ?? null;
        }
        return false;
    };
    const out: Array<[string, string]> = [];
    for (let i = 0; i < shapes.length; i += 1) {
        for (let j = i + 1; j < shapes.length; j += 1) {
            const a = shapes[i];
            const b = shapes[j];
            if (a.kind === "pkg" && isInPkg(a.id, b)) {
                continue;
            }
            if (b.kind === "pkg" && isInPkg(b.id, a)) {
                continue;
            }
            const A = a.box;
            const B = b.box;
            if (A.x < B.x + B.w + AVOID_GAP && A.x + A.w + AVOID_GAP > B.x && A.y < B.y + B.h + AVOID_GAP && A.y + A.h + AVOID_GAP > B.y) {
                out.push([a.key, b.key]);
            }
        }
    }
    return out;
}

/** Model with two root packages (empty): p1 auto at (28,28,172,50), p2 optionally manual. */
function twoPackages(p2Override?: { x?: number; y?: number; w?: number; h?: number }): Model {
    const model: Model = {
        name: "限界上下文测试",
        packages: [pkg("p1", "P1"), pkg("p2", "P2")],
        classifiers: [],
        relations: []
    };
    if (p2Override) {
        model.layout = { packages: { p2: { ...p2Override } } };
    }
    return model;
}

/** Two unassigned classes u1/u2 (152×58 natural) with optional manual overrides. */
function twoUnassigned(overrides?: Record<string, { x: number; y: number; w?: number; h?: number }>): Model {
    const model: Model = {
        name: "未归属测试",
        packages: [],
        classifiers: [cls("u1", "U1", null), cls("u2", "U2", null)],
        relations: []
    };
    if (overrides) {
        model.layout = { classifiers: { ...overrides } };
    }
    return model;
}

/** Minimal p1 package model (V20 layout): p1 root with classes a/b/c (short names → 152×58). */
function miniModel(opts: { p1Manual?: boolean; manual?: Record<string, { x: number; y: number; w?: number; h?: number }>; aAttrs?: string[]; order?: string[] } = {}): Model {
    const order = opts.order ?? ["a", "b", "c"];
    const model: Model = {
        name: "P 限界上下文测试",
        packages: [pkg("p1", "P1")],
        classifiers: order.map((id) => cls(id, id.toUpperCase(), "p1", id === "a" ? (opts.aAttrs ?? []) : [])),
        relations: []
    };
    if (opts.p1Manual !== false) {
        model.layout = { packages: { p1: { x: 28, y: 28 } }, classifiers: { ...(opts.manual ?? {}) } };
    } else if (opts.manual) {
        model.layout = { classifiers: { ...opts.manual } };
    }
    return model;
}

// ---------------------------------------------------------------------------
// §17.2 / §17.7 constants, conflict predicate and layoutConflicts
// ---------------------------------------------------------------------------

describe("avoidance constants (v1.8 §17.2 / §17.7)", () => {
    it("uses the 8px gap rule, 8px grid step, 320 rings and an 80-step move cap", () => {
        expect(AVOID_GAP).toBe(8);
        expect(AVOID_STEP).toBe(8);
        expect(AVOID_RINGS).toBe(320);
        expect(AVOID_MAX_MOVES).toBe(80);
    });
});

describe("conflict predicate & layoutConflicts (AC-173)", () => {
    it("pure automatic sample model has 0 conflicts in zh and en", () => {
        const model = createSampleModel();
        expect(layoutConflicts(model)).toEqual([]);
        expect(oracleConflicts(model)).toEqual([]);
        expect(layoutConflicts(model, "en")).toEqual([]);
    });

    it("two unassigned classes with an exact 8px horizontal gap do not conflict", () => {
        // u1 152 wide; u2 at x = 152 + 8 → gap 8.
        const model = twoUnassigned({ u1: { x: 0, y: 0 }, u2: { x: 160, y: 0 } });
        expect(layoutConflicts(model)).toEqual([]);
    });

    it("a 7px gap (no intersection) is already a conflict", () => {
        const model = twoUnassigned({ u1: { x: 0, y: 0 }, u2: { x: 159, y: 0 } });
        expect(layoutConflicts(model)).toEqual([["node:u1", "node:u2"]]);
    });

    it("overlapping classes conflict", () => {
        const model = twoUnassigned({ u1: { x: 0, y: 0 }, u2: { x: 100, y: 0 } });
        expect(layoutConflicts(model)).toEqual([["node:u1", "node:u2"]]);
    });

    it("vertical gap: 8px is fine, 7px conflicts (58px tall class)", () => {
        expect(layoutConflicts(twoUnassigned({ u1: { x: 0, y: 0 }, u2: { x: 0, y: 66 } }))).toEqual([]);
        expect(layoutConflicts(twoUnassigned({ u1: { x: 0, y: 0 }, u2: { x: 0, y: 65 } }))).toEqual([["node:u1", "node:u2"]]);
    });

    it("touching boxes (0px gap) conflict", () => {
        const model = twoUnassigned({ u1: { x: 0, y: 0 }, u2: { x: 152, y: 0 } });
        expect(layoutConflicts(model)).toEqual([["node:u1", "node:u2"]]);
    });

    it("bounded contexts: 8px gap is fine, 7px conflicts (p1 auto 172×50, p2 manual)", () => {
        // p1 box at (28,28,172,50) → right edge 200.
        expect(layoutConflicts(twoPackages({ x: 208, y: 28 }))).toEqual([]);
        expect(layoutConflicts(twoPackages({ x: 207, y: 28 }))).toEqual([["pkg:p1", "pkg:p2"]]);
        expect(layoutConflicts(twoPackages({ x: 150, y: 28 }))).toEqual([["pkg:p1", "pkg:p2"]]);
    });

    it("containment is exempt: nested child bounded context / member nodes inside their bounded contexts have 0 conflicts", () => {
        const nested: Model = {
            name: "嵌套",
            packages: [pkg("pa", "PA"), pkg("pb", "PB", "pa")],
            classifiers: [cls("na", "NA", "pb")],
            relations: []
        };
        expect(layoutConflicts(nested)).toEqual([]);
        expect(oracleConflicts(nested)).toEqual([]);
        const sample = createSampleModel();
        // Every sample node lives inside its package; boxes overlap by containment, never by conflict.
        expect(layoutConflicts(sample)).toEqual([]);
    });

    it("a node overlaps a bounded context it does not belong to → node-vs-bounded context conflict", () => {
        const model: Model = {
            name: "未归属压限界上下文",
            packages: [pkg("p1", "P1")],
            classifiers: [cls("c0", "C0", null), cls("n1", "N1", "p1")],
            relations: [],
            layout: { packages: { p1: { x: 28, y: 28, w: 400, h: 200 } }, classifiers: { c0: { x: 330, y: 100 } } }
        };
        // p1 box covers (28,28,400,200); its own node n1 sits around (152,62,152,58); c0 is at (330,100,152,58).
        const lay = computeClassLayout(model);
        expect(lay.boxes.n1.x).toBeGreaterThanOrEqual(150);
        expect(layoutConflicts(model)).toEqual([["node:c0", "pkg:p1"]]);
    });

    it("a member node inside its own bounded context / ancestor bounded context is exempt from that bounded context", () => {
        const model: Model = {
            name: "未归属压限界上下文",
            packages: [pkg("p1", "P1")],
            classifiers: [cls("n1", "N1", "p1")],
            relations: [],
            layout: { packages: { p1: { x: 28, y: 28, w: 400, h: 200 } } }
        };
        expect(layoutConflicts(model)).toEqual([]);
    });

    it("notes (label + dashed link) never participate, even when placed right on a class box", () => {
        const model = createSampleModel();
        model.notes = [note("nt-1", "n-order", "压住订单类的备注")];
        model.layout = { notes: { "nt-1": { x: 44, y: 62 } } };
        const lay = computeClassLayout(model);
        const nb = lay.noteBoxes["nt-1"];
        const box = lay.boxes["n-order-item"];
        expect(nb).toBeDefined();
        // Sanity: the note label really intersects the class box.
        expect(nb.x < box.x + box.w && nb.x + nb.w > box.x && nb.y < box.y + box.h && nb.y + nb.h > box.y).toBe(true);
        expect(layoutConflicts(model)).toEqual([]);
        expect(oracleConflicts(model)).toEqual([]);
    });

    it("relation labels / multiplicities never participate (sample with labels & multiplicities has 0 conflicts)", () => {
        const model = createSampleModel();
        const lay = computeClassLayout(model);
        expect(Object.keys(lay.labelBoxes).length).toBeGreaterThan(0);
        expect(Object.keys(lay.multBoxes).length).toBeGreaterThan(0);
        expect(layoutConflicts(model)).toEqual([]);
    });

    it("reports pairs in shape order: classifier array order first, then bounded context pre-order, (i<j) lexicographic", () => {
        const model: Model = {
            name: "多冲突",
            packages: [pkg("p1", "P1")],
            classifiers: [cls("u1", "U1", null), cls("u2", "U2", null)],
            relations: [],
            // shift 28: u1 page (28,28,152,58), u2 page (38,28,152,58), p1 page (28,28,172,50).
            layout: { packages: { p1: { x: 0, y: 0 } }, classifiers: { u1: { x: 0, y: 0 }, u2: { x: 10, y: 0 } } }
        };
        expect(layoutConflicts(model)).toEqual([
            ["node:u1", "node:u2"],
            ["node:u1", "pkg:p1"],
            ["node:u2", "pkg:p1"]
        ]);
    });
});

// ---------------------------------------------------------------------------
// §17.3 / §17.5 / §17.7 default-mode legalisation (drag / new / content / load)
// ---------------------------------------------------------------------------

describe("legalizeModel default mode: drag / new / content / load (AC-174, AC-175, AC-180, AC-184, AC-185)", () => {
    it("no-op on a clean automatic model: zero moves, no overrides, input untouched", () => {
        const model = createSampleModel();
        const before = clone(model);
        const result = legalizeModel(model);
        expect(result).toEqual({ count: 0, moved: [], classifiers: {}, packages: {}, stop: "clear" });
        expect(model).toEqual(before);
    });

    it("V20-A new auto node in a manual package: the manual node yields 1 step (not the bounded context)", () => {
        // Manual p1 + manual b at rel (16,122); auto a at (16,34) and c at (16,122) → c overlaps b.
        const model = miniModel({ manual: { b: { x: 16, y: 122 } } });
        expect(layoutConflicts(model)).toEqual([["node:b", "node:c"]]);
        const result = legalizeModel(model, "zh", ["node:c"]);
        expect(result.count).toBe(1);
        expect(result.moved).toEqual(["node:b"]);
        expect(result.stop).toBe("clear");
        expect(result.classifiers).toEqual({ b: { x: 16, y: 194 } });
        expect(result.packages).toEqual({});
        const next = applyResult(model, result);
        expect(layoutConflicts(next)).toEqual([]);
        // The manual package override stays untouched.
        expect(next.layout?.packages?.p1).toEqual({ x: 28, y: 28 });
    });

    it("V20-C load (no active object): the manual node still yields 1 step, bounded context stays put", () => {
        const model = miniModel({ manual: { b: { x: 16, y: 122 } } });
        const result = legalizeModel(model, "zh", null);
        expect(result.count).toBe(1);
        expect(result.moved).toEqual(["node:b"]);
        expect(result.classifiers).toEqual({ b: { x: 16, y: 194 } });
        expect(result.stop).toBe("clear");
        expect(layoutConflicts(applyResult(model, result))).toEqual([]);
    });

    it("V20 control: the same conflict in an automatic root bounded context pins only the manual node", () => {
        const model = miniModel({ p1Manual: false, manual: { b: { x: 16, y: 122 } } });
        expect(layoutConflicts(model)).toEqual([["node:b", "node:c"]]);
        const result = legalizeModel(model, "zh", ["node:c"]);
        expect(result.count).toBe(1);
        expect(result.moved).toEqual(["node:b"]);
        expect(result.classifiers).toEqual({ b: { x: 16, y: 194 } });
        expect(result.packages).toEqual({});
        expect(layoutConflicts(applyResult(model, result))).toEqual([]);
    });

    it("V20-B content change (auto node a grows with 4 attributes) pushes manual node b down to (16,250)", () => {
        const model = miniModel({
            manual: { b: { x: 16, y: 154 } },
            aAttrs: ["- f1: int", "- f2: int", "- f3: int", "- f4: int"]
        });
        expect(layoutConflicts(model)).not.toEqual([]);
        const result = legalizeModel(model, "zh", ["node:a"]);
        expect(result.count).toBe(1);
        expect(result.moved).toEqual(["node:b"]);
        expect(result.classifiers).toEqual({ b: { x: 16, y: 250 } });
        expect(layoutConflicts(applyResult(model, result))).toEqual([]);
    });

    it("AC-175 equivalent (plugin coordinates): dragged 订单行 onto 订单 yields to {90,201} and 订单 reflows to the top slot", () => {
        // Dragging the item from its centre onto 订单's centre: delta (74,159) → drop box world (118,221)
        // → package-relative manual override (90,193). 订单 reflows to the first automatic slot (44,62).
        const model = createSampleModel();
        model.layout = { classifiers: { "n-order-item": { x: 90, y: 193 } } };
        const layBefore = computeClassLayout(model);
        expect(layBefore.boxes["n-order-item"]).toMatchObject({ x: 118, y: 221, w: 152, h: 102 });
        expect(layBefore.boxes["n-order"]).toMatchObject({ x: 44, y: 62, w: 300, h: 156 });
        expect(layoutConflicts(model).length).toBeGreaterThan(0);
        const result = legalizeModel(model, "zh", ["node:n-order-item"]);
        expect(result.count).toBe(1);
        expect(result.moved).toEqual(["node:n-order-item"]);
        expect(result.classifiers).toEqual({ "n-order-item": { x: 90, y: 201 } });
        expect(result.packages).toEqual({});
        const next = applyResult(model, result);
        expect(layoutConflicts(next)).toEqual([]);
        expect(computeClassLayout(next).boxes["n-order-item"]).toMatchObject({ x: 118, y: 229 });
    });

    it("dragging a bounded context onto another bounded context yields the whole dragged bounded context (literal small model)", () => {
        // Empty packages: p1 auto (28,28,172,50); p2 manual at (100,28) overlaps p1.
        const model = twoPackages({ x: 100, y: 28 });
        expect(layoutConflicts(model)).toEqual([["pkg:p1", "pkg:p2"]]);
        const result = legalizeModel(model, "zh", ["pkg:p2"]);
        expect(result.count).toBe(1);
        expect(result.moved).toEqual(["pkg:p2"]);
        expect(result.packages).toEqual({ p2: { x: 100, y: -36 } });
        expect(result.classifiers).toEqual({});
        const next = applyResult(model, result);
        expect(layoutConflicts(next)).toEqual([]);
        // The dragged package lands in negative world coordinates; normalisation shifts the page by 64.
        expect(computeClassLayout(next).shift).toEqual({ x: 0, y: 64 });
    });

    it("gap 7px (no intersection) is resolved to the next 8px grid spot; gap exactly 8px is left alone", () => {
        const conflict = twoPackages({ x: 207, y: 28 });
        expect(layoutConflicts(conflict)).toEqual([["pkg:p1", "pkg:p2"]]);
        const result = legalizeModel(conflict, "zh", ["pkg:p2"]);
        expect(result.count).toBe(1);
        expect(result.moved).toEqual(["pkg:p2"]);
        expect(result.packages).toEqual({ p2: { x: 215, y: 28 } });
        expect(layoutConflicts(applyResult(conflict, result))).toEqual([]);

        const clean = twoPackages({ x: 208, y: 28 });
        expect(layoutConflicts(clean)).toEqual([]);
        expect(legalizeModel(clean, "zh", ["pkg:p2"])).toEqual({ count: 0, moved: [], classifiers: {}, packages: {}, stop: "clear" });
    });

    it("root-level manual bounded context overlapping the automatic flow moves up into negative world coordinates; shift normalises the page", () => {
        const model = twoPackages({ x: 28, y: 28 });
        expect(layoutConflicts(model)).toEqual([["pkg:p1", "pkg:p2"]]);
        const result = legalizeModel(model, "zh", ["pkg:p2"]);
        expect(result.count).toBe(1);
        expect(result.moved).toEqual(["pkg:p2"]);
        expect(result.packages).toEqual({ p2: { x: 28, y: -36 } });
        const next = applyResult(model, result);
        expect(layoutConflicts(next)).toEqual([]);
        const lay = computeClassLayout(next);
        expect(lay.shift).toEqual({ x: 0, y: 64 });
        expect(lay.pkgBoxes.p2).toMatchObject({ x: 28, y: 28 });
        expect(lay.pkgBoxes.p1).toMatchObject({ x: 28, y: 92 });
    });

    it("in-bounded context candidates keep the 16 / 34 inner padding and the 8px gap (node yields to {16,202})", () => {
        // Manual override (0,34) is clamped by the layout to the first auto slot (16,34) — right on 订单.
        const model = createSampleModel();
        model.layout = { classifiers: { "n-order-item": { x: 0, y: 34 } } };
        const layBefore = computeClassLayout(model);
        expect(layBefore.boxes["n-order-item"]).toMatchObject({ x: 44, y: 62 });
        expect(layBefore.boxes["n-order"]).toMatchObject({ x: 44, y: 62 });
        const result = legalizeModel(model, "zh", ["node:n-order-item"]);
        expect(result.count).toBe(1);
        expect(result.moved).toEqual(["node:n-order-item"]);
        expect(result.classifiers).toEqual({ "n-order-item": { x: 16, y: 202 } });
        // Candidate obeys the package inner padding (x ≥ 16, y ≥ 34).
        expect(result.classifiers["n-order-item"].x).toBeGreaterThanOrEqual(16);
        expect(result.classifiers["n-order-item"].y).toBeGreaterThanOrEqual(34);
        expect(layoutConflicts(applyResult(model, result))).toEqual([]);
    });

    it("both units manual + active object: the active object's unit yields (rule 2)", () => {
        const model = twoUnassigned({ u1: { x: 0, y: 0 }, u2: { x: 0, y: 0 } });
        expect(layoutConflicts(model)).toEqual([["node:u1", "node:u2"]]);
        const result = legalizeModel(model, "zh", ["node:u1"]);
        expect(result.count).toBe(1);
        expect(result.moved).toEqual(["node:u1"]);
        // Ring 9 (0,-9) is the first free spot above the overlapping twin (dy ascending beats dy=+9).
        expect(result.classifiers).toEqual({ u1: { x: 0, y: -72 } });
        expect(layoutConflicts(applyResult(model, result))).toEqual([]);
    });

    it("both units manual + no active object: the later unit in shape order yields (rule 3)", () => {
        const model = twoUnassigned({ u1: { x: 0, y: 0 }, u2: { x: 0, y: 0 } });
        const result = legalizeModel(model, "zh", null);
        expect(result.count).toBe(1);
        expect(result.moved).toEqual(["node:u2"]);
        expect(result.classifiers).toEqual({ u2: { x: 0, y: -72 } });
        expect(layoutConflicts(applyResult(model, result))).toEqual([]);
    });

    it("automatic vs manual unit: the manual unit yields even when the active object is the automatic one (rule 1)", () => {
        // p1 auto root (28,28,184,108) with auto node a; manual unassigned m at world (28,28) overlaps both.
        const model: Model = {
            name: "自动 vs 手动",
            packages: [pkg("p1", "P1")],
            classifiers: [cls("a", "A", "p1"), cls("m", "M", null)],
            relations: [],
            layout: { classifiers: { m: { x: 28, y: 28 } } }
        };
        expect(layoutConflicts(model)[0]).toEqual(["node:a", "node:m"]);
        const result = legalizeModel(model, "zh", ["node:a"]);
        expect(result.moved).toEqual(["node:m"]);
        expect(result.count).toBe(1);
        expect(result.classifiers).toEqual({ m: { x: 28, y: -44 } });
        const next = applyResult(model, result);
        expect(layoutConflicts(next)).toEqual([]);
        // The automatic package and node did not receive any override.
        expect(next.layout?.packages).toBeUndefined();
        expect(next.layout?.classifiers?.a).toBeUndefined();
    });

    it("AC-183 equivalent (plugin coordinates): content growth pushes the manual sibling from (90,201) to (90,217)", () => {
        const base = createSampleModel();
        base.layout = { classifiers: { "n-order-item": { x: 90, y: 201 } } };
        expect(layoutConflicts(base)).toEqual([]);
        const grown = clone(base);
        grown.classifiers.find((c) => c.id === "n-order")?.attributes.push({ id: "m-order-a5", text: "- note: String" });
        expect(computeClassLayout(grown).boxes["n-order"]).toMatchObject({ x: 44, y: 62, w: 300, h: 174 });
        expect(computeClassLayout(grown).boxes["n-order-item"]).toMatchObject({ x: 118, y: 229, w: 152, h: 102 });
        // Classifier array order puts 订单行 (index 0) before 订单 (index 1) → the pair is reported in that order.
        expect(layoutConflicts(grown)).toEqual([["node:n-order-item", "node:n-order"]]);
        const result = legalizeModel(grown, "zh", ["node:n-order"]);
        expect(result.count).toBe(1);
        expect(result.moved).toEqual(["node:n-order-item"]);
        expect(result.classifiers).toEqual({ "n-order-item": { x: 90, y: 217 } });
        const next = applyResult(grown, result);
        expect(layoutConflicts(next)).toEqual([]);
        expect(computeClassLayout(next).boxes["n-order-item"]).toMatchObject({ x: 118, y: 245 });
    });

    it("re-parenting a node into a manual package: the existing manual node yields, the moved node keeps the auto slot", () => {
        // Manual p1 at (28,28) with auto a + manual b at (16,122); p2 manual far away holds c.
        // Moving c into p1 fills the second auto slot (16,122) → overlaps b → b yields to (16,194).
        const model: Model = {
            name: "改归属",
            packages: [pkg("p1", "P1"), pkg("p2", "P2")],
            classifiers: [cls("a", "A", "p1"), cls("b", "B", "p1"), cls("c", "C", "p2")],
            relations: [],
            layout: { packages: { p1: { x: 28, y: 28 }, p2: { x: 1000, y: 1000 } }, classifiers: { b: { x: 16, y: 122 } } }
        };
        expect(layoutConflicts(model)).toEqual([]);
        model.classifiers.find((c) => c.id === "c")!.packageId = "p1";
        expect(layoutConflicts(model)).toEqual([["node:b", "node:c"]]);
        const result = legalizeModel(model, "zh", ["node:c"]);
        expect(result.count).toBe(1);
        expect(result.moved).toEqual(["node:b"]);
        expect(result.classifiers).toEqual({ b: { x: 16, y: 194 } });
        const next = applyResult(model, result);
        expect(layoutConflicts(next)).toEqual([]);
        expect(next.layout?.classifiers?.c).toBeUndefined();
        expect(computeClassLayout(next).boxes.c).toMatchObject({ x: 44, y: 150 });
    });

    it("is idempotent: re-running legalisation on the committed model is a zero-move no-op", () => {
        const model = createSampleModel();
        model.layout = { classifiers: { "n-order-item": { x: 90, y: 193 } } };
        const first = legalizeModel(model, "zh", ["node:n-order-item"]);
        const next = applyResult(model, first);
        const snapshot = clone(next);
        const second = legalizeModel(next, "zh", ["node:n-order-item"]);
        expect(second).toEqual({ count: 0, moved: [], classifiers: {}, packages: {}, stop: "clear" });
        expect(next).toEqual(snapshot);
        expect(layoutConflicts(next)).toEqual([]);
    });

    it("is deterministic: the same input yields byte-identical results on repeated runs", () => {
        const model = createSampleModel();
        model.layout = { classifiers: { "n-order-item": { x: 90, y: 193 } } };
        const a = legalizeModel(model, "zh", ["node:n-order-item"]);
        const b = legalizeModel(model, "zh", ["node:n-order-item"]);
        expect(a).toEqual(b);
        expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    });

    it("preserves stored w / h when a manual node yields", () => {
        // Manual 190×120 node at (16,150) overlaps the automatic 订单 (16,34,300,156); it moves just below it.
        const model = createSampleModel();
        model.layout = { classifiers: { "n-order-item": { x: 16, y: 150, w: 190, h: 120 } } };
        expect(computeClassLayout(model).boxes["n-order-item"]).toMatchObject({ x: 44, y: 178, w: 190, h: 120 });
        expect(layoutConflicts(model).length).toBeGreaterThan(0);
        const result = legalizeModel(model, "zh", ["node:n-order-item"]);
        expect(result.count).toBe(1);
        expect(result.moved).toEqual(["node:n-order-item"]);
        expect(result.classifiers).toEqual({ "n-order-item": { x: 16, y: 198, w: 190, h: 120 } });
        const next = applyResult(model, result);
        expect(layoutConflicts(next)).toEqual([]);
        expect(computeClassLayout(next).boxes["n-order-item"]).toMatchObject({ x: 44, y: 226, w: 190, h: 120 });
    });

    it("preserves stored w / h when a manual bounded context yields", () => {
        const model = twoPackages({ x: 100, y: 28, w: 220, h: 80 });
        expect(layoutConflicts(model)).toEqual([["pkg:p1", "pkg:p2"]]);
        const result = legalizeModel(model, "zh", ["pkg:p2"]);
        expect(result.count).toBe(1);
        expect(result.packages).toEqual({ p2: { x: 100, y: 92, w: 220, h: 80 } });
        const next = applyResult(model, result);
        expect(layoutConflicts(next)).toEqual([]);
        expect(computeClassLayout(next).pkgBoxes.p2).toMatchObject({ x: 100, y: 92, w: 220, h: 80 });
    });

    it("keeps notes and manual relation routes untouched", () => {
        const model = createSampleModel();
        model.notes = [note("nt-1", "n-order", "备注")];
        model.layout = {
            classifiers: { "n-order-item": { x: 90, y: 193 } },
            notes: { "nt-1": { x: 700, y: 500 } },
            relations: { "e-order-pay": [{ x: 400, y: 200 }, { x: 400, y: 320 }] }
        };
        const result = legalizeModel(model, "zh", ["node:n-order-item"]);
        expect(result.count).toBe(1);
        expect(Object.keys(result.classifiers)).toEqual(["n-order-item"]);
        expect(result.packages).toEqual({});
        const next = applyResult(model, result);
        expect(next.layout?.notes).toEqual({ "nt-1": { x: 700, y: 500 } });
        expect(next.layout?.relations).toEqual({ "e-order-pay": [{ x: 400, y: 200 }, { x: 400, y: 320 }] });
        expect(layoutConflicts(next)).toEqual([]);
    });

    it("falls back to the right of every obstacle + 16px when all 320 rings are blocked", () => {
        // A huge manual class (20000×20000 world box at −5000,−5000) surrounds the small manual node u1
        // at world (0,0): every candidate within 320 rings (2560px) is still inside it.
        const model: Model = {
            name: "兜底",
            packages: [],
            classifiers: [cls("u1", "U1", null), cls("big", "Big", null)],
            relations: [],
            layout: { classifiers: { u1: { x: 0, y: 0 }, big: { x: -5000, y: -5000, w: 20000, h: 20000 } } }
        };
        expect(layoutConflicts(model)).toEqual([["node:u1", "node:big"]]);
        const result = legalizeModel(model, "zh", ["node:u1"]);
        expect(result.stop).toBe("clear");
        expect(result.count).toBe(1);
        expect(result.moved).toEqual(["node:u1"]);
        // Obstacle right edge = −5000 + 20000 = 15000 → x = max(−100000, 15000 + 8) + 8 = 15016; y stays 0.
        expect(result.classifiers).toEqual({ u1: { x: 15016, y: 0 } });
        expect(layoutConflicts(applyResult(model, result))).toEqual([]);
    });
});

// ---------------------------------------------------------------------------
// §17.3 push mode / r2 yielding-unit validation / step cap (resize commits)
// ---------------------------------------------------------------------------

describe("legalizeModel push mode & r2 yielding-unit validation (AC-178, AC-180, AC-197, AC-185)", () => {
    it("V20-D1 push (resize a; keep side = a + p1): b is redirected to itself and yields to {176,106} in 2 steps", () => {
        const model = miniModel({ manual: { a: { x: 16, y: 150 }, b: { x: 16, y: 34 } }, order: ["a", "b", "c"] });
        expect(layoutConflicts(model)).toEqual([["node:b", "node:c"]]);
        const result = legalizeModel(model, "zh", ["node:a"], { push: true });
        expect(result.count).toBe(2);
        expect(result.moved).toEqual(["node:b", "node:b"]);
        expect([...new Set(result.moved)]).toEqual(["node:b"]);
        expect(result.stop).toBe("clear");
        expect(result.classifiers).toEqual({ b: { x: 176, y: 106 } });
        expect(result.packages).toEqual({});
        const next = applyResult(model, result);
        expect(layoutConflicts(next)).toEqual([]);
        expect(next.layout?.packages?.p1).toEqual({ x: 28, y: 28 });
    });

    it("V20-D2 push with a different array order (b first) still pins and moves only b to {176,106}", () => {
        const model = miniModel({ manual: { a: { x: 16, y: 150 }, b: { x: 16, y: 34 } }, order: ["b", "a", "c"] });
        const result = legalizeModel(model, "zh", ["node:a"], { push: true });
        expect(result.count).toBe(2);
        expect(result.moved).toEqual(["node:b", "node:b"]);
        expect(result.classifiers).toEqual({ b: { x: 176, y: 106 } });
        expect(result.stop).toBe("clear");
        expect(layoutConflicts(applyResult(model, result))).toEqual([]);
    });

    it("V20-E push where both conflicting shapes are on the kept side: 0 moves, stop no-mover, conflict remains", () => {
        const model = miniModel({ manual: { b: { x: 16, y: 34 } } });
        expect(layoutConflicts(model)).toEqual([["node:a", "node:b"]]);
        const result = legalizeModel(model, "zh", ["pkg:p1"], { push: true });
        expect(result).toEqual({ count: 0, moved: [], classifiers: {}, packages: {}, stop: "no-mover" });
        expect(layoutConflicts(model)).toEqual([["node:a", "node:b"]]);
    });

    it("AC-178 equivalent: resizing 订单行 to 152×222 keeps the active size and pushes the automatic sibling 订单 to {176,162}", () => {
        const model = createSampleModel();
        model.layout = { classifiers: { "n-order-item": { x: 16, y: 34, w: 152, h: 222 } } };
        const layBefore = computeClassLayout(model);
        expect(layBefore.boxes["n-order-item"]).toMatchObject({ x: 44, y: 62, w: 152, h: 222 });
        expect(layBefore.boxes["n-order"]).toMatchObject({ x: 44, y: 62, w: 300, h: 156 });
        expect(layoutConflicts(model).length).toBeGreaterThan(0);
        const result = legalizeModel(model, "zh", ["node:n-order-item"], { push: true });
        expect(result.count).toBe(1);
        expect(result.moved).toEqual(["node:n-order"]);
        expect(result.classifiers).toEqual({ "n-order": { x: 176, y: 162 } });
        const next = applyResult(model, result);
        // The active box keeps its size and override; the pressed sibling was pinned + moved.
        expect(next.layout?.classifiers?.["n-order-item"]).toEqual({ x: 16, y: 34, w: 152, h: 222 });
        expect(layoutConflicts(next)).toEqual([]);
        const lay = computeClassLayout(next);
        expect(lay.boxes["n-order-item"]).toMatchObject({ x: 44, y: 62, w: 152, h: 222 });
        expect(lay.boxes["n-order"]).toMatchObject({ x: 204, y: 190, w: 300, h: 156 });
    });

    it("bounded context resize (push): the resized manual bounded context keeps its size and the other root bounded context yields whole", () => {
        // p1 manually resized to (28,28,300,50) covers the automatic p2 (28,28,172,50) → p2 yields first.
        const model = twoPackages();
        model.layout = { packages: { p1: { x: 28, y: 28, w: 300, h: 50 } } };
        expect(layoutConflicts(model)).toEqual([["pkg:p1", "pkg:p2"]]);
        const result = legalizeModel(model, "zh", ["pkg:p1"], { push: true });
        expect(result.count).toBe(1);
        expect(result.moved).toEqual(["pkg:p2"]);
        expect(result.packages).toEqual({ p2: { x: 28, y: -36 } });
        expect(result.classifiers).toEqual({});
        const next = applyResult(model, result);
        expect(next.layout?.packages?.p1).toEqual({ x: 28, y: 28, w: 300, h: 50 });
        expect(layoutConflicts(next)).toEqual([]);
        const lay = computeClassLayout(next);
        expect(lay.pkgBoxes.p1).toMatchObject({ x: 28, y: 92, w: 300, h: 50 });
        expect(lay.pkgBoxes.p2).toMatchObject({ x: 28, y: 28, w: 172, h: 50 });
    });

    it("bounded context resize (push): a pressed bounded context with children yields as a whole — children keep their relative layout, no child override", () => {
        const model: Model = {
            name: "整限界上下文让位",
            packages: [pkg("p1", "P1"), pkg("p2", "P2")],
            classifiers: [cls("n1", "N1", "p2")],
            relations: [],
            layout: { packages: { p1: { x: 28, y: 28, w: 400, h: 200 } } }
        };
        expect(layoutConflicts(model).some(([a, b]) => a === "pkg:p1" && b === "pkg:p2")).toBe(true);
        const result = legalizeModel(model, "zh", ["pkg:p1"], { push: true });
        expect(result.count).toBe(1);
        expect(result.moved).toEqual(["pkg:p2"]);
        expect(result.classifiers).toEqual({});
        expect(result.packages).toEqual({ p2: { x: 28, y: -92 } });
        const next = applyResult(model, result);
        expect(next.layout?.classifiers?.["n1"]).toBeUndefined();
        expect(layoutConflicts(next)).toEqual([]);
        const lay = computeClassLayout(next);
        // n1 keeps its in-package offset (16 / 34) inside the moved package.
        expect(lay.pkgBoxes.p2).toMatchObject({ x: 28, y: 28, w: 184, h: 108 });
        expect(lay.boxes.n1).toMatchObject({ x: lay.pkgBoxes.p2.x + 16, y: lay.pkgBoxes.p2.y + 34 });
    });

    it("step cap: maxMoves 1 stops with stop=limit after the first move of V20-D1 ({176,34}) and leaves the remaining conflict", () => {
        const model = miniModel({ manual: { a: { x: 16, y: 150 }, b: { x: 16, y: 34 } }, order: ["a", "b", "c"] });
        const result = legalizeModel(model, "zh", ["node:a"], { push: true, maxMoves: 1 });
        expect(result.count).toBe(1);
        expect(result.moved).toEqual(["node:b"]);
        expect(result.stop).toBe("limit");
        expect(result.classifiers).toEqual({ b: { x: 176, y: 34 } });
        // The second conflict (b vs the re-centred automatic c) is still present after the capped run.
        expect(layoutConflicts(applyResult(model, result)).length).toBeGreaterThan(0);
        // A full run continues from there to the final legal position.
        const full = legalizeModel(model, "zh", ["node:a"], { push: true });
        expect(full.count).toBe(2);
        expect(full.classifiers).toEqual({ b: { x: 176, y: 106 } });
    });
});

// ---------------------------------------------------------------------------
// Boundaries: nested package relative coordinates, en labels, extreme coords, seeded fuzz
// ---------------------------------------------------------------------------

describe("boundaries & robustness (AC-185, AC-194, AC-196)", () => {
    it("nested manual child bounded context yields relative to its parent frame and resolves conflicts with a manual sibling node", () => {
        const model: Model = {
            name: "嵌套子限界上下文",
            packages: [pkg("pa", "PA"), pkg("pb", "PB", "pa")],
            classifiers: [cls("m", "M", "pa")],
            relations: [],
            layout: { packages: { pb: { x: 16, y: 34 } }, classifiers: { m: { x: 16, y: 34 } } }
        };
        const layBefore = computeClassLayout(model);
        expect(layBefore.pkgBoxes.pb).toMatchObject({ w: 172, h: 50 });
        expect(layoutConflicts(model)).toEqual([["node:m", "pkg:pb"]]);
        const result = legalizeModel(model, "zh", ["pkg:pb"]);
        expect(result.count).toBe(1);
        expect(result.moved).toEqual(["pkg:pb"]);
        // Relative to pa's frame: below the manual node m (16,34,152,58) with an 8px gap.
        expect(result.packages).toEqual({ pb: { x: 16, y: 106 } });
        const next = applyResult(model, result);
        expect(layoutConflicts(next)).toEqual([]);
        const lay = computeClassLayout(next);
        expect(lay.pkgBoxes.pb.y - lay.pkgBoxes.pa.y).toBe(106);
        expect(lay.pkgBoxes.pb.x - lay.pkgBoxes.pa.x).toBe(16);
    });

    it("works with en labels too: legalising the AC-175 scenario leaves 0 conflicts in en layout", () => {
        const model = createSampleModel();
        model.layout = { classifiers: { "n-order-item": { x: 90, y: 193 } } };
        expect(layoutConflicts(model, "en").length).toBeGreaterThan(0);
        const result = legalizeModel(model, "en", ["node:n-order-item"]);
        expect(result.count).toBeGreaterThanOrEqual(1);
        const next = applyResult(model, result);
        expect(layoutConflicts(next, "en")).toEqual([]);
        expect(oracleConflicts(next, "en")).toEqual([]);
    });

    it("extreme world coordinates at +100000: written overrides stay integral, inside the clamp bounds and conflict-free", () => {
        const model = twoUnassigned({ u1: { x: 100000, y: 0 }, u2: { x: 100000, y: 0 } });
        expect(layoutConflicts(model)).toEqual([["node:u1", "node:u2"]]);
        const result = legalizeModel(model, "zh", ["node:u1"]);
        expect(result.count).toBe(1);
        expect(result.stop).toBe("clear");
        expect(result.moved).toEqual(["node:u1"]);
        expect(result.classifiers).toEqual({ u1: { x: 100000, y: -72 } });
        for (const override of Object.values(result.classifiers)) {
            expect(Number.isInteger(override.x)).toBe(true);
            expect(Number.isInteger(override.y)).toBe(true);
            expect(override.x).toBeGreaterThanOrEqual(-100000);
            expect(override.x).toBeLessThanOrEqual(100000);
            expect(override.y).toBeGreaterThanOrEqual(-100000);
            expect(override.y).toBeLessThanOrEqual(100000);
        }
        expect(layoutConflicts(applyResult(model, result))).toEqual([]);
    });

    it("at the clamp edge where the only free spot lies beyond +100000, the run terminates at the 80-step cap (stop=limit) without crashing", () => {
        // u1 sits 2px inside u2's right edge at the clamp: the first fitting candidate is x = 100016,
        // which clamps back to 100000 (still conflicting) — same behaviour as Demo's clamped write.
        const model = twoUnassigned({ u1: { x: 100000, y: 0 }, u2: { x: 99850, y: 0 } });
        const result = legalizeModel(model, "zh", ["node:u1"]);
        expect(result.stop).toBe("limit");
        expect(result.count).toBe(AVOID_MAX_MOVES);
        expect(result.moved).toHaveLength(AVOID_MAX_MOVES);
        for (const override of Object.values(result.classifiers)) {
            expect(Number.isInteger(override.x)).toBe(true);
            expect(Number.isInteger(override.y)).toBe(true);
            expect(Math.abs(override.x)).toBeLessThanOrEqual(100000);
            expect(Math.abs(override.y)).toBeLessThanOrEqual(100000);
        }
    });

    it("does not modify the input model (pure) even when it has conflicts", () => {
        const model = createSampleModel();
        model.layout = { classifiers: { "n-order-item": { x: 90, y: 193 } } };
        const before = clone(model);
        legalizeModel(model, "zh", ["node:n-order-item"]);
        expect(model).toEqual(before);
    });

    it("deterministic seeded fuzz: random node drops and bounded context drops always end with 0 conflicts and reproduce byte-identically", () => {
        let seed = 0x5eed1234;
        const next = (): number => {
            // Numerical Recipes LCG — deterministic across runs / platforms.
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
            return seed / 0x100000000;
        };
        const pick = <T,>(items: T[]): T => items[Math.floor(next() * items.length)];

        // 24 in-package node drops + 12 root package drops on the sample model.
        for (let i = 0; i < 36; i += 1) {
            const base = createSampleModel();
            const isNodeDrop = i < 24;
            let activeKey: string;
            let resultA: LegalizeResult;
            let resultB: LegalizeResult;
            if (isNodeDrop) {
                const inside = base.classifiers.filter((c) => c.packageId !== null);
                const target = pick(inside);
                const x = 16 + Math.floor(next() * 60) * 8;
                const y = 34 + Math.floor(next() * 36) * 8;
                base.layout = { classifiers: { [target.id]: { x, y } } };
                activeKey = `node:${target.id}`;
                resultA = legalizeModel(base, "zh", [activeKey]);
                resultB = legalizeModel(base, "zh", [activeKey]);
            } else {
                const target = pick(base.packages);
                const x = Math.floor(next() * 12) * 40 + 20;
                const y = Math.floor(next() * 8) * 40 + 20;
                base.layout = { packages: { [target.id]: { x, y } } };
                activeKey = `pkg:${target.id}`;
                resultA = legalizeModel(base, "zh", [activeKey]);
                resultB = legalizeModel(base, "zh", [activeKey]);
            }
            // Determinism: identical inputs → byte-identical results.
            expect(JSON.stringify(resultA)).toBe(JSON.stringify(resultB));
            expect(resultA.stop).toBe("clear");
            expect(resultA.count).toBeLessThanOrEqual(AVOID_MAX_MOVES);
            expect(resultA.moved.length).toBe(resultA.count);
            const applied = applyResult(base, resultA);
            expect(layoutConflicts(applied)).toEqual([]);
            expect(oracleConflicts(applied)).toEqual([]);
            for (const override of Object.values(resultA.classifiers)) {
                expect(Number.isInteger(override.x)).toBe(true);
                expect(Number.isInteger(override.y)).toBe(true);
                expect(Math.abs(override.x)).toBeLessThanOrEqual(100000);
                expect(Math.abs(override.y)).toBeLessThanOrEqual(100000);
            }
            for (const patch of Object.values(resultA.packages)) {
                expect(Number.isInteger(patch.x)).toBe(true);
                expect(Number.isInteger(patch.y)).toBe(true);
                expect(Math.abs(patch.x ?? 0)).toBeLessThanOrEqual(100000);
                expect(Math.abs(patch.y ?? 0)).toBeLessThanOrEqual(100000);
            }
            // Only the active object or other shapes may move — the result never contains unknown ids.
            const knownIds = new Set([...base.classifiers.map((c) => c.id), ...base.packages.map((p) => p.id)]);
            for (const id of [...Object.keys(resultA.classifiers), ...Object.keys(resultA.packages)]) {
                expect(knownIds.has(id)).toBe(true);
            }
        }
    });
});

// ---------------------------------------------------------------------------
// Sample-model equivalents of the remaining ACs (plugin geometry) & data integrity
// ---------------------------------------------------------------------------

describe("sample-model scenarios & data integrity (AC-176, AC-179, AC-188, AC-190, AC-196)", () => {
    it("AC-176 equivalent: dragging the 商品 bounded context onto 支付 yields the whole bounded context to {773,28} (plugin geometry)", () => {
        // With 商品 manual at (629,28), the automatic root packages reflow: 订单 (28,28,332,338) then
        // 支付 (386,28,372,336) → the dropped 商品 (217×152) overlaps 支付 and yields to its right + 15px gap.
        const model = createSampleModel();
        model.layout = { packages: { "pkg-product": { x: 629, y: 28 } } };
        const layBefore = computeClassLayout(model);
        expect(layBefore.pkgBoxes["pkg-pay"]).toMatchObject({ x: 386, y: 28, w: 372, h: 336 });
        expect(layoutConflicts(model).some(([a, b]) => a === "pkg:pkg-product" && b === "pkg:pkg-pay")).toBe(true);
        const result = legalizeModel(model, "zh", ["pkg:pkg-product"]);
        expect(result.count).toBe(1);
        expect(result.moved).toEqual(["pkg:pkg-product"]);
        expect(result.packages).toEqual({ "pkg-product": { x: 773, y: 28 } });
        expect(result.classifiers).toEqual({});
        const next = applyResult(model, result);
        expect(layoutConflicts(next)).toEqual([]);
        const lay = computeClassLayout(next);
        // The subtree travels with the package; 商品's child keeps its in-package offset.
        expect(lay.pkgBoxes["pkg-product"]).toMatchObject({ x: 773, y: 28, w: 217, h: 152 });
        expect(lay.boxes["n-product"].x - lay.pkgBoxes["pkg-product"].x).toBe(16);
        expect(lay.pkgBoxes["pkg-order"]).toMatchObject({ x: 28, y: 28 });
        expect(lay.pkgBoxes["pkg-pay"]).toMatchObject({ x: 386, y: 28 });
    });

    it("AC-179 equivalent: resizing 订单 to 632×338 (push) keeps it in place and makes 商品 and 支付 yield whole", () => {
        const model = createSampleModel();
        // Active resize commit: 订单 (natural 332 wide) dragged +300 wider → 632×338, manual override.
        model.layout = { packages: { "pkg-order": { x: 28, y: 28, w: 632, h: 338 } } };
        expect(layoutConflicts(model).length).toBeGreaterThan(0);
        const result = legalizeModel(model, "zh", ["pkg:pkg-order"], { push: true });
        expect(result.stop).toBe("clear");
        expect(result.packages["pkg-order"]).toBeUndefined();
        expect(Object.keys(result.classifiers)).toEqual([]);
        expect(Object.keys(result.packages).sort()).toEqual(["pkg-pay", "pkg-product"]);
        const next = applyResult(model, result);
        // The active override (size) is untouched; the pressed packages moved as whole packages.
        expect(next.layout?.packages?.["pkg-order"]).toEqual({ x: 28, y: 28, w: 632, h: 338 });
        expect(layoutConflicts(next)).toEqual([]);
        const lay = computeClassLayout(next);
        expect(lay.pkgBoxes["pkg-order"]).toMatchObject({ w: 632, h: 338 });
        expect(lay.pkgBoxes["pkg-product"]).toMatchObject({ w: 217, h: 152 });
        expect(lay.pkgBoxes["pkg-pay"]).toMatchObject({ w: 372, h: 336 });
        // No child node received a manual override: packages moved as units.
        expect(next.layout?.classifiers).toBeUndefined();
    });

    it("AC-196: resizing a column-tail node into free space writes no extra override and leaves 0 conflicts", () => {
        // 支付宝支付 resized to 342×86 at the bottom of its package (the last auto column entry).
        const model = createSampleModel();
        model.layout = { classifiers: { "n-alipay": { x: 16, y: 254, w: 342, h: 86 } } };
        expect(computeClassLayout(model).boxes["n-alipay"]).toMatchObject({ x: 645, y: 282, w: 342, h: 86 });
        expect(layoutConflicts(model)).toEqual([]);
        expect(legalizeModel(model, "zh", ["node:n-alipay"], { push: true })).toEqual({
            count: 0,
            moved: [],
            classifiers: {},
            packages: {},
            stop: "clear"
        });
    });

    it("reset layout clears every override (including avoidance results) back to a conflict-free automatic layout", () => {
        const model = createSampleModel();
        model.layout = { classifiers: { "n-order-item": { x: 90, y: 193 } } };
        const legal = applyResult(model, legalizeModel(model, "zh", ["node:n-order-item"]));
        expect(legal.layout?.classifiers?.["n-order-item"]).toEqual({ x: 90, y: 201 });
        const reset = clone(legal);
        clearLayoutOverrides(reset);
        expect(reset.layout).toBeUndefined();
        expect(layoutConflicts(reset)).toEqual([]);
        expect(computeClassLayout(reset)).toEqual(computeClassLayout(createSampleModel()));
    });

    it("accepts a Set of active keys (equivalent to an array) and leaves non-layout model fields untouched", () => {
        const model = createSampleModel();
        model.layout = { classifiers: { "n-order-item": { x: 90, y: 193 } } };
        const viaArray = legalizeModel(model, "zh", ["node:n-order-item"]);
        const viaSet = legalizeModel(model, "zh", new Set(["node:n-order-item"]));
        expect(viaSet).toEqual(viaArray);
        const next = applyResult(model, viaSet);
        // Only layout overrides change: model name, packages, classifiers, relations are untouched;
        // no new layout keys (schema v4 four keys remain classifiers / packages / notes / relations).
        expect(next.name).toBe(model.name);
        expect(next.packages).toEqual(model.packages);
        expect(next.classifiers).toEqual(model.classifiers);
        expect(next.relations).toEqual(model.relations);
        expect(Object.keys(next.layout ?? {}).sort()).toEqual(["classifiers"]);
    });
});

// ---------------------------------------------------------------------------
// v1.11 §17.4 #2 amendment (task #102): an active package carries its whole subtree when it yields.
// Pinned neighbours are ordinary manual overrides, so a manual node / manual child package inside
// the dragged package is a manual unit of its own — it must still yield WITH the active package
// instead of making a pinned external package yield by document order.
// ---------------------------------------------------------------------------

describe("active bounded context subtree yields as a whole under pinned neighbours (v1.11 §17.4 #2, #102)", () => {
    it("a pinned manual node inside the dragged bounded context yields with the bounded context, not the pinned neighbour", () => {
        // Pins: 订单 (28,28), 支付 (629,28); 商品 dropped on 支付 at (629,28); n-product is a manual node in 商品.
        const model = createSampleModel();
        model.layout = {
            packages: { "pkg-order": { x: 28, y: 28 }, "pkg-pay": { x: 629, y: 28 }, "pkg-product": { x: 629, y: 28 } },
            classifiers: { "n-product": { x: 16, y: 34 } }
        };
        expect(layoutConflicts(model).some(([a, b]) => a === "node:n-product" && (b === "node:n-channel" || b === "pkg:pkg-pay"))).toBe(true);
        const result = legalizeModel(model, "zh", ["pkg:pkg-product"]);
        expect(result.stop).toBe("clear");
        expect(result.count).toBe(1);
        expect(result.moved).toEqual(["pkg:pkg-product"]);
        expect(result.packages).toEqual({ "pkg-product": { x: 629, y: -132 } });
        expect(result.classifiers).toEqual({});
        const next = applyResult(model, result);
        expect(layoutConflicts(next)).toEqual([]);
        // 支付 stays pinned; 商品's manual node keeps its relative override and travels with 商品.
        expect(next.layout?.packages?.["pkg-pay"]).toEqual({ x: 629, y: 28 });
        expect(next.layout?.packages?.["pkg-product"]).toEqual({ x: 629, y: -132 });
        expect(next.layout?.classifiers?.["n-product"]).toEqual({ x: 16, y: 34 });
        const lay = computeClassLayout(next);
        // World y = −132 + normalization shift 160 → page y 28; the manual node keeps its 16 / 34 offset.
        expect(lay.shift).toEqual({ x: 0, y: 160 });
        expect(lay.pkgBoxes["pkg-product"]).toMatchObject({ x: 629, y: 28, w: 217, h: 152 });
        expect(lay.boxes["n-product"]).toMatchObject({ x: 629 + 16, y: 28 + 34 });
    });

    it("a pinned manual child bounded context inside the dragged bounded context yields with the bounded context (A / a1 / B)", () => {
        const model: Model = {
            name: "pkgsub",
            packages: [pkg("A", "A"), pkg("a1", "A1", "A"), pkg("B", "B")],
            classifiers: [],
            relations: []
        };
        const lay0 = computeClassLayout(model);
        const A = lay0.pkgBoxes.A;
        const a1 = lay0.pkgBoxes.a1;
        const B = lay0.pkgBoxes.B;
        // Pins: B at its snapshot world position; A dragged onto B; a1 is a manual child package of A.
        model.layout = {
            packages: {
                A: { x: B.x - lay0.shift.x, y: B.y - lay0.shift.y },
                a1: { x: a1.x - A.x, y: a1.y - A.y },
                B: { x: B.x - lay0.shift.x, y: B.y - lay0.shift.y }
            }
        };
        const result = legalizeModel(model, "zh", ["pkg:A"]);
        expect(result.stop).toBe("clear");
        expect(result.count).toBe(1);
        expect(result.moved).toEqual(["pkg:A"]);
        expect(result.packages).toEqual({ A: { x: 258, y: 92 } });
        expect(result.classifiers).toEqual({});
        const next = applyResult(model, result);
        expect(layoutConflicts(next)).toEqual([]);
        // B stays pinned; the manual child keeps its relative override and follows the package.
        expect(next.layout?.packages?.B).toEqual({ x: 258, y: 28 });
        expect(next.layout?.packages?.a1).toEqual({ x: 16, y: 34 });
        const lay = computeClassLayout(next);
        expect(lay.pkgBoxes.A).toMatchObject({ x: 258, y: 92 });
        expect(lay.pkgBoxes.a1.x - lay.pkgBoxes.A.x).toBe(16);
        expect(lay.pkgBoxes.a1.y - lay.pkgBoxes.A.y).toBe(34);
    });
});

// ---------------------------------------------------------------------------
// v1.11 §17.4 #2 / §17.7 (task #102): nested package move with a growing ancestor.
// The dragged nested package yields to the nearest spot where its ancestor frames keep ≥ 8px to every
// shape outside their subtrees; pinned neighbours never move. Enabled by `movePkg` (pkg-move only).
// ---------------------------------------------------------------------------

describe("nested bounded context move: grown ancestors never push pinned neighbours (v1.11 §17.4 #2 / §17.7, #102)", () => {
    /** R (204×100 @28,28) with nested P (rel 16,34); C (172×50 @258,28). P dragged to override `relX`. */
    function nestedGrowthModel(relX: number): Model {
        const base: Model = {
            name: "nested-growth",
            packages: [pkg("R", "R"), pkg("P", "P", "R"), pkg("C", "C")],
            classifiers: [],
            relations: []
        };
        const lay0 = computeClassLayout(base);
        const R = lay0.pkgBoxes.R;
        const P = lay0.pkgBoxes.P;
        const C = lay0.pkgBoxes.C;
        expect(R).toMatchObject({ x: 28, y: 28, w: 204, h: 100 });
        expect(P).toMatchObject({ x: 44, y: 62, w: 172, h: 50 });
        expect(C).toMatchObject({ x: 258, y: 28, w: 172, h: 50 });
        // Pins: R and C at their snapshot world positions; P is the dragged package (active override).
        return {
            ...base,
            layout: {
                packages: {
                    R: { x: R.x - lay0.shift.x, y: R.y - lay0.shift.y },
                    C: { x: C.x - lay0.shift.x, y: C.y - lay0.shift.y },
                    P: { x: relX, y: P.y - R.y }
                }
            }
        };
    }

    it("the dragged nested bounded context yields to (32,34): R grows to 220 wide, C stays pinned", () => {
        const model = nestedGrowthModel(416);
        // Only R (grown to enclose P at rel 416 → 604 wide) and C conflict; P's own box (444..616) is clear of C.
        expect(layoutConflicts(model)).toEqual([["pkg:R", "pkg:C"]]);
        const result = legalizeModel(model, "zh", ["pkg:P"], { movePkg: "P", movePkgStart: { x: 16, y: 34 } });
        expect(result.stop).toBe("clear");
        expect(result.moved).toEqual(["pkg:P"]);
        expect(result.packages).toEqual({ P: { x: 32, y: 34 } });
        expect(result.classifiers).toEqual({});
        const next = applyResult(model, result);
        expect(next.layout?.packages?.R).toEqual({ x: 28, y: 28 });
        expect(next.layout?.packages?.C).toEqual({ x: 258, y: 28 });
        expect(next.layout?.packages?.P).toEqual({ x: 32, y: 34 });
        expect(layoutConflicts(next)).toEqual([]);
        const lay = computeClassLayout(next);
        expect(lay.pkgBoxes.R).toMatchObject({ x: 28, y: 28, w: 220, h: 100 });
        expect(lay.pkgBoxes.P).toMatchObject({ x: 60, y: 62, w: 172, h: 50 });
        expect(lay.pkgBoxes.C).toMatchObject({ x: 258, y: 28, w: 172, h: 50 });
    });

    it("without the movePkg option the old behaviour stays (scope guard: push / other commits unchanged)", () => {
        const model = nestedGrowthModel(416);
        const result = legalizeModel(model, "zh", ["pkg:P"]);
        expect(result.moved).toEqual(["pkg:C"]);
    });

    it("falls back to the drag-start relative position when no ring candidate clears the ancestor", () => {
        // P dropped far beyond the 320-ring reach of the legal region: every candidate keeps R over C.
        const model = nestedGrowthModel(4000);
        const result = legalizeModel(model, "zh", ["pkg:P"], { movePkg: "P", movePkgStart: { x: 16, y: 34 } });
        expect(result.stop).toBe("clear");
        expect(result.moved).toEqual(["pkg:P"]);
        expect(result.packages).toEqual({ P: { x: 16, y: 34 } });
        const next = applyResult(model, result);
        expect(next.layout?.packages?.R).toEqual({ x: 28, y: 28 });
        expect(next.layout?.packages?.C).toEqual({ x: 258, y: 28 });
        expect(layoutConflicts(next)).toEqual([]);
        const lay = computeClassLayout(next);
        expect(lay.pkgBoxes.R).toMatchObject({ x: 28, y: 28, w: 204, h: 100 });
        expect(lay.pkgBoxes.C).toMatchObject({ x: 258, y: 28, w: 172, h: 50 });
    });

    it("stops with no-progress instead of looping when neither a ring spot nor the start position is legal", () => {
        // Pathological pinned data: C is pinned on top of R's own frame, so no P position can clear it.
        const model: Model = {
            name: "pathological",
            packages: [pkg("R", "R"), pkg("P", "P", "R"), pkg("C", "C")],
            classifiers: [],
            relations: [],
            layout: { packages: { R: { x: 28, y: 28 }, C: { x: 30, y: 30 }, P: { x: 416, y: 34 } } }
        };
        const result = legalizeModel(model, "zh", ["pkg:P"], { movePkg: "P", movePkgStart: { x: 16, y: 34 } });
        expect(result.stop).toBe("no-progress");
        expect(result.count).toBeLessThanOrEqual(2);
    });
});
