import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { viteStaticCopy } from "vite-plugin-static-copy";
import zipPack from "vite-plugin-zip-pack";

const pkg = JSON.parse(readFileSync(resolve(import.meta.dirname, "package.json"), "utf8")) as {
    version: string;
};
const isDev = process.env.NODE_ENV === "development";
const outDir = isDev ? "dev" : "dist";

export default defineConfig({
    resolve: { alias: { "@": resolve(import.meta.dirname, "src") } },
    plugins: [
        svelte(),
        viteStaticCopy({
            targets: [
                { src: "plugin.json", dest: "./" },
                { src: "icon.png", dest: "./" },
                { src: "preview.png", dest: "./" },
                { src: "README*.md", dest: "./" },
                { src: "LICENSE", dest: "./" },
                { src: "i18n", dest: "./" },
                { src: "images/wechat-reward.png", dest: "./" }
            ]
        })
    ],
    define: {
        "process.env.NODE_ENV": JSON.stringify(process.env.NODE_ENV ?? "production"),
        // v1.13 §22.4.2: installed plugin version for the update controller.
        __APP_VERSION__: JSON.stringify(pkg.version)
    },
    build: {
        outDir,
        emptyOutDir: true,
        minify: !isDev,
        sourcemap: isDev ? "inline" : false,
        lib: {
            entry: resolve(import.meta.dirname, "src/index.ts"),
            formats: ["cjs"],
            fileName: () => "index.js",
            cssFileName: "index"
        },
        rollupOptions: {
            external: ["siyuan"],
            plugins: isDev ? [] : [zipPack({ inDir: "./dist", outDir: "./", outFileName: "package.zip" })]
        }
    }
});
