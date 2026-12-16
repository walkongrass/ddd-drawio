import { describe, expect, it } from "vitest";
import {
    LINK_DRAG_THRESHOLD,
    LINK_FAILURE_REASONS,
    canLink,
    clientToViewBox,
    dragThresholdExceeded,
    nodeKey,
    parseNodeKey,
    performLink,
    popoverTargetExists,
    serviceAnchorId,
    setLinkLabel,
    setRelationshipPattern,
    swapLinkEnds,
    undoLink,
    type LinkCheck,
    type LinkNode,
    type LinkPopoverState
} from "@/ui/linkDrag";
import { createSampleModel } from "@/model/ddd/sample";
import { createEmptyModel, type Model } from "@/model/ddd/types";
import { findService } from "@/model/ddd/operations";

const ctx = (id: string): LinkNode => ({ type: "ctx", id });
const agg = (id: string): LinkNode => ({ type: "agg", id });
const svc = (id: string): LinkNode => ({ type: "svc", id });
const ev = (id: string): LinkNode => ({ type: "ev", id });

function expectOk(check: LinkCheck): Extract<LinkCheck, { ok: true }> {
    if (!check.ok) {
        throw new Error(`expected ok, got ${check.code}: ${check.reason}`);
    }
    return check;
}

function expectFail(check: LinkCheck, code: string): void {
    expect(check.ok).toBe(false);
    if (!check.ok) {
        expect(check.code).toBe(code);
        expect(check.reason).toBe(LINK_FAILURE_REASONS[code]);
    }
}

describe("node keys", () => {
    it("round-trips every linkable node type", () => {
        for (const node of [ctx("a"), agg("b"), svc("c"), ev("d")]) {
            expect(parseNodeKey(nodeKey(node))).toEqual(node);
        }
        expect(nodeKey(ctx("ctx-order"))).toBe("ctx:ctx-order");
    });

    it("rejects malformed or unknown keys", () => {
        expect(parseNodeKey(null)).toBeNull();
        expect(parseNodeKey(undefined)).toBeNull();
        expect(parseNodeKey("")).toBeNull();
        expect(parseNodeKey("ctx")).toBeNull();
        expect(parseNodeKey("ctx:")).toBeNull();
        expect(parseNodeKey("foo:1")).toBeNull();
        expect(parseNodeKey(":1")).toBeNull();
        // ids may themselves contain colons; only the first one separates type and id
        expect(parseNodeKey("agg:a:b")).toEqual({ type: "agg", id: "a:b" });
    });
});

describe("drag threshold", () => {
    it("is 5px: under the threshold is a click, at/over it is a drag", () => {
        expect(LINK_DRAG_THRESHOLD).toBe(5);
        expect(dragThresholdExceeded(10, 10, 10, 10)).toBe(false);
        expect(dragThresholdExceeded(10, 10, 14.9, 10)).toBe(false);
        expect(dragThresholdExceeded(10, 10, 13, 14)).toBe(true); // hypot(3,4) = 5
        expect(dragThresholdExceeded(10, 10, 10, 15)).toBe(true);
        expect(dragThresholdExceeded(10, 10, 0, 0)).toBe(true);
    });
});

describe("clientToViewBox", () => {
    it("maps a uniformly scaled SVG (no letterbox)", () => {
        const point = clientToViewBox(100, 50, { left: 0, top: 0, width: 800, height: 600 }, { x: 0, y: 0, width: 400, height: 300 });
        expect(point).toEqual({ x: 50, y: 25 });
    });

    it("accounts for xMidYMid meet letterboxing", () => {
        // 400×300 viewBox in 800×400 rect: scale 1.3333, horizontal bars of 133.33 each side
        const rect = { left: 0, top: 0, width: 800, height: 400 };
        const box = { x: 0, y: 0, width: 400, height: 300 };
        const center = clientToViewBox(400, 200, rect, box);
        expect(center.x).toBeCloseTo(200, 6);
        expect(center.y).toBeCloseTo(150, 6);
        const left = clientToViewBox(133.3333 + 1 / 3, 0, rect, box);
        expect(left.x).toBeCloseTo(0.25, 2);
        expect(left.y).toBeCloseTo(0, 2);
    });

    it("handles a non-zero viewBox origin (single-context domain preview)", () => {
        const rect = { left: 100, top: 50, width: 200, height: 200 };
        const box = { x: 40, y: 40, width: 100, height: 100 };
        expect(clientToViewBox(100, 50, rect, box)).toEqual({ x: 40, y: 40 });
        expect(clientToViewBox(300, 250, rect, box)).toEqual({ x: 140, y: 140 });
    });

    it("never divides by zero for a degenerate rect", () => {
        const point = clientToViewBox(10, 20, { left: 0, top: 0, width: 0, height: 0 }, { x: 5, y: 6, width: 100, height: 100 });
        expect(Number.isFinite(point.x)).toBe(true);
        expect(Number.isFinite(point.y)).toBe(true);
    });
});

