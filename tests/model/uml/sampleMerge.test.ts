import { describe, expect, it } from "vitest";
import { CLASS_GEOM, computeClassLayout } from "@/model/drawio/classLayout";
import { exportProjectDiagram } from "@/model/drawio/projectExport";
import { validateProjectXml } from "@/model/drawio/projectValidateXml";
import { UC_GEOM, computeUseCaseLayout } from "@/model/drawio/useCaseLayout";
import { collectIds } from "@/model/uml/ids";
import { normalizeModel } from "@/model/uml/normalize";
import { mergeSampleModel } from "@/model/uml/sampleMerge";
import { createFullSampleModel, createSampleModel, createSequenceSample, createUseCaseSample } from "@/model/uml/sample";
import { createEmptyModel, type Model, type SequenceDiagram, type UseCaseDiagram } from "@/model/uml/types";
import { validateModel } from "@/model/uml/validate";

// ---------------------------------------------------------------------------
// 0.13.0 D1 (task #150): A — 加载示例 = 增量并入 (spec v1.18 §26.2 / AC-466–481).
// Pure function mergeSampleModel(current, sample?) → { model, summary, wasEmpty }.
// ---------------------------------------------------------------------------

function clone<T>(value: T): T {
    return JSON.parse(JSON.stringify(value)) as T;
}

/** Counts every object that owns an id (collectIds must return exactly this many ids after a merge). */
function objectCount(model: Model): number {
    let count = model.packages.length + model.classifiers.length + model.relations.length + (model.notes ?? []).length;
    for (const classifier of model.classifiers) {
        count += classifier.attributes.length + classifier.methods.length;
    }
    const uc = model.useCase;
    if (uc) {
        count += uc.actors.length + uc.boundaries.length + uc.useCases.length + uc.relations.length;
    }
    for (const diagram of model.sequence ?? []) {
        count += 1 + diagram.participants.length + diagram.messages.length + (diagram.notes ?? []).length;
    }
    return count;
}

/** Every reference that points at a missing object. */
function danglingRefs(model: Model): string[] {
    const dangling: string[] = [];
    const pkgIds = new Set(model.packages.map((pkg) => pkg.id));
    const clsIds = new Set(model.classifiers.map((c) => c.id));
    const relIds = new Set(model.relations.map((r) => r.id));
    for (const pkg of model.packages) {
        if (pkg.parentId !== null && !pkgIds.has(pkg.parentId)) {
            dangling.push(`pkg.parent:${pkg.id}`);
        }
    }
    for (const classifier of model.classifiers) {
        if (classifier.packageId !== null && !pkgIds.has(classifier.packageId)) {
            dangling.push(`classifier.package:${classifier.id}`);
        }
    }
    for (const relation of model.relations) {
        if (!clsIds.has(relation.fromId) || !clsIds.has(relation.toId)) {
            dangling.push(`relation.endpoint:${relation.id}`);
        }
        if (relation.associationClassId && !clsIds.has(relation.associationClassId)) {
            dangling.push(`relation.assoc:${relation.id}`);
        }
    }
    for (const note of model.notes ?? []) {
        const pool = note.targetKind === "classifier" ? clsIds : note.targetKind === "package" ? pkgIds : relIds;
        if (!pool.has(note.targetId)) {
            dangling.push(`note.target:${note.id}`);
        }
    }
    const uc = model.useCase;
    if (uc) {
        const ucNodeIds = new Set([...uc.actors.map((a) => a.id), ...uc.useCases.map((u) => u.id)]);
        const bIds = new Set(uc.boundaries.map((b) => b.id));
        for (const node of uc.useCases) {
            if (node.boundaryId !== null && !bIds.has(node.boundaryId)) {
                dangling.push(`uc.boundary:${node.id}`);
            }
        }
        for (const relation of uc.relations) {
            if (!ucNodeIds.has(relation.fromId) || !ucNodeIds.has(relation.toId)) {
                dangling.push(`uc.relation:${relation.id}`);
            }
        }
    }
    for (const diagram of model.sequence ?? []) {
        const pIds = new Set(diagram.participants.map((p) => p.id));
        const mIds = new Set(diagram.messages.map((m) => m.id));
        for (const participant of diagram.participants) {
            if (participant.ref) {
                const ok = participant.ref.kind === "classifier" ? clsIds.has(participant.ref.id) : (uc?.useCases.some((u) => u.id === participant.ref!.id) ?? false);
                if (!ok) {
                    dangling.push(`seq.ref:${participant.id}`);
                }
            }
        }
        for (const message of diagram.messages) {
            if (!pIds.has(message.fromId) || !pIds.has(message.toId)) {
                dangling.push(`seq.message:${message.id}`);
            }
        }
        for (const note of diagram.notes ?? []) {
            if (note.messageId !== null && !mIds.has(note.messageId)) {
                dangling.push(`seq.note:${note.id}`);
            }
        }
    }
    return dangling;
}

function classContentModel(): Model {
    const model = createEmptyModel("我的工程");
    model.packages = [
        { id: "pkg-mine", parentId: null, name: "我的上下文" },
        { id: "pkg-nested", parentId: "pkg-mine", name: "嵌套上下文" }
    ];
    model.classifiers = [
        {
            id: "n-mine",
            kind: "class",
            packageId: "pkg-mine",
            name: "我的类 Mine",
            abstract: false,
            attributes: [{ id: "m-mine-a1", text: "- id: UUID" }],
            methods: [{ id: "m-mine-m1", text: "+ run(): void" }]
        },
        {
            id: "n-free",
            kind: "interface",
            packageId: null,
            name: "我的接口 Free",
            abstract: false,
            attributes: [],
            methods: []
        },
        {
            id: "n-assoc",
            kind: "class",
            packageId: null,
            name: "关联类 Assoc",
            abstract: false,
            attributes: [],
            methods: []
        }
    ];
    model.relations = [
        {
            id: "e-mine",
            kind: "DEPENDENCY",
            fromId: "n-mine",
            toId: "n-free",
            label: "调用",
            fromMultiplicity: "",
            toMultiplicity: "",
            associationClassId: "n-assoc",
            lineStyle: "straight"
        }
    ];
    model.notes = [{ id: "nt-mine", text: "已有备注", targetKind: "classifier", targetId: "n-mine" }];
    model.layout = {
        packages: { "pkg-mine": { x: 120, y: 80 } },
        classifiers: { "n-free": { x: 600, y: 300 } },
        notes: { "nt-mine": { x: 900, y: 120 } },
        relations: { "e-mine": [{ x: 500, y: 400 }] }
    };
    return model;
}

function useCaseContentModel(): Model {
    const model = createEmptyModel("用例工程");
    const uc: UseCaseDiagram = {
        actors: [
            { id: "ac-a", name: "已有角色" },
            { id: "ac-b", name: "手动角色" }
        ],
        boundaries: [
            { id: "sb-auto", name: "已有自动边界" },
            { id: "sb-manual", name: "已有手动边界" }
        ],
        useCases: [
            { id: "uc-in", name: "边界内用例", boundaryId: "sb-auto" },
            { id: "uc-in2", name: "边界内用例二", boundaryId: "sb-auto" },
            { id: "uc-free", name: "未归属用例", boundaryId: null },
            { id: "uc-mfree", name: "未归属手动用例", boundaryId: null },
            { id: "uc-min", name: "手动边界内用例", boundaryId: "sb-manual" }
        ],
        relations: [
            { id: "ur-1", kind: "ASSOCIATION", fromId: "ac-a", toId: "uc-in", label: "" },
            { id: "ur-2", kind: "INCLUDE", fromId: "uc-in", toId: "uc-in2", label: "" }
        ],
        layout: {
            actors: { "ac-b": { x: 40, y: 500 } },
            boundaries: { "sb-manual": { x: 400, y: 420 } },
            useCases: { "uc-mfree": { x: 700, y: 600 } }
        }
    };
    model.useCase = uc;
    return model;
}

