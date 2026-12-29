import { describe, expect, it } from "vitest";
import { computeClassLayout, type Box } from "@/model/drawio/classLayout";
import { computeSequenceLayout } from "@/model/drawio/sequenceLayout";
import { computeUseCaseLayout } from "@/model/drawio/useCaseLayout";
import {
    applyMarquee,
    classMarqueeItems,
    normalizeRect,
    rectContains,
    rectsIntersect,
    seqMarqueeItems,
    ucMarqueeItems
} from "@/model/uml/marquee";
import type { ClassMultiItem, SeqMultiItem, UcMultiItem } from "@/model/uml/multiSelection";
import { createSampleModel, createSequenceSample, createUseCaseSample } from "@/model/uml/sample";
import { createEmptyModel, type Model, type SequenceDiagram } from "@/model/uml/types";
import { notesModel } from "../drawio/umlFixtures";

function boxOf(keys: string[], records: Record<string, Box>): { id: string; box: Box }[] {
    return keys.map((id) => ({ id, box: records[id] })).filter((entry) => entry.box !== undefined);
}

describe("marquee pure functions (spec v1.20 §28.5 / AC-537)", () => {
    describe("normalizeRect", () => {
        it("normalizes four drag directions to the same top-left rectangle", () => {
            expect(normalizeRect(10, 20, 30, 60)).toEqual({ x: 10, y: 20, w: 20, h: 40 });
            expect(normalizeRect(30, 60, 10, 20)).toEqual({ x: 10, y: 20, w: 20, h: 40 });
            expect(normalizeRect(30, 20, 10, 60)).toEqual({ x: 10, y: 20, w: 20, h: 40 });
            expect(normalizeRect(10, 60, 30, 20)).toEqual({ x: 10, y: 20, w: 20, h: 40 });
        });

        it("allows zero width / height (a degenerate rect)", () => {
            expect(normalizeRect(15, 25, 15, 25)).toEqual({ x: 15, y: 25, w: 0, h: 0 });
            expect(normalizeRect(10, 5, 10, 40)).toEqual({ x: 10, y: 5, w: 0, h: 35 });
            expect(normalizeRect(40, 5, 10, 5)).toEqual({ x: 10, y: 5, w: 30, h: 0 });
        });
    });

    describe("rectsIntersect (open interval: touching edges do not count)", () => {
        const a: Box = { x: 10, y: 10, w: 20, h: 20 };
        it("returns true when the interiors overlap", () => {
            expect(rectsIntersect(a, { x: 20, y: 20, w: 20, h: 20 })).toBe(true);
            expect(rectsIntersect(a, { x: 12, y: 12, w: 2, h: 2 })).toBe(true); // inner
            expect(rectsIntersect({ x: 0, y: 0, w: 100, h: 100 }, a)).toBe(true); // contains
        });
        it("returns false for edge / corner contact and separation", () => {
            expect(rectsIntersect(a, { x: 30, y: 10, w: 20, h: 20 })).toBe(false); // right edge touch
            expect(rectsIntersect(a, { x: 10, y: 30, w: 20, h: 20 })).toBe(false); // bottom edge touch
            expect(rectsIntersect(a, { x: 30, y: 30, w: 5, h: 5 })).toBe(false); // corner touch
            expect(rectsIntersect(a, { x: 50, y: 50, w: 5, h: 5 })).toBe(false); // apart
            expect(rectsIntersect(a, { x: 10, y: 10, w: 0, h: 20 })).toBe(false); // zero-width
        });
    });

    describe("rectContains (boundary tolerance 0.001)", () => {
        const outer: Box = { x: 0, y: 0, w: 100, h: 100 };
        it("returns true for strictly inside, equal and boundary-touching boxes", () => {
            expect(rectContains(outer, { x: 10, y: 10, w: 20, h: 20 })).toBe(true);
            expect(rectContains(outer, { x: 0, y: 0, w: 100, h: 100 })).toBe(true);
            expect(rectContains(outer, { x: 0.0005, y: 0, w: 100, h: 100 })).toBe(true); // within tolerance
            expect(rectContains(outer, { x: 0, y: 0, w: 0, h: 0 })).toBe(true);
        });
        it("returns false when any side sticks out", () => {
            expect(rectContains(outer, { x: -0.01, y: 0, w: 10, h: 10 })).toBe(false);
            expect(rectContains(outer, { x: 0, y: 0, w: 100.01, h: 10 })).toBe(false);
            expect(rectContains(outer, { x: 50, y: 50, w: 60, h: 10 })).toBe(false);
            expect(rectContains(outer, { x: 0, y: 95, w: 10, h: 10 })).toBe(false);
        });
    });

    describe("classMarqueeItems", () => {
        const model = notesModel();
        const layout = computeClassLayout(model, "zh");

        it("selects classifiers / interfaces and notes by intersection (model order), packages only when fully contained", () => {
            const all: Box = { x: 0, y: 0, w: 10000, h: 10000 };
            const items = classMarqueeItems(model, layout, all);
            const pkgIds = model.packages.map((p) => p.id);
            const clsIds = model.classifiers.map((c) => c.id);
            const noteIds = (model.notes ?? []).map((n) => n.id);
            expect(items).toEqual([
                ...pkgIds.map((id) => ({ type: "package", id })),
                ...clsIds.map((id) => ({ type: "classifier", id })),
                ...noteIds.map((id) => ({ type: "note", id }))
            ] as ClassMultiItem[]);
            // relations never take part
            expect(items.some((item) => (item.type as string) === "relation")).toBe(false);
        });

        it("a package only partly covered is not selected, while its intersecting classes are", () => {
            const pkgId = layout.pkgOrder[0];
            const pkg = layout.pkgBoxes[pkgId];
            const partial: Box = { x: pkg.x, y: pkg.y, w: pkg.w / 2, h: pkg.h / 2 };
            const items = classMarqueeItems(model, layout, partial);
            expect(items.some((item) => item.type === "package" && item.id === pkgId)).toBe(false);
            const inside = Object.entries(layout.boxes).filter(([, box]) => rectsIntersect(partial, box));
            for (const [id] of inside) {
                expect(items).toContainEqual({ type: "classifier", id });
            }
            expect(items.filter((item) => item.type === "classifier").length).toBe(inside.length);
        });

        it("an empty rectangle outside everything selects nothing", () => {
            expect(classMarqueeItems(model, layout, { x: -500, y: -500, w: 10, h: 10 })).toEqual([]);
        });

        it("matches the boxes / noteBoxes / pkgBoxes geometry of computeClassLayout", () => {
            const rect: Box = { x: layout.boxes["n-order"].x - 1, y: layout.boxes["n-order"].y - 1, w: layout.boxes["n-order"].w + 2, h: layout.boxes["n-order"].h + 2 };
            const items = classMarqueeItems(model, layout, rect);
            expect(items).toContainEqual({ type: "classifier", id: "n-order" });
            const note = Object.entries(layout.noteBoxes)[0];
            const noteRect: Box = { x: note[1].x + 2, y: note[1].y + 2, w: 4, h: 4 };
            const noteItems = classMarqueeItems(model, layout, noteRect);
            expect(noteItems).toContainEqual({ type: "note", id: note[0] });
        });
    });

    describe("ucMarqueeItems", () => {
        const uc = createUseCaseSample();
        const layout = computeUseCaseLayout(uc);

        it("order is boundary → actor → use case; boundaries only when fully contained, relations excluded", () => {
            const all: Box = { x: -10000, y: -10000, w: 20000, h: 20000 };
            const items = ucMarqueeItems(uc, layout, all);
            expect(items).toEqual([
                ...uc.boundaries.map((b) => ({ type: "boundary", id: b.id })),
                ...uc.actors.map((a) => ({ type: "actor", id: a.id })),
                ...uc.useCases.map((n) => ({ type: "usecase", id: n.id }))
            ] as UcMultiItem[]);
            expect(items.some((item) => (item.type as string) === "relation")).toBe(false);
        });

        it("actors and use cases intersect; a boundary partially covered is not selected", () => {
            const sb = layout.boundaryBoxes["sb-shop"];
            const partial: Box = { x: sb.x, y: sb.y, w: sb.w / 4, h: sb.h / 4 };
            const items = ucMarqueeItems(uc, layout, partial);
            expect(items.some((item) => item.type === "boundary")).toBe(false);
            const actors = Object.entries(layout.actorBoxes).filter(([, b]) => rectsIntersect(partial, b));
            for (const [id] of actors) {
                expect(items).toContainEqual({ type: "actor", id });
            }
            const ucs = Object.entries(layout.ucBoxes).filter(([, b]) => rectsIntersect(partial, b));
            for (const [id] of ucs) {
                expect(items).toContainEqual({ type: "usecase", id });
            }
            expect(items.filter((i) => i.type === "actor").length).toBe(actors.length);
            expect(items.filter((i) => i.type === "usecase").length).toBe(ucs.length);
        });

        it("the full boundary box selects the boundary and also everything intersecting inside it", () => {
            const sb = layout.boundaryBoxes["sb-shop"];
            const items = ucMarqueeItems(uc, layout, sb);
            expect(items[0]).toEqual({ type: "boundary", id: "sb-shop" });
            expect(items.filter((i) => i.type === "boundary")).toHaveLength(1);
            const inBox = Object.entries(layout.ucBoxes).filter(([, b]) => rectsIntersect(sb, b));
            expect(items.filter((i) => i.type === "usecase").length).toBe(inBox.length);
        });

        it("no match → empty list", () => {
            expect(ucMarqueeItems(uc, layout, { x: -9999, y: -9999, w: 5, h: 5 })).toEqual([]);
        });
    });

    describe("seqMarqueeItems", () => {
        const model = createEmptyModel("时序");
        model.sequence = createSequenceSample();
        const sd: SequenceDiagram = model.sequence[0];
        const layout = computeSequenceLayout(sd, model);

        it("order is participant → message → note; header boxes intersect, notes intersect", () => {
            const all: Box = { x: -10000, y: -10000, w: 20000, h: 20000 };
            const items = seqMarqueeItems(sd, layout, all);
            expect(items).toEqual([
                ...sd.participants.map((p) => ({ type: "seqParticipant", id: p.id })),
                ...sd.messages.map((m) => ({ type: "seqMessage", id: m.id })),
                ...(sd.notes ?? []).map((n) => ({ type: "seqNote", id: n.id }))
            ] as SeqMultiItem[]);
        });

        it("a header box is hit when the rect intersects it, not when it is merely near", () => {
            const box = layout.headerBoxes["sp-customer"];
            expect(seqMarqueeItems(sd, layout, { x: box.x + box.w - 1, y: box.y + 1, w: 5, h: 5 })).toContainEqual({
                type: "seqParticipant",
                id: "sp-customer"
            });
            const near = seqMarqueeItems(sd, layout, { x: box.x - 12, y: box.y - 12, w: 10, h: 10 });
            expect(near.some((i) => i.id === "sp-customer")).toBe(false);
        });

        it("a message is hit by a rect on its polyline (endpoint within rect, or a segment crossing the rect) or on its label plate", () => {
            const geo = layout.messageGeo["sm-1"];
            const [p0, p1] = geo.pts;
            const midX = (p0.x + p1.x) / 2;
            const crossing: Box = { x: midX - 4, y: geo.pts[0].y - 2, w: 8, h: 4 };
            expect(seqMarqueeItems(sd, layout, crossing)).toContainEqual({ type: "seqMessage", id: "sm-1" });
            const endpoint: Box = { x: p0.x - 1, y: p0.y - 1, w: 3, h: 3 };
            expect(seqMarqueeItems(sd, layout, endpoint)).toContainEqual({ type: "seqMessage", id: "sm-1" });
            const label: Box = { x: geo.label.x + 1, y: geo.label.y + 1, w: 4, h: 4 };
            expect(seqMarqueeItems(sd, layout, label)).toContainEqual({ type: "seqMessage", id: "sm-1" });
            // a rect between two rows touches no message
            const rows = sd.messages.map((m) => layout.rowY.get(m.id)!);
            const gapY = (rows[0] + rows[1]) / 2;
            const between = seqMarqueeItems(sd, layout, { x: geo.pts[0].x + 10, y: gapY - 2, w: 4, h: 4 });
            expect(between.filter((i) => i.type === "seqMessage")).toEqual([]);
        });

        it("a self-call loop is hit through its polyline segments (top, right, bottom; endpoints and label too)", () => {
            const geo = layout.messageGeo["sm-6"];
            const p0 = geo.pts[0];
            const p2 = geo.pts[2];
            // mid of the top horizontal segment / mid of the right vertical segment / mid of the bottom segment
            expect(seqMarqueeItems(sd, layout, { x: p0.x + 10, y: p0.y, w: 2, h: 2 })).toContainEqual({ type: "seqMessage", id: "sm-6" });
            expect(seqMarqueeItems(sd, layout, { x: p0.x + 36, y: p0.y + 10, w: 2, h: 2 })).toContainEqual({ type: "seqMessage", id: "sm-6" });
            expect(seqMarqueeItems(sd, layout, { x: p2.x - 10, y: p2.y, w: 2, h: 2 })).toContainEqual({ type: "seqMessage", id: "sm-6" });
            expect(seqMarqueeItems(sd, layout, { x: geo.pts[3].x - 0.5, y: geo.pts[3].y - 0.5, w: 1, h: 1 })).toContainEqual({ type: "seqMessage", id: "sm-6" });
        });

        it("notes are hit by intersection with their note geometry", () => {
            const note = layout.noteGeo["sn-1"];
            const rect: Box = { x: note.x + 2, y: note.y + 2, w: 4, h: 4 };
            expect(seqMarqueeItems(sd, layout, rect)).toContainEqual({ type: "seqNote", id: "sn-1" });
        });

        it("a rect just past the arrow tip and away from the label does not hit the message; a rect containing the tip does", () => {
            const geo = layout.messageGeo["sm-1"];
            const p1 = geo.pts[geo.pts.length - 1];
            const justRight = { x: p1.x + 2, y: p1.y + 2, w: 2, h: 2 };
            const labelAbove = geo.label.y + geo.label.h <= justRight.y;
            expect(labelAbove).toBe(true);
            expect(seqMarqueeItems(sd, layout, justRight).some((i) => i.type === "seqMessage" && i.id === "sm-1")).toBe(false);
            const atTip = { x: p1.x - 1, y: p1.y - 1, w: 2, h: 2 };
            expect(seqMarqueeItems(sd, layout, atTip)).toContainEqual({ type: "seqMessage", id: "sm-1" });
        });
    });

    describe("applyMarquee", () => {
        const a: SeqMultiItem = { type: "seqParticipant", id: "p1" };
        const b: SeqMultiItem = { type: "seqMessage", id: "m1" };
        const c: SeqMultiItem = { type: "seqNote", id: "n1" };

        it("no hits → selection null, multi null", () => {
            expect(applyMarquee(null, [], false)).toEqual({ selection: null, multi: null });
            expect(applyMarquee([a, b], [], false)).toEqual({ selection: null, multi: null });
            expect(applyMarquee(null, [], true)).toEqual({ selection: null, multi: null });
        });

        it("a single hit → plain single selection with multi null (including additive from an empty base)", () => {
            expect(applyMarquee(null, [a], false)).toEqual({ selection: a, multi: null });
            expect(applyMarquee([], [a], true)).toEqual({ selection: a, multi: null });
            expect(applyMarquee(null, [a], true)).toEqual({ selection: a, multi: null });
        });

        it("additive from a single-item base merges into a two-item multi", () => {
            expect(applyMarquee([b], [a], true)).toEqual({ selection: a, multi: [b, a] });
        });

        it("two or more hits → multi with the last hit as the primary selection", () => {
            const res = applyMarquee(null, [a, b, c], false);
            expect(res.multi).toEqual([a, b, c]);
            expect(res.selection).toEqual(c);
        });

        it("non-additive replaces any base", () => {
            expect(applyMarquee([a, b], [c], false)).toEqual({ selection: c, multi: null });
            expect(applyMarquee([a, b], [c, a], false)).toEqual({ selection: a, multi: [c, a] });
        });

        it("additive merges into the base, de-duplicates and keeps base order", () => {
            const res = applyMarquee([a, b], [b, c], true);
            expect(res.multi).toEqual([a, b, c]);
            expect(res.selection).toEqual(c);
        });

        it("additive where all hits are already in the base keeps the base", () => {
            const res = applyMarquee([a, b], [b], true);
            expect(res.multi).toEqual([a, b]);
            expect(res.selection).toEqual(b);
        });

        it("treats items by type + id (the same id with another type is a different item)", () => {
            const other = { type: "seqMessage", id: "p1" } as SeqMultiItem;
            const res = applyMarquee([a], [other, b], true);
            expect(res.multi).toEqual([a, other, b]);
            expect(res.selection).toEqual(b);
        });

        it("is generic over the other multi item types", () => {
            const x: ClassMultiItem = { type: "package", id: "p" };
            const y: ClassMultiItem = { type: "classifier", id: "c" };
            expect(applyMarquee<ClassMultiItem>(null, [x, y], false)).toEqual({ selection: y, multi: [x, y] });
            const u: UcMultiItem = { type: "actor", id: "a" };
            expect(applyMarquee<UcMultiItem>(null, [u], false)).toEqual({ selection: u, multi: null });
        });
    });
});
