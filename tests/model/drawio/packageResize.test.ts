import { describe, expect, it } from "vitest";
import { computeClassLayout } from "@/model/drawio/classLayout";
import {
    applyPackageResizeOverrides,
    freezePackageResize,
    packageResizeMinSize
} from "@/model/drawio/packageDrag";
import { cls, model, pkg, rel } from "../../model/uml/fixtures";

describe("bounded contextResize — freeze snapshot (0.11.0 §24.3)", () => {
    it("returns null when the bounded context or its layout box is missing", () => {
        const m = model({ packages: [pkg("pkg-a", "限界上下文A")], classifiers: [] });
        const layout = computeClassLayout(m, "zh");
        expect(freezePackageResize(m, layout, "pkg-missing")).toBeNull();
    });

    it("snapshots direct classifiers + direct child bounded contexts + diagram-wide automatic notes; manual ones flagged", () => {
        const m = model({
            packages: [pkg("pkg-a", "限界上下文A"), pkg("pkg-b", "子限界上下文", "pkg-a")],
            classifiers: [cls("n1", "类1", "class", "pkg-a"), cls("n2", "类2", "class", "pkg-b"), cls("n3", "顶层", "class", null)],
            relations: [],
            notes: [{ id: "nt-auto", text: "自动备注", targetKind: "package", targetId: "pkg-a" }],
            layout: {
                classifiers: { n1: { x: 40, y: 60 } },
                notes: { "nt-manual": { x: 5, y: 5 } }
            }
        });
        // A manual note must not be snapshotted; add it to the model list.
        m.notes = [
            { id: "nt-auto", text: "自动备注", targetKind: "package", targetId: "pkg-a" },
            { id: "nt-manual", text: "手动备注", targetKind: "package", targetId: "pkg-a" }
        ];
        const layout = computeClassLayout(m, "zh");
        const snap = freezePackageResize(m, layout, "pkg-a");
        expect(snap).not.toBeNull();
        const s = snap as NonNullable<ReturnType<typeof freezePackageResize>>;
        // Root package: start geometry in world coordinates (page − shift).
        const box = layout.pkgBoxes["pkg-a"];
        expect(s.start.x).toBe(Math.round(box.x - layout.shift.x));
        expect(s.start.y).toBe(Math.round(box.y - layout.shift.y));
        expect(s.start.w).toBe(box.w);
        expect(s.start.h).toBe(box.h);
        // Direct classifier n1 (manual), NOT n2 (belongs to pkg-b) or n3 (unassigned).
        expect(s.classifiers.map((c) => c.id).sort()).toEqual(["n1"]);
        expect(s.classifiers[0].manual).toBe(true);
        // Direct child package pkg-b.
        expect(s.packages.map((p) => p.id)).toEqual(["pkg-b"]);
        expect(s.packages[0].manual).toBe(false);
        // Only the automatic note is captured, in world coordinates.
        expect(s.autoNotes.map((n) => n.id)).toEqual(["nt-auto"]);
        const noteBox = layout.noteBoxes["nt-auto"];
        expect(s.autoNotes[0].x).toBe(Math.round(noteBox.x - layout.shift.x));
        expect(s.autoNotes[0].y).toBe(Math.round(noteBox.y - layout.shift.y));
    });

    it("nested bounded context snapshot is parent-relative", () => {
        const m = model({
            packages: [pkg("pkg-a", "限界上下文A"), pkg("pkg-b", "子限界上下文", "pkg-a")],
            classifiers: [],
            relations: []
        });
        const layout = computeClassLayout(m, "zh");
        const snap = freezePackageResize(m, layout, "pkg-b");
        expect(snap).not.toBeNull();
        const s = snap as NonNullable<ReturnType<typeof freezePackageResize>>;
        const box = layout.pkgBoxes["pkg-b"];
        const parent = layout.pkgBoxes["pkg-a"];
        expect(s.start.x).toBe(Math.round(box.x - parent.x));
        expect(s.start.y).toBe(Math.round(box.y - parent.y));
    });
});