describe("canLink · context map view", () => {
    it("allows context → context on a free pair and records from (downstream) → to (upstream)", () => {
        const model = createSampleModel();
        const check = expectOk(canLink("map", ctx("ctx-catalog"), ctx("ctx-payment"), model, "ctx-order"));
        expect(check).toEqual({ ok: true, kind: "relationship", fromContextId: "ctx-catalog", toContextId: "ctx-payment" });
    });

    it("rejects linking a context to itself", () => {
        const model = createSampleModel();
        expectFail(canLink("map", ctx("ctx-order"), ctx("ctx-order"), model, "ctx-order"), "self");
    });

    it("rejects a pair that already has a relationship in either direction (undirected duplicate)", () => {
        const model = createSampleModel();
        expectFail(canLink("map", ctx("ctx-order"), ctx("ctx-catalog"), model, "ctx-order"), "relationship.duplicate");
        expectFail(canLink("map", ctx("ctx-catalog"), ctx("ctx-order"), model, "ctx-order"), "relationship.duplicate");
        expectFail(canLink("map", ctx("ctx-catalog"), ctx("ctx-inventory"), model, "ctx-order"), "relationship.duplicate");
    });

    it("rejects missing nodes and mixed kinds", () => {
        const model = createSampleModel();
        expectFail(canLink("map", ctx("missing"), ctx("ctx-payment"), model, "ctx-order"), "node.missing");
        expectFail(canLink("map", ctx("ctx-catalog"), agg("agg-order"), model, "ctx-order"), "context.crossKind");
        expectFail(canLink("map", agg("agg-order"), ctx("ctx-catalog"), model, "ctx-order"), "context.crossKind");
        expectFail(canLink("map", agg("agg-order"), agg("agg-customer"), model, "ctx-order"), "unsupported");
    });

    it("never allows domain events in the map view", () => {
        const model = createSampleModel();
        expectFail(canLink("map", ev("ev-order-paid"), ctx("ctx-catalog"), model, "ctx-order"), "event.forbidden");
        expectFail(canLink("map", ctx("ctx-catalog"), ev("ev-order-paid"), model, "ctx-order"), "event.forbidden");
    });
});

