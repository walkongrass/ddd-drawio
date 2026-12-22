import { describe, expect, it } from "vitest";
import {
    NOTE_GEOM,
    boxesConflict,
    computeClassLayout,
    midpointSegmentDirection,
    nearestPointOnBox,
    nearestPointOnPolyline,
    noteMetrics,
    polylineMidpoint,
    type Box
} from "@/model/drawio/classLayout";
import { clearLayoutOverrides, setNoteLayoutOverride } from "@/model/uml/operations";
import type { Classifier, ClassRelation, Model, Note, PackageNode } from "@/model/uml/types";
import { notesModel } from "./umlFixtures";

function cls(
    id: string,
    name: string,
    kind: "class" | "interface" = "class",
    packageId: string | null = null,
    attributes: string[] = [],
    methods: string[] = []
): Classifier {
    return {
        id,
        kind,
        packageId,
        name,
        abstract: false,
        attributes: attributes.map((text, index) => ({ id: `m-${id}-a${index + 1}`, text })),
        methods: methods.map((text, index) => ({ id: `m-${id}-m${index + 1}`, text }))
    };
}

function rel(id: string, fromId: string, toId: string, extra: Partial<ClassRelation> = {}): ClassRelation {
    return { id, kind: "ASSOCIATION", fromId, toId, label: "", fromMultiplicity: "", toMultiplicity: "", ...extra };
}

function pkg(id: string, name: string, parentId: string | null = null): PackageNode {
    return { id, name, parentId };
}

function note(id: string, text: string, targetKind: Note["targetKind"], targetId: string): Note {
    return { id, text, targetKind, targetId };
}

function base(partial: Partial<Model>): Model {
    return { name: "测试", packages: [], classifiers: [], relations: [], ...partial };
}

describe("noteMetrics (v1.5 §11.2)", () => {
    it("clamps narrow text to the 56px minimum and uses a single 28px line", () => {
        expect(noteMetrics("A")).toEqual({ lines: ["A"], w: 56, h: 28 });
        expect(noteMetrics("备注")).toEqual({ lines: ["备注"], w: 56, h: 28 });
    });

    it("sizes the width from the longest line: round(longest) + 16 + 6", () => {
        // 9 CJK chars = 103.5px → round(104) + 22 = 126
        const metrics = noteMetrics("这是一个很长的备注");
        expect(metrics.lines).toEqual(["这是一个很长的备注"]);
        expect(metrics.w).toBe(126);
        expect(metrics.h).toBe(28);
        // 11 CJK chars = 126.5px → round(127) + 22 = 149
        expect(noteMetrics("这是一个很长的备注文本").w).toBe(149);
    });

    it("wraps at 200px text width and clamps width at 222", () => {
        // 31 narrow chars = 199.64px → round 200 + 22 = 222 (single line)
        const maxLine = noteMetrics("a".repeat(31));
        expect(maxLine.lines).toEqual(["a".repeat(31)]);
        expect(maxLine.w).toBe(222);
        expect(maxLine.h).toBe(28);
        // 32 chars overflow 200px → hard-broken into two lines
        const wrapped = noteMetrics("a".repeat(32));
        expect(wrapped.lines).toEqual(["a".repeat(31), "a"]);
        expect(wrapped.w).toBe(222);
        expect(wrapped.h).toBe(2 * NOTE_GEOM.LINE_H + 2 * NOTE_GEOM.PAD_Y);
    });

    it("keeps explicit newlines and counts each line", () => {
        const metrics = noteMetrics("第一行\n第二行");
        expect(metrics.lines).toEqual(["第一行", "第二行"]);
        expect(metrics.w).toBe(57); // 3 CJK = 34.5 → round 35 + 22
        expect(metrics.h).toBe(44);
    });

    it("wraps long CJK text per character (15 CJK = 172.5px per line, 14 per 200px line)", () => {
        const metrics = noteMetrics("备".repeat(30));
        expect(metrics.lines).toEqual(["备".repeat(17), "备".repeat(13)]);
        expect(metrics.lines[0]).toHaveLength(17);
        expect(metrics.w).toBe(218); // 17 × 11.5 = 195.5 → round 196 + 22 = 218
        expect(metrics.h).toBe(44);
    });
});