function sequenceContentModel(): Model {
    const model = createEmptyModel("时序工程");
    const diagram: SequenceDiagram = {
        id: "sd-order", // collides with the sample id on purpose
        name: "我的流程",
        participants: [
            { id: "sp-customer", name: "顾客" },
            { id: "sp-b", name: "服务 B" }
        ],
        messages: [{ id: "sm-1", kind: "sync", fromId: "sp-customer", toId: "sp-b", label: "go()" }],
        notes: [{ id: "sn-1", text: "已有注释", messageId: "sm-1" }]
    };
    model.sequence = [diagram];
    return model;
}

function fullContentModel(): Model {
    const model = classContentModel();
    model.useCase = useCaseContentModel().useCase;
    model.sequence = sequenceContentModel().sequence;
    return model;
}

describe("mergeSampleModel — A: 空工程 / 三图全空 (AC-466)", () => {
    it("empty project → whole project becomes the sample (name kept), no layout overrides, wasEmpty=true", () => {
        const current = createEmptyModel("我的工程");
        const result = mergeSampleModel(current);
        expect(result.wasEmpty).toBe(true);
        const expected = createFullSampleModel();
        expected.name = "我的工程";
        expect(result.model).toEqual(expected);
        expect(result.model.layout).toBeUndefined();
        expect(result.model.useCase?.layout).toBeUndefined();
        expect(result.summary).toMatchObject({
            packages: 3,
            classifiers: 6,
            relations: 5,
            ucActors: 4,
            ucBoundaries: 1,
            ucUseCases: 8,
            ucRelations: 10,
            ucElements: 13,
            seqDiagrams: 1
        });
    });

    it("is pure: does not mutate current or sample", () => {
        const current = fullContentModel();
        const before = clone(current);
        const sample = createFullSampleModel();
        const sampleBefore = clone(sample);
        mergeSampleModel(current, sample);
        expect(current).toEqual(before);
        expect(sample).toEqual(sampleBefore);
    });

    it("a project whose only content is an empty sequence diagram counts as empty (whole project = sample)", () => {
        const current = createEmptyModel("空时序");
        current.sequence = [{ id: "sd-empty", name: "空", participants: [], messages: [] }];
        const result = mergeSampleModel(current);
        expect(result.wasEmpty).toBe(true);
        expect(result.model.sequence?.map((d) => d.id)).toEqual(["sd-order"]);
        expect(result.model.useCase?.layout).toBeUndefined();
    });

    it("uses a custom sample when provided (class-only sample keeps useCase / sequence untouched)", () => {
        const current = createEmptyModel("类图工程");
        current.sequence = sequenceContentModel().sequence;
        const result = mergeSampleModel(current, createSampleModel());
        expect(result.wasEmpty).toBe(false);
        // class diagram was empty → appended as-is without layout overrides
        expect(result.model.packages.map((p) => p.id)).toEqual(["pkg-order", "pkg-product", "pkg-pay"]);
        expect(result.model.layout).toBeUndefined();
        expect(result.model.useCase).toBeUndefined();
        // sequence untouched (custom sample has no sequence)
        expect(result.model.sequence).toEqual(current.sequence);
        expect(result.summary.seqDiagrams).toBe(0);
    });
});

