/**
 * 0.10.0 §23.3.2 quick create kernel (task #126 D1; AC-361 / AC-366).
 *
 * Class diagram: releasing the「＋」link drag on blank canvas opens the quick-create menu; picking
 * 类 / 接口 runs this operation on the store draft (one store.update → one rev):
 *   1. the release point (page coordinates) resolves the innermost package under it (`innermostPackageAt`);
 *   2. `findFreeSpot` (§10.2 — the double-click-create placement rule) yields the nearest free
 *      spot on the 8px grid rings (gap ≥ 8px against every other shape);
 *   3. a new class / interface is created with the default name, at the free spot as a manual
 *      override (package-relative inside a package, world coordinates at top level);
 *   4. an ASSOCIATION relation source → new object is created in the same draft.
 * Nothing new is stored: existing layout.classifiers + classifier / relation objects only
 * (schema 4, golden exports unchanged). 「重置布局」clears the manual position and keeps both.
 */

import {
    addClassifier,
    addRelation,
    findClassifier,
    setClassifierLayoutOverride
} from "@/model/uml/operations";
import type { Model } from "@/model/uml/types";
import { CLASS_GEOM, computeClassLayout } from "./classLayout";
import { findFreeSpot, innermostPackageAt } from "./placement";
import type { ExportLang } from "./umlLabels";

export interface QuickCreateOptions {
    lang?: ExportLang;
    /** Default name of the new class (localized; default 新类). */
    className?: string;
    /** Default name of the new interface (localized; default 新接口). */
    interfaceName?: string;
}

export type QuickCreateOutcome =
    | {
          ok: true;
          /** New classifier id — D2 selects it and focuses the right-panel name input. */
          id: string;
          /** New ASSOCIATION relation id (source → new object). */
          relationId: string;
          /** Package the new object was placed into (null = top level / unassigned). */
          packageId: string | null;
          /** Page-coordinate top-left of the new object box. */
          spot: { x: number; y: number };
      }
    | { ok: false; reason: string };

/**
 * Creates the class / interface + automatic ASSOCIATION at the deterministic free spot near the
 * release point (`point` in page coordinates — the same coordinate space as `computeClassLayout`
 * boxes). Mutates `model` (store draft); on failure the draft is left untouched.
 */
export function quickCreateLinkedClassifier(
    model: Model,
    sourceId: string,
    kind: "class" | "interface",
    point: { x: number; y: number },
    options: QuickCreateOptions = {}
): QuickCreateOutcome {
    const source = findClassifier(model, sourceId);
    if (!source) {
        return { ok: false, reason: "source-missing" };
    }
    const lang = options.lang ?? "zh";
    const layout = computeClassLayout(model, lang);
    const rawPkg = innermostPackageAt(model, layout.pkgBoxes, point);
    const targetBox = rawPkg !== null ? layout.pkgBoxes[rawPkg] : undefined;
    const packageId = targetBox ? rawPkg : null;
    const name = kind === "interface" ? options.interfaceName ?? "新接口" : options.className ?? "新类";
    const spot = findFreeSpot(model, lang, { kind, name }, point, packageId);
    const sh = layout.shift;
    const clampAbs = (value: number): number => Math.max(-100000, Math.min(100000, Math.round(value)));
    const clampRel = (value: number, min: number): number => Math.max(min, Math.min(100000, Math.round(value)));

    const beforeRelIds = new Set(model.relations.map((relation) => relation.id));
    const created = addClassifier(model, kind, packageId, name);
    if (!created) {
        return { ok: false, reason: "create-failed" };
    }
    if (packageId !== null && targetBox) {
        setClassifierLayoutOverride(model, created.id, {
            x: clampRel(spot.x - targetBox.x, CLASS_GEOM.PKG_PAD),
            y: clampRel(spot.y - targetBox.y, CLASS_GEOM.PKG_TAB_H + CLASS_GEOM.PKG_PAD_TOP)
        });
    } else {
        setClassifierLayoutOverride(model, created.id, { x: clampAbs(spot.x - sh.x), y: clampAbs(spot.y - sh.y) });
    }

    const relation = addRelation(model, { kind: "ASSOCIATION", fromId: source.id, toId: created.id });
    if (!relation.ok) {
        // Roll back the new classifier + override so a failed link leaves no orphan object.
        model.classifiers = model.classifiers.filter((classifier) => classifier.id !== created.id);
        if (model.layout?.classifiers) {
            delete model.layout.classifiers[created.id];
            if (Object.keys(model.layout.classifiers).length === 0) {
                delete model.layout.classifiers;
            }
            if (
                !model.layout.packages &&
                !model.layout.classifiers &&
                !model.layout.notes &&
                !model.layout.relations
            ) {
                delete model.layout;
            }
        }
        for (const id of [...model.relations.map((item) => item.id)]) {
            if (!beforeRelIds.has(id)) {
                model.relations = model.relations.filter((item) => item.id !== id);
            }
        }
        return { ok: false, reason: relation.reason };
    }
    return { ok: true, id: created.id, relationId: relation.relation.id, packageId, spot };
}
