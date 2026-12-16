import { describe, expect, it } from "vitest";
import { computeClassLayout } from "@/model/drawio/classLayout";
import { createSampleModel } from "@/model/uml/sample";
import { mountPanel } from "./helpers";

describe("ClassPreview annotations share the layout rectangles with export (AC-38)", () => {
    it("renders relation labels and multiplicities centered on layout.labelBoxes / layout.multBoxes", async () => {
        const model = createSampleModel();
        const { container } = await mountPanel({ model });
        const layout = computeClassLayout(model, "zh");

        const group = container.querySelector('.uml-diagram .uml-edge-group[data-edge="e-order-items"]') as SVGGElement;
        const labelEl = group.querySelector(".uml-edge-label") as SVGTextElement;
        const lb = layout.labelBoxes["e-order-items"]!;
        expect(labelEl.getAttribute("text-anchor")).toBe("middle");
        expect(Number(labelEl.getAttribute("x"))).toBeCloseTo(lb.x + lb.w / 2, 1);
        expect(Number(labelEl.getAttribute("y"))).toBeCloseTo(lb.y + lb.h / 2, 1);

        const multEl = group.querySelector(".uml-edge-mult") as SVGTextElement;
        const tb = layout.multBoxes["e-order-items"].to!;
        expect(Number(multEl.getAttribute("x"))).toBeCloseTo(tb.x + tb.w / 2, 1);
        expect(Number(multEl.getAttribute("y"))).toBeCloseTo(tb.y + tb.h / 2, 1);

        // Polyline label e-order-pay also reads from labelBoxes.
        const payGroup = container.querySelector('.uml-diagram .uml-edge-group[data-edge="e-order-pay"]') as SVGGElement;
        const payEl = payGroup.querySelector(".uml-edge-label") as SVGTextElement;
        const pb = layout.labelBoxes["e-order-pay"]!;
        expect(Number(payEl.getAttribute("x"))).toBeCloseTo(pb.x + pb.w / 2, 1);
        expect(Number(payEl.getAttribute("y"))).toBeCloseTo(pb.y + pb.h / 2, 1);
    });
});