describe("mergeSampleModel — A: existing class diagram is untouched, new block below (AC-469/470/472/480)", () => {
    const current = classContentModel();
    const beforeLayout = computeClassLayout(current, "zh");
    const result = mergeSampleModel(current);
    const merged = result.model;
    const afterLayout = computeClassLayout(merged, "zh");

    it("existing packages / classifiers / relations / notes / layout overrides stay deep-equal", () => {
        expect(merged.packages.slice(0, current.packages.length)).toEqual(current.packages);
        expect(merged.classifiers.slice(0, current.classifiers.length)).toEqual(current.classifiers);
        expect(merged.relations.slice(0, current.relations.length)).toEqual(current.relations);
        expect(merged.notes).toEqual(current.notes);
        for (const [id, ov] of Object.entries(current.layout!.packages!)) {
            expect(merged.layout!.packages![id]).toEqual(ov);
        }
        for (const [id, ov] of Object.entries(current.layout!.classifiers!)) {
            expect(merged.layout!.classifiers![id]).toEqual(ov);
        }
        expect(merged.layout!.notes).toEqual(current.layout!.notes);
        expect(merged.layout!.relations).toEqual(current.layout!.relations);
    });

    it("existing class layout boxes / pkgBoxes / edges / noteBoxes are deep-equal (no shift change)", () => {
        expect(afterLayout.shift).toEqual(beforeLayout.shift);
        for (const pkg of current.packages) {
            expect(afterLayout.pkgBoxes[pkg.id]).toEqual(beforeLayout.pkgBoxes[pkg.id]);
        }
        for (const classifier of current.classifiers) {
            expect(afterLayout.boxes[classifier.id]).toEqual(beforeLayout.boxes[classifier.id]);
        }
        for (const relation of current.relations) {
            expect(afterLayout.edges[relation.id]).toEqual(beforeLayout.edges[relation.id]);
            expect(afterLayout.labelBoxes[relation.id]).toEqual(beforeLayout.labelBoxes[relation.id]);
        }
        expect(afterLayout.noteBoxes).toEqual(beforeLayout.noteBoxes);
        expect(afterLayout.noteEdges).toEqual(beforeLayout.noteEdges);
    });

    it("new root packages get layout.packages {x,y} (world coords, no w/h) and new classifiers get relative layout.classifiers", () => {
        const newPkgs = merged.packages.slice(current.packages.length);
        const newCls = merged.classifiers.slice(current.classifiers.length);
        expect(newPkgs).toHaveLength(3);
        expect(newCls).toHaveLength(6);
        for (const pkg of newPkgs) {
            const ov = merged.layout!.packages![pkg.id];
            expect(ov).toBeDefined();
            expect(typeof ov.x).toBe("number");
            expect(typeof ov.y).toBe("number");
            expect(ov.w).toBeUndefined();
            expect(ov.h).toBeUndefined();
            // new keys never overwrite existing ones
            expect(current.layout!.packages![pkg.id]).toBeUndefined();
        }
        for (const classifier of newCls) {
            const ov = merged.layout!.classifiers![classifier.id];
            expect(ov).toBeDefined();
            expect(classifier.packageId).not.toBeNull();
        }
        // new relations / notes carry no new layout overrides
        expect(Object.keys(merged.layout!.relations!)).toEqual(Object.keys(current.layout!.relations!));
        expect(Object.keys(merged.layout!.notes!)).toEqual(Object.keys(current.layout!.notes!));
    });

    it("new block sits below existing content (top > old bottom) and does not intersect any existing box", () => {
        const oldPkgs = new Set(current.packages.map((p) => p.id));
        const oldCls = new Set(current.classifiers.map((c) => c.id));
        let oldBottom = -Infinity;
        let oldLeft = Infinity;
        for (const id of oldPkgs) {
            const b = beforeLayout.pkgBoxes[id];
            oldBottom = Math.max(oldBottom, b.y + b.h);
            oldLeft = Math.min(oldLeft, b.x);
        }
        for (const id of oldCls) {
            const b = beforeLayout.boxes[id];
            oldBottom = Math.max(oldBottom, b.y + b.h);
        }
        const noteBox = beforeLayout.noteBoxes["nt-mine"];
        oldBottom = Math.max(oldBottom, noteBox.y + noteBox.h);
        let newTop = Infinity;
        for (const pkg of merged.packages) {
            if (oldPkgs.has(pkg.id)) {
                continue;
            }
            const b = afterLayout.pkgBoxes[pkg.id];
            newTop = Math.min(newTop, b.y);
            expect(b.y).toBeGreaterThanOrEqual(oldBottom + 2 * CLASS_GEOM.ROOT_GAP - 0.001);
        }
        for (const classifier of merged.classifiers) {
            if (oldCls.has(classifier.id)) {
                continue;
            }
            const b = afterLayout.boxes[classifier.id];
            newTop = Math.min(newTop, b.y);
            expect(b.y).toBeGreaterThanOrEqual(oldBottom + 2 * CLASS_GEOM.ROOT_GAP - 0.001);
        }
        expect(newTop).toBeGreaterThan(oldBottom);
        // left edges aligned with existing world minX (page minX when shift is 0)
        const firstNewPkg = afterLayout.pkgBoxes[merged.packages[current.packages.length].id];
        expect(firstNewPkg.x).toBeCloseTo(beforeLayout.shift.x + Math.round(Math.min(...Object.values(beforeLayout.pkgBoxes).map((b) => b.x - beforeLayout.shift.x), ...Object.values(beforeLayout.boxes).map((b) => b.x - beforeLayout.shift.x), noteBox.x - beforeLayout.shift.x)), 0);
        expect(oldLeft).toBeLessThanOrEqual(firstNewPkg.x);
        // no overlap: every new box's top ≥ every old box's bottom
        for (const pkg of merged.packages) {
            if (oldPkgs.has(pkg.id)) {
                continue;
            }
            const b = afterLayout.pkgBoxes[pkg.id];
            for (const id of oldPkgs) {
                const o = afterLayout.pkgBoxes[id];
                const overlap = b.x < o.x + o.w && b.x + b.w > o.x && b.y < o.y + o.h && b.y + b.h > o.y;
                expect(overlap).toBe(false);
            }
        }
    });

    it("new block geometry equals the sample's own layout shifted to the block origin", () => {
        const sample = createFullSampleModel();
        const sampleLayout = computeClassLayout(sample, "zh");
        const sShift = sampleLayout.shift;
        // sample world bbox
        let sMinX = Infinity;
        let sMinY = Infinity;
        for (const b of [...Object.values(sampleLayout.pkgBoxes), ...Object.values(sampleLayout.boxes)]) {
            sMinX = Math.min(sMinX, b.x - sShift.x);
            sMinY = Math.min(sMinY, b.y - sShift.y);
        }
        const newPkgs = merged.packages.slice(current.packages.length);
        // sample package order: pkg-order, pkg-product, pkg-pay → new ids preserved on first merge (no collision)
        expect(newPkgs.map((p) => p.id)).toEqual(["pkg-order", "pkg-product", "pkg-pay"]);
        const firstNew = afterLayout.pkgBoxes["pkg-order"];
        const expectedLeft = Math.round(Math.min(...Object.values(beforeLayout.pkgBoxes).map((b) => b.x - beforeLayout.shift.x), ...Object.values(beforeLayout.boxes).map((b) => b.x - beforeLayout.shift.x), beforeLayout.noteBoxes["nt-mine"].x - beforeLayout.shift.x));
        const oldBottom = Math.max(...Object.values(beforeLayout.pkgBoxes).map((b) => b.y + b.h - beforeLayout.shift.y), ...Object.values(beforeLayout.boxes).map((b) => b.y + b.h - beforeLayout.shift.y), beforeLayout.noteBoxes["nt-mine"].y + beforeLayout.noteBoxes["nt-mine"].h - beforeLayout.shift.y);
        const expectedTop = Math.round(oldBottom + 2 * CLASS_GEOM.ROOT_GAP);
        const dx = expectedLeft - sMinX;
        const dy = expectedTop - sMinY;
        for (const pkg of sample.packages) {
            const sb = sampleLayout.pkgBoxes[pkg.id];
            const nb = afterLayout.pkgBoxes[pkg.id];
            expect(nb.x - afterLayout.shift.x).toBe(Math.round(sb.x - sShift.x + dx));
            expect(nb.y - afterLayout.shift.y).toBe(Math.round(sb.y - sShift.y + dy));
            expect(nb.w).toBe(sb.w);
            expect(nb.h).toBe(sb.h);
        }
        for (const classifier of sample.classifiers) {
            const sb = sampleLayout.boxes[classifier.id];
            const nb = afterLayout.boxes[classifier.id];
            expect(nb.x - afterLayout.shift.x).toBe(Math.round(sb.x - sShift.x + dx));
            expect(nb.y - afterLayout.shift.y).toBe(Math.round(sb.y - sShift.y + dy));
            expect(nb.w).toBe(sb.w);
            expect(nb.h).toBe(sb.h);
        }
        expect(firstNew.x).toBe(afterLayout.shift.x + expectedLeft);
    });

    it("merged model has no duplicate / dangling ids and passes validate", () => {
        expect(collectIds(merged).size).toBe(objectCount(merged));
        expect(danglingRefs(merged)).toEqual([]);
        expect(validateModel(merged)).toEqual([]);
    });

    it("export still produces 3 pages (class → use case → sequence) and valid XML", () => {
        const exported = exportProjectDiagram(merged, { lang: "zh", now: new Date("2026-12-27T00:00:00.000Z") });
        expect(exported.pages.map((p) => p.kind)).toEqual(["class", "useCase", "sequence"]);
        expect(validateProjectXml(exported.xml)).toEqual([]);
    });
});

