/**
 * Structural validator for generated .drawio files (technical plan v1.5 §6.1).
 * Uses DOMParser (jsdom in tests, the renderer in the app).
 */

export interface XmlIssue {
    code: string;
    message: string;
}

const PAGE_IDS = ["context-map", "domain-model"];

function tagName(element: Element): string {
    return element.tagName;
}

function childrenByTag(element: Element, name: string): Element[] {
    return Array.from(element.children).filter((child) => tagName(child) === name);
}

function isFiniteNumber(value: string | null): boolean {
    if (value === null || value.trim() === "") {
        return false;
    }
    return Number.isFinite(Number(value));
}

export function validateDrawioXml(xml: string): XmlIssue[] {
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
    const parserError = document.querySelector("parsererror");
    if (parserError) {
        push("xml.parse", `XML 解析失败：${(parserError.textContent ?? "").slice(0, 200)}`);
        return issues;
    }

    const root = document.documentElement;
    if (root === null || tagName(root) !== "mxfile") {
        push("mxfile.missing", "根元素必须是 <mxfile>");
        return issues;
    }
    if ((root.getAttribute("modified") ?? "").trim() === "") {
        push("mxfile.modified", "mxfile 缺少 modified 时间戳");
    }

    const diagrams = childrenByTag(root, "diagram");
    if (diagrams.length < 1 || diagrams.length > 2) {
        push("diagram.count", `页数必须在 1–2 之间，实际 ${diagrams.length}`);
    }

    const pageIds = new Set<string>();
    for (const diagram of diagrams) {
        const pageId = diagram.getAttribute("id") ?? "";
        const pageName = diagram.getAttribute("name") ?? "";
        if (!PAGE_IDS.includes(pageId)) {
            push("diagram.id", `未知页面 id：${pageId || "(空)"}`);
        }
        if (pageIds.has(pageId)) {
            push("diagram.duplicate", `页面 id 重复：${pageId}`);
        }
        pageIds.add(pageId);
        if (pageName.trim() === "") {
            push("diagram.name", `页面 ${pageId} 缺少页名`);
        }
        const graphModels = childrenByTag(diagram, "mxGraphModel");
        if (graphModels.length !== 1) {
            push("graphmodel.count", `页面 ${pageId} 必须包含恰好一个 <mxGraphModel>`);
            continue;
        }
        const graphModel = graphModels[0];
        const pageWidth = graphModel.getAttribute("pageWidth");
        const pageHeight = graphModel.getAttribute("pageHeight");
        if (!isFiniteNumber(pageWidth) || Number(pageWidth) <= 0) {
            push("graphmodel.pageWidth", `页面 ${pageId} 的 pageWidth 无效`);
        }
        if (!isFiniteNumber(pageHeight) || Number(pageHeight) <= 0) {
            push("graphmodel.pageHeight", `页面 ${pageId} 的 pageHeight 无效`);
        }
        const roots = childrenByTag(graphModel, "root");
        if (roots.length !== 1) {
            push("root.count", `页面 ${pageId} 必须包含恰好一个 <root>`);
            continue;
        }
        validateRoot(roots[0], pageId, push);
    }
    return issues;
}