describe("note edge geometry helpers (§11.2)", () => {
    it("nearestPointOnBox clamps outside points and intersects the centre ray inside", () => {
        const box: Box = { x: 100, y: 100, w: 100, h: 60 };
        expect(nearestPointOnBox(box, { x: 50, y: 120 }, { x: 150, y: 100 })).toEqual({ x: 100, y: 120 });
        expect(nearestPointOnBox(box, { x: 260, y: 300 }, { x: 150, y: 100 })).toEqual({ x: 200, y: 160 });
        // Inside: ray from centre (150,130) to the point (170,130) → right edge midpoint.
        expect(nearestPointOnBox(box, { x: 170, y: 130 }, { x: 150, y: 100 })).toEqual({ x: 200, y: 130 });
        // Inside, vertical → bottom edge.
        expect(nearestPointOnBox(box, { x: 150, y: 150 }, { x: 150, y: 100 })).toEqual({ x: 150, y: 160 });
        // Coincident with the centre → degenerate fallback.
        expect(nearestPointOnBox(box, { x: 150, y: 130 }, { x: 150, y: 100 })).toEqual({ x: 150, y: 100 });
        expect(nearestPointOnBox(box, { x: 150, y: 130 }, { x: 150, y: 160 })).toEqual({ x: 150, y: 160 });
    });

    it("nearestPointOnPolyline projects per segment, clamps and keeps the earlier segment on ties", () => {
        const points = [
            { x: 0, y: 0 },
            { x: 100, y: 0 },
            { x: 100, y: 100 }
        ];
        expect(nearestPointOnPolyline({ x: 40, y: 30 }, points)).toEqual({ x: 40, y: 0 });
        expect(nearestPointOnPolyline({ x: 130, y: 60 }, points)).toEqual({ x: 100, y: 60 });
        expect(nearestPointOnPolyline({ x: -20, y: -20 }, points)).toEqual({ x: 0, y: 0 });
        expect(nearestPointOnPolyline({ x: 50, y: 50 }, points)).toEqual({ x: 50, y: 0 });
        // Tie: equidistant from the corner along both legs keeps the earlier segment (first point).
        const tie = nearestPointOnPolyline({ x: 0, y: 100 }, points);
        expect(tie).toEqual({ x: 0, y: 0 });
        expect(nearestPointOnPolyline({ x: 5, y: 5 }, [{ x: 7, y: 8 }])).toEqual({ x: 7, y: 8 });
        expect(nearestPointOnPolyline({ x: 5, y: 5 }, [])).toBeNull();
    });

    it("midpointSegmentDirection agrees with polylineMidpoint and returns the containing segment direction", () => {
        const straight = [
            { x: 0, y: 10 },
            { x: 200, y: 10 }
        ];
        expect(midpointSegmentDirection(straight)).toEqual({ mid: { x: 100, y: 10 }, u: { x: 1, y: 0 } });
        const poly = [
            { x: 0, y: 0 },
            { x: 100, y: 0 },
            { x: 100, y: 100 },
            { x: 200, y: 100 }
        ];
        const result = midpointSegmentDirection(poly);
        expect(result.mid).toEqual(polylineMidpoint(poly));
        expect(result.mid).toEqual({ x: 100, y: 50 }); // length 300, half 150 → middle of segment 1
        expect(result.u).toEqual({ x: 0, y: 1 });
        // Half exactly on a corner → the earlier segment wins (half <= len → t = 1).
        const corner = midpointSegmentDirection([
            { x: 0, y: 0 },
            { x: 100, y: 0 },
            { x: 100, y: 100 }
        ]);
        expect(corner.mid).toEqual(polylineMidpoint([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }]));
        expect(corner.mid).toEqual({ x: 100, y: 0 });
        expect(corner.u).toEqual({ x: 1, y: 0 });
    });
});