describe("mergeSampleModel — A: existing use case diagram is pinned and untouched (AC-469/471/472)", () => {
    const current = useCaseContentModel();
    const beforeUc = computeUseCaseLayout(current.useCase, {});
    const result = mergeSampleModel(current);
    const merged = result.model;
    const mergedUc = merged.useCase!;
    const afterUc = computeUseCaseLayout(mergedUc, {});

    it("existing actors / boundaries / use cases boxes and edges are deep-equal (pinned)", () => {
        expect(afterUc.shift).toEqual(beforeUc.shift);
        for (const actor of current.useCase!.actors) {
            expect(afterUc.actorBoxes[actor.id]).toEqual(beforeUc.actorBoxes[actor.id]);
        }
        for (const boundary of current.useCase!.boundaries) {
            expect(afterUc.boundaryBoxes[boundary.id]).toEqual(beforeUc.boundaryBoxes[boundary.id]);
        }
        for (const node of current.useCase!.useCases) {
            expect(afterUc.ucBoxes[node.id]).toEqual(beforeUc.ucBoxes[node.id]);
        }
        for (const relation of current.useCase!.relations) {
            expect(afterUc.edgeGeo[relation.id]).toEqual(beforeUc.edgeGeo[relation.id]);
        }
    });

    it("pins existing automatic boundary {x,y,w,h}, automatic actor and automatic unassigned use case at world coords; existing overrides kept", () => {
        const layout = mergedUc.layout!;
        const sh = beforeUc.shift;
        const autoBoundary = beforeUc.boundaryBoxes["sb-auto"];
        expect(layout.boundaries!["sb-auto"]).toEqual({
            x: Math.round(autoBoundary.x - sh.x),
            y: Math.round(autoBoundary.y - sh.y),
            w: Math.round(autoBoundary.w),
            h: Math.round(autoBoundary.h)
        });
        const autoActor = beforeUc.actorBoxes["ac-a"];
        expect(layout.actors!["ac-a"]).toEqual({ x: Math.round(autoActor.x - sh.x), y: Math.round(autoActor.y - sh.y) });
        const autoUnassigned = beforeUc.ucBoxes["uc-free"];
        expect(layout.useCases!["uc-free"]).toEqual({ x: Math.round(autoUnassigned.x - sh.x), y: Math.round(autoUnassigned.y - sh.y) });
        // existing manual overrides unchanged
        expect(layout.actors!["ac-b"]).toEqual({ x: 40, y: 500 });
        expect(layout.boundaries!["sb-manual"]).toEqual({ x: 400, y: 420 });
        expect(layout.useCases!["uc-mfree"]).toEqual({ x: 700, y: 600 });
        // members of automatic boundaries are not pinned individually
        expect(layout.useCases!["uc-in"]).toBeUndefined();
        expect(layout.useCases!["uc-in2"]).toBeUndefined();
        expect(layout.useCases!["uc-min"]).toBeUndefined();
    });

    it("new actors / boundary / members are appended and placed below existing content without overlap", () => {
        expect(mergedUc.actors).toHaveLength(6);
        expect(mergedUc.boundaries).toHaveLength(3);
        expect(mergedUc.useCases).toHaveLength(13);
        expect(mergedUc.relations).toHaveLength(12);
        const oldActorIds = new Set(current.useCase!.actors.map((a) => a.id));
        const oldBoundaryIds = new Set(current.useCase!.boundaries.map((b) => b.id));
        const oldUcIds = new Set(current.useCase!.useCases.map((u) => u.id));
        let oldBottom = -Infinity;
        for (const b of [...Object.values(beforeUc.actorBoxes), ...Object.values(beforeUc.boundaryBoxes), ...Object.values(beforeUc.ucBoxes)]) {
            oldBottom = Math.max(oldBottom, b.y + b.h);
        }
        let newTop = Infinity;
        for (const actor of mergedUc.actors) {
            if (oldActorIds.has(actor.id)) {
                continue;
            }
            const b = afterUc.actorBoxes[actor.id];
            newTop = Math.min(newTop, b.y);
            expect(b.y).toBeGreaterThanOrEqual(oldBottom + 2 * UC_GEOM.UN_GAP - 0.001);
        }
        for (const boundary of mergedUc.boundaries) {
            if (oldBoundaryIds.has(boundary.id)) {
                continue;
            }
            const b = afterUc.boundaryBoxes[boundary.id];
            newTop = Math.min(newTop, b.y);
            expect(b.y).toBeGreaterThanOrEqual(oldBottom + 2 * UC_GEOM.UN_GAP - 0.001);
            expect(mergedUc.layout!.boundaries![boundary.id]).toMatchObject({ x: expect.any(Number), y: expect.any(Number), w: Math.round(b.w), h: Math.round(b.h) });
        }
        for (const node of mergedUc.useCases) {
            if (oldUcIds.has(node.id)) {
                continue;
            }
            const b = afterUc.ucBoxes[node.id];
            newTop = Math.min(newTop, b.y);
            expect(b.y).toBeGreaterThanOrEqual(oldBottom + 2 * UC_GEOM.UN_GAP - 0.001);
        }
        expect(newTop).toBeGreaterThan(oldBottom);
        // no overlap between any old box and any new box
        const oldBoxes = [...Object.values(afterUc.actorBoxes).filter((_, i) => true)];
        void oldBoxes;
        const oldAll = [
            ...current.useCase!.actors.map((a) => afterUc.actorBoxes[a.id]),
            ...current.useCase!.boundaries.map((b) => afterUc.boundaryBoxes[b.id]),
            ...current.useCase!.useCases.map((u) => afterUc.ucBoxes[u.id])
        ];
        const newAll = [
            ...mergedUc.actors.filter((a) => !oldActorIds.has(a.id)).map((a) => afterUc.actorBoxes[a.id]),
            ...mergedUc.boundaries.filter((b) => !oldBoundaryIds.has(b.id)).map((b) => afterUc.boundaryBoxes[b.id]),
            ...mergedUc.useCases.filter((u) => !oldUcIds.has(u.id)).map((u) => afterUc.ucBoxes[u.id])
        ];
        for (const n of newAll) {
            for (const o of oldAll) {
                const overlap = n.x < o.x + o.w && n.x + n.w > o.x && n.y < o.y + o.h && n.y + n.h > o.y;
                expect(overlap).toBe(false);
            }
        }
    });

    it("new sample members follow the sample's own geometry (grid inside the new boundary) and relations point at new ids", () => {
        const sample = createUseCaseSample();
        const sLay = computeUseCaseLayout(sample, {});
        const newBoundary = mergedUc.boundaries[mergedUc.boundaries.length - 1];
        const oldBoundaryIds = new Set(current.useCase!.boundaries.map((b) => b.id));
        expect(oldBoundaryIds.has(newBoundary.id)).toBe(false);
        // the new boundary is a fresh copy of sb-shop (or a remapped copy)
        const newUseCases = mergedUc.useCases.slice(current.useCase!.useCases.length);
        expect(newUseCases.every((u) => u.boundaryId === newBoundary.id)).toBe(true);
        // relative geometry inside the new boundary matches the sample's own layout
        const sbSample = sLay.boundaryBoxes["sb-shop"];
        const nb = afterUc.boundaryBoxes[newBoundary.id];
        const sUc = sample.useCases.find((u) => u.id === "uc-order")!;
        const mapped = newUseCases[sample.useCases.indexOf(sUc)];
        const sbUc = sLay.ucBoxes["uc-order"];
        expect(afterUc.ucBoxes[mapped.id].x - nb.x).toBe(sbUc.x - sbSample.x);
        expect(afterUc.ucBoxes[mapped.id].y - nb.y).toBe(sbUc.y - sbSample.y);
        // relations reference the new nodes
        const newRelations = mergedUc.relations.slice(current.useCase!.relations.length);
        expect(newRelations).toHaveLength(10);
        const newActorIds = new Set(mergedUc.actors.slice(current.useCase!.actors.length).map((a) => a.id));
        const newNodeIds = new Set(newUseCases.map((u) => u.id));
        for (const rel of newRelations) {
            expect(newActorIds.has(rel.fromId) || newNodeIds.has(rel.fromId)).toBe(true);
            expect(newActorIds.has(rel.toId) || newNodeIds.has(rel.toId)).toBe(true);
        }
    });

    it("no dangling ids, no duplicates, validate clean", () => {
        expect(collectIds(merged).size).toBe(objectCount(merged));
        expect(danglingRefs(merged)).toEqual([]);
        expect(validateModel(merged)).toEqual([]);
    });
});