describe("bounded contextResize — applyBounded ContextResizeOverrides", () => {
    function setup(withManualChildPackage = false) {
        const m = model({
            packages: [pkg("pkg-a", "限界上下文A"), pkg("pkg-b", "子限界上下文", "pkg-a")],
            classifiers: [cls("n1", "类1", "class", "pkg-a"), cls("n2", "类2", "class", "pkg-a")],
            relations: [],
            notes: [{ id: "nt-auto", text: "备注", targetKind: "package", targetId: "pkg-a" }],
            layout: {
                classifiers: { n1: { x: 100, y: 80 } },
                packages: withManualChildPackage ? { "pkg-b": { x: 200, y: 100, w: 300, h: 150 } } : undefined,
                notes: {}
            }
        });
        m.notes = [{ id: "nt-auto", text: "备注", targetKind: "package", targetId: "pkg-a" }];
        const layout = computeClassLayout(m, "zh");
        const snap = freezePackageResize(m, layout, "pkg-a") as NonNullable<ReturnType<typeof freezePackageResize>>;
        return { m, layout, snap };
    }

    it("east/south resize (δ = 0) pins every inner member at its current relative spot", () => {
        const { layout, snap } = setup();
        const start = layout.pkgBoxes["pkg-a"];
        const pending = { x: start.x, y: start.y, w: start.w + 200, h: start.h + 100 };
        const out = applyPackageResizeOverrides(snap, pending);
        const n1 = out.classifiers["n1"];
        const n2 = out.classifiers["n2"];
        const n1Box = layout.boxes["n1"];
        const n2Box = layout.boxes["n2"];
        // New relative offsets equal the start ones (members keep their screen position).
        expect(n1.x).toBe(Math.round(n1Box.x - start.x));
        expect(n1.y).toBe(Math.round(n1Box.y - start.y));
        expect(n2.x).toBe(Math.round(n2Box.x - start.x));
        expect(n2.y).toBe(Math.round(n2Box.y - start.y));
        // Automatic members get position-only overrides (no w/h → natural size kept).
        expect(n2.w).toBeUndefined();
        expect(out.packages["pkg-b"].x).toBe(Math.round(layout.pkgBoxes["pkg-b"].x - start.x));
        const note = layout.noteBoxes["nt-auto"];
        expect(out.notes["nt-auto"].x).toBe(Math.round(note.x - layout.shift.x));
        expect(out.notes["nt-auto"].y).toBe(Math.round(note.y - layout.shift.y));
    });

    it("west/north resize (δ < 0) shifts members by −δ so their screen position is unchanged", () => {
        const { layout, snap } = setup();
        const start = layout.pkgBoxes["pkg-a"];
        const dx = -40;
        const dy = -20;
        const pending = { x: start.x + dx, y: start.y + dy, w: start.w - dx, h: start.h - dy };
        const out = applyPackageResizeOverrides(snap, pending);
        const n2Box = layout.boxes["n2"];
        const n2 = out.classifiers["n2"];
        // Screen position preserved: new origin + new rel = start origin + start rel (so new rel + δ = start rel).
        expect(n2.x + (pending.x - start.x)).toBe(Math.round(n2Box.x - start.x));
        expect(n2.y + (pending.y - start.y)).toBe(Math.round(n2Box.y - start.y));
        // Child package moves the same way.
        const pkgB = layout.pkgBoxes["pkg-b"];
        const ddx = pending.x - start.x;
        const ddy = pending.y - start.y;
        expect(out.packages["pkg-b"]).toEqual({
            x: Math.round(pkgB.x - start.x) - ddx,
            y: Math.round(pkgB.y - start.y) - ddy
        });
    });

    it("keeps committed w/h of manual members, writes position-only for automatic ones", () => {
        const { m, layout, snap } = setup(true);
        const start = layout.pkgBoxes["pkg-a"];
        const pending = { x: start.x, y: start.y, w: start.w + 200, h: start.h + 100 };
        const out = applyPackageResizeOverrides(snap, pending);
        // pkg-b was manual with committed w/h — they survive.
        expect(out.packages["pkg-b"].w).toBe(300);
        expect(out.packages["pkg-b"].h).toBe(150);
        // Manual classifier n1 keeps its override w/h (none committed here → absent).
        expect(out.classifiers["n1"].w).toBeUndefined();
        void m;
    });

    it("never pins anchored / absent members and returns empty records for a bounded context without content", () => {
        const m = model({ packages: [pkg("pkg-a", "限界上下文A")], classifiers: [], relations: [] });
        const layout = computeClassLayout(m, "zh");
        const snap = freezePackageResize(m, layout, "pkg-a") as NonNullable<ReturnType<typeof freezePackageResize>>;
        const start = layout.pkgBoxes["pkg-a"];
        const out = applyPackageResizeOverrides(snap, { x: start.x, y: start.y, w: start.w + 50, h: start.h + 50 });
        expect(Object.keys(out.classifiers)).toHaveLength(0);
        expect(Object.keys(out.packages)).toHaveLength(0);
        expect(Object.keys(out.notes)).toHaveLength(0);
    });
});