describe("auto placement — class / interface / bounded context notes (§11.3)", () => {
    it("places an unassigned class note right of the class (R = target box), top-aligned", () => {
        const m = base({
            classifiers: [cls("c1", "A")],
            notes: [note("nt-1", "备注", "classifier", "c1")]
        });
        const layout = computeClassLayout(m, "zh");
        expect(layout.boxes["c1"]).toEqual({ x: 28, y: 28, w: 152, h: 58 });
        expect(layout.noteBoxes["nt-1"]).toEqual({ x: 204, y: 28, w: 56, h: 28 });
        expect(layout.noteEdges["nt-1"]).toEqual({ sx: 204, sy: 42, ex: 180, ey: 42 });
        expect(layout.shift).toEqual({ x: 0, y: 0 });
    });

    it("uses the outermost ancestor bounded context R for classes inside nested bounded contexts", () => {
        const m = base({
            packages: [pkg("p-root", "根"), pkg("p-child", "子", "p-root")],
            classifiers: [cls("c1", "A", "class", "p-child")],
            notes: [note("nt-1", "备注", "classifier", "c1")]
        });
        const layout = computeClassLayout(m, "zh");
        const rootBox = layout.pkgBoxes["p-root"];
        const targetBox = layout.boxes["c1"];
        expect(layout.noteBoxes["nt-1"]).toEqual({ x: rootBox.x + rootBox.w + 24, y: targetBox.y, w: 56, h: 28 });
    });

    it("places a bounded context note right of the top-level bounded context R, top-aligned with R", () => {
        const m = base({
            packages: [pkg("p1", "订单")],
            classifiers: [cls("c1", "A", "class", "p1")],
            notes: [note("nt-1", "限界上下文备注", "package", "p1")]
        });
        const layout = computeClassLayout(m, "zh");
        const rootBox = layout.pkgBoxes["p1"];
        const metrics = noteMetrics("限界上下文备注");
        expect(layout.noteBoxes["nt-1"]).toEqual({ x: rootBox.x + rootBox.w + 24, y: rootBox.y, w: metrics.w, h: metrics.h });
    });

    it("falls through to R below when the right side is blocked down to R's bottom edge", () => {
        // p-left (1 short class) beside p-right (2 tall classes) → p-right spans the whole height of p-left.
        const m = base({
            packages: [pkg("p-left", "左"), pkg("p-right", "右")],
            classifiers: [
                cls("c-left", "A", "class", "p-left"),
                cls("c-r1", "R1", "class", "p-right", ["- a: int", "- b: int", "- c: int"]),
                cls("c-r2", "R2", "class", "p-right", ["- d: int", "- e: int", "- f: int"])
            ],
            notes: [note("nt-1", "左类备注", "classifier", "c-left")]
        });
        const layout = computeClassLayout(m, "zh");
        const R = layout.pkgBoxes["p-left"];
        const T = layout.boxes["c-left"];
        const P = layout.pkgBoxes["p-right"];
        expect(P.h).toBeGreaterThan(R.h);
        expect(layout.noteBoxes["nt-1"]).toEqual({ x: T.x, y: R.y + R.h + 16, w: noteMetrics("左类备注").w, h: 28 });
    });

    it("uses R left when right and below are blocked; voids it and uses the fallback when left leaves the page", () => {
        const classifiers = [cls("c1", "A", "class", "p-root")];
        const notes = [note("nt-1", "备注", "classifier", "c1")];
        const blockers = (rootX: number): Partial<Model> => ({
            packages: [pkg("p-root", "根"), pkg("p-right-block", "右挡"), pkg("p-below-block", "下挡")],
            classifiers,
            notes,
            layout: {
                packages: {
                    "p-root": { x: rootX, y: 28, w: 240, h: 160 },
                    "p-right-block": { x: rootX + 240 + 26, y: 28, w: 4000, h: 4000 },
                    "p-below-block": { x: rootX + 16 + 28, y: 28 + 160 + 16, w: 4000, h: 4000 }
                }
            }
        });

        // R.x = 400 → candidate 3 (R left) fits: x = R.x − 24 − w, y = T.y.
        const leftLayout = computeClassLayout(base(blockers(400)), "zh");
        const R = leftLayout.pkgBoxes["p-root"];
        const T = leftLayout.boxes["c1"];
        expect(leftLayout.noteBoxes["nt-1"]).toEqual({ x: R.x - 24 - 56, y: T.y, w: 56, h: 28 });

        // R.x = 28 → candidate 3 is x < 4 → void → fallback right of every obstacle, shifted down from T.y.
        const fallbackLayout = computeClassLayout(base(blockers(28)), "zh");
        const rightBlock = fallbackLayout.pkgBoxes["p-right-block"];
        const T2 = fallbackLayout.boxes["c1"];
        expect(fallbackLayout.noteBoxes["nt-1"]).toEqual({ x: rightBlock.x + rightBlock.w + 24, y: T2.y, w: 56, h: 28 });
    });

    it("stacks multiple notes on the same target without overlaps, in model.notes order", () => {
        const texts = ["第一条备注", "第二条稍微长一些的备注内容", "第三条"];
        const m = base({
            classifiers: [cls("c1", "A")],
            notes: texts.map((text, index) => note(`nt-${index + 1}`, text, "classifier", "c1"))
        });
        const layout = computeClassLayout(m, "zh");
        const boxes = texts.map((_, index) => layout.noteBoxes[`nt-${index + 1}`]);
        expect(boxes.every(Boolean)).toBe(true);
        for (let i = 0; i < boxes.length; i += 1) {
            for (let j = i + 1; j < boxes.length; j += 1) {
                expect(boxesConflict(boxes[i], boxes[j])).toBe(false);
            }
        }
        // Note 1 lands right of the class (candidate 1); note 2 is pushed down by 8px steps inside R;
        // note 3 cannot fit below note 2 before R's bottom edge (maxY = 86) → falls through to R below.
        expect(boxes[0]).toEqual({ x: 204, y: 28, w: 80, h: 28 });
        expect(boxes[1]).toEqual({ x: 204, y: 68, w: 172, h: 28 });
        expect(boxes[2]).toEqual({ x: 28, y: 102, w: 57, h: 28 });
        expect(boxes[1].y).toBeGreaterThan(boxes[0].y);
        expect(boxes[2].y).toBeGreaterThan(boxes[1].y);
    });

    it("auto notes never conflict with class boxes, labels or multiplicities", () => {
        const layout = computeClassLayout(notesModel(), "zh");
        const classBoxes = Object.values(layout.boxes);
        const labelBoxes = Object.values(layout.labelBoxes).filter((box): box is Box => box !== null);
        const multBoxes = Object.values(layout.multBoxes).flatMap((mult) => [mult.from, mult.to].filter((box): box is Box => box !== undefined));
        for (const id of ["nt-order", "nt-package"]) {
            const noteBox = layout.noteBoxes[id];
            expect(noteBox).toBeDefined();
            for (const obstacle of [...classBoxes, ...labelBoxes, ...multBoxes, ...Object.values(layout.pkgBoxes)]) {
                expect(boxesConflict(noteBox, obstacle)).toBe(false);
            }
        }
        const relationNote = layout.noteBoxes["nt-relation"];
        for (const obstacle of [...classBoxes, ...labelBoxes, ...multBoxes]) {
            expect(boxesConflict(relationNote, obstacle)).toBe(false);
        }
        const autoNotes = ["nt-order", "nt-package", "nt-relation"].map((id) => layout.noteBoxes[id]);
        for (let i = 0; i < autoNotes.length; i += 1) {
            for (let j = i + 1; j < autoNotes.length; j += 1) {
                expect(boxesConflict(autoNotes[i], autoNotes[j])).toBe(false);
            }
        }
    });
});