describe("canLink · domain model view", () => {
    it("allows aggregate → aggregate references inside the current context", () => {
        const model = createSampleModel();
        // existing: agg-order → agg-customer; the reverse direction is allowed
        const check = expectOk(canLink("domain", agg("agg-customer"), agg("agg-order"), model, "ctx-order"));
        expect(check).toEqual({
            ok: true,
            kind: "reference",
            contextId: "ctx-order",
            fromAggregateId: "agg-customer",
            toAggregateId: "agg-order"
        });
    });

    it("rejects self references and same-direction duplicates", () => {
        const model = createSampleModel();
        expectFail(canLink("domain", agg("agg-order"), agg("agg-order"), model, "ctx-order"), "self");
        expectFail(canLink("domain", agg("agg-order"), agg("agg-customer"), model, "ctx-order"), "reference.duplicate");
    });

    it("rejects aggregates outside the current context or missing", () => {
        const model = createSampleModel();
        expectFail(canLink("domain", agg("agg-order"), agg("agg-product"), model, "ctx-order"), "reference.crossContext");
        expectFail(canLink("domain", agg("agg-product"), agg("agg-order"), model, "ctx-order"), "reference.crossContext");
        expectFail(canLink("domain", agg("agg-order"), agg("missing"), model, "ctx-order"), "node.missing");
    });

    it("allows service → aggregate and aggregate → service as the same uses link", () => {
        const model = createSampleModel();
        const forward = expectOk(canLink("domain", svc("svc-pricing"), agg("agg-customer"), model, "ctx-order"));
        const backward = expectOk(canLink("domain", agg("agg-customer"), svc("svc-pricing"), model, "ctx-order"));
        expect(forward).toEqual({ ok: true, kind: "use", serviceId: "svc-pricing", aggregateId: "agg-customer" });
        expect(backward).toEqual(forward);
    });

    it("rejects a uses link the service already has", () => {
        const model = createSampleModel();
        expectFail(canLink("domain", svc("svc-pricing"), agg("agg-order"), model, "ctx-order"), "use.duplicate");
        expectFail(canLink("domain", agg("agg-order"), svc("svc-pricing"), model, "ctx-order"), "use.duplicate");
    });

    it("rejects cross-context uses links", () => {
        const model = createSampleModel();
        expectFail(canLink("domain", svc("svc-pricing"), agg("agg-product"), model, "ctx-order"), "use.crossContext");
        expectFail(canLink("domain", svc("svc-allocation"), agg("agg-product"), model, "ctx-inventory"), "use.crossContext");
    });

    it("never allows domain events to be dragged from or dropped on", () => {
        const model = createSampleModel();
        expectFail(canLink("domain", ev("ev-order-paid"), agg("agg-order"), model, "ctx-order"), "event.forbidden");
        expectFail(canLink("domain", agg("agg-order"), ev("ev-order-paid"), model, "ctx-order"), "event.forbidden");
        expectFail(canLink("domain", ev("ev-order-paid"), svc("svc-pricing"), model, "ctx-order"), "event.forbidden");
        expectFail(canLink("domain", ev("ev-order-paid"), ev("ev-order-placed"), model, "ctx-order"), "event.forbidden");
    });

    it("rejects unsupported node combinations", () => {
        const model = createSampleModel();
        expectFail(canLink("domain", svc("svc-pricing"), svc("svc-allocation"), model, "ctx-order"), "unsupported");
        expectFail(canLink("domain", ctx("ctx-order"), agg("agg-order"), model, "ctx-order"), "unsupported");
        expectFail(canLink("domain", svc("svc-pricing"), svc("svc-pricing"), model, "ctx-order"), "unsupported");
    });
});

