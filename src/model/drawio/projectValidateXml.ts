/**
 * Structural validator for multi-page .drawio files (product spec v1.10 §20.8.2 / AC-277):
 * generalises `validateClassXml` (which stays single-page for the 0.6.0 tests) to 1..N
 * `<diagram>` pages sharing one `<mxfile>` (class → use case → sequence, v1.17 §25.5). Per page: unique cell ids, complete parent /
 * source / target references and every vertex (after accumulating nested relative
 * coordinates) inside the page bounds.
 */

import type { XmlIssue } from "./classValidateXml";

export interface ExpectedDiagram {
    id: string;
    name?: string;
}

export interface ProjectXmlOptions {
    /** When given, the file must contain exactly these diagrams in this order (id / name checked). */
    diagrams?: ExpectedDiagram[];
}

function isFiniteNumber(value: string | null): boolean {
    return value !== null && value.trim() !== "" && Number.isFinite(Number(value));
}

function tagOf(element: Element): string {
    return element.tagName;
}

export function validateProjectXml(xml: string, options: ProjectXmlOptions = {}): XmlIssue[] {
    const issues: XmlIssue[] = [];
    const push = (code: string, message: string): void => {
        issues.push({ code, message });
    };

    let document: Document;
    try {
        document = new DOMParser().parseFromString(xml, "text/xml");
    } catch (error) {
        push("xml.parse", `XML 解析失败：${String(error)}`);
        return issues;
    }
    if (document.querySelector("parsererror")) {
        push("xml.parse", `XML 解析失败：${(document.querySelector("parsererror")?.textContent ?? "").slice(0, 200)}`);
        return issues;
    }
    const root = document.documentElement;
    if (root === null || tagOf(root) !== "mxfile") {
        push("mxfile.missing", "根元素必须是 <mxfile>");
        return issues;
    }
    if ((root.getAttribute("host") ?? "") !== "app.diagrams.net") {
        push("mxfile.host", "mxfile@host 必须是 app.diagrams.net");
    }
    if ((root.getAttribute("modified") ?? "").trim() === "") {
        push("mxfile.modified", "mxfile 缺少 modified 时间戳");
    }

    const diagrams = Array.from(root.children).filter((child) => tagOf(child) === "diagram");
    if (options.diagrams) {
        if (diagrams.length !== options.diagrams.length) {
            push("diagram.count", `<diagram> 应恰好 ${options.diagrams.length} 个，实际 ${diagrams.length}`);
        }
        options.diagrams.forEach((expected, index) => {
            const diagram = diagrams[index];
            if (!diagram) {
                return;
            }
            if ((diagram.getAttribute("id") ?? "") !== expected.id) {
                push("diagram.id.mismatch", `第 ${index + 1} 页 id 应为「${expected.id}」，实际「${diagram.getAttribute("id") ?? ""}」`);
            }
            if (expected.name !== undefined && (diagram.getAttribute("name") ?? "") !== expected.name) {
                push("diagram.name.mismatch", `第 ${index + 1} 页 name 应为「${expected.name}」，实际「${diagram.getAttribute("name") ?? ""}」`);
            }
        });
    } else if (diagrams.length === 0) {
        push("diagram.count", "至少需要 1 个 <diagram>");
    }

    const seenDiagramIds = new Set<string>();
    diagrams.forEach((diagram, pageIndex) => {
        const label = `第 ${pageIndex + 1} 页`;
        const diagramId = diagram.getAttribute("id") ?? "";
        if (diagramId === "") {
            push("diagram.id", `${label}缺少 diagram id`);
        } else if (seenDiagramIds.has(diagramId)) {
            push("diagram.id.duplicate", `${label} diagram id 重复：${diagramId}`);
        } else {
            seenDiagramIds.add(diagramId);
        }
        if ((diagram.getAttribute("name") ?? "").trim() === "") {
            push("diagram.name", `${label}缺少 diagram name`);
        }
        validateDiagram(diagram, label, push);
    });
    return issues;
}

