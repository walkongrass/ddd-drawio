/**
 * UI helpers for the overlap-avoidance toast / commit layer (product spec v1.8 §17.10 / §17.13).
 * Pure string / name formatting on top of the model-layer solver (`@/model/drawio/avoidance`).
 */

import { isEnglish, t, tf } from "@/i18n";
import { useCaseAvoidNames } from "@/model/drawio/useCaseAvoidance";
import type { ClassifierLayoutOverride, Model, PackageLayoutOverride } from "@/model/uml/types";
import { classifierTreeName, packageTreeName } from "./display";

/**
 * Extra overrides produced by the F1 solver that must be written together with the active
 * object's own override in ONE store update (spec v1.8 §17.4 / §17.6).
 */
export interface AvoidCommit {
    /** Classifier overrides yielded by other units (active object's own override is passed separately). */
    classifiers: Record<string, ClassifierLayoutOverride>;
    /** Package overrides yielded by other units (active package's own override is passed separately). */
    packages: Record<string, PackageLayoutOverride>;
    /** Shape keys moved by the solver in move order (may contain duplicates); empty = no avoidance happened. */
    moved: string[];
}

/**
 * Deduplicated moved-object display names in move order (§17.10):
 * zh — node `「名」`, package `「包名」包`; en — node `“名”`, package `package “包名”`.
 * Uses `classifierTreeName` / `packageTreeName` placeholders for blank names (未命名类 / 未命名接口 / 未命名包).
 */
export function avoidMovedList(model: Model, moved: readonly string[]): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    const english = isEnglish();
    for (const key of moved) {
        if (seen.has(key)) {
            continue;
        }
        seen.add(key);
        const sep = key.indexOf(":");
        if (sep < 0) {
            continue;
        }
        const kind = key.slice(0, sep);
        const id = key.slice(sep + 1);
        if (kind === "node") {
            const classifier = model.classifiers.find((item) => item.id === id);
            if (classifier) {
                out.push(english ? `“${classifierTreeName(classifier)}”` : `「${classifierTreeName(classifier)}」`);
            }
        } else if (kind === "pkg") {
            const pkg = model.packages.find((item) => item.id === id);
            if (pkg) {
                out.push(english ? `bounded context “${packageTreeName(pkg)}”` : `「${packageTreeName(pkg)}」限界上下文`);
            }
        } else if (kind === "actor" || kind === "boundary" || kind === "usecase") {
            // v1.10 §20.5.3: use case shapes report their plain display names (spec toast example:
            // 「已自动避让重叠：支付系统 移到最近空位（…）」); boundary–boundary yields report the boundary name.
            const [name] = useCaseAvoidNames(model.useCase, [key]);
            if (name !== undefined) {
                out.push(name);
            }
        } else if (kind === "note") {
            // 0.10.0 §23.2.5: group-move moved keys may include notes (备注 / Note).
            if ((model.notes ?? []).some((note) => note.id === id)) {
                out.push(t("note"));
            }
        }
    }
    return out;
}

/** Names joined with 、 (zh) / ", " (en), in move order. */
export function avoidNamesText(model: Model, moved: readonly string[]): string {
    return avoidMovedList(model, moved).join(isEnglish() ? ", " : "、");
}

/** Suffix appended to an existing drag / resize toast: `；已自动避让重叠：{names} 移到最近空位` (empty when nothing moved). */
export function avoidSuffixText(model: Model, moved: readonly string[]): string {
    const names = avoidNamesText(model, moved);
    return names === "" ? "" : tf("avoidToastSuffix", { names });
}

/** Standalone toast (content changes / opening a legacy project; F3); empty when nothing (known) moved. */
export function avoidToastText(model: Model, moved: readonly string[]): string {
    const names = avoidNamesText(model, moved);
    return names === "" ? "" : tf("avoidToast", { names });
}

/**
 * Appends the avoidance suffix inside the base toast's trailing parenthesis (§17.10 examples:
 * `…可恢复自动布局{后缀}）` / `…(dropped here, position saved{后缀})`). When the base toast has no
 * trailing parenthesis the suffix is appended at the end; an empty suffix leaves the base unchanged.
 */
export function appendAvoidSuffix(base: string, suffix: string): string {
    if (suffix === "") {
        return base;
    }
    const close = base.endsWith("）") ? "）" : base.endsWith(")") ? ")" : "";
    return close === "" ? base + suffix : base.slice(0, -close.length) + suffix + close;
}

/** Shape keys the edit acted on (`node:<id>` / `pkg:<id>`); a function is resolved against the mutated draft (creation). */
export type EditActive = readonly string[] | null | ((draft: Model) => readonly string[] | null);

/** Outcome of a commit wrapped by `ModelPanel.afterEdit` (all fields empty / unchanged when nothing moved). */
export interface EditOutcome {
    /** Moved shape keys in move order (may repeat); empty = the layout was already legal. */
    moved: string[];
    /** Standalone avoidance toast (§17.10) resolved against the post-edit model; "" when nothing moved. */
    toast: string;
    /** Suffix for an existing base toast (`；已自动避让重叠：… 移到最近空位`); "" when nothing moved. */
    suffix: string;
}

/**
 * Edit-commit wrapper (v1.8 §17.4 #5–9 / §17.8): mutate the draft, run the default-mode solver with
 * `active` = the edited / created shape(s) and write yielded overrides strictly inside the SAME
 * store update (one rev increment, one autosave). `opts.toast === false` suppresses the automatic
 * standalone toast for callers that merge `outcome.suffix` into their own toast.
 */
export type CommitEdit = (mutate: (m: Model) => void, active?: EditActive, opts?: { toast?: boolean; coalesce?: string }) => EditOutcome;

/** §17.9: short delay (ms) before the load-avoidance toast appears once the panel is visible. */
export const AVOID_LOAD_TOAST_DELAY_MS = 120;

/**
 * §17.9 (0.5.0 F7): how long (ms) the load-avoidance toast stays up. When SiYuan restores the panel tab
 * at boot the workspace was already legalised during the plugin's initial load, so this one-shot
 * notice appears while the app is still starting — keep it on screen longer than the regular action
 * feedback (2.6–3.6s) so the user actually sees that their shapes were moved and saved.
 */
export const AVOID_LOAD_TOAST_MS = 8000;