function validateRoot(root: Element, pageId: string, push: (code: string, message: string) => void): void {
    const cells = childrenByTag(root, "mxCell");
    const ids = new Set<string>();
    const parentOf = new Map<string, string>();
    const vertices = new Map<string, Element>();
    const edges: Element[] = [];

    for (const cell of cells) {
        const id = cell.getAttribute("id") ?? "";
        if (id === "") {
            push("cell.id", `页面 ${pageId} 存在缺少 id 的 cell`);
            continue;
        }
        if (ids.has(id)) {
            push("cell.duplicateId", `页面 ${pageId} 的 cell id 重复：${id}`);
        }
        ids.add(id);
        const parent = cell.getAttribute("parent");
        if (parent !== null) {
            parentOf.set(id, parent);
        }
        if (cell.getAttribute("vertex") === "1") {
            vertices.set(id, cell);
        } else if (cell.getAttribute("edge") === "1") {
            edges.push(cell);
        }
    }

    if (!ids.has("0")) {
        push("root.zero", `页面 ${pageId} 缺少根 cell id="0"`);
    }
    const layer = cells.find((cell) => cell.getAttribute("id") === "1");
    if (!layer || layer.getAttribute("parent") !== "0") {
        push("root.one", `页面 ${pageId} 缺少图层 cell id="1" parent="0"`);
    }

    // Parent references and cycle freedom.
    for (const [id, parent] of parentOf) {
        if (!ids.has(parent)) {
            push("cell.parentMissing", `页面 ${pageId} 的 cell ${id} 引用了不存在的 parent ${parent}`);
        }
    }
    for (const id of ids) {
        const seen = new Set<string>([id]);
        let current = parentOf.get(id);
        while (current !== undefined) {
            if (seen.has(current)) {
                push("cell.parentCycle", `页面 ${pageId} 的 parent 链出现环：${id}`);
                break;
            }
            seen.add(current);
            current = parentOf.get(current);
        }
        if (id !== "0" && id !== "1" && !seen.has("1")) {
            push("cell.parentChain", `页面 ${pageId} 的 cell ${id} 未连接到默认图层 1`);
        }
    }

    // Containment hierarchy: band → agg card → child rows.
    for (const id of ids) {
        const parent = parentOf.get(id);
        if (id.startsWith("band-") && parent !== undefined && parent !== "1" && !id.endsWith("-type")) {
            push("hierarchy.band", `band cell ${id} 必须位于 parent="1"，实际 ${parent}`);
        }
        if (id.startsWith("agg-") && !id.endsWith("-root") && !/-e-|-vo-|-repo$/.test(id) && parent !== undefined && !parent.startsWith("band-")) {
            push("hierarchy.agg", `聚合卡片 ${id} 必须位于 band 容器内，实际 parent=${parent}`);
        }
        if (id.startsWith("ev-") && parent !== undefined && !parent.startsWith("band-")) {
            push("hierarchy.event", `领域事件 ${id} 必须位于 band 容器内，实际 parent=${parent}`);
        }
        if (id.startsWith("svc-") && parent !== undefined && !parent.startsWith("band-")) {
            push("hierarchy.service", `领域服务 ${id} 必须位于 band 容器内，实际 parent=${parent}`);
        }
        if (parent !== undefined && (id.startsWith("edge-") || id.startsWith("ref-")) && parent !== "1" && !parent.startsWith("band-")) {
            push("hierarchy.edge", `边 ${id} 的 parent 非法：${parent}`);
        }
    }

    // Vertex geometry.
    for (const [id, cell] of vertices) {
        const geometries = childrenByTag(cell, "mxGeometry");
        if (geometries.length !== 1) {
            push("geometry.missing", `页面 ${pageId} 的顶点 ${id} 缺少 mxGeometry`);
            continue;
        }
        const geometry = geometries[0];
        if (geometry.getAttribute("as") !== "geometry") {
            push("geometry.as", `页面 ${pageId} 的顶点 ${id} 的 mxGeometry 缺少 as="geometry"`);
        }
        for (const attr of ["x", "y", "width", "height"]) {
            if (!isFiniteNumber(geometry.getAttribute(attr))) {
                push("geometry.value", `页面 ${pageId} 的顶点 ${id} 的 ${attr} 无效`);
            }
        }
        const width = Number(geometry.getAttribute("width"));
        const height = Number(geometry.getAttribute("height"));
        if (width <= 0 || height <= 0) {
            push("geometry.size", `页面 ${pageId} 的顶点 ${id} 宽高必须为正数`);
        }
    }

    // Edges: endpoints must exist; legend lines use explicit points.
    for (const cell of edges) {
        const id = cell.getAttribute("id") ?? "";
        const source = cell.getAttribute("source");
        const target = cell.getAttribute("target");
        const geometries = childrenByTag(cell, "mxGeometry");
        if (geometries.length !== 1) {
            push("edge.geometry", `边 ${id} 缺少 mxGeometry`);
            continue;
        }
        const geometry = geometries[0];
        if (geometry.getAttribute("relative") !== "1") {
            push("edge.relative", `边 ${id} 的 mxGeometry 必须 relative="1"`);
        }
        if (source !== null || target !== null) {
            if (source === null || !ids.has(source)) {
                push("edge.source", `边 ${id} 的 source 不存在：${source ?? "(空)"}`);
            }
            if (target === null || !ids.has(target)) {
                push("edge.target", `边 ${id} 的 target 不存在：${target ?? "(空)"}`);
            }
        } else {
            const sourcePoints = childrenByTag(geometry, "mxPoint").filter(
                (point) => point.getAttribute("as") === "sourcePoint"
            );
            const targetPoints = childrenByTag(geometry, "mxPoint").filter(
                (point) => point.getAttribute("as") === "targetPoint"
            );
            if (sourcePoints.length !== 1 || targetPoints.length !== 1) {
                push("edge.points", `边 ${id} 既没有 source/target，也没有 sourcePoint/targetPoint`);
            }
        }
    }
}

/** Throws with the joined issue list when the document is structurally invalid. */
export function assertValidDrawioXml(xml: string): void {
    const issues = validateDrawioXml(xml);
    if (issues.length > 0) {
        throw new Error(`Invalid .drawio XML: ${issues.map((issue) => `${issue.code}: ${issue.message}`).join("; ")}`);
    }
}