describe("performLink", () => {
    it("creates a relationship with the last chosen pattern (defaults to CUSTOMER_SUPPLIER) and returns popover + selection", () => {
        const model = createSampleModel();
        const check = expectOk(canLink("map", ctx("ctx-catalog"), ctx("ctx-payment"), model, "ctx-order"));
        const ids: string[] = [];
        const creation = performLink(model, check, {
            target: { x: 120, y: 80 },
            idGen: (prefix) => {
                ids.push(prefix);
                return "rel-new";
            }
        });

        expect(ids).toEqual(["rel"]);
        expect(creation.popover).toEqual({ kind: "relationship", id: "rel-new", x: 120, y: 80 });
        expect(creation.selection).toEqual({ kind: "relationship", id: "rel-new" });
        expect(creation.toast).toEqual({
            kind: "relationship",
            fromName: "商品目录",
            toName: "支付",
            anchored: false,
            anchorName: null
        });
        const created = model.relationships[model.relationships.length - 1];
        expect(created).toEqual({
            id: "rel-new",
            fromContextId: "ctx-catalog",
            toContextId: "ctx-payment",
            pattern: "CUSTOMER_SUPPLIER",
            label: ""
        });
    });

    it("reuses the pattern chosen last time in the popover", () => {
        const model = createSampleModel();
        const check = expectOk(canLink("map", ctx("ctx-catalog"), ctx("ctx-payment"), model, "ctx-order"));
        performLink(model, check, { lastPattern: "CONFORMIST", target: { x: 0, y: 0 }, idGen: () => "rel-x" });
        expect(model.relationships.find((relationship) => relationship.id === "rel-x")?.pattern).toBe("CONFORMIST");
    });

    it("creates an aggregate reference in the current context", () => {
        const model = createSampleModel();
        const check = expectOk(canLink("domain", agg("agg-customer"), agg("agg-order"), model, "ctx-order"));
        const creation = performLink(model, check, { target: { x: 10, y: 20 }, idGen: () => "ref-new" });
        expect(creation.popover).toEqual({ kind: "reference", id: "ref-new", x: 10, y: 20 });
        expect(creation.selection).toEqual({ kind: "reference", id: "ref-new" });
        expect(creation.toast).toMatchObject({ kind: "reference", fromName: "客户 Customer", toName: "订单 Order" });
        expect(model.aggregateReferences[model.aggregateReferences.length - 1]).toEqual({
            id: "ref-new",
            contextId: "ctx-order",
            fromAggregateId: "agg-customer",
            toAggregateId: "agg-order",
            label: ""
        });
    });

    it("adds the aggregate to the service's uses[]; the first valid aggregate becomes the anchor", () => {
        const model = createEmptyModel("m");
        model.contexts = [{ id: "c", name: "上下文", type: "CORE" }];
        model.aggregates = [
            { id: "a1", contextId: "c", name: "聚合一", entities: [], valueObjects: [], events: [] },
            { id: "a2", contextId: "c", name: "聚合二", entities: [], valueObjects: [], events: [], repository: null }
        ];
        model.domainServices = [{ id: "s1", contextId: "c", name: "服务", description: "", uses: [] }];

        const first = performLink(model, expectOk(canLink("domain", svc("s1"), agg("a1"), model, "c")), {
            target: { x: 1, y: 2 },
            idGen: () => "unused"
        });
        expect(first.popover).toEqual({ kind: "use", id: "s1", aggId: "a1", x: 1, y: 2 });
        expect(first.selection).toEqual({ kind: "service", id: "s1" });
        expect(first.toast).toMatchObject({ kind: "use", fromName: "服务", toName: "聚合一", anchored: true });
        expect(findService(model, "s1")?.uses).toEqual(["a1"]);
        expect(serviceAnchorId(model, findService(model, "s1")!)).toBe("a1");

        // Dragging from the aggregate to the service works the same way.
        const second = performLink(model, expectOk(canLink("domain", agg("a2"), svc("s1"), model, "c")), {
            target: { x: 3, y: 4 },
            idGen: () => "unused"
        });
        expect(second.popover).toEqual({ kind: "use", id: "s1", aggId: "a2", x: 3, y: 4 });
        expect(second.toast).toMatchObject({ kind: "use", anchored: false, anchorName: "聚合一" });
        expect(findService(model, "s1")?.uses).toEqual(["a1", "a2"]);
        expect(serviceAnchorId(model, findService(model, "s1")!)).toBe("a1");

        // Re-adding an already used aggregate is rejected by canLink before performLink.
        expectFail(canLink("domain", svc("s1"), agg("a2"), model, "c"), "use.duplicate");
    });

    it("ignores stale uses ids from other contexts when finding the anchor", () => {
        const model = createSampleModel();
        const service = findService(model, "svc-pricing")!;
        service.uses = ["agg-stock", "agg-order"]; // agg-stock belongs to ctx-inventory
        expect(serviceAnchorId(model, service)).toBe("agg-order");
        const check = expectOk(canLink("domain", svc("svc-pricing"), agg("agg-customer"), model, "ctx-order"));
        const creation = performLink(model, check, { target: { x: 0, y: 0 }, idGen: () => "unused" });
        expect(creation.toast).toMatchObject({ anchored: false, anchorName: "订单 Order" });
        expect(service.uses).toEqual(["agg-stock", "agg-order", "agg-customer"]);
    });
});

