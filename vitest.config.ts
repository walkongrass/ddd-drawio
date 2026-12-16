import { resolve } from "node:path";
import { defineConfig } from "vitest/config";
import { svelte } from "@sveltejs/vite-plugin-svelte";

export default defineConfig({
    plugins: [svelte()],
    resolve: {
        alias: {
            "@": resolve(import.meta.dirname, "src"),
            // The `siyuan` package ships types only; tests need a runtime
            // module to resolve (then replace it with vi.mock).
            siyuan: resolve(import.meta.dirname, "tests/stubs/siyuan.ts")
        },
        conditions: ["browser"]
    },
    test: {
        environment: "jsdom",
        setupFiles: ["./tests/setup.ts"],
        include: ["tests/**/*.test.ts"]
    }
});