describe("auto placement — relation notes (§11.3 + v18 fallback)", () => {
    it("places a note above the midpoint of a horizontal straight relation (n = up)", () => {
        const m = base({
            classifiers: [cls("c1", "A"), cls("c2", "B")],
            relations: [rel("r1", "c1", "c2")],
            notes: [note("nt-1", "备注", "relation", "r1")],
            layout: { classifiers: { c1: { x: 28, y: 200 }, c2: { x: 320, y: 200 } } }
        });
        const layout = computeClassLayout(m, "zh");
        expect(layout.edges["r1"].points).toEqual([
            { x: 180, y: 229 },
            { x: 320, y: 229 }
        ]);
        expect(layout.noteBoxes["nt-1"]).toEqual({ x: 222, y: 177, w: 56, h: 28 });
        expect(layout.noteEdges["nt-1"]).toEqual({ sx: 250, sy: 205, ex: 250, ey: 229 });
    });

    it("places a note right of the midpoint of a vertical relation (normal flipped to up / right)", () => {
        const m = base({
            classifiers: [cls("c1", "A"), cls("c2", "B")],
            relations: [rel("r1", "c1", "c2")],
            notes: [note("nt-1", "备注", "relation", "r1")],
            layout: { classifiers: { c1: { x: 28, y: 28 }, c2: { x: 28, y: 220 } } }
        });
        const layout = computeClassLayout(m, "zh");
        expect(layout.edges["r1"].points).toEqual([
            { x: 104, y: 86 },
            { x: 104, y: 220 }
        ]);
        expect(layout.noteBoxes["nt-1"]).toEqual({ x: 128, y: 139, w: 56, h: 28 });
        expect(layout.noteEdges["nt-1"]).toEqual({ sx: 128, sy: 153, ex: 104, ey: 153 });
    });

    it("voids a direction leaving the page (x / y < 4) and falls back to −n dist 24 when both sides are void", () => {
        const tallText = Array.from({ length: 17 }, () => "a").join("\n");
        const m = base({
            classifiers: [cls("c1", "A"), cls("c2", "B")],
            relations: [rel("r1", "c1", "c2")],
            notes: [note("nt-1", tallText, "relation", "r1")],
            layout: { classifiers: { c1: { x: 28, y: 28 }, c2: { x: 28, y: 200 } } }
        });
        const layout = computeClassLayout(m, "zh");
        const metrics = noteMetrics(tallText);
        expect(metrics.w).toBe(56);
        expect(metrics.h).toBe(17 * 16 + 12);
        // Midpoint (104, 143); n = right: first candidate y = round(143 − 142) = 1 < 4 → void;
        // −n (left): x = 24 ≥ 4 but y = 1 < 4 → void; both fail with no in-page candidate →
        // fallback −n side dist 24 at world (24, 1) → shift dx = 4, dy = 27.
        expect(layout.shift).toEqual({ x: 4, y: 27 });
        expect(layout.noteBoxes["nt-1"]).toEqual({ x: 28, y: 28, w: 56, h: metrics.h });
        // Edge: E = nearest point on the vertical polyline, S = nearest point on the note box.
        expect(layout.noteEdges["nt-1"]).toEqual({ sx: 84, sy: 170, ex: 108, ey: 170 });
        expect(layout.width).toBe(380);
        expect(layout.height).toBe(340);
    });

    it("shifts the relation note along the normal by 8px steps when a label / obstacle blocks the first spot", () => {
        const withObstacle = base({
            classifiers: [cls("c1", "A"), cls("c2", "B")],
            relations: [rel("r1", "c1", "c2", { label: "关系标签" })],
            notes: [note("nt-1", "备注", "relation", "r1")],
            layout: { classifiers: { c1: { x: 28, y: 200 }, c2: { x: 320, y: 200 } } }
        });
        const plain = base({
            classifiers: [cls("c1", "A"), cls("c2", "B")],
            relations: [rel("r1", "c1", "c2")],
            notes: [note("nt-1", "备注", "relation", "r1")],
            layout: { classifiers: { c1: { x: 28, y: 200 }, c2: { x: 320, y: 200 } } }
        });
        const layout = computeClassLayout(withObstacle, "zh");
        const plainLayout = computeClassLayout(plain, "zh");
        const noteBox = layout.noteBoxes["nt-1"];
        const label = layout.labelBoxes["r1"];
        expect(label).not.toBeNull();
        expect(noteBox.y).not.toBe(plainLayout.noteBoxes["nt-1"].y);
        if (label) {
            expect(boxesConflict(noteBox, label)).toBe(false);
        }
        // Horizontal relation → box.y = M.y − dist − h, so (M.y − h − box.y − 24) must be a non-negative multiple of 8.
        const stepped = 229 - 28 - noteBox.y - 24;
        expect(stepped).toBeGreaterThan(0);
        expect(stepped % 8).toBe(0);
        // Still the up side (above the line).
        expect(noteBox.y + noteBox.h).toBeLessThan(229);
    });

    it("avoids the association-class box on the same relation and anchors the link on the polyline", () => {
        const layout = computeClassLayout(notesModel(), "zh");
        // notesModel has an association class anchored below the midpoint; the relation note is pushed
        // down (the up side is blocked by the label) but must stay clear of the association-class box.
        const relationNote = layout.noteBoxes["nt-relation"];
        const assocBox = layout.boxes["n-link"];
        expect(relationNote).toBeDefined();
        expect(assocBox).toBeDefined();
        expect(boxesConflict(relationNote, assocBox)).toBe(false);
        // The association-class anchor stays below the relation's first segment; the note is below it too but clear.
        expect(assocBox.y).toBeGreaterThan(layout.edges["r-order-pay"].points[0].y);

        const geo = layout.edges["r-order-pay"];
        const link = layout.noteEdges["nt-relation"];
        expect(link).toBeDefined();
        // E lies on the relation polyline and is the nearest point to the note centre.
        const center = { x: relationNote.x + relationNote.w / 2, y: relationNote.y + relationNote.h / 2 };
        expect(link.ex).toBeCloseTo(nearestPointOnPolyline(center, geo.points)!.x, 5);
        expect(link.ey).toBeCloseTo(nearestPointOnPolyline(center, geo.points)!.y, 5);
        // S lies on the note box boundary: top-centre (the anchor is directly above the note).
        expect(link.sx).toBe(center.x);
        expect(link.sy).toBe(relationNote.y);
    });
});

