/**
 * Project naming for multi-project workspaces (0.2.0 §10.4 / #40 §4.2).
 *
 * Pure helpers: the store passes the current project names plus the localized
 * base / copy suffix ("未命名工程" / " 副本" or "Untitled" / " Copy").
 */

/** Project names share the existing model-name limit: 60 Unicode code points. */
export const PROJECT_NAME_MAX = 60;

/** Truncates to at most `max` Unicode code points (never splits a surrogate pair). */
export function truncateProjectName(name: string, max: number = PROJECT_NAME_MAX): string {
    const points = Array.from(name);
    return points.length <= max ? name : points.slice(0, max).join("");
}

/** Existing names are compared trimmed (same as the Demo v7 `uniqueProjectName` helper). */
function takenNames(existingNames: Iterable<string>): Set<string> {
    const taken = new Set<string>();
    for (const name of existingNames) {
        taken.add(name.trim());
    }
    return taken;
}

/** Appends `suffix` keeping the whole candidate within `max` code points. */
function fitWithSuffix(base: string, suffix: string, max: number = PROJECT_NAME_MAX): string {
    const budget = Math.max(0, max - Array.from(suffix).length);
    return `${truncateProjectName(base, budget)}${suffix}`;
}

/**
 * Default name for a new project: `base`, then `"{base} 2"`, `"{base} 3"`, …
 * until the candidate is not taken. Candidates are capped at 60 code points
 * before the collision check.
 */
export function suggestNewProjectName(existingNames: Iterable<string>, base: string): string {
    const taken = takenNames(existingNames);
    const root = truncateProjectName(base, PROJECT_NAME_MAX);
    if (!taken.has(root)) {
        return root;
    }
    for (let n = 2; ; n += 1) {
        const candidate = fitWithSuffix(root, ` ${n}`);
        if (!taken.has(candidate)) {
            return candidate;
        }
    }
}

/**
 * Default name for a copied project: `"{source}{copySuffix}"` (e.g.
 * "订单 副本" / "Order Copy"), then `"{source}{copySuffix} 2"`, `"… 3"`, …
 * when taken. An empty / blank source name falls back to `base`.
 */
export function suggestCopyProjectName(
    existingNames: Iterable<string>,
    sourceName: string,
    base: string,
    copySuffix: string
): string {
    const taken = takenNames(existingNames);
    const trimmed = sourceName.trim();
    const root = truncateProjectName(trimmed === "" ? base : trimmed, PROJECT_NAME_MAX);
    const first = fitWithSuffix(root, copySuffix);
    if (!taken.has(first)) {
        return first;
    }
    for (let n = 2; ; n += 1) {
        const candidate = fitWithSuffix(root, `${copySuffix} ${n}`);
        if (!taken.has(candidate)) {
            return candidate;
        }
    }
}
