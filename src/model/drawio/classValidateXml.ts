/**
 * Structural validator for generated UML class diagram .drawio files
 * (technical baseline #15 §4.2): well-formedness, single <diagram>, unique
 * cell ids, complete parent/source/target references, and all vertices
 * (after accumulating nested relative coordinates) inside the page bounds.
 */

export interface XmlIssue {
    code: string;
    message: string;
}

function isFiniteNumber(value: string | null): boolean {
    return value !== null && value.trim() !== "" && Number.isFinite(Number(value));
}

function tagOf(element: Element): string {
    return element.tagName;
}

export function validateClassXml(xml: string): XmlIssue[] {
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
    if (diagrams.length !== 1) {
        push("diagram.count", `<diagram> 必须恰好 1 个，实际 ${diagrams.length}`);
        return issues;
    }
    const diagram = diagrams[0];
    if ((diagram.getAttribute("id") ?? "") === "") {
        push("diagram.id", "diagram 缺少 id");
    }
    if ((diagram.getAttribute("name") ?? "").trim() === "") {
        push("diagram.name", "diagram 缺少 name");
    }
    const models = Array.from(diagram.children).filter((child) => tagOf(child) === "mxGraphModel");
    if (models.length !== 1) {
        push("model.missing", "<diagram> 下必须有 1 个 <mxGraphModel>");
        return issues;
    }
    const model = models[0];
    const pageWidth = Number(model.getAttribute("pageWidth"));
    const pageHeight = Number(model.getAttribute("pageHeight"));
    if (!Number.isFinite(pageWidth) || pageWidth <= 0 || !Number.isFinite(pageHeight) || pageHeight <= 0) {
        push("page.size", "pageWidth / pageHeight 无效");
        return issues;
    }
    const roots = Array.from(model.children).filter((child) => tagOf(child) === "root");
    if (roots.length !== 1) {
        push("root.missing", "<mxGraphModel> 下必须有 1 个 <root>");
        return issues;
    }
    const cells = Array.from(roots[0].children).filter((child) => tagOf(child) === "mxCell");

    // ---- ids ----
    const byId = new Map<string, Element>();
    for (const cell of cells) {
        const id = cell.getAttribute("id") ?? "";
        if (id === "") {
            push("cell.id.missing", "存在缺少 id 的 mxCell");
            continue;
        }
        if (byId.has(id)) {
            push("cell.id.duplicate", `cell id 重复：${id}`);
            continue;
        }
        byId.set(id, cell);
    }
    if (!byId.has("0")) {
        push("root.missing", "缺少根 cell 0");
    }
    if (!byId.has("1")) {
        push("root.missing", "缺少根 cell 1");
    }

    // ---- parent references ----
    for (const [id, cell] of byId) {
        if (id === "0") {
            continue;
        }
        const parent = cell.getAttribute("parent") ?? "";
        if (parent === "" || !byId.has(parent)) {
            push("cell.parent.missing", `cell ${id} 的 parent「${parent}」不存在`);
        }
        if (id === "1" && parent !== "0") {
            push("root.parent", "根 cell 1 的 parent 必须是 0");
        }
        if (parent === id) {
            push("cell.parent.self", `cell ${id} 的 parent 不能是自身`);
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
            push("cell.geometry.missing", `cell ${id} 缺少 mxGeometry`);
            continue;
        }
        if (isEdge) {
            const source = cell.getAttribute("source") ?? "";
            const target = cell.getAttribute("target") ?? "";
            if (source !== "" && !byId.has(source)) {
                push("edge.source.missing", `边 ${id} 的 source「${source}」不存在`);
            }
            if (target !== "" && !byId.has(target)) {
                push("edge.target.missing", `边 ${id} 的 target「${target}」不存在`);
            }
            if (source === "" && target === "") {
                // v0.2.0 §10.8: free-endpoint edge (rel-assoc-{edgeId}) — allowed without source / target,
                // but it must carry numeric sourcePoint and targetPoint children.
                const freePoints = Array.from(geometry.children).filter((child) => tagOf(child) === "mxPoint");
                for (const role of ["sourcePoint", "targetPoint"] as const) {
                    const point = freePoints.find((child) => child.getAttribute("as") === role);
                    if (!point) {
                        push("edge.endpoint.missing", `边 ${id} 缺少 source / target 或 ${role}`);
                    } else if (!isFiniteNumber(point.getAttribute("x")) || !isFiniteNumber(point.getAttribute("y"))) {
                        push("edge.point.invalid", `边 ${id} 的 ${role} 坐标无效`);
                    }
                }
            }
            const pointsArray = Array.from(geometry.children).find((child) => tagOf(child) === "Array");
            if (pointsArray) {
                for (const point of Array.from(pointsArray.children)) {
                    if (tagOf(point) !== "mxPoint") {
                        continue;
                    }
                    if (!isFiniteNumber(point.getAttribute("x")) || !isFiniteNumber(point.getAttribute("y"))) {
                        push("edge.point.invalid", `边 ${id} 的拐点坐标无效`);
                    }
                }
            }
            continue;
        }
        for (const attr of ["x", "y", "width", "height"] as const) {
            const raw = geometry.getAttribute(attr);
            if (attr === "x" || attr === "y") {
                if (raw !== null && !isFiniteNumber(raw)) {
                    push("vertex.geometry.invalid", `cell ${id} 的 ${attr} 不是数字`);
                }
            } else if (!isFiniteNumber(raw) || Number(raw) < 0) {
                push("vertex.geometry.invalid", `cell ${id} 的 ${attr} 无效`);
            }
        }
        const box = resolveAbs(id, new Set());
        if (!box) {
            continue;
        }
        const eps = 0.05;
        if (box.x < -eps || box.y < -eps || box.x + box.w > pageWidth + eps || box.y + box.h > pageHeight + eps) {
            push("vertex.outOfPage", `顶点 ${id} 超出页面范围（${box.x}, ${box.y}, ${box.w}×${box.h}）`);
        }
    }

    return issues;
}