describe("manual note positions, overrides, frozen notes and reset (§11.4)", () => {
    it("uses layout.notes world coordinates and shifts negative coordinates into the page", () => {
        const m = base({
            classifiers: [cls("c1", "A")],
            notes: [note("nt-1", "备注", "classifier", "c1")],
            layout: { notes: { "nt-1": { x: -60, y: -30 } } }
        });
        const layout = computeClassLayout(m, "zh");
        expect(layout.shift).toEqual({ x: 88, y: 58 });
        expect(layout.noteBoxes["nt-1"]).toEqual({ x: 28, y: 28, w: 56, h: 28 });
        // Link: E = nearest point on the class box to the note centre; S = nearest point on the note box.
        // Note centre (56, 42) → target box c1 (116, 86, 152, 58) → clamp → (116, 86); S → (56, 56)? clamp E → (84, 56).
        expect(layout.noteEdges["nt-1"]).toEqual({ sx: 84, sy: 56, ex: 116, ey: 86 });
    });

    it("clamps manual positions to ±100000 and reset clears them back to auto placement", () => {
        const m = base({
            classifiers: [cls("c1", "A")],
            notes: [note("nt-1", "备注", "classifier", "c1")]
        });
        const auto = computeClassLayout(m, "zh");
        expect(auto.noteBoxes["nt-1"]).toEqual({ x: 204, y: 28, w: 56, h: 28 });

        expect(setNoteLayoutOverride(m, "nt-1", { x: 999999, y: -999999 })).toBe(true);
        expect(m.layout?.notes).toEqual({ "nt-1": { x: 100000, y: -100000 } });
        const clamped = computeClassLayout(m, "zh");
        expect(clamped.noteBoxes["nt-1"]).toEqual({ x: 100000, y: 28, w: 56, h: 28 });
        expect(clamped.width).toBe(100000 + 56 + 28);
        // dy = 28 - (-100000) = 100028 pushes everything down; the class box bottom (86) sets the height.
        expect(clamped.height).toBe(86 + 100028 + 28);

        expect(clearLayoutOverrides(m)).toBe(true);
        const afterReset = computeClassLayout(m, "zh");
        expect(afterReset.noteBoxes["nt-1"]).toEqual(auto.noteBoxes["nt-1"]);
        expect(afterReset.noteEdges["nt-1"]).toEqual(auto.noteEdges["nt-1"]);
    });

    it("noteOverrides (world coordinates) win over layout.notes and frozenNotes", () => {
        const m = base({
            classifiers: [cls("c1", "A")],
            notes: [note("nt-1", "备注", "classifier", "c1")],
            layout: { notes: { "nt-1": { x: -60, y: -30 } } }
        });
        const layout = computeClassLayout(m, "zh", {
            noteOverrides: { "nt-1": { x: 400, y: 300 } },
            frozenNotes: { "nt-1": { x: -60, y: -30, w: 56, h: 28 } },
            frozen: { roots: {}, shift: { x: 88, y: 58 }, minWidth: 500, minHeight: 400 }
        });
        expect(layout.noteBoxes["nt-1"]).toEqual({ x: 488, y: 358, w: 56, h: 28 });
    });

    it("keeps other notes at their drag-start snapshot while one note is dragged", () => {
        const m = base({
            classifiers: [cls("c1", "A")],
            notes: [note("nt-1", "第一条备注", "classifier", "c1"), note("nt-2", "第二条", "classifier", "c1")]
        });
        const start = computeClassLayout(m, "zh");
        expect(start.shift).toEqual({ x: 0, y: 0 });
        const a = start.noteBoxes["nt-1"];
        const b = start.noteBoxes["nt-2"];
        expect(b.y).toBeGreaterThan(a.y);

        const frozenFrame = { roots: {}, shift: start.shift, minWidth: start.width, minHeight: start.height };
        const frozenNotes = { "nt-1": { ...a }, "nt-2": { ...b } };
        // Drag nt-1 far away: without freezing, nt-2 would snap up to nt-1's old slot.
        const dragged = computeClassLayout(m, "zh", {
            noteOverrides: { "nt-1": { x: 500, y: 400 } },
            frozenNotes,
            frozen: frozenFrame
        });
        expect(dragged.noteBoxes["nt-1"]).toEqual({ x: 500, y: 400, w: a.w, h: a.h });
        expect(dragged.noteBoxes["nt-2"]).toEqual(b);
        // Prove the snapshot matters: with the same override but no frozenNotes, nt-2 moves up.
        const unfrozen = computeClassLayout(m, "zh", {
            noteOverrides: { "nt-1": { x: 500, y: 400 } },
            frozen: frozenFrame
        });
        expect(unfrozen.noteBoxes["nt-2"].y).toBe(a.y);
        expect(unfrozen.noteBoxes["nt-2"].y).not.toBe(b.y);
    });
});

