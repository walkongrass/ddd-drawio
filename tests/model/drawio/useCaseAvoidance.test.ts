import { describe, expect, it } from "vitest";
import {
    UC_AVOID_GAP,
    UC_AVOID_MAX_MOVES,
    UC_AVOID_RINGS,
    UC_AVOID_STEP,
    legalizeLoadedUseCase,
    legalizeUseCase,
    useCaseAvoidNames,
    useCaseBoundaryRingOffsets,
    useCaseLayoutConflicts,
    useCaseRingOffsets
} from "@/model/drawio/useCaseAvoidance";
import { computeUseCaseLayout } from "@/model/drawio/useCaseLayout";
import { createSampleProjectModel, createUseCaseSample } from "@/model/uml/sample";
import { createEmptyModel, type UseCaseDiagram } from "@/model/uml/types";

function uc(partial: Partial<UseCaseDiagram>): UseCaseDiagram {
    return { actors: [], boundaries: [], useCases: [], relations: [], ...partial };
}

/** Deterministic PRNG (mulberry32) for the fuzz tests. */
function prng(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a += 0x6d2b79f5;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

describe("use case avoidance — constants and ring order", () => {
    it("exposes the §20.5.3 constants", () => {
        expect(UC_AVOID_GAP).toBe(8);
        expect(UC_AVOID_STEP).toBe(8);
        expect(UC_AVOID_RINGS).toBe(320);
        expect(UC_AVOID_MAX_MOVES).toBe(80);
    });

    it("enumerates rings in the deterministic Demo order (dy ascending, then dx ascending)", () => {
        expect(useCaseRingOffsets(1)).toEqual([
            { dx: -8, dy: -8 },
            { dx: 0, dy: -8 },
            { dx: 8, dy: -8 },
            { dx: -8, dy: 0 },
            { dx: 8, dy: 0 },
            { dx: -8, dy: 8 },
            { dx: 0, dy: 8 },
            { dx: 8, dy: 8 }
        ]);
        const ring2 = useCaseRingOffsets(2);
        expect(ring2).toHaveLength(16);
        expect(ring2[0]).toEqual({ dx: -16, dy: -16 });
        expect(ring2[1]).toEqual({ dx: -8, dy: -16 });
        expect(ring2[2]).toEqual({ dx: 0, dy: -16 });
        expect(ring2[15]).toEqual({ dx: 16, dy: 16 });
    });
});

describe("useCaseLayoutConflicts — automatic layout of the sample has no conflicts", () => {
    it("reports no conflict pairs for the sample use case diagram", () => {
        expect(useCaseLayoutConflicts(createUseCaseSample())).toEqual([]);
        expect(useCaseLayoutConflicts(uc({}))).toEqual([]);
    });

    it("detects a boundary–member pair as exempt but flags every other gap < 8px", () => {
        // boundary box 76..296 × 46..170 with member u1; u2 overlaps the boundary and u1
        const diagram = uc({
            boundaries: [{ id: "sb-1", name: "系统" }],
            useCases: [
                { id: "u1", name: "A", boundaryId: "sb-1" },
                { id: "u2", name: "B", boundaryId: null }
            ],
            layout: { useCases: { u1: { x: 100, y: 100 }, u2: { x: 110, y: 110 } } }
        });
        const conflicts = useCaseLayoutConflicts(diagram);
        // u2 conflicts with the boundary and with u1; u1 is exempt only from the boundary
        expect(conflicts).toContainEqual(["boundary:sb-1", "usecase:u2"]);
        expect(conflicts).toContainEqual(["usecase:u1", "usecase:u2"]);
        expect(conflicts.some((pair) => pair.includes("boundary:sb-1") && pair.includes("usecase:u1"))).toBe(false);
    });
});

describe("legalizeUseCase — active object yields (dragged / created / edited shape)", () => {
    it("returns the input reference and count 0 when the active shape has no conflict", () => {
        const sample = createUseCaseSample();
        const result = legalizeUseCase(sample, ["actor:ac-customer"]);
        expect(result.count).toBe(0);
        expect(result.moved).toEqual([]);
        expect(result.useCase).toBe(sample);
    });

    it("moves a dragged actor that was dropped on the system boundary to the nearest free 8px-grid spot", () => {
        const diagram = createUseCaseSample();
        diagram.layout = { actors: { "ac-customer": { x: 217, y: 82 } } };
        const before = structuredClone(diagram);
        const result = legalizeUseCase(diagram, ["actor:ac-customer"]);
        expect(result.count).toBeGreaterThanOrEqual(1);
        expect(result.moved[0]).toEqual({ key: "actor:ac-customer", name: "顾客" });
        expect(result.useCase).not.toBe(diagram);
        expect(diagram).toEqual(before); // input never mutated
        expect(useCaseLayoutConflicts(result.useCase)).toEqual([]);
        const moved = result.useCase.layout!.actors!["ac-customer"];
        expect(Math.abs((moved.x - 217) % UC_AVOID_STEP)).toBe(0);
        expect(Math.abs((moved.y - 82) % UC_AVOID_STEP)).toBe(0);
        expect(moved.x).toBeGreaterThanOrEqual(0);
        expect(moved.y).toBeGreaterThanOrEqual(0);
        // other actors keep their auto layout (no push)
        expect(result.useCase.layout?.actors?.["ac-vip"]).toBeUndefined();
        // idempotent: a second run finds nothing to move
        const second = legalizeUseCase(result.useCase, ["actor:ac-customer"]);
        expect(second.count).toBe(0);
        expect(second.useCase).toBe(result.useCase);
    });

    it("picks the nearest free spot using the Demo ring order (dy asc, then dx asc)", () => {
        // Two use cases overriding to the same box: u1 stays, active u2 yields.
        // Nearest legal spot is ring 7 at offset (-56, -56) → (44, 44), not (100, 44).
        const diagram = uc({
            useCases: [
                { id: "u1", name: "甲", boundaryId: null },
                { id: "u2", name: "乙", boundaryId: null }
            ],
            layout: { useCases: { u1: { x: 100, y: 100 }, u2: { x: 100, y: 100 } } }
        });
        const result = legalizeUseCase(diagram, ["usecase:u2"]);
        expect(result.useCase.layout?.useCases?.["u2"]).toEqual({ x: 44, y: 44 });
        expect(result.useCase.layout?.useCases?.["u1"]).toEqual({ x: 100, y: 100 });
        expect(result.moved.map((m) => m.key)).toEqual(["usecase:u2"]);
        expect(useCaseLayoutConflicts(result.useCase)).toEqual([]);
    });

    it("moves a use case with its boundary when the active use case inside the boundary conflicts", () => {
        const diagram = createUseCaseSample();
        // drop uc-manage onto ac-admin's area: uc-manage moves with sb-shop? No — moving a member
        // moves the whole boundary frame together with it; after legalisation the boundary frame
        // must not conflict with the actor column.
        diagram.layout = { useCases: { "uc-manage": { x: 28, y: 322 } } };
        const result = legalizeUseCase(diagram, ["usecase:uc-manage"]);
        expect(result.count).toBeGreaterThanOrEqual(1);
        expect(useCaseLayoutConflicts(result.useCase)).toEqual([]);
        // the auto-placed members of sb-shop stay on their auto positions, only uc-manage has an override
        expect(Object.keys(result.useCase.layout?.useCases ?? {})).toEqual(["uc-manage"]);
    });

    it("does not move anything when the active key does not exist", () => {
        const diagram = createUseCaseSample();
        const result = legalizeUseCase(diagram, ["usecase:missing"]);
        expect(result.count).toBe(0);
        expect(result.useCase).toBe(diagram);
    });

    it("falls back to the right of all shapes + 16 when no ring spot is free (clamped to 50000)", () => {
        // A huge boundary spanning 0..40000: an actor dropped inside cannot escape within 320 rings.
        const diagram = uc({
            actors: [{ id: "a1", name: "甲" }],
            boundaries: [{ id: "sb-1", name: "巨型系统" }],
            useCases: [
                { id: "u1", name: "左上", boundaryId: "sb-1" },
                { id: "u2", name: "右下", boundaryId: "sb-1" }
            ]
        });
        diagram.layout = {
            actors: { a1: { x: 20000, y: 20000 } },
            useCases: { u1: { x: 0, y: 0 }, u2: { x: 40000, y: 40000 } }
        };
        const result = legalizeUseCase(diagram, ["actor:a1"]);
        expect(result.count).toBe(1);
        expect(result.moved).toEqual([{ key: "actor:a1", name: "甲" }]);
        expect(useCaseLayoutConflicts(result.useCase)).toEqual([]);
        const moved = result.useCase.layout!.actors!["a1"];
        expect(moved.x).toBeGreaterThan(40000);
        expect(moved.y).toBeGreaterThanOrEqual(0);
    });
});

describe("legalizeUseCase — load-time conflict resolution (no active shape, later doc order yields)", () => {
    it("moves the later actor when two actors overlap; earlier actor stays", () => {
        const diagram = uc({
            actors: [
                { id: "a1", name: "先" },
                { id: "a2", name: "后" }
            ],
            layout: { actors: { a1: { x: 100, y: 100 }, a2: { x: 100, y: 100 } } }
        });
        const result = legalizeUseCase(diagram, null);
        expect(result.count).toBe(1);
        expect(result.moved).toEqual([{ key: "actor:a2", name: "后" }]);
        expect(result.useCase.layout?.actors?.["a1"]).toEqual({ x: 100, y: 100 });
        expect(result.useCase.layout?.actors?.["a2"]).toEqual({ x: 44, y: 44 });
        expect(useCaseLayoutConflicts(result.useCase)).toEqual([]);
    });

    it("moves a non-boundary shape that conflicts with a boundary (the boundary never moves itself)", () => {
        const diagram = uc({
            boundaries: [{ id: "sb-1", name: "系统" }],
            useCases: [
                { id: "u1", name: "内", boundaryId: "sb-1" },
                { id: "u2", name: "外", boundaryId: null }
            ],
            layout: { useCases: { u1: { x: 100, y: 100 }, u2: { x: 100, y: 100 } } }
        });
        const result = legalizeUseCase(diagram, null);
        // conflicts: boundary vs u2 (u1 exempt) → u2 yields; then u1 vs u2 also clear
        expect(result.moved.map((m) => m.key)).toEqual(["usecase:u2"]);
        expect(result.moved[0].name).toBe("外");
        expect(useCaseLayoutConflicts(result.useCase)).toEqual([]);
    });

    it("I4: appended boundary over the sample — later boundary yields via its member, toast name = boundary name, idempotent", () => {
        const sample = createUseCaseSample();
        sample.boundaries.push({ id: "sb-second", name: "支付系统" });
        sample.useCases.push({ id: "uc-b", name: "扣款", boundaryId: "sb-second" });
        const shop = computeUseCaseLayout(sample).boundaryBoxes["sb-shop"];
        sample.layout = { useCases: { "uc-b": { x: shop.x + 20, y: shop.y + 60 } } };
        const model = createEmptyModel("订单");
        model.useCase = sample;

        const loaded = legalizeLoadedUseCase(model);
        expect(loaded.changed).toBe(true);
        expect(loaded.moved).toContain("boundary:sb-second");
        expect(loaded.moved.every((key) => key === "boundary:sb-second")).toBe(true);
        expect(loaded.model).not.toBe(model);
        expect(model.useCase.layout?.useCases?.["uc-b"]).toEqual({ x: shop.x + 20, y: shop.y + 60 }); // original untouched
        expect(useCaseLayoutConflicts(loaded.model.useCase!)).toEqual([]);
        expect(loaded.model.useCase!.layout?.useCases?.["uc-b"]).toBeDefined();
        expect(useCaseAvoidNames(loaded.model.useCase, loaded.moved)).toEqual(["支付系统"]);
        // idempotent: reloading the legalised model moves nothing
        const again = legalizeLoadedUseCase(loaded.model);
        expect(again.changed).toBe(false);
        expect(again.moved).toEqual([]);
        expect(again.model).toBe(loaded.model);
    });

    it("returns the input model unchanged when the layout is already legal", () => {
        const model = createSampleProjectModel();
        const result = legalizeLoadedUseCase(model);
        expect(result.changed).toBe(false);
        expect(result.moved).toEqual([]);
        expect(result.model).toBe(model);
        const classOnly = createEmptyModel("空");
        expect(legalizeLoadedUseCase(classOnly).changed).toBe(false);
    });

    it("I5: multi-member boundary — the last member in doc order yields first", () => {
        const diagram = uc({
            boundaries: [
                { id: "sb-1", name: "前边界" },
                { id: "sb-2", name: "后边界" }
            ],
            useCases: [
                { id: "u1", name: "A", boundaryId: "sb-1" },
                { id: "u2a", name: "B1", boundaryId: "sb-2" },
                { id: "u2b", name: "B2", boundaryId: "sb-2" }
            ],
            layout: {
                useCases: {
                    u1: { x: 100, y: 100 },
                    u2a: { x: 360, y: 100 },
                    u2b: { x: 150, y: 100 }
                }
            }
        });
        const result = legalizeUseCase(diagram, null);
        expect(result.count).toBeGreaterThanOrEqual(1);
        expect(result.moved[0]).toEqual({ key: "boundary:sb-2", name: "后边界" });
        expect(result.useCase.layout?.useCases?.["u2a"]).toEqual({ x: 360, y: 100 }); // untouched
        expect(result.useCase.layout?.useCases?.["u2b"]).not.toEqual({ x: 150, y: 100 });
        expect(useCaseLayoutConflicts(result.useCase)).toEqual([]);
    });

    it("I6: multi-member boundary — when the last member is already clear, it falls back in reverse order to the first member", () => {
        const diagram = uc({
            boundaries: [
                { id: "sb-1", name: "前边界" },
                { id: "sb-2", name: "后边界" }
            ],
            useCases: [
                { id: "u1", name: "A", boundaryId: "sb-1" },
                { id: "u2a", name: "B1", boundaryId: "sb-2" },
                { id: "u2b", name: "B2", boundaryId: "sb-2" }
            ],
            layout: {
                useCases: {
                    u1: { x: 100, y: 100 },
                    u2a: { x: 150, y: 100 },
                    u2b: { x: 360, y: 100 }
                }
            }
        });
        const result = legalizeUseCase(diagram, null);
        expect(result.count).toBeGreaterThanOrEqual(1);
        expect(result.moved[0]).toEqual({ key: "boundary:sb-2", name: "后边界" });
        expect(result.useCase.layout?.useCases?.["u2b"]).toEqual({ x: 360, y: 100 }); // last member untouched
        expect(result.useCase.layout?.useCases?.["u2a"]).not.toEqual({ x: 150, y: 100 });
        expect(useCaseLayoutConflicts(result.useCase)).toEqual([]);
    });

    it("I8: empty front boundary — the later boundary still yields through its member", () => {
        const diagram = uc({
            boundaries: [
                { id: "sb-1", name: "空边界" },
                { id: "sb-2", name: "后边界" }
            ],
            useCases: [{ id: "u2", name: "B", boundaryId: "sb-2" }],
            layout: { useCases: { u2: { x: 60, y: 80 } } }
        });
        // empty front boundary auto box (28,28,220,84); u2's boundary box overlaps it
        expect(useCaseLayoutConflicts(diagram)).toContainEqual(["boundary:sb-1", "boundary:sb-2"]);
        const result = legalizeUseCase(diagram, null);
        expect(result.count).toBeGreaterThanOrEqual(1);
        expect(result.moved[0]).toEqual({ key: "boundary:sb-2", name: "后边界" });
        expect(useCaseLayoutConflicts(result.useCase)).toEqual([]);
        const moved = result.useCase.layout!.useCases!["u2"];
        expect(moved).not.toEqual({ x: 60, y: 80 });
    });

    it("I9: both members pressed inside the front boundary — the whole boundary shifts rigidly", () => {
        const diagram = uc({
            boundaries: [
                { id: "sb-1", name: "前边界" },
                { id: "sb-2", name: "后边界" }
            ],
            useCases: [
                { id: "u1", name: "A", boundaryId: "sb-1" },
                { id: "u2a", name: "B1", boundaryId: "sb-2" },
                { id: "u2b", name: "B2", boundaryId: "sb-2" }
            ],
            layout: {
                useCases: {
                    u1: { x: 100, y: 100 },
                    u2a: { x: 100, y: 100 },
                    u2b: { x: 110, y: 100 }
                }
            }
        });
        const result = legalizeUseCase(diagram, null);
        expect(result.count).toBeGreaterThanOrEqual(1);
        expect(result.moved[0]).toEqual({ key: "boundary:sb-2", name: "后边界" });
        expect(useCaseLayoutConflicts(result.useCase)).toEqual([]);
        const a = result.useCase.layout!.useCases!["u2a"];
        const b = result.useCase.layout!.useCases!["u2b"];
        // the rigid shift moves both members in the same direction (same y row after shifting out of the front boundary)
        expect(b.y).toBe(a.y);
        expect(a.y).toBeGreaterThan(170);
        expect(result.moved.every((m) => m.key === "boundary:sb-2" && m.name === "后边界")).toBe(true);
        expect(result.useCase.layout?.useCases?.["u1"]).toEqual({ x: 100, y: 100 });
        // deterministic + idempotent
        const twice = legalizeUseCase(diagram, null);
        expect(twice.useCase).toEqual(result.useCase);
        expect(legalizeUseCase(result.useCase, null).count).toBe(0);
    });

    it("I7 (direct solver call): a member of the first boundary overridden next to the later boundary yields the later boundary", () => {
        // Boundary A occupies x 100.. (member uA at 100,100); boundary B pinned far right.
        // Move A's member so that A's frame overlaps pinned B → the later boundary B must yield.
        const diagram = uc({
            boundaries: [
                { id: "sb-a", name: "A 边界" },
                { id: "sb-b", name: "B 边界" }
            ],
            useCases: [
                { id: "ua", name: "甲", boundaryId: "sb-a" },
                { id: "ub", name: "乙", boundaryId: "sb-b" }
            ]
        });
        // Auto layout: A at x 28 (w 220) → right 248; B at x 292. Override ua so A moves right onto B.
        diagram.layout = { useCases: { ua: { x: 60, y: 100 }, ub: { x: 300, y: 100 } } };
        // A box: 36..256 × 46..170; B box: 276..496 × 46..170 — gap 20: no conflict. Push ua right to overlap.
        diagram.layout.useCases!.ua = { x: 100, y: 100 };
        // A box now 76..296; B box 276..496 → overlap. B is later in doc order → B yields (via ub).
        expect(useCaseLayoutConflicts(diagram)).toContainEqual(["boundary:sb-a", "boundary:sb-b"]);
        const result = legalizeUseCase(diagram, null);
        expect(result.moved[0]).toEqual({ key: "boundary:sb-b", name: "B 边界" });
        expect(result.useCase.layout?.useCases?.["ua"]).toEqual({ x: 100, y: 100 });
        expect(useCaseLayoutConflicts(result.useCase)).toEqual([]);
    });
});

describe("useCaseAvoidNames", () => {
    it("maps moved keys to display names, deduplicated and in order", () => {
        const ucDiagram = uc({
            actors: [{ id: "a1", name: "顾客" }],
            boundaries: [{ id: "sb-1", name: "电商订单系统" }],
            useCases: [{ id: "u1", name: "下单", boundaryId: "sb-1" }]
        });
        expect(useCaseAvoidNames(ucDiagram, ["boundary:sb-1", "usecase:u1", "boundary:sb-1", "actor:a1", "actor:ghost"])).toEqual([
            "电商订单系统",
            "下单",
            "顾客"
        ]);
        expect(useCaseAvoidNames(undefined, ["actor:a1"])).toEqual([]);
    });
});

describe("legalizeUseCase — determinism fuzz", () => {
    it("is deterministic, leaves the input untouched and settles within the move cap on random scenes", () => {
        const rand = prng(20261220);
        for (let round = 0; round < 8; round += 1) {
            const actorCount = Math.floor(rand() * 4);
            const boundaryCount = Math.floor(rand() * 3);
            const useCaseCount = Math.floor(rand() * 7);
            const diagram: UseCaseDiagram = { actors: [], boundaries: [], useCases: [], relations: [] };
            for (let i = 0; i < boundaryCount; i += 1) {
                diagram.boundaries.push({ id: `sb-${i}`, name: `边界${i}` });
            }
            for (let i = 0; i < actorCount; i += 1) {
                diagram.actors.push({ id: `ac-${i}`, name: `参与者${i}` });
            }
            for (let i = 0; i < useCaseCount; i += 1) {
                const bid = boundaryCount > 0 && rand() < 0.7 ? `sb-${Math.floor(rand() * boundaryCount)}` : null;
                diagram.useCases.push({ id: `uc-${i}`, name: `用例${i}`, boundaryId: bid });
            }
            const layout: NonNullable<UseCaseDiagram["layout"]> = { actors: {}, useCases: {} };
            for (const actor of diagram.actors) {
                if (rand() < 0.6) {
                    layout.actors![actor.id] = { x: Math.floor(rand() * 400), y: Math.floor(rand() * 300) };
                }
            }
            for (const node of diagram.useCases) {
                if (rand() < 0.6) {
                    layout.useCases![node.id] = { x: Math.floor(rand() * 400), y: Math.floor(rand() * 300) };
                }
            }
            diagram.layout = layout;
            const snapshot = structuredClone(diagram);
            const activeKey =
                diagram.actors.length + diagram.useCases.length > 0 && rand() < 0.5
                    ? diagram.useCases.length > 0
                        ? `usecase:uc-${Math.floor(rand() * diagram.useCases.length)}`
                        : `actor:ac-${Math.floor(rand() * diagram.actors.length)}`
                    : null;
            const first = legalizeUseCase(diagram, activeKey ? [activeKey] : null);
            const second = legalizeUseCase(diagram, activeKey ? [activeKey] : null);
            expect(second.useCase).toEqual(first.useCase);
            expect(second.moved).toEqual(first.moved);
            expect(diagram).toEqual(snapshot);
            expect(first.count).toBeLessThanOrEqual(UC_AVOID_MAX_MOVES * 2);
            expect(useCaseLayoutConflicts(first.useCase)).toEqual([]);
            // legalised result is stable: re-running without active shapes moves nothing
            if (first.count > 0) {
                const again = legalizeUseCase(first.useCase, null);
                expect(again.count).toBe(0);
            }
        }
    }, 30000);
});

describe("use case avoidance — manual boundaries & whole-boundary yields (v1.12 §21.6, AC-304)", () => {
    it("orders boundary yield rings by euclidean distance² → dy → dx (same as class §17 placeMoverAvoid), unlike the actor / use case ring order", () => {
        expect(useCaseBoundaryRingOffsets(1)).toEqual([
            { dx: 0, dy: -8 },
            { dx: -8, dy: 0 },
            { dx: 8, dy: 0 },
            { dx: 0, dy: 8 },
            { dx: -8, dy: -8 },
            { dx: 8, dy: -8 },
            { dx: -8, dy: 8 },
            { dx: 8, dy: 8 }
        ]);
        const ring2 = useCaseBoundaryRingOffsets(2);
        expect(ring2).toHaveLength(16);
        // d² 256 axial cells first, then d² 320 cells in dy → dx order
        expect(ring2.slice(0, 6)).toEqual([
            { dx: 0, dy: -16 },
            { dx: -16, dy: 0 },
            { dx: 16, dy: 0 },
            { dx: 0, dy: 16 },
            { dx: -8, dy: -16 },
            { dx: 8, dy: -16 }
        ]);
        expect(ring2[ring2.length - 1]).toEqual({ dx: 16, dy: 16 });
        // the two ring orders really differ
        expect(useCaseRingOffsets(1)[0]).toEqual({ dx: -8, dy: -8 });
        expect(useCaseBoundaryRingOffsets(1)[0]).toEqual({ dx: 0, dy: -8 });
    });

    it("dragged boundary yields as a whole package: boundary override + members move by the same delta, other shapes stay put", () => {
        const diagram = uc({
            boundaries: [
                { id: "b1", name: "边界一" },
                { id: "b2", name: "边界二" }
            ],
            useCases: [
                { id: "u1", name: "甲", boundaryId: "b1" },
                { id: "u2", name: "乙", boundaryId: "b2" }
            ],
            layout: { boundaries: { b1: { x: 200, y: 28 } } }
        });
        const snapshot = structuredClone(diagram);
        const result = legalizeUseCase(diagram, ["boundary:b1"]);
        expect(diagram).toEqual(snapshot); // input untouched
        expect(result.count).toBe(1);
        expect(result.moved).toEqual([{ key: "boundary:b1", name: "边界一" }]);
        expect(result.movedNames).toEqual(["边界一"]);
        // nearest conflict-free spot on the euclid ring order: +56 right (256,28); b2 stays auto at (28,28)
        expect(result.useCase.layout?.boundaries).toEqual({ b1: { x: 256, y: 28 } });
        const layout = computeUseCaseLayout(result.useCase);
        expect(layout.shift).toEqual({ x: 0, y: 0 });
        expect(layout.boundaryBoxes["b1"]).toEqual({ x: 256, y: 28, w: 220, h: 124 });
        expect(layout.boundaryBoxes["b2"]).toEqual({ x: 28, y: 28, w: 220, h: 124 });
        // auto member follows the boundary origin; b2's member is untouched
        expect(layout.ucBoxes["u1"]).toEqual({ x: 280, y: 82, w: 112, h: 46 });
        expect(layout.ucBoxes["u2"]).toEqual({ x: 52, y: 82, w: 112, h: 46 });
        expect(useCaseLayoutConflicts(result.useCase)).toEqual([]);
        // idempotent: re-running with the same active boundary finds it clear
        const again = legalizeUseCase(result.useCase, ["boundary:b1"]);
        expect(again.count).toBe(0);
        expect(again.useCase).toBe(result.useCase);
    });

    it("boundary yield ring order is euclidean and candidates may go negative (−50000..50000): picks (−32, 28) not (−32, −44)", () => {
        const diagram = uc({
            boundaries: [
                { id: "O", name: "障碍" },
                { id: "M", name: "被拖" }
            ],
            layout: {
                boundaries: {
                    O: { x: 200, y: 28, w: 220, h: 124 },
                    M: { x: 40, y: 28, w: 220, h: 124 }
                }
            }
        });
        const result = legalizeUseCase(diagram, ["boundary:M"]);
        expect(result.count).toBe(1);
        expect(result.moved).toEqual([{ key: "boundary:M", name: "被拖" }]);
        // euclid ring 9: (0,−72) conflicts → (−72, 0) is the first valid offset → x = −32 (negative allowed), keeps w/h
        expect(result.useCase.layout?.boundaries).toEqual({
            O: { x: 200, y: 28, w: 220, h: 124 },
            M: { x: -32, y: 28, w: 220, h: 124 }
        });
        const layout = computeUseCaseLayout(result.useCase);
        expect(layout.shift).toEqual({ x: 60, y: 0 }); // −32 → page 28
        expect(layout.boundaryBoxes["M"]).toEqual({ x: 28, y: 28, w: 220, h: 124 });
        expect(layout.boundaryBoxes["O"]).toEqual({ x: 260, y: 28, w: 220, h: 124 });
        expect(useCaseLayoutConflicts(result.useCase)).toEqual([]);
    });

    it("whole-boundary yield translates the boundary's manual member overrides by the same delta; auto members follow the origin", () => {
        const diagram = uc({
            boundaries: [
                { id: "O", name: "障碍" },
                { id: "B", name: "边界B" }
            ],
            useCases: [
                { id: "m1", name: "甲", boundaryId: "B" },
                { id: "m2", name: "乙", boundaryId: "B" }
            ],
            layout: {
                boundaries: {
                    O: { x: 28, y: 28, w: 220, h: 124 },
                    B: { x: 200, y: 28 }
                },
                useCases: { m2: { x: 420, y: 260 } }
            }
        });
        // B natural 356×302 (manual m2 at 420,260 stretches the hull); dropped at 200,28 it overlaps O
        const result = legalizeUseCase(diagram, ["boundary:B"]);
        expect(result.count).toBe(1);
        expect(result.moved).toEqual([{ key: "boundary:B", name: "边界B" }]);
        expect(result.useCase.layout?.boundaries).toEqual({
            O: { x: 28, y: 28, w: 220, h: 124 },
            B: { x: 256, y: 28 }
        });
        // manual member translated by delta (+56, 0); O untouched
        expect(result.useCase.layout?.useCases).toEqual({ m2: { x: 476, y: 260 } });
        const layout = computeUseCaseLayout(result.useCase);
        expect(layout.boundaryBoxes["B"]).toEqual({ x: 256, y: 28, w: 356, h: 302 });
        expect(layout.ucBoxes["m1"]).toEqual({ x: 280, y: 82, w: 112, h: 46 });
        expect(layout.ucBoxes["m2"]).toEqual({ x: 476, y: 260, w: 112, h: 46 });
        expect(layout.boundaryBoxes["O"]).toEqual({ x: 28, y: 28, w: 220, h: 124 });
        expect(useCaseLayoutConflicts(result.useCase)).toEqual([]);
    });

    it("push mode (boundary resize release): the active boundary keeps its new size; pressed use cases move to the nearest spot and pressed boundaries yield as a whole bounded context", () => {
        const diagram = uc({
            boundaries: [
                { id: "A", name: "主动" },
                { id: "B", name: "被压" }
            ],
            useCases: [{ id: "U", name: "用例", boundaryId: null }],
            layout: {
                boundaries: {
                    A: { x: 200, y: 28, w: 500, h: 200 },
                    B: { x: 28, y: 28 }
                },
                useCases: { U: { x: 220, y: 100 } }
            }
        });
        const result = legalizeUseCase(diagram, null, { pushBoundary: "A", pinnedAuto: new Set(["B"]) });
        expect(result.count).toBe(2);
        expect(result.moved).toEqual([
            { key: "boundary:B", name: "被压" },
            { key: "usecase:U", name: "用例" }
        ]);
        // A keeps its new size and position; B yields left to (−28, 28) (negative allowed); U yields below A
        // to (84, 236) — actor / use case ring order (dy → dx) reaches dx = −136 before dx = 0 on the dy = +136 row
        expect(result.useCase.layout?.boundaries).toEqual({
            A: { x: 200, y: 28, w: 500, h: 200 },
            B: { x: -28, y: 28 }
        });
        expect(result.useCase.layout?.useCases).toEqual({ U: { x: 84, y: 236 } });
        const layout = computeUseCaseLayout(result.useCase);
        expect(layout.shift).toEqual({ x: 56, y: 0 });
        expect(layout.boundaryBoxes["A"]).toEqual({ x: 256, y: 28, w: 500, h: 200 });
        expect(layout.boundaryBoxes["B"]).toEqual({ x: 28, y: 28, w: 220, h: 84 });
        expect(layout.ucBoxes["U"]).toEqual({ x: 140, y: 236, w: 112, h: 46 });
        expect(useCaseLayoutConflicts(result.useCase)).toEqual([]);
    });

    it("pinnedAuto: a boundary pinned at the drag start keeps auto semantics in the legacy pass (manual boundary vs auto shape → boundary yields; pinned → the auto shape yields)", () => {
        const scene = () =>
            uc({
                actors: [{ id: "a1", name: "甲" }],
                boundaries: [{ id: "B", name: "边界" }],
                layout: { boundaries: { B: { x: 28, y: 28 } } }
            });
        // without pinnedAuto: manual boundary B (28,28,220×84) presses auto actor a1 → B yields right to (84,28)
        const manual = legalizeUseCase(scene(), null);
        expect(manual.moved).toEqual([{ key: "boundary:B", name: "边界" }]);
        expect(manual.useCase.layout?.boundaries).toEqual({ B: { x: 84, y: 28 } });
        expect(manual.useCase.layout?.actors).toBeUndefined();
        const lm = computeUseCaseLayout(manual.useCase);
        expect(lm.actorBoxes["a1"]).toEqual({ x: 28, y: 28, w: 46, h: 64 });
        expect(lm.boundaryBoxes["B"]).toEqual({ x: 84, y: 28, w: 220, h: 84 });

        // with B in pinnedAuto: treated as pinned / auto → the auto actor yields below B to (4,124)
        // (actor / use case ring order dy → dx: on the dy = +96 row the leftmost legal x ≥ 0 wins)
        const pinned = legalizeUseCase(scene(), null, { pinnedAuto: new Set(["B"]) });
        expect(pinned.moved).toEqual([{ key: "actor:a1", name: "甲" }]);
        expect(pinned.useCase.layout?.boundaries).toEqual({ B: { x: 28, y: 28 } });
        expect(pinned.useCase.layout?.actors).toEqual({ a1: { x: 4, y: 124 } });
        expect(useCaseLayoutConflicts(pinned.useCase)).toEqual([]);
    });

    it("legacy conflicts (B rule): manual boundary vs manual actor → the non-boundary yields; auto boundary vs manual actor → the non-boundary yields", () => {
        // manual boundary presses manual actor at the same spot → actor moves below B, boundary stays
        const manualBoth = uc({
            actors: [{ id: "a1", name: "甲" }],
            boundaries: [{ id: "B", name: "边界" }],
            layout: { actors: { a1: { x: 28, y: 28 } }, boundaries: { B: { x: 28, y: 28 } } }
        });
        const r1 = legalizeUseCase(manualBoth, null);
        expect(r1.moved).toEqual([{ key: "actor:a1", name: "甲" }]);
        expect(r1.useCase.layout?.boundaries).toEqual({ B: { x: 28, y: 28 } });
        expect(r1.useCase.layout?.actors).toEqual({ a1: { x: 4, y: 124 } });
        expect(useCaseLayoutConflicts(r1.useCase)).toEqual([]);

        // auto (empty) boundary at x=178 vs a manual actor dropped inside it → the actor yields
        const autoBoundary = uc({
            actors: [{ id: "a1", name: "甲" }],
            boundaries: [{ id: "B", name: "边界" }],
            layout: { actors: { a1: { x: 200, y: 40 } } }
        });
        const r2 = legalizeUseCase(autoBoundary, null);
        expect(r2.moved).toEqual([{ key: "actor:a1", name: "甲" }]);
        expect(r2.useCase.layout?.boundaries).toBeUndefined();
        // actor / use case ring order (dy → dx): ring 10 row dy = −40 (y = 0) is the first legal row, leftmost x = 120
        expect(r2.useCase.layout?.actors).toEqual({ a1: { x: 120, y: 0 } });
        expect(useCaseLayoutConflicts(r2.useCase)).toEqual([]);
    });

    it("legacy boundary–boundary conflicts: manual vs auto → the manual boundary yields whole; manual vs manual → the later boundary yields whole (euclid ring order)", () => {
        // manual B1 at (100,28) presses auto B2 at (28,28,220×84): manual B1 yields up to (100,−68) (ring 12, (0,−96))
        const manualVsAuto = uc({
            boundaries: [
                { id: "B1", name: "边界一" },
                { id: "B2", name: "边界二" }
            ],
            layout: { boundaries: { B1: { x: 100, y: 28 } } }
        });
        const r1 = legalizeUseCase(manualVsAuto, null);
        expect(r1.moved).toEqual([{ key: "boundary:B1", name: "边界一" }]);
        expect(r1.useCase.layout?.boundaries).toEqual({ B1: { x: 100, y: -68 } });
        expect(useCaseLayoutConflicts(r1.useCase)).toEqual([]);

        // two manual boundaries overlap: the later in document order (B2) yields whole to (150,−68)
        const manualVsManual = uc({
            boundaries: [
                { id: "B1", name: "边界一" },
                { id: "B2", name: "边界二" }
            ],
            layout: { boundaries: { B1: { x: 100, y: 28 }, B2: { x: 150, y: 28 } } }
        });
        const r2 = legalizeUseCase(manualVsManual, null);
        expect(r2.moved).toEqual([{ key: "boundary:B2", name: "边界二" }]);
        expect(r2.useCase.layout?.boundaries).toEqual({ B1: { x: 100, y: 28 }, B2: { x: 150, y: -68 } });
        expect(useCaseLayoutConflicts(r2.useCase)).toEqual([]);
        // idempotent on reload
        expect(legalizeUseCase(r2.useCase, null).count).toBe(0);
    });

    it("leaves auto–auto boundary D1 untouched when no manual boundary is present (regression)", () => {
        const sample = createUseCaseSample();
        expect(legalizeUseCase(sample, null).count).toBe(0);
        expect(legalizeLoadedUseCase(createSampleProjectModel()).changed).toBe(false);
    });
});