describe("mergeSampleModel — A: sequence diagrams append to the end (AC-475)", () => {
    it("appends the sample diagram at the end, remaps colliding ids, keeps existing diagram untouched", () => {
        const current = sequenceContentModel();
        const result = mergeSampleModel(current);
        const merged = result.model;
        expect(merged.sequence).toHaveLength(2);
        expect(merged.sequence![0]).toEqual(current.sequence![0]);
        const added = merged.sequence![1];
        expect(added.name).toBe("下单流程");
        expect(added.id).not.toBe("sd-order");
        // every id is fresh (collides with existing sd-order / sp-customer / sm-1 / sn-1 → remapped)
        const existingIds = collectIds(current);
        const addedIds = [added.id, ...added.participants.map((p) => p.id), ...added.messages.map((m) => m.id), ...(added.notes ?? []).map((n) => n.id)];
        for (const id of addedIds) {
            expect(existingIds.has(id)).toBe(false);
        }
        expect(new Set(addedIds).size).toBe(addedIds.length);
        // references consistent
        const pIds = new Set(added.participants.map((p) => p.id));
        for (const message of added.messages) {
            expect(pIds.has(message.fromId)).toBe(true);
            expect(pIds.has(message.toId)).toBe(true);
        }
        const mIds = new Set(added.messages.map((m) => m.id));
        for (const note of added.notes ?? []) {
            expect(note.messageId === null || mIds.has(note.messageId)).toBe(true);
        }
        expect(added.participants.map((p) => p.name)).toEqual(["顾客", "订单服务", "库存服务", "支付网关"]);
        expect(added.messages).toHaveLength(7);
        expect(added.notes).toHaveLength(2);
        expect(danglingRefs(merged)).toEqual([]);
        expect(validateModel(merged)).toEqual([]);
    });

    it("export page order = class → use case → existing sequence → new sequence", () => {
        const current = fullContentModel();
        const merged = mergeSampleModel(current).model;
        const exported = exportProjectDiagram(merged, { lang: "zh", now: new Date("2026-12-27T00:00:00.000Z") });
        expect(exported.pages.map((p) => p.kind)).toEqual(["class", "useCase", "sequence", "sequence"]);
        expect(exported.pages[2].name).toBe("我的流程");
        expect(exported.pages[3].name).toBe("下单流程");
        expect(validateProjectXml(exported.xml)).toEqual([]);
    });
});

describe("mergeSampleModel — A: id remapping across all references (AC-473)", () => {
    it("colliding sample ids are remapped with the right prefixes and every reference follows idMap", () => {
        const current = createEmptyModel("冲突工程");
        // Existing objects deliberately reuse the sample's ids across diagrams.
        current.packages = [{ id: "pkg-order", parentId: null, name: "已有订单上下文" }];
        current.classifiers = [
            {
                id: "n-order",
                kind: "class",
                packageId: "pkg-order",
                name: "已有订单",
                abstract: false,
                attributes: [{ id: "m-order-a1", text: "- x: int" }],
                methods: [{ id: "m-order-m1", text: "+ y(): void" }]
            }
        ];
        current.relations = [{ id: "e-order-items", kind: "ASSOCIATION", fromId: "n-order", toId: "n-order", label: "", fromMultiplicity: "", toMultiplicity: "" }];
        // ^ self relation is not valid; use a second classifier instead
        current.classifiers.push({ id: "n-other", kind: "class", packageId: null, name: "另一个", abstract: false, attributes: [], methods: [] });
        current.relations = [{ id: "e-order-items", kind: "ASSOCIATION", fromId: "n-order", toId: "n-other", label: "", fromMultiplicity: "", toMultiplicity: "" }];
        current.useCase = {
            actors: [{ id: "ac-customer", name: "已有顾客" }],
            boundaries: [{ id: "sb-shop", name: "已有边界" }],
            useCases: [{ id: "uc-browse", name: "已有用例", boundaryId: "sb-shop" }],
            relations: [{ id: "ur-c-browse", kind: "ASSOCIATION", fromId: "ac-customer", toId: "uc-browse", label: "" }]
        };
        current.sequence = [
            {
                id: "sd-order",
                name: "已有流程",
                participants: [{ id: "sp-customer", name: "A" }],
                messages: [{ id: "sm-1", kind: "sync", fromId: "sp-customer", toId: "sp-customer", label: "self()" }],
                notes: [{ id: "sn-1", text: "已有", messageId: "sm-1" }]
            }
        ];
        const existingBefore = clone(current);
        const result = mergeSampleModel(current);
        const merged = result.model;
        // existing untouched
        expect(merged.packages.slice(0, 1)).toEqual(existingBefore.packages);
        expect(merged.classifiers.slice(0, 2)).toEqual(existingBefore.classifiers);
        expect(merged.relations.slice(0, 1)).toEqual(existingBefore.relations);
        expect(merged.useCase!.actors.slice(0, 1)).toEqual(existingBefore.useCase!.actors);
        expect(merged.sequence!.slice(0, 1)).toEqual(existingBefore.sequence);
        // sample ids that collided are replaced with fresh ids carrying the same prefix
        const taken = collectIds(existingBefore);
        const newPackages = merged.packages.slice(1);
        expect(newPackages).toHaveLength(3);
        const orderPkg = newPackages[0];
        expect(orderPkg.id).not.toBe("pkg-order");
        expect(orderPkg.id).toMatch(/^pkg-/);
        expect(taken.has(orderPkg.id)).toBe(false);
        const newClassifiers = merged.classifiers.slice(2);
        expect(newClassifiers).toHaveLength(6);
        const orderItem = newClassifiers[0];
        const orderCls = newClassifiers[1];
        expect(orderCls.id).not.toBe("n-order");
        expect(orderCls.id).toMatch(/^n-/);
        expect(orderCls.packageId).toBe(orderPkg.id);
        for (const line of [...orderCls.attributes, ...orderCls.methods]) {
            expect(taken.has(line.id)).toBe(false);
            expect(line.id).toMatch(/^m-/);
        }
        const newRelations = merged.relations.slice(1);
        expect(newRelations).toHaveLength(5);
        const comp = newRelations[0];
        expect(comp.id).not.toBe("e-order-items");
        expect(comp.id).toMatch(/^e-/);
        expect(comp.fromId).toBe(orderCls.id);
        expect(comp.toId).toBe(orderItem.id);
        const product = newClassifiers[2];
        expect(newRelations[1].toId).toBe(product.id);
        // use case diagram
        expect(merged.useCase!.actors[1].id).not.toBe("ac-customer");
        expect(merged.useCase!.actors[1].id).toMatch(/^ac-/);
        expect(merged.useCase!.boundaries[1].id).not.toBe("sb-shop");
        expect(merged.useCase!.boundaries[1].id).toMatch(/^sb-/);
        const newUc = merged.useCase!.useCases.slice(1);
        expect(newUc).toHaveLength(8);
        expect(newUc[0].id).not.toBe("uc-browse");
        expect(newUc[0].id).toMatch(/^uc-/);
        expect(newUc.every((u) => u.boundaryId === merged.useCase!.boundaries[1].id)).toBe(true);
        const newUcRelations = merged.useCase!.relations.slice(1);
        expect(newUcRelations).toHaveLength(10);
        for (const rel of newUcRelations) {
            expect(rel.id).not.toBe("ur-c-browse");
            expect(rel.id).toMatch(/^ur-/);
        }
        // sequence
        const addedSeq = merged.sequence![1];
        expect(addedSeq.id).not.toBe("sd-order");
        expect(addedSeq.id).toMatch(/^sd-/);
        expect(addedSeq.participants[0].id).not.toBe("sp-customer");
        expect(addedSeq.participants[0].id).toMatch(/^sp-/);
        for (const message of addedSeq.messages) {
            expect(message.id).not.toBe("sm-1");
            expect(message.id).toMatch(/^sm-/);
        }
        for (const note of addedSeq.notes ?? []) {
            expect(note.id).not.toBe("sn-1");
            expect(note.id).toMatch(/^sn-/);
        }
        // global uniqueness + no dangling refs + validate
        expect(collectIds(merged).size).toBe(objectCount(merged));
        expect(danglingRefs(merged)).toEqual([]);
        expect(validateModel(merged)).toEqual([]);
        // names: existing names never change; colliding new names get " 2"
        expect(merged.packages[0].name).toBe("已有订单上下文");
        expect(newPackages.map((p) => p.name)).toEqual(["订单", "商品", "支付"]); // 已有订单上下文 ≠ 订单 → no suffix
        expect(newClassifiers[1].name).toBe("订单 Order");
        expect(merged.useCase!.actors[1].name).toBe("顾客");
        expect(merged.sequence![1].name).toBe("下单流程");
    });

    it("empty class diagram but non-empty sequence with colliding ids still remaps through idMap ([Arc 8])", () => {
        const current = createEmptyModel("仅时序");
        // A sequence participant whose id collides with a sample classifier id, and a message id colliding with a sample relation id.
        current.sequence = [
            {
                id: "sd-mine",
                name: "我的图",
                participants: [
                    { id: "n-order", name: "甲" },
                    { id: "e-order-items", name: "乙" }
                ],
                messages: [{ id: "m-order-a1", kind: "sync", fromId: "n-order", toId: "e-order-items", label: "x" }]
            }
        ];
        const result = mergeSampleModel(current);
        const merged = result.model;
        // class diagram was empty → appended with no layout overrides
        expect(merged.layout).toBeUndefined();
        expect(merged.packages.map((p) => p.id)).toEqual(["pkg-order", "pkg-product", "pkg-pay"]);
        const orderCls = merged.classifiers[1];
        expect(orderCls.id).not.toBe("n-order");
        expect(orderCls.id).toMatch(/^n-/);
        // its member lines: m-order-a1 collides with the existing message id → remapped
        for (const line of [...orderCls.attributes, ...orderCls.methods]) {
            expect(line.id).not.toBe("m-order-a1");
            expect(line.id).toMatch(/^m-/);
        }
        const comp = merged.relations[0];
        expect(comp.fromId).toBe(orderCls.id);
        expect(comp.id).not.toBe("e-order-items");
        // existing sequence untouched and appended sample diagram after it
        expect(merged.sequence![0]).toEqual(current.sequence![0]);
        expect(merged.sequence).toHaveLength(2);
        expect(merged.sequence![1].name).toBe("下单流程");
        expect(collectIds(merged).size).toBe(objectCount(merged));
        expect(danglingRefs(merged)).toEqual([]);
        expect(validateModel(merged)).toEqual([]);
    });

    it("remaps participant.ref when the ref target is a new sample object and keeps refs pointing at existing objects", () => {
        const current = createEmptyModel("引用工程");
        current.classifiers = [{ id: "n-order", kind: "class", packageId: null, name: "已有订单", abstract: false, attributes: [], methods: [] }];
        // sample with a participant referencing the sample's own classifier n-order (which collides → remapped)
        const sample = createFullSampleModel();
        sample.sequence![0].participants[1].ref = { kind: "classifier", id: "n-order" };
        sample.sequence![0].participants[2].ref = { kind: "usecase", id: "uc-order" };
        const merged = mergeSampleModel(current, sample).model;
        const added = merged.sequence![0];
        const newOrderCls = merged.classifiers[2];
        expect(newOrderCls.id).not.toBe("n-order");
        expect(added.participants[1].ref).toEqual({ kind: "classifier", id: newOrderCls.id });
        // use case sample ids did not collide → ref kept
        expect(added.participants[2].ref).toEqual({ kind: "usecase", id: "uc-order" });
        expect(danglingRefs(merged)).toEqual([]);
    });
});