describe("notes follow their targets", () => {
    it("a class note follows a manual class position and its link re-anchors on the moved box", () => {
        const m = base({
            packages: [pkg("p1", "订单")],
            classifiers: [cls("c1", "A", "class", "p1")],
            notes: [note("nt-1", "备注", "classifier", "c1")]
        });
        const before = computeClassLayout(m, "zh");
        expect(before.noteBoxes["nt-1"].y).toBe(before.boxes["c1"].y);
        const beforeAnchor = before.noteEdges["nt-1"];

        m.layout = { classifiers: { c1: { x: 16, y: 120 } } };
        const after = computeClassLayout(m, "zh");
        const movedBox = after.boxes["c1"];
        expect(movedBox.y).toBeGreaterThan(before.boxes["c1"].y);
        expect(after.noteBoxes["nt-1"].y).toBe(movedBox.y);
        expect(after.noteBoxes["nt-1"].x).toBe(after.pkgBoxes["p1"].x + after.pkgBoxes["p1"].w + 24);
        // Link E is on the new class box boundary at the note centre's y.
        const noteCenterY = after.noteBoxes["nt-1"].y + after.noteBoxes["nt-1"].h / 2;
        expect(after.noteEdges["nt-1"].ey).toBeCloseTo(noteCenterY, 5);
        expect(after.noteEdges["nt-1"].ex).toBeCloseTo(movedBox.x + movedBox.w, 5);
        expect(after.noteEdges["nt-1"]).not.toEqual(beforeAnchor);
    });

    it("a resized class grows its bounded context and the bounded context / class notes follow the new boundaries", () => {
        const m = base({
            packages: [pkg("p1", "订单")],
            classifiers: [cls("c1", "A", "class", "p1")],
            notes: [note("nt-class", "类备注", "classifier", "c1"), note("nt-pkg", "限界上下文备注", "package", "p1")]
        });
        const before = computeClassLayout(m, "zh");
        m.layout = { classifiers: { c1: { x: 16, y: 34, w: 300, h: 80 } } };
        const after = computeClassLayout(m, "zh");
        const pkgBox = after.pkgBoxes["p1"];
        const classBox = after.boxes["c1"];
        expect(classBox.w).toBe(300);
        expect(pkgBox.w).toBeGreaterThan(before.pkgBoxes["p1"].w);
        expect(after.noteBoxes["nt-pkg"].x).toBe(pkgBox.x + pkgBox.w + 24);
        expect(after.noteBoxes["nt-pkg"].x).toBeGreaterThan(before.noteBoxes["nt-pkg"].x);
        expect(after.noteBoxes["nt-pkg"].y).toBeGreaterThanOrEqual(pkgBox.y);
        expect(boxesConflict(after.noteBoxes["nt-pkg"], after.noteBoxes["nt-class"])).toBe(false);
        // The class note's link anchor sits on the enlarged class box's right edge.
        expect(after.noteEdges["nt-class"].ex).toBeCloseTo(classBox.x + classBox.w, 5);
    });

    it("a relation note follows a rerouted relation polyline", () => {
        const m = base({
            classifiers: [cls("c1", "A"), cls("c2", "B")],
            relations: [rel("r1", "c1", "c2")],
            notes: [note("nt-1", "备注", "relation", "r1")],
            layout: { classifiers: { c1: { x: 28, y: 200 }, c2: { x: 320, y: 200 } } }
        });
        const before = computeClassLayout(m, "zh");
        expect(before.noteBoxes["nt-1"]).toEqual({ x: 222, y: 177, w: 56, h: 28 });

        // Move c2 down → the relation becomes diagonal; u changes and the note lands on the new normal.
        m.layout = { classifiers: { c1: { x: 28, y: 200 }, c2: { x: 320, y: 300 } } };
        const after = computeClassLayout(m, "zh");
        const geo = after.edges["r1"];
        expect(geo.points).not.toEqual(before.edges["r1"].points);
        const noteBox = after.noteBoxes["nt-1"];
        expect(noteBox).not.toEqual(before.noteBoxes["nt-1"]);
        // E lies on the new polyline.
        const center = { x: noteBox.x + noteBox.w / 2, y: noteBox.y + noteBox.h / 2 };
        const nearest = nearestPointOnPolyline(center, geo.points)!;
        expect(after.noteEdges["nt-1"].ex).toBeCloseTo(nearest.x, 5);
        expect(after.noteEdges["nt-1"].ey).toBeCloseTo(nearest.y, 5);
        // The note is on the up / right side of the midpoint: its centre is above-right of the midpoint.
        const dir = midpointSegmentDirection(geo.points);
        expect(center.y).toBeLessThan(dir.mid.y + 1e-6);
    });

    it("note labels participate in the page size", () => {
        const text = "a".repeat(31); // single 222px-wide line
        const withNote = base({
            classifiers: [cls("c1", "A")],
            notes: [note("nt-1", text, "classifier", "c1")]
        });
        const without = base({ classifiers: [cls("c1", "A")] });
        const layoutWith = computeClassLayout(withNote, "zh");
        const layoutWithout = computeClassLayout(without, "zh");
        expect(layoutWith.noteBoxes["nt-1"]).toEqual({ x: 204, y: 28, w: 222, h: 28 });
        expect(layoutWithout.width).toBe(380);
        expect(layoutWith.width).toBe(204 + 222 + 28);
        expect(layoutWith.height).toBe(240);
    });

    it("notes do not move any class, bounded context, relation, annotation or association anchor (only the page shift)", () => {
        const withoutNotes = notesModel();
        delete withoutNotes.notes;
        delete withoutNotes.layout;
        const a = computeClassLayout(withoutNotes, "zh");
        const b = computeClassLayout(notesModel(), "zh");
        expect(a.shift).toEqual({ x: 0, y: 0 });
        expect(b.shift).toEqual({ x: 88, y: 58 });
        const { x: dx, y: dy } = b.shift;
        for (const id of Object.keys(a.boxes)) {
            expect(b.boxes[id]).toEqual({ ...a.boxes[id], x: a.boxes[id].x + dx, y: a.boxes[id].y + dy });
        }
        for (const id of Object.keys(a.pkgBoxes)) {
            const before = a.pkgBoxes[id];
            const after = b.pkgBoxes[id];
            expect({ x: after.x - dx, y: after.y - dy, w: after.w, h: after.h, tabW: after.tabW, tabLabel: after.tabLabel }).toEqual(before);
        }
        for (const id of Object.keys(a.edges)) {
            const shiftPoint = (p: { x: number; y: number }) => ({ x: p.x + dx, y: p.y + dy });
            expect(b.edges[id].points).toEqual(a.edges[id].points.map(shiftPoint));
            expect(b.edges[id].waypoints).toEqual(a.edges[id].waypoints.map(shiftPoint));
        }
        for (const id of Object.keys(a.labelBoxes)) {
            const before = a.labelBoxes[id];
            const after = b.labelBoxes[id];
            expect(after).toEqual(before ? { ...before, x: before.x + dx, y: before.y + dy } : before);
        }
        for (const id of Object.keys(a.multBoxes)) {
            for (const end of ["from", "to"] as const) {
                const before = a.multBoxes[id][end];
                const after = b.multBoxes[id][end];
                expect(after).toEqual(before ? { ...before, x: before.x + dx, y: before.y + dy } : before);
            }
        }
        for (const id of Object.keys(a.assocEdges)) {
            const before = a.assocEdges[id];
            const after = b.assocEdges[id];
            expect(after).toEqual({
                ax: before.ax + dx,
                ay: before.ay + dy,
                sx: before.sx + dx,
                sy: before.sy + dy,
                ex: before.ex + dx,
                ey: before.ey + dy
            });
        }
        // Only the page grows (notes extend below the content).
        expect(b.height).toBeGreaterThan(a.height);
    });
});
