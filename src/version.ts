declare const __APP_VERSION__: string;

/**
 * Installed plugin version, injected from package.json at build time by
 * `vite.config.ts` (`define.__APP_VERSION__`). vitest does not inject it, so
 * the `typeof` guard falls back to "0.0.0" there instead of throwing.
 */
export const PLUGIN_VERSION: string = typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "0.0.0";