describe("mergeSampleModel — A: name suffix rules (AC-474)", () => {
    it("only new objects get a ' 2' / ' 3' suffix; existing names are never changed; freed names are not suffixed", () => {
        const current = createEmptyModel("命名工程");
        current.packages = [
            { id: "p1", parentId: null, name: "订单" },
            { id: "p2", parentId: null, name: "订单 2" }
        ];
        current.classifiers = [{ id: "c1", kind: "class", packageId: "p1", name: "订单 Order", abstract: false, attributes: [], methods: [] }];
        current.useCase = {
            actors: [{ id: "a1", name: "顾客" }],
            boundaries: [{ id: "b1", name: "电商订单系统" }],
            useCases: [{ id: "u1", name: "下单", boundaryId: "b1" }],
            relations: []
        };
        current.sequence = [{ id: "s1", name: "下单流程", participants: [{ id: "x1", name: "A" }], messages: [] }];
        const merged = mergeSampleModel(current).model;
        expect(merged.packages.map((p) => p.name)).toEqual(["订单", "订单 2", "订单 3", "商品", "支付"]);
        expect(merged.classifiers.map((c) => c.name)[0]).toBe("订单 Order");
        expect(merged.classifiers.map((c) => c.name)).toContain("订单 Order 2");
        expect(merged.useCase!.actors.map((a) => a.name)).toEqual(["顾客", "顾客 2", "VIP 顾客", "支付网关", "管理员"]);
        expect(merged.useCase!.boundaries.map((b) => b.name)).toEqual(["电商订单系统", "电商订单系统 2"]);
        expect(merged.useCase!.useCases.map((u) => u.name)).toContain("下单 2");
        expect(merged.useCase!.useCases[0].name).toBe("下单");
        expect(merged.sequence!.map((d) => d.name)).toEqual(["下单流程", "下单流程 2"]);
    });

    it("a name freed by the user's rename is not suffixed", () => {
        const current = createEmptyModel("改名工程");
        current.packages = [{ id: "p1", parentId: null, name: "我的订单上下文" }];
        current.classifiers = [{ id: "c1", kind: "class", packageId: "p1", name: "我的旧类", abstract: false, attributes: [], methods: [] }];
        current.useCase = {
            actors: [{ id: "a1", name: "我的顾客" }],
            boundaries: [],
            useCases: [],
            relations: []
        };
        current.sequence = [{ id: "s1", name: "我的流程", participants: [{ id: "x1", name: "A" }], messages: [] }];
        const merged = mergeSampleModel(current).model;
        expect(merged.packages.slice(1).map((p) => p.name)).toEqual(["订单", "商品", "支付"]);
        expect(merged.classifiers.slice(1).map((c) => c.name)).toContain("订单 Order");
        expect(merged.useCase!.actors.slice(1).map((a) => a.name)).toEqual(["顾客", "VIP 顾客", "支付网关", "管理员"]);
        expect(merged.sequence!.map((d) => d.name)).toEqual(["我的流程", "下单流程"]);
    });

    it("suffix keeps names within 40 code points", () => {
        const longName = "超长名称".repeat(10); // 40 code points
        const current = createEmptyModel("长名工程");
        current.packages = [{ id: "p1", parentId: null, name: longName }];
        current.useCase = {
            actors: [{ id: "a1", name: longName }],
            boundaries: [],
            useCases: [],
            relations: []
        };
        const merged = mergeSampleModel(current).model;
        expect(Array.from(longName)).toHaveLength(40);
        // sample names are short → no suffix needed; test the helper indirectly via a 40-char sample name
        const sample = createSampleModel();
        sample.packages[0].name = longName;
        const merged2 = mergeSampleModel(current, sample).model;
        const suffixed = merged2.packages[1].name;
        expect(suffixed).toBe(Array.from(longName).slice(0, 38).join("") + " 2");
        expect(Array.from(suffixed)).toHaveLength(40);
    });
});

