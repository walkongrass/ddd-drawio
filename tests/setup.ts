import { afterEach } from "vitest";
import { cleanup } from "@testing-library/svelte";

// jsdom has no PointerEvent in older versions; tests dispatch pointer events
// for node clicks / drag-linking, so fall back to MouseEvent (same init keys).
if (typeof window !== "undefined" && typeof window.PointerEvent === "undefined") {
    // @ts-expect-error minimal polyfill for jsdom
    window.PointerEvent = MouseEvent;
}

// Svelte's bind:clientWidth / bind:clientHeight use ResizeObserver; jsdom has none.
if (typeof globalThis.ResizeObserver === "undefined") {
    class ResizeObserverStub {
        observe(): void {}
        unobserve(): void {}
        disconnect(): void {}
    }
    globalThis.ResizeObserver = ResizeObserverStub as unknown as typeof ResizeObserver;
}

afterEach(() => {
    cleanup();
});