describe("bounded contextResize — bounded contextResizeMinSize (AC-399)", () => {
    it("east/south bound = content bounding box + padding (16 / 16)", () => {
        const m = model({
            packages: [pkg("pkg-a", "限界上下文A")],
            classifiers: [cls("n1", "类1", "class", "pkg-a")],
            relations: []
        });
        const layout = computeClassLayout(m, "zh");
        const snap = freezePackageResize(m, layout, "pkg-a") as NonNullable<ReturnType<typeof freezePackageResize>>;
        const min = packageResizeMinSize(snap, { minW: 120, minH: 90 }, { west: false, north: false });
        const box = layout.boxes["n1"];
        const start = layout.pkgBoxes["pkg-a"];
        expect(min.minW).toBe(Math.round(box.x + box.w - start.x) + 16);
        expect(min.minH).toBe(Math.round(box.y + box.h - start.y) + 16);
        expect(min.minW).toBeGreaterThan(120);
    });

    it("west bound keeps the left edge left of the leftmost content (start.w − minRelX + 16)", () => {
        const m = model({
            packages: [pkg("pkg-a", "限界上下文A")],
            classifiers: [cls("n1", "类1", "class", "pkg-a")],
            relations: []
        });
        const layout = computeClassLayout(m, "zh");
        const snap = freezePackageResize(m, layout, "pkg-a") as NonNullable<ReturnType<typeof freezePackageResize>>;
        const min = packageResizeMinSize(snap, { minW: 120, minH: 90 }, { west: true, north: false });
        const box = layout.boxes["n1"];
        const start = layout.pkgBoxes["pkg-a"];
        const relX = Math.round(box.x - start.x);
        expect(min.minW).toBe(start.w - relX + 16);
    });

    it("north bound uses the 34 top padding (tab 24 + 10)", () => {
        const m = model({
            packages: [pkg("pkg-a", "限界上下文A")],
            classifiers: [cls("n1", "类1", "class", "pkg-a")],
            relations: []
        });
        const layout = computeClassLayout(m, "zh");
        const snap = freezePackageResize(m, layout, "pkg-a") as NonNullable<ReturnType<typeof freezePackageResize>>;
        const min = packageResizeMinSize(snap, { minW: 120, minH: 90 }, { west: false, north: true });
        const box = layout.boxes["n1"];
        const start = layout.pkgBoxes["pkg-a"];
        const relY = Math.round(box.y - start.y);
        expect(min.minH).toBe(start.h - relY + 34);
    });

    it("an empty bounded context falls back to the natural minimums", () => {
        const m = model({ packages: [pkg("pkg-a", "限界上下文A")], classifiers: [], relations: [] });
        const layout = computeClassLayout(m, "zh");
        const snap = freezePackageResize(m, layout, "pkg-a") as NonNullable<ReturnType<typeof freezePackageResize>>;
        const min = packageResizeMinSize(snap, { minW: 120, minH: 90 }, { west: true, north: true });
        expect(min).toEqual({ minW: 120, minH: 90 });
    });

    it("notes count into the bounding box", () => {
        const m = model({
            packages: [pkg("pkg-a", "限界上下文A")],
            classifiers: [],
            relations: [],
            notes: [{ id: "nt-1", text: "备注", targetKind: "package", targetId: "pkg-a" }]
        });
        m.notes = [{ id: "nt-1", text: "备注", targetKind: "package", targetId: "pkg-a" }];
        const layout = computeClassLayout(m, "zh");
        const snap = freezePackageResize(m, layout, "pkg-a") as NonNullable<ReturnType<typeof freezePackageResize>>;
        const min = packageResizeMinSize(snap, { minW: 120, minH: 90 }, { west: false, north: false });
        const noteBox = layout.noteBoxes["nt-1"];
        const start = layout.pkgBoxes["pkg-a"];
        expect(min.minW).toBe(Math.round(noteBox.x + noteBox.w - start.x) + 16);
        expect(min.minH).toBe(Math.round(noteBox.y + noteBox.h - start.y) + 16);
    });
});