describe("mergeSampleModel — A: repeated loads append copies (AC-476)", () => {
    it("loading twice on an empty project yields ' 2' copies with fresh ids; three times yields ' 3'", () => {
        const first = mergeSampleModel(createEmptyModel("重复工程")).model;
        const second = mergeSampleModel(first).model;
        expect(second.packages.map((p) => p.name)).toEqual(["订单", "商品", "支付", "订单 2", "商品 2", "支付 2"]);
        expect(second.sequence!.map((d) => d.name)).toEqual(["下单流程", "下单流程 2"]);
        expect(second.useCase!.actors.map((a) => a.name)).toEqual(["顾客", "VIP 顾客", "支付网关", "管理员", "顾客 2", "VIP 顾客 2", "支付网关 2", "管理员 2"]);
        expect(second.useCase!.boundaries.map((b) => b.name)).toEqual(["电商订单系统", "电商订单系统 2"]);
        expect(second.classifiers).toHaveLength(12);
        expect(second.relations).toHaveLength(10);
        expect(second.useCase!.useCases).toHaveLength(16);
        expect(second.useCase!.relations).toHaveLength(20);
        expect(second.sequence).toHaveLength(2);
        const third = mergeSampleModel(second).model;
        expect(third.packages.slice(6).map((p) => p.name)).toEqual(["订单 3", "商品 3", "支付 3"]);
        expect(third.sequence!.map((d) => d.name)).toEqual(["下单流程", "下单流程 2", "下单流程 3"]);
        // unique ids / no dangling / validate clean / layout keys only for new copies
        expect(collectIds(third).size).toBe(objectCount(third));
        expect(danglingRefs(third)).toEqual([]);
        expect(validateModel(third)).toEqual([]);
        // each merge writes overrides only for its own new block: first load wrote none, merge 2 wrote 3 root packages,
        // merge 3 wrote 3 more → 6 package overrides; use case boundaries: 2 pinned + 1 new = 3; actors 4 pinned + 8 = 12
        expect(third.layout!.packages!["pkg-order"]).toBeUndefined();
        expect(Object.keys(third.layout!.packages!)).toHaveLength(6);
        expect(Object.keys(third.useCase!.layout!.boundaries!)).toHaveLength(3);
        expect(Object.keys(third.useCase!.layout!.actors!)).toHaveLength(12);
    });
});

describe("mergeSampleModel — A: three-diagram combination matrix (AC-467)", () => {
    const cases: Array<{ name: string; build: () => Model; classEmpty: boolean; ucEmpty: boolean; seqEmpty: boolean }> = [
        { name: "only class", build: () => classContentModel(), classEmpty: false, ucEmpty: true, seqEmpty: true },
        { name: "only use case", build: () => useCaseContentModel(), classEmpty: true, ucEmpty: false, seqEmpty: true },
        { name: "only sequence", build: () => sequenceContentModel(), classEmpty: true, ucEmpty: true, seqEmpty: false },
        { name: "class + use case", build: () => Object.assign(classContentModel(), { useCase: useCaseContentModel().useCase }), classEmpty: false, ucEmpty: false, seqEmpty: true },
        { name: "class + sequence", build: () => Object.assign(classContentModel(), { sequence: sequenceContentModel().sequence }), classEmpty: false, ucEmpty: true, seqEmpty: false },
        { name: "use case + sequence", build: () => Object.assign(useCaseContentModel(), { sequence: sequenceContentModel().sequence }), classEmpty: true, ucEmpty: false, seqEmpty: false },
        { name: "all three", build: () => fullContentModel(), classEmpty: false, ucEmpty: false, seqEmpty: false }
    ];

    it.each(cases)("$name: existing content preserved, empty diagrams get no layout overrides, merged model validates", (entry) => {
        const current = entry.build();
        const before = clone(current);
        const result = mergeSampleModel(current);
        const merged = result.model;
        expect(result.wasEmpty).toBe(false);
        // existing content deep-equal (prefix)
        expect(merged.packages.slice(0, before.packages.length)).toEqual(before.packages);
        expect(merged.classifiers.slice(0, before.classifiers.length)).toEqual(before.classifiers);
        expect(merged.relations.slice(0, before.relations.length)).toEqual(before.relations);
        expect(merged.notes).toEqual(before.notes);
        if (before.useCase) {
            expect(merged.useCase!.actors.slice(0, before.useCase.actors.length)).toEqual(before.useCase.actors);
            expect(merged.useCase!.boundaries.slice(0, before.useCase.boundaries.length)).toEqual(before.useCase.boundaries);
            expect(merged.useCase!.useCases.slice(0, before.useCase.useCases.length)).toEqual(before.useCase.useCases);
            expect(merged.useCase!.relations.slice(0, before.useCase.relations.length)).toEqual(before.useCase.relations);
        }
        // layout writes only for non-empty diagrams
        if (entry.classEmpty) {
            expect(merged.layout).toBeUndefined();
        } else {
            expect(Object.keys(merged.layout!.packages!).length).toBeGreaterThan(0);
        }
        if (entry.ucEmpty) {
            expect(merged.useCase!.layout).toBeUndefined();
        } else {
            expect(Object.keys(merged.useCase!.layout!.boundaries!).length).toBeGreaterThan(0);
        }
        if (entry.seqEmpty) {
            expect(merged.sequence!.map((d) => d.name)).toEqual(["下单流程"]);
        } else {
            expect(merged.sequence).toHaveLength(2);
        }
        expect(collectIds(merged).size).toBe(objectCount(merged));
        expect(danglingRefs(merged)).toEqual([]);
        expect(validateModel(merged)).toEqual([]);
    });

    it("empty use case diagram gets no layout overrides even when class/sequence are non-empty", () => {
        const current = createEmptyModel("空用例");
        current.classifiers = [{ id: "c1", kind: "class", packageId: null, name: "类", abstract: false, attributes: [], methods: [] }];
        const merged = mergeSampleModel(current).model;
        expect(merged.useCase!.layout).toBeUndefined();
        expect(merged.useCase!.actors).toHaveLength(4);
        expect(merged.useCase!.boundaries).toHaveLength(1);
        expect(merged.useCase!.useCases).toHaveLength(8);
        // class layout has overrides only for the 6 new classifiers (no packages)
        expect(Object.keys(merged.layout!.classifiers!)).toHaveLength(6);
        expect(Object.keys(merged.layout!.packages!)).toHaveLength(3);
    });
});

describe("mergeSampleModel — A: persistence round-trip & one-step undo semantics (AC-477/479)", () => {
    it("normalizeModel(merged) is deep-equal to merged (saved JSON reloads identically; layout overrides survive)", () => {
        const merged = mergeSampleModel(fullContentModel()).model;
        const again = mergeSampleModel(merged).model;
        const reloaded = normalizeModel(structuredClone(merged));
        expect(reloaded).toEqual(merged);
        expect(normalizeModel(structuredClone(again))).toEqual(again);
        expect(validateModel(merged)).toEqual([]);
    });

    it("loading the sample on a project that already equals the sample appends a suffixed copy", () => {
        const first = createFullSampleModel();
        first.name = "示例工程";
        const result = mergeSampleModel(first);
        expect(result.wasEmpty).toBe(false);
        expect(result.model.packages.map((p) => p.name)).toEqual(["订单", "商品", "支付", "订单 2", "商品 2", "支付 2"]);
        expect(result.model.sequence!.map((d) => d.name)).toEqual(["下单流程", "下单流程 2"]);
        expect(collectIds(result.model).size).toBe(objectCount(result.model));
        expect(danglingRefs(result.model)).toEqual([]);
        expect(validateModel(result.model)).toEqual([]);
    });

    it("summary counts match the objects actually added", () => {
        const current = fullContentModel();
        const result = mergeSampleModel(current);
        const m = result.model;
        expect(result.summary).toEqual({
            packages: m.packages.length - current.packages.length,
            classifiers: m.classifiers.length - current.classifiers.length,
            relations: m.relations.length - current.relations.length,
            notes: (m.notes ?? []).length - (current.notes ?? []).length,
            ucActors: m.useCase!.actors.length - current.useCase!.actors.length,
            ucBoundaries: m.useCase!.boundaries.length - current.useCase!.boundaries.length,
            ucUseCases: m.useCase!.useCases.length - current.useCase!.useCases.length,
            ucRelations: m.useCase!.relations.length - current.useCase!.relations.length,
            ucElements:
                m.useCase!.actors.length + m.useCase!.boundaries.length + m.useCase!.useCases.length - (current.useCase!.actors.length + current.useCase!.boundaries.length + current.useCase!.useCases.length),
            seqDiagrams: m.sequence!.length - current.sequence!.length,
            seqParticipants: 4,
            seqMessages: 7,
            seqNotes: 2
        });
        expect(result.summary).toMatchObject({ packages: 3, classifiers: 6, relations: 5, ucElements: 13, seqDiagrams: 1 });
    });
});