function validateDiagram(diagram: Element, label: string, push: (code: string, message: string) => void): void {
    const models = Array.from(diagram.children).filter((child) => tagOf(child) === "mxGraphModel");
    if (models.length !== 1) {
        push("model.missing", `${label}：<diagram> 下必须有 1 个 <mxGraphModel>`);
        return;
    }
    const model = models[0];
    const pageWidth = Number(model.getAttribute("pageWidth"));
    const pageHeight = Number(model.getAttribute("pageHeight"));
    if (!Number.isFinite(pageWidth) || pageWidth <= 0 || !Number.isFinite(pageHeight) || pageHeight <= 0) {
        push("page.size", `${label}：pageWidth / pageHeight 无效`);
        return;
    }
    const roots = Array.from(model.children).filter((child) => tagOf(child) === "root");
    if (roots.length !== 1) {
        push("root.missing", `${label}：<mxGraphModel> 下必须有 1 个 <root>`);
        return;
    }
    const cells = Array.from(roots[0].children).filter((child) => tagOf(child) === "mxCell");

    // ---- ids ----
    const byId = new Map<string, Element>();
    for (const cell of cells) {
        const id = cell.getAttribute("id") ?? "";
        if (id === "") {
            push("cell.id.missing", `${label}：存在缺少 id 的 mxCell`);
            continue;
        }
        if (byId.has(id)) {
            push("cell.id.duplicate", `${label}：cell id 重复：${id}`);
            continue;
        }
        byId.set(id, cell);
    }
    if (!byId.has("0")) {
        push("root.missing", `${label}：缺少根 cell 0`);
    }
    if (!byId.has("1")) {
        push("root.missing", `${label}：缺少根 cell 1`);
    }

    // ---- parent references ----
    for (const [id, cell] of byId) {
        if (id === "0") {
            continue;
        }
        const parent = cell.getAttribute("parent") ?? "";
        if (parent === "" || !byId.has(parent)) {
            push("cell.parent.missing", `${label}：cell ${id} 的 parent「${parent}」不存在`);
        }
        if (id === "1" && parent !== "0") {
            push("root.parent", `${label}：根 cell 1 的 parent 必须是 0`);
        }
        if (parent === id) {
            push("cell.parent.self", `${label}：cell ${id} 的 parent 不能是自身`);
        }
    }

    // ---- vertex geometry + absolute coordinates ----
    const absBox = new Map<string, { x: number; y: number; w: number; h: number }>();
    const geometryOf = (cell: Element): Element | null => Array.from(cell.children).find((child) => tagOf(child) === "mxGeometry") ?? null;
    const resolveAbs = (id: string, stack: Set<string>): { x: number; y: number; w: number; h: number } | null => {
        const existing = absBox.get(id);
        if (existing) {
            return existing;
        }
        const cell = byId.get(id);
        if (!cell) {
            return null;
        }
        const geometry = geometryOf(cell);
        if (!geometry) {
            return null;
        }
        const x = Number(geometry.getAttribute("x") ?? "0");
        const y = Number(geometry.getAttribute("y") ?? "0");
        const w = Number(geometry.getAttribute("width") ?? "0");
        const h = Number(geometry.getAttribute("height") ?? "0");
        const parent = cell.getAttribute("parent") ?? "";
        if (parent === "" || parent === "0" || stack.has(id)) {
            return { x, y, w, h };
        }
        stack.add(id);
        const parentBox = resolveAbs(parent, stack);
        stack.delete(id);
        const origin = parentBox ? parentBox : { x: 0, y: 0 };
        const result = { x: origin.x + x, y: origin.y + y, w, h };
        absBox.set(id, result);
        return result;
    };

    for (const [id, cell] of byId) {
        if (id === "0" || id === "1") {
            continue;
        }
        const isVertex = cell.getAttribute("vertex") === "1";
        const isEdge = cell.getAttribute("edge") === "1";
        if (!isVertex && !isEdge) {
            continue;
        }
        const geometry = geometryOf(cell);
        if (!geometry) {
            push("cell.geometry.missing", `${label}：cell ${id} 缺少 mxGeometry`);
            continue;
        }
        if (isEdge) {
            const source = cell.getAttribute("source") ?? "";
            const target = cell.getAttribute("target") ?? "";
            if (source !== "" && !byId.has(source)) {
                push("edge.source.missing", `${label}：边 ${id} 的 source「${source}」不存在`);
            }
            if (target !== "" && !byId.has(target)) {
                push("edge.target.missing", `${label}：边 ${id} 的 target「${target}」不存在`);
            }
            continue;
        }
        for (const attr of ["x", "y", "width", "height"] as const) {
            const raw = geometry.getAttribute(attr);
            if (attr === "x" || attr === "y") {
                if (raw !== null && !isFiniteNumber(raw)) {
                    push("vertex.geometry.invalid", `${label}：cell ${id} 的 ${attr} 不是数字`);
                }
            } else if (!isFiniteNumber(raw) || Number(raw) < 0) {
                push("vertex.geometry.invalid", `${label}：cell ${id} 的 ${attr} 无效`);
            }
        }
        const box = resolveAbs(id, new Set());
        if (!box) {
            continue;
        }
        const eps = 0.05;
        if (box.x < -eps || box.y < -eps || box.x + box.w > pageWidth + eps || box.y + box.h > pageHeight + eps) {
            push("vertex.outOfPage", `${label}：顶点 ${id} 超出页面范围（${box.x}, ${box.y}, ${box.w}×${box.h}）`);
        }
    }
}