describe("popover actions", () => {
    function relationshipPopover(id: string): LinkPopoverState {
        return { kind: "relationship", id, x: 0, y: 0 };
    }
    function referencePopover(id: string): LinkPopoverState {
        return { kind: "reference", id, x: 0, y: 0 };
    }

    it("setRelationshipPattern writes the pattern", () => {
        const model = createSampleModel();
        expect(setRelationshipPattern(model, "rel-1", "CONFORMIST")).toBe(true);
        expect(model.relationships.find((relationship) => relationship.id === "rel-1")?.pattern).toBe("CONFORMIST");
        expect(setRelationshipPattern(model, "missing", "CONFORMIST")).toBe(false);
    });

    it("swapLinkEnds swaps relationship and reference ends and keeps the pattern; uses cannot swap", () => {
        const model = createSampleModel();
        expect(swapLinkEnds(model, relationshipPopover("rel-1"))).toBe(true);
        const relationship = model.relationships.find((item) => item.id === "rel-1")!;
        expect(relationship.fromContextId).toBe("ctx-catalog");
        expect(relationship.toContextId).toBe("ctx-order");
        expect(relationship.pattern).toBe("CUSTOMER_SUPPLIER");

        expect(swapLinkEnds(model, referencePopover("ref-1"))).toBe(true);
        const reference = model.aggregateReferences.find((item) => item.id === "ref-1")!;
        expect(reference.fromAggregateId).toBe("agg-customer");
        expect(reference.toAggregateId).toBe("agg-order");

        expect(swapLinkEnds(model, { kind: "use", id: "svc-pricing", aggId: "agg-order", x: 0, y: 0 })).toBe(false);
        expect(swapLinkEnds(model, relationshipPopover("missing"))).toBe(false);
        expect(swapLinkEnds(model, referencePopover("missing"))).toBe(false);
    });

    it("setLinkLabel writes relationship and reference labels only", () => {
        const model = createSampleModel();
        expect(setLinkLabel(model, relationshipPopover("rel-1"), "新说明")).toBe(true);
        expect(model.relationships.find((item) => item.id === "rel-1")?.label).toBe("新说明");
        expect(setLinkLabel(model, referencePopover("ref-1"), "orderId")).toBe(true);
        expect(model.aggregateReferences.find((item) => item.id === "ref-1")?.label).toBe("orderId");
        expect(setLinkLabel(model, { kind: "use", id: "svc-pricing", aggId: "agg-order", x: 0, y: 0 }, "x")).toBe(false);
        expect(setLinkLabel(model, relationshipPopover("missing"), "x")).toBe(false);
        expect(setLinkLabel(model, referencePopover("missing"), "x")).toBe(false);
    });

    it("undoLink removes exactly the link created by the drag", () => {
        const model = createSampleModel();
        const relationship = relationshipPopover("rel-1");
        expect(popoverTargetExists(model, relationship)).toBe(true);
        expect(undoLink(model, relationship)).toBe(true);
        expect(model.relationships.some((item) => item.id === "rel-1")).toBe(false);
        expect(model.relationships).toHaveLength(3);
        expect(popoverTargetExists(model, relationship)).toBe(false);
        expect(undoLink(model, relationship)).toBe(false);

        expect(undoLink(model, referencePopover("ref-1"))).toBe(true);
        expect(model.aggregateReferences).toHaveLength(0);
        expect(undoLink(model, referencePopover("ref-1"))).toBe(false);

        const usePopover: LinkPopoverState = { kind: "use", id: "svc-pricing", aggId: "agg-order", x: 0, y: 0 };
        expect(undoLink(model, usePopover)).toBe(true);
        expect(findService(model, "svc-pricing")?.uses).toEqual([]);
        expect(undoLink(model, usePopover)).toBe(false);
        expect(undoLink(model, { kind: "use", id: "missing", aggId: "agg-order", x: 0, y: 0 })).toBe(false);
    });

    it("popoverTargetExists tracks relationship, reference and uses targets", () => {
        const model = createSampleModel();
        expect(popoverTargetExists(model, relationshipPopover("rel-1"))).toBe(true);
        expect(popoverTargetExists(model, relationshipPopover("missing"))).toBe(false);
        expect(popoverTargetExists(model, referencePopover("ref-1"))).toBe(true);
        expect(popoverTargetExists(model, referencePopover("missing"))).toBe(false);
        expect(popoverTargetExists(model, { kind: "use", id: "svc-pricing", aggId: "agg-order", x: 0, y: 0 })).toBe(true);
        // service exists but does not use that aggregate
        expect(popoverTargetExists(model, { kind: "use", id: "svc-pricing", aggId: "agg-customer", x: 0, y: 0 })).toBe(false);
        expect(popoverTargetExists(model, { kind: "use", id: "missing", aggId: "agg-order", x: 0, y: 0 })).toBe(false);
    });
});