describe("mergeSampleModel — A: extra edge cases", () => {
    it("sample notes (classifier / package / relation targets) are remapped with idMap and the sample's own auto-layout is used", () => {
        const current = classContentModel();
        const sample = createFullSampleModel();
        // The sample factories have no class-diagram notes; simulate a future sample with notes on all three target kinds.
        sample.notes = [
            { id: "nt-s-cls", text: "类备注", targetKind: "classifier", targetId: "n-order" },
            { id: "nt-s-pkg", text: "包备注", targetKind: "package", targetId: "pkg-order" },
            { id: "nt-s-rel", text: "关系备注", targetKind: "relation", targetId: "e-order-items" }
        ];
        const merged = mergeSampleModel(current, sample).model;
        const newNotes = merged.notes!.slice(current.notes!.length);
        expect(newNotes).toHaveLength(3);
        // no id collision with the existing note (nt-mine) → sample note ids are kept as-is
        expect(newNotes.map((n) => n.id)).toEqual(["nt-s-cls", "nt-s-pkg", "nt-s-rel"]);
        // a colliding note id is remapped with the nt- prefix
        const collidingSample = createFullSampleModel();
        collidingSample.notes = [{ id: "nt-mine", text: "冲突备注", targetKind: "classifier", targetId: "n-order" }];
        const mergedColliding = mergeSampleModel(current, collidingSample).model;
        const remappedNote = mergedColliding.notes!.find((n) => n.text === "冲突备注")!;
        expect(remappedNote.id).not.toBe("nt-mine");
        expect(remappedNote.id).toMatch(/^nt-/);
        expect(mergedColliding.notes!.find((n) => n.id === "nt-mine")!.text).toBe("已有备注");
        expect(danglingRefs(mergedColliding)).toEqual([]);
        const newOrderCls = merged.classifiers.find((c) => c.name === "订单 Order")!;
        const newOrderPkg = merged.packages.find((p) => p.name === "订单")!;
        const newComp = merged.relations.find((r) => r.kind === "COMPOSITION")!;
        expect(newNotes.find((n) => n.text === "类备注")!.targetId).toBe(newOrderCls.id);
        expect(newNotes.find((n) => n.text === "包备注")!.targetId).toBe(newOrderPkg.id);
        expect(newNotes.find((n) => n.text === "关系备注")!.targetId).toBe(newComp.id);
        expect(danglingRefs(merged)).toEqual([]);
        expect(validateModel(merged)).toEqual([]);
    });

    it("nested sample packages get parent-relative overrides; new classifiers inside them stay inside the package frame", () => {
        const current = classContentModel();
        const sample = createFullSampleModel();
        sample.packages.push({ id: "pkg-order-sub", parentId: "pkg-order", name: "订单子域" });
        sample.classifiers.push({
            id: "n-sub",
            kind: "class",
            packageId: "pkg-order-sub",
            name: "子域类",
            abstract: false,
            attributes: [],
            methods: []
        });
        const merged = mergeSampleModel(current, sample).model;
        const layout = computeClassLayout(merged, "zh");
        const subPkg = layout.pkgBoxes["pkg-order-sub"];
        const parentPkg = layout.pkgBoxes["pkg-order"];
        expect(subPkg).toBeDefined();
        // nested package sits inside its parent frame
        expect(subPkg.x).toBeGreaterThanOrEqual(parentPkg.x);
        expect(subPkg.y).toBeGreaterThanOrEqual(parentPkg.y);
        expect(subPkg.x + subPkg.w).toBeLessThanOrEqual(parentPkg.x + parentPkg.w);
        expect(subPkg.y + subPkg.h).toBeLessThanOrEqual(parentPkg.y + parentPkg.h);
        const subCls = layout.boxes["n-sub"];
        expect(subCls.x).toBeGreaterThanOrEqual(subPkg.x);
        expect(subCls.y).toBeGreaterThanOrEqual(subPkg.y);
        expect(subCls.x + subCls.w).toBeLessThanOrEqual(subPkg.x + subPkg.w);
        expect(subCls.y + subCls.h).toBeLessThanOrEqual(subPkg.y + subPkg.h);
        // relative override (no absolute world coordinates for nested packages)
        const ov = merged.layout!.packages!["pkg-order-sub"];
        expect(ov.x).toBeLessThan(200);
        expect(ov.y).toBeLessThan(200);
        expect(danglingRefs(merged)).toEqual([]);
        expect(validateModel(merged)).toEqual([]);
    });

    it("existing use case diagram with only a manual boundary (no actors / auto elements) still pins nothing new and places the sample below", () => {
        const current = createEmptyModel("手动边界");
        current.useCase = {
            actors: [],
            boundaries: [{ id: "sb-m", name: "手动边界" }],
            useCases: [{ id: "uc-m", name: "手动用例", boundaryId: "sb-m" }],
            relations: [],
            layout: { boundaries: { "sb-m": { x: 100, y: 100 } } }
        };
        const before = computeUseCaseLayout(current.useCase, {});
        const merged = mergeSampleModel(current).model;
        const after = computeUseCaseLayout(merged.useCase, {});
        expect(after.boundaryBoxes["sb-m"]).toEqual(before.boundaryBoxes["sb-m"]);
        expect(after.ucBoxes["uc-m"]).toEqual(before.ucBoxes["uc-m"]);
        // only the new sample boundary override added; existing manual kept
        expect(Object.keys(merged.useCase!.layout!.boundaries!)).toHaveLength(2);
        expect(merged.useCase!.layout!.boundaries!["sb-m"]).toEqual({ x: 100, y: 100 });
        const oldBottom = before.boundaryBoxes["sb-m"].y + before.boundaryBoxes["sb-m"].h;
        const newBoundary = merged.useCase!.boundaries[1];
        expect(after.boundaryBoxes[newBoundary.id].y).toBeGreaterThanOrEqual(oldBottom + 2 * UC_GEOM.UN_GAP - 0.001);
        expect(validateModel(merged)).toEqual([]);
    });

    it("existing sequence participant with a ref to an existing classifier is not touched by the merge", () => {
        const current = createEmptyModel("引用工程");
        current.classifiers = [{ id: "n-order", kind: "class", packageId: null, name: "已有订单", abstract: false, attributes: [], methods: [] }];
        current.sequence = [
            {
                id: "sd-mine",
                name: "引用流程",
                participants: [{ id: "sp-x", name: "已有订单", ref: { kind: "classifier", id: "n-order" } }],
                messages: []
            }
        ];
        const before = clone(current);
        const merged = mergeSampleModel(current).model;
        expect(merged.sequence![0]).toEqual(before.sequence![0]);
        expect(merged.sequence![0].participants[0].ref).toEqual({ kind: "classifier", id: "n-order" });
        expect(danglingRefs(merged)).toEqual([]);
    });
});
