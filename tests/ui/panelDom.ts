import { fireEvent } from "@testing-library/svelte";
import { flush } from "./helpers";

export function previewText(container: HTMLElement): string {
    const svg = container.querySelector('[data-testid="preview-svg"] svg');
    return svg?.textContent ?? "";
}

export function previewSvg(container: HTMLElement): SVGSVGElement {
    const svg = container.querySelector('[data-testid="preview-svg"] svg');
    if (!svg) {
        throw new Error("preview svg not rendered");
    }
    return svg as unknown as SVGSVGElement;
}

export function treeText(container: HTMLElement): string {
    return container.querySelector('[data-testid="model-tree"]')?.textContent ?? "";
}

export function treeNames(container: HTMLElement, testId: string): string[] {
    return Array.from(container.querySelectorAll(`[data-testid="${testId}"] .ddd-tname`)).map(
        (el) => el.textContent?.trim() ?? ""
    );
}

export function treeSubs(container: HTMLElement, testId: string): string[] {
    return Array.from(container.querySelectorAll(`[data-testid="${testId}"] .ddd-tsub`)).map(
        (el) => el.textContent?.trim() ?? ""
    );
}

export function aggGroup(container: HTMLElement, aggId: string): HTMLElement {
    return container.querySelector(`[data-testid="tree-aggregate-group"][data-id="${aggId}"]`) as HTMLElement;
}

export async function openDomain(container: HTMLElement, ctxId = "ctx-order"): Promise<void> {
    await fireEvent.click(container.querySelector('[data-testid="view-domain"]') as HTMLElement);
    await flush();
    const select = container.querySelector('[data-testid="domain-context-select"]') as HTMLSelectElement | null;
    if (select && select.value !== ctxId) {
        await fireEvent.change(select, { target: { value: ctxId } });
        await flush();
    }
}
