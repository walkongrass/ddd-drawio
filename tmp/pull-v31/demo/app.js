/* UML 类图建模 · 可点 HTML Demo（参考 Astah UML 类图）
 * 纯前端单页：package（可嵌套）/ class / interface + 属性 / 方法 + 6 种类图关系；
 * 实时 SVG 类图预览；真实生成并使用 .drawio（非压缩 mxGraph XML）。
 * 无依赖、无构建；数据存 localStorage（仅 demo）。
 */
(function () {
  "use strict";

  // ============================================================
  // 常量
  // ============================================================
  const LEGACY_STORAGE_KEY = "siyuan-uml-class-demo-v1"; // v6 及以前：单模型（v7 首次加载时迁移为第一个工程，旧数据保留为备份、不改写）
  const STORAGE_KEY = "siyuan-uml-ddd-demo-v7"; // v7：多工程 { v, activeId, projects: [{ id, createdAt, updatedAt, model }] }
  const FONT = '-apple-system, "Segoe UI", "Microsoft YaHei", "PingFang SC", system-ui, sans-serif';

  const EDGE_DEFS = {
    inheritance: {
      short: "继承", label: "继承（泛化）— 实线 + 空心三角",
      desc: "子类 → 父类：实线，指向父类一端为空心三角。只能从类指向类。",
      from: ["class"], to: ["class"]
    },
    realization: {
      short: "实现", label: "实现（接口）— 虚线 + 空心三角",
      desc: "实现类 → 接口：虚线，指向接口一端为空心三角。只能从类指向接口。",
      from: ["class"], to: ["interface"]
    },
    association: {
      short: "关联", label: "关联 — 实线",
      desc: "两个类/接口之间的结构关系：实线，可填标签与两端多重度。",
      from: ["class", "interface"], to: ["class", "interface"]
    },
    directedAssociation: {
      short: "有向关联", label: "有向关联 — 实线 + 箭头",
      desc: "源 → 目标：实线，指向目标一端为开放箭头；可填标签与两端多重度。类/接口之间均可。",
      from: ["class", "interface"], to: ["class", "interface"]
    },
    aggregation: {
      short: "聚合", label: "聚合 — 实线 + 空心菱形",
      desc: "整体 → 部分：实线，整体一端为空心菱形。只能从类指向类。",
      from: ["class"], to: ["class"]
    },
    composition: {
      short: "组合", label: "组合 — 实线 + 实心菱形",
      desc: "强整体 → 部分：实线，整体一端为实心菱形。只能从类指向类。",
      from: ["class"], to: ["class"]
    },
    dependency: {
      short: "依赖", label: "依赖 — 虚线 + 箭头",
      desc: "使用方 → 被依赖方：虚线，开放箭头。类/接口之间均可。",
      from: ["class", "interface"], to: ["class", "interface"]
    }
  };
  const EDGE_ORDER = ["inheritance", "realization", "association", "directedAssociation", "aggregation", "composition", "dependency"];

  // 多重度常用值（下拉预设；输入框始终支持手填任意值）
  const MULT_OPTIONS = [
    { value: "", desc: "不标注" },
    { value: "1", desc: "恰好 1 个" },
    { value: "0..1", desc: "0 或 1 个（可选）" },
    { value: "0..*", desc: "0 到多个" },
    { value: "1..*", desc: "1 到多个（至少 1 个）" },
    { value: "*", desc: "多个（同 0..*）" }
  ];
  const MULT_FIELDS = ["fromMult", "toMult"];
  const MULT_LABELS = { fromMult: "起点多重度", toMult: "终点多重度" };

  // ============================================================
  // 画布缩放（v4）：纯视图状态，不写入模型、不影响导出
  // ============================================================
  const ZOOM_MIN = 0.25, ZOOM_MAX = 4;
  const ZOOM_PRESETS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];
  function clampZoom(z) { return Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z)); }
  function roundZoom5(z) { return clampZoom(Math.round(z * 20) / 20); }

  const COLORS = {
    classFill: "#dae8fc", classStroke: "#6c8ebf", classDark: "#2a5687",
    ifaceFill: "#d5e8d4", ifaceStroke: "#82b366", ifaceDark: "#2f5d27",
    pkgTab: "#fff2cc", pkgLine: "#c9b25c", pkgText: "#7c5a12",
    ink: "#1f2328", edge: "#475569", accent: "#2563eb", ghostBad: "#dc2626"
  };

  const L = {
    NODE_GAP: 30, PKG_GAP: 22, PKG_INNER_GAP: 16, ROOT_GAP: 26,
    ROOT_ROW_MAX: 1120, PKG_ROW_MAX: 760,
    PKG_PAD: 16, PKG_TAB_H: 24, PKG_PAD_TOP: 10, MIN_PKG_W: 172, MARGIN: 28
  };
  const N = {
    PAD_X: 12, MIN_W: 152, MAX_W: 340, ROW_H: 18, EMPTY_H: 14,
    HDR_CLASS: 30, HDR_IFACE: 44, NAME_FS: 13.5, MEM_FS: 11.5, IFACE_FS: 10.5
  };
  // v16（0.3.0 备注 · #56）：备注标签几何与上限（对齐 #57 技术方案 NOTE_GEOM / LIMITS.noteText / MAX_NOTES）
  const NOTE = {
    FS: 11.5, LINE_H: 16, PAD_X: 8, PAD_Y: 6, MAX_TEXT_W: 200, MIN_W: 56,
    GAP: 24,        // 连线备注：标签近边距折线中点的初始距离；类 / 包备注：距顶层容器右 / 左缘的间隙
    DROP_GAP: 16,   // 类 / 包备注：距顶层容器下缘的间隙
    CLEAR: 8,       // 冲突判定外扩间隙（同关联类锚定）
    NUDGE: 8,       // 冲突时每次避让步长
    TRIES: 300      // 单个候选最多避让次数
  };
  const NOTE_MAX = 200;        // 单条备注最多字符数（码点）
  const NOTE_MAX_COUNT = 100;  // 每个工程最多备注条数
  const NOTE_DEFAULT_TEXT = "新备注";
  const NOTE_CLAMP = 50000;    // Demo 原型坐标保护（同 layout 其它覆盖；正式插件 ±100000）
  const NOTE_COLORS = { fill: "#f5f0ff", stroke: "#9c85d6", text: "#4a3a7a", link: "#9c85d6", sel: "#2563eb" };

  // ============================================================
  // 工具
  // ============================================================
  const $ = (id) => document.getElementById(id);
  function esc(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function escAttr(s) { return esc(s); }
  let idSeq = 0;
  function uid(prefix) {
    idSeq += 1;
    return prefix + "-" + Date.now().toString(36) + idSeq.toString(36) + Math.floor(Math.random() * 1296).toString(36);
  }
  const measCanvas = document.createElement("canvas").getContext("2d");
  function textW(text, size, weight) {
    measCanvas.font = (weight || "400") + " " + size + "px " + FONT;
    return measCanvas.measureText(String(text == null ? "" : text)).width;
  }
  function fitText(text, size, maxW, weight) {
    const s = String(text == null ? "" : text);
    if (textW(s, size, weight) <= maxW) return s;
    let lo = 0, hi = s.length;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (textW(s.slice(0, mid) + "…", size, weight) <= maxW) lo = mid; else hi = mid - 1;
    }
    return lo > 0 ? s.slice(0, lo) + "…" : "…";
  }
  const clone = (o) => JSON.parse(JSON.stringify(o));

  // ============================================================
  // 模型
  // ============================================================
  let model = null;
  let sel = null; // { type: "node" | "pkg" | "edge", id } | null
  let els = {};
  let layoutInfo = null;
  let drag = null;
  let confirmCb = null;
  let exportState = null;
  let toastTimer = null;
  const ui = { relBox: false, multOpen: null, zoom: 1 }; // multOpen: "fromMult" | "toMult" | null；zoom: 视图缩放（不写入模型，刷新回 100%）
  let store = null; // v7：多工程存储 { v, activeId, projects: [{ id, createdAt, updatedAt, model }] }
  const projUi = { open: false, renamingId: null };
  let createMenu = null; // v7：双击创建菜单 { clientX, clientY, vx, vy, pkgId } | null
  let linkSourceId = null; // v7：正在拖拽连线的源节点（＋ 把手保持显示）
  let renameUi = null; // v7（#45）：画布内联改名 { type: "node"|"pkg", id, original, wrap, input, err } | null
  let lastNameDown = { t: 0, x: 0, y: 0, key: "" }; // v7（#45）：画布内联改名双击判定
  let memberUi = null; // v15（#43）：画布上直接加属性 / 方法 { nodeId, list, wrap, input, placeholderOpen } | null
  let lastMemberDown = { t: 0, x: 0, y: 0, key: "" }; // v15（#43）：属性 / 方法分区双击判定
  let noteEditUi = null; // v16（0.3.0 备注）：画布双击备注标签内联编辑 { noteId, original, wrap, input, err } | null
  let lastNoteDown = { t: 0, x: 0, y: 0, key: "" }; // v16：备注标签双击判定
  // v17（Demo v9）：画布全屏（页内）+ ＋ 把手悬停宽限 / 命中增强
  const fsUi = { on: false }; // 画布全屏状态：仅运行时、不持久化（刷新 / 切换工程回普通态）
  const LNK = { HIDE_MS: 400, SHOW_MS: 90, VIS_R: 8.5, HIT_R: 12 }; // 延迟隐藏 400ms；hover-intent 90ms；可见圆 / 透明热区屏幕半径 px（÷ zoom → 屏幕恒定）
  const lnkUi = { visibleId: null, targetId: null, showTimer: 0, hideTimer: 0, pinnedId: null, lastPt: null };
  // v18（Demo v10 · 0.4.0 §14）：关系连线自由拖动（手动走线）
  const ROUTE_MAX = 32; // 每条关系手动折点上限（超出截断，达上限后拖首 / 末段改为移动相邻折点）
  const ROUTE_CLAMP = 50000; // Demo 坐标保护（同 NOTE_CLAMP；正式插件 ±100000）
  const ROUTE_R = { VIS: 4, HIT: 10 }; // 折点手柄：可见圆 / 透明热区半径（屏幕 px，÷ zoom 屏幕恒定）
  const ROUTE_THRESH = 5; // 点选 vs 拖动改线：位移阈值（屏幕 px）
  const EDGE_HALO_W = 14; // 关系线透明热区宽度（屏幕 px；zoom < 1 时 14 ÷ zoom 世界 px，低倍下仍 ≥ 14px 屏幕热区）
  let lastRouteDown = { t: 0, x: 0, y: 0, key: "" }; // v18：折点手柄双击删除判定
  // v20（Demo v12 · 0.6.0 §18）：双击关系连线 → 切换关系类型选择器（固定定位在双击点旁；只列端点合法类型）
  let kindPick = null; // { edgeId, x, y } | null（x, y = 双击点 client 坐标）
  let lastEdgeDown = { t: 0, x: 0, y: 0, key: "" }; // 关系线双击判定（两次 pointerdown 同关系 <450ms 且 <6px）
  // v20（Demo v12 · 0.6.0 §19）：左树折叠 / 展开（纯视图状态，不持久化；切换 / 新建 / 复制 / 删除工程与加载示例时清空）
  const UNASSIGNED_GROUP = "group:__unassigned__";
  const treeUi = { collapsed: new Set() }; // 折叠的包："pkg:<id>"；「未分包」分组："group:__unassigned__"
  let lastSelAncKey = ""; // 「选中揭示」：上一次已揭示的祖先链签名（无关编辑不反复展开用户手动折叠的包）
  let lastTreeRowClick = { t: 0, key: "" }; // 左树整行双击（两次 click 同行 <450ms）= 折叠 / 展开
  // v19（Demo v11 · 0.5.0 §15 / §16 / §17）：快捷键删除 / 非全屏左右栏隐藏 / 图形防重叠自动避让
  const paneUi = { left: true, right: true }; // §16：非全屏模式左右栏是否显示（纯视图状态，不持久化；刷新 / 切换工程回两侧都显示）
  const AVOID_GAP = 8;      // §17：任意两个图形（类 / 接口框、包框）之间的最小间隙（px）——两框间距 ≥ 8px 即合法（矩形判定式见 rectsConflict；等价于两框各外扩 4px 后不相交，或单框外扩 8px 后不相交；同 v7 CREATE_GAP / 关联类锚定 8px）
  const AVOID_STEP = 8;     // §17：就近避让搜索栅格步长（px；同 v7 CREATE_STEP）
  const AVOID_RINGS = 320;  // §17：就近避让最多搜索 320 环（2560px；同 v7 CREATE_RINGS）
  const AVOID_MAX_MOVES = 80; // §17：单次避让最多挪动步数（防病态循环）

  const pkgs = () => model.packages || [];
  const nodes = () => model.nodes || [];
  const edges = () => model.edges || [];
  const notes = () => model.notes || [];
  const pkgById = (id) => pkgs().find((p) => p.id === id) || null;
  const nodeById = (id) => nodes().find((n) => n.id === id) || null;
  const edgeById = (id) => edges().find((e) => e.id === id) || null;
  const noteById = (id) => notes().find((x) => x.id === id) || null;
  const kindZh = (n) => (n.kind === "interface" ? "接口" : "类");
  const nodeLabel = (n) => (n && (n.name || "").trim()) || (n ? "未命名" + kindZh(n) : "?");
  const NOTE_TARGET_KINDS = ["classifier", "package", "relation"];
  function noteTargetExists(nt) {
    if (!nt) return false;
    if (nt.targetKind === "classifier") return !!nodeById(nt.targetId);
    if (nt.targetKind === "package") return !!pkgById(nt.targetId);
    if (nt.targetKind === "relation") return !!edgeById(nt.targetId);
    return false;
  }
  function notesOfTarget(kind, id) { return notes().filter((nt) => nt.targetKind === kind && nt.targetId === id); }
  // 备注正文规整：\r\n? → \n；逐行去行尾空白；整体 trim；按码点截断 ≤ NOTE_MAX
  function normalizeNoteText(v) {
    let s = String(v == null ? "" : v).replace(/\r\n?/g, "\n");
    s = s.split("\n").map((l) => l.replace(/[ \t]+$/g, "")).join("\n").trim();
    const chars = Array.from(s);
    if (chars.length > NOTE_MAX) s = chars.slice(0, NOTE_MAX).join("");
    return s;
  }
  // 备注标签尺寸（与导出共用；预换行结果 noteLines 存进布局）
  function noteMetrics(text) {
    const lines = wrapNoteLines(text);
    const lineW = lines.length ? Math.max(...lines.map((l) => textW(l, NOTE.FS, "400"))) : 0;
    const w = Math.round(Math.max(NOTE.MIN_W, Math.min(NOTE.MAX_TEXT_W, lineW) + 2 * NOTE.PAD_X + 6));
    const h = Math.max(1, lines.length) * NOTE.LINE_H + 2 * NOTE.PAD_Y;
    return { lines, w, h };
  }
  // 预换行：显式换行保留；CJK 逐字断行、拉丁按词断行；超长词逐字硬断；宽度上限 NOTE.MAX_TEXT_W
  function wrapNoteLines(text) {
    const src = String(text == null ? "" : text).replace(/\r\n?/g, "\n");
    const out = [];
    const isCjk = (ch) => { const cp = ch.codePointAt(0); return (cp >= 0x2E80 && cp <= 0x9FFF) || (cp >= 0xF900 && cp <= 0xFAFF) || (cp >= 0xFF00 && cp <= 0xFFEF) || (cp >= 0x3000 && cp <= 0x303F); };
    const tokensOf = (para) => {
      const toks = []; let buf = "";
      for (const ch of Array.from(para)) {
        if (/\s/.test(ch)) { if (buf) { toks.push(buf); buf = ""; } toks.push(" "); }
        else if (isCjk(ch)) { if (buf) { toks.push(buf); buf = ""; } toks.push(ch); }
        else { buf += ch; }
      }
      if (buf) toks.push(buf);
      return toks;
    };
    const hardSplit = (tok) => { // 超过整行宽度的长词逐字硬断
      const parts = []; let cur = "";
      for (const ch of Array.from(tok)) {
        if (cur && textW(cur + ch, NOTE.FS, "400") > NOTE.MAX_TEXT_W) { parts.push(cur); cur = ch; } else cur += ch;
      }
      if (cur) parts.push(cur);
      return parts;
    };
    for (const para of src.split("\n")) {
      const toks = tokensOf(para);
      if (!toks.length) { out.push(""); continue; }
      let cur = "";
      let curW = 0;
      const push = () => { out.push(cur.replace(/\s+$/g, "")); cur = ""; curW = 0; };
      for (const tok of toks) {
        if (tok === " ") { if (cur && !/\s$/.test(cur)) { cur += " "; curW = textW(cur, NOTE.FS, "400"); } continue; }
        const tw = textW(tok, NOTE.FS, "400");
        if (cur && curW + tw > NOTE.MAX_TEXT_W) push();
        if (tw > NOTE.MAX_TEXT_W) {
          const parts = hardSplit(tok);
          for (let i = 0; i < parts.length; i++) {
            if (cur && textW(cur + parts[i], NOTE.FS, "400") > NOTE.MAX_TEXT_W) push();
            cur += parts[i]; curW = textW(cur, NOTE.FS, "400");
            if (i < parts.length - 1) push();
          }
        } else { cur += tok; curW = textW(cur, NOTE.FS, "400"); }
      }
      push();
    }
    if (!out.length) out.push("");
    return out;
  }

  function sampleModel() {
    return {
      name: "电商订单系统",
      packages: [
        { id: "pkg-order", name: "订单", parentId: null },
        { id: "pkg-product", name: "商品", parentId: null },
        { id: "pkg-pay", name: "支付", parentId: null }
      ],
      nodes: [
        { id: "n-order-item", kind: "class", packageId: "pkg-order", name: "订单行 OrderItem", isAbstract: false, attributes: ["- productId: UUID", "- quantity: int", "- unitPrice: Money"], methods: ["+ subtotal(): Money"] },
        { id: "n-order", kind: "class", packageId: "pkg-order", name: "订单 Order", isAbstract: false, attributes: ["- id: UUID", "- customerId: UUID", "- items: List<OrderItem>", "- status: OrderStatus"], methods: ["+ addItem(productId: UUID, qty: int): void", "+ total(): Money", "{static} + create(customerId: UUID): Order"] },
        { id: "n-product", kind: "class", packageId: "pkg-product", name: "商品 Product", isAbstract: false, attributes: ["- id: UUID", "- name: String", "- price: Money"], methods: ["+ isAvailable(): boolean"] },
        { id: "n-channel", kind: "interface", packageId: "pkg-pay", name: "支付渠道 PaymentChannel", isAbstract: false, attributes: [], methods: ["+ pay(orderId: UUID, amount: Money): PaymentResult", "+ refund(paymentId: UUID): boolean"] },
        { id: "n-card", kind: "class", packageId: "pkg-pay", name: "银行卡支付 CardPayment", isAbstract: false, attributes: ["- cardNo: String"], methods: ["+ pay(orderId: UUID, amount: Money): PaymentResult"] },
        { id: "n-alipay", kind: "class", packageId: "pkg-pay", name: "支付宝支付 AlipayPayment", isAbstract: false, attributes: ["- account: String"], methods: ["+ pay(orderId: UUID, amount: Money): PaymentResult"] }
      ],
      edges: [
        { id: "e-order-items", kind: "composition", from: "n-order", to: "n-order-item", label: "订单项", fromMult: "", toMult: "0..*" },
        { id: "e-item-product", kind: "association", from: "n-order-item", to: "n-product", label: "", fromMult: "", toMult: "1" },
        { id: "e-order-pay", kind: "dependency", from: "n-order", to: "n-channel", label: "发起支付", fromMult: "", toMult: "" },
        { id: "e-card-channel", kind: "realization", from: "n-card", to: "n-channel", label: "", fromMult: "", toMult: "" },
        { id: "e-alipay-channel", kind: "realization", from: "n-alipay", to: "n-channel", label: "", fromMult: "", toMult: "" }
      ],
      useCase: sampleUseCase()
    };
  }

  function normalizeModel(raw) {
    if (!raw || typeof raw !== "object") return null;
    const m = {
      name: typeof raw.name === "string" ? raw.name : "",
      packages: Array.isArray(raw.packages) ? raw.packages.filter((p) => p && p.id).map((p) => ({ id: String(p.id), name: String(p.name == null ? "" : p.name), parentId: p.parentId ? String(p.parentId) : null })) : [],
      nodes: Array.isArray(raw.nodes) ? raw.nodes.filter((n) => n && n.id).map((n) => ({
        id: String(n.id), kind: n.kind === "interface" ? "interface" : "class", packageId: n.packageId ? String(n.packageId) : null,
        name: String(n.name == null ? "" : n.name), isAbstract: !!n.isAbstract,
        attributes: Array.isArray(n.attributes) ? n.attributes.map(String) : [], methods: Array.isArray(n.methods) ? n.methods.map(String) : []
      })) : [],
      edges: Array.isArray(raw.edges) ? raw.edges.filter((e) => e && e.id).map((e) => ({
        id: String(e.id), kind: EDGE_DEFS[e.kind] ? e.kind : "association", from: String(e.from || ""), to: String(e.to || ""),
        label: String(e.label == null ? "" : e.label), fromMult: String(e.fromMult == null ? "" : e.fromMult), toMult: String(e.toMult == null ? "" : e.toMult),
        associationClassId: e.associationClassId ? String(e.associationClassId) : null // v7（#44）：关联类（第三个类 / 接口）
      })) : []
    };
    // 清理悬空引用
    const pkgIds = new Set(m.packages.map((p) => p.id));
    m.packages.forEach((p) => { if (p.parentId && !pkgIds.has(p.parentId)) p.parentId = null; });
    for (const p of m.packages) { // 去掉父子环
      const seen = new Set([p.id]); let cur = p.parentId; let guard = 0;
      while (cur && guard++ < 100) { if (seen.has(cur)) { p.parentId = null; break; } seen.add(cur); cur = (m.packages.find((x) => x.id === cur) || {}).parentId || null; }
    }
    const nodeIds = new Set(m.nodes.map((n) => n.id));
    m.nodes.forEach((n) => { if (n.packageId && !pkgIds.has(n.packageId)) n.packageId = null; });
    m.edges = m.edges.filter((e) => nodeIds.has(e.from) && nodeIds.has(e.to) && e.from !== e.to);
    // v7（#44）：关联类只能指向存在的第三个节点；一个节点同时至多作为一条关系的关联类
    const seenAssoc = new Set();
    for (const e of m.edges) {
      const aid = e.associationClassId;
      if (!aid || !nodeIds.has(aid) || aid === e.from || aid === e.to || seenAssoc.has(aid)) { e.associationClassId = null; continue; }
      seenAssoc.add(aid);
    }
    // v16（0.3.0 备注 · #57 数据模型）：Model.notes[]（顶层扁平数组；一条备注只挂 1 个目标；同一目标可多条）
    //   { id, text, targetKind: "classifier" | "package" | "relation", targetId }
    //   normalize：非法 targetKind / 目标不存在 / 重复 id / 空文本 / 仅空白 → 整条丢弃；文本按码点截断 ≤ NOTE_MAX
    const edgeIds = new Set(m.edges.map((e) => e.id));
    m.notes = [];
    if (Array.isArray(raw.notes)) {
      const seenNote = new Set();
      for (const it of raw.notes) {
        if (!it || typeof it !== "object") continue;
        const id = String(it.id == null ? "" : it.id);
        if (!id || seenNote.has(id)) continue;
        const tk = NOTE_TARGET_KINDS.includes(it.targetKind) ? it.targetKind : null;
        if (!tk) continue;
        const tid = String(it.targetId == null ? "" : it.targetId);
        const exists = tk === "classifier" ? nodeIds.has(tid) : tk === "package" ? pkgIds.has(tid) : edgeIds.has(tid);
        if (!exists) continue;
        const text = normalizeNoteText(it.text);
        if (!text) continue;
        seenNote.add(id);
        m.notes.push({ id, text, targetKind: tk, targetId: tid });
      }
    }
    // 布局覆盖（v4 包几何 / v6 节点几何）：{ packages: { [pkgId]: { x, y, w, h } }, classifiers: { [nodeId]: { x, y } } }
    // 包坐标相对父包有效框左上角（根包为世界坐标）；节点坐标相对所属包有效框左上角（未分包为世界坐标）
    // v16 新增 notes: { [noteId]: { x, y } } —— 备注标签手动位置（世界坐标，页归一化前）
    m.layout = { packages: {}, classifiers: {}, notes: {} };
    const rawL = raw.layout && typeof raw.layout === "object" ? raw.layout : {};
    if (rawL.notes && typeof rawL.notes === "object") {
      const noteIds = new Set(m.notes.map((x) => x.id));
      for (const [k, v] of Object.entries(rawL.notes)) {
        if (!noteIds.has(k) || !v || typeof v !== "object") continue;
        const num = (x) => typeof x === "number" && isFinite(x);
        if (!num(v.x) || !num(v.y)) continue;
        m.layout.notes[k] = { x: Math.round(Math.max(-NOTE_CLAMP, Math.min(NOTE_CLAMP, v.x))), y: Math.round(Math.max(-NOTE_CLAMP, Math.min(NOTE_CLAMP, v.y))) };
      }
    }
    if (rawL.classifiers && typeof rawL.classifiers === "object") {
      for (const [k, v] of Object.entries(rawL.classifiers)) {
        if (!nodeIds.has(k) || !v || typeof v !== "object") continue;
        const num = (x) => typeof x === "number" && isFinite(x);
        if (!num(v.x) || !num(v.y)) continue;
        const ov = { x: Math.round(Math.max(-50000, Math.min(50000, v.x))), y: Math.round(Math.max(-50000, Math.min(50000, v.y))) };
        // v15（③a 预案 a）：类 / 接口框可选手动宽高（缺省 = 自然尺寸；实际下限生效在布局 = 自然尺寸）
        if (num(v.w)) ov.w = Math.round(Math.max(1, Math.min(100000, v.w)));
        if (num(v.h)) ov.h = Math.round(Math.max(1, Math.min(100000, v.h)));
        m.layout.classifiers[k] = ov;
      }
    }
    if (rawL.packages && typeof rawL.packages === "object") {
      for (const [k, v] of Object.entries(rawL.packages)) {
        if (!pkgIds.has(k) || !v || typeof v !== "object") continue;
        const num = (x) => typeof x === "number" && isFinite(x);
        if (!num(v.x) || !num(v.y)) continue;
        const ov = { x: Math.round(Math.max(-50000, Math.min(50000, v.x))), y: Math.round(Math.max(-50000, Math.min(50000, v.y))) };
        if (num(v.w)) ov.w = Math.round(Math.max(L.MIN_PKG_W, Math.min(4000, v.w)));
        if (num(v.h)) ov.h = Math.round(Math.max(60, Math.min(4000, v.h)));
        m.layout.packages[k] = ov;
      }
    }
    // v18（Demo v10 · 0.4.0 §14）：关系手动走线 layout.relations[edgeId] = [{x,y}, …]（世界坐标，页归一化前；缺省 / 空 = 自动路由）
    //   normalize：关系不存在 → 整条丢弃；非数组 → 丢弃；坏点跳过保留其余点；保留前 ROUTE_MAX 个；round + ±ROUTE_CLAMP；空数组不写键
    if (rawL.relations && typeof rawL.relations === "object" && !Array.isArray(rawL.relations)) {
      const relR = {};
      for (const [k, v] of Object.entries(rawL.relations)) {
        if (!edgeIds.has(k) || !Array.isArray(v)) continue;
        const pts = [];
        for (const pt of v) {
          if (pts.length >= ROUTE_MAX) break;
          if (!pt || typeof pt !== "object") continue;
          if (typeof pt.x !== "number" || typeof pt.y !== "number" || !isFinite(pt.x) || !isFinite(pt.y)) continue;
          pts.push({ x: Math.round(Math.max(-ROUTE_CLAMP, Math.min(ROUTE_CLAMP, pt.x))), y: Math.round(Math.max(-ROUTE_CLAMP, Math.min(ROUTE_CLAMP, pt.y))) });
        }
        if (pts.length) relR[k] = pts;
      }
      if (Object.keys(relR).length) m.layout.relations = relR;
    }
    m.useCase = normalizeUc(raw.useCase);
    return m;
  }

  // 布局覆盖工具
  function ensureLayout() { if (!model.layout || typeof model.layout !== "object") model.layout = { packages: {}, classifiers: {}, notes: {} }; if (!model.layout.packages || typeof model.layout.packages !== "object") model.layout.packages = {}; if (!model.layout.classifiers || typeof model.layout.classifiers !== "object") model.layout.classifiers = {}; if (!model.layout.notes || typeof model.layout.notes !== "object") model.layout.notes = {}; return model.layout; }
  // v18（Demo v10 · 0.4.0 §14）：关系手动走线 —— layout.relations（可选键，缺省不写；空不写）
  function ensureRoutes() { const l = ensureLayout(); if (!l.relations || typeof l.relations !== "object" || Array.isArray(l.relations)) l.relations = {}; return l.relations; }
  function dropRoutesIfEmpty() { const l = model.layout; if (l && l.relations && typeof l.relations === "object" && !Object.keys(l.relations).length) delete l.relations; }
  function routeOf(edgeId) { const r = model.layout && model.layout.relations && model.layout.relations[edgeId]; return Array.isArray(r) && r.length ? r : null; }
  function clampRoutePts(pts) {
    const clean = [];
    for (const pt of pts || []) {
      if (clean.length >= ROUTE_MAX) break;
      if (!pt || typeof pt.x !== "number" || !isFinite(pt.x) || typeof pt.y !== "number" || !isFinite(pt.y)) continue;
      clean.push({ x: Math.round(Math.max(-ROUTE_CLAMP, Math.min(ROUTE_CLAMP, pt.x))), y: Math.round(Math.max(-ROUTE_CLAMP, Math.min(ROUTE_CLAMP, pt.y))) });
    }
    return clean;
  }
  function clearRelationRoute(edgeId) { const l = model.layout; if (!l || !l.relations || !Object.prototype.hasOwnProperty.call(l.relations, edgeId)) return false; delete l.relations[edgeId]; dropRoutesIfEmpty(); return true; }
  function setRelationRoute(edgeId, pts) { if (!edgeById(edgeId)) return false; const clean = clampRoutePts(pts); if (!clean.length) return clearRelationRoute(edgeId); ensureRoutes()[edgeId] = clean; return true; }
  function deleteRouteOverrides(ids) { const l = model.layout; if (!l || !l.relations) return; for (const id of ids) delete l.relations[id]; dropRoutesIfEmpty(); }
  function hasManualLayout() { const lp = model.layout && model.layout.packages; const lc = model.layout && model.layout.classifiers; const ln = model.layout && model.layout.notes; const lr = model.layout && model.layout.relations; return !!((lp && Object.keys(lp).length) || (lc && Object.keys(lc).length) || (ln && Object.keys(ln).length) || (lr && Object.keys(lr).length)); }
  function deleteNoteOverride(id) { const ln = model.layout && model.layout.notes; if (ln) delete ln[id]; }
  function deletePkgOverrides(ids) { const lp = model.layout && model.layout.packages; if (!lp) return; for (const id of ids) delete lp[id]; }
  function deletePkgOverride(id) { const lp = model.layout && model.layout.packages; if (lp) delete lp[id]; }
  function deleteClassifierOverride(id) { const lc = model.layout && model.layout.classifiers; if (lc) delete lc[id]; }
  function deleteClassifierOverrides(ids) { const lc = model.layout && model.layout.classifiers; if (!lc) return; for (const id of ids) delete lc[id]; }
  // v6：包内手动节点钳在包有效框内（与导出/布局同一套边界）
  function clampNodeInPkgX(x, w, pw) { return Math.max(L.PKG_PAD, Math.min(Math.round(x), Math.max(L.PKG_PAD, pw - L.PKG_PAD - w))); }
  function clampNodeInPkgY(y, h, ph) { return Math.max(L.PKG_TAB_H + L.PKG_PAD_TOP, Math.min(Math.round(y), Math.max(L.PKG_TAB_H + L.PKG_PAD_TOP, ph - L.PKG_PAD - h))); }
  const NODE_CLAMP = 40000;

  // ============================================================
  // v7：多工程（工程 = 一个 UML 模型文件；工程名 = model.name）
  // ============================================================
  function normalizeProject(raw) {
    if (!raw || typeof raw !== "object") return null;
    const m = normalizeModel(raw.model);
    if (!m) return null;
    const now = Date.now();
    return { id: String(raw.id || uid("prj")), createdAt: typeof raw.createdAt === "number" ? raw.createdAt : now, updatedAt: typeof raw.updatedAt === "number" ? raw.updatedAt : now, model: m };
  }
  function loadStore() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const d = JSON.parse(raw);
        if (d && Array.isArray(d.projects) && d.projects.length) {
          const projects = d.projects.map(normalizeProject).filter(Boolean);
          if (projects.length) {
            const activeId = projects.some((p) => p.id === d.activeId) ? d.activeId : projects[0].id;
            return { store: { v: 1, activeId, projects }, migrated: false };
          }
        }
      }
    } catch (e) { /* ignore */ }
    // v6 → v7 迁移：旧单模型成为第一个工程（id 固定 prj-legacy；旧 key 保留为备份、不改写）
    try {
      const legacyRaw = localStorage.getItem(LEGACY_STORAGE_KEY);
      if (legacyRaw) {
        const legacyModel = normalizeModel(JSON.parse(legacyRaw));
        if (legacyModel) {
          const now = Date.now();
          const p = { id: "prj-legacy", createdAt: now, updatedAt: now, model: legacyModel };
          return { store: { v: 1, activeId: p.id, projects: [p] }, migrated: true };
        }
      }
    } catch (e) { /* ignore */ }
    // 全新：沿用 Demo 习惯，以示例模型作为第一个工程
    const sample = normalizeModel(sampleModel());
    const now = Date.now();
    const p = { id: uid("prj"), createdAt: now, updatedAt: now, model: sample };
    return { store: { v: 1, activeId: p.id, projects: [p] }, migrated: false };
  }
  function activeProject() {
    if (!store) return null;
    return store.projects.find((p) => p.id === store.activeId) || store.projects[0] || null;
  }
  function projectDisplayName(p) {
    return (p && p.model && (p.model.name || "").trim()) || "未命名工程";
  }
  function uniqueProjectName(base) {
    const names = new Set(store.projects.map((p) => (p.model.name || "").trim()));
    if (!names.has(base)) return base;
    let i = 2;
    while (names.has(base + " " + i)) i += 1;
    return base + " " + i;
  }
  function save() {
    if (!store) return;
    const p = activeProject();
    if (p) { p.model = model; p.updatedAt = Date.now(); }
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(store)); } catch (e) { /* ignore */ }
  }
  function focusProjectName() {
    if (!els.modelName) return;
    els.modelName.focus();
    try { els.modelName.select(); } catch (e) { /* ignore */ }
  }
  function resetViewState() {
    sel = null; ui.relBox = false; ui.multOpen = null; ui.zoom = 1;
    ucSel = null; if (ucDrag) ucCancelDrag(); ucDragPos = null; ucUi.relBox = false; lastUcSelAncKey = ""; lastUcDown = { t: 0, x: 0, y: 0, key: "" }; lastUcBlank = { t: 0, x: 0, y: 0 }; lastCatClick = { t: 0, key: "" };
    closeCreateMenu(); closeRenameUi(); dropMemberUi(); closeNoteEditUi();
    treeUi.collapsed.clear(); lastSelAncKey = ""; closeKindPicker(); // v20（§19 / §18）：折叠状态与类型选择器不跨工程保留
    if (fsUi.on) setCanvasFs(false, { silent: true }); // v17：切换 / 新建 / 复制 / 删除工程回普通态
    paneUi.left = true; paneUi.right = true; syncPaneUi(); // v19（§16）：非全屏左右栏隐藏同样不跨工程记忆（回两侧都显示）
    if (els.canvasScroll) { els.canvasScroll.scrollLeft = 0; els.canvasScroll.scrollTop = 0; }
  }
  function switchProject(id) {
    if (!store || id === store.activeId) { closeProjMenu(); return; }
    const target = store.projects.find((p) => p.id === id);
    if (!target) return;
    save();
    store.activeId = id; model = target.model;
    resetViewState(); closeProjMenu(); save(); refreshAll();
    showToast("已切换到工程「" + projectDisplayName(target) + "」", 2200);
  }
  function newProject() {
    if (!store) return;
    save();
    const name = uniqueProjectName("未命名工程");
    const now = Date.now();
    const p = { id: uid("prj"), createdAt: now, updatedAt: now, model: normalizeModel({ name, packages: [], nodes: [], edges: [] }) };
    store.projects.push(p); store.activeId = p.id; model = p.model;
    resetViewState(); closeProjMenu(); save(); refreshAll(); focusProjectName();
    showToast("已新建工程「" + name + "」", 2600);
  }
  function duplicateProject(id) {
    if (!store) return;
    const src = store.projects.find((p) => p.id === (id || store.activeId));
    if (!src) return;
    save();
    const base = (src.model.name || "").trim() || "未命名工程";
    const name = uniqueProjectName(base + " 副本");
    const copy = normalizeModel(clone(src.model)); copy.name = name;
    const now = Date.now();
    const p = { id: uid("prj"), createdAt: now, updatedAt: now, model: copy };
    store.projects.push(p); store.activeId = p.id; model = p.model;
    resetViewState(); closeProjMenu(); save(); refreshAll(); focusProjectName();
    showToast("已复制为工程「" + name + "」", 2600);
  }
  function requestDeleteProject(id) {
    if (!store || store.projects.length <= 1) return;
    const p = store.projects.find((x) => x.id === id);
    if (!p) return;
    const nm = projectDisplayName(p);
    closeProjMenu();
    askConfirm("删除工程", "<p>删除工程「" + esc(nm) + "」？该工程的包、类、接口、关系与手动布局将一并删除，无法恢复。</p>", () => {
      const idx = store.projects.findIndex((x) => x.id === id);
      if (idx < 0 || store.projects.length <= 1) return;
      const wasActive = store.activeId === id;
      store.projects.splice(idx, 1);
      if (wasActive) {
        const next = store.projects[Math.min(idx, store.projects.length - 1)];
        store.activeId = next.id; model = next.model; resetViewState();
      }
      save(); refreshAll();
      showToast("已删除工程「" + nm + "」", 2400);
    }, "删除工程");
  }
  function renameProject(id, nextName) {
    if (!store) return;
    const p = store.projects.find((x) => x.id === id);
    if (!p) return;
    const nm = String(nextName == null ? "" : nextName).slice(0, 60);
    if (p.model.name === nm) return;
    p.model.name = nm; p.updatedAt = Date.now();
    if (id === store.activeId) model.name = nm;
    save(); renderProjMenu();
    if (id === store.activeId) refreshAll();
  }

  // ============================================================
  // 成员行轻解析
  // ============================================================
  function parseMember(raw) {
    let s = String(raw == null ? "" : raw).trim();
    let isStatic = false, isAbstract = false;
    s = s.replace(/\{static\}/ig, () => { isStatic = true; return " "; });
    s = s.replace(/\{abstract\}/ig, () => { isAbstract = true; return " "; });
    s = s.replace(/\s+/g, " ").trim();
    let vis = "";
    const vm = s.match(/^([+\-#~])\s*/);
    if (vm) { vis = vm[1]; s = s.slice(vm[0].length); }
    return { display: (vis ? vis + " " : "") + s, vis, isStatic, isAbstract };
  }

  // ============================================================
  // 布局（确定性、自动；预览与导出共用）
  // ============================================================
  function nodeMetrics(node) {
    const attrs = (node.attributes || []).map(parseMember);
    const meths = (node.methods || []).map(parseMember);
    const name = (node.name || "").trim() || "未命名";
    const nameW = textW(name, N.NAME_FS, "700");
    const ifaceW = node.kind === "interface" ? textW("«interface»", N.IFACE_FS, "600") : 0;
    const contentW = Math.max(nameW, ifaceW, ...attrs.map((a) => textW(a.display, N.MEM_FS, "400")), ...meths.map((m) => textW(m.display, N.MEM_FS, "400")));
    const w = Math.round(Math.min(N.MAX_W, Math.max(N.MIN_W, contentW + 2 * N.PAD_X + 6)));
    const headerH = node.kind === "interface" ? N.HDR_IFACE : N.HDR_CLASS;
    const attrH = attrs.length ? attrs.length * N.ROW_H : N.EMPTY_H;
    const methH = meths.length ? meths.length * N.ROW_H : N.EMPTY_H;
    return { attrs, meths, name, w, h: headerH + attrH + methH, headerH, attrH, methH, maxInner: w - 2 * N.PAD_X };
  }

  function packRows(items, maxW, gap) {
    const rows = []; let cur = null;
    for (const it of items) {
      if (!cur || (cur.items.length && cur.w + gap + it.w > maxW)) { cur = { items: [], w: 0, h: 0 }; rows.push(cur); }
      cur.items.push(it);
      cur.w = cur.items.length === 1 ? it.w : cur.w + gap + it.w;
      cur.h = Math.max(cur.h, it.h);
    }
    const width = rows.length ? Math.max(...rows.map((r) => r.w)) : 0;
    const height = rows.reduce((s, r) => s + r.h, 0) + Math.max(0, rows.length - 1) * gap;
    return { rows, width, height };
  }

  function computeLayout() {
    const anchoredIds = new Set(); // v7（#44）：锚定在关系线中点下方的关联类节点
    const pkgCache = new Map();
    const boxes = {};
    const pkgBoxes = {};
    const committed = (model.layout && model.layout.packages) || {};
    const committedCls = (model.layout && model.layout.classifiers) || {};
    const pendingCls = drag && drag.pendingClsOv ? drag.pendingClsOv : null; // v15（③a）：类 / 接口 resize 拖动中的瞬态覆盖 { id, x, y, w, h }
    const clsOv = (nid) => {
      if (pendingCls && pendingCls.id === nid) return pendingCls;
      const o = committedCls[nid]; return o && typeof o.x === "number" && typeof o.y === "number" ? o : null; // v6 手动节点位置；v15 起可带可选 w/h（≥ 自然尺寸）
    };
    const mmap = new Map();
    for (const n of nodes()) {
      const m = nodeMetrics(n); const o = clsOv(n.id);
      if (o && ((typeof o.w === "number" && o.w > m.w) || (typeof o.h === "number" && o.h > m.h))) {
        const w = Math.max(m.w, typeof o.w === "number" ? Math.round(o.w) : 0), h = Math.max(m.h, typeof o.h === "number" ? Math.round(o.h) : 0);
        mmap.set(n.id, Object.assign({}, m, { w, h, maxInner: Math.max(0, w - 2 * N.PAD_X) })); // 有效尺寸 effW / effH
      } else mmap.set(n.id, m);
    }
    const pending = drag && drag.pendingOverride ? drag.pendingOverride : null; // 拖动中的瞬态覆盖 { id, x, y, w, h }
    const nodeFrozen = drag && drag.kind === "node-move" && drag.active && drag.pendingNode && drag.frozen ? drag : null; // v6：节点拖动冻结帧
    // 拖动冻结帧（v5，根包移动）：拖动期间不做实时归一化、不重排其余根包——所有根包按拖动起点快照定位，被拖包按 pending 平移；松手后再切回归一化布局。
    const frozen = drag && ((drag.kind === "pkg-move" && drag.frozen && pending) || (drag.kind === "node-move" && drag.frozen && drag.pendingNode)) ? drag.frozen : null;
    function overrideOf(pid) {
      if (pending && pending.id === pid) return pending;
      if (frozen && frozen.overrides[pid]) return frozen.overrides[pid];
      const r = committed[pid];
      return r && typeof r.x === "number" && typeof r.y === "number" ? r : null;
    }
    function manual(pid) { return !!overrideOf(pid); }
    // 根层自动流判定（冻结帧下按「提交态 + 被拖包」决定谁退出自动流）
    function flowManual(pid) {
      if (pending && pending.id === pid) return true;
      if (frozen) { const r = committed[pid]; return !!(r && typeof r.x === "number" && typeof r.y === "number"); }
      return manual(pid);
    }

    // 自然尺寸 + 有效尺寸（effW/effH）：自底向上；手动子包可能把父包撑大
    function measurePkg(pid) {
      if (pkgCache.has(pid)) return pkgCache.get(pid);
      const pkg = pkgById(pid);
      const allOwn = nodes().filter((n) => n.packageId === pid);
      const own = allOwn.filter((n) => !clsOv(n.id)).map((n) => ({ id: n.id, node: n, m: mmap.get(n.id) })); // v6：手动节点不进自动列
      const colW = own.length ? Math.max(...own.map((o) => o.m.w)) : 0;
      const colH = own.reduce((s, o) => s + o.m.h, 0) + Math.max(0, own.length - 1) * L.NODE_GAP;
      const allKids = pkgs().filter((p) => p.parentId === pid);
      const autoKids = allKids.filter((p) => !manual(p.id)).map((p) => { const s = measurePkg(p.id); return { id: p.id, w: s.effW, h: s.effH }; });
      const manualKids = allKids.filter((p) => manual(p.id));
      const rows = packRows(autoKids, L.PKG_ROW_MAX, L.PKG_GAP);
      const tabLabel = "«package» " + ((pkg && (pkg.name || "").trim()) || "未命名");
      const tabW = Math.round(textW(tabLabel, 11.5, "700")) + 22;
      const contentW = Math.max(colW, rows.width);
      const contentH = rows.height + (rows.height && colH ? L.PKG_INNER_GAP : 0) + colH;
      let natW = Math.round(Math.max(L.MIN_PKG_W, tabW + 10, contentW + 2 * L.PKG_PAD));
      let natH = Math.round(L.PKG_TAB_H + L.PKG_PAD_TOP + contentH + L.PKG_PAD);
      for (const k of manualKids) {
        const ks = measurePkg(k.id); const ko = overrideOf(k.id);
        natW = Math.max(natW, Math.round(ko.x + ks.effW + L.PKG_PAD));
        natH = Math.max(natH, Math.round(ko.y + ks.effH + L.PKG_PAD));
      }
      // v6：包自然尺寸包含包内手动定位节点（包不能缩到裁切手动节点）
      for (const n of allOwn.filter((x) => clsOv(x.id))) {
        const m = mmap.get(n.id); const o = clsOv(n.id);
        natW = Math.max(natW, Math.round(Math.max(L.PKG_PAD, o.x) + m.w + L.PKG_PAD));
        natH = Math.max(natH, Math.round(Math.max(L.PKG_TAB_H + L.PKG_PAD_TOP, o.y) + m.h + L.PKG_PAD));
      }
      const ov = overrideOf(pid);
      const effW = Math.max(natW, ov && typeof ov.w === "number" ? Math.round(ov.w) : 0);
      const effH = Math.max(natH, ov && typeof ov.h === "number" ? Math.round(ov.h) : 0);
      const res = { w: natW, h: natH, effW, effH, tabW, tabLabel, rows, own, colW, colH, rowsH: rows.height };
      pkgCache.set(pid, res);
      return res;
    }

    function placePkgContents(pid, x, y) {
      const m = pkgCache.get(pid);
      const w = m.effW, h = m.effH;
      pkgBoxes[pid] = { x, y, w, h, tabW: m.tabW, tabLabel: m.tabLabel };
      const innerX = x + L.PKG_PAD;
      const innerW = w - 2 * L.PKG_PAD;
      const autoKids = pkgs().filter((p) => p.parentId === pid && !manual(p.id));
      let rows = m.rows;
      // 手动加宽后若内部宽于默认行宽（760），子包按可用宽度重新换行
      if (innerW > L.PKG_ROW_MAX) {
        const kidItems = autoKids.map((p) => { const s = pkgCache.get(p.id); return { id: p.id, w: s.effW, h: s.effH }; });
        rows = packRows(kidItems, innerW, L.PKG_GAP);
      }
      let rowY = y + L.PKG_TAB_H + L.PKG_PAD_TOP;
      for (const row of rows.rows) {
        let rx = innerX + Math.max(0, (innerW - row.w) / 2);
        for (const it of row.items) { placePkgContents(it.id, Math.round(rx), Math.round(rowY)); rx += it.w + L.PKG_GAP; }
        rowY += row.h + L.PKG_GAP;
      }
      if (rows.height) rowY = rowY - L.PKG_GAP + (m.colH ? L.PKG_INNER_GAP : 0);
      const nx = innerX + Math.max(0, (innerW - m.colW) / 2);
      let ny = rowY;
      for (const o of m.own) { boxes[o.id] = { x: Math.round(nx), y: Math.round(ny), w: o.m.w, h: o.m.h }; ny += o.m.h + L.NODE_GAP; }
      // 手动（浮动）子包：相对父包有效框左上角，钳制在父包内
      for (const k of pkgs().filter((p) => p.parentId === pid && manual(p.id))) {
        const ko = overrideOf(k.id); const ks = pkgCache.get(k.id);
        let kx = x + Math.round(ko.x), ky = y + Math.round(ko.y);
        kx = Math.max(x + L.PKG_PAD, Math.min(kx, x + w - L.PKG_PAD - ks.effW));
        ky = Math.max(y + L.PKG_TAB_H + L.PKG_PAD_TOP, Math.min(ky, y + h - L.PKG_PAD - ks.effH));
        placePkgContents(k.id, kx, ky);
      }
      // v6：手动定位节点（相对父包有效框左上角，钳在包内；包自然尺寸已包含其范围）
      for (const n of nodes().filter((x2) => x2.packageId === pid && clsOv(x2.id))) {
        const m = mmap.get(n.id); const o = clsOv(n.id);
        boxes[n.id] = { x: x + clampNodeInPkgX(o.x, m.w, w), y: y + clampNodeInPkgY(o.y, m.h, h), w: m.w, h: m.h };
      }
    }
    function placeManualRoot(pid) {
      const o = overrideOf(pid);
      measurePkg(pid); // 手动根包不参与自动流测量，这里补测其自然尺寸
      // v5：根包不再有左页边距下限（可拖到页面左缘之外，原始 x 可为负；上边界保留页边距 28）；渲染时整图水平平移 shift（见下），保证页面与导出坐标恒 ≥ 0
      const x = Math.round(o.x), y = Math.round(o.y);
      placePkgContents(pid, x, y);
    }

    if (nodeFrozen) {
      // 冻结帧（v6 节点拖动）：全部包框（含 tab 信息）与全部节点按拖动起点快照定位（世界坐标），被拖节点 1:1 跟指针
      const fz = nodeFrozen.frozen;
      for (const id in fz.pkgBoxes) pkgBoxes[id] = { x: fz.pkgBoxes[id].x, y: fz.pkgBoxes[id].y, w: fz.pkgBoxes[id].w, h: fz.pkgBoxes[id].h, tabW: fz.pkgBoxes[id].tabW, tabLabel: fz.pkgBoxes[id].tabLabel };
      for (const id in fz.boxes) boxes[id] = { x: fz.boxes[id].x, y: fz.boxes[id].y, w: fz.boxes[id].w, h: fz.boxes[id].h };
      const sb = fz.boxes[nodeFrozen.sourceId];
      if (sb) boxes[nodeFrozen.sourceId] = { x: nodeFrozen.pendingNode.x, y: nodeFrozen.pendingNode.y, w: sb.w, h: sb.h };
      // v7（#41-2）：被拖节点落入目标包时，目标包右 / 下边界实时扩充到「节点右缘 + 16 / 下缘 + 16」，祖先包逐级跟随（冻结帧其余元素不动）
      const tp = nodeFrozen.targetPkgId && nodeFrozen.frozen.pkgBoxes[nodeFrozen.targetPkgId] && pkgBoxes[nodeFrozen.targetPkgId] ? pkgBoxes[nodeFrozen.targetPkgId] : null;
      if (tp && sb) {
        tp.w = Math.max(tp.w, Math.round(nodeFrozen.pendingNode.x - tp.x) + sb.w + L.PKG_PAD);
        tp.h = Math.max(tp.h, Math.round(nodeFrozen.pendingNode.y - tp.y) + sb.h + L.PKG_PAD);
        let pid = pkgById(nodeFrozen.targetPkgId); let guard = 0;
        while (pid && pid.parentId && guard++ < 50 && pkgBoxes[pid.parentId]) {
          const anc = pkgBoxes[pid.parentId];
          anc.w = Math.max(anc.w, Math.round(tp.x + tp.w + L.PKG_PAD - anc.x));
          anc.h = Math.max(anc.h, Math.round(tp.y + tp.h + L.PKG_PAD - anc.y));
          pid = pkgById(pid.parentId);
        }
      }
    } else {
    // 根层：未分包节点列 + 非手动根包 参与自动流（紧凑排布）；手动根包浮动（不占自动流位置）
    const rootAll = pkgs().filter((p) => !p.parentId);
    const rootAuto = rootAll.filter((p) => !flowManual(p.id));
    const rootManual = rootAll.filter((p) => flowManual(p.id));
    const unpackaged = nodes().filter((n) => !n.packageId);
    // v7（#44）：被某条关系挂为「关联类」且未分包、无手动位置的节点 → 不占未分包自动列，锚定在关系线中点下方
    const attachedNow = new Set();
    for (const e of edges()) { if (e.associationClassId && nodeById(e.associationClassId)) attachedNow.add(e.associationClassId); }
    for (const n of unpackaged) { if (attachedNow.has(n.id) && !clsOv(n.id)) anchoredIds.add(n.id); }
    const autoUnpackaged = unpackaged.filter((n) => !clsOv(n.id) && !anchoredIds.has(n.id));
    const manualRootNodes = unpackaged.filter((n) => clsOv(n.id));
    const blocks = [];
    if (autoUnpackaged.length) {
      const colW = Math.max(...autoUnpackaged.map((n) => mmap.get(n.id).w));
      const colH = autoUnpackaged.reduce((s, n) => s + mmap.get(n.id).h, 0) + (autoUnpackaged.length - 1) * L.NODE_GAP;
      blocks.push({ kind: "plain", id: "__plain", w: colW, h: colH, list: autoUnpackaged });
    }
    for (const p of rootAuto) { const s = measurePkg(p.id); blocks.push({ kind: "pkg", id: p.id, w: s.effW, h: s.effH }); }
    const rootRows = packRows(blocks, L.ROOT_ROW_MAX, L.ROOT_GAP);
    const contentW = rootRows.width;
    let ry = L.MARGIN;
    for (const row of rootRows.rows) {
      let rx = L.MARGIN + Math.max(0, (contentW - row.w) / 2);
      for (const b of row.items) {
        if (b.kind === "pkg") {
          const fo = frozen ? overrideOf(b.id) : null; // 冻结帧：自动根包保持拖动起点快照位置（不重排）
          placePkgContents(b.id, fo ? Math.round(fo.x) : Math.round(rx), fo ? Math.round(fo.y) : Math.round(ry));
        } else if (frozen && frozen.plain) {
          // 冻结帧：未分包自动节点保持拖动起点位置（不随被拖包退出自动流而重排）
          for (const n of b.list) { const fb = frozen.plain[n.id]; if (fb) { const m = mmap.get(n.id); boxes[n.id] = { x: fb.x, y: fb.y, w: m.w, h: m.h }; } }
        } else {
          let ny = Math.round(ry);
          for (const n of b.list) { const m = mmap.get(n.id); boxes[n.id] = { x: Math.round(rx), y: Math.round(ny), w: m.w, h: m.h }; ny += m.h + L.NODE_GAP; }
        }
        rx += b.w + L.ROOT_GAP;
      }
      ry += row.h + L.ROOT_GAP;
    }
    for (const p of rootManual) placeManualRoot(p.id);
    // v6：手动（自由定位）未分包节点 —— 根级世界坐标，可负（松手归一化）
    for (const n of manualRootNodes) { const m = mmap.get(n.id); const o = clsOv(n.id); boxes[n.id] = { x: Math.round(o.x), y: Math.round(o.y), w: m.w, h: m.h }; }
    }

    // 包绘制顺序：父在前
    const pkgOrder = [];
    (function walk(pid) { pkgOrder.push(pid); for (const p of pkgs().filter((x) => x.parentId === pid)) walk(p.id); })(null);

    // v18（Demo v10 · 0.4.0 §14）：关系手动走线（世界坐标）；拖动中 pending 瞬态优先
    const committedRoutes = (model.layout && model.layout.relations) || {};
    const routeDrag = drag && (drag.kind === "route-move" || drag.kind === "route-point-move") && drag.active ? drag : null;
    const routeFor = (id) => { if (routeDrag && routeDrag.relationId === id && routeDrag.pending) return routeDrag.pending; const r = committedRoutes[id]; return Array.isArray(r) && r.length ? r : null; };
    // 边几何（直线；若被其它节点遮挡则绕右侧走一条竖直线道，近似 Astah 的正交连线）；有手动走线 → [S, ...折点, E]（不避障、不占 lane）
    const edgeGeo = {};
    let laneIdx = 0;
    const rectsNow = () => nodes().filter((n) => boxes[n.id]).map((n) => ({ id: n.id, ...boxes[n.id] }));
    function computeEdgeGeom(e) {
      const a = boxes[e.from], b = boxes[e.to];
      if (!a || !b) return false;
      const allRects = rectsNow();
      const ca = { x: a.x + a.w / 2, y: a.y + a.h / 2 };
      const cb = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
      const dx = cb.x - ca.x, dy = cb.y - ca.y;
      const clen = Math.hypot(dx, dy);
      if (clen < 1) return false;
      const ux = dx / clen, uy = dy / clen;
      const sa = rectEdge(ca, a.w, a.h, ux, uy);
      const sb = rectEdge(cb, b.w, b.h, -ux, -uy);
      const manual = routeFor(e.id);
      if (manual) {
        // v18（0.4.0 §14）：手动走线 —— [S, ...折点, E]；不避障、不占自动 lane 序号；S / E 沿「框中心 → 首 / 末折点」射线出框
        const w0 = manual[0], wk = manual[manual.length - 1];
        const uS = (w0.x !== ca.x || w0.y !== ca.y) ? unitVec(ca, w0) : { x: ux, y: uy };
        const uE = (wk.x !== cb.x || wk.y !== cb.y) ? unitVec(cb, wk) : { x: -ux, y: -uy };
        const S = rectEdge(ca, a.w, a.h, uS.x, uS.y);
        const E = rectEdge(cb, b.w, b.h, uE.x, uE.y);
        const pts = [S, ...manual.map((p) => ({ x: p.x, y: p.y })), E];
        const n = pts.length;
        const first = unitVec(pts[0], pts[1]);
        const last = unitVec(pts[n - 2], pts[n - 1]);
        edgeGeo[e.id] = { pts, polyline: true, manual: true, sx: pts[0].x, sy: pts[0].y, tx: pts[n - 1].x, ty: pts[n - 1].y, ux: last.x, uy: last.y, px: -last.y, py: last.x, startU: first, endU: last, len: Math.hypot(sb.x - sa.x, sb.y - sa.y) };
        return true;
      }
      const blockers = allRects.filter((r) => r.id !== e.from && r.id !== e.to && segHitsRect(sa.x, sa.y, sb.x, sb.y, r, 5));
      let pts;
      if (blockers.length) {
        const colRight = Math.max(a.x + a.w, ...blockers.map((r) => r.x + r.w));
        const laneBetween = colRight + 22;
        if (b.x > a.x + 20 && laneBetween <= b.x - 14) {
          pts = [{ x: a.x + a.w, y: ca.y }, { x: laneBetween, y: ca.y }, { x: laneBetween, y: cb.y }, { x: b.x, y: cb.y }];
        } else {
          const maxRight = Math.max(colRight, b.x + b.w);
          const laneX = maxRight + 26 + laneIdx * 12;
          laneIdx += 1;
          pts = [{ x: a.x + a.w, y: ca.y }, { x: laneX, y: ca.y }, { x: laneX, y: cb.y }, { x: b.x + b.w, y: cb.y }];
        }
      } else {
        pts = [{ x: sa.x, y: sa.y }, { x: sb.x, y: sb.y }];
      }
      const n = pts.length;
      const first = unitVec(pts[0], pts[1]);
      const last = unitVec(pts[n - 2], pts[n - 1]);
      edgeGeo[e.id] = {
        pts, polyline: n > 2,
        sx: pts[0].x, sy: pts[0].y, tx: pts[n - 1].x, ty: pts[n - 1].y,
        ux: last.x, uy: last.y, px: -last.y, py: last.x,
        startU: first, endU: last,
        len: Math.hypot(sb.x - sa.x, sb.y - sa.y)
      };
      return true;
    }
    // v7（#44）：先算两端已定位的关系；再锚定关联类节点（未分包 + 无手动位置 + 被挂为关联类）：
    // 自动摆在所附关系线「折线长度中点」正下方 36px（水平居中于中点；与已有框 / 包框间隙不足 8px 时向下让位 8px 重复）；
    // 就位后再补算与关联类节点相连的其它关系。
    for (const e of edges()) if (!edgeGeo[e.id]) computeEdgeGeom(e);
    const anchoredList = nodes().filter((n) => anchoredIds.has(n.id));
    let anchorGuard = 0, anchorProgress = true;
    while (anchorProgress && anchorGuard++ < 8) {
      anchorProgress = false;
      for (const e of edges()) {
        const aid = e.associationClassId;
        if (!aid || !anchoredIds.has(aid) || boxes[aid]) continue;
        const g = edgeGeo[e.id]; if (!g) continue;
        const m = mmap.get(aid); if (!m) continue;
        const A = polylineMidpoint(g.pts);
        const ax2 = Math.round(A.x - m.w / 2); let ay2 = Math.round(A.y + 36);
        const hitAny = (rx, ry2) => {
          for (const id in boxes) { if (id === aid) continue; const b = boxes[id]; if (rx < b.x + b.w + 8 && rx + m.w + 8 > b.x && ry2 < b.y + b.h + 8 && ry2 + m.h + 8 > b.y) return true; }
          for (const id in pkgBoxes) { const b = pkgBoxes[id]; if (rx < b.x + b.w + 8 && rx + m.w + 8 > b.x && ry2 < b.y + b.h + 8 && ry2 + m.h + 8 > b.y) return true; }
          return false;
        };
        let hg = 0; while (hitAny(ax2, ay2) && hg++ < 300) ay2 += 8;
        boxes[aid] = { x: ax2, y: ay2, w: m.w, h: m.h };
        anchorProgress = true;
      }
      for (const e of edges()) if (!edgeGeo[e.id] && computeEdgeGeom(e)) anchorProgress = true;
    }
    // 兜底：仍无法锚定的关联类（所附关系两端尚未定位）放到当前内容右侧
    for (const n of anchoredList) {
      if (boxes[n.id]) continue;
      const m = mmap.get(n.id); if (!m) continue;
      let fx = L.MARGIN;
      for (const id in boxes) { const b = boxes[id]; fx = Math.max(fx, b.x + b.w + 26); }
      boxes[n.id] = { x: Math.round(fx), y: L.MARGIN, w: m.w, h: m.h };
      for (const e of edges()) if (!edgeGeo[e.id]) computeEdgeGeom(e);
    }

    // 外接范围（原始坐标；根包手动覆盖可为负）。无覆盖时与旧公式 contentW + 2·MARGIN 等价
    let maxX = -Infinity, maxY = -Infinity;
    for (const id in pkgBoxes) { const b = pkgBoxes[id]; maxX = Math.max(maxX, b.x + b.w); maxY = Math.max(maxY, b.y + b.h); }
    for (const id in boxes) { const b = boxes[id]; maxX = Math.max(maxX, b.x + b.w); maxY = Math.max(maxY, b.y + b.h); }
    for (const id in edgeGeo) { const g = edgeGeo[id]; for (const p of g.pts) { maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); } }

    // 关系标签 + 多重度文本几何（预览与导出唯一来源）
    const allRects = rectsNow();
    const textGeo = computeEdgeTextGeometry({ edgeGeo, boxes: allRects });
    if (maxX === -Infinity) { maxX = 0; maxY = 0; }
    // 页面外扩：纳入关系标签 / 多重度文本顶点（保证外移 48px 的标签也不出页）
    for (const id in textGeo) {
      const tg = textGeo[id];
      if (tg.label) { const bx = tg.label.box; maxX = Math.max(maxX, bx.x + bx.w); maxY = Math.max(maxY, bx.y + bx.h); }
      for (const k of ["from", "to"]) { const m = tg.mults[k]; if (m) { const bx = m.box; maxX = Math.max(maxX, bx.x + bx.w); maxY = Math.max(maxY, bx.y + bx.h); } }
    }
    // v7（#44）：关联类虚线几何（关系中段折线中点 → 关联类框最近边 / 顶边）
    const assocGeo = {};
    for (const e of edges()) {
      const aid = e.associationClassId;
      if (!aid || !boxes[aid]) continue;
      const g = edgeGeo[e.id]; if (!g) continue;
      const A = polylineMidpoint(g.pts);
      const b = boxes[aid];
      let sx = A.x, sy = A.y;
      const inside = A.x > b.x && A.x < b.x + b.w && A.y > b.y && A.y < b.y + b.h;
      if (inside) { const cx = b.x + b.w / 2, cy = b.y + b.h / 2; const u = unitVec({ x: cx, y: cy }, { x: A.x, y: A.y }); sx = cx + u.x * (b.w / 2 + 2); sy = cy + u.y * (b.h / 2 + 2); }
      const ex = Math.min(Math.max(sx, b.x), b.x + b.w), ey = Math.min(Math.max(sy, b.y), b.y + b.h);
      assocGeo[e.id] = { sx, sy, ex, ey, ax: A.x, ay: A.y };
      maxX = Math.max(maxX, ex, sx); maxY = Math.max(maxY, ey, sy);
    }

    // 边界放开（owner 10:55Z）：根包可拖到页面左缘 / 上缘之外（原始坐标为负）→ 整图平移 shift 使最靠左 / 上的手动根包回到页边距 28 处；
    // 页面坐标恒 ≥ 0、导出仍合法。shift 只由手动根包覆盖驱动（无覆盖时恒为 0，与旧输出完全一致）。
    const shift = { x: 0, y: 0 };
    const committedNotes = (model.layout && model.layout.notes) || {};
    const noteDrag = drag && drag.kind === "note-move" && drag.active ? drag : null; // v16：拖动备注标签的冻结帧（shift 冻结、其它备注用拖动起点快照）
    if (frozen) { shift.x = frozen.shift.x; shift.y = frozen.shift.y; }
    else if (noteDrag && noteDrag.shift) { shift.x = noteDrag.shift.x; shift.y = noteDrag.shift.y; }
    else if (routeDrag && routeDrag.shift) { shift.x = routeDrag.shift.x; shift.y = routeDrag.shift.y; }
    else {
      for (const p of pkgs()) {
        if (p.parentId) continue;
        const r = committed[p.id];
        if (r && typeof r.x === "number" && typeof r.y === "number") { shift.x = Math.max(shift.x, L.MARGIN - Math.round(r.x)); shift.y = Math.max(shift.y, L.MARGIN - Math.round(r.y)); }
      }
      // v6：根级（未分包）手动节点同样参与归一化平移（可拖出左 / 上，松手后整图平移、页面外扩）
      for (const n of nodes()) {
        if (n.packageId) continue;
        const o = clsOv(n.id);
        if (o) { shift.x = Math.max(shift.x, L.MARGIN - Math.round(o.x)); shift.y = Math.max(shift.y, L.MARGIN - Math.round(o.y)); }
      }
      // v16：手动位置的备注标签（世界坐标，可为负）同样参与归一化平移
      for (const nt of notes()) {
        const o = committedNotes[nt.id];
        if (o && typeof o.x === "number" && typeof o.y === "number") { shift.x = Math.max(shift.x, L.MARGIN - Math.round(o.x)); shift.y = Math.max(shift.y, L.MARGIN - Math.round(o.y)); }
      }
      // v18（0.4.0 §14）：关系手动走线的折点（世界坐标，可为负）同样参与归一化平移（与备注拖动同口径）
      for (const rid in committedRoutes) {
        const r = committedRoutes[rid];
        if (!Array.isArray(r)) continue;
        for (const pt of r) { if (pt && typeof pt.x === "number" && typeof pt.y === "number") { shift.x = Math.max(shift.x, L.MARGIN - Math.round(pt.x)); shift.y = Math.max(shift.y, L.MARGIN - Math.round(pt.y)); } }
      }
    }
    if (shift.x || shift.y) {
      for (const id in pkgBoxes) { pkgBoxes[id].x += shift.x; pkgBoxes[id].y += shift.y; }
      for (const id in boxes) { boxes[id].x += shift.x; boxes[id].y += shift.y; }
      for (const id in edgeGeo) {
        const g = edgeGeo[id];
        for (const p of g.pts) { p.x += shift.x; p.y += shift.y; }
        g.sx += shift.x; g.sy += shift.y; g.tx += shift.x; g.ty += shift.y;
      }
      for (const id in textGeo) {
        const tg = textGeo[id];
        if (tg.label) { tg.label.x += shift.x; tg.label.y += shift.y; tg.label.box.x += shift.x; tg.label.box.y += shift.y; }
        for (const k of ["from", "to"]) { const m = tg.mults[k]; if (m) { m.cx += shift.x; m.cy += shift.y; m.box.x += shift.x; m.box.y += shift.y; } }
      }
      for (const id in assocGeo) { const a = assocGeo[id]; a.sx += shift.x; a.sy += shift.y; a.ex += shift.x; a.ey += shift.y; a.ax += shift.x; a.ay += shift.y; }
    }
    // ============================================================
    // v16（0.3.0 备注 · #56 规格 §11 / #57 技术方案 §3）：备注标签落位 + 虚线连接几何
    //  - 在节点 / 包 / 关系 / 关联类 / 关系标注 / 归一化 shift 全部算完之后计算；不影响节点布局、包尺寸、关系路由与关联类锚定。
    //  - 按 model.notes 数组顺序依次落位（后落位者避让先落位者）；返回 noteBoxes（页坐标 + 预换行 lines + 虚线端点 sx/sy→ex/ey）。
    // ============================================================
    const noteOut = {};
    const notePlaced = []; // 已落位备注框（页坐标）— 后落位备注的障碍
    const nOverlap = (a, b, gap) => a.x < b.x + b.w + gap && a.x + a.w + gap > b.x && a.y < b.y + b.h + gap && a.y + a.h + gap > b.y;
    const noteTextObs = () => {
      const arr = [];
      for (const id in textGeo) {
        const tg = textGeo[id];
        if (tg.label) arr.push(tg.label.box);
        for (const k of ["from", "to"]) { const m = tg.mults[k]; if (m) arr.push(m.box); }
      }
      return arr;
    };
    const noteBoxObs = () => { const arr = []; for (const id in boxes) arr.push(boxes[id]); return arr; };
    const notePkgObs = () => { const arr = []; for (const id in pkgBoxes) arr.push(pkgBoxes[id]); return arr; };
    const noteTabObs = () => { const arr = []; for (const id in pkgBoxes) { const b = pkgBoxes[id]; arr.push({ x: b.x, y: b.y, w: b.tabW, h: L.PKG_TAB_H }); } return arr; };
    // 顶层容器（最外层祖先包；未分包类 / 接口 = 其自身框；顶层包 = 自身）
    function topContainerOf(nt) {
      if (nt.targetKind === "classifier") {
        const n = nodeById(nt.targetId); if (!n) return null;
        if (!n.packageId || !pkgBoxes[n.packageId]) return boxes[n.id] || null;
        let pk = pkgById(n.packageId), guard = 0;
        while (pk && pk.parentId && guard++ < 50) pk = pkgById(pk.parentId);
        return (pk && pkgBoxes[pk.id]) || boxes[n.id] || null;
      }
      if (nt.targetKind === "package") {
        let pk = pkgById(nt.targetId), guard = 0;
        while (pk && pk.parentId && guard++ < 50) pk = pkgById(pk.parentId);
        return (pk && pkgBoxes[pk.id]) || null;
      }
      return null;
    }
    for (const nt of notes()) {
      if (!noteTargetExists(nt)) continue;
      const m = noteMetrics(nt.text);
      const w = m.w, h = m.h;
      let x = 0, y = 0, manual = false, skipAuto = false;
      const ov = committedNotes[nt.id];
      const hasOv = ov && typeof ov.x === "number" && typeof ov.y === "number";
      const dragMe = noteDrag && noteDrag.noteId === nt.id && noteDrag.pending ? noteDrag.pending : null;
      const frozenBox = noteDrag && noteDrag.frozenNotes && !dragMe ? noteDrag.frozenNotes[nt.id] : null;
      if (dragMe) { // 正在拖动本备注：瞬态世界坐标 + 当前（冻结）shift
        manual = true; x = Math.round(dragMe.x) + shift.x; y = Math.round(dragMe.y) + shift.y;
      } else if (frozenBox) { // 拖动其它备注期间：本备注保持拖动起点快照位置（不因障碍变化跳位）
        manual = true; x = frozenBox.x; y = frozenBox.y; skipAuto = true;
      } else if (hasOv) { // 手动位置覆盖（世界坐标 + shift → 页坐标）
        manual = true; x = Math.round(ov.x) + shift.x; y = Math.round(ov.y) + shift.y;
      }
      if (!skipAuto && !manual) {
        if (nt.targetKind === "relation") {
          // 连线：锚点 = 折线长度中点；法向 n 取「朝上 / 朝右」一侧；标签近边距 24px；冲突沿 n 外移 8px；仍冲突翻到 -n 一侧
          const g = edgeGeo[nt.targetId];
          if (g) {
            const md = polylineMidpointWithDir(g.pts);
            let nx = -md.uy, ny = md.ux;
            if (ny > 0 || (ny === 0 && nx < 0)) { nx = -nx; ny = -ny; }
            const obs = noteBoxObs().concat(noteTextObs(), notePlaced, noteTabObs());
            const collides = (c) => { const r = { x: c.x, y: c.y, w, h }; return obs.some((o) => nOverlap(r, o, NOTE.CLEAR)); };
            const placeAt = (sign, dist) => {
              const half = (Math.abs(nx) * w + Math.abs(ny) * h) / 2;
              const cx = md.x + sign * nx * (dist + half), cy = md.y + sign * ny * (dist + half);
              return { x: Math.round(cx - w / 2), y: Math.round(cy - h / 2) };
            };
            let chosen = null, lastValid = null;
            for (const sign of [1, -1]) {
              let dist = NOTE.GAP;
              for (let k = 0; k <= NOTE.TRIES; k++) {
                const c = placeAt(sign, dist);
                if (c.x < 4 || c.y < 4) break; // 越出页面左 / 上边界 → 本方向作废
                lastValid = c;
                if (!collides(c)) { chosen = c; break; }
                dist += NOTE.NUDGE;
              }
              if (chosen) break;
            }
            const cand = chosen || lastValid || placeAt(-1, NOTE.GAP);
            x = cand.x; y = cand.y;
          }
        } else {
          // 类 / 接口 / 包：候选 1 = 顶层容器 R 右侧（与目标 T 顶对齐）；候选 2 = R 下方（与 T 左对齐）；候选 3 = R 左侧（与 T 顶对齐）；
          // 每个候选冲突 → 向下让位 8px（≤300 次）；仍冲突 → 全部内容最右缘 + 24 起向下让位。
          const T = nt.targetKind === "classifier" ? boxes[nt.targetId] : pkgBoxes[nt.targetId];
          const R = topContainerOf(nt);
          if (T && R) {
            const obs = noteBoxObs().concat(notePkgObs(), noteTextObs(), notePlaced);
            const collides = (c) => { const r = { x: c.x, y: c.y, w, h }; return obs.some((o) => nOverlap(r, o, NOTE.CLEAR)); };
            // 侧边候选（R 右 / 左）只在「目标顶 → 容器底」区间内向下让位（不超过 R 下缘），过界即换下一候选；
            // 容器下方候选（R 下）不限区间向下让位（页面随之长高）。
            const cands = [
              { x: Math.round(R.x + R.w + NOTE.GAP), y: Math.round(T.y), maxY: Math.round(R.y + R.h) },
              { x: Math.round(T.x), y: Math.round(R.y + R.h + NOTE.DROP_GAP), maxY: Math.round(R.y + R.h + NOTE.TRIES * NOTE.NUDGE) },
              { x: Math.round(R.x - NOTE.GAP - w), y: Math.round(T.y), maxY: Math.round(R.y + R.h) }
            ];
            let cand = null, ok = false;
            for (const base of cands) {
              if (base.x < 4) continue; // 越出页面左边界：此候选作废
              let c = { x: base.x, y: base.y };
              let hit = false;
              for (let k = 0; k <= NOTE.TRIES; k++) {
                const cy = base.y + k * NOTE.NUDGE;
                if (cy > base.maxY) break;
                c = { x: base.x, y: cy };
                if (!collides(c)) { hit = true; break; }
              }
              cand = c;
              if (hit) { ok = true; break; }
            }
            if (!ok) {
              let mr = 0;
              for (const o of obs) mr = Math.max(mr, o.x + o.w);
              let c = { x: Math.round(mr + NOTE.GAP), y: Math.round(T.y) };
              for (let k = 0; k <= NOTE.TRIES; k++) {
                if (!collides(c)) break;
                c = { x: c.x, y: Math.round(T.y) + (k + 1) * NOTE.NUDGE };
              }
              cand = c;
            }
            x = cand.x; y = cand.y;
          }
        }
      }
      const nb = { x, y, w, h, lines: m.lines, text: nt.text, manual };
      // 虚线端点：目标锚点 E = 目标上离备注标签中心 N 最近的点（关系 = 折线上离 N 最近的点；类 / 接口 / 包 = 框边界上离 N 最近的点）；
      // 备注端 S = 备注标签框上离 E 最近的点。标签中心落在目标框内时，沿「框中心 → 标签中心」射线与框边交点取 E / S。
      const ncx = nb.x + w / 2, ncy = nb.y + h / 2;
      let ex, ey;
      if (nt.targetKind === "relation") {
        const g = edgeGeo[nt.targetId];
        const p = g ? nearestPointOnPolyline({ x: ncx, y: ncy }, g.pts) : { x: ncx, y: ncy };
        ex = p.x; ey = p.y;
      } else {
        const B = nt.targetKind === "classifier" ? boxes[nt.targetId] : pkgBoxes[nt.targetId];
        if (B) {
          const inside = ncx > B.x && ncx < B.x + B.w && ncy > B.y && ncy < B.y + B.h;
          if (inside) {
            const cx = B.x + B.w / 2, cy = B.y + B.h / 2; const d = Math.hypot(ncx - cx, ncy - cy);
            if (d < 0.5) { ex = cx; ey = B.y; } else { const e2 = rectEdge({ x: cx, y: cy }, B.w, B.h, (ncx - cx) / d, (ncy - cy) / d); ex = e2.x; ey = e2.y; }
          } else {
            ex = Math.min(Math.max(ncx, B.x), B.x + B.w); ey = Math.min(Math.max(ncy, B.y), B.y + B.h);
          }
        } else { ex = ncx; ey = ncy; }
      }
      let sx, sy;
      const eInNote = ex > nb.x && ex < nb.x + w && ey > nb.y && ey < nb.y + h;
      if (eInNote) {
        const d = Math.hypot(ex - ncx, ey - ncy);
        if (d < 0.5) { sx = ncx; sy = nb.y + h; } else { const s2 = rectEdge({ x: ncx, y: ncy }, w, h, (ex - ncx) / d, (ey - ncy) / d); sx = s2.x; sy = s2.y; }
      } else {
        sx = Math.min(Math.max(ex, nb.x), nb.x + w); sy = Math.min(Math.max(ey, nb.y), nb.y + h);
      }
      nb.sx = sx; nb.sy = sy; nb.ex = ex; nb.ey = ey;
      notePlaced.push({ x, y, w, h });
      noteOut[nt.id] = nb;
    }

    // 页面尺寸：纳入备注标签框（备注把页面撑大；手动备注负坐标已计入 shift）
    let pageMaxX = maxX + shift.x, pageMaxY = maxY + shift.y;
    for (const id in noteOut) { const b = noteOut[id]; pageMaxX = Math.max(pageMaxX, b.x + b.w); pageMaxY = Math.max(pageMaxY, b.y + b.h); }
    let width = Math.max(380, Math.ceil(pageMaxX + L.MARGIN));
    let height = Math.max(240, Math.ceil(pageMaxY + L.MARGIN));
    if (frozen) { width = Math.max(width, frozen.pageW); height = Math.max(height, frozen.pageH); } // 冻结帧：页面不缩，向右 / 下超出时随内容外扩
    if (noteDrag) { width = Math.max(width, noteDrag.pageW0 || 0); height = Math.max(height, noteDrag.pageH0 || 0); } // 拖动备注帧：页面不缩
    if (routeDrag) { width = Math.max(width, routeDrag.pageW0 || 0); height = Math.max(height, routeDrag.pageH0 || 0); } // 拖动走线帧：页面不缩
    const pkgMin = {};
    pkgCache.forEach((v, k) => { pkgMin[k] = { w: v.w, h: v.h }; });

    return { width, height, boxes, pkgBoxes, pkgOrder, mmap, edgeGeo, textGeo, assocGeo, pkgMin, shift, notes: noteOut };
  }

  function unitVec(a, b) {
    const dx = b.x - a.x, dy = b.y - a.y;
    const l = Math.hypot(dx, dy) || 1;
    return { x: dx / l, y: dy / l };
  }
  function polylineMidpoint(pts) {
    if (!pts || !pts.length) return { x: 0, y: 0 };
    if (pts.length === 1) return { x: pts[0].x, y: pts[0].y };
    let total = 0;
    for (let i = 0; i < pts.length - 1; i++) total += Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
    let half = total / 2;
    for (let i = 0; i < pts.length - 1; i++) {
      const l = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
      if (half <= l && l > 0) { const t = half / l; return { x: pts[i].x + (pts[i + 1].x - pts[i].x) * t, y: pts[i].y + (pts[i + 1].y - pts[i].y) * t }; }
      half -= l;
    }
    return { x: pts[pts.length - 1].x, y: pts[pts.length - 1].y };
  }
  // v16（0.3.0 备注）：折线长度中点 + 所在线段的单位方向（关系备注默认落位的法向基准）
  function polylineMidpointWithDir(pts) {
    if (!pts || !pts.length) return { x: 0, y: 0, ux: 1, uy: 0 };
    if (pts.length === 1) return { x: pts[0].x, y: pts[0].y, ux: 1, uy: 0 };
    let total = 0;
    for (let i = 0; i < pts.length - 1; i++) total += Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
    let half = total / 2;
    for (let i = 0; i < pts.length - 1; i++) {
      const dx = pts[i + 1].x - pts[i].x, dy = pts[i + 1].y - pts[i].y;
      const l = Math.hypot(dx, dy);
      if (half <= l && l > 0) { const t = half / l; return { x: pts[i].x + dx * t, y: pts[i].y + dy * t, ux: dx / l, uy: dy / l }; }
      half -= l;
    }
    const n = pts.length;
    const lx = pts[n - 1].x - pts[n - 2].x, ly = pts[n - 1].y - pts[n - 2].y; const ll = Math.hypot(lx, ly) || 1;
    return { x: pts[n - 1].x, y: pts[n - 1].y, ux: lx / ll, uy: ly / ll };
  }
  // v16：折线上离点 pt 最近的点（逐段投影并夹紧到 [0,1]；等距取靠前段，确定性）
  function nearestPointOnPolyline(pt, pts) {
    if (!pts || !pts.length) return { x: 0, y: 0 };
    if (pts.length === 1) return { x: pts[0].x, y: pts[0].y };
    let best = null, bestD = Infinity;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      const dx = b.x - a.x, dy = b.y - a.y; const l2 = dx * dx + dy * dy;
      let t = l2 > 0 ? ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / l2 : 0;
      t = Math.max(0, Math.min(1, t));
      const px = a.x + dx * t, py = a.y + dy * t;
      const d = (pt.x - px) * (pt.x - px) + (pt.y - py) * (pt.y - py);
      if (d < bestD - 1e-9) { bestD = d; best = { x: px, y: py }; }
    }
    return best || { x: pts[0].x, y: pts[0].y };
  }
  function segHitsRect(x1, y1, x2, y2, r, pad) {
    const p0 = pad || 0;
    const minX = r.x - p0, maxX = r.x + r.w + p0, minY = r.y - p0, maxY = r.y + r.h + p0;
    const dx = x2 - x1, dy = y2 - y1;
    let t0 = 0, t1 = 1;
    const P = [-dx, dx, -dy, dy], Q = [x1 - minX, maxX - x1, y1 - minY, maxY - y1];
    for (let i = 0; i < 4; i++) {
      if (P[i] === 0) { if (Q[i] < 0) return false; continue; }
      const t = Q[i] / P[i];
      if (P[i] < 0) { if (t > t1) return false; if (t > t0) t0 = t; }
      else { if (t < t0) return false; if (t < t1) t1 = t; }
    }
    return t0 <= t1;
  }

  function rectEdge(c, w, h, ux, uy) {
    const tx = ux !== 0 ? (w / 2) / Math.abs(ux) : Infinity;
    const ty = uy !== 0 ? (h / 2) / Math.abs(uy) : Infinity;
    const t = Math.min(tx, ty);
    return { x: c.x + ux * t, y: c.y + uy * t };
  }

  // ---------- v18（Demo v10 · 0.4.0 §14）：拖动改线纯函数（世界坐标） ----------
  // 最近线段：逐段投影夹紧 [0,1]，取最小距离，平手取靠前段。
  function nearestRouteSegment(points, pt) {
    let best = null;
    for (let i = 0; i < points.length - 1; i += 1) {
      const a = points[i], b = points[i + 1];
      const dx = b.x - a.x, dy = b.y - a.y; const l2 = dx * dx + dy * dy;
      let t = l2 === 0 ? 0 : ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / l2; t = Math.max(0, Math.min(1, t));
      const x = a.x + dx * t, y = a.y + dy * t; const dist = Math.hypot(pt.x - x, pt.y - y);
      if (!best || dist < best.dist - 1e-9) best = { index: i, t, point: { x, y }, dist };
    }
    return best;
  }
  // 平移被按住的线段：curve = [S, ...折点, E]（世界坐标），segment = 命中段序号（0..curve.length−2），(dx,dy) = 世界位移
  //   无折点（自动直线）：整条平移 → 2 个新折点 [S+D, E+D]（Z 形）
  //   首段（k≥1）：[S+D, W0+D, W1, …]（在框侧插 1 个新折点 + 平移相邻折点）；达上限 → 移动 W0
  //   末段：对称 [ …, Wk−1+D, E+D]；达上限 → 移动 Wk−1
  //   中间段：两点同移 [ …, Wseg−1+D, Wseg+D, … ]
  function translateRouteSegment(curve, segment, dx, dy) {
    const k = curve.length - 2; // 折点数
    const W = curve.slice(1, -1);
    const S = curve[0], E = curve[curve.length - 1];
    const mv = (p) => ({ x: p.x + dx, y: p.y + dy });
    let out;
    if (k <= 0) {
      out = [mv(S), mv(E)];
    } else if (segment <= 0) {
      out = (k + 1 <= ROUTE_MAX) ? [mv(S), mv(W[0]), ...W.slice(1)] : [mv(W[0]), ...W.slice(1)];
    } else if (segment >= k) {
      out = (k + 1 <= ROUTE_MAX) ? [...W.slice(0, k - 1), mv(W[k - 1]), mv(E)] : [...W.slice(0, k - 1), mv(W[k - 1])];
    } else {
      out = W.map((p, i) => (i === segment - 1 || i === segment) ? mv(p) : { x: p.x, y: p.y });
    }
    return clampRoutePts(out);
  }
  function moveRoutePoint(waypoints, index, dx, dy) { return clampRoutePts(waypoints.map((p, i) => (i === index ? { x: p.x + dx, y: p.y + dy } : { x: p.x, y: p.y }))); }
  function removeRoutePoint(waypoints, index) { return waypoints.filter((_, i) => i !== index).map((p) => ({ x: p.x, y: p.y })); }
  // 双击折点手柄 → 删除该折点；删到 0 个 → 恢复自动走线
  function deleteRoutePointKey(key) {
    const ci = key.lastIndexOf(":"); const eid = key.slice(0, ci); const idx = +key.slice(ci + 1);
    const wp = routeOf(eid); if (!wp || !(idx >= 0 && idx < wp.length)) return;
    const rest = removeRoutePoint(wp, idx);
    if (rest.length) { setRelationRoute(eid, rest); save(); select({ type: "edge", id: eid }); showToast("已删除折点（走线已保存、导出同步）", 2800); }
    else { clearRelationRoute(eid); save(); select({ type: "edge", id: eid }); showToast("已恢复自动走线", 2800); }
  }

  // ============================================================
  // v19（Demo v11 · 0.5.0 §17）：图形防重叠 —— 避让间隙 8px + 就近避让落位（合法化在提交时写回 layout 覆盖）
  //  - 图形 = 类 / 接口框 + 包框（根包 / 子包）。备注不算（允许压别人 / 被压）；关系线 / 标签 / 多重度不在范围。
  //  - 合法 = 任意两个非包含关系的图形间隙 ≥ 8px（两框间距 < 8px 即冲突：等价于两框各外扩 4px 后相交）；包含豁免（节点在所属包 / 祖先包内、子包在祖先包内不算；
  //    自动布局的父子内边距天然 ≥ 16 / 34）。
  //  - 只在「提交时」合法化：拖动松手 / 改大小松手 / 新建 / 内容变化 / 改归属 / 打开工程；写回既有 layout.classifiers / packages，无新字段。
  // ============================================================
  function isManualNode(id) { const lc = model && model.layout && model.layout.classifiers; return !!(lc && Object.prototype.hasOwnProperty.call(lc, id)); }
  function isManualPkg(id) { const lp = model && model.layout && model.layout.packages; return !!(lp && Object.prototype.hasOwnProperty.call(lp, id)); }
  function kindOfKey(k) { const i = k.indexOf(":"); return k.slice(0, i); }
  function idOfKey(k) { const i = k.indexOf(":"); return k.slice(i + 1); }
  function shapesFromLayout(lay) {
    const arr = [];
    for (const n of nodes()) { const b = lay.boxes && lay.boxes[n.id]; if (b) arr.push({ key: "node:" + n.id, kind: "node", id: n.id, x: b.x, y: b.y, w: b.w, h: b.h, rank: arr.length }); }
    for (const pid of lay.pkgOrder || []) { if (!pid) continue; const b = lay.pkgBoxes && lay.pkgBoxes[pid]; if (b) arr.push({ key: "pkg:" + pid, kind: "pkg", id: pid, x: b.x, y: b.y, w: b.w, h: b.h, rank: arr.length }); }
    return arr;
  }
  function rectsConflict(a, b, gap) { const g = gap == null ? AVOID_GAP : gap; return a.x < b.x + b.w + g && a.x + a.w + g > b.x && a.y < b.y + b.h + g && a.y + a.h + g > b.y; }
  // 包 pkgId 是否为图形 sh 的祖先容器：sh 是节点 → 其所属包及祖先；sh 是包 → 其父包及祖先
  function shapeIsInPkg(pkgId, sh) {
    let pid = null;
    if (sh.kind === "node") { const n = nodeById(sh.id); pid = n ? (n.packageId || null) : null; }
    else { const p = pkgById(sh.id); pid = p ? (p.parentId || null) : null; }
    let guard = 0;
    while (pid && guard++ < 100) { if (pid === pkgId) return true; const p = pkgById(pid); pid = p ? (p.parentId || null) : null; }
    return false;
  }
  // 冲突判定：包含豁免（节点在所属包 / 祖先包内、子包在祖先包内不算 —— 父子内边距天然 ≥ 16 / 34）；其余任意两个图形间隙 < 8px 即冲突
  function shapesConflict(a, b) {
    if (a.kind === "pkg" && shapeIsInPkg(a.id, b)) return false;
    if (b.kind === "pkg" && shapeIsInPkg(b.id, a)) return false;
    return rectsConflict(a, b);
  }
  function firstConflict(shapes) {
    for (let i = 0; i < shapes.length; i += 1) for (let j = i + 1; j < shapes.length; j += 1) if (shapesConflict(shapes[i], shapes[j])) return [shapes[i], shapes[j]];
    return null;
  }
  // 布局里全部冲突对（key 对；自检 / 测试用）：[] = 合法
  function layoutConflicts(lay) {
    const s = shapesFromLayout(lay || computeLayout()); const out = [];
    for (let i = 0; i < s.length; i += 1) for (let j = i + 1; j < s.length; j += 1) if (shapesConflict(s[i], s[j])) out.push([s[i].key, s[j].key]);
    return out;
  }
  // 「单元」= 一起移动 / 一起让位的最小实体：
  //   手动覆盖的节点 → 该节点自身；手动覆盖的包 → 整包子树（手动子包相对坐标随动）；自动根包 → 整包；包内自动节点 / 自动子包 → 所属包所在单元。
  // 返回单元头（head）的 key（"node:id" / "pkg:id"）。
  function unitKeyFor(kind, id) {
    if (kind === "node") {
      if (isManualNode(id)) return "node:" + id;
      const n = nodeById(id); if (!n || !n.packageId) return "node:" + id; // 未分包自动节点：自身
      let pid = n.packageId, guard = 0;
      while (pid && guard++ < 100) { const p = pkgById(pid); if (!p) break; if (isManualPkg(p.id) || !p.parentId) return "pkg:" + p.id; pid = p.parentId; }
      return "node:" + id;
    }
    if (isManualPkg(id)) return "pkg:" + id;
    const p = pkgById(id); if (!p || !p.parentId) return "pkg:" + id;
    let pid = p.parentId, guard = 0;
    while (pid && guard++ < 100) { const pp = pkgById(pid); if (!pp) break; if (isManualPkg(pp.id) || !pp.parentId) return "pkg:" + pp.id; pid = pp.parentId; }
    return "pkg:" + id;
  }
  function shapeUnitKey(sh) { return unitKeyFor(sh.kind, sh.id); }
  function unitIsManual(k) { return kindOfKey(k) === "node" ? isManualNode(idOfKey(k)) : isManualPkg(idOfKey(k)); }
  function unitRank(k, shapes) { const s = shapes.find((x) => x.key === k); return s ? s.rank : 0; }
  // 为让位者找最近空位并写回 layout 覆盖：以当前位置为原点，按 8px 栅格由近到远（等距先上后下、先左后右）搜索；
  // 障碍 = 所有其它图形（排除 自身 / 祖先包（帧随内容扩充）/ 自身后代（随包一起动））；包内元素候选须满足内边距 ≥ 16 / 34（右 / 下可超出，包随之扩充）；根级为世界坐标。
  // 搜索上限 320 环（2560px），仍无 → 兜底 x = max(minRelX, max(障碍右缘 + 8)) + 8（即障碍最右缘 + 16px）、y = max(minRelY, 当前 y)；写回覆盖时保留既有手动 w/h。
  function placeMoverAvoid(sh, lay) {
    const isNode = sh.kind === "node";
    const n = isNode ? nodeById(sh.id) : null;
    const p = isNode ? null : pkgById(sh.id);
    const parentId = isNode ? (n && n.packageId) : (p && p.parentId);
    const parentBox = parentId && lay.pkgBoxes[parentId] ? lay.pkgBoxes[parentId] : null;
    const shift = lay.shift || { x: 0, y: 0 };
    const originX = parentBox ? parentBox.x : shift.x, originY = parentBox ? parentBox.y : shift.y;
    const curX = Math.round(sh.x - originX), curY = Math.round(sh.y - originY);
    const w = sh.w, h = sh.h;
    const exclude = new Set([sh.key]);
    { let pk = parentId ? pkgById(parentId) : null, guard = 0; while (pk && guard++ < 100) { exclude.add("pkg:" + pk.id); pk = pk.parentId ? pkgById(pk.parentId) : null; } }
    if (!isNode) { const dead = descendantsOfPkg(sh.id); for (const id of dead) exclude.add("pkg:" + id); for (const nn of nodes()) if (nn.packageId && dead.has(nn.packageId)) exclude.add("node:" + nn.id); }
    const obs = [];
    for (const s of shapesFromLayout(lay)) { if (exclude.has(s.key)) continue; obs.push({ x: s.x - originX, y: s.y - originY, w: s.w, h: s.h }); }
    const minRelX = parentBox ? L.PKG_PAD : -NODE_CLAMP;
    const minRelY = parentBox ? (L.PKG_TAB_H + L.PKG_PAD_TOP) : -NODE_CLAMP;
    const fits = (cx, cy) => {
      if (cx < minRelX || cy < minRelY) return false;
      const r = { x: cx, y: cy, w, h };
      for (const o of obs) if (rectsConflict(r, o)) return false;
      return true;
    };
    let res = null;
    if (fits(curX, curY)) res = { x: curX, y: curY };
    for (let k = 1; k <= AVOID_RINGS && !res; k += 1) {
      const cells = [];
      for (let dx = -k; dx <= k; dx += 1) for (let dy = -k; dy <= k; dy += 1) { if (Math.max(Math.abs(dx), Math.abs(dy)) !== k) continue; cells.push([dx, dy]); }
      cells.sort((a, b) => (a[0] * a[0] + a[1] * a[1]) - (b[0] * b[0] + b[1] * b[1]) || a[1] - b[1] || a[0] - b[0]);
      for (const c of cells) { const cx = curX + c[0] * AVOID_STEP, cy = curY + c[1] * AVOID_STEP; if (fits(cx, cy)) { res = { x: cx, y: cy }; break; } }
    }
    if (!res) { let mr = minRelX; for (const o of obs) mr = Math.max(mr, o.x + o.w + AVOID_GAP); res = { x: mr + AVOID_GAP, y: Math.max(minRelY, curY) }; }
    const layStore = ensureLayout();
    const store = isNode ? layStore.classifiers : layStore.packages;
    const prev = store[sh.id] || {};
    const rec = { x: Math.max(-NODE_CLAMP, Math.min(NODE_CLAMP, Math.round(res.x))), y: Math.max(-NODE_CLAMP, Math.min(NODE_CLAMP, Math.round(res.y))) };
    if (typeof prev.w === "number") rec.w = prev.w;
    if (typeof prev.h === "number") rec.h = prev.h;
    store[sh.id] = rec;
  }
  // 避让主流程：循环「算布局 → 找第一对冲突 → 选让位者 → 就近挪到空位（写回 layout 覆盖）」，直到合法或达上限。
  //  activeKeys：本次操作对象（"node:" / "pkg:" + id 数组或 Set）。
  //  opts.push = true（改大小）：主动图形 + 其祖先包框保持不动，被压到的其它图形（形状级）各自让位到最近空位；
  //  否则（默认）：让位规则 ① 自动流 / 锚定单元（无手动覆盖）不让位 → 手动覆盖单元让位；② 本次操作对象所在单元让位；③ 文档序靠后的单元让位。
  // 返回 { count, moved:[keys] }
  function legalizeOverlaps(activeKeys, opts) {
    const o = opts || {};
    const activeList = activeKeys ? (activeKeys instanceof Set ? Array.from(activeKeys) : activeKeys) : [];
    const activeUnits = new Set(activeList.map((k) => unitKeyFor(kindOfKey(k), idOfKey(k))));
    let keepShapes = null;
    if (o.push) {
      // 保留侧（保持不动）：主动图形自身 + 其祖先包框 +（主动是包时）其全部后代形状
      keepShapes = new Set();
      const addAnc = (pid) => { let guard = 0; while (pid && guard++ < 100) { keepShapes.add("pkg:" + pid); const p = pkgById(pid); pid = p ? (p.parentId || null) : null; } };
      for (const k of activeList) {
        keepShapes.add(k);
        const kind = kindOfKey(k), id = idOfKey(k);
        if (kind === "node") { const n = nodeById(id); addAnc(n ? (n.packageId || null) : null); }
        else {
          const p = pkgById(id);
          if (p) {
            addAnc(p.parentId || null);
            const dead = descendantsOfPkg(id);
            for (const d of dead) keepShapes.add("pkg:" + d);
            for (const nn of nodes()) if (nn.packageId && dead.has(nn.packageId)) keepShapes.add("node:" + nn.id);
          }
        }
      }
    }
    const moved = [];
    if (!model) return { count: 0, moved };
    let steps = 0;
    while (steps < AVOID_MAX_MOVES) {
      const lay = computeLayout();
      const shapes = shapesFromLayout(lay);
      const pair = firstConflict(shapes);
      if (!pair) break;
      let moverShape = null;
      if (keepShapes && keepShapes.size) {
        const ka = keepShapes.has(pair[0].key), kb = keepShapes.has(pair[1].key);
        if (ka !== kb) {
          const other = ka ? pair[1] : pair[0];
          const ou = shapeUnitKey(other);
          // 被压者属于独立单元（其它包）→ 整包让位；被压者是保留包内的自动兄弟节点 / 子包 → 仅该形状让位（钉住为手动位置）
          if (!keepShapes.has(ou)) moverShape = shapes.find((s) => s.key === ou) || other;
          else moverShape = other;
        }
      }
      if (!moverShape) {
        const ua = shapeUnitKey(pair[0]), ub = shapeUnitKey(pair[1]);
        if (ua === ub) break; // 同一单元内部冲突（自动布局不变量被破坏）：停止，避免死循环
        const mkA = unitIsManual(ua), mkB = unitIsManual(ub);
        let moverUnit;
        if (mkA !== mkB) moverUnit = mkA ? ua : ub;
        else if (activeUnits.has(ua) !== activeUnits.has(ub)) moverUnit = activeUnits.has(ua) ? ua : ub;
        else moverUnit = unitRank(ua, shapes) > unitRank(ub, shapes) ? ua : ub;
        // v20（§17.3 让位单元校验，Arc #75 交叉核对 三）：选中的单元不能「让了等于没让」——
        //  (a) 单元是包 pkg:U 且冲突另一方在 U 的子树内（手动包 P 内的手动节点 vs 同包自动节点等）→ 整包平移不改变相对位置 → 改选另一方单元；
        //  (b) push 模式（改大小）保留侧不让位：选中的单元在 keepShapes → 改选另一方单元；另一方也在 keepShapes → 停止。
        let side = moverUnit === ua ? 0 : 1;
        const unitShape = (u) => shapes.find((s) => s.key === u) || null;
        let ms = unitShape(moverUnit);
        if (ms && ms.kind === "pkg" && shapeIsInPkg(ms.id, pair[1 - side])) { side = 1 - side; moverUnit = side === 0 ? ua : ub; ms = unitShape(moverUnit); }
        if (ms && keepShapes && keepShapes.size && keepShapes.has(moverUnit)) {
          const ou = side === 0 ? ub : ua;
          if (keepShapes.has(ou)) ms = null; else { side = 1 - side; moverUnit = ou; ms = unitShape(moverUnit); }
        }
        moverShape = ms;
      }
      if (!moverShape) break;
      placeMoverAvoid(moverShape, lay);
      moved.push(moverShape.key);
      steps += 1;
    }
    return { count: moved.length, moved };
  }
  function avoidNames(movedKeys) {
    const seen = new Set(); const names = [];
    for (const k of movedKeys || []) {
      if (seen.has(k)) continue; seen.add(k);
      if (kindOfKey(k) === "node") { const n = nodeById(idOfKey(k)); if (n) names.push("「" + nodeLabel(n) + "」"); }
      else { const p = pkgById(idOfKey(k)); if (p) names.push("「" + ((p.name || "").trim() || "未命名包") + "」包"); }
    }
    return names;
  }
  function avoidToastMsg(av) { return "已自动避让重叠：" + avoidNames(av && av.moved).join("、") + " 移到最近空位（位置已保存、导出同步；「重置布局」可恢复自动布局）"; }
  function avoidToastSuffix(av) { return av && av.count ? "；已自动避让重叠：" + avoidNames(av.moved).join("、") + " 移到最近空位" : ""; }

  // ---------- 关系标签与多重度文本几何（v4 贴边规则；预览与导出共用） ----------
  // 旧坐标规则保留：关系标签放在连线中点（或折线最长段中点）的旁侧。
  function edgeLabelGeometry(e, g) {
    const label = (e.label || "").trim();
    if (!label) return null;
    const w = textW(label, 11.5, "600");
    const h = 15;
    const { pts, polyline } = g; const n = pts.length;
    if (polyline) {
      let best = 0, bestLen = -1;
      for (let i = 0; i < n - 1; i++) { const l = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y); if (l > bestLen) { bestLen = l; best = i; } }
      const a = pts[best], b = pts[best + 1];
      const u = unitVec(a, b); const p = { x: -u.y, y: u.x };
      if (Math.abs(u.x) < 0.5) {
        const x = (a.x + b.x) / 2 + 9, y = (a.y + b.y) / 2;
        return { text: label, anchor: "start", x, y, w, h, box: { x, y: y - h / 2, w, h } };
      }
      const mx = (a.x + b.x) / 2 - p.x * 10, my = (a.y + b.y) / 2 - p.y * 10;
      return { text: label, anchor: "middle", x: mx, y: my, w, h, box: { x: mx - w / 2, y: my - h / 2, w, h } };
    }
    if (Math.abs(g.ux) < 0.4) {
      const x = (g.sx + g.tx) / 2 + 10, y = (g.sy + g.ty) / 2 + 1;
      return { text: label, anchor: "start", x, y, w, h, box: { x, y: y - h / 2, w, h } };
    }
    const mx = (g.sx + g.tx) / 2 - g.px * 10, my = (g.sy + g.ty) / 2 - g.py * 10;
    return { text: label, anchor: "middle", x: mx, y: my, w, h, box: { x: mx - w / 2, y: my - h / 2, w, h } };
  }
  const MULT_BOX_H = 16;
  function multBoxWidth(text) { return Math.round(textW(text, 10.5, "400")) + 10; }
  // 多重度贴边矩形（对齐 #25 §2.2）：
  //  - 端点 P；U = 离开端点的单位方向（from: startU；to: -endU）；S = rot(U) = (-U.y, U.x)。
  //  - 文本近边距端点沿边 gap=4px、距线 sideGap=4px（端点带标记时 8px）；hu/hs 为文本矩形在 U/S 上的半投影。
  //  - 直线边两端 U 相反 → 天然分置连线两侧；候选顺序 (S,4) → (-S,4) → (S,10) → (-S,10)，取首个与类框 / 本关系标签 / 另一端多重度框无相交者，否则取相交面积最小者。
  function multBoxGeometry(which, text, e, g, labelGeo, otherBox, nodeRects) {
    const P = which === "from" ? { x: g.sx, y: g.sy } : { x: g.tx, y: g.ty };
    const U = which === "from" ? g.startU : { x: -g.endU.x, y: -g.endU.y };
    const S = { x: -U.y, y: U.x };
    const w = multBoxWidth(text), h = MULT_BOX_H;
    const hu = Math.abs(U.x) * w / 2 + Math.abs(U.y) * h / 2;
    const hs = Math.abs(S.x) * w / 2 + Math.abs(S.y) * h / 2;
    const hasMarker = which === "from" ? (e.kind === "aggregation" || e.kind === "composition") : (e.kind === "inheritance" || e.kind === "realization" || e.kind === "dependency");
    const sideGap = hasMarker ? 8 : 4;
    const candidates = [{ s: 1, gap: 4 }, { s: -1, gap: 4 }, { s: 1, gap: 10 }, { s: -1, gap: 10 }];
    const obstacles = [];
    for (const r of nodeRects) obstacles.push({ x: r.x - 2, y: r.y - 2, w: r.w + 4, h: r.h + 4 });
    if (labelGeo) obstacles.push({ x: labelGeo.box.x - 2, y: labelGeo.box.y - 2, w: labelGeo.box.w + 4, h: labelGeo.box.h + 4 });
    if (otherBox) obstacles.push({ x: otherBox.x - 2, y: otherBox.y - 2, w: otherBox.w + 4, h: otherBox.h + 4 });
    let best = null;
    for (const c of candidates) {
      const cx = P.x + U.x * (c.gap + hu) + S.x * c.s * (sideGap + hs);
      const cy = P.y + U.y * (c.gap + hu) + S.y * c.s * (sideGap + hs);
      const box = { x: cx - w / 2, y: cy - h / 2, w, h };
      let area = 0;
      for (const o of obstacles) area += rectOverlapArea(box, o);
      const cand = { cx, cy, w, h, box, area };
      if (!best || area < best.area) best = cand;
      if (area === 0) return cand;
    }
    return best;
  }
  function rectOverlapArea(a, b) { const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x); const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y); return w > 0 && h > 0 ? w * h : 0; }
  // 关系标签让位：沿远离连线的法向外移 d（仅在多重度与标签无法通过翻侧/外移避让时作为兜底）
  function shiftLabelGeometry(base, g, d) {
    const { pts, polyline } = g; const n = pts.length;
    let nx = 0, ny = 0;
    if (polyline) {
      let best = 0, bestLen = -1;
      for (let i = 0; i < n - 1; i++) { const l = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y); if (l > bestLen) { bestLen = l; best = i; } }
      const a = pts[best], b = pts[best + 1]; const u = unitVec(a, b); const p = { x: -u.y, y: u.x };
      if (Math.abs(u.x) < 0.5) { nx = 1; ny = 0; } else { nx = -p.x; ny = -p.y; }
    } else if (Math.abs(g.ux) < 0.4) { nx = 1; ny = 0; }
    else { nx = -g.px; ny = -g.py; }
    const x = base.x + nx * d, y = base.y + ny * d;
    const bx = base.anchor === "start" ? x : x - base.w / 2, by = y - base.h / 2;
    return { text: base.text, anchor: base.anchor, x, y, w: base.w, h: base.h, box: { x: bx, y: by, w: base.w, h: base.h } };
  }
  function computeEdgeTextGeometry({ edgeGeo, boxes }) {
    const out = {};
    for (const e of edges()) {
      const g = edgeGeo[e.id]; if (!g) continue;
      const baseLabel = edgeLabelGeometry(e, g);
      const fm = (e.fromMult || "").trim(), tm = (e.toMult || "").trim();
      // 候选序列：先按基准标签位置摆放两端多重度（from → to）；若仍有相交且有标签，则把标签法向外移 12/24/36/48px（不压类框）重试，取首个零相交者，否则取相交面积最小者
      const attempt = (lbl) => {
        const mf = fm ? multBoxGeometry("from", fm, e, g, lbl, null, boxes) : null;
        const mt = tm ? multBoxGeometry("to", tm, e, g, lbl, mf ? mf.box : null, boxes) : null;
        return { label: lbl, mf, mt, area: (mf ? mf.area : 0) + (mt ? mt.area : 0) };
      };
      let best = attempt(baseLabel);
      if (best.area > 0 && baseLabel) {
        for (const d of [12, 24, 36, 48]) {
          const shifted = shiftLabelGeometry(baseLabel, g, d);
          if (boxes.some((r) => rectOverlapArea(shifted.box, r) > 0)) continue;
          const att = attempt(shifted);
          if (att.area < best.area) { best = att; if (att.area === 0) break; }
        }
      }
      out[e.id] = { label: best.label, mults: {} };
      if (best.mf) out[e.id].mults.from = best.mf;
      if (best.mt) out[e.id].mults.to = best.mt;
    }
    return out;
  }

  // ============================================================
  // SVG 预览渲染
  // ============================================================
  function f1(n) { return (Math.round(n * 10) / 10).toString(); }

  function renderPreview() {
    if (activeView === "usecase") { renderUcPreview(); return; }
    layoutInfo = computeLayout();
    const info = layoutInfo;
    const svg = els.diagram;
    const empty = nodes().length === 0 && pkgs().length === 0;
    els.emptyState.hidden = !empty;
    svg.style.display = empty ? "none" : "block";
    updateZoomUi(empty);
    if (empty) { if (renameUi) closeRenameUi(); svg.innerHTML = ""; els.canvasCaption.textContent = "实时预览 · 类图（与导出 .drawio 同布局）"; return; }
    svg.setAttribute("viewBox", "0 0 " + info.width + " " + info.height);
    // 画布缩放：SVG 按 layout × zoom 显式像素渲染（viewBox 不变，矢量清晰；仅视图，不影响导出）
    svg.setAttribute("width", Math.round(info.width * ui.zoom));
    svg.setAttribute("height", Math.round(info.height * ui.zoom));
    svg.style.width = Math.round(info.width * ui.zoom) + "px";
    svg.style.height = Math.round(info.height * ui.zoom) + "px";
    const out = [];

    // 1) 包框（父在前）
    const drawn = new Set();
    function drawPkg(pid) {
      if (drawn.has(pid)) return;
      const p = pkgById(pid); const b = info.pkgBoxes[pid];
      if (!p || !b) return;
      if (p.parentId && info.pkgBoxes[p.parentId]) drawPkg(p.parentId);
      drawn.add(pid);
      const selected = sel && sel.type === "pkg" && sel.id === pid;
      out.push('<g class="pkg-frame' + (selected ? " is-selected" : "") + '" data-pkg="' + esc(pid) + '">');
      out.push('<rect class="pkg-box" x="' + b.x + '" y="' + b.y + '" width="' + b.w + '" height="' + b.h + '" rx="6" fill="rgba(255,255,255,0.55)" stroke="' + COLORS.pkgLine + '" stroke-width="1.3"/>');
      const tx = b.x, ty = b.y, tw = b.tabW, th = L.PKG_TAB_H;
      const r = 5;
      out.push('<path class="pkg-tab" d="M ' + f1(tx + 1) + " " + f1(ty + th) + " L " + f1(tx + 1) + " " + f1(ty + r) + " Q " + f1(tx + 1) + " " + f1(ty + 1) + " " + f1(tx + 1 + r) + " " + f1(ty + 1) + " L " + f1(tx + tw - 1 - r) + " " + f1(ty + 1) + " Q " + f1(tx + tw - 1) + " " + f1(ty + 1) + " " + f1(tx + tw - 1) + " " + f1(ty + r) + " L " + f1(tx + tw - 1) + " " + f1(ty + th) + ' Z" fill="' + COLORS.pkgTab + '" stroke="' + COLORS.pkgLine + '" stroke-width="1.2"/>');
      out.push('<text x="' + f1(tx + tw / 2) + '" y="' + f1(ty + th / 2 + 0.5) + '" text-anchor="middle" dominant-baseline="central" font-size="11.5" font-weight="700" fill="' + COLORS.pkgText + '">' + esc(fitText(b.tabLabel, 11.5, tw - 14, "700")) + "</text>");
      // v7（#45）：包标签热区 —— 双击进入内联改名
      out.push('<rect class="name-hit" data-name-hit="pkg:' + esc(pid) + '" x="' + f1(tx + 1) + '" y="' + f1(ty + 1) + '" width="' + f1(Math.max(8, tw - 2)) + '" height="' + f1(th - 1) + '" rx="4" fill="transparent" pointer-events="all"/>');
      out.push("</g>");
    }
    for (const p of pkgs().filter((x) => !x.parentId)) for (const id of collectPkgPreorder(p.id)) drawPkg(id);

    // 2) 关系（线 + 标记 + 标签 + 多重度）
    for (const e of edges()) {
      const g = info.edgeGeo[e.id];
      if (!g) continue;
      out.push(edgeSvg(e, g, sel && sel.type === "edge" && sel.id === e.id));
    }

    // 3) 类 / 接口节点
    for (const n of nodes()) {
      const b = info.boxes[n.id]; const m = info.mmap.get(n.id);
      if (!b) continue;
      out.push(nodeSvg(n, b, m, sel && sel.type === "node" && sel.id === n.id));
    }

    // 4) 选中包的 8 向缩放（改大小）手柄（屏幕尺寸恒定：随缩放反比换算）
    if (sel && sel.type === "pkg" && info.pkgBoxes[sel.id]) {
      const b = info.pkgBoxes[sel.id];
      const hs = Math.max(4, Math.min(18, 8 / ui.zoom));
      const dirs = [
        ["nw", b.x, b.y, "nwse-resize"], ["n", b.x + b.w / 2, b.y, "ns-resize"], ["ne", b.x + b.w, b.y, "nesw-resize"],
        ["e", b.x + b.w, b.y + b.h / 2, "ew-resize"], ["se", b.x + b.w, b.y + b.h, "nwse-resize"], ["s", b.x + b.w / 2, b.y + b.h, "ns-resize"],
        ["sw", b.x, b.y + b.h, "nesw-resize"], ["w", b.x, b.y + b.h / 2, "ew-resize"]
      ];
      out.push('<g class="pkg-handles" data-pkg-handles="' + esc(sel.id) + '">');
      for (const [dir, px, py, cur] of dirs) {
        out.push('<rect class="pkg-handle" data-handle="' + esc(sel.id) + "|" + dir + '" x="' + f1(px - hs / 2) + '" y="' + f1(py - hs / 2) + '" width="' + f1(hs) + '" height="' + f1(hs) + '" rx="1.5" stroke-width="' + f1(1.4 / Math.max(0.5, ui.zoom) + 0.6) + '" style="cursor:' + cur + '"/>');
      }
      out.push("</g>");
    }
    // 4b) v15（③a 预案 a）：选中类 / 接口的 8 向改大小手柄（样式同包手柄；屏幕尺寸恒定）
    if (sel && sel.type === "node" && info.boxes[sel.id]) {
      const b = info.boxes[sel.id];
      const hs = Math.max(4, Math.min(18, 8 / ui.zoom));
      const dirs = [
        ["nw", b.x, b.y, "nwse-resize"], ["n", b.x + b.w / 2, b.y, "ns-resize"], ["ne", b.x + b.w, b.y, "nesw-resize"],
        ["e", b.x + b.w, b.y + b.h / 2, "ew-resize"], ["se", b.x + b.w, b.y + b.h, "nwse-resize"], ["s", b.x + b.w / 2, b.y + b.h, "ns-resize"],
        ["sw", b.x, b.y + b.h, "nesw-resize"], ["w", b.x, b.y + b.h / 2, "ew-resize"]
      ];
      out.push('<g class="node-handles" data-node-handles="' + esc(sel.id) + '">');
      for (const [dir, px, py, cur] of dirs) {
        out.push('<rect class="pkg-handle node-handle" data-node-handle="' + esc(sel.id) + "|" + dir + '" x="' + f1(px - hs / 2) + '" y="' + f1(py - hs / 2) + '" width="' + f1(hs) + '" height="' + f1(hs) + '" rx="1.5" stroke-width="' + f1(1.4 / Math.max(0.5, ui.zoom) + 0.6) + '" style="cursor:' + cur + '"/>');
      }
      out.push("</g>");
    }

    // 4c) v17（v9）：＋ 把手透明命中层（屏幕恒定半径 LNK.HIT_R；在 8 个改大小手柄之上、备注层之下；隐藏时 pointer-events none 不拦截点击）
    out.push('<g class="lnk-hit-layer">');
    for (const n of nodes()) {
      const b = info.boxes[n.id]; const m = info.mmap.get(n.id);
      if (!b || !m) continue;
      const isSel = !!(sel && sel.type === "node" && sel.id === n.id);
      out.push('<circle class="lnk-hit' + (isSel ? " is-sel" : "") + '" data-lnk-hit="' + esc(n.id) + '" cx="' + f1(b.x + b.w) + '" cy="' + f1(b.y + m.headerH / 2) + '" r="' + f1(LNK.HIT_R / (ui.zoom || 1)) + '" fill="transparent"/>');
    }
    out.push("</g>");

    // 4d) v18（Demo v10 · 0.4.0 §14）：选中关系且有手动走线 → 折点手柄层（在 ＋ 命中层之上、备注层之下；可见圆 / 透明热区屏幕恒定 ÷ zoom）
    if (sel && sel.type === "edge" && info.edgeGeo[sel.id]) {
      const eg = info.edgeGeo[sel.id];
      const rwp = (drag && drag.active && drag.relationId === sel.id && drag.pending && (drag.kind === "route-move" || drag.kind === "route-point-move")) ? drag.pending : routeOf(sel.id);
      if (eg.manual && rwp && rwp.length) {
        const zz = ui.zoom || 1;
        const vr = ROUTE_R.VIS / zz, hr = ROUTE_R.HIT / zz;
        const draggingIdx = drag && drag.active && drag.kind === "route-point-move" && drag.relationId === sel.id ? drag.index : -1;
        out.push('<g class="route-handles" data-route-handles="' + esc(sel.id) + '">');
        for (let i = 0; i < rwp.length; i += 1) {
          const px = eg.pts[i + 1].x, py = eg.pts[i + 1].y;
          out.push('<circle class="route-dot' + (draggingIdx === i ? " is-dragging" : "") + '" cx="' + f1(px) + '" cy="' + f1(py) + '" r="' + f1(vr) + '" fill="#ffffff" stroke="' + COLORS.accent + '" stroke-width="' + f1(1.4 / zz) + '"/>');
          out.push('<circle class="route-hit" data-route-point="' + esc(sel.id + ":" + i) + '" cx="' + f1(px) + '" cy="' + f1(py) + '" r="' + f1(hr) + '" fill="transparent" style="cursor:move"/>');
        }
        out.push("</g>");
      }
    }

    // 3b) v16（0.3.0 备注）：虚线连接 + 紫色便签标签（最上层：在节点 / 包手柄 / 节点手柄 / ＋ 命中层之上，按 model.notes 顺序；与正式插件一致）
    for (const nt of notes()) {
      const nb = info.notes && info.notes[nt.id];
      if (!nb) continue;
      out.push(noteSvg(nt, nb, sel && sel.type === "note" && sel.id === nt.id));
    }

    svg.innerHTML = out.join("");
    lnkResync(); // v17：SVG 重建后恢复 ＋ 把手显示状态
    els.canvasCaption.textContent = "实时预览 · 类图（与导出 .drawio 同布局 · " + info.width + "×" + info.height + "）";
    if (renameUi) positionRenameInput(); // v7（#45）：内联改名输入框跟随布局 / 缩放重定位
    if (memberUi) positionMemberInput(); // v15（#43）：新增属性 / 方法输入行跟随布局 / 缩放重定位
    if (noteEditUi) positionNoteEditInput(); // v16：备注内联编辑输入框跟随布局 / 缩放重定位
  }

  // v16（0.3.0 备注）：备注标签 + 虚线（紫色圆角标签；虚线 #9c85d6 1.2px dash 4 3，与关联类虚线 #475569 1.5px dash 6 4 可区分）
  function noteSvg(nt, nb, selected) {
    const w = nb.w, h = nb.h;
    const out = [];
    out.push('<g class="note-group' + (selected ? " is-selected" : "") + '" data-note="' + esc(nt.id) + '" data-note-target="' + esc(nt.targetKind + ":" + nt.targetId) + '">');
    out.push('<line class="note-link-halo" data-note-link="' + esc(nt.id) + '" x1="' + f1(nb.sx) + '" y1="' + f1(nb.sy) + '" x2="' + f1(nb.ex) + '" y2="' + f1(nb.ey) + '" stroke="transparent" stroke-width="10" pointer-events="stroke"/>');
    out.push('<line class="note-link" x1="' + f1(nb.sx) + '" y1="' + f1(nb.sy) + '" x2="' + f1(nb.ex) + '" y2="' + f1(nb.ey) + '" stroke="' + NOTE_COLORS.link + '" stroke-width="1.2" stroke-dasharray="4 3" stroke-linecap="round" pointer-events="none"/>');
    out.push('<g class="note-tag" data-note-tag="' + esc(nt.id) + '" transform="translate(' + nb.x + "," + nb.y + ')">');
    out.push('<rect class="note-box" x="0" y="0" width="' + w + '" height="' + h + '" rx="4" fill="' + NOTE_COLORS.fill + '" stroke="' + NOTE_COLORS.stroke + '" stroke-width="1.2"/>');
    const spans = [];
    for (let i = 0; i < nb.lines.length; i++) {
      const ty = NOTE.PAD_Y + i * NOTE.LINE_H + NOTE.LINE_H / 2;
      spans.push('<tspan x="' + NOTE.PAD_X + '" y="' + f1(ty) + '">' + esc(nb.lines[i]) + "</tspan>");
    }
    out.push('<text class="note-text" font-size="' + NOTE.FS + '" fill="' + NOTE_COLORS.text + '" dominant-baseline="central" xml:space="preserve">' + spans.join("") + "</text>");
    out.push("<title>" + esc(nb.text) + "</title>");
    out.push("</g>");
    out.push("</g>");
    return out.join("");
  }

  function collectPkgPreorder(rootId) {
    // 返回 [root, ...descendants]，前序
    const order = [];
    (function walk(pid) {
      order.push(pid);
      for (const p of pkgs().filter((x) => x.parentId === pid)) walk(p.id);
    })(rootId);
    return order;
  }

  function nodeSvg(n, b, m, selected) {
    const isIface = n.kind === "interface";
    const stroke = isIface ? COLORS.ifaceStroke : COLORS.classStroke;
    const fill = isIface ? COLORS.ifaceFill : COLORS.classFill;
    const out = [];
    out.push('<g class="node ' + n.kind + (selected ? " is-selected" : "") + '" data-node="' + esc(n.id) + '" data-kind="' + n.kind + '" transform="translate(' + b.x + "," + b.y + ')">');
    out.push('<rect class="nd-box" x="0" y="0" width="' + b.w + '" height="' + b.h + '" rx="3" fill="#ffffff" stroke="' + stroke + '" stroke-width="1.5"/>');
    // 标题带（仅圆角上方）
    out.push('<path d="M 1.5 3 Q 1.5 1.5 3 1.5 H ' + f1(b.w - 3) + " Q " + f1(b.w - 1.5) + " 1.5 " + f1(b.w - 1.5) + " 3 V " + m.headerH + ' H 1.5 Z" fill="' + fill + '"/>');
    out.push('<line x1="1" y1="' + m.headerH + '" x2="' + f1(b.w - 1) + '" y2="' + m.headerH + '" stroke="' + stroke + '" stroke-width="1.3"/>');
    let nameY;
    if (isIface) {
      out.push('<text x="' + f1(b.w / 2) + '" y="14.5" text-anchor="middle" dominant-baseline="central" font-size="' + N.IFACE_FS + '" font-weight="600" fill="' + COLORS.ifaceDark + '">«interface»</text>');
      nameY = 32.5;
    } else nameY = m.headerH / 2 + 1;
    out.push('<text x="' + f1(b.w / 2) + '" y="' + nameY + '" text-anchor="middle" dominant-baseline="central" font-size="' + N.NAME_FS + '" font-weight="700" fill="' + COLORS.ink + '"' + (n.isAbstract ? ' font-style="italic"' : "") + ">" + esc(fitText(m.name, N.NAME_FS, m.maxInner + 4, "700")) + "</text>");
    // v7（#45）：名称区热区（标题带；接口含 «interface» 行）—— 双击进入内联改名
    out.push('<rect class="name-hit" data-name-hit="node:' + esc(n.id) + '" x="1.5" y="1.5" width="' + f1(b.w - 3) + '" height="' + m.headerH + '" rx="3" fill="transparent" pointer-events="all"/>');
    // 属性
    let y = m.headerH;
    m.attrs.forEach((a, i) => {
      const ty = y + i * N.ROW_H + N.ROW_H / 2 + 1;
      out.push('<text x="' + N.PAD_X + '" y="' + f1(ty) + '" dominant-baseline="central" font-size="' + N.MEM_FS + '" fill="' + COLORS.ink + '"' + (a.isAbstract ? ' font-style="italic"' : "") + (a.isStatic ? ' text-decoration="underline"' : "") + ">" + esc(fitText(a.display, N.MEM_FS, m.maxInner, "400")) + "</text>");
    });
    y += m.attrH;
    out.push('<line x1="1" y1="' + y + '" x2="' + f1(b.w - 1) + '" y2="' + y + '" stroke="' + stroke + '" stroke-width="1.1"/>');
    m.meths.forEach((a, i) => {
      const ty = y + i * N.ROW_H + N.ROW_H / 2 + 1;
      out.push('<text x="' + N.PAD_X + '" y="' + f1(ty) + '" dominant-baseline="central" font-size="' + N.MEM_FS + '" fill="' + COLORS.ink + '"' + (a.isAbstract ? ' font-style="italic"' : "") + (a.isStatic ? ' text-decoration="underline"' : "") + ">" + esc(fitText(a.display, N.MEM_FS, m.maxInner, "400")) + "</text>");
    });
    // v15（#43）：属性 / 方法分区热区（画在成员文字之上，透明 —— 点文字也命中分区）—— 双击分区在该分区末尾就地新增一行
    out.push('<rect class="member-hit" data-member-hit="node:' + esc(n.id) + '|attributes" x="1.5" y="' + f1(m.headerH + 1.5) + '" width="' + f1(b.w - 3) + '" height="' + f1(Math.max(4, m.attrH - 0.5)) + '" fill="transparent" pointer-events="all"/>');
    out.push('<rect class="member-hit" data-member-hit="node:' + esc(n.id) + '|methods" x="1.5" y="' + f1(m.headerH + m.attrH + 1) + '" width="' + f1(b.w - 3) + '" height="' + f1(Math.max(6, b.h - m.headerH - m.attrH - 2.5)) + '" fill="transparent" pointer-events="all"/>');
    // 拖拽把手（v15：移到右缘标题带中线，给选中后的 8 向改大小手柄让出右缘中点）
    // v17（v9）：＋ 把手可见圆屏幕恒定（半径 8.5px ÷ zoom；100% 时与原尺寸逐像素相同）
    const zLnk = ui.zoom || 1; const vr = LNK.VIS_R / zLnk; const pr = 3.8 / zLnk;
    out.push('<g class="lnk-dot" transform="translate(' + b.w + "," + f1(m.headerH / 2) + ')" aria-hidden="true"><circle r="' + f1(vr) + '" fill="#ffffff" stroke="' + COLORS.accent + '" stroke-width="' + f1(1.6 / zLnk) + '"/><path d="M' + f1(-pr) + ' 0H' + f1(pr) + 'M0 ' + f1(-pr) + 'V' + f1(pr) + '" stroke="' + COLORS.accent + '" stroke-width="' + f1(1.7 / zLnk) + '" stroke-linecap="round"/></g>');
    out.push("</g>");
    return out.join("");
  }

  function edgeSvg(e, g, selected) {
    const { pts, polyline } = g;
    const n = pts.length;
    const su = g.startU, eu = g.endU;
    const sp = { x: -su.y, y: su.x };
    const ep = { x: -eu.y, y: eu.x };
    const dashed = e.kind === "realization" || e.kind === "dependency";
    const lineColor = COLORS.edge;
    // 线端修剪（给标记让位）
    let startTrim = 0, endTrim = 0;
    if (e.kind === "inheritance" || e.kind === "realization") endTrim = 13;
    else if (e.kind === "aggregation" || e.kind === "composition") startTrim = 16;
    const first = pts[0], last = pts[n - 1];
    const p0 = { x: first.x + su.x * startTrim, y: first.y + su.y * startTrim };
    const pn = { x: last.x - eu.x * endTrim, y: last.y - eu.y * endTrim };
    const pathPts = [p0, ...pts.slice(1, n - 1), pn];
    const d = pathPts.map((p, i) => (i === 0 ? "M " : "L ") + f1(p.x) + " " + f1(p.y)).join(" ");
    const out = [];
    const routeDragging = !!(drag && drag.active && drag.relationId === e.id && (drag.kind === "route-move" || drag.kind === "route-point-move"));
    out.push('<g class="edge-group' + (selected ? " is-selected" : "") + (routeDragging ? " is-route-dragging" : "") + '" data-edge="' + esc(e.id) + '">');
    // v18（0.4.0 §14）：低倍缩放时热区屏幕恒定 ≥ 14px（zoom < 1 → 14 ÷ zoom 世界 px；zoom ≥ 1 仍为 14）
    out.push('<path class="edge-halo" d="' + d + '" fill="none" stroke="transparent" stroke-width="' + f1(EDGE_HALO_W / Math.min(1, ui.zoom || 1)) + '" pointer-events="stroke"/>');
    out.push('<path class="edge-line" d="' + d + '" fill="none" stroke="' + lineColor + '" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"' + (dashed ? ' stroke-dasharray="6 4"' : "") + "/>");
    // 标记
    let marker = "";
    if (e.kind === "inheritance" || e.kind === "realization") {
      marker = '<polygon points="' + f1(last.x) + "," + f1(last.y) + " " + f1(last.x - eu.x * 13 + ep.x * 6.5) + "," + f1(last.y - eu.y * 13 + ep.y * 6.5) + " " + f1(last.x - eu.x * 13 - ep.x * 6.5) + "," + f1(last.y - eu.y * 13 - ep.y * 6.5) + '" fill="#ffffff" stroke="' + lineColor + '" stroke-width="1.4" stroke-linejoin="round"/>';
    } else if (e.kind === "dependency" || e.kind === "directedAssociation") {
      const ax = last.x - eu.x * 11, ay = last.y - eu.y * 11;
      marker = '<path d="M ' + f1(ax + ep.x * 5.5) + " " + f1(ay + ep.y * 5.5) + " L " + f1(last.x) + " " + f1(last.y) + " L " + f1(ax - ep.x * 5.5) + " " + f1(ay - ep.y * 5.5) + '" fill="none" stroke="' + lineColor + '" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>';
    } else if (e.kind === "aggregation" || e.kind === "composition") {
      const mx = first.x + su.x * 8, my = first.y + su.y * 8;
      const dx2 = first.x + su.x * 16, dy2 = first.y + su.y * 16;
      marker = '<polygon points="' + f1(first.x) + "," + f1(first.y) + " " + f1(mx + sp.x * 5.2) + "," + f1(my + sp.y * 5.2) + " " + f1(dx2) + "," + f1(dy2) + " " + f1(mx - sp.x * 5.2) + "," + f1(my - sp.y * 5.2) + '" fill="' + (e.kind === "composition" ? lineColor : "#ffffff") + '" stroke="' + lineColor + '" stroke-width="1.4" stroke-linejoin="round"/>';
    }
    out.push(marker);
    // 关系标签与多重度：读取布局阶段算好的统一几何（与导出一致；v4 多重度贴边规则）
    const tg = (layoutInfo && layoutInfo.textGeo && layoutInfo.textGeo[e.id]) || { label: null, mults: {} };
    if (tg.label) {
      const lg = tg.label;
      out.push('<text class="edge-label" x="' + f1(lg.x) + '" y="' + f1(lg.y) + '" text-anchor="' + lg.anchor + '" dominant-baseline="central">' + esc(lg.text) + "</text>");
    }
    const fm = (e.fromMult || "").trim(), tm = (e.toMult || "").trim();
    if (fm && tg.mults.from) {
      const c = tg.mults.from;
      out.push('<text class="edge-mult" x="' + f1(c.cx) + '" y="' + f1(c.cy) + '" text-anchor="middle" dominant-baseline="central">' + esc(fm) + "</text>");
    }
    if (tm && tg.mults.to) {
      const c = tg.mults.to;
      out.push('<text class="edge-mult" x="' + f1(c.cx) + '" y="' + f1(c.cy) + '" text-anchor="middle" dominant-baseline="central">' + esc(tm) + "</text>");
    }
    // v7（#44）：关联类虚线（关系中段折线中点 → 关联类框；随本关系一起选中 / 点击）
    const ag = layoutInfo && layoutInfo.assocGeo && layoutInfo.assocGeo[e.id];
    if (ag) {
      out.push('<line class="assoc-halo" x1="' + f1(ag.sx) + '" y1="' + f1(ag.sy) + '" x2="' + f1(ag.ex) + '" y2="' + f1(ag.ey) + '" stroke="transparent" stroke-width="12" pointer-events="stroke"/>');
      out.push('<line class="assoc-line" x1="' + f1(ag.sx) + '" y1="' + f1(ag.sy) + '" x2="' + f1(ag.ex) + '" y2="' + f1(ag.ey) + '" stroke="' + COLORS.edge + '" stroke-width="1.5" stroke-dasharray="6 4" stroke-linecap="round"/>');
    }
    out.push("</g>");
    return out.join("");
  }

  // ============================================================
  // 左树（v20 · 0.6.0 §19：包 /「未分包」分组支持折叠、展开；纯视图状态不持久化）
  // ============================================================
  function pkgParentChain(pkgId) {
    // 从内到外的祖先包 id（不含自身）
    const out = [];
    let p = pkgId ? pkgById(pkgId) : null;
    let guard = 0;
    while (p && p.parentId && guard++ < 100) { out.push(p.parentId); p = pkgById(p.parentId); }
    return out;
  }
  function selectionAncestorKeys() {
    if (!sel) return [];
    if (sel.type === "node") {
      const n = nodeById(sel.id);
      if (!n) return [];
      if (!n.packageId) return [UC_CAT_CLASS, UNASSIGNED_GROUP];
      return [UC_CAT_CLASS, "pkg:" + n.packageId, ...pkgParentChain(n.packageId).map((x) => "pkg:" + x)];
    }
    if (sel.type === "pkg") {
      const p = pkgById(sel.id);
      if (!p || !p.parentId) return [UC_CAT_CLASS];
      return [UC_CAT_CLASS, "pkg:" + p.parentId, ...pkgParentChain(p.parentId).map((x) => "pkg:" + x)];
    }
    return [];
  }
  /** 选中揭示（§19）：选中对象变化（force）或所选对象的祖先链变化时，自动展开包住它的折叠包（含折叠的「未分包」分组）。
   *  用户手动折叠含当前选中项的包 → 不走这里（toggleTreeCollapse 直接重绘）→ 保持折叠。 */
  function revealSelection(force) {
    const keys = selectionAncestorKeys();
    const sig = keys.join("|");
    if (!force && sig === lastSelAncKey) return false;
    lastSelAncKey = sig;
    let changed = false;
    for (const k of keys) { if (treeUi.collapsed.delete(k)) changed = true; }
    return changed;
  }
  function treePkgHasChildren(pid) {
    return pkgs().some((x) => x.parentId === pid) || nodes().some((n) => n.packageId === pid);
  }
  function toggleTreeCollapse(key) {
    if (!key) return;
    if (treeUi.collapsed.has(key)) treeUi.collapsed.delete(key); else treeUi.collapsed.add(key);
    renderTree();
  }
  function focusTreeRow(key) {
    if (!els.tree) return;
    const el = els.tree.querySelector('[data-tree-row="' + cssEsc(key) + '"],[data-tree-group="' + cssEsc(key) + '"]');
    if (el && el.focus) el.focus();
  }

  function renderTree() {
    const out = [];
    const nPkg = pkgs().length, nCls = nodes().filter((n) => n.kind === "class").length, nIf = nodes().filter((n) => n.kind === "interface").length;
    els.treeCounts.textContent = ucCatCountText();
    const classEmpty = !nPkg && !nodes().length;
    const ucEmpty = !hasUcContent();
    if (classEmpty && ucEmpty) { els.tree.innerHTML = '<div class="tree-empty">还没有任何元素。<br>点上面「＋ 包 / ＋ 类 / ＋ 接口」（类图）或「＋ 参与者 / ＋ 用例 / ＋ 边界」（用例图）开始，或加载示例模型。</div>'; return; }
    // v20（§19）：行首折叠箭头 —— 可折叠行（有子项的包 /「未分包」分组）→ 箭头热区（字形由 CSS 伪元素生成，不进 textContent）；叶子行 → 等宽占位。
    function arrowHtml(key, collapsible, collapsed) {
      if (!collapsible) return '<span class="t-arrow is-leaf" aria-hidden="true"></span>';
      return '<span class="t-arrow' + (collapsed ? " is-collapsed" : "") + '" data-tree-toggle="' + esc(key) + '" title="' + (collapsed ? "展开" : "折叠") + '" aria-hidden="true"></span>';
    }
    function nodeRow(n, depth) {
      const on = sel && sel.type === "node" && sel.id === n.id;
      return '<div class="t-row' + (on ? " on" : "") + '" role="treeitem" tabindex="0" aria-level="' + (depth + 2) + '" data-sel="node:' + esc(n.id) + '" style="padding-left:' + (6 + (depth + 1) * 14) + 'px">' +
        arrowHtml("", false, false) +
        '<span class="t-ico ' + (n.kind === "interface" ? "iface" : "class") + '" aria-hidden="true">' + (n.kind === "interface" ? "I" : "C") + '</span>' +
        '<span class="t-name' + (n.isAbstract ? " is-abstract" : "") + '">' + esc((n.name || "").trim() || "未命名" + kindZh(n)) + '</span>' +
        (n.kind === "interface" ? '<span class="t-sub">«interface»</span>' : "") + "</div>";
    }
    function pkgTree(p, depth) {
      const on = sel && sel.type === "pkg" && sel.id === p.id;
      const key = "pkg:" + p.id;
      const hasKids = treePkgHasChildren(p.id);
      const collapsed = hasKids && treeUi.collapsed.has(key);
      out.push('<div class="t-row t-pkg' + (on ? " on" : "") + '" role="treeitem" tabindex="0" aria-level="' + (depth + 2) + '"' + (hasKids ? ' aria-expanded="' + (collapsed ? "false" : "true") + '"' : "") + ' data-sel="pkg:' + esc(p.id) + '" data-tree-row="' + esc(key) + '" style="padding-left:' + (6 + (depth + 1) * 14) + 'px">' +
        arrowHtml(key, hasKids, collapsed) +
        '<span class="t-ico pkg" aria-hidden="true"></span><span class="t-name">' + esc((p.name || "").trim() || "未命名包") + '</span><span class="t-sub">包</span></div>');
      if (collapsed) return; // 折叠：不输出子包与包内类 / 接口（子包自身的折叠状态保留）
      for (const kid of pkgs().filter((x) => x.parentId === p.id)) pkgTree(kid, depth + 1);
      for (const n of nodes().filter((x) => x.packageId === p.id)) out.push(nodeRow(n, depth + 1));
    }
    function catRow(view, label, icoText, collapsed) {
      const on = activeView === view;
      const key = view === "class" ? UC_CAT_CLASS : UC_CAT_UC;
      return '<div class="t-cat-row' + (on ? " on" : "") + '" role="treeitem" tabindex="0" aria-level="1" aria-expanded="' + (collapsed ? "false" : "true") + '" data-tree-cat="' + view + '" data-tree-row="' + esc(key) + '">' +
        arrowHtml(key, true, collapsed) + '<span class="t-cat-ico ' + (view === "class" ? "class" : "uc") + '" aria-hidden="true">' + icoText + '</span><span class="t-name">' + label + '</span></div>';
    }
    // ① 类图分类
    const classCollapsed = treeUi.collapsed.has(UC_CAT_CLASS);
    out.push(catRow("class", "类图", "C", classCollapsed));
    if (!classCollapsed) {
      if (classEmpty) out.push('<div class="t-cat-empty">暂无类图内容（点「＋ 包 / ＋ 类 / ＋ 接口」或加载示例）</div>');
      else {
        for (const p of pkgs().filter((x) => !x.parentId)) pkgTree(p, 0);
        const un = nodes().filter((n) => !n.packageId);
        if (un.length) {
          const gCollapsed = treeUi.collapsed.has(UNASSIGNED_GROUP);
          out.push('<div class="t-section t-section-row' + (gCollapsed ? " is-collapsed" : "") + '" role="treeitem" tabindex="0" aria-level="2" aria-expanded="' + (gCollapsed ? "false" : "true") + '" data-tree-group="' + esc(UNASSIGNED_GROUP) + '" style="padding-left:20px">' +
            arrowHtml(UNASSIGNED_GROUP, true, gCollapsed) + '<span class="t-section-text">未分包</span></div>');
          if (!gCollapsed) for (const n of un) out.push(nodeRow(n, 1));
        }
      }
    }
    // ② 用例图分类
    const ucCollapsed = treeUi.collapsed.has(UC_CAT_UC);
    out.push(catRow("usecase", "用例图", "U", ucCollapsed));
    if (!ucCollapsed) {
      if (ucEmpty) out.push('<div class="t-cat-empty">暂无用例图内容（点「＋ 参与者 / ＋ 用例 / ＋ 边界」或加载示例）</div>');
      else ucTreeRows(out);
    }
    els.tree.innerHTML = out.join("");
  }

  // ============================================================
  // 右栏表单
  // ============================================================
  const selectedNode = () => (sel && sel.type === "node" ? nodeById(sel.id) : null);
  const selectedPkg = () => (sel && sel.type === "pkg" ? pkgById(sel.id) : null);
  const selectedEdge = () => (sel && sel.type === "edge" ? edgeById(sel.id) : null);
  const selectedNote = () => (sel && sel.type === "note" ? noteById(sel.id) : null);

  function pkgOptionsHtml(selectedId, includeNone, noneLabel) {
    const out = [];
    if (includeNone) out.push('<option value=""' + (!selectedId ? " selected" : "") + ">" + esc(noneLabel || "（未分包）") + "</option>");
    function walk(parentId, depth) {
      for (const p of pkgs().filter((x) => x.parentId === parentId)) {
        out.push('<option value="' + esc(p.id) + '"' + (selectedId === p.id ? " selected" : "") + ">" + "　".repeat(depth) + esc((p.name || "").trim() || "未命名包") + "</option>");
        walk(p.id, depth + 1);
      }
    }
    walk(null, 0);
    return out.join("");
  }
  function nodeOptionsHtml(selectedId, excludeId, selfLabel) {
    const out = [];
    if (selfLabel) out.push('<option value="">请选择…</option>');
    for (const n of nodes()) {
      if (excludeId && n.id === excludeId) continue;
      const p = n.packageId ? pkgById(n.packageId) : null;
      out.push('<option value="' + esc(n.id) + '"' + (selectedId === n.id ? " selected" : "") + ">" + kindZh(n) + " · " + esc((n.name || "").trim() || "未命名") + (p ? "（" + esc((p.name || "").trim() || "未命名包") + "）" : "") + "</option>");
    }
    return out.join("");
  }

  function renderForm() {
    if (activeView === "usecase") { ui.multOpen = null; renderUcForm(); return; }
    ui.multOpen = null; // 表单整体重绘：多重度下拉默认收起
    if (!sel) { els.form.innerHTML = modelFormHtml(); return; }
    if (sel.type === "pkg") { const p = selectedPkg(); if (!p) { sel = null; renderForm(); return; } els.form.innerHTML = pkgFormHtml(p); return; }
    if (sel.type === "node") { const n = selectedNode(); if (!n) { sel = null; renderForm(); return; } els.form.innerHTML = nodeFormHtml(n); return; }
    if (sel.type === "edge") { const e = selectedEdge(); if (!e) { sel = null; renderForm(); return; } els.form.innerHTML = edgeFormHtml(e); return; }
    if (sel.type === "note") { const nt = selectedNote(); if (!nt) { sel = null; renderForm(); return; } els.form.innerHTML = noteFormHtml(nt); return; }
  }

  // ============================================================
  // v16（0.3.0 备注）：目标表单的「备注」区 + 备注表单（选中备注后右栏）
  // ============================================================
  function noteTargetLabel(nt) {
    if (nt.targetKind === "classifier") { const n = nodeById(nt.targetId); return n ? kindZh(n) + " · " + nodeLabel(n) : "（对象已不存在）"; }
    if (nt.targetKind === "package") { const p = pkgById(nt.targetId); return "包 · " + ((p && (p.name || "").trim()) || "未命名包"); }
    if (nt.targetKind === "relation") { const e = edgeById(nt.targetId); if (!e) return "（对象已不存在）"; return "关系 · " + nodeLabel(nodeById(e.from)) + " " + arrowGlyph(e.kind) + " " + nodeLabel(nodeById(e.to)); }
    return "";
  }
  function noteTargetSel(nt) {
    if (nt.targetKind === "classifier") return "node:" + nt.targetId;
    if (nt.targetKind === "package") return "pkg:" + nt.targetId;
    if (nt.targetKind === "relation") return "edge:" + nt.targetId;
    return "";
  }
  function noteSectionHtml(kind, id) {
    const list = notesOfTarget(kind, id);
    const rows = list.map((nt) =>
      '<div class="note-row" data-note-row="' + esc(nt.id) + '">' +
      '<button class="note-pick" type="button" data-sel="note:' + esc(nt.id) + '" title="编辑备注"><span class="note-ico" aria-hidden="true">✎</span><span class="note-row-text">' + esc(nt.text || "（空）") + "</span></button>" +
      '<button class="ibtn danger" type="button" data-act="del-note-row" data-note-id="' + esc(nt.id) + '" title="删除备注" aria-label="删除备注">✕</button>' +
      "</div>").join("");
    const full = notes().length >= NOTE_MAX_COUNT;
    return '<div class="fsec-title">备注 <span class="cnt" data-count="notes">' + list.length + "</span></div>" +
      (rows ? '<div class="note-list">' + rows + "</div>" : "") +
      '<button class="btn sm" type="button" data-act="add-note" data-note-target="' + esc(kind + ":" + id) + '"' + (full ? ' disabled title="每个工程最多 100 条备注"' : "") + ">＋ 添加备注</button>" +
      (rows ? "" : '<span class="fhint" style="margin-left:6px">给当前元素加一条备注标签（画布上以虚线连到它）</span>');
  }
  function noteFormHtml(nt) {
    return '<div class="fhead"><div class="fkind"><span class="pill note">备注</span> note</div><div class="ftitle">备注</div></div>' +
      '<div class="fbody">' +
      '<div style="margin-bottom:8px"><button class="rel-chip" type="button" data-sel="' + esc(noteTargetSel(nt)) + '">挂靠：' + esc(noteTargetLabel(nt)) + "</button></div>" +
      '<label class="fld"><span class="flabel">备注内容 <span class="flabel-opt">画布上紫色标签，虚线连到挂靠对象</span></span><input class="finput" data-bind="note.text" value="' + escAttr(nt.text) + '" maxlength="' + NOTE_MAX + '" placeholder="输入备注内容" autocomplete="off" aria-label="备注内容"><div class="ferr" id="note-err" hidden>备注内容不能为空</div></label>' +
      '<span class="fhint">输入即保存（画布标签同步）；最长 ' + NOTE_MAX + " 字，画布标签按宽自动折行。双击画布标签可直接编辑；拖动标签可移动位置，「重置布局」恢复自动落位。</span>" +
      '<div class="ffoot"><button class="btn sm danger" type="button" data-act="del-note">删除备注</button></div>' +
      "</div>";
  }

  function modelFormHtml() {
    const nPkg = pkgs().length, nCls = nodes().filter((n) => n.kind === "class").length, nIf = nodes().filter((n) => n.kind === "interface").length;
    return '<div class="form-empty"><div class="fe-ico" aria-hidden="true">◧</div><p>在左侧或预览里选中一个<b>包 / 类 / 接口 / 关系</b>，即可编辑它的属性。</p></div>' +
      '<div class="fbody">' +
      '<div class="fsec-title">工程信息</div>' +
      '<label class="fld"><span class="flabel">工程名称（也是导出文件名）</span><input class="finput" data-bind="model.name" value="' + escAttr(model.name) + '" maxlength="60" placeholder="未命名工程" autocomplete="off"><div class="ferr" id="name-err"' + ((model.name || "").trim() ? " hidden" : "") + '>工程名称不能为空</div></label>' +
      '<div class="fstat">' + nPkg + " 个包 · " + nCls + " 个类 · " + nIf + " 个接口 · " + edges().length + " 条关系</div>" +
      '<div class="ffoot"><button class="btn sm" type="button" data-act="sample">加载示例模型</button><button class="btn sm danger" type="button" data-act="clear-model">清空模型</button></div>' +
      "</div>";
  }

  function pkgFormHtml(p) {
    const all = collectPkgPreorder(p.id);
    const subPkgs = all.length - 1;
    const insideIds = new Set(all);
    const cls = nodes().filter((n) => n.packageId && insideIds.has(n.packageId) && n.kind === "class").length;
    const ifc = nodes().filter((n) => n.packageId && insideIds.has(n.packageId) && n.kind === "interface").length;
    // 上级包选项：排除自身及后代
    const banned = new Set(collectPkgPreorder(p.id));
    const opts = ['<option value=""' + (!p.parentId ? " selected" : "") + ">（顶层包）</option>"];
    (function walk(parentId, depth) {
      for (const x of pkgs().filter((q) => q.parentId === parentId)) {
        if (!banned.has(x.id)) opts.push('<option value="' + esc(x.id) + '"' + (p.parentId === x.id ? " selected" : "") + ">" + "　".repeat(depth) + esc((x.name || "").trim() || "未命名包") + "</option>");
        walk(x.id, depth + 1);
      }
    })(null, 0);
    return '<div class="fhead"><div class="fkind"><span class="pill pkg">包</span> package</div><div class="ftitle">' + esc((p.name || "").trim() || "未命名包") + "</div></div>" +
      '<div class="fbody">' +
      '<label class="fld"><span class="flabel">包名称 *</span><input class="finput" data-bind="pkg.name" value="' + escAttr(p.name) + '" maxlength="40" placeholder="如：订单" autocomplete="off"><div class="ferr" id="name-err"' + ((p.name || "").trim() ? " hidden" : "") + '>名称不能为空</div></label>' +
      '<label class="fld"><span class="flabel">上级包</span><select class="fselect" data-bind-change="pkg.parentId">' + opts.join("") + "</select></label>" +
      '<div class="fstat">包内含 ' + subPkgs + " 个子包 · " + cls + " 个类 · " + ifc + " 个接口</div>" +
      '<div class="fsec-title">在此包中新建</div>' +
      '<div style="display:flex;gap:6px;margin-bottom:4px"><button class="btn sm" type="button" data-act="add-class-here">＋ 类</button><button class="btn sm" type="button" data-act="add-iface-here">＋ 接口</button><button class="btn sm" type="button" data-act="add-subpkg">＋ 子包</button></div>' +
      noteSectionHtml("package", p.id) +
      '<div class="ffoot"><button class="btn sm danger" type="button" data-act="del-pkg">删除包</button></div>' +
      "</div>";
  }

  function rowsHtml(list) {
    const n = selectedNode(); if (!n) return "";
    const arr = n[list] || [];
    const isAttr = list === "attributes";
    return arr.map((val, i) =>
      '<div class="irow" data-row="' + list + "-" + i + '">' +
      '<input data-role="inline" data-list="' + list + '" data-idx="' + i + '" value="' + escAttr(val) + '" placeholder="' + (isAttr ? "- name: Type" : "+ method(): Type") + '" aria-label="' + (isAttr ? "属性" : "方法") + " 第 " + (i + 1) + ' 条" autocomplete="off" spellcheck="false">' +
      '<button class="ibtn" type="button" data-act="list-up" data-list="' + list + '" data-idx="' + i + '" title="上移" aria-label="上移"' + (i === 0 ? " disabled" : "") + ">↑</button>" +
      '<button class="ibtn" type="button" data-act="list-down" data-list="' + list + '" data-idx="' + i + '" title="下移" aria-label="下移"' + (i === arr.length - 1 ? " disabled" : "") + ">↓</button>" +
      '<button class="ibtn danger" type="button" data-act="list-del" data-list="' + list + '" data-idx="' + i + '" title="删除这条" aria-label="删除这条">✕</button>' +
      "</div>").join("");
  }

  function nodeFormHtml(n) {
    const isIface = n.kind === "interface";
    const rels = edges().filter((e) => e.from === n.id || e.to === n.id);
    const relChips = rels.map((e) => {
      const otherId = e.from === n.id ? e.to : e.from;
      const o = nodeById(otherId);
      const arrow = e.from === n.id ? "→" : "←";
      return '<button class="rel-chip" type="button" data-sel="edge:' + esc(e.id) + '"><b>' + EDGE_DEFS[e.kind].short + '</b> ' + arrow + " " + esc(nodeLabel(o)) + "</button>";
    }).join("");
    return '<div class="fhead"><div class="fkind"><span class="pill ' + n.kind + '">' + (isIface ? "接口" : "类") + "</span> " + (isIface ? "interface" : "class") + '</div><div class="ftitle">' + esc((n.name || "").trim() || "未命名" + kindZh(n)) + "</div></div>" +
      '<div class="fbody">' +
      '<label class="fld"><span class="flabel">名称 *</span><input class="finput" data-bind="node.name" value="' + escAttr(n.name) + '" maxlength="40" placeholder="' + (isIface ? "如：支付渠道 PaymentChannel" : "如：订单 Order") + '" autocomplete="off"><div class="ferr" id="name-err"' + ((n.name || "").trim() ? " hidden" : "") + '>名称不能为空</div></label>' +
      '<label class="fld"><span class="flabel">所属包</span><select class="fselect" data-bind-change="node.packageId">' + pkgOptionsHtml(n.packageId || "", true, "（未分包）") + "</select></label>" +
      (isIface ? "" : '<label class="fchk"><input type="checkbox" data-bind-change="node.isAbstract"' + (n.isAbstract ? " checked" : "") + "> 抽象类（类名斜体）</label>") +
      '<div class="fsec-title" style="margin-top:12px">属性 <span class="cnt" data-count="attributes">' + (n.attributes || []).length + "</span></div>" +
      '<div class="ilist" data-list="attributes"><div class="irows" data-rows="attributes">' + rowsHtml("attributes") + "</div>" +
      '<div class="iquick"><input data-role="quick" data-list="attributes" placeholder="' + (isIface ? "- timeout: int" : "- id: UUID") + '" aria-label="快速添加属性" autocomplete="off" spellcheck="false"><button class="ibtn" type="button" data-act="list-add" data-list="attributes" title="添加（Enter）" aria-label="添加属性">＋</button></div></div>' +
      '<span class="fhint">一行一条；回车添加并保持焦点，可粘贴多行批量添加。支持 <code>+ - # ~</code> 可见性、<code>name: Type = 默认值</code>、<code>{static}</code> / <code>{abstract}</code>。</span>' +
      '<div class="fsec-title">方法 <span class="cnt" data-count="methods">' + (n.methods || []).length + "</span></div>" +
      '<div class="ilist" data-list="methods"><div class="irows" data-rows="methods">' + rowsHtml("methods") + "</div>" +
      '<div class="iquick"><input data-role="quick" data-list="methods" placeholder="' + (isIface ? "+ pay(amount: Money): Result" : "+ total(): Money") + '" aria-label="快速添加方法" autocomplete="off" spellcheck="false"><button class="ibtn" type="button" data-act="list-add" data-list="methods" title="添加（Enter）" aria-label="添加方法">＋</button></div></div>' +
      '<span class="fhint">一行一条；<code>+ 名称(参数): 返回类型</code>；可加 <code>{static}</code> / <code>{abstract}</code>（静态成员显示下划线、抽象成员斜体）。</span>' +
      '<div class="fsec-title">关系 <span class="cnt" data-count="rels">' + rels.length + "</span></div>" +
      '<div class="rel-list">' + (relChips || '<span class="fhint">暂无关系</span>') + "</div>" +
      '<button class="btn sm" type="button" data-act="toggle-relbox" style="margin-top:4px">＋ 新建关系</button>' +
      (ui.relBox ? relBoxHtml(n) : "") +
      noteSectionHtml("classifier", n.id) +
      '<div class="ffoot"><button class="btn sm" type="button" data-act="dup-node">复制</button><span class="grow"></span><button class="btn sm danger" type="button" data-act="del-node">删除' + (isIface ? "接口" : "类") + "</button></div>" +
      "</div>";
  }

  function relBoxHtml(n) {
    const others = nodes().filter((x) => x.id !== n.id);
    const kindOpts = EDGE_ORDER.map((k) => '<option value="' + k + '"' + (k === "association" ? " selected" : "") + ">" + esc(EDGE_DEFS[k].label) + "</option>").join("");
    const targetOpts = others.length ? nodeOptionsHtml(null, n.id, true) : '<option value="">（没有其他类/接口）</option>';
    return '<div class="iextra" style="border:1px solid var(--line);border-radius:6px;margin-top:6px">' +
      '<div class="row"><label>类型</label><select data-role="newrel-kind">' + kindOpts + "</select></div>" +
      '<div class="row"><label>目标</label><select data-role="newrel-target">' + targetOpts + "</select></div>" +
      '<div class="row" style="justify-content:flex-end"><button class="btn sm" type="button" data-act="cancel-relbox">取消</button><button class="btn sm primary" type="button" data-act="add-rel-confirm"' + (others.length ? "" : " disabled") + ">添加关系</button></div>" +
      '<span class="fhint">方向：当前「' + esc(nodeLabel(n)) + '」→ 目标节点；也可以直接在预览里从节点右缘 ＋ 把手拖到目标节点（默认建关联，再回这里改类型）。</span>' +
      "</div>";
  }

  function edgeFormHtml(e) {
    const from = nodeById(e.from), to = nodeById(e.to);
    if (!from || !to) return "";
    const kinds = edgeKindsFor(from, to);
    const def = EDGE_DEFS[e.kind] || EDGE_DEFS.association;
    const kindOpts = kinds.map((k) => '<option value="' + k + '"' + (k === e.kind ? " selected" : "") + ">" + esc(EDGE_DEFS[k].label) + "</option>").join("");
    const assocOpts = '<option value=""' + (!e.associationClassId ? " selected" : "") + ">（无）</option>" + nodes().filter((x) => x.id !== e.from && x.id !== e.to).map((x) => '<option value="' + esc(x.id) + '"' + (e.associationClassId === x.id ? " selected" : "") + ">" + esc(kindZh(x) + " · " + nodeLabel(x)) + "</option>").join("");
    return '<div class="fhead"><div class="fkind"><span class="pill rel">关系</span> ' + esc(def.short) + '</div><div class="ftitle">' + esc(nodeLabel(from)) + " " + arrowGlyph(e.kind) + " " + esc(nodeLabel(to)) + "</div></div>" +
      '<div class="fbody">' +
      '<label class="fld"><span class="flabel">关系类型</span><select class="fselect" data-bind-change="edge.kind">' + kindOpts + "</select></label>" +
      '<label class="fld"><span class="flabel">起点（源）</span><select class="fselect" data-bind-change="edge.from">' + nodeOptionsHtml(e.from) + "</select></label>" +
      '<label class="fld"><span class="flabel">终点（目标）</span><select class="fselect" data-bind-change="edge.to">' + nodeOptionsHtml(e.to) + "</select></label>" +
      '<label class="fld"><span class="flabel">标签（可选）</span><input class="finput" data-bind="edge.label" value="' + escAttr(e.label) + '" maxlength="40" placeholder="如：订单项 / 发起支付" autocomplete="off"></label>' +
      multFieldHtml("fromMult", e.fromMult, "如：1 / 0..* / n（可手填）") +
      multFieldHtml("toMult", e.toMult, "如：1 / 0..* / 1..* / *（可手填）") +
      '<label class="fld"><span class="flabel">关联类 <span class="flabel-opt">连线中段用虚线连到第三个类 / 接口</span></span><select class="fselect" data-bind-change="edge.associationClassId">' + assocOpts + "</select></label>" +
      '<div style="display:flex;gap:6px;margin:-4px 0 10px"><button class="btn sm" type="button" data-act="edge-add-assoc">＋ 新建关联类</button></div>' +
      (routeOf(e.id) ? '<div class="fld"><span class="flabel">手动走线 <span class="flabel-opt">' + routeOf(e.id).length + ' 个折点（拖动连线调整；已保存、导出同步）</span></span><button class="btn sm" type="button" data-act="edge-reset-route">恢复自动走线</button></div>' : "") +
      noteSectionHtml("relation", e.id) +
      '<div class="ferr" id="edge-err" hidden></div>' +
      '<div class="fstat">' + esc(def.desc) + "</div>" +
      '<div class="ffoot"><button class="btn sm danger" type="button" data-act="del-edge">删除关系</button></div>' +
      "</div>";
  }
  // ---- 多重度输入：下拉常用值 + 可直接手填任意值（combobox）----
  function multFieldHtml(field, value, placeholder) {
    const label = MULT_LABELS[field];
    return '<div class="fld"><label class="flabel" for="mult-' + field + '"><span>' + label + '</span><span class="flabel-opt">下拉选择或直接输入</span></label>' +
      '<div class="combo" data-combo="' + field + '">' +
      '<input id="mult-' + field + '" class="finput combo-input" data-bind="edge.' + field + '" value="' + escAttr(value || "") + '" maxlength="10" placeholder="' + escAttr(placeholder) + '" autocomplete="off" spellcheck="false" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="mult-list-' + field + '" aria-haspopup="listbox">' +
      '<button class="combo-btn" type="button" data-act="mult-toggle" data-field="' + field + '" tabindex="-1" aria-label="展开' + label + '常用值" title="常用值（也可在输入框直接手填任意值）"><svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button>' +
      '<ul id="mult-list-' + field + '" class="combo-list" role="listbox" aria-label="' + label + '常用值" hidden></ul>' +
      "</div></div>";
  }
  function multListHtml(field, cur) {
    const curVal = String(cur == null ? "" : cur).trim();
    const opts = MULT_OPTIONS.map((o, i) =>
      '<li id="mult-opt-' + field + "-" + i + '" class="combo-opt' + (o.value === curVal ? " is-on" : "") + '" role="option" aria-selected="' + (o.value === curVal ? "true" : "false") + '" data-act="mult-pick" data-field="' + field + '" data-val="' + escAttr(o.value) + '">' +
      '<span class="co-val">' + (o.value ? esc(o.value) : "（不标注）") + "</span>" +
      '<span class="co-desc">' + esc(o.desc) + "</span>" +
      (o.value === curVal ? '<span class="co-chk" aria-hidden="true">✓</span>' : "") +
      "</li>"
    ).join("");
    const custom = curVal !== "" && !MULT_OPTIONS.some((o) => o.value === curVal);
    return opts + (custom
      ? '<li class="combo-opt is-custom" role="option" aria-selected="true"><span class="co-val">' + esc(curVal) + '</span><span class="co-desc">当前手填值</span><span class="co-chk" aria-hidden="true">✓</span></li>'
      : "");
  }
  function multInputOf(field) { return els.form.querySelector('.combo-input[data-bind="edge.' + field + '"]'); }
  function multListOf(field) { const i = multInputOf(field); return i ? i.parentElement.querySelector(".combo-list") : null; }
  function openMultList(field, opts) {
    const o = opts || {};
    const input = multInputOf(field); if (!input) return;
    const list = multListOf(field); if (!list) return;
    if (ui.multOpen && ui.multOpen !== field) closeMultList();
    if (ui.multOpen === field && !list.hidden && !o.rebuild) return;
    list.innerHTML = multListHtml(field, input.value);
    list.hidden = false;
    ui.multOpen = field;
    input.setAttribute("aria-expanded", "true");
    if (o.active) setActiveOption(list, o.active);
  }
  function closeMultList() {
    ui.multOpen = null;
    if (!els.form) return;
    els.form.querySelectorAll(".combo-list").forEach((l) => { l.hidden = true; l.removeAttribute("aria-activedescendant"); });
    els.form.querySelectorAll(".combo-input").forEach((i) => i.setAttribute("aria-expanded", "false"));
  }
  function multOptionsOf(list) { return [...list.querySelectorAll('.combo-opt[role="option"]')]; }
  function setActiveOption(list, mode) {
    const opts = multOptionsOf(list); if (!opts.length) return;
    opts.forEach((o) => o.classList.remove("is-active"));
    let target = null;
    if (mode === "current") target = opts.find((o) => o.getAttribute("aria-selected") === "true") || opts[0];
    else if (mode === "first") target = opts[0];
    else if (mode === "last") target = opts[opts.length - 1];
    else if (typeof mode === "number") target = opts[Math.max(0, Math.min(opts.length - 1, mode))];
    if (target) { target.classList.add("is-active"); list.setAttribute("aria-activedescendant", target.id); }
  }
  function moveActiveOption(list, delta) {
    const opts = multOptionsOf(list); if (!opts.length) return;
    let idx = opts.findIndex((o) => o.classList.contains("is-active"));
    if (idx < 0) idx = delta > 0 ? -1 : opts.length;
    idx = (idx + delta + opts.length) % opts.length;
    setActiveOption(list, idx);
    if (opts[idx].scrollIntoView) opts[idx].scrollIntoView({ block: "nearest" });
  }
  function pickMult(field, val) {
    if (MULT_FIELDS.indexOf(field) < 0) return;
    const edge = selectedEdge(); if (!edge) return;
    edge[field] = String(val == null ? "" : val);
    const input = multInputOf(field);
    closeMultList();
    if (input) { input.value = edge[field]; input.focus(); }
    afterModelEdit({ noTree: true });
  }
  function onFormMousedown(e) {
    const opt = e.target.closest && e.target.closest('.combo-opt[data-act="mult-pick"]');
    if (!opt) return;
    e.preventDefault(); // 保持输入框焦点（不触发 blur）
    const field = opt.getAttribute("data-field");
    if (ui.multOpen !== field) return;
    pickMult(field, opt.getAttribute("data-val"));
  }
  function onFormFocusOut(e) {
    const t = e.target;
    // v16（0.3.0 备注）：右栏备注输入框清空后失焦 → 恢复为模型里上一次的非空文本并提示（空文本不落库）
    if (t && t.getAttribute && t.getAttribute("data-bind") === "note.text") {
      const nt = selectedNote();
      if (nt && !String(t.value || "").trim()) {
        t.value = nt.text || "";
        t.classList.remove("is-invalid");
        const err = $("note-err"); if (err) err.hidden = true;
        showToast("备注内容不能为空", 2600);
      }
    }
    if (!ui.multOpen) return;
    if (!t.closest || !t.closest(".combo")) return;
    const openCombo = els.form.querySelector('.combo[data-combo="' + ui.multOpen + '"]');
    const next = e.relatedTarget;
    if (openCombo && next && openCombo.contains(next)) return;
    closeMultList();
  }

  function arrowGlyph(kind) {
    return kind === "inheritance" || kind === "realization" || kind === "dependency" || kind === "directedAssociation" ? "──▷" : kind === "aggregation" || kind === "composition" ? "◇──" : "──";
  }

  // ============================================================
  // 关系规则
  // ============================================================
  function edgeKindsFor(from, to) {
    if (!from || !to || from.id === to.id) return [];
    return EDGE_ORDER.filter((k) => EDGE_DEFS[k].from.includes(from.kind) && EDGE_DEFS[k].to.includes(to.kind));
  }
  function canLink(kind, fromId, toId) {
    const from = nodeById(fromId), to = nodeById(toId);
    const def = EDGE_DEFS[kind];
    if (!def) return { ok: false, reason: "未知的关系类型" };
    if (!from || !to) return { ok: false, reason: "节点不存在" };
    if (fromId === toId) return { ok: false, reason: "不能连到自身" };
    if (!def.from.includes(from.kind) || !def.to.includes(to.kind)) {
      if (kind === "realization") return { ok: false, reason: "「实现」只能从类指向接口" };
      if (kind === "inheritance") return { ok: false, reason: "「继承」只能从类指向类" };
      if (kind === "aggregation" || kind === "composition") return { ok: false, reason: "「" + def.short + "」只能从类指向类" };
      return { ok: false, reason: "这两个节点之间不支持「" + def.short + "」" };
    }
    if (edges().some((e) => e.kind === kind && e.from === fromId && e.to === toId)) {
      return { ok: false, reason: "已存在相同的「" + def.short + "」关系（" + nodeLabel(from) + " → " + nodeLabel(to) + "）" };
    }
    return { ok: true };
  }
  function createEdge(kind, fromId, toId) {
    const e = { id: uid("e"), kind, from: fromId, to: toId, label: "", fromMult: "", toMult: "", associationClassId: null };
    edges().push(e);
    return e;
  }
  /** v20（§18）：切换一条关系的类型（右栏下拉与双击选择器共用同一判定 / patch 路径）。
   *  只校验 canLink（端点合法 + 不重复，不含自身）；成功时仅改 kind —— id、端点、标签、起点 / 终点多重度、
   *  手动走线 layout.relations[id]、挂靠备注、关联类 associationClassId 全部保留。 */
  function setEdgeKind(edge, kind) {
    if (!EDGE_DEFS[kind]) return { ok: false, reason: "未知的关系类型" };
    if (kind === edge.kind) return { ok: true };
    const check = canLink(kind, edge.from, edge.to);
    if (!check.ok) return { ok: false, reason: check.reason };
    edge.kind = kind;
    return { ok: true };
  }

  // ---- v20（Demo v12 · 0.6.0 §18）：双击关系连线 → 切换关系类型选择器 ----
  function kindGlyphSvg(kind) {
    const ln = (x1, x2, dashed) => '<line x1="' + x1 + '" y1="8" x2="' + x2 + '" y2="8" stroke="currentColor" stroke-width="1.4"' + (dashed ? ' stroke-dasharray="4 3"' : "") + ' stroke-linecap="round"/>';
    let el = "";
    if (kind === "inheritance") el = ln(1, 33) + '<polygon points="47,8 33,2.5 33,13.5" fill="var(--kp-fill,#fff)" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>';
    else if (kind === "realization") el = ln(1, 33, true) + '<polygon points="47,8 33,2.5 33,13.5" fill="var(--kp-fill,#fff)" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>';
    else if (kind === "association") el = ln(1, 47);
    else if (kind === "directedAssociation") el = ln(1, 38) + '<path d="M38 3 L47 8 L38 13" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>';
    else if (kind === "aggregation") el = '<polygon points="1,8 7.5,4 14,8 7.5,12" fill="var(--kp-fill,#fff)" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>' + ln(14, 47);
    else if (kind === "composition") el = '<polygon points="1,8 7.5,4 14,8 7.5,12" fill="currentColor" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>' + ln(14, 47);
    else if (kind === "dependency") el = ln(1, 38, true) + '<path d="M38 3 L47 8 L38 13" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>';
    return '<svg class="kp-glyph" viewBox="0 0 48 16" width="48" height="16" aria-hidden="true">' + el + "</svg>";
  }
  /** 选择器选项：只列当前端点组合合法的类型（与右栏关系类型下拉同一口径 edgeKindsFor / allowedRelationKinds）；
   *  已有相同类型 + 同方向的关系 → 该项置灰不可点（「已存在相同关系」）。 */
  function kindPickItems(edge) {
    const from = nodeById(edge.from), to = nodeById(edge.to);
    return edgeKindsFor(from, to).map((kind) => {
      const current = kind === edge.kind;
      const dup = !current && edges().some((x) => x.id !== edge.id && x.kind === kind && x.from === edge.from && x.to === edge.to);
      return { kind, current, disabled: dup, note: dup ? "已存在相同关系" : "" };
    });
  }
  function closeKindPicker() {
    kindPick = null;
    const m = $("kind-picker");
    if (m) { m.hidden = true; m.innerHTML = ""; }
  }
  function openKindPicker(edgeId, clientX, clientY) {
    const edge = edgeById(edgeId);
    if (!edge || anyDlgOpen()) return;
    closeCreateMenu(); closeMultList(); // 弹层互斥
    kindPick = { edgeId, x: clientX, y: clientY };
    const menu = $("kind-picker");
    if (!menu) return;
    const from = nodeById(edge.from), to = nodeById(edge.to);
    const items = kindPickItems(edge);
    const head = '<div class="kp-head"><span class="kp-title">切换关系类型</span><span class="kp-target">' + esc(nodeLabel(from)) + " → " + esc(nodeLabel(to)) + "</span></div>";
    const rows = items.map((it) => '<button class="kp-item' + (it.current ? " is-current" : "") + (it.disabled ? " is-disabled" : "") + '" type="button" role="menuitemradio" aria-checked="' + (it.current ? "true" : "false") + '" data-kind-pick="' + it.kind + '"' + (it.disabled ? ' aria-disabled="true" title="' + escAttr("已存在相同的「" + EDGE_DEFS[it.kind].short + "」关系，不能重复") + '"' : "") + ">" +
      kindGlyphSvg(it.kind) +
      '<span class="kp-name">' + esc(EDGE_DEFS[it.kind].short) + "</span>" +
      (it.current ? '<span class="kp-chk" aria-hidden="true">✓</span>' : "") +
      (it.disabled ? '<span class="kp-note">' + esc(it.note) + "</span>" : "") +
      "</button>").join("");
    menu.setAttribute("aria-label", "切换关系类型：" + nodeLabel(from) + " → " + nodeLabel(to));
    menu.innerHTML = head + rows;
    menu.hidden = false;
    const mw = menu.offsetWidth || 236, mh = menu.offsetHeight || 240;
    menu.style.left = Math.min(Math.max(6, clientX + 2), Math.max(6, window.innerWidth - mw - 6)) + "px";
    menu.style.top = Math.min(Math.max(6, clientY + 2), Math.max(6, window.innerHeight - mh - 6)) + "px";
    const cur = menu.querySelector('.kp-item[aria-checked="true"]') || menu.querySelector('.kp-item:not([aria-disabled="true"])');
    if (cur) { cur.focus(); try { cur.scrollIntoView({ block: "nearest" }); } catch (e2) { /* ignore */ } }
  }
  function kpMove(mode) {
    const items = [...document.querySelectorAll('#kind-picker .kp-item:not([aria-disabled="true"])')];
    if (!items.length) return;
    let idx = items.indexOf(document.activeElement);
    if (mode === "first") idx = 0;
    else if (mode === "last") idx = items.length - 1;
    else { if (idx < 0) idx = mode > 0 ? -1 : items.length; idx = (idx + mode + items.length) % items.length; }
    items[idx].focus();
  }
  function pickKind(kind) {
    const pk = kindPick; if (!pk) return;
    if (pk.view === "usecase") { pickUcKind(kind); return; }
    const edge = edgeById(pk.edgeId);
    if (!edge) { closeKindPicker(); return; }
    if (kind === edge.kind) { closeKindPicker(); return; } // 点当前类型：仅关闭，不改、不 toast
    const res = setEdgeKind(edge, kind);
    if (!res.ok) { showToast("不能改为该类型：" + res.reason); return; } // v21（#87 修复 D3 / §18.5 / AC-205）：被拒 → toast + 选择器保持打开（可换选；Esc / 点外关闭）
    closeKindPicker();
    renderForm(); // 右栏关系表单类型下拉同步
    afterModelEdit({ noTree: true }); // 预览重绘 + 保存（改类型不移动图形 → 无避让）
    showToast("已将关系类型切换为「" + EDGE_DEFS[kind].short + "」");
  }

  // ============================================================
  // 选择 / 渲染协同
  // ============================================================
  function select(next) {
    if (next && next.type === "edge" && !edgeById(next.id)) next = null;
    if (next && next.type === "node" && !nodeById(next.id)) next = null;
    if (next && next.type === "pkg" && !pkgById(next.id)) next = null;
    if (next && next.type === "note" && !noteById(next.id)) next = null;
    const same = JSON.stringify(sel) === JSON.stringify(next);
    sel = next;
    ui.relBox = false;
    revealSelection(true); // v20（Demo v12 · 0.6.0 §19）：「选中揭示」——选中的包 / 类 / 接口在折叠的包内 → 自动展开祖先
    renderTree();
    renderPreview();
    renderForm();
    if (!same) { /* reserved */ }
  }
  function afterModelEdit(opts) {
    const o = opts || {};
    // v19（Demo v11 · 0.5.0 §17）：任何模型编辑提交后做一次防重叠避让（无重叠 → 零改动、零 toast）
    const av = legalizeOverlaps(o.active || null);
    revealSelection(false); // v20（§19）：结构变化使选中对象进入折叠包（如改所属包 / 上级包）→ 自动展开祖先；无关编辑不打扰
    if (av.count && !o.deferToast) showToast(avoidToastMsg(av), 2800);
    if (!o.noTree) renderTree();
    renderPreview();
    if (o.form) renderForm();
    save();
    return av;
  }
  function refreshAll() {
    if (els.modelName.value !== (model.name || "")) els.modelName.value = model.name || "";
    renderTree();
    renderPreview();
    renderForm();
  }

  // ============================================================
  // Toast / 弹窗
  // ============================================================
  function showToast(msg, ms) {
    els.toast.textContent = msg;
    els.toast.classList.add("show");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { els.toast.classList.remove("show"); }, ms || 2600);
  }
  function openDlg(id) {
    const dlg = $(id); if (!dlg) return;
    closeKindPicker(); // v20（§18）：打开弹窗时关闭类型选择器
    dlg.hidden = false;
    const box = dlg.querySelector(".modal"); if (box) setTimeout(() => box.focus(), 0);
  }
  function closeDlg(id) { const dlg = $(id); if (dlg) dlg.hidden = true; }
  function anyDlgOpen() { return ["dlg-export", "dlg-help", "dlg-confirm"].some((id) => !$(id).hidden); }
  function askConfirm(title, html, onOk, okLabel) {
    $("dlg-confirm-title").textContent = title;
    els.confirmBody.innerHTML = html;
    const okBtn = $("btn-confirm-ok");
    if (okBtn) okBtn.textContent = okLabel || "删除";
    confirmCb = onOk;
    openDlg("dlg-confirm");
  }

  // ============================================================
  // 模型编辑操作
  // ============================================================
  function contextPackageId() {
    if (sel && sel.type === "pkg") return sel.id;
    if (sel && sel.type === "node") { const n = selectedNode(); return n ? n.packageId : null; }
    return null;
  }
  function addPackage(parentId, name) {
    const p = { id: uid("pkg"), name: name || "新包", parentId: parentId || null };
    pkgs().push(p);
    return p;
  }
  function addNode(kind, packageId, name) {
    const n = { id: uid("n"), kind, packageId: packageId || null, name: name || (kind === "interface" ? "新接口" : "新类"), isAbstract: false, attributes: [], methods: [] };
    nodes().push(n);
    return n;
  }
  function focusNameField() {
    const inp = els.form.querySelector('[data-bind="node.name"], [data-bind="pkg.name"]');
    if (inp) { inp.focus(); try { inp.select(); } catch (e) {} }
  }
  function descendantsOfPkg(pid) { return new Set(collectPkgPreorder(pid)); }

  // v16（0.3.0 备注 · #57 §2.6）：备注增删与级联
  function addNote(targetKind, targetId) {
    if (!Array.isArray(model.notes)) model.notes = [];
    if (model.notes.length >= NOTE_MAX_COUNT) return null;
    const exists = targetKind === "classifier" ? !!nodeById(targetId) : targetKind === "package" ? !!pkgById(targetId) : targetKind === "relation" ? !!edgeById(targetId) : false;
    if (!exists) return null;
    const nt = { id: uid("nt"), text: NOTE_DEFAULT_TEXT, targetKind, targetId };
    model.notes.push(nt);
    return nt;
  }
  function deleteNote(id) {
    model.notes = notes().filter((x) => x.id !== id);
    deleteNoteOverride(id);
    if (sel && sel.type === "note" && sel.id === id) sel = null;
  }
  // 删除目标时级联删除挂在其上的备注（pred(nt) 为 true 的备注删除）；返回删除条数
  function pruneNotes(pred) {
    const keep = [], dead = [];
    for (const nt of notes()) { if (pred(nt)) { dead.push(nt); deleteNoteOverride(nt.id); } else keep.push(nt); }
    if (dead.length) {
      model.notes = keep;
      if (sel && sel.type === "note" && dead.some((x) => x.id === sel.id)) sel = null;
    }
    return dead.length;
  }
  function nodeDeleteNoteCount(id) {
    const deadEdges = new Set(edges().filter((e) => e.from === id || e.to === id).map((e) => e.id));
    return notes().filter((nt) => (nt.targetKind === "classifier" && nt.targetId === id) || (nt.targetKind === "relation" && deadEdges.has(nt.targetId))).length;
  }
  function pkgDeleteNoteCount(id) {
    const dead = descendantsOfPkg(id);
    const deadNodes = new Set(nodes().filter((n) => n.packageId && dead.has(n.packageId)).map((n) => n.id));
    const deadEdges = new Set(edges().filter((e) => deadNodes.has(e.from) || deadNodes.has(e.to)).map((e) => e.id));
    return notes().filter((nt) => (nt.targetKind === "package" && dead.has(nt.targetId)) || (nt.targetKind === "classifier" && deadNodes.has(nt.targetId)) || (nt.targetKind === "relation" && deadEdges.has(nt.targetId))).length;
  }
  function edgeDeleteNoteCount(id) { return notes().filter((nt) => nt.targetKind === "relation" && nt.targetId === id).length; }

  function deleteNode(id) {
    const deadEdges = new Set(edges().filter((e) => e.from === id || e.to === id).map((e) => e.id));
    model.edges = edges().filter((e) => e.from !== id && e.to !== id);
    for (const e of edges()) if (e.associationClassId === id) e.associationClassId = null; // v7（#44）：删除关联类 → 清空引用
    model.nodes = nodes().filter((n) => n.id !== id);
    deleteClassifierOverride(id);
    deleteRouteOverrides(deadEdges); // v18（0.4.0 §14）：级联删除的关系一并清手动走线
    pruneNotes((nt) => (nt.targetKind === "classifier" && nt.targetId === id) || (nt.targetKind === "relation" && deadEdges.has(nt.targetId)));
    if (sel && sel.id === id) sel = null;
  }
  function deletePkg(id) {
    const dead = descendantsOfPkg(id);
    const deadNodes = new Set(nodes().filter((n) => n.packageId && dead.has(n.packageId)).map((n) => n.id));
    const deadEdges = new Set(edges().filter((e) => deadNodes.has(e.from) || deadNodes.has(e.to)).map((e) => e.id));
    model.edges = edges().filter((e) => !deadNodes.has(e.from) && !deadNodes.has(e.to));
    for (const e of edges()) if (e.associationClassId && deadNodes.has(e.associationClassId)) e.associationClassId = null; // v7（#44）
    model.nodes = nodes().filter((n) => !deadNodes.has(n.id));
    model.packages = pkgs().filter((p) => !dead.has(p.id));
    deletePkgOverrides(dead);
    deleteClassifierOverrides(deadNodes);
    deleteRouteOverrides(deadEdges); // v18（0.4.0 §14）：级联删除的关系一并清手动走线
    pruneNotes((nt) => (nt.targetKind === "package" && dead.has(nt.targetId)) || (nt.targetKind === "classifier" && deadNodes.has(nt.targetId)) || (nt.targetKind === "relation" && deadEdges.has(nt.targetId)));
    if (sel && ((sel.type === "pkg" && dead.has(sel.id)) || (sel.type === "node" && deadNodes.has(sel.id)) || sel.type === "edge")) sel = null;
  }

  // v19（Demo v11 · 0.5.0 §15）：删除确认 / 执行抽成共用函数 —— 右栏「删除…」按钮与 Delete / Backspace 快捷键共用同一套确认框、级联与 toast
  function confirmDeletePkg(p) {
    const dead = descendantsOfPkg(p.id);
    const nCls = nodes().filter((x) => x.packageId && dead.has(x.packageId) && x.kind === "class").length;
    const nIf = nodes().filter((x) => x.packageId && dead.has(x.packageId) && x.kind === "interface").length;
    const deadNodes = new Set(nodes().filter((x) => x.packageId && dead.has(x.packageId)).map((x) => x.id));
    const nRel = edges().filter((x) => deadNodes.has(x.from) || deadNodes.has(x.to)).length;
    const nNote = pkgDeleteNoteCount(p.id);
    askConfirm("删除包", "<p>删除包「" + esc((p.name || "").trim() || "未命名包") + "」？</p><p style=\"color:var(--ink-2)\">其下 " + (dead.size - 1) + " 个子包、" + nCls + " 个类、" + nIf + " 个接口、" + nRel + " 条关系将一并删除。</p>" + (nNote ? "<p style=\"color:var(--ink-2)\">" + nNote + " 条备注将一并删除。</p>" : ""), () => { deletePkg(p.id); sel = null; refreshAll(); save(); showToast("已删除包"); });
  }
  function confirmDeleteNode(n) {
    const k = kindZh(n);
    const nRel = edges().filter((x) => x.from === n.id || x.to === n.id).length;
    const nNote = nodeDeleteNoteCount(n.id);
    askConfirm("删除" + k, "<p>删除" + k + "「" + esc(nodeLabel(n)) + "」？</p>" + (nRel ? "<p style=\"color:var(--ink-2)\">与它相连的 " + nRel + " 条关系将一并删除。</p>" : "") + (nNote ? "<p style=\"color:var(--ink-2)\">" + nNote + " 条备注将一并删除。</p>" : ""), () => { deleteNode(n.id); sel = null; refreshAll(); save(); showToast("已删除" + k); });
  }
  function confirmDeleteEdge(edge) {
    const def = EDGE_DEFS[edge.kind];
    const nNote = edgeDeleteNoteCount(edge.id);
    askConfirm("删除关系", "<p>删除这条「" + esc(def.short) + "」关系（" + esc(nodeLabel(nodeById(edge.from))) + " → " + esc(nodeLabel(nodeById(edge.to))) + "）？</p>" + (nNote ? "<p style=\"color:var(--ink-2)\">" + nNote + " 条备注将一并删除。</p>" : ""), () => { model.edges = edges().filter((x) => x.id !== edge.id); clearRelationRoute(edge.id); pruneNotes((nt) => nt.targetKind === "relation" && nt.targetId === edge.id); sel = null; refreshAll(); save(); showToast("已删除关系"); });
  }
  function deleteSelectedNote() {
    const nt = selectedNote(); if (!nt) return;
    const tsel = noteTargetSel(nt); const tparts = tsel.split(":");
    deleteNote(nt.id);
    sel = null; save();
    select({ type: tparts[0], id: tparts.slice(1).join(":") }); // 删后备注后回到挂靠对象表单
    refreshAll();
    showToast("已删除备注");
  }
  // §15：选中对象（类 / 接口 / 包 / 关系 / 备注）的键盘删除（Delete / Backspace）—— 与右栏「删除…」按钮同一路径
  function requestDeleteSelected() {
    if (!sel) return false;
    if (sel.type === "node") { const n = nodeById(sel.id); if (!n) return false; confirmDeleteNode(n); return true; }
    if (sel.type === "pkg") { const p = pkgById(sel.id); if (!p) return false; confirmDeletePkg(p); return true; }
    if (sel.type === "edge") { const edge = edgeById(sel.id); if (!edge) return false; confirmDeleteEdge(edge); return true; }
    if (sel.type === "note") { const nt = noteById(sel.id); if (!nt) return false; deleteSelectedNote(); return true; }
    return false;
  }
  function isEditableEl(t) {
    if (!t) return false;
    const tag = t.tagName ? String(t.tagName).toUpperCase() : "";
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || !!t.isContentEditable;
  }
  function isDeleteShortcutBlocked(e) {
    if (renameUi || memberUi || noteEditUi) return true;            // 内联编辑中（Esc / Enter / Backspace 由输入框自行处理）
    if (isEditableEl(e.target) || isEditableEl(document.activeElement)) return true; // 输入框 / 文本域 / 下拉 / contentEditable 聚焦
    if (anyDlgOpen() || drag || ucDrag || createMenu || projUi.open || ui.multOpen) return true; // 弹窗 / 拖动中 / 菜单 / 下拉
    return false;
  }

  function addQuickEntry(list) {
    const n = selectedNode(); if (!n) return;
    const quick = els.form.querySelector('[data-role="quick"][data-list="' + list + '"]');
    if (!quick) return;
    const raw = quick.value;
    const parts = raw.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
    if (!parts.length) { quick.focus(); return; }
    n[list] = (n[list] || []).concat(parts);
    quick.value = "";
    rerenderRows(list);
    const avQ = afterModelEdit({ noTree: true, active: ["node:" + n.id], deferToast: true });
    quick.focus();
    showToast((parts.length > 1 ? "已添加 " + parts.length + " 条" : "已添加") + avoidToastSuffix(avQ));
  }
  function rerenderRows(list) {
    const n = selectedNode(); if (!n) return;
    const box = els.form.querySelector('[data-rows="' + list + '"]');
    if (!box) return;
    box.innerHTML = rowsHtml(list);
    const cnt = els.form.querySelector('[data-count="' + list + '"]');
    if (cnt) cnt.textContent = String((n[list] || []).length);
  }
  function focusInline(list, idx) {
    const inp = els.form.querySelector('input[data-role="inline"][data-list="' + list + '"][data-idx="' + idx + '"]');
    if (inp) { inp.focus(); try { const v = inp.value.length; inp.setSelectionRange(v, v); } catch (e) {} }
  }

  // ============================================================
  // 表单事件
  // ============================================================
  function setNameError(show) {
    const e = $("name-err"); if (e) e.hidden = !show;
  }
  function onFormClick(e) {
    if (activeView === "usecase") { onUcFormClick(e); return; }
    const selEl = e.target.closest("[data-sel]");
    if (selEl) {
      const [type, id] = selEl.getAttribute("data-sel").split(":");
      select({ type, id });
      return;
    }
    const comboInp = e.target.closest && e.target.closest(".combo-input");
    if (comboInp) { openMultList(comboInp.getAttribute("data-bind").slice(5)); return; }
    const btn = e.target.closest("[data-act]");
    if (!btn) return;
    const act = btn.getAttribute("data-act");
    const n = selectedNode(), p = selectedPkg(), edge = selectedEdge();
    switch (act) {
      case "mult-toggle": {
        const field = btn.getAttribute("data-field");
        const wasOpen = ui.multOpen === field;
        if (wasOpen) closeMultList(); else openMultList(field);
        const inp = multInputOf(field); if (inp) inp.focus();
        break;
      }
      case "mult-pick": {
        const field = btn.getAttribute("data-field");
        if (ui.multOpen === field) pickMult(field, btn.getAttribute("data-val"));
        break;
      }
      case "sample": loadSample(); break;
      case "clear-model": askConfirm("清空模型", "<p>将删除当前工程的全部内容（类图：包、类、接口、关系与备注；用例图：参与者、用例、系统边界与关系）及手动布局，且无法恢复。确定清空？</p>", () => { model = normalizeModel({ name: model.name }); sel = null; ucSel = null; ucUi.relBox = false; closeCreateMenu(); treeUi.collapsed.clear(); lastSelAncKey = ""; lastUcSelAncKey = ""; closeKindPicker(); /* v22：清空模型 = 清空整个工程（类图 + 用例图） */ refreshAll(); save(); showToast("已清空模型"); }); break;
      case "add-class-here": { const x = addNode("class", p.id, "新类"); const avA = legalizeOverlaps(["node:" + x.id]); if (avA.count) { save(); showToast(avoidToastMsg(avA), 2800); } select({ type: "node", id: x.id }); focusNameField(); break; }
      case "add-iface-here": { const x = addNode("interface", p.id, "新接口"); const avB = legalizeOverlaps(["node:" + x.id]); if (avB.count) { save(); showToast(avoidToastMsg(avB), 2800); } select({ type: "node", id: x.id }); focusNameField(); break; }
      case "add-subpkg": { const x = addPackage(p.id, "新子包"); const avC = legalizeOverlaps(["pkg:" + x.id]); if (avC.count) { save(); showToast(avoidToastMsg(avC), 2800); } select({ type: "pkg", id: x.id }); focusNameField(); break; }
      case "del-pkg": { confirmDeletePkg(p); break; }
      case "dup-node": {
        const copy = clone(n); copy.id = uid("n"); copy.name = (((n.name || "").trim() || "未命名") + " 副本").slice(0, 40);
        nodes().splice(nodes().indexOf(n) + 1, 0, copy);
        const avD = legalizeOverlaps(["node:" + copy.id]); if (avD.count) showToast(avoidToastMsg(avD), 2800);
        select({ type: "node", id: copy.id }); focusNameField(); save(); showToast("已复制");
        break;
      }
      case "del-node": { confirmDeleteNode(n); break; }
      case "add-note": {
        const raw = btn.getAttribute("data-note-target") || ""; const idx = raw.indexOf(":");
        const kind = raw.slice(0, idx), tid = raw.slice(idx + 1);
        const nt = addNote(kind, tid);
        if (!nt) { showToast("每个工程最多 " + NOTE_MAX_COUNT + " 条备注", 2600); break; }
        afterModelEdit({ noTree: true });
        select({ type: "note", id: nt.id });
        const inp = els.form.querySelector('[data-bind="note.text"]');
        if (inp) { inp.focus(); try { inp.select(); } catch (err) { /* ignore */ } }
        break;
      }
      case "del-note": { deleteSelectedNote(); break; }
      case "del-note-row": {
        const nid = btn.getAttribute("data-note-id");
        if (!noteById(nid)) break;
        deleteNote(nid);
        afterModelEdit({ noTree: true, form: true }); save();
        showToast("已删除备注");
        break;
      }
      case "toggle-relbox": ui.relBox = !ui.relBox; renderForm(); break;
      case "cancel-relbox": ui.relBox = false; renderForm(); break;
      case "add-rel-confirm": {
        const kindEl = els.form.querySelector('[data-role="newrel-kind"]');
        const targetEl = els.form.querySelector('[data-role="newrel-target"]');
        if (!kindEl || !targetEl || !targetEl.value) { showToast("请选择目标节点"); return; }
        const check = canLink(kindEl.value, n.id, targetEl.value);
        if (!check.ok) { showToast("无法添加：" + check.reason); return; }
        const edge = createEdge(kindEl.value, n.id, targetEl.value);
        ui.relBox = false;
        select({ type: "edge", id: edge.id });
        showToast("已新建" + EDGE_DEFS[kindEl.value].short + "关系");
        break;
      }
      case "edge-add-assoc": {
        if (!edge) return;
        const nn = addNode("class", null, "关联类");
        ensureLayout();
        for (const x of edges()) if (x.id !== edge.id && x.associationClassId === nn.id) x.associationClassId = null;
        edge.associationClassId = nn.id;
        afterModelEdit({ active: ["node:" + nn.id] });
        select({ type: "node", id: nn.id });
        focusNameField();
        save();
        showToast("已新建关联类「关联类」并挂到当前关系（自动落在关系线中点下方）", 3400);
        break;
      }
      case "edge-reset-route": {
        // v18（0.4.0 §14）：右栏「恢复自动走线」——清该关系手动走线（键盘可达 / 可发现性保底入口）
        const edge = selectedEdge(); if (!edge) break;
        if (clearRelationRoute(edge.id)) { save(); select({ type: "edge", id: edge.id }); showToast("已恢复自动走线", 2800); }
        break;
      }
      case "del-edge": { confirmDeleteEdge(edge); break; }
      case "list-add": addQuickEntry(btn.getAttribute("data-list")); break;
      case "list-up": case "list-down": {
        const list = btn.getAttribute("data-list"); const i = +btn.getAttribute("data-idx"); const j = act === "list-up" ? i - 1 : i + 1;
        const arr = n[list] || []; if (j < 0 || j >= arr.length) break;
        const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
        rerenderRows(list); afterModelEdit({ noTree: true, active: ["node:" + n.id] });
        break;
      }
      case "list-del": {
        const list = btn.getAttribute("data-list"); const i = +btn.getAttribute("data-idx");
        const arr = (n[list] || []).slice(); arr.splice(i, 1); n[list] = arr;
        rerenderRows(list); afterModelEdit({ noTree: true, active: ["node:" + n.id] });
        break;
      }
      default: break;
    }
  }

  function onFormInput(e) {
    const t = e.target;
    const bind = t.getAttribute && t.getAttribute("data-bind");
    if (bind) {
      const v = t.value;
      if (bind.indexOf("uc.") === 0) { onUcFormInput(t, bind, v); return; }
      if (bind === "node.name") {
        const n = selectedNode(); if (!n) return;
        n.name = v; setNameError(!v.trim());
        const title = els.form.querySelector(".ftitle"); if (title) title.textContent = v.trim() || "未命名" + kindZh(n);
        afterModelEdit({ noTree: false, active: ["node:" + n.id] });
      } else if (bind === "pkg.name") {
        const p = selectedPkg(); if (!p) return;
        p.name = v; setNameError(!v.trim());
        const title = els.form.querySelector(".ftitle"); if (title) title.textContent = v.trim() || "未命名包";
        afterModelEdit({ noTree: false, active: ["pkg:" + p.id] });
      } else if (bind === "model.name") {
        model.name = v; els.modelName.value = v; setNameError(!v.trim()); save();
        if (projUi.open) renderProjMenu();
      } else if (bind === "edge.label" || bind === "edge.fromMult" || bind === "edge.toMult") {
        const edge = selectedEdge(); if (!edge) return;
        const field = bind.split(".")[1];
        edge[field] = v;
        afterModelEdit({ noTree: true });
        // 多重度下拉展开时：手填内容实时同步到列表（自定义值显示为「当前手填值」）
        if ((field === "fromMult" || field === "toMult") && ui.multOpen === field) {
          const list = multListOf(field);
          if (list) list.innerHTML = multListHtml(field, v);
        }
      } else if (bind === "note.text") {
        // v16（0.3.0 备注）：输入即保存（非空才写入模型；清空时显示错误、失焦恢复上一次有效文本 — 空文本不落库）
        const nt = selectedNote(); if (!nt) return;
        const ok = !!String(v || "").trim();
        const err = $("note-err"); if (err) err.hidden = ok;
        t.classList.toggle("is-invalid", !ok);
        t.setAttribute("aria-invalid", ok ? "false" : "true");
        if (ok) { nt.text = v; afterModelEdit({ noTree: true }); }
      }
      return;
    }
    if (t.getAttribute && t.getAttribute("data-role") === "inline") {
      const list = t.getAttribute("data-list"); const i = +t.getAttribute("data-idx");
      const n = selectedNode(); if (!n) return;
      (n[list] || [])[i] = t.value;
      afterModelEdit({ noTree: true, active: ["node:" + n.id] });
    }
  }

  function onFormKeydown(e) {
    const t = e.target;
    if (e.isComposing || e.keyCode === 229) return;
    const bindNow = t.getAttribute && t.getAttribute("data-bind");
    if (bindNow === "edge.fromMult" || bindNow === "edge.toMult") {
      const field = bindNow.slice(5);
      const list = multListOf(field);
      if (!list) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (list.hidden) openMultList(field, { active: "current" }); else moveActiveOption(list, 1);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        if (list.hidden) openMultList(field, { active: "current" }); else moveActiveOption(list, -1);
      } else if (e.key === "Enter") {
        if (!list.hidden) {
          e.preventDefault();
          const act = list.querySelector(".combo-opt.is-active");
          if (act) pickMult(field, act.getAttribute("data-val")); else closeMultList();
        }
      } else if (e.key === "Escape") {
        if (!list.hidden) { e.preventDefault(); e.stopPropagation(); closeMultList(); }
      } else if (e.key === "Tab") {
        if (!list.hidden) closeMultList();
      }
      return;
    }
    if (t.getAttribute && t.getAttribute("data-role") === "quick") {
      if (e.key === "Enter") { e.preventDefault(); addQuickEntry(t.getAttribute("data-list")); }
      return;
    }
    if (t.getAttribute && t.getAttribute("data-role") === "inline") {
      const list = t.getAttribute("data-list"); const i = +t.getAttribute("data-idx");
      const n = selectedNode(); if (!n) return;
      const arr = n[list] || [];
      if (e.key === "Enter") {
        e.preventDefault();
        arr[i] = t.value;
        if (t.value.trim() === "" ) { return; }
        arr.splice(i + 1, 0, "");
        rerenderRows(list);
        focusInline(list, i + 1);
        afterModelEdit({ noTree: true, active: ["node:" + n.id] });
      } else if (e.key === "Backspace" && t.value === "") {
        e.preventDefault();
        arr.splice(i, 1);
        rerenderRows(list);
        if (i > 0) focusInline(list, i - 1);
        else { const q = els.form.querySelector('[data-role="quick"][data-list="' + list + '"]'); if (q) q.focus(); }
        afterModelEdit({ noTree: true, active: ["node:" + n.id] });
      }
    }
  }

  function onFormPaste(e) {
    const t = e.target;
    if (!t.getAttribute || t.getAttribute("data-role") !== "quick") return;
    const text = (e.clipboardData && e.clipboardData.getData("text")) || "";
    if (!/\r?\n/.test(text.trim())) return;
    e.preventDefault();
    const n = selectedNode(); if (!n) return;
    const list = t.getAttribute("data-list");
    const prefix = t.value.trim();
    const combined = prefix ? prefix + "\n" + text : text;
    const parts = combined.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
    if (!parts.length) return;
    n[list] = (n[list] || []).concat(parts);
    t.value = "";
    rerenderRows(list);
    const avP = afterModelEdit({ noTree: true, active: ["node:" + n.id], deferToast: true });
    t.focus();
    showToast("已添加 " + parts.length + " 条" + avoidToastSuffix(avP));
  }

  function onFormChange(e) {
    const t = e.target;
    const bind = t.getAttribute && t.getAttribute("data-bind-change");
    if (!bind) return;
    if (bind.indexOf("uc.") === 0) { onUcFormChange(t, bind); return; }
    if (bind === "node.packageId") {
      const n = selectedNode(); if (!n) return;
      n.packageId = t.value || null;
      deleteClassifierOverride(n.id); // v6：右栏改所属包 → 手动位置相对坐标失效，清除（回到新包自动布局）
      afterModelEdit({ form: true, active: ["node:" + n.id] });
    } else if (bind === "node.isAbstract") {
      const n = selectedNode(); if (!n) return;
      n.isAbstract = !!t.checked;
      afterModelEdit({ form: false });
    } else if (bind === "pkg.parentId") {
      const p = selectedPkg(); if (!p) return;
      const next = t.value || null;
      if (next && descendantsOfPkg(next).has(p.id)) { showToast("不能把包移到自己的子包下"); renderForm(); return; }
      p.parentId = next;
      deletePkgOverride(p.id); // 换了父包：相对坐标失效，清除该包的手动几何
      afterModelEdit({ form: true, active: ["pkg:" + p.id] });
    } else if (bind === "edge.associationClassId") {
      const edge = selectedEdge(); if (!edge) return;
      const nid = t.value || null;
      if (nid && (nid === edge.from || nid === edge.to)) { renderForm(); return; }
      if (nid) { for (const x of edges()) if (x.id !== edge.id && x.associationClassId === nid) x.associationClassId = null; } // 一个类 / 接口同时至多挂一条关系
      edge.associationClassId = nid;
      renderForm(); afterModelEdit({ noTree: true });
    } else if (bind === "edge.kind") {
      const edge = selectedEdge(); if (!edge) return;
      const res = setEdgeKind(edge, t.value); // v20（§18）：与双击选择器同一 patch 路径
      if (!res.ok) { showToast("不能改为该类型：" + res.reason); renderForm(); return; }
      renderForm(); afterModelEdit({ noTree: true });
    } else if (bind === "edge.from" || bind === "edge.to") {
      const edge = selectedEdge(); if (!edge) return;
      const nf = bind === "edge.from" ? t.value : edge.from;
      const nt = bind === "edge.to" ? t.value : edge.to;
      if (nf === nt) { showToast("关系的起点和终点不能是同一个节点"); renderForm(); return; }
      const fn = nodeById(nf), tn = nodeById(nt);
      const kinds = edgeKindsFor(fn, tn);
      if (!kinds.length) { showToast("这两个节点之间没有可用的关系类型"); renderForm(); return; }
      let nextKind = edge.kind;
      if (!kinds.includes(nextKind)) {
        nextKind = kinds.includes("association") ? "association" : kinds[0];
      }
      if (edges().some((x) => x.id !== edge.id && x.kind === nextKind && x.from === nf && x.to === nt)) { showToast("已存在相同的关系（" + nodeLabel(fn) + " → " + nodeLabel(tn) + "）"); renderForm(); return; }
      edge.from = nf; edge.to = nt; edge.kind = nextKind;
      clearRelationRoute(edge.id); // v18（0.4.0 §14）：改端点 → 清该关系手动走线（改类型 / 标签 / 多重度 / 关联类保留）
      if (edge.associationClassId && (edge.associationClassId === nf || edge.associationClassId === nt)) edge.associationClassId = null; // 关联类不能变成端点
      renderForm(); afterModelEdit({ noTree: true });
      if (nextKind !== edge.kind) showToast("该组合下已自动切换为「" + EDGE_DEFS[nextKind].short + "」");
    }
  }

  // ============================================================
  // 画布缩放（纯视图状态，不写入模型、不影响导出）
  // ============================================================
  function updateZoomUi(empty) {
    if (!els.zoomPct) return;
    const pct = Math.round(ui.zoom * 100) + "%";
    els.zoomPct.textContent = pct;
    els.zoomPct.setAttribute("aria-label", "当前缩放 " + pct + "，点击恢复 100%");
    els.zoomOut.disabled = !!empty || ui.zoom <= ZOOM_MIN + 1e-6;
    els.zoomIn.disabled = !!empty || ui.zoom >= ZOOM_MAX - 1e-6;
    els.zoomFit.disabled = !!empty;
    if (els.btnResetLayout) els.btnResetLayout.disabled = activeView === "usecase" ? !hasUcManualLayout() : !hasManualLayout();
  }
  function applyZoom(next, anchor) {
    const z = clampZoom(next);
    const before = anchor && layoutInfo ? clientToView(anchor.x, anchor.y) : null;
    if (drag) { drag = null; endDragListeners(); endPkgDragUi(); removeGhost(); removeNodeGhost(); clearHighlights(); setDropHighlight(null); setLinkSource(null); }
    if (ucDrag) ucCancelDrag();
    ui.zoom = z;
    renderPreview();
    if (anchor && before && layoutInfo) {
      const cur = clientToView(anchor.x, anchor.y);
      els.canvasScroll.scrollLeft += (before.x - cur.x) * z;
      els.canvasScroll.scrollTop += (before.y - cur.y) * z;
    }
  }
  function zoomViewportCenter() { const r = els.canvasScroll.getBoundingClientRect(); return { x: r.left + els.canvasScroll.clientWidth / 2, y: r.top + els.canvasScroll.clientHeight / 2 }; }
  function zoomStep(dir, anchor) {
    const cur = ui.zoom;
    let next = cur;
    if (dir > 0) { const n1 = ZOOM_PRESETS.find((v) => v > cur + 0.001); if (n1 != null) next = n1; }
    else { for (let i = ZOOM_PRESETS.length - 1; i >= 0; i--) { if (ZOOM_PRESETS[i] < cur - 0.001) { next = ZOOM_PRESETS[i]; break; } } }
    if (Math.abs(next - cur) < 0.001) return;
    applyZoom(next, anchor || zoomViewportCenter());
  }
  // Ctrl/⌘ + 滚轮：每格 ×/÷ 1.1，四舍五入到 5%，以光标为锚点
  function zoomWheelStep(dir, anchor) {
    const cur = ui.zoom;
    const next = roundZoom5(dir > 0 ? cur * 1.1 : cur / 1.1);
    if (Math.abs(next - cur) < 0.001) return;
    applyZoom(next, anchor);
  }
  function zoomReset100() { if (Math.abs(ui.zoom - 1) < 0.001) return; applyZoom(1, zoomViewportCenter()); }
  function zoomFit() {
    if (!layoutInfo || !hasActiveViewContent()) return;
    const availW = Math.max(50, els.canvasScroll.clientWidth - 28);
    const availH = Math.max(50, els.canvasScroll.clientHeight - 28);
    // 适应窗口：只缩小、不放大（上限 100%）；下限 25%；向下取整到 1%
    let s = Math.min(availW / layoutInfo.width, availH / layoutInfo.height, 1);
    s = Math.max(ZOOM_MIN, Math.floor(s * 100) / 100);
    applyZoom(s);
    els.canvasScroll.scrollLeft = 0; els.canvasScroll.scrollTop = 0;
    showToast("已适应窗口：" + Math.round(ui.zoom * 100) + "%", 1800);
  }

  // ============================================================
  // 预览交互：选中 / 拖拽建关系（＋ 把手起手）/ 类·接口拖入拖出包（本体起手）/ 包移动 / 包改大小
  // ============================================================
  function clientToView(clientX, clientY) {
    const svg = els.diagram;
    const rect = svg.getBoundingClientRect();
    if (!layoutInfo || rect.width <= 0) return { x: 0, y: 0 };
    const scale = ui.zoom || rect.width / layoutInfo.width;
    return { x: (clientX - rect.left) / scale, y: (clientY - rect.top) / scale };
  }
  function nodeCenterView(id) {
    const b = layoutInfo && layoutInfo.boxes[id];
    return b ? { x: b.x + b.w / 2, y: b.y + b.h / 2 } : { x: 0, y: 0 };
  }
  function setGhost(sx, sy, ex, ey, stroke) {
    const svg = els.diagram;
    let g = svg.querySelector("#ghost-line");
    if (!g) {
      g = document.createElementNS("http://www.w3.org/2000/svg", "g");
      g.setAttribute("id", "ghost-line");
      g.setAttribute("pointer-events", "none");
      svg.appendChild(g);
    }
    g.innerHTML = '<line x1="' + f1(sx) + '" y1="' + f1(sy) + '" x2="' + f1(ex) + '" y2="' + f1(ey) + '" stroke="' + stroke + '" stroke-width="1.8" stroke-dasharray="5 4" stroke-linecap="round"/><circle cx="' + f1(ex) + '" cy="' + f1(ey) + '" r="4" fill="' + stroke + '"/>';
  }
  function removeGhost() { const g = els.diagram.querySelector("#ghost-line"); if (g) g.remove(); }
  function removeNodeGhost() { const g = els.diagram.querySelector("#node-ghost"); if (g) g.remove(); }
  function clearHighlights() {
    els.diagram.querySelectorAll(".node.lnk-ok, .node.lnk-bad").forEach((n) => n.classList.remove("lnk-ok", "lnk-bad"));
  }
  // ============================================================
  // v17（Demo v9）：画布全屏（页内全屏 + 可选系统全屏）+ ＋ 把手悬停宽限 / 命中增强
  // ============================================================
  function syncFsUi() {
    const on = fsUi.on;
    if (els.app) els.app.classList.toggle("is-canvas-fs", on);
    if (els.btnCanvasFs) {
      els.btnCanvasFs.setAttribute("aria-pressed", on ? "true" : "false");
      els.btnCanvasFs.textContent = on ? "退出全屏" : "⤢ 全屏";
      els.btnCanvasFs.title = on ? "退出画布全屏（Esc / Alt+Shift+F）" : "画布全屏（Alt+Shift+F）：收起顶栏、左树与右栏，画布铺满窗口；Esc 退出";
      els.btnCanvasFs.setAttribute("aria-label", on ? "退出全屏" : "全屏画布");
    }
    if (els.btnSystemFs) {
      const sys = !!(document.fullscreenElement || document.webkitFullscreenElement);
      els.btnSystemFs.setAttribute("aria-pressed", sys ? "true" : "false");
      els.btnSystemFs.textContent = sys ? "⛶ 退出系统全屏" : "⛶ 系统全屏";
    }
  }
  function setCanvasFs(on, opts) {
    on = !!on;
    opts = opts || {};
    if (fsUi.on === on) { syncFsUi(); return; }
    fsUi.on = on;
    if (on) { closeCreateMenu(); closeProjMenu(); closeMultList(); }
    const sl = els.canvasScroll ? els.canvasScroll.scrollLeft : 0, stp = els.canvasScroll ? els.canvasScroll.scrollTop : 0;
    syncFsUi();
    // 进入 / 退出全屏只改变面板布局：保留缩放、滚动位置与选中；把滚动值原样写回（新视口下尽量保持）
    if (els.canvasScroll) {
      els.canvasScroll.scrollLeft = sl; els.canvasScroll.scrollTop = stp;
      requestAnimationFrame(() => { try { els.canvasScroll.scrollLeft = sl; els.canvasScroll.scrollTop = stp; } catch (e) { /* ignore */ } });
    }
    if (!opts.silent) showToast(on ? "已进入画布全屏（Esc 或「退出全屏」退出）" : "已退出画布全屏", 2000);
  }
  function toggleSystemFs() {
    const doc = document;
    const sysEl = doc.fullscreenElement || doc.webkitFullscreenElement;
    if (sysEl) { try { (doc.exitFullscreen || doc.webkitExitFullscreen).call(doc); } catch (e) { /* ignore */ } return; }
    const root = doc.documentElement;
    const req = root.requestFullscreen || root.webkitRequestFullscreen;
    if (!req) { showToast("当前环境不支持系统全屏；可继续使用画布全屏（Esc 退出）", 3200); return; }
    try {
      const p = req.call(root);
      if (p && typeof p.catch === "function") p.catch(() => showToast("浏览器拒绝了系统全屏请求：仍保持画布全屏（Esc 退出）", 3200));
    } catch (err) { showToast("浏览器拒绝了系统全屏请求：仍保持画布全屏（Esc 退出）", 3200); }
  }
  // ============================================================
  // v19（Demo v11 · 0.5.0 §16）：非全屏模式左右栏隐藏（纯视图状态，不持久化；全屏下切换按钮隐藏，退出全屏恢复进入前的侧栏状态）
  // ============================================================
  function syncPaneUi() {
    if (els.app) { els.app.classList.toggle("hide-left", !paneUi.left); els.app.classList.toggle("hide-right", !paneUi.right); }
    if (els.btnPaneLeft) {
      els.btnPaneLeft.setAttribute("aria-pressed", paneUi.left ? "true" : "false");
      els.btnPaneLeft.textContent = paneUi.left ? "◧ 左栏" : "◧ 显示左栏";
      els.btnPaneLeft.title = paneUi.left ? "隐藏左栏（模型结构），给画布腾空间" : "显示左栏（模型结构）";
      els.btnPaneLeft.setAttribute("aria-label", paneUi.left ? "隐藏左栏（模型结构）" : "显示左栏（模型结构）");
    }
    if (els.btnPaneRight) {
      els.btnPaneRight.setAttribute("aria-pressed", paneUi.right ? "true" : "false");
      els.btnPaneRight.textContent = paneUi.right ? "◨ 右栏" : "◨ 显示右栏";
      els.btnPaneRight.title = paneUi.right ? "隐藏右栏（属性表单），给画布腾空间" : "显示右栏（属性表单）";
      els.btnPaneRight.setAttribute("aria-label", paneUi.right ? "隐藏右栏（属性表单）" : "显示右栏（属性表单）");
    }
  }
  function setPaneVisible(which, on) {
    if (which !== "left" && which !== "right") return;
    on = !!on;
    const sl = els.canvasScroll ? els.canvasScroll.scrollLeft : 0, stp = els.canvasScroll ? els.canvasScroll.scrollTop : 0;
    if (paneUi[which] === on) { syncPaneUi(); return; }
    paneUi[which] = on;
    syncPaneUi();
    // 只改变面板布局（display）：保留缩放、滚动位置与选中；把滚动值写回（新视口下尽量保持）
    if (els.canvasScroll) {
      els.canvasScroll.scrollLeft = sl; els.canvasScroll.scrollTop = stp;
      requestAnimationFrame(() => { try { els.canvasScroll.scrollLeft = sl; els.canvasScroll.scrollTop = stp; } catch (e) { /* ignore */ } });
    }
    showToast((on ? "已显示" : "已隐藏") + (which === "left" ? "左栏（模型结构）" : "右栏（属性表单）"), 1800);
  }
  function lnkClearTimers() { if (lnkUi.showTimer) { clearTimeout(lnkUi.showTimer); lnkUi.showTimer = 0; } if (lnkUi.hideTimer) { clearTimeout(lnkUi.hideTimer); lnkUi.hideTimer = 0; } }
  function lnkApply() {
    if (!els.diagram) return;
    const vis = lnkUi.visibleId;
    els.diagram.querySelectorAll(".node.lnk-visible").forEach((n) => { if (n.getAttribute("data-node") !== vis) n.classList.remove("lnk-visible"); });
    const targetEl = vis ? els.diagram.querySelector('.node[data-node="' + cssEsc(vis) + '"]') : null;
    if (targetEl) targetEl.classList.add("lnk-visible");
    els.diagram.querySelectorAll(".lnk-hit").forEach((h) => h.classList.toggle("is-on", h.getAttribute("data-lnk-hit") === vis));
  }
  function lnkResync() {
    if (lnkUi.pinnedId && nodeById(lnkUi.pinnedId)) lnkUi.visibleId = lnkUi.pinnedId;
    else if (lnkUi.visibleId && !nodeById(lnkUi.visibleId)) { lnkUi.visibleId = null; lnkUi.targetId = null; }
    lnkApply();
  }
  // 指针下的候选节点：「节点框 ∪ ＋ 热区」（热区半径 LNK.HIT_R 屏幕像素）；备注标签 / 虚线热区优先（命中它们时不显示把手）
  function lnkNodeAtClient(x, y) {
    if (!layoutInfo || !els.diagram) return null;
    const top = document.elementFromPoint(x, y);
    if (top && top.closest && top.closest("[data-note], [data-note-link]")) return null;
    const r = els.diagram.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;
    const sx = r.width / layoutInfo.width, sy = r.height / layoutInfo.height;
    let best = null, bestD = Infinity;
    for (const n of nodes()) {
      const b = layoutInfo.boxes[n.id]; const m = layoutInfo.mmap.get(n.id); if (!b || !m) continue;
      const cx = r.left + (b.x + b.w) * sx, cy = r.top + (b.y + m.headerH / 2) * sy;
      const d = Math.hypot(x - cx, y - cy);
      if (d <= LNK.HIT_R + 0.5 && d < bestD) { best = n.id; bestD = d; }
    }
    if (best) return best;
    const list = nodes();
    for (let i = list.length - 1; i >= 0; i--) {
      const b = layoutInfo.boxes[list[i].id]; if (!b) continue;
      if (x >= r.left + b.x * sx && x <= r.left + (b.x + b.w) * sx && y >= r.top + b.y * sy && y <= r.top + (b.y + b.h) * sy) return list[i].id;
    }
    return null;
  }
  function lnkEvaluate(pt) {
    if (activeView !== "class") return;
    lnkUi.lastPt = pt || null;
    if (drag && drag.kind === "link") return; // 拖线中：源节点由 setLinkSource 固定常显
    if (lnkUi.pinnedId) return;
    const id = pt && typeof pt.x === "number" ? lnkNodeAtClient(pt.x, pt.y) : null;
    if (id) {
      lnkUi.targetId = id;
      if (lnkUi.hideTimer) { clearTimeout(lnkUi.hideTimer); lnkUi.hideTimer = 0; }
      if (lnkUi.visibleId === id) { if (lnkUi.showTimer) { clearTimeout(lnkUi.showTimer); lnkUi.showTimer = 0; } return; }
      if (lnkUi.visibleId && lnkUi.visibleId !== id) { lnkUi.visibleId = null; lnkApply(); }
      if (lnkUi.showTimer) return;
      lnkUi.showTimer = setTimeout(() => { lnkUi.showTimer = 0; if (lnkUi.targetId === id && !lnkUi.pinnedId) { lnkUi.visibleId = id; lnkApply(); } }, LNK.SHOW_MS);
    } else {
      lnkUi.targetId = null;
      if (lnkUi.showTimer) { clearTimeout(lnkUi.showTimer); lnkUi.showTimer = 0; }
      if (lnkUi.visibleId && !lnkUi.hideTimer) {
        lnkUi.hideTimer = setTimeout(() => { lnkUi.hideTimer = 0; if (!lnkUi.targetId && !lnkUi.pinnedId) { lnkUi.visibleId = null; lnkApply(); } }, LNK.HIDE_MS);
      }
    }
  }
  // v7：拖拽连线期间，源节点的 ＋ 把手保持显示（.lnk-source）
  function setLinkSource(id) {
    linkSourceId = id || null;
    els.diagram.querySelectorAll(".node.lnk-source").forEach((n) => n.classList.remove("lnk-source"));
    if (!linkSourceId) {
      lnkUi.pinnedId = null; lnkApply();
      if (lnkUi.lastPt) lnkEvaluate(lnkUi.lastPt);
      return;
    }
    const el = els.diagram.querySelector('[data-node="' + cssEsc(linkSourceId) + '"]');
    if (el) el.classList.add("lnk-source");
    lnkUi.pinnedId = linkSourceId; lnkClearTimers(); lnkUi.targetId = linkSourceId; lnkUi.visibleId = linkSourceId; lnkApply();
  }
  function setDropHighlight(pkgId) {
    els.diagram.querySelectorAll(".pkg-frame.drop-ok").forEach((n) => n.classList.remove("drop-ok"));
    if (!pkgId) return;
    const el = els.diagram.querySelector('.pkg-frame[data-pkg="' + cssEsc(pkgId) + '"]');
    if (el) el.classList.add("drop-ok");
  }
  function pkgDepth(pid) { let d = 0, p = pkgById(pid), guard = 0; while (p && p.parentId && guard++ < 50) { d++; p = pkgById(p.parentId); } return d; }
  // 落点几何命中：包含该点的最内层包（与缩放无关）；都不包含 → null（包外 / 未分包）
  function pkgAtPoint(pt) {
    let best = null, bestD = -1;
    for (const p of pkgs()) {
      const b = layoutInfo && layoutInfo.pkgBoxes[p.id]; if (!b) continue;
      if (pt.x >= b.x && pt.x <= b.x + b.w && pt.y >= b.y && pt.y <= b.y + b.h) { const d = pkgDepth(p.id); if (d > bestD) { bestD = d; best = p.id; } }
    }
    return best;
  }
  function pkgDisplayName(pid) { const p = pkgById(pid); return (p && (p.name || "").trim()) || "未命名包"; }
  function setNodeGhost(gx, gy, w, h, chip, chipKind) {
    const svg = els.diagram; const info = layoutInfo; if (!info) return;
    let g = svg.querySelector("#node-ghost");
    if (!g) { g = document.createElementNS("http://www.w3.org/2000/svg", "g"); g.setAttribute("id", "node-ghost"); g.setAttribute("pointer-events", "none"); svg.appendChild(g); }
    const cw = Math.round(textW(chip, 11.5, "600")) + 18, ch = 22;
    let cx = gx + w + 10, cy = gy + 4;
    if (cx + cw > info.width - 4) cx = Math.max(4, gx - cw - 10);
    cy = Math.max(4, Math.min(cy, info.height - ch - 4));
    const bg = chipKind === "same" ? "#475569" : chipKind === "out" ? "#b45309" : "#2563eb";
    // v6：节点本体已实时跟随（不再画虚线轮廓），这里只画落点提示 chip
    g.innerHTML = '<rect x="' + f1(cx) + '" y="' + f1(cy) + '" width="' + cw + '" height="' + ch + '" rx="6" fill="' + bg + '"/>' +
      '<text x="' + f1(cx + cw / 2) + '" y="' + f1(cy + ch / 2 + 0.5) + '" text-anchor="middle" dominant-baseline="central" font-size="11.5" font-weight="600" fill="#ffffff">' + esc(chip) + "</text>";
  }
  function addDragListeners() {
    window.addEventListener("pointermove", onDragMove);
    window.addEventListener("pointerup", onDragUp);
    window.addEventListener("pointercancel", onDragCancel);
  }
  function endDragListeners() {
    window.removeEventListener("pointermove", onDragMove);
    window.removeEventListener("pointerup", onDragUp);
    window.removeEventListener("pointercancel", onDragCancel);
  }
  // v6：节点拖动冻结帧（世界坐标快照：全部包框含 tab 信息 + 全部节点盒）
  function makeNodeFrozenFrame(lay) {
    const sh = lay.shift || { x: 0, y: 0 };
    const pk = {}; for (const id in lay.pkgBoxes) { const b = lay.pkgBoxes[id]; pk[id] = { x: Math.round(b.x - sh.x), y: Math.round(b.y - sh.y), w: b.w, h: b.h, tabW: b.tabW, tabLabel: b.tabLabel }; }
    const bx = {}; for (const id in lay.boxes) { const b = lay.boxes[id]; bx[id] = { x: b.x - sh.x, y: b.y - sh.y, w: b.w, h: b.h }; }
    return { pkgBoxes: pk, boxes: bx, shift: { x: sh.x, y: sh.y }, pageW: lay.width, pageH: lay.height };
  }
  function currentOverrideFor(pid) {
    const b = layoutInfo.pkgBoxes[pid]; const p = pkgById(pid); if (!b) return null;
    const parentB = p && p.parentId ? layoutInfo.pkgBoxes[p.parentId] : null;
    const sh = (layoutInfo && layoutInfo.shift) || { x: 0, y: 0 };
    const c = model.layout && model.layout.packages && model.layout.packages[pid];
    const has = c && typeof c.x === "number" && typeof c.y === "number";
    return { x: has ? c.x : Math.round(b.x - (parentB ? parentB.x : sh.x)), y: has ? c.y : Math.round(b.y - (parentB ? parentB.y : sh.y)), w: b.w, h: b.h };
  }
  function computeMoveOverride(d, dx, dy) {
    const o = d.startOv; const p = pkgById(d.pkgId);
    const parentB = p && p.parentId && layoutInfo.pkgBoxes[p.parentId] ? layoutInfo.pkgBoxes[p.parentId] : null;
    let x, y;
    if (parentB) {
      // v7（#41-2）：子包拖动不再被父包右 / 下边界钳住——父包右 / 下边界随「子包 + 16」实时扩充（左 / 上仍保留 16 / 34 内边距）
      const minX = L.PKG_PAD, minY = L.PKG_TAB_H + L.PKG_PAD_TOP;
      x = Math.min(40000, Math.max(minX, Math.round(o.x + dx)));
      y = Math.min(40000, Math.max(minY, Math.round(o.y + dy)));
    } else {
      // v5：根包左 / 上边界均放开（可拖到页面左缘 / 上缘之外，原始 x / y 可为负）；只保留防止异常值的范围保护
      x = Math.max(-40000, Math.min(40000, Math.round(o.x + dx)));
      y = Math.max(-40000, Math.min(40000, Math.round(o.y + dy)));
    }
    return { id: d.pkgId, x, y, w: o.w, h: o.h };
  }
  // v15（③a）：类 / 接口框改大小 —— 有效宽高 ≥ 自然尺寸；右 / 下不设上限（父包随内容自然扩充）；左 / 上不越过父包内边距（16 / 34）
  function computeNodeResizeOverride(d, dx, dy) {
    const o = d.startOv; const n = nodeById(d.nodeId);
    const mn = d.natural;
    const parentB = n && n.packageId && layoutInfo.pkgBoxes[n.packageId] ? layoutInfo.pkgBoxes[n.packageId] : null;
    const minX = parentB ? L.PKG_PAD : -40000, minY = parentB ? (L.PKG_TAB_H + L.PKG_PAD_TOP) : -40000;
    let x = o.x, y = o.y, w = o.w, h = o.h;
    const dir = d.dir;
    if (dir.includes("e")) w = Math.max(mn.w, Math.min(4000, o.w + dx));
    if (dir.includes("w")) {
      const right = o.x + o.w;
      let nx = Math.max(minX, Math.round(o.x + dx));
      let nw = right - nx;
      if (nw < mn.w) { nw = mn.w; nx = right - mn.w; }
      x = nx; w = nw;
    }
    if (dir.includes("s")) h = Math.max(mn.h, Math.min(4000, o.h + dy));
    if (dir.includes("n")) {
      const bottom = o.y + o.h;
      let ny = Math.max(minY, Math.round(o.y + dy));
      let nh = bottom - ny;
      if (nh < mn.h) { nh = mn.h; ny = bottom - mn.h; }
      y = ny; h = nh;
    }
    return { id: d.nodeId, x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
  }
  function computeResizeOverride(d, dx, dy) {
    const o = d.startOv; const p = pkgById(d.pkgId);
    const parentB = p && p.parentId && layoutInfo.pkgBoxes[p.parentId] ? layoutInfo.pkgBoxes[p.parentId] : null;
    const mn = layoutInfo.pkgMin[d.pkgId] || { w: 100, h: 60 };
    const minW = mn.w, minH = mn.h;
    const minX = parentB ? L.PKG_PAD : -40000, minY = parentB ? (L.PKG_TAB_H + L.PKG_PAD_TOP) : -40000;
    let x = o.x, y = o.y, w = o.w, h = o.h;
    const dir = d.dir;
    if (dir.includes("e")) {
      // v7（#41-3）：子包向右 / 下拖大不再受父包当前大小限制——父包边界随之扩充（左 / 上仍不越过父包内边距）
      w = Math.max(minW, Math.min(4000, o.w + dx));
    }
    if (dir.includes("w")) {
      const right = o.x + o.w;
      let nx = Math.max(minX, Math.round(o.x + dx));
      let nw = right - nx;
      if (nw < minW) { nw = minW; nx = right - minW; }
      x = nx; w = nw;
    }
    if (dir.includes("s")) {
      h = Math.max(minH, Math.min(4000, o.h + dy));
    }
    if (dir.includes("n")) {
      const bottom = o.y + o.h;
      let ny = Math.max(minY, Math.round(o.y + dy));
      let nh = bottom - ny;
      if (nh < minH) { nh = minH; ny = bottom - minH; }
      y = ny; h = nh;
    }
    return { id: d.pkgId, x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
  }

  function beginPkgDragUi() { const cp = els.canvasScroll && els.canvasScroll.closest ? els.canvasScroll.closest(".canvas-pane") : null; if (cp) cp.classList.add("is-pkg-drag"); if (els.canvasScroll) els.canvasScroll.classList.add("is-pkg-drag"); }
  function endPkgDragUi() { const cp = els.canvasScroll && els.canvasScroll.closest ? els.canvasScroll.closest(".canvas-pane") : null; if (cp) cp.classList.remove("is-pkg-drag"); if (els.canvasScroll) els.canvasScroll.classList.remove("is-pkg-drag"); }

  function onSvgPointerDown(e) {
    if (e.button !== 0) return;
    // v15：内联编辑（改名 / 新增属性方法）进行中点到画布 —— 本次点击只用于提交（失焦提交或空值关闭）并结束编辑，
    // 不再选中 / 拖动 / 连线（点击画布非输入框区域不会自带失焦，因为节点 / 包 drag 会 preventDefault）。
    if (renameUi || memberUi || noteEditUi) {
      if (renameUi) { const r = renameUi; r.input.blur(); if (renameUi) closeRenameUi(); }
      else if (memberUi) { const m = memberUi; m.input.blur(); if (memberUi) endMemberUi(); }
      else if (noteEditUi) { const r = noteEditUi; r.input.blur(); if (noteEditUi) closeNoteEditUi(); }
      e.preventDefault();
      return;
    }
    if (anyDlgOpen()) return;
    if (activeView === "usecase") { onUcSvgPointerDown(e); return; }
    const t = e.target;
    // v16（0.3.0 备注）：点备注虚线热区 / 备注标签 = 选中该备注（标签可拖动）
    const noteLinkEl = t.closest ? t.closest("[data-note-link]") : null;
    if (noteLinkEl) {
      const nid = noteLinkEl.getAttribute("data-note-link");
      if (noteById(nid)) select({ type: "note", id: nid });
      return;
    }
    const noteEl = t.closest ? t.closest("[data-note]") : null;
    if (noteEl) {
      const nid = noteEl.getAttribute("data-note"); const nt = noteById(nid);
      if (!nt) return;
      select({ type: "note", id: nid });
      const nb = layoutInfo && layoutInfo.notes && layoutInfo.notes[nid];
      const sh0 = (layoutInfo && layoutInfo.shift) || { x: 0, y: 0 };
      const cov = model.layout && model.layout.notes && model.layout.notes[nid];
      const has = !!(cov && typeof cov.x === "number" && typeof cov.y === "number");
      const startRaw = has ? { x: Math.round(cov.x), y: Math.round(cov.y) } : (nb ? { x: Math.round(nb.x - sh0.x), y: Math.round(nb.y - sh0.y) } : { x: 0, y: 0 });
      const frozenNotes = {};
      if (layoutInfo && layoutInfo.notes) for (const k in layoutInfo.notes) { if (k !== nid) { const b2 = layoutInfo.notes[k]; frozenNotes[k] = { x: b2.x, y: b2.y, w: b2.w, h: b2.h }; } }
      drag = { kind: "note-move", noteId: nid, x0: e.clientX, y0: e.clientY, active: false, startBox: nb ? { x: nb.x, y: nb.y, w: nb.w, h: nb.h } : null, startRaw, shift: { x: sh0.x, y: sh0.y }, pending: null, frozenNotes, pageW0: layoutInfo ? layoutInfo.width : 0, pageH0: layoutInfo ? layoutInfo.height : 0 };
      addDragListeners();
      e.preventDefault();
      return;
    }
    // v18（Demo v10 · 0.4.0 §14）：折点手柄 → 单拖该折点（在 ＋ 热区之前：可见手柄优先于不可见热圈）
    const rpEl = t.closest ? t.closest("[data-route-point]") : null;
    if (rpEl) {
      const raw = rpEl.getAttribute("data-route-point") || ""; const ci = raw.lastIndexOf(":"); const eid = raw.slice(0, ci); const idx = +raw.slice(ci + 1);
      const wp = routeOf(eid);
      if (wp && idx >= 0 && idx < wp.length && layoutInfo) {
        select({ type: "edge", id: eid });
        const sh0 = layoutInfo.shift || { x: 0, y: 0 };
        drag = { kind: "route-point-move", relationId: eid, index: idx, x0: e.clientX, y0: e.clientY, active: false, startWaypoints: wp.map((p) => ({ x: p.x, y: p.y })), pending: null, shift: { x: sh0.x, y: sh0.y }, pageW0: layoutInfo.width, pageH0: layoutInfo.height };
        addDragListeners();
        e.preventDefault();
        return;
      }
    }
    // v17（v9）：＋ 把手透明热区 → 先于改大小手柄判定（选中节点时 ＋ 优先于 ne / e 手柄）
    const lnkHitEl = t.closest ? t.closest("[data-lnk-hit]") : null;
    if (lnkHitEl) {
      const lid = lnkHitEl.getAttribute("data-lnk-hit");
      if (nodeById(lid) && layoutInfo && layoutInfo.boxes[lid]) {
        drag = { kind: "link", sourceId: lid, x0: e.clientX, y0: e.clientY, active: false, targetId: null };
        addDragListeners();
        e.preventDefault();
        return;
      }
    }
    const handleEl = t.closest ? t.closest("[data-handle]") : null;
    if (handleEl) {
      const raw = handleEl.getAttribute("data-handle") || ""; const parts = raw.split("|");
      const pid = parts[0], dir = parts[1];
      const b = layoutInfo && layoutInfo.pkgBoxes[pid];
      if (!b) return;
      const startOv = currentOverrideFor(pid);
      if (!startOv) return;
      drag = { kind: "pkg-resize", pkgId: pid, dir, x0: e.clientX, y0: e.clientY, active: false, startBox: { x: b.x, y: b.y, w: b.w, h: b.h }, startOv, pendingOverride: null };
      addDragListeners();
      e.preventDefault();
      return;
    }
    // v15（③a）：类 / 接口改大小手柄
    const nHandleEl = t.closest ? t.closest("[data-node-handle]") : null;
    if (nHandleEl) {
      const raw = nHandleEl.getAttribute("data-node-handle") || ""; const parts = raw.split("|");
      const nid = parts[0], dir = parts[1];
      const n = nodeById(nid); const b = layoutInfo && layoutInfo.boxes[nid];
      if (!n || !b) return;
      const sh = (layoutInfo && layoutInfo.shift) || { x: 0, y: 0 };
      const pkB = n.packageId && layoutInfo.pkgBoxes[n.packageId] ? layoutInfo.pkgBoxes[n.packageId] : null;
      const cov = model.layout && model.layout.classifiers && model.layout.classifiers[nid];
      const has = !!(cov && typeof cov.x === "number" && typeof cov.y === "number");
      // 自动布局节点：按当前布局位置冻结为手动位置 {x,y}（相对所属包 / 根级世界坐标），再带 w/h
      const startOv = has ? { x: Math.round(cov.x), y: Math.round(cov.y), w: b.w, h: b.h } : { x: Math.round(b.x - (pkB ? pkB.x : sh.x)), y: Math.round(b.y - (pkB ? pkB.y : sh.y)), w: b.w, h: b.h };
      const nat = nodeMetrics(n);
      drag = { kind: "node-resize", nodeId: nid, dir, x0: e.clientX, y0: e.clientY, active: false, startOv, natural: { w: nat.w, h: nat.h }, pendingClsOv: null };
      addDragListeners();
      e.preventDefault();
      return;
    }
    const nodeEl = t.closest ? t.closest("[data-node]") : null;
    if (nodeEl) {
      const id = nodeEl.getAttribute("data-node");
      const isHandle = !!(t.closest && t.closest(".lnk-dot"));
      if (isHandle) {
        drag = { kind: "link", sourceId: id, x0: e.clientX, y0: e.clientY, active: false, targetId: null };
      } else {
        const b = layoutInfo && layoutInfo.boxes[id];
        const sh0 = (layoutInfo && layoutInfo.shift) || { x: 0, y: 0 };
        drag = { kind: "node-move", sourceId: id, x0: e.clientX, y0: e.clientY, active: false, startBox: b ? { x: b.x, y: b.y, w: b.w, h: b.h } : null, startWorld: b ? { x: b.x - sh0.x, y: b.y - sh0.y } : null, frozen: layoutInfo ? makeNodeFrozenFrame(layoutInfo) : null, pendingNode: null, targetPkgId: undefined, gx: 0, gy: 0 };
      }
      addDragListeners();
      e.preventDefault();
      return;
    }
    const edgeEl = t.closest ? t.closest("[data-edge]") : null;
    if (edgeEl) {
      // v18（Demo v10 · 0.4.0 §14）：关系线 —— 按下即选中（不变）+ 挂起「拖动改线」（位移 ≥ 5px 才激活）
      const eid = edgeEl.getAttribute("data-edge");
      select({ type: "edge", id: eid });
      const eg = edgeById(eid); const gg = layoutInfo && layoutInfo.edgeGeo && layoutInfo.edgeGeo[eid];
      if (eg && gg && layoutInfo) {
        const sh0 = layoutInfo.shift || { x: 0, y: 0 };
        const startCurve = gg.pts.map((p) => ({ x: p.x - sh0.x, y: p.y - sh0.y })); // 世界坐标 [S, ...折点, E]（自动直线 / 自动折线 / 手动走线统一）
        const v0 = clientToView(e.clientX, e.clientY);
        const hit = nearestRouteSegment(startCurve, { x: v0.x - sh0.x, y: v0.y - sh0.y });
        drag = { kind: "route-move", relationId: eid, x0: e.clientX, y0: e.clientY, active: false, startCurve, segment: hit ? hit.index : 0, pending: null, shift: { x: sh0.x, y: sh0.y }, pageW0: layoutInfo.width, pageH0: layoutInfo.height };
        addDragListeners();
        e.preventDefault();
      }
      return;
    }
    const pkgEl = t.closest ? t.closest("[data-pkg]") : null;
    if (pkgEl) {
      const pid = pkgEl.getAttribute("data-pkg");
      const b = layoutInfo && layoutInfo.pkgBoxes[pid];
      select({ type: "pkg", id: pid });
      if (!b) return;
      const startOv = currentOverrideFor(pid);
      if (!startOv) return;
      let frozen = null;
      const pk = pkgById(pid);
      if (pk && !pk.parentId && layoutInfo) {
        const sh = layoutInfo.shift || { x: 0, y: 0 };
        frozen = { overrides: {}, plain: {}, shift: { x: sh.x, y: sh.y }, pageW: layoutInfo.width, pageH: layoutInfo.height };
        for (const rp of pkgs().filter((x) => !x.parentId)) {
          const pb = layoutInfo.pkgBoxes[rp.id];
          if (pb) frozen.overrides[rp.id] = { x: Math.round(pb.x - sh.x), y: Math.round(pb.y - sh.y), w: pb.w, h: pb.h };
        }
        for (const n of nodes()) { if (!n.packageId) { const nb = layoutInfo.boxes[n.id]; if (nb) frozen.plain[n.id] = { x: nb.x - sh.x, y: nb.y - sh.y }; } }
      }
      drag = { kind: "pkg-move", pkgId: pid, x0: e.clientX, y0: e.clientY, active: false, startBox: { x: b.x, y: b.y, w: b.w, h: b.h }, startOv, pendingOverride: null, frozen };
      addDragListeners();
      e.preventDefault();
      return;
    }
    select(null);
  }
  function cssEsc(s) { return String(s).replace(/["\\]/g, "\\$&"); }

  function onDragMove(e) {
    if (!drag) return;
    const dist = Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0);
    if (drag.kind === "link") {
      if (!drag.active) { if (dist < 5) return; drag.active = true; }
      if (linkSourceId !== drag.sourceId) setLinkSource(drag.sourceId);
      const c = nodeCenterView(drag.sourceId);
      const v = clientToView(e.clientX, e.clientY);
      const under = document.elementFromPoint(e.clientX, e.clientY);
      const hitEl = under && under.closest ? under.closest("[data-node]") : null;
      const hitId = hitEl ? hitEl.getAttribute("data-node") : null;
      clearHighlights();
      let targetId = null, ok = false, stroke = COLORS.accent;
      if (hitId && hitId !== drag.sourceId) {
        targetId = hitId;
        const check = canLink("association", drag.sourceId, hitId);
        ok = check.ok;
        stroke = ok ? COLORS.accent : COLORS.ghostBad;
        const el = els.diagram.querySelector('[data-node="' + cssEsc(hitId) + '"]');
        if (el) el.classList.add(ok ? "lnk-ok" : "lnk-bad");
      } else if (hitId && hitId === drag.sourceId) {
        const el = els.diagram.querySelector('[data-node="' + cssEsc(hitId) + '"]');
        if (el) el.classList.add("lnk-bad");
      }
      drag.targetId = targetId; drag.targetOk = ok;
      setGhost(c.x, c.y, v.x, v.y, stroke);
      return;
    }
    if (drag.kind === "route-move" || drag.kind === "route-point-move") {
      // v18（Demo v10 · 0.4.0 §14）：拖动关系线 / 折点 —— 1:1 跟手（世界坐标 ÷ zoom），其余元素保持拖动起点冻结帧不跳
      if (!drag.active) { if (dist < ROUTE_THRESH) return; drag.active = true; }
      const z = ui.zoom || 1;
      const dx = (e.clientX - drag.x0) / z, dy = (e.clientY - drag.y0) / z;
      if (drag.kind === "route-move") drag.pending = translateRouteSegment(drag.startCurve, drag.segment, dx, dy);
      else drag.pending = moveRoutePoint(drag.startWaypoints, drag.index, dx, dy);
      renderPreview();
      return;
    }
    if (drag.kind === "note-move") {
      // v16（0.3.0 备注）：拖动备注标签 —— 本标签 1:1 跟手（世界坐标 + 冻结 shift），其余备注保持拖动起点快照
      if (!drag.active) { if (dist < 5) return; drag.active = true; }
      const z = ui.zoom || 1;
      let px = Math.round(drag.startRaw.x + (e.clientX - drag.x0) / z), py = Math.round(drag.startRaw.y + (e.clientY - drag.y0) / z);
      px = Math.max(-NOTE_CLAMP, Math.min(NOTE_CLAMP, px)); py = Math.max(-NOTE_CLAMP, Math.min(NOTE_CLAMP, py));
      drag.pending = { x: px, y: py };
      renderPreview();
      return;
    }
    if (drag.kind === "node-move") {
      if (!drag.active) { if (dist < 5) return; drag.active = true; beginPkgDragUi(); }
      if (!drag.startBox || !drag.startWorld) return;
      const z = ui.zoom || 1;
      const dx = (e.clientX - drag.x0) / z, dy = (e.clientY - drag.y0) / z;
      const v = clientToView(e.clientX, e.clientY);
      // v6：被拖节点本体 1:1 跟指针（世界坐标；冻结帧下其余元素 / 包 / 页面不动）；落点在包内时按包内相对坐标显示（预览即最终落点）
      const shNow = (drag.frozen && drag.frozen.shift) || (layoutInfo && layoutInfo.shift) || { x: 0, y: 0 };
      // v7（#41-2）：命中始终按拖动起点快照的包框判定（包框跟着指针扩也不会「永远拖不出去」）
      const target = drag.frozen ? pkgAtPointInBoxes(drag.frozen.pkgBoxes, { x: v.x - shNow.x, y: v.y - shNow.y }) : pkgAtPoint(v);
      const n = nodeById(drag.sourceId); const cur = n ? (n.packageId || null) : null;
      let pnx = Math.round(drag.startWorld.x + dx), pny = Math.round(drag.startWorld.y + dy);
      const tgtBox = target && drag.frozen && drag.frozen.pkgBoxes[target];
      if (tgtBox) {
        // v7（#41-2）：左 / 上保留内边距（16 / 34）；右 / 下不再钳住——目标包右 / 下边界实时扩充跟随（见 computeLayout 冻结帧）
        const relX = pnx - tgtBox.x, relY = pny - tgtBox.y;
        pnx = Math.max(L.PKG_PAD, relX) + tgtBox.x;
        pny = Math.max(L.PKG_TAB_H + L.PKG_PAD_TOP, relY) + tgtBox.y;
      }
      drag.pendingNode = { x: pnx, y: pny };
      drag.targetPkgId = target;
      let chip, kind;
      if (target === cur) { chip = cur ? "在「" + pkgDisplayName(cur) + "」包内移动" : "在包外自由移动（未分包）"; kind = cur ? "in" : "same"; }
      else if (target) { chip = "移入「" + pkgDisplayName(target) + "」包"; kind = "in"; }
      else { chip = "移到包外（未分包）"; kind = "out"; }
      const sh = (drag.frozen && drag.frozen.shift) || layoutInfo.shift || { x: 0, y: 0 };
      const gx = drag.pendingNode.x + sh.x, gy = drag.pendingNode.y + sh.y;
      drag.gx = gx; drag.gy = gy;
      renderPreview(); // 冻结帧：节点本体跟手；向右 / 下超出时页面随内容外扩
      setDropHighlight(target && target !== cur ? target : null); // renderPreview 重建了 SVG，须在图重建后重新高亮目标包
      setNodeGhost(gx, gy, drag.startBox.w, drag.startBox.h, chip, kind);
      return;
    }
    if (drag.kind === "pkg-move") {
      if (!drag.active) { if (dist < 5) return; drag.active = true; beginPkgDragUi(); }
      const z = ui.zoom || 1;
      drag.pendingOverride = computeMoveOverride(drag, (e.clientX - drag.x0) / z, (e.clientY - drag.y0) / z);
      renderPreview(); // 冻结帧：被拖包 1:1 跟手（可越出页面左 / 上缘，溢出可见）；其余元素与页面不重排、不归一化
      return;
    }
    if (drag.kind === "pkg-resize") {
      if (!drag.active) { if (dist < 3) return; drag.active = true; }
      const z = ui.zoom || 1;
      // v19（§17）：拖动中 1:1 跟手（不实时推挤）；松手结算时被压到的其它图形让位（见 onDragUp）
      drag.pendingOverride = computeResizeOverride(drag, (e.clientX - drag.x0) / z, (e.clientY - drag.y0) / z);
      renderPreview();
      return;
    }
    if (drag.kind === "node-resize") {
      if (!drag.active) { if (dist < 3) return; drag.active = true; beginPkgDragUi(); }
      const z = ui.zoom || 1;
      drag.pendingClsOv = computeNodeResizeOverride(drag, (e.clientX - drag.x0) / z, (e.clientY - drag.y0) / z);
      renderPreview();
      return;
    }
  }
  function onDragUp(e) {
    if (!drag) return;
    const d = drag;
    if (!d.active) {
      endDragListeners(); drag = null;
      if (d.kind === "link" || d.kind === "node-move") { removeGhost(); removeNodeGhost(); clearHighlights(); setDropHighlight(null); setLinkSource(null); if (d.kind === "link") select({ type: "node", id: d.sourceId }); else select({ type: "node", id: d.sourceId }); }
      if (d.kind === "note-move") renderPreview(); // 未位移松手：仅选中（pointerdown 已 select）
      return;
    }
    if (d.kind === "note-move") {
      // v16（0.3.0 备注）：松手提交手动位置 layout.notes[noteId] = {x,y}（世界坐标）；「重置布局」恢复自动落位
      endDragListeners();
      const pending = d.pending; const frozenShift = d.shift || { x: 0, y: 0 };
      drag = null;
      if (!pending) { renderPreview(); return; }
      ensureLayout().notes[d.noteId] = { x: Math.max(-NOTE_CLAMP, Math.min(NOTE_CLAMP, Math.round(pending.x))), y: Math.max(-NOTE_CLAMP, Math.min(NOTE_CLAMP, Math.round(pending.y))) };
      save();
      select({ type: "note", id: d.noteId });
      if (layoutInfo && layoutInfo.shift) {
        const z = ui.zoom || 1;
        els.canvasScroll.scrollLeft += (layoutInfo.shift.x - frozenShift.x) * z;
        els.canvasScroll.scrollTop += (layoutInfo.shift.y - frozenShift.y) * z;
      }
      showToast("已移动备注标签（位置已保存、导出同步；「重置布局」可恢复）", 3200);
      return;
    }
    if (d.kind === "route-move" || d.kind === "route-point-move") {
      // v18（Demo v10 · 0.4.0 §14）：松手提交 layout.relations[relationId] = 世界坐标折点数组；「重置布局」/ 右栏「恢复自动走线」恢复自动
      endDragListeners();
      const pending = d.pending; const frozenShift = d.shift || { x: 0, y: 0 };
      drag = null;
      if (!pending) { renderPreview(); return; }
      setRelationRoute(d.relationId, pending);
      save();
      select({ type: "edge", id: d.relationId });
      if (layoutInfo && layoutInfo.shift) {
        const z = ui.zoom || 1;
        els.canvasScroll.scrollLeft += (layoutInfo.shift.x - frozenShift.x) * z;
        els.canvasScroll.scrollTop += (layoutInfo.shift.y - frozenShift.y) * z;
      }
      showToast("已调整连线走线（位置已保存、导出同步；「重置布局」可恢复）", 3200);
      return;
    }
    if (d.kind === "link") {
      endDragListeners(); drag = null; removeGhost(); clearHighlights(); setLinkSource(null);
      const under = document.elementFromPoint(e.clientX, e.clientY);
      const hitEl = under && under.closest ? under.closest("[data-node]") : null;
      const targetId = hitEl ? hitEl.getAttribute("data-node") : null;
      if (!targetId) { showToast("拖到另一个类/接口上松开即可建立关联"); return; }
      if (targetId === d.sourceId) return;
      const check = canLink("association", d.sourceId, targetId);
      if (!check.ok) { showToast("无法建立关联：" + check.reason); return; }
      const edge = createEdge("association", d.sourceId, targetId);
      select({ type: "edge", id: edge.id });
      save();
      showToast("已建立关联：" + nodeLabel(nodeById(d.sourceId)) + " — " + nodeLabel(nodeById(targetId)) + "（可在右栏改类型 / 标签 / 多重度）", 3400);
      return;
    }
    if (d.kind === "node-move") {
      endDragListeners(); endPkgDragUi();
      const frozenShift = (d.frozen && d.frozen.shift) || { x: 0, y: 0 };
      const pendingNode = d.pendingNode;
      drag = null; removeNodeGhost(); clearHighlights(); setDropHighlight(null);
      const n = nodeById(d.sourceId); if (!n || !pendingNode) { renderPreview(); return; }
      const v = clientToView(e.clientX, e.clientY);
      const target = d.frozen ? pkgAtPointInBoxes(d.frozen.pkgBoxes, { x: v.x - frozenShift.x, y: v.y - frozenShift.y }) : pkgAtPoint(v);
      const cur = n.packageId || null;
      const lay = ensureLayout();
      if (!lay.classifiers || typeof lay.classifiers !== "object") lay.classifiers = {};
      const prevOvMove = lay.classifiers[n.id] || null; // v15：移动位置时保留之前手动拖大的 w/h
      const withWH = (rec) => { if (prevOvMove && typeof prevOvMove.w === "number") rec.w = prevOvMove.w; if (prevOvMove && typeof prevOvMove.h === "number") rec.h = prevOvMove.h; return rec; };
      if (target) {
        // 落点在包内（最内层，含落在包内类框上）：归入该包 + 手动位置相对该包（左 / 上保内边距 16 / 34；右 / 下不限，包自然尺寸随之扩充）
        const pb = d.frozen && d.frozen.pkgBoxes[target];
        if (pb) {
          const relX = pendingNode.x - pb.x, relY = pendingNode.y - pb.y;
          lay.classifiers[n.id] = withWH({ x: Math.min(NODE_CLAMP, Math.max(L.PKG_PAD, Math.round(relX))), y: Math.min(NODE_CLAMP, Math.max(L.PKG_TAB_H + L.PKG_PAD_TOP, Math.round(relY))) });
        }
        n.packageId = target;
      } else {
        // 落点在所有包外：未分包 + 根级世界坐标（可负；松手后整图归一化平移）
        n.packageId = null;
        lay.classifiers[n.id] = withWH({ x: Math.max(-NODE_CLAMP, Math.min(NODE_CLAMP, Math.round(pendingNode.x))), y: Math.max(-NODE_CLAMP, Math.min(NODE_CLAMP, Math.round(pendingNode.y))) });
      }
      // v19（§17）：提交后避让 —— 若与其它图形间隙 < 8px，本次被拖节点按 8px 栅格就近避让到最近空位（写回覆盖）
      const avMove = legalizeOverlaps(["node:" + n.id]);
      const avMoveSfx = avoidToastSuffix(avMove);
      save();
      select({ type: "node", id: n.id });
      // 松手后切回归一化布局：若整图因左 / 上溢出被平移，滚动容器按平移量 ×zoom 补偿一次
      if (layoutInfo && layoutInfo.shift) {
        const z = ui.zoom || 1;
        els.canvasScroll.scrollLeft += (layoutInfo.shift.x - frozenShift.x) * z;
        els.canvasScroll.scrollTop += (layoutInfo.shift.y - frozenShift.y) * z;
      }
      if (target === cur) showToast("已移动「" + nodeLabel(n) + "」（位置已保存、导出同步；「重置布局」可恢复自动布局" + avMoveSfx + "）", 3200);
      else if (target) showToast("已将「" + nodeLabel(n) + "」移入「" + pkgDisplayName(target) + "」包（停在落点，位置已保存" + avMoveSfx + "）", 3200);
      else showToast("已将「" + nodeLabel(n) + "」移到包外（未分包，停在落点，位置已保存" + avMoveSfx + "）", 3200);
      return;
    }
    if (d.kind === "pkg-move" || d.kind === "pkg-resize") {
      endDragListeners();
      endPkgDragUi();
      const finalOv = d.pendingOverride;
      const frozenShift = d.frozen ? d.frozen.shift : null;
      drag = null;
      if (!finalOv) { renderPreview(); return; }
      const prev = model.layout && model.layout.packages && model.layout.packages[d.pkgId];
      if (d.kind === "pkg-move") {
        // 移动只提交位置（保留之前手动调整过的 w/h；未调过尺寸的包保持自然尺寸）
        const rec = { x: finalOv.x, y: finalOv.y };
        if (prev && typeof prev.w === "number") rec.w = prev.w;
        if (prev && typeof prev.h === "number") rec.h = prev.h;
        ensureLayout().packages[d.pkgId] = rec;
      } else {
        ensureLayout().packages[d.pkgId] = { x: finalOv.x, y: finalOv.y, w: finalOv.w, h: finalOv.h };
      }
      // v19（§17）：提交后结算 —— 移动：重叠则本次被拖包就近避让（主动者让位）；
      //   改大小：主动框（含祖先包外扩）保持新尺寸，被压到的其它图形各自让位到最近空位（被压者让位，按 #76 基线）
      const avPkg = d.kind === "pkg-resize" ? legalizeOverlaps(["pkg:" + d.pkgId], { push: true }) : legalizeOverlaps(["pkg:" + d.pkgId]);
      const avPkgSfx = avoidToastSuffix(avPkg);
      save();
      select({ type: "pkg", id: d.pkgId });
      // 松手后切回归一化布局：若整图因左 / 上溢出被平移，滚动容器按平移量 ×zoom 补偿一次，尽量保持拖动终点在屏幕上的位置
      if (frozenShift && layoutInfo && layoutInfo.shift) {
        const z = ui.zoom || 1;
        els.canvasScroll.scrollLeft += (layoutInfo.shift.x - frozenShift.x) * z;
        els.canvasScroll.scrollTop += (layoutInfo.shift.y - frozenShift.y) * z;
      }
      if (d.kind === "pkg-move") showToast("已移动「" + pkgDisplayName(d.pkgId) + "」包（位置已保存、导出同步；「重置布局」可恢复自动布局" + avPkgSfx + "）", 3200);
      else showToast("已调整「" + pkgDisplayName(d.pkgId) + "」包大小（" + finalOv.w + " × " + finalOv.h + "，导出同步" + avPkgSfx + "）", 3200);
      return;
    }
    if (d.kind === "node-resize") {
      endDragListeners(); endPkgDragUi();
      const finalOv = d.pendingClsOv;
      drag = null;
      if (!finalOv) { renderPreview(); return; }
      ensureLayout().classifiers[d.nodeId] = { x: finalOv.x, y: finalOv.y, w: finalOv.w, h: finalOv.h };
      const avNr = legalizeOverlaps(["node:" + d.nodeId], { push: true }); // v19（§17）：改大小 = 被压者让位（主动框保持新尺寸；含包内自动兄弟被推开的「重新布局」）
      save();
      select({ type: "node", id: d.nodeId });
      showToast("已调整「" + nodeLabel(nodeById(d.nodeId)) + "」大小（" + finalOv.w + " × " + finalOv.h + "，导出同步；「重置布局」可恢复" + avoidToastSuffix(avNr) + "）", 3200);
      return;
    }
  }
  function onDragCancel() {
    const d = drag;
    endDragListeners(); endPkgDragUi(); drag = null;
    removeGhost(); removeNodeGhost(); clearHighlights(); setDropHighlight(null); setLinkSource(null);
    if (d && (d.kind === "pkg-move" || d.kind === "pkg-resize" || d.kind === "node-move" || d.kind === "node-resize" || d.kind === "note-move" || d.kind === "route-move" || d.kind === "route-point-move")) renderPreview();
  }

  // ============================================================
  // .drawio 导出
  // ============================================================
  function collectIssues() {
    const issues = [];
    if (!(model.name || "").trim()) issues.push({ msg: "工程名称不能为空", sel: null });
    for (const p of pkgs()) if (!(p.name || "").trim()) issues.push({ msg: "包名称不能为空", sel: { type: "pkg", id: p.id } });
    for (const n of nodes()) if (!(n.name || "").trim()) issues.push({ msg: kindZh(n) + "名称不能为空", sel: { type: "node", id: n.id } });
    if (!pkgs().length && !nodes().length && !hasUcContent()) issues.push({ msg: "模型为空：至少添加 1 个类、接口或包，或 1 个用例、参与者或系统边界", sel: null });
    for (const e of edges()) if (!nodeById(e.from) || !nodeById(e.to) || e.from === e.to) issues.push({ msg: "存在无效的关系", sel: { type: "edge", id: e.id } });
    // v16（0.3.0 备注 · #57 §2.5 validate）：正常经界面操作不会触发（空 / 超长 / 悬空已由 UI + normalize 挡住），防手改数据
    for (const nt of notes()) {
      if (!noteTargetExists(nt)) issues.push({ msg: "备注挂靠的对象不存在", sel: { type: "note", id: nt.id } });
      else if (!String(nt.text || "").trim()) issues.push({ msg: "备注内容不能为空", sel: { type: "note", id: nt.id } });
      else if (Array.from(nt.text).length > NOTE_MAX) issues.push({ msg: "备注不能超过 " + NOTE_MAX + " 个字符", sel: { type: "note", id: nt.id } });
    }
    if (notes().length > NOTE_MAX_COUNT) issues.push({ msg: "备注数量不能超过 " + NOTE_MAX_COUNT + " 条", sel: null });
    // v22（用例图）：名称必填 / 端点合法 / 不重复（校验闸门合并两图）
    const uu = model && model.useCase ? model.useCase : { actors: [], useCases: [], boundaries: [], relations: [] };
    for (const a of uu.actors || []) if (!(a.name || "").trim()) issues.push({ msg: "参与者名称不能为空", selUc: { type: "uc-actor", id: a.id } });
    for (const x of uu.useCases || []) if (!(x.name || "").trim()) issues.push({ msg: "用例名称不能为空", selUc: { type: "uc-usecase", id: x.id } });
    for (const b of uu.boundaries || []) if (!(b.name || "").trim()) issues.push({ msg: "系统边界名称不能为空", selUc: { type: "uc-boundary", id: b.id } });
    const seenUcRel = new Set();
    for (const e of uu.relations || []) {
      const fk = ucNodeKind(e.fromId), tk = ucNodeKind(e.toId);
      if (!UC_EDGE_DEFS[e.kind] || !fk || !tk || e.fromId === e.toId || !ucKindAllowed(e.kind, fk, tk)) { issues.push({ msg: "存在无效的关系", selUc: { type: "uc-edge", id: e.id } }); continue; }
      const dk = e.kind + "|" + e.fromId + "|" + e.toId;
      if (seenUcRel.has(dk)) { issues.push({ msg: "存在重复的关系", selUc: { type: "uc-edge", id: e.id } }); continue; }
      seenUcRel.add(dk);
    }
    return issues;
  }
  function sanitizeFileName(name) {
    let base = String(name || "").replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().replace(/[. ]+$/g, "");
    if (!base) base = "uml-class-diagram";
    const chars = Array.from(base);
    if (chars.length > 80) base = chars.slice(0, 80).join("").replace(/[. ]+$/g, "");
    return base + ".drawio";
  }
  function escHtml(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function xmlAttr(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;").replace(/\n/g, "&#xa;").replace(/\r/g, "");
  }
  function numFmt(n) { const r = Math.round(n * 10) / 10; return Number.isInteger(r) ? String(r) : r.toFixed(1); }

  function classTableHtml(n) {
    const isIface = n.kind === "interface";
    const stroke = isIface ? COLORS.ifaceStroke : COLORS.classStroke;
    const fill = isIface ? COLORS.ifaceFill : COLORS.classFill;
    const tdBase = "padding:0 8px;line-height:18px;height:18px;font-size:11.5px;color:#1f2328;text-align:left;vertical-align:middle;white-space:nowrap;overflow:hidden;";
    const rowBorder = "border-bottom:1px solid #cbd5e1;";
    const out = ['<table style="border-collapse:collapse;width:100%;table-layout:fixed;font-family:' + escHtml(FONT) + '">'];
    // header
    out.push('<tr><td style="background:' + fill + ";border-bottom:1.5px solid " + stroke + ';text-align:center;padding:6px 8px;font-weight:700;font-size:13.5px;line-height:17px;color:#1f2328">' +
      (isIface ? '<span style="font-size:10.5px;font-weight:600;color:' + COLORS.ifaceDark + '">«interface»</span><br>' : "") +
      "<span" + (n.isAbstract ? ' style="font-style:italic"' : "") + ">" + escHtml((n.name || "").trim() || "未命名") + "</span></td></tr>");
    const attrs = (n.attributes || []).map(parseMember);
    const meths = (n.methods || []).map(parseMember);
    if (attrs.length) {
      attrs.forEach((a, i) => {
        const st = tdBase + (i === attrs.length - 1 ? "border-bottom:1.2px solid " + stroke + ";" : rowBorder);
        out.push("<tr><td style=\"" + st + "\"><span" + (a.isAbstract ? ' style="font-style:italic"' : a.isStatic ? ' style="text-decoration:underline"' : "") + ">" + escHtml(a.display) + "</span></td></tr>");
      });
    } else {
      out.push('<tr><td style="' + tdBase + "height:14px;line-height:14px;" + rowBorder + 'border-bottom:1.2px solid ' + stroke + ';">&nbsp;</td></tr>');
    }
    if (meths.length) {
      meths.forEach((m, i) => {
        const st = tdBase + (i === meths.length - 1 ? "" : rowBorder);
        out.push("<tr><td style=\"" + st + "\"><span" + (m.isAbstract ? ' style="font-style:italic"' : m.isStatic ? ' style="text-decoration:underline"' : "") + ">" + escHtml(m.display) + "</span></td></tr>");
      });
    } else {
      out.push('<tr><td style="' + tdBase + 'height:14px;line-height:14px;">&nbsp;</td></tr>');
    }
    out.push("</table>");
    return out.join("");
  }

  const EDGE_BASE = "edgeStyle=orthogonalEdgeStyle;rounded=0;jettySize=auto;html=1;strokeColor=#475569;strokeWidth=1.5;labelBackgroundColor=#ffffff;";
  const EDGE_STYLES = {
    inheritance: EDGE_BASE + "endArrow=block;endFill=0;endSize=10;",
    realization: EDGE_BASE + "endArrow=block;endFill=0;endSize=10;dashed=1;dashPattern=6 4;",
    association: EDGE_BASE + "endArrow=none;startArrow=none;",
    aggregation: EDGE_BASE + "startArrow=diamondThin;startFill=0;startSize=10;endArrow=none;endFill=0;",
    composition: EDGE_BASE + "startArrow=diamondThin;startFill=1;startSize=10;endArrow=none;endFill=0;",
    dependency: EDGE_BASE + "endArrow=open;endFill=0;endSize=10;dashed=1;dashPattern=6 4;",
    directedAssociation: EDGE_BASE + "endArrow=open;endFill=0;endSize=10;"
  };
  // v18（Demo v10 · 0.4.0 §14）：手动走线关系导出样式 = edgeStyle=none; + 基础样式 + 固定端口（S / E 换算为框内分数，4 位小数）+ 类型后缀；折点写 <Array as="points">
  const EDGE_MANUAL_BASE = "edgeStyle=none;rounded=0;html=1;strokeColor=#475569;strokeWidth=1.5;labelBackgroundColor=#ffffff;";
  const EDGE_KIND_SUFFIX = {
    inheritance: "endArrow=block;endFill=0;endSize=10;",
    realization: "endArrow=block;endFill=0;endSize=10;dashed=1;dashPattern=6 4;",
    association: "endArrow=none;startArrow=none;",
    aggregation: "startArrow=diamondThin;startFill=0;startSize=10;endArrow=none;endFill=0;",
    composition: "startArrow=diamondThin;startFill=1;startSize=10;endArrow=none;endFill=0;",
    dependency: "endArrow=open;endFill=0;endSize=10;dashed=1;dashPattern=6 4;",
    directedAssociation: "endArrow=open;endFill=0;endSize=10;"
  };
  function manualRoutePortStyle(g, a, b) {
    const frac = (v) => { const c = Math.max(0, Math.min(1, v)); const r = Math.round(c * 10000) / 10000; return String(Object.is(r, -0) ? 0 : r); };
    const exitX = frac((g.sx - a.x) / a.w), exitY = frac((g.sy - a.y) / a.h), entryX = frac((g.tx - b.x) / b.w), entryY = frac((g.ty - b.y) / b.h);
    return "exitX=" + exitX + ";exitY=" + exitY + ";exitDx=0;exitDy=0;entryX=" + entryX + ";entryY=" + entryY + ";entryDx=0;entryDy=0;";
  }

  function buildDrawio() {
    const hasClass = pkgs().length > 0 || nodes().length > 0;
    const hasUc = hasUcContent();
    const pages = [];
    let classDims = null;
    if (hasClass) {
      const info = computeLayout();
      const W = info.width, H = info.height;
      const cells = ['<mxCell id="0"/>', '<mxCell id="1" parent="0"/>'];
      // 包（父在前）
      const allPkgs = [];
      (function walk(pid) { for (const p of pkgs().filter((x) => x.parentId === pid)) { allPkgs.push(p); walk(p.id); } })(null);
      for (const p of allPkgs) {
        const b = info.pkgBoxes[p.id]; if (!b) continue;
        const parent = p.parentId && info.pkgBoxes[p.parentId] ? info.pkgBoxes[p.parentId] : null;
        const ox = parent ? parent.x : 0, oy = parent ? parent.y : 0;
        const x = b.x - ox, y = b.y - oy;
        const st = "rounded=0;whiteSpace=wrap;html=1;container=1;collapsible=0;recursiveResize=0;fillColor=none;strokeColor=#c9b25c;dashed=1;dashPattern=6 4;strokeWidth=1.3;";
        cells.push('<mxCell id="pkg-' + xmlAttr(p.id) + '" value="" style="' + xmlAttr(st) + '" vertex="1" parent="' + (p.parentId && parent ? "pkg-" + xmlAttr(p.parentId) : "1") + '"><mxGeometry x="' + numFmt(x) + '" y="' + numFmt(y) + '" width="' + numFmt(b.w) + '" height="' + numFmt(b.h) + '" as="geometry"/></mxCell>');
        const tabSt = "rounded=1;arcSize=22;whiteSpace=wrap;html=1;fillColor=#fff2cc;strokeColor=#c9b25c;fontStyle=1;fontSize=11.5;fontColor=#7c5a12;align=center;verticalAlign=middle;";
        cells.push('<mxCell id="pkg-tab-' + xmlAttr(p.id) + '" value="' + xmlAttr(escHtml(b.tabLabel)) + '" style="' + xmlAttr(tabSt) + '" vertex="1" parent="pkg-' + xmlAttr(p.id) + '"><mxGeometry x="0" y="0" width="' + numFmt(b.tabW) + '" height="' + numFmt(L.PKG_TAB_H) + '" as="geometry"/></mxCell>');
      }
      // 类 / 接口
      for (const n of nodes()) {
        const b = info.boxes[n.id]; const mm = info.mmap.get(n.id); if (!b) continue;
        const stroke = n.kind === "interface" ? COLORS.ifaceStroke : COLORS.classStroke;
        const pkgBox = n.packageId && info.pkgBoxes[n.packageId] ? info.pkgBoxes[n.packageId] : null;
        const x = b.x - (pkgBox ? pkgBox.x : 0), y = b.y - (pkgBox ? pkgBox.y : 0);
        const st = "html=1;whiteSpace=wrap;align=left;verticalAlign=top;spacing=0;fillColor=#ffffff;strokeColor=" + stroke + ";strokeWidth=1.5;overflow=hidden;rounded=0;";
        cells.push('<mxCell id="node-' + xmlAttr(n.id) + '" value="' + xmlAttr(classTableHtml(n)) + '" style="' + xmlAttr(st) + '" vertex="1" parent="' + (pkgBox ? "pkg-" + xmlAttr(n.packageId) : "1") + '"><mxGeometry x="' + numFmt(x) + '" y="' + numFmt(y) + '" width="' + numFmt(b.w) + '" height="' + numFmt(b.h) + '" as="geometry"/></mxCell>');
      }
      // 关系（边 cell 不再携带标签值；关系标签与多重度均为独立文本顶点，坐标与预览一致）
      for (const e of edges()) {
        const g = info.edgeGeo[e.id]; if (!g) continue;
        const tg = info.textGeo[e.id] || { label: null, mults: {} };
        const manualWp = routeOf(e.id);
        const aBox = info.boxes[e.from], bBox = info.boxes[e.to];
        const st = manualWp && aBox && bBox ? EDGE_MANUAL_BASE + manualRoutePortStyle(g, aBox, bBox) + (EDGE_KIND_SUFFIX[e.kind] || EDGE_KIND_SUFFIX.association) : (EDGE_STYLES[e.kind] || EDGE_STYLES.association);
        let geoInner = "";
        if (g.polyline) geoInner = '<Array as="points">' + g.pts.slice(1, -1).map((pt) => '<mxPoint x="' + numFmt(pt.x) + '" y="' + numFmt(pt.y) + '"/>').join("") + "</Array>";
        cells.push('<mxCell id="rel-' + xmlAttr(e.id) + '" value="" style="' + xmlAttr(st) + '" edge="1" parent="1" source="node-' + xmlAttr(e.from) + '" target="node-' + xmlAttr(e.to) + '"><mxGeometry relative="1" as="geometry">' + geoInner + "</mxGeometry></mxCell>");
        if (tg.label) {
          const lg = tg.label;
          const lw = Math.round(lg.w) + 8;
          const align = lg.anchor === "start" ? "left" : "center";
          const labelSt = "text;html=1;align=" + align + ";verticalAlign=middle;fontSize=11.5;fontStyle=1;fontColor=#334155;strokeColor=none;fillColor=none;";
          const lx = lg.anchor === "start" ? lg.x - 4 : lg.x - lw / 2;
          cells.push('<mxCell id="rel-label-' + xmlAttr(e.id) + '" value="' + xmlAttr(escHtml(lg.text)) + '" style="' + xmlAttr(labelSt) + '" vertex="1" parent="1"><mxGeometry x="' + numFmt(lx) + '" y="' + numFmt(lg.y - 8) + '" width="' + numFmt(lw) + '" height="16" as="geometry"/></mxCell>');
        }
        const multSt = "text;html=1;align=center;verticalAlign=middle;fontSize=10.5;fontColor=#475569;strokeColor=none;fillColor=none;";
        const fm = (e.fromMult || "").trim(), tm = (e.toMult || "").trim();
        if (fm && tg.mults.from) {
          const c = tg.mults.from;
          cells.push('<mxCell id="rel-mf-' + xmlAttr(e.id) + '" value="' + xmlAttr(escHtml(fm)) + '" style="' + xmlAttr(multSt) + '" vertex="1" parent="1"><mxGeometry x="' + numFmt(c.box.x) + '" y="' + numFmt(c.box.y) + '" width="' + numFmt(c.w) + '" height="' + numFmt(c.h) + '" as="geometry"/></mxCell>');
        }
        if (tm && tg.mults.to) {
          const c = tg.mults.to;
          cells.push('<mxCell id="rel-mt-' + xmlAttr(e.id) + '" value="' + xmlAttr(escHtml(tm)) + '" style="' + xmlAttr(multSt) + '" vertex="1" parent="1"><mxGeometry x="' + numFmt(c.box.x) + '" y="' + numFmt(c.box.y) + '" width="' + numFmt(c.w) + '" height="' + numFmt(c.h) + '" as="geometry"/></mxCell>');
        }
        // v7（#44）：关联类虚线 —— 自由端点虚线边：sourcePoint = 关系中段锚点，targetPoint = 关联类框边缘落点
        const ag = info.assocGeo && info.assocGeo[e.id];
        if (e.associationClassId && ag) {
          const aSt = "edgeStyle=none;rounded=0;html=1;startArrow=none;endArrow=none;dashed=1;dashPattern=6 4;strokeColor=#475569;strokeWidth=1.5;";
          cells.push('<mxCell id="rel-assoc-' + xmlAttr(e.id) + '" style="' + xmlAttr(aSt) + '" edge="1" parent="1"><mxGeometry relative="1" as="geometry"><mxPoint x="' + numFmt(ag.sx) + '" y="' + numFmt(ag.sy) + '" as="sourcePoint"/><mxPoint x="' + numFmt(ag.ex) + '" y="' + numFmt(ag.ey) + '" as="targetPoint"/></mxGeometry></mxCell>');
        }
      }
      // v16（0.3.0 备注 · #57 §4）：备注 cell —— 在全部关系 cell 之后，按 model.notes 顺序：顶点 note-{id} 紧跟连接虚线 note-link-{id}（自由端点）
      const NOTE_STYLE = "rounded=1;arcSize=12;whiteSpace=wrap;html=1;fillColor=" + NOTE_COLORS.fill + ";strokeColor=" + NOTE_COLORS.stroke + ";strokeWidth=1.2;fontSize=" + NOTE.FS + ";fontColor=" + NOTE_COLORS.text + ";align=left;verticalAlign=middle;spacingLeft=" + NOTE.PAD_X + ";spacingRight=" + NOTE.PAD_X + ";spacingTop=4;spacingBottom=4;resizable=0;rotatable=0;";
      const NOTE_LINK_STYLE = "edgeStyle=none;rounded=0;html=1;startArrow=none;endArrow=none;dashed=1;dashPattern=4 3;strokeColor=" + NOTE_COLORS.link + ";strokeWidth=1.2;";
      for (const nt of notes()) {
        const nb = info.notes && info.notes[nt.id]; if (!nb) continue;
        const value = nb.lines.map((l) => escHtml(l)).join("<br>");
        cells.push('<mxCell id="note-' + xmlAttr(nt.id) + '" value="' + xmlAttr(value) + '" style="' + xmlAttr(NOTE_STYLE) + '" vertex="1" parent="1"><mxGeometry x="' + numFmt(nb.x) + '" y="' + numFmt(nb.y) + '" width="' + numFmt(nb.w) + '" height="' + numFmt(nb.h) + '" as="geometry"/></mxCell>');
        cells.push('<mxCell id="note-link-' + xmlAttr(nt.id) + '" style="' + xmlAttr(NOTE_LINK_STYLE) + '" edge="1" parent="1"><mxGeometry relative="1" as="geometry"><mxPoint x="' + numFmt(nb.sx) + '" y="' + numFmt(nb.sy) + '" as="sourcePoint"/><mxPoint x="' + numFmt(nb.ex) + '" y="' + numFmt(nb.ey) + '" as="targetPoint"/></mxGeometry></mxCell>');
      }
      const nAttr = nodes().reduce((s2, n) => s2 + (n.attributes || []).length, 0);
      const nMeth = nodes().reduce((s2, n) => s2 + (n.methods || []).length, 0);
      const counts = { pkgs: pkgs().length, classes: nodes().filter((n) => n.kind === "class").length, ifaces: nodes().filter((n) => n.kind === "interface").length, attrs: nAttr, meths: nMeth, rels: edges().length, notes: notes().length };
      const summary = counts.pkgs + " 个包 · " + counts.classes + " 个类 · " + counts.ifaces + " 个接口 · " + counts.attrs + " 条属性 · " + counts.meths + " 条方法 · " + counts.rels + " 条关系" + (counts.notes ? " · " + counts.notes + " 条备注" : "");
      const pageXml = '  <diagram id="class-diagram" name="类图">\n' +
        '    <mxGraphModel dx="1200" dy="800" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="' + W + '" pageHeight="' + H + '" math="0" shadow="0">\n' +
        "      <root>\n        " + cells.join("\n        ") + "\n      </root>\n" +
        "    </mxGraphModel>\n  </diagram>\n";
      pages.push({ id: "class-diagram", name: "类图", xml: pageXml, width: W, height: H, summary, counts });
      classDims = { W, H, counts };
    }
    if (hasUc) {
      const up = buildUcDrawioPage();
      const c = up.counts;
      const pageXml = '  <diagram id="use-case-diagram" name="用例图">\n' +
        '    <mxGraphModel dx="1200" dy="800" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="' + up.width + '" pageHeight="' + up.height + '" math="0" shadow="0">\n' +
        "      <root>\n        " + up.cells.join("\n        ") + "\n      </root>\n" +
        "    </mxGraphModel>\n  </diagram>\n";
      const summary = c.actors + " 个参与者 · " + c.useCases + " 个用例 · " + c.boundaries + " 个系统边界 · " + c.relations + " 条关系";
      pages.push({ id: "use-case-diagram", name: "用例图", xml: pageXml, width: up.width, height: up.height, summary, counts: c });
    }
    const modified = new Date().toISOString();
    const xml = '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<mxfile host="app.diagrams.net" modified="' + modified + '" agent="siyuan-uml-class-demo" version="24.7.17" type="device">\n' +
      pages.map((p) => p.xml).join("") +
      '</mxfile>\n';
    return {
      xml, fileName: sanitizeFileName(model.name),
      width: classDims ? classDims.W : (pages[0] ? pages[0].width : 0),
      height: classDims ? classDims.H : (pages[0] ? pages[0].height : 0),
      counts: classDims ? classDims.counts : (pages[0] ? pages[0].counts : {}),
      pages: pages.map((p) => ({ id: p.id, name: p.name, width: p.width, height: p.height, summary: p.summary, counts: p.counts })),
      hasClass, hasUc
    };
  }

  function openExportModal() {
    const issues = collectIssues();
    if (issues.length) {
      const first = issues[0];
      if (first.selUc) {
        if (activeView !== "usecase") setActiveView("usecase");
        selectUc(first.selUc);
      } else if (first.sel) {
        if (activeView !== "class") setActiveView("class");
        select(first.sel);
      }
      showToast("无法导出：" + first.msg);
      return;
    }
    exportState = buildDrawio();
    const pages = exportState.pages;
    const rows = pages.map((p, i) => '<div class="export-row"><span class="export-num">' + (i + 1) + '</span><div class="export-rowtext"><b>' + esc(p.name) + "</b><span>" + esc(p.summary) + "</span></div></div>").join("");
    const dims = pages.map((p) => pages.length > 1 ? p.name + " " + p.width + " × " + p.height : p.width + " × " + p.height).join("；");
    const hint = pages.length === 1 && pages[0].id === "class-diagram"
      ? "每次导出都按当前模型全量重新生成（自动布局 1 页类图：包框 + 三分区类框 + 七种关系线型）；在 draw.io 中的手工调整不会回写；单向导出。"
      : "每次导出都按当前工程全量重新生成（" + pages.length + " 页：" + pages.map((p) => p.name).join(" + ") + "；自动布局" + (exportState.hasClass ? "：类图 = 包框 + 三分区类框 + 七种关系线型" : "") + (exportState.hasUc ? (exportState.hasClass ? "；" : "：") + "用例图 = 系统边界 + 参与者 + 用例椭圆 + 四种关系线型" : "") + "）；在 draw.io 中的手工调整不会回写；单向导出。";
    els.exportBody.innerHTML =
      '<div class="export-sum-title">将导出以下页面</div>' + rows +
      '<dl class="export-kv"><dt>文件名</dt><dd>' + esc(exportState.fileName) + "</dd><dt>页面尺寸</dt><dd>" + esc(dims) + "</dd><dt>保存方式</dt><dd>浏览器下载 .drawio 文件</dd><dt>打开方式</dt><dd>diagrams.net / draw.io 桌面 / VS Code Draw.io</dd></dl>" +
      '<div class="export-hint">' + esc(hint) + "</div>";
    openDlg("dlg-export");
  }
  function downloadDrawio() {
    if (!exportState) return;
    const blob = new Blob([exportState.xml], { type: "application/xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = exportState.fileName; a.style.display = "none";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    closeDlg("dlg-export");
    const pgs = exportState.pages || [];
    showToast("已导出 " + exportState.fileName + "（" + pgs.length + " 页 · " + pgs.map((p) => p.name).join(" + ") + "）", 3200);
  }
  function copyXml() {
    if (!exportState) return;
    const text = exportState.xml;
    const done = () => showToast("已复制 XML，可粘贴保存为 .drawio");
    const fail = () => showToast("复制失败，请手动复制");
    const legacy = () => {
      try {
        const ta = document.createElement("textarea");
        ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
        document.body.appendChild(ta); ta.select();
        const ok = document.execCommand && document.execCommand("copy");
        ta.remove(); ok ? done() : fail();
      } catch (e) { fail(); }
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, legacy);
    } else legacy();
  }

  // ============================================================
  // 重置布局（清除全部包几何覆盖，恢复自动布局）
  // ============================================================
  function resetLayout() {
    if (!hasManualLayout()) return;
    closeRenameUi(); dropMemberUi(); closeNoteEditUi();
    model.layout = { packages: {}, classifiers: {}, notes: {} };
    save();
    refreshAll();
    showToast("已重置为自动布局");
  }
  function askResetLayout() {
    if (activeView === "usecase") {
      if (!hasUcManualLayout()) return;
      askConfirm("重置布局", "<p>将清除用例图中所有手动调整的参与者 / 用例位置，恢复自动布局。</p><p style=\"color:var(--ink-2)\">参与者、用例、系统边界与关系等模型内容不受影响。确定重置？</p>", resetUcLayout, "重置布局");
      return;
    }
    if (!hasManualLayout()) return;
    askConfirm("重置布局", "<p>将清除所有手动调整的包位置 / 大小与类 / 接口位置 / 大小，恢复自动布局。</p><p style=\"color:var(--ink-2)\">备注的手动位置一并清除。关系连线的手动走线一并清除。</p><p style=\"color:var(--ink-2)\">类、接口、关系与文字内容不受影响。确定重置？</p>", resetLayout, "重置布局");
  }

  // ============================================================
  // v7（#45）：画布内联改名（包标签 / 类 / 接口名称区双击，或选中后 F2）
  // ============================================================
  const RENAME_MAX = 40;
  function renameKindOf(type, id) {
    if (String(type).indexOf("uc-") === 0) return type === "uc-actor" ? { cls: "actor", label: "参与者" } : type === "uc-usecase" ? { cls: "usecase", label: "用例" } : { cls: "boundary", label: "边界" };
    if (type === "pkg") return { cls: "pkg", label: "包" };
    const n = nodeById(id);
    return n && n.kind === "interface" ? { cls: "interface", label: "接口" } : { cls: "class", label: "类" };
  }
  function closeRenameUi() {
    const r = renameUi; if (!r) return;
    renameUi = null;
    try { r.input.removeEventListener("blur", onRenameBlur); } catch (e) { /* ignore */ }
    if (r.wrap && r.wrap.parentNode) r.wrap.parentNode.removeChild(r.wrap);
  }
  // 输入框覆盖在名称位置：与 SVG 同一缩放（世界坐标 × zoom + SVG 在 stage 内的偏移），随滚动 / 缩放跟随
  function positionRenameInput() {
    if (!renameUi || !layoutInfo || !els.stage) return;
    const z = ui.zoom || 1;
    const dr = els.diagram.getBoundingClientRect(), sr = els.stage.getBoundingClientRect();
    const ox = dr.left - sr.left, oy = dr.top - sr.top;
    let wx, wy, ww, wh, fs;
    if (String(renameUi.type).indexOf("uc-") === 0) {
      if (renameUi.type === "uc-actor") {
        const b = layoutInfo.actorBoxes && layoutInfo.actorBoxes[renameUi.id]; if (!b) return;
        ww = Math.max(b.w, 140); wx = b.x + b.w / 2 - ww / 2; wy = b.y + b.h - 23; wh = 20; fs = 12;
      } else if (renameUi.type === "uc-usecase") {
        const b = layoutInfo.ucBoxes && layoutInfo.ucBoxes[renameUi.id]; if (!b) return;
        ww = Math.max(b.w - 18, 100); wx = b.x + b.w / 2 - ww / 2; wy = b.y + b.h / 2 - 11; wh = 22; fs = 12;
      } else {
        const b = layoutInfo.boundaryBoxes && layoutInfo.boundaryBoxes[renameUi.id]; if (!b) return;
        ww = Math.max(Math.min(b.w - 16, 240), 140); wx = b.x + 8; wy = b.y + 5; wh = 24; fs = 12;
      }
    } else if (renameUi.type === "node") {
      const b = layoutInfo.boxes[renameUi.id], m = layoutInfo.mmap && layoutInfo.mmap.get(renameUi.id);
      if (!b || !m) return;
      const isIface = renameKindOf("node", renameUi.id).cls === "interface";
      ww = Math.max(b.w - 8, 150); wx = b.x + b.w / 2 - ww / 2; wh = 20;
      wy = isIface ? b.y + 22.5 : b.y + (m.headerH - 20) / 2;
      fs = N.NAME_FS;
    } else {
      const b = layoutInfo.pkgBoxes[renameUi.id];
      if (!b) return;
      const tw = b.tabW || 120;
      ww = Math.max(tw - 6, 124); wx = b.x + tw / 2 - ww / 2; wy = b.y + 2; wh = 20; fs = 11.5;
    }
    const wrap = renameUi.wrap, input = renameUi.input;
    wrap.style.left = Math.round((ox + wx * z) * 10) / 10 + "px";
    wrap.style.top = Math.round((oy + wy * z) * 10) / 10 + "px";
    wrap.style.width = Math.round(ww * z * 10) / 10 + "px";
    wrap.style.height = Math.round(wh * z * 10) / 10 + "px";
    input.style.fontSize = Math.round(fs * z * 10) / 10 + "px";
  }
  function setRenameInvalid(shake) {
    if (!renameUi) return;
    renameUi.wrap.classList.add("is-invalid");
    renameUi.err.hidden = false;
    renameUi.input.setAttribute("aria-invalid", "true");
    if (shake) { const w = renameUi.wrap; w.classList.remove("shake"); void w.offsetWidth; w.classList.add("shake"); }
  }
  function onRenameInput() {
    if (!renameUi) return;
    const ok = !!renameUi.input.value.trim();
    renameUi.wrap.classList.toggle("is-invalid", !ok);
    renameUi.err.hidden = ok;
    renameUi.input.setAttribute("aria-invalid", ok ? "false" : "true");
  }
  function openInlineRename(type, id) {
    if (anyDlgOpen() || drag || renameUi) return;
    const item = String(type).indexOf("uc-") === 0 ? ucItemByType(type, id) : type === "node" ? nodeById(id) : pkgById(id);
    if (!item || !els.stage) return;
    if (els.diagram.style.display === "none" || !layoutInfo) return;
    closeCreateMenu();
    if (String(type).indexOf("uc-") === 0) selectUc({ type, id }); else select({ type, id }); // 选中并同步右栏 / 左树 / 预览（layoutInfo 已更新）
    const k = renameKindOf(type, id);
    const wrap = document.createElement("div");
    wrap.className = "inline-rename-wrap type-" + k.cls;
    wrap.id = "inline-rename-wrap";
    wrap.innerHTML = '<input id="inline-rename" class="inline-rename" type="text" maxlength="' + RENAME_MAX + '" autocomplete="off" spellcheck="false" aria-label="重命名' + k.label + '" aria-invalid="false" aria-describedby="inline-rename-err" data-rename-type="' + type + '" data-rename-id="' + escAttr(id) + '"><div id="inline-rename-err" class="inline-rename-err" role="alert" hidden>名称不能为空</div>';
    els.stage.appendChild(wrap);
    const input = wrap.querySelector("input");
    input.value = item.name || "";
    renameUi = { type, id, original: item.name || "", wrap, input, err: wrap.querySelector(".inline-rename-err") };
    positionRenameInput();
    input.addEventListener("keydown", onRenameKeydown);
    input.addEventListener("input", onRenameInput);
    input.addEventListener("blur", onRenameBlur);
    input.focus();
    try { input.select(); } catch (e) { /* ignore */ }
  }
  function commitInlineRename(opts) {
    const r = renameUi; if (!r) return false;
    const o = opts || {};
    let v = r.input.value.trim();
    if (v.length > RENAME_MAX) v = v.slice(0, RENAME_MAX);
    if (!v) {
      if (o.fromBlur) { closeRenameUi(); showToast("名称不能为空", 2600); return false; }
      setRenameInvalid(true);
      try { r.input.focus(); } catch (e) { /* ignore */ }
      return false;
    }
    const type = r.type, id = r.id;
    closeRenameUi();
    const item = String(type).indexOf("uc-") === 0 ? ucItemByType(type, id) : type === "node" ? nodeById(id) : pkgById(id);
    if (!item) return false;
    if ((item.name || "") === v) return false; // 未变化：不写模型、不触发保存
    item.name = v; // 改 id / 关系 / layout 均不动
    if (String(type).indexOf("uc-") === 0) afterUcEdit({ noTree: false, form: true });
    else afterModelEdit({ noTree: false, form: true, active: [(type === "node" ? "node:" : "pkg:") + id] }); // 左树 / 预览 / 右栏 / 导出同步
    return true;
  }
  function onRenameKeydown(e) {
    if (e.isComposing || e.keyCode === 229) return; // 输入法组合中：Enter / Esc 交给输入法
    if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); commitInlineRename({}); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeRenameUi(); }
    else if (e.key === "F2") { e.preventDefault(); try { renameUi.input.select(); } catch (err) { /* ignore */ } }
  }
  function onRenameBlur() { if (renameUi) commitInlineRename({ fromBlur: true }); }

  // ============================================================
  // v15（#43）：画布上直接增加属性 / 方法
  // 双击类 / 接口框的属性分区或方法分区 → 该分区末尾就地出现一行输入框（占用一行占位：
  // 框与外包随之实时长高，v1.3 规则）；Enter 提交当前行并开下一行（连续录入）；Esc 丢弃当前行并关闭；
  // 空行回车 / 失焦仅关闭；失焦带内容则提交。解析规则与右栏同一套（parseMember / 原样存储）。
  // ============================================================
  function dropMemberUi() {
    const r = memberUi; if (!r) return;
    memberUi = null;
    try { r.input.removeEventListener("blur", onMemberBlur); } catch (e) { /* ignore */ }
    if (r.wrap && r.wrap.parentNode) r.wrap.parentNode.removeChild(r.wrap);
    const n = nodeById(r.nodeId);
    if (n && Array.isArray(n[r.list]) && r.placeholderOpen) { n[r.list].pop(); r.placeholderOpen = false; }
  }
  function endMemberUi() {
    if (!memberUi) return;
    const nid = memberUi.nodeId;
    dropMemberUi();
    afterModelEdit({ noTree: true, form: true, active: ["node:" + nid] }); // 预览 / 右栏列表与计数 / 保存同步（左树计数不含成员行，无需重绘）
  }
  function positionMemberInput() {
    if (!memberUi || !layoutInfo || !els.stage) return;
    const z = ui.zoom || 1;
    const dr = els.diagram.getBoundingClientRect(), sr = els.stage.getBoundingClientRect();
    const ox = dr.left - sr.left, oy = dr.top - sr.top;
    const b = layoutInfo.boxes[memberUi.nodeId], m = layoutInfo.mmap && layoutInfo.mmap.get(memberUi.nodeId);
    if (!b || !m) return;
    const n = nodeById(memberUi.nodeId);
    const arr = (n && Array.isArray(n[memberUi.list]) && n[memberUi.list]) || [""];
    const rowIdx = Math.max(0, arr.length - 1);
    const rowH = N.ROW_H;
    const rowY = memberUi.list === "attributes" ? m.headerH + rowIdx * rowH : m.headerH + m.attrH + rowIdx * rowH;
    const wx = b.x + 4, wy = b.y + rowY + 0.5, ww = Math.max(80, b.w - 8), wh = rowH + 1;
    const wrap = memberUi.wrap, input = memberUi.input;
    wrap.style.left = Math.round((ox + wx * z) * 10) / 10 + "px";
    wrap.style.top = Math.round((oy + wy * z) * 10) / 10 + "px";
    wrap.style.width = Math.round(ww * z * 10) / 10 + "px";
    wrap.style.height = Math.round(wh * z * 10) / 10 + "px";
    input.style.fontSize = Math.round(N.MEM_FS * z * 10) / 10 + "px";
  }
  function openInlineMember(nodeId, list) {
    if (anyDlgOpen() || drag || renameUi || memberUi) return;
    if (list !== "attributes" && list !== "methods") return;
    const n = nodeById(nodeId); if (!n || !els.stage || !layoutInfo) return;
    if (els.diagram.style.display === "none") return;
    closeCreateMenu();
    if (!(sel && sel.type === "node" && sel.id === nodeId)) select({ type: "node", id: nodeId });
    if (!Array.isArray(n[list])) n[list] = [];
    n[list].push(""); // 占位行：类框 / 外包随之实时长高（v1.3 规则）
    renderPreview();
    const isAttr = list === "attributes";
    const label = isAttr ? "新增属性" : "新增方法";
    const ph = isAttr ? (n.kind === "interface" ? "- timeout: int" : "- id: UUID") : (n.kind === "interface" ? "+ pay(amount: Money): Result" : "+ total(): Money");
    const wrap = document.createElement("div");
    wrap.className = "inline-member-wrap " + (isAttr ? "list-attributes" : "list-methods");
    wrap.id = "inline-member-wrap";
    wrap.innerHTML = '<input id="inline-member" class="inline-member" type="text" autocomplete="off" spellcheck="false" aria-label="' + label + '" placeholder="' + escAttr(ph) + '" data-member-node="' + escAttr(nodeId) + '" data-member-list="' + list + '">';
    els.stage.appendChild(wrap);
    const input = wrap.querySelector("input");
    memberUi = { nodeId, list, wrap, input, placeholderOpen: true };
    positionMemberInput();
    input.addEventListener("keydown", onMemberKeydown);
    input.addEventListener("blur", onMemberBlur);
    input.focus();
  }
  function onMemberKeydown(e) {
    if (!memberUi) return;
    if (e.isComposing || e.keyCode === 229) return; // 输入法组合中：Enter / Esc 交给输入法
    if (e.key === "Enter") {
      e.preventDefault(); e.stopPropagation();
      const r = memberUi; const n = nodeById(r.nodeId); if (!n) return;
      const arr = n[r.list];
      const v = r.input.value.trim();
      if (!v) { endMemberUi(); return; } // 空行忽略并结束
      arr[arr.length - 1] = v; // 占位 → 已提交（原样存储，解析交 parseMember）
      arr.push(""); r.placeholderOpen = true; // 下一行占位，继续录入
      r.input.value = "";
      renderPreview(); positionMemberInput();
    } else if (e.key === "Escape") {
      e.preventDefault(); e.stopPropagation();
      endMemberUi(); // 丢弃当前行（占位被移除；此前已提交的行保留）
    }
  }
  function onMemberBlur() {
    if (!memberUi) return;
    const r = memberUi; const n = nodeById(r.nodeId);
    const v = r.input.value.trim();
    if (n && Array.isArray(n[r.list]) && v) { n[r.list][n[r.list].length - 1] = v; r.placeholderOpen = false; }
    endMemberUi();
  }

  // ============================================================
  // v16（0.3.0 备注 · #56 §11）：画布双击备注标签内联编辑
  // 与 §10.9 内联改名同一套规则：Enter / 失焦提交、Esc 取消、空值不提交（红框 + 抖动 +「备注内容不能为空」；失焦遇空取消并 toast）、
  // ≤200 字符、IME 组合中 Enter / Esc 交给输入法。
  // ============================================================
  function closeNoteEditUi() {
    const r = noteEditUi; if (!r) return;
    noteEditUi = null;
    try { r.input.removeEventListener("blur", onNoteEditBlur); } catch (e) { /* ignore */ }
    if (r.wrap && r.wrap.parentNode) r.wrap.parentNode.removeChild(r.wrap);
  }
  function positionNoteEditInput() {
    if (!noteEditUi || !layoutInfo || !els.stage) return;
    const nb = layoutInfo.notes && layoutInfo.notes[noteEditUi.noteId];
    if (!nb) return;
    const z = ui.zoom || 1;
    const dr = els.diagram.getBoundingClientRect(), sr = els.stage.getBoundingClientRect();
    const ox = dr.left - sr.left, oy = dr.top - sr.top;
    const wrap = noteEditUi.wrap, input = noteEditUi.input;
    wrap.style.left = Math.round((ox + nb.x * z) * 10) / 10 + "px";
    wrap.style.top = Math.round((oy + nb.y * z) * 10) / 10 + "px";
    wrap.style.width = Math.round(nb.w * z * 10) / 10 + "px";
    wrap.style.height = Math.round(nb.h * z * 10) / 10 + "px";
    input.style.fontSize = Math.round(NOTE.FS * z * 10) / 10 + "px";
  }
  function setNoteEditInvalid(shake) {
    if (!noteEditUi) return;
    noteEditUi.wrap.classList.add("is-invalid");
    noteEditUi.err.hidden = false;
    noteEditUi.input.setAttribute("aria-invalid", "true");
    if (shake) { const w = noteEditUi.wrap; w.classList.remove("shake"); void w.offsetWidth; w.classList.add("shake"); }
  }
  function onNoteEditInput() {
    if (!noteEditUi) return;
    const ok = !!noteEditUi.input.value.trim();
    noteEditUi.wrap.classList.toggle("is-invalid", !ok);
    noteEditUi.err.hidden = ok;
    noteEditUi.input.setAttribute("aria-invalid", ok ? "false" : "true");
  }
  function openInlineNote(noteId) {
    if (anyDlgOpen() || drag || renameUi || memberUi || noteEditUi) return;
    const nt = noteById(noteId); if (!nt || !els.stage || !layoutInfo) return;
    if (els.diagram.style.display === "none") return;
    closeCreateMenu();
    if (!(sel && sel.type === "note" && sel.id === noteId)) select({ type: "note", id: noteId });
    const wrap = document.createElement("div");
    wrap.className = "inline-note-wrap";
    wrap.id = "inline-note-wrap";
    wrap.innerHTML = '<input id="inline-note" class="inline-note" type="text" maxlength="' + NOTE_MAX + '" autocomplete="off" spellcheck="false" aria-label="编辑备注" aria-invalid="false" aria-describedby="inline-note-err" data-note-id="' + escAttr(noteId) + '"><div id="inline-note-err" class="inline-note-err" role="alert" hidden>备注内容不能为空</div>';
    els.stage.appendChild(wrap);
    const input = wrap.querySelector("input");
    input.value = nt.text || "";
    noteEditUi = { noteId, original: nt.text || "", wrap, input, err: wrap.querySelector(".inline-note-err") };
    positionNoteEditInput();
    input.addEventListener("keydown", onNoteEditKeydown);
    input.addEventListener("input", onNoteEditInput);
    input.addEventListener("blur", onNoteEditBlur);
    input.focus();
    try { input.select(); } catch (e) { /* ignore */ }
  }
  function commitInlineNote(opts) {
    const r = noteEditUi; if (!r) return false;
    const o = opts || {};
    let v = r.input.value.trim();
    if (Array.from(v).length > NOTE_MAX) v = Array.from(v).slice(0, NOTE_MAX).join("");
    if (!v) {
      if (o.fromBlur) { closeNoteEditUi(); showToast("备注内容不能为空", 2600); return false; }
      setNoteEditInvalid(true);
      try { r.input.focus(); } catch (e) { /* ignore */ }
      return false;
    }
    const nid = r.noteId;
    closeNoteEditUi();
    const nt = noteById(nid);
    if (!nt) return false;
    if ((nt.text || "") === v) return false; // 未变化：不写模型、不触发保存
    nt.text = v;
    afterModelEdit({ noTree: true, form: true }); // 画布标签 / 右栏备注表单同步 + 保存
    return true;
  }
  function onNoteEditKeydown(e) {
    if (e.isComposing || e.keyCode === 229) return; // 输入法组合中：Enter / Esc 交给输入法
    if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); commitInlineNote({}); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeNoteEditUi(); }
    else if (e.key === "F2") { e.preventDefault(); try { noteEditUi.input.select(); } catch (err) { /* ignore */ } }
  }
  function onNoteEditBlur() { if (noteEditUi) commitInlineNote({ fromBlur: true }); }

  // ============================================================
  // v7：双击画布空白新建（类 / 接口 / 包）+ 就近防重叠落位
  // ============================================================
  const CREATE_GAP = 8;     // 新框与已有类 / 接口框、包框的最小间隙（px）
  const CREATE_STEP = 8;    // 就近搜索栅格步长（px）
  const CREATE_RINGS = 320; // 最多搜索 320 环（2560px）
  const CREATE_ITEMS = [
    { kind: "class", label: "类", ico: "C" },
    { kind: "interface", label: "接口", ico: "I" },
    { kind: "pkg", label: "包", ico: "P" }
  ];
  function closeCreateMenu() {
    createMenu = null;
    const m = $("create-menu");
    if (m) { m.hidden = true; m.innerHTML = ""; }
  }
  function openCreateMenu(clientX, clientY, vx, vy, pkgId) {
    createMenu = { clientX, clientY, vx, vy, pkgId: pkgId || null };
    const menu = $("create-menu");
    if (!menu) return;
    const targetLabel = pkgId ? "在「" + esc(pkgDisplayName(pkgId)) + "」包内新建" : "未分包（顶层）新建";
    menu.innerHTML = '<div class="create-target">' + targetLabel + '</div>' +
      CREATE_ITEMS.map((it) => '<button class="create-item" type="button" role="menuitem" data-create="' + it.kind + '"><span class="create-ico ' + it.kind + '">' + it.ico + '</span><span class="create-label">' + it.label + '</span></button>').join("");
    menu.hidden = false;
    const mw = menu.offsetWidth || 168, mh = menu.offsetHeight || 156;
    menu.style.left = Math.min(Math.max(6, clientX + 2), Math.max(6, window.innerWidth - mw - 6)) + "px";
    menu.style.top = Math.min(Math.max(6, clientY + 2), Math.max(6, window.innerHeight - mh - 6)) + "px";
    const first = menu.querySelector(".create-item");
    if (first) first.focus();
  }
  function pkgAtPointInBoxes(boxes, pt) {
    let best = null, bestD = -1;
    for (const p of pkgs()) {
      const b = boxes[p.id]; if (!b) continue;
      if (pt.x >= b.x && pt.x <= b.x + b.w && pt.y >= b.y && pt.y <= b.y + b.h) { const d = pkgDepth(p.id); if (d > bestD) { bestD = d; best = p.id; } }
    }
    return best;
  }
  let lastBlankDown = { t: 0, x: 0, y: 0 };
  // 说明：包框 / 节点的 pointerdown 会 preventDefault（拖拽需要），浏览器因此不再合成 dblclick；
  // 这里在捕获阶段自行判定三种「双击」（同一目标、间隔 < 450ms 且位移 < 6px）：
  // 空白处 → 双击新建菜单；名称区 / 包标签 → 内联改名（#45）；属性 / 方法分区 → 就地新增一行（#43）。
  function onCanvasBlankPointerDown(e) {
    if (activeView === "usecase") { onUcCanvasBlankPointerDown(e); return; }
    if (e.button !== 0 || anyDlgOpen()) { lastBlankDown.t = 0; lastNameDown.t = 0; lastMemberDown.t = 0; lastNoteDown.t = 0; lastRouteDown.t = 0; lastEdgeDown.t = 0; return; }
    const t = e.target;
    if (t.closest && (t.closest(".inline-rename-wrap") || t.closest(".inline-member-wrap") || t.closest(".inline-note-wrap"))) { lastBlankDown.t = 0; lastNameDown.t = 0; lastMemberDown.t = 0; lastNoteDown.t = 0; lastRouteDown.t = 0; lastEdgeDown.t = 0; return; } // 输入框内部：不参与画布判定
    // v18（Demo v10 · 0.4.0 §14）：双击折点手柄 → 删除该折点（删到 0 个 → 恢复自动走线；不弹空白新建菜单）
    const rpHit = t.closest ? t.closest("[data-route-point]") : null;
    if (rpHit) {
      lastBlankDown.t = 0; lastNameDown.t = 0; lastMemberDown.t = 0; lastNoteDown.t = 0; lastEdgeDown.t = 0;
      const key = rpHit.getAttribute("data-route-point") || "";
      const now = performance.now();
      const prev = lastRouteDown;
      if (prev.t && prev.key === key && now - prev.t < 450 && Math.hypot(e.clientX - prev.x, e.clientY - prev.y) < 6) {
        lastRouteDown = { t: 0, x: 0, y: 0, key: "" };
        e.preventDefault(); e.stopPropagation(); // 第二击不再进入拖动 / 选中
        deleteRoutePointKey(key);
        return;
      }
      lastRouteDown = { t: now, x: e.clientX, y: e.clientY, key };
      return;
    }
    lastRouteDown.t = 0;
    // v16（0.3.0 备注）：双击备注标签 → 内联编辑（与改名 / 加成员行三种双击互斥）
    const noteTagHit = t.closest ? t.closest("[data-note-tag]") : null;
    if (noteTagHit) {
      lastBlankDown.t = 0; lastNameDown.t = 0; lastMemberDown.t = 0; lastEdgeDown.t = 0;
      const key = noteTagHit.getAttribute("data-note-tag") || "";
      const now = performance.now();
      const prev = lastNoteDown;
      if (prev.t && prev.key === key && now - prev.t < 450 && Math.hypot(e.clientX - prev.x, e.clientY - prev.y) < 6) {
        lastNoteDown = { t: 0, x: 0, y: 0, key: "" };
        e.preventDefault(); e.stopPropagation(); // 第二击不再进入拖动 / 选中
        openInlineNote(key);
        return;
      }
      lastNoteDown = { t: now, x: e.clientX, y: e.clientY, key };
      return;
    }
    lastNoteDown.t = 0;
    const nameHit = t.closest && !t.closest(".lnk-dot") ? t.closest("[data-name-hit]") : null;
    if (nameHit) {
      lastBlankDown.t = 0; lastMemberDown.t = 0; lastEdgeDown.t = 0;
      const key = nameHit.getAttribute("data-name-hit") || "";
      const now = performance.now();
      const prev = lastNameDown;
      if (prev.t && prev.key === key && now - prev.t < 450 && Math.hypot(e.clientX - prev.x, e.clientY - prev.y) < 6) {
        lastNameDown = { t: 0, x: 0, y: 0, key: "" };
        e.preventDefault(); e.stopPropagation(); // 第二击不再进入拖动 / 选中
        const parts = key.split(":");
        openInlineRename(parts[0], parts.slice(1).join(":"));
        return;
      }
      lastNameDown = { t: now, x: e.clientX, y: e.clientY, key };
      return;
    }
    lastNameDown.t = 0;
    const memberHit = t.closest ? t.closest("[data-member-hit]") : null;
    if (memberHit) {
      lastBlankDown.t = 0; lastEdgeDown.t = 0;
      const key = memberHit.getAttribute("data-member-hit") || "";
      const now = performance.now();
      const prev = lastMemberDown;
      if (prev.t && prev.key === key && now - prev.t < 450 && Math.hypot(e.clientX - prev.x, e.clientY - prev.y) < 6) {
        lastMemberDown = { t: 0, x: 0, y: 0, key: "" };
        e.preventDefault(); e.stopPropagation(); // 第二击不再进入拖动 / 选中
        const seg = key.split("|"); const parts = seg[0].split(":");
        openInlineMember(parts.slice(1).join(":"), seg[1]);
        return;
      }
      lastMemberDown = { t: now, x: e.clientX, y: e.clientY, key };
      return;
    }
    lastMemberDown.t = 0;
    // v20（Demo v12 · 0.6.0 §18）：双击关系连线（线身 / 线端标记 / 标签 / 多重度；折点手柄已在上面处理 = 双击删折点）
    // → 第二击不再进入选中 / 拖动改线，改为在双击点旁打开「切换关系类型」选择器。
    const edgeHit = t.closest ? t.closest("[data-edge]") : null;
    if (edgeHit) {
      if (drag) { lastEdgeDown.t = 0; return; }
      const key = edgeHit.getAttribute("data-edge") || "";
      const now = performance.now();
      const prev = lastEdgeDown;
      if (prev.t && prev.key === key && now - prev.t < 450 && Math.hypot(e.clientX - prev.x, e.clientY - prev.y) < 6) {
        lastEdgeDown = { t: 0, x: 0, y: 0, key: "" };
        e.preventDefault(); e.stopPropagation(); // 第二击不再进入选中 / 拖动改线
        openKindPicker(key, e.clientX, e.clientY);
        return;
      }
      lastEdgeDown = { t: now, x: e.clientX, y: e.clientY, key };
      if (kindPick && kindPick.edgeId !== key) closeKindPicker(); // 点到另一条关系：旧选择器关闭（下面照常选中该关系）
      return;
    }
    lastEdgeDown.t = 0;
    if (t.closest && (t.closest("[data-node]") || t.closest("[data-edge]") || t.closest("[data-note]") || t.closest("[data-route-point]") || t.closest(".pkg-handle") || t.closest("[data-node-handle]") || t.closest("#empty-state") || t.closest("#create-menu"))) { lastBlankDown.t = 0; return; }
    if (drag) { lastBlankDown.t = 0; return; }
    const now = performance.now();
    const prev = lastBlankDown;
    if (prev.t && now - prev.t < 450 && Math.hypot(e.clientX - prev.x, e.clientY - prev.y) < 6) {
      lastBlankDown.t = 0;
      e.preventDefault();
      e.stopPropagation();
      onCanvasDblClick(e);
      return;
    }
    lastBlankDown = { t: now, x: e.clientX, y: e.clientY };
  }
  function onCanvasDblClick(e) {
    if (anyDlgOpen() || drag || renameUi || memberUi || noteEditUi) return;
    const t = e.target;
    if (t.closest && (t.closest("[data-node]") || t.closest("[data-edge]") || t.closest("[data-note]") || t.closest("[data-route-point]") || t.closest("[data-name-hit]") || t.closest("[data-member-hit]") || t.closest(".inline-rename-wrap") || t.closest(".inline-member-wrap") || t.closest(".inline-note-wrap") || t.closest("#empty-state") || t.closest(".pkg-handle") || t.closest("[data-node-handle]") || t.closest("#create-menu"))) return;
    const empty = !nodes().length && !pkgs().length;
    let v;
    if (empty || !layoutInfo || els.diagram.style.display === "none") {
      const r = els.canvasScroll.getBoundingClientRect();
      v = { x: Math.max(L.MARGIN, e.clientX - r.left + els.canvasScroll.scrollLeft - 14), y: Math.max(L.MARGIN, e.clientY - r.top + els.canvasScroll.scrollTop - 14) };
    } else {
      v = clientToView(e.clientX, e.clientY);
    }
    const pkgId = empty ? null : pkgAtPoint(v);
    openCreateMenu(e.clientX, e.clientY, v.x, v.y, pkgId);
  }
  function createObstacles(lay, targetPkgId) {
    const obs = [];
    const exclude = new Set();
    if (targetPkgId) {
      let p = pkgById(targetPkgId); let guard = 0;
      while (p && guard++ < 100) { exclude.add(p.id); p = p.parentId ? pkgById(p.parentId) : null; }
    }
    for (const id in lay.boxes) { const b = lay.boxes[id]; obs.push({ kind: "node", x: b.x, y: b.y, w: b.w, h: b.h }); }
    for (const id in lay.pkgBoxes) { if (exclude.has(id)) continue; const b = lay.pkgBoxes[id]; obs.push({ kind: "pkg", x: b.x, y: b.y, w: b.w, h: b.h }); }
    return obs;
  }
  // 就近防重叠落位：理想位置 = 双击点（包内时先夹进当前包内边距）；冲突则按 8px 栅格由近到远（同距离先上后下、先左后右）找第一个与所有已有类 / 接口框、包框保持 ≥ 8px 间隙的位置。
  // 包内落位：左 / 上不小于内边距（16 / 34），右 / 下可超出当前包框（包自然尺寸随之扩充）。
  // 落位预演：把探针元素临时插入模型跑一次布局，确认「插入后的真实布局」里新框与其它框 / 其它包间隙 ≥ 8px
  // （包内自动节点会随包变宽而重新居中——只看插入前的位置不够）。
  function verifySpotAfterInsert(kind, spot, w, h, targetPkgId, T, sh) {
    const layStore = ensureLayout();
    const probeId = "__probe_spot";
    const gap = CREATE_GAP;
    const ov = (a, b) => a.x < b.x + b.w + gap && a.x + a.w + gap > b.x && a.y < b.y + b.h + gap && a.y + a.h + gap > b.y;
    const exclude = new Set();
    if (targetPkgId) {
      exclude.add(targetPkgId);
      let p = pkgById(targetPkgId); let guard = 0;
      while (p && p.parentId && guard++ < 50) { exclude.add(p.parentId); p = pkgById(p.parentId); }
    }
    const isPkg = kind === "pkg";
    try {
      if (isPkg) {
        pkgs().push({ id: probeId, name: "新包", parentId: targetPkgId || null });
        layStore.packages[probeId] = T ? { x: Math.round(spot.x - T.x), y: Math.round(spot.y - T.y) } : { x: Math.round(spot.x - sh.x), y: Math.round(spot.y - sh.y) };
      } else {
        nodes().push({ id: probeId, kind: kind === "interface" ? "interface" : "class", packageId: targetPkgId || null, name: kind === "interface" ? "新接口" : "新类", isAbstract: false, attributes: [], methods: [] });
        layStore.classifiers[probeId] = T ? { x: Math.round(spot.x - T.x), y: Math.round(spot.y - T.y) } : { x: Math.round(spot.x - sh.x), y: Math.round(spot.y - sh.y) };
      }
      const L = computeLayout();
      const b = isPkg ? L.pkgBoxes[probeId] : L.boxes[probeId];
      if (!b || Math.abs(b.x - spot.x) > 1 || Math.abs(b.y - spot.y) > 1) return false;
      const obs = Object.entries(L.boxes).filter(([id]) => id !== probeId).map(([, x]) => x)
        .concat(Object.entries(L.pkgBoxes).filter(([id]) => id !== probeId && !exclude.has(id)).map(([, x]) => x));
      return obs.every((o) => !ov(b, o));
    } catch (e) {
      return false;
    } finally {
      if (isPkg) { pkgs().pop(); delete layStore.packages[probeId]; }
      else { nodes().pop(); delete layStore.classifiers[probeId]; }
    }
  }
  function findFreeSpot(w, h, P, targetPkgId, lay, opts) {
    const T = targetPkgId && lay.pkgBoxes[targetPkgId] ? { pkgId: targetPkgId, x: lay.pkgBoxes[targetPkgId].x, y: lay.pkgBoxes[targetPkgId].y, w: lay.pkgBoxes[targetPkgId].w, h: lay.pkgBoxes[targetPkgId].h } : null;
    const sh = lay.shift || { x: 0, y: 0 };
    const kind = opts && opts.kind ? opts.kind : "class";
    const obs = createObstacles(lay, targetPkgId);
    const minX = T ? T.x + L.PKG_PAD : L.MARGIN;
    const minY = T ? T.y + L.PKG_TAB_H + L.PKG_PAD_TOP : L.MARGIN;
    const maxXCur = T ? T.x + T.w - L.PKG_PAD - w : Infinity;
    const maxYCur = T ? T.y + T.h - L.PKG_PAD - h : Infinity;
    const cx0 = Math.min(Math.max(P.x, minX + w / 2), Math.max(minX + w / 2, maxXCur + w / 2));
    const cy0 = Math.min(Math.max(P.y, minY + h / 2), Math.max(minY + h / 2, maxYCur + h / 2));
    const fits = (cx, cy) => {
      const x = Math.round(cx - w / 2), y = Math.round(cy - h / 2);
      if (x < minX || y < minY) return null;
      for (const o of obs) {
        if (x < o.x + o.w + CREATE_GAP && x + w + CREATE_GAP > o.x && y < o.y + o.h + CREATE_GAP && y + h + CREATE_GAP > o.y) return null;
      }
      if (!verifySpotAfterInsert(kind, { x, y }, w, h, targetPkgId, T, sh)) return null;
      return { x, y };
    };
    const first = fits(cx0, cy0);
    if (first) return first;
    for (let k = 1; k <= CREATE_RINGS; k++) {
      const cells = [];
      for (let dx = -k; dx <= k; dx++) for (let dy = -k; dy <= k; dy++) { if (Math.max(Math.abs(dx), Math.abs(dy)) !== k) continue; cells.push([dx, dy]); }
      cells.sort((a, b) => (a[0] * a[0] + a[1] * a[1]) - (b[0] * b[0] + b[1] * b[1]) || a[1] - b[1] || a[0] - b[0]);
      for (const [dx, dy] of cells) {
        const r = fits(cx0 + dx * CREATE_STEP, cy0 + dy * CREATE_STEP);
        if (r) return r;
      }
    }
    let maxRight = minX, maxBottom = minY;
    for (const o of obs) { maxRight = Math.max(maxRight, o.x + o.w + 24); maxBottom = Math.max(maxBottom, o.y + o.h + 24); }
    return { x: Math.round(maxRight), y: Math.round(Math.max(minY, P.y - h / 2)) };
  }
  function createAt(kind) {
    const cm = createMenu;
    if (!cm) return;
    if (String(kind).indexOf("uc-") === 0) { createUcAt(kind); return; }
    closeCreateMenu();
    const lay = layoutInfo || computeLayout();
    const T = cm.pkgId && lay.pkgBoxes[cm.pkgId] ? lay.pkgBoxes[cm.pkgId] : null;
    const pkgId = T ? cm.pkgId : null;
    const P = { x: cm.vx, y: cm.vy };
    const layStore = ensureLayout();
    const sh = lay.shift || { x: 0, y: 0 };
    const clampRelX = (v) => Math.max(L.PKG_PAD, Math.min(NODE_CLAMP, Math.round(v)));
    const clampRelY = (v) => Math.max(L.PKG_TAB_H + L.PKG_PAD_TOP, Math.min(NODE_CLAMP, Math.round(v)));
    const clampAbs = (v) => Math.max(-NODE_CLAMP, Math.min(NODE_CLAMP, Math.round(v)));
    if (kind === "class" || kind === "interface") {
      const name = kind === "interface" ? "新接口" : "新类";
      const probe = { id: "__probe", kind, packageId: null, name, isAbstract: false, attributes: [], methods: [] };
      const m = nodeMetrics(probe);
      const spot = findFreeSpot(m.w, m.h, P, pkgId, lay, { kind });
      const n = addNode(kind, pkgId, name);
      if (pkgId && T) {
        layStore.classifiers[n.id] = { x: clampRelX(spot.x - T.x), y: clampRelY(spot.y - T.y) };
      } else {
        layStore.classifiers[n.id] = { x: clampAbs(spot.x - sh.x), y: clampAbs(spot.y - sh.y) };
      }
      afterModelEdit({ active: ["node:" + n.id] });
      select({ type: "node", id: n.id });
      focusNameField();
      save();
      return;
    }
    // 包（双击点在包内 → 嵌套子包；包外 → 顶层包）
    const name = "新包";
    const tabLabel = "«package» " + name;
    const tabW = Math.round(textW(tabLabel, 11.5, "700")) + 22;
    const w = Math.round(Math.max(L.MIN_PKG_W, tabW + 10, 2 * L.PKG_PAD));
    const h = Math.round(L.PKG_TAB_H + L.PKG_PAD_TOP + L.PKG_PAD);
    const spot = findFreeSpot(w, h, P, pkgId, lay, { kind: "pkg" });
    const p = addPackage(pkgId, name);
    if (pkgId && T) {
      layStore.packages[p.id] = { x: clampRelX(spot.x - T.x), y: clampRelY(spot.y - T.y) };
    } else {
      layStore.packages[p.id] = { x: clampAbs(spot.x - sh.x), y: clampAbs(spot.y - sh.y) };
    }
    afterModelEdit({ active: ["pkg:" + p.id] });
    select({ type: "pkg", id: p.id });
    focusNameField();
    save();
  }

  // ============================================================
  // v7：顶栏工程切换器（工程 [名称 ✎] ▾ → 工程列表：切换 / 重命名 / 复制 / 删除 / 新建）
  // ============================================================
  function renderProjMenu() {
    const list = $("proj-list");
    if (!list || !store) return;
    const multi = store.projects.length > 1;
    list.innerHTML = store.projects.map((p) => {
      const active = p.id === store.activeId;
      const nm = (p.model.name || "").trim();
      const disp = nm || "未命名工程";
      if (projUi.renamingId === p.id) {
        return '<div class="proj-row is-renaming" data-proj="' + esc(p.id) + '"><input class="proj-rename-input" data-role="proj-rename" data-proj="' + esc(p.id) + '" type="text" maxlength="60" value="' + escAttr(p.model.name || "") + '" placeholder="未命名工程" autocomplete="off" aria-label="工程名称"></div>';
      }
      return '<div class="proj-row' + (active ? " is-active" : "") + '" data-proj="' + esc(p.id) + '" role="option" aria-selected="' + (active ? "true" : "false") + '">' +
        '<button class="proj-pick" type="button" data-proj-act="pick" data-proj="' + esc(p.id) + '" title="切换到工程「' + escAttr(disp) + '」"><span class="proj-check" aria-hidden="true">' + (active ? "✓" : "") + '</span><span class="proj-row-name' + (nm ? "" : " is-empty") + '">' + esc(disp) + "</span></button>" +
        '<span class="proj-acts">' +
        '<button class="ibtn" type="button" data-proj-act="rename" data-proj="' + esc(p.id) + '" title="重命名" aria-label="重命名工程">✎</button>' +
        '<button class="ibtn" type="button" data-proj-act="dup" data-proj="' + esc(p.id) + '" title="复制工程" aria-label="复制工程">⧉</button>' +
        '<button class="ibtn danger" type="button" data-proj-act="del" data-proj="' + esc(p.id) + '" title="' + (multi ? "删除工程" : "至少保留一个工程") + '" aria-label="删除工程"' + (multi ? "" : " disabled") + ">✕</button>" +
        "</span></div>";
    }).join("");
  }
  function openProjMenu() {
    if (!store) return;
    projUi.open = true; projUi.renamingId = null;
    renderProjMenu();
    const m = $("proj-menu"); if (m) m.hidden = false;
    const b = $("btn-proj-menu"); if (b) b.setAttribute("aria-expanded", "true");
  }
  function closeProjMenu() {
    projUi.open = false; projUi.renamingId = null;
    const m = $("proj-menu"); if (m) m.hidden = true;
    const b = $("btn-proj-menu"); if (b) b.setAttribute("aria-expanded", "false");
  }
  function startProjRename(id) {
    projUi.renamingId = id;
    renderProjMenu();
    const inp = document.querySelector('[data-role="proj-rename"]');
    if (inp) { inp.focus(); try { inp.select(); } catch (e) { /* ignore */ } }
  }
  function commitProjRename(id, value) {
    projUi.renamingId = null;
    renameProject(id, value);
    renderProjMenu();
  }

  // ============================================================
  // v22（Demo v13 · 用例图）：与类图并列的用例图面板 + 左栏「类图 / 用例图」分类
  // ============================================================
  const UC_EDGE_DEFS = {
    association: { short: "关联", label: "关联 — 实线", desc: "参与者与用例之间的关联：实线，两端均无箭头；可填标签。只能从参与者指向用例。", from: ["actor"], to: ["usecase"] },
    include: { short: "包含", label: "包含 — 虚线 + 开放箭头（«include»）", desc: "基用例 → 被包含用例：虚线 + 开放箭头，标注 «include»。只能从用例指向用例。", from: ["usecase"], to: ["usecase"] },
    extend: { short: "扩展", label: "扩展 — 虚线 + 开放箭头（«extend»）", desc: "扩展用例 → 被扩展（基）用例：虚线 + 开放箭头，标注 «extend»。只能从用例指向用例。", from: ["usecase"], to: ["usecase"] },
    generalization: { short: "泛化", label: "泛化 — 实线 + 空心三角", desc: "子 → 父：实线，指向父一端为空心三角。参与者 → 参与者，或用例 → 用例（不可跨类型）。", from: ["actor", "usecase"], to: ["actor", "usecase"] }
  };
  const UC_EDGE_ORDER = ["association", "include", "extend", "generalization"];
  const UC_STEREO = { include: "«include»", extend: "«extend»" };
  const UC_NAME_MAX = 40;
  const UC_COLORS = { fill: "#dae8fc", stroke: "#6c8ebf", bFill: "#fff2cc", bStroke: "#c9b25c", bText: "#7c5a12", actor: "#1f2328", edge: "#475569", label: "#334155", accent: "#2563eb", bad: "#dc2626", good: "#2563eb" };
  const UC = {
    MARGIN: 28, ACTOR_W_MIN: 46, ACTOR_ICON_W: 30, ACTOR_ICON_H: 42, ACTOR_H: 64, ACTOR_GAP: 34, ACTOR_COL_GAP: 104, ACTOR_FS: 12,
    USECASE_H: 46, USECASE_MIN_W: 112, USECASE_MAX_W: 280, USECASE_PAD_X: 46, USECASE_GAP_X: 28, USECASE_GAP_Y: 26, USECASE_FS: 12,
    BND_TAB_H: 34, BND_PAD: 24, BND_PAD_TOP: 20, BND_GAP: 44, BND_MIN_W: 220, BND_MIN_H: 84, UN_GAP: 40
  };
  const UC_CAT_CLASS = "cat:class", UC_CAT_UC = "cat:usecase";
  const UC_GROUP_ACTORS = "ucgroup:actors", UC_GROUP_UNASSIGNED = "ucgroup:unassigned";
  const UC_AVOID_GAP = 8, UC_AVOID_STEP = 8, UC_AVOID_RINGS = 320, UC_AVOID_MAX_MOVES = 80, UC_CLAMP = 50000;
  const UC_EXPORT_EDGE_BASE = "edgeStyle=none;rounded=0;html=1;strokeColor=#475569;strokeWidth=1.5;labelBackgroundColor=#ffffff;";
  const UC_EXPORT_EDGE_STYLES = {
    association: UC_EXPORT_EDGE_BASE + "startArrow=none;endArrow=none;",
    include: UC_EXPORT_EDGE_BASE + "startArrow=none;endArrow=open;endFill=0;endSize=10;dashed=1;dashPattern=6 4;",
    extend: UC_EXPORT_EDGE_BASE + "startArrow=none;endArrow=open;endFill=0;endSize=10;dashed=1;dashPattern=6 4;",
    generalization: UC_EXPORT_EDGE_BASE + "startArrow=none;endArrow=block;endFill=0;endSize=10;"
  };
  const UC_TAB_GLYPH = { "uc-actor": "A", "uc-usecase": "U", "uc-boundary": "B" };

  let activeView = "class"; // 纯视图状态："class" | "usecase"
  let ucSel = null; // { type: "uc-actor" | "uc-usecase" | "uc-boundary" | "uc-edge", id } | null
  let ucDrag = null; // 拖动 / 连线状态
  let ucDragPos = null; // 拖动中的瞬态位置覆盖 { type: "actor" | "usecase", id, x, y }（raw 世界坐标）
  let lastUcDown = { t: 0, x: 0, y: 0, key: "" };
  let lastUcBlank = { t: 0, x: 0, y: 0 };
  let lastCatClick = { t: 0, key: "" };
  let lastUcSelAncKey = "";
  const ucUi = { relBox: false };
  let ucHintSnap = null; // 类图视图的画布提示文案快照（切回类图时恢复）

  // ---- 数据访问 / 归一化 ----
  function ucOf() {
    if (!model.useCase || typeof model.useCase !== "object") model.useCase = { actors: [], useCases: [], boundaries: [], relations: [] };
    const u = model.useCase;
    if (!Array.isArray(u.actors)) u.actors = [];
    if (!Array.isArray(u.useCases)) u.useCases = [];
    if (!Array.isArray(u.boundaries)) u.boundaries = [];
    if (!Array.isArray(u.relations)) u.relations = [];
    return u;
  }
  const ucActors = () => ucOf().actors;
  const ucUseCases = () => ucOf().useCases;
  const ucBoundaries = () => ucOf().boundaries;
  const ucEdges = () => ucOf().relations;
  function hasUcContent() { const u = model && model.useCase; if (!u) return false; return (Array.isArray(u.actors) && u.actors.length) + (Array.isArray(u.useCases) && u.useCases.length) + (Array.isArray(u.boundaries) && u.boundaries.length) > 0; }
  const ucActorById = (id) => ucActors().find((x) => x.id === id) || null;
  const ucUseCaseById = (id) => ucUseCases().find((x) => x.id === id) || null;
  const ucBoundaryById = (id) => ucBoundaries().find((x) => x.id === id) || null;
  const ucEdgeById = (id) => ucEdges().find((x) => x.id === id) || null;
  function ucActorDisplay(a) { return (a && (a.name || "").trim()) || "未命名参与者"; }
  function ucUseCaseDisplay(u) { return (u && (u.name || "").trim()) || "未命名用例"; }
  function ucBoundaryDisplay(b) { return (b && (b.name || "").trim()) || "未命名边界"; }
  function ucNodeKind(id) { return ucActorById(id) ? "actor" : ucUseCaseById(id) ? "usecase" : null; }
  function ucNodeById(id) { const a = ucActorById(id); if (a) return { kind: "actor", node: a }; const u = ucUseCaseById(id); if (u) return { kind: "usecase", node: u }; return null; }
  function ucNodeDisplay(id) { const a = ucActorById(id); if (a) return ucActorDisplay(a); const u = ucUseCaseById(id); return u ? ucUseCaseDisplay(u) : "?"; }
  function ucKindAllowed(kind, fk, tk) {
    if (kind === "association") return fk === "actor" && tk === "usecase";
    if (kind === "include" || kind === "extend") return fk === "usecase" && tk === "usecase";
    if (kind === "generalization") return fk === tk && (fk === "actor" || fk === "usecase");
    return false;
  }
  function ucKindsFor(fk, tk) { return UC_EDGE_ORDER.filter((k) => ucKindAllowed(k, fk, tk)); }
  function canUcLink(kind, fromId, toId, excludeId) {
    const def = UC_EDGE_DEFS[kind];
    if (!def) return { ok: false, reason: "未知的关系类型" };
    const fk = ucNodeKind(fromId), tk = ucNodeKind(toId);
    if (!fk || !tk) return { ok: false, reason: "元素不存在" };
    if (fromId === toId) return { ok: false, reason: "不能连到自身" };
    if (!ucKindAllowed(kind, fk, tk)) {
      if (kind === "association") return { ok: false, reason: "「关联」只能从参与者指向用例" };
      if (kind === "include" || kind === "extend") return { ok: false, reason: "「" + def.short + "」只能从用例指向用例" };
      if (kind === "generalization") return { ok: false, reason: "「泛化」只能从参与者指向参与者，或从用例指向用例" };
      return { ok: false, reason: "这两个元素之间不支持「" + def.short + "」" };
    }
    if (ucEdges().some((e) => e.id !== excludeId && e.kind === kind && e.fromId === fromId && e.toId === toId)) {
      return { ok: false, reason: "已存在相同的「" + def.short + "」关系（" + ucNodeDisplay(fromId) + " → " + ucNodeDisplay(toId) + "）" };
    }
    return { ok: true };
  }
  function ucCreateEdge(kind, fromId, toId, label) {
    const e = { id: uid("ur"), kind, fromId, toId, label: label || "" };
    ucEdges().push(e);
    return e;
  }
  function setUcEdgeKind(edge, kind) {
    if (!UC_EDGE_DEFS[kind]) return { ok: false, reason: "未知的关系类型" };
    if (kind === edge.kind) return { ok: true };
    const check = canUcLink(kind, edge.fromId, edge.toId, edge.id);
    if (!check.ok) return { ok: false, reason: check.reason };
    edge.kind = kind;
    return { ok: true };
  }
  function normalizeUc(raw) {
    const out = { actors: [], useCases: [], boundaries: [], relations: [] };
    if (!raw || typeof raw !== "object") return out;
    const seen = new Set();
    for (const a of Array.isArray(raw.actors) ? raw.actors : []) {
      if (!a || !a.id) continue; const id = String(a.id); if (seen.has(id)) continue; seen.add(id);
      out.actors.push({ id, name: String(a.name == null ? "" : a.name).slice(0, UC_NAME_MAX) });
    }
    for (const b of Array.isArray(raw.boundaries) ? raw.boundaries : []) {
      if (!b || !b.id) continue; const id = String(b.id); if (seen.has(id)) continue; seen.add(id);
      out.boundaries.push({ id, name: String(b.name == null ? "" : b.name).slice(0, UC_NAME_MAX) });
    }
    const bIds = new Set(out.boundaries.map((b) => b.id));
    for (const u of Array.isArray(raw.useCases) ? raw.useCases : []) {
      if (!u || !u.id) continue; const id = String(u.id); if (seen.has(id)) continue; seen.add(id);
      const bid = u.boundaryId ? String(u.boundaryId) : null;
      out.useCases.push({ id, name: String(u.name == null ? "" : u.name).slice(0, UC_NAME_MAX), boundaryId: bid && bIds.has(bid) ? bid : null });
    }
    const kinds = new Map();
    out.actors.forEach((a) => kinds.set(a.id, "actor"));
    out.useCases.forEach((u) => kinds.set(u.id, "usecase"));
    const seenRel = new Set();
    for (const r of Array.isArray(raw.relations) ? raw.relations : []) {
      if (!r || !r.id) continue;
      const id = String(r.id); if (seenRel.has(id)) continue;
      const kind = UC_EDGE_DEFS[r.kind] ? r.kind : null; if (!kind) continue;
      const fromId = String(r.fromId == null ? "" : r.fromId), toId = String(r.toId == null ? "" : r.toId);
      if (!kinds.has(fromId) || !kinds.has(toId) || fromId === toId) continue;
      if (!ucKindAllowed(kind, kinds.get(fromId), kinds.get(toId))) continue;
      const dupKey = kind + "|" + fromId + "|" + toId;
      if (seenRel.has(dupKey)) continue; seenRel.add(id); seenRel.add(dupKey);
      out.relations.push({ id, kind, fromId, toId, label: String(r.label == null ? "" : r.label).slice(0, 40) });
    }
    const rawL = raw.layout && typeof raw.layout === "object" ? raw.layout : {};
    const aIds = new Set(out.actors.map((a) => a.id)), uIds = new Set(out.useCases.map((u) => u.id));
    const lay = {};
    const num = (x) => typeof x === "number" && isFinite(x);
    for (const [key, ids, dst] of [["actors", aIds, "actors"], ["useCases", uIds, "useCases"]]) {
      const src = rawL[key];
      if (!src || typeof src !== "object" || Array.isArray(src)) continue;
      const rec = {};
      for (const [k, v] of Object.entries(src)) {
        if (!ids.has(k) || !v || typeof v !== "object") continue;
        if (!num(v.x) || !num(v.y)) continue;
        rec[k] = { x: Math.round(Math.max(-UC_CLAMP, Math.min(UC_CLAMP, v.x))), y: Math.round(Math.max(-UC_CLAMP, Math.min(UC_CLAMP, v.y))) };
      }
      if (Object.keys(rec).length) lay[dst] = rec;
    }
    if (lay.actors || lay.useCases) out.layout = lay;
    return out;
  }
  function ucSetOverride(kind, id, x, y) {
    const u = ucOf();
    if (!u.layout || typeof u.layout !== "object") u.layout = {};
    const key = kind === "actor" ? "actors" : "useCases";
    if (!u.layout[key] || typeof u.layout[key] !== "object") u.layout[key] = {};
    u.layout[key][id] = { x: Math.round(Math.max(-UC_CLAMP, Math.min(UC_CLAMP, x))), y: Math.round(Math.max(-UC_CLAMP, Math.min(UC_CLAMP, y))) };
  }
  function ucDeleteOverride(kind, id) {
    const u = model && model.useCase; if (!u || !u.layout) return;
    const key = kind === "actor" ? "actors" : "useCases";
    if (u.layout[key]) delete u.layout[key][id];
    const l = u.layout;
    if (!(l.actors && Object.keys(l.actors).length) && !(l.useCases && Object.keys(l.useCases).length)) delete u.layout;
  }
  function hasUcManualLayout() { const l = model && model.useCase && model.useCase.layout; return !!(l && ((l.actors && Object.keys(l.actors).length) || (l.useCases && Object.keys(l.useCases).length))); }
  function hasActiveViewContent() { return activeView === "usecase" ? hasUcContent() : (nodes().length > 0 || pkgs().length > 0); }

  function sampleUseCase() {
    return {
      actors: [
        { id: "ac-customer", name: "顾客" },
        { id: "ac-vip", name: "VIP 顾客" },
        { id: "ac-paygate", name: "支付网关" },
        { id: "ac-admin", name: "管理员" }
      ],
      boundaries: [{ id: "sb-shop", name: "电商订单系统" }],
      useCases: [
        { id: "uc-browse", name: "浏览商品", boundaryId: "sb-shop" },
        { id: "uc-order", name: "下单", boundaryId: "sb-shop" },
        { id: "uc-pay", name: "支付订单", boundaryId: "sb-shop" },
        { id: "uc-ship", name: "计算运费", boundaryId: "sb-shop" },
        { id: "uc-cancel", name: "取消订单", boundaryId: "sb-shop" },
        { id: "uc-query", name: "查询订单", boundaryId: "sb-shop" },
        { id: "uc-refund", name: "申请退款", boundaryId: "sb-shop" },
        { id: "uc-manage", name: "管理商品", boundaryId: "sb-shop" }
      ],
      relations: [
        { id: "ur-c-browse", kind: "association", fromId: "ac-customer", toId: "uc-browse", label: "" },
        { id: "ur-c-order", kind: "association", fromId: "ac-customer", toId: "uc-order", label: "" },
        { id: "ur-c-query", kind: "association", fromId: "ac-customer", toId: "uc-query", label: "" },
        { id: "ur-c-cancel", kind: "association", fromId: "ac-customer", toId: "uc-cancel", label: "" },
        { id: "ur-pay-pay", kind: "association", fromId: "ac-paygate", toId: "uc-pay", label: "" },
        { id: "ur-admin-manage", kind: "association", fromId: "ac-admin", toId: "uc-manage", label: "" },
        { id: "ur-vip-gen", kind: "generalization", fromId: "ac-vip", toId: "ac-customer", label: "" },
        { id: "ur-order-ship", kind: "include", fromId: "uc-order", toId: "uc-ship", label: "" },
        { id: "ur-refund-query", kind: "include", fromId: "uc-refund", toId: "uc-query", label: "" },
        { id: "ur-cancel-order", kind: "extend", fromId: "uc-cancel", toId: "uc-order", label: "" }
      ]
    };
  }

  // ---- 视图切换 / 外壳同步 ----
  function setActiveView(view) {
    view = view === "usecase" ? "usecase" : "class";
    if (view === activeView) return;
    closeCreateMenu(); closeKindPicker();
    if (ucDrag) ucCancelDrag();
    if (drag) onDragCancel();
    if (renameUi) closeRenameUi();
    if (noteEditUi) closeNoteEditUi();
    if (memberUi) dropMemberUi();
    activeView = view;
    ui.zoom = 1; ui.relBox = false; ui.multOpen = null;
    if (els.canvasScroll) { els.canvasScroll.scrollLeft = 0; els.canvasScroll.scrollTop = 0; }
    syncViewUi();
    refreshAll();
  }
  function syncViewUi() {
    const uc = activeView === "usecase";
    document.querySelectorAll("#view-tabs .view-tab").forEach((b) => { const on = b.getAttribute("data-view") === activeView; b.setAttribute("aria-selected", on ? "true" : "false"); b.tabIndex = on ? 0 : -1; });
    document.querySelectorAll("[data-tools]").forEach((g) => { g.hidden = g.getAttribute("data-tools") !== activeView; });
    const lc = $("tree-legend-class"), lu = $("tree-legend-usecase"); if (lc) lc.hidden = uc; if (lu) lu.hidden = !uc;
    const et = $("empty-title"), ed = $("empty-desc"), eadd = $("empty-add-class");
    if (uc) {
      if (et) et.textContent = "还没有用例图内容";
      if (ed) ed.textContent = "从左侧「＋ 参与者 / ＋ 用例 / ＋ 边界」开始，双击画布空白新建，或加载示例看看用例图效果。";
      if (eadd) eadd.textContent = "＋ 新建第一个参与者";
    } else {
      if (et) et.textContent = "还没有模型内容";
      if (ed) ed.textContent = "从左侧「＋ 包 / ＋ 类 / ＋ 接口」开始，双击画布空白新建，或加载示例看看类图效果。";
      if (eadd) eadd.textContent = "＋ 新建第一个类";
    }
    const hint = $("canvas-hint");
    if (hint) {
      if (uc) {
        hint.textContent = "双击空白新建 · 双击名称改名 · 双击连线切换类型（用例间）· 悬停节点 ＋ 把手连线 · 拖参与者 / 用例移动（拖出 / 拖入系统边界改归属）· 选中后 Delete / Backspace 删除 · 左树箭头折叠 / 展开 · ◧ 左栏 / ◨ 右栏 隐藏侧栏";
        hint.title = "双击空白新建参与者 / 用例 / 系统边界 · 双击名称或 F2 改名 · 悬停 ＋ 把手拖拽连线（参与者—用例 关联；参与者—参与者 泛化；用例—用例 包含）· 拖参与者 / 用例自由移动（拖入 / 拖出系统边界改变归属；松手自动避让重叠）· 双击用例间连线切换类型（包含 / 扩展 / 泛化）· 选中后 Delete / Backspace 删除 · 左树分类与边界行箭头折叠 / 展开 · 工具条「◧ 左栏」「◨ 右栏」隐藏 / 显示侧栏 · Ctrl/⌘+滚轮缩放";
      } else if (ucHintSnap) { hint.textContent = ucHintSnap.text; hint.title = ucHintSnap.title; }
    }
    if (els && els.diagram) els.diagram.setAttribute("aria-label", uc ? "UML 用例图预览" : "UML 类图预览");
    const cp = document.querySelector(".canvas-pane"); if (cp) cp.setAttribute("aria-label", uc ? "用例图预览" : "类图预览");
  }

  // ---- 选中 / 揭示 ----
  function selectUc(next) {
    if (next) {
      if (next.type === "uc-actor" && !ucActorById(next.id)) next = null;
      else if (next.type === "uc-usecase" && !ucUseCaseById(next.id)) next = null;
      else if (next.type === "uc-boundary" && !ucBoundaryById(next.id)) next = null;
      else if (next.type === "uc-edge" && !ucEdgeById(next.id)) next = null;
    }
    ucSel = next;
    ucUi.relBox = false;
    ucRevealSelection(true);
    if (!els.tree) return;
    renderTree();
    renderUcPreview();
    renderUcForm();
  }
  function ucAncestorKeys() {
    if (!ucSel) return [];
    const keys = [UC_CAT_UC];
    if (ucSel.type === "uc-usecase") { const u = ucUseCaseById(ucSel.id); if (u) keys.push(u.boundaryId ? "sb:" + u.boundaryId : UC_GROUP_UNASSIGNED); }
    else if (ucSel.type === "uc-actor") keys.push(UC_GROUP_ACTORS);
    return keys;
  }
  function ucRevealSelection(force) {
    const keys = ucAncestorKeys(); const sig = keys.join("|");
    if (!force && sig === lastUcSelAncKey) return false;
    lastUcSelAncKey = sig;
    let changed = false;
    for (const k of keys) { if (treeUi.collapsed.delete(k)) changed = true; }
    return changed;
  }
  function ucAvoidNames(av) { return (av && av.moved ? av.moved.map((m) => m.name) : []).join("、"); }
  function ucAvoidToastMsg(av) { return "已自动避让重叠：" + ucAvoidNames(av) + " 移到最近空位（位置已保存、导出同步；「重置布局」可恢复自动布局）"; }
  function ucAvoidToastSuffix(av) { return av && av.count ? "；已自动避让重叠：" + ucAvoidNames(av) + " 移到最近空位" : ""; }
  function afterUcEdit(opts) {
    const o = opts || {};
    const av = ucLegalizeOverlaps(o.active || []);
    ucRevealSelection(false);
    if (av.count && !o.deferToast) showToast(ucAvoidToastMsg(av), 2800);
    if (!o.noTree) renderTree();
    renderUcPreview();
    if (o.form) renderUcForm();
    save();
    return av;
  }

  // ---- 布局（预览 = 导出同源） ----
  function ucActorBoxOf(a) {
    const name = ucActorDisplay(a);
    return { w: Math.max(UC.ACTOR_W_MIN, Math.ceil(textW(name, UC.ACTOR_FS, "600")) + 10), h: UC.ACTOR_H };
  }
  function ucUseCaseBoxOf(u) {
    const name = ucUseCaseDisplay(u);
    return { w: Math.max(UC.USECASE_MIN_W, Math.min(UC.USECASE_MAX_W, Math.ceil(textW(name, UC.USECASE_FS, "600")) + UC.USECASE_PAD_X)), h: UC.USECASE_H };
  }
  function ucRectClip(cx, cy, w, h, tx, ty) {
    const dx = tx - cx, dy = ty - cy; if (!dx && !dy) return { x: cx, y: cy };
    const sx = dx === 0 ? Infinity : (w / 2) / Math.abs(dx), sy = dy === 0 ? Infinity : (h / 2) / Math.abs(dy);
    const s = Math.min(sx, sy);
    return { x: cx + dx * s, y: cy + dy * s };
  }
  function ucEllipseClip(cx, cy, rx, ry, tx, ty) {
    const dx = tx - cx, dy = ty - cy; const d = Math.hypot(dx, dy); if (!d) return { x: cx, y: cy };
    const ux = dx / d, uy = dy / d;
    const t = 1 / Math.sqrt((ux * ux) / (rx * rx) + (uy * uy) / (ry * ry));
    return { x: cx + ux * t, y: cy + uy * t };
  }
  function computeUcLayout() {
    const u = ucOf();
    const lay = u.layout && typeof u.layout === "object" ? u.layout : {};
    const actorOv = Object.assign({}, lay.actors && typeof lay.actors === "object" ? lay.actors : {});
    const ucOv = Object.assign({}, lay.useCases && typeof lay.useCases === "object" ? lay.useCases : {});
    if (ucDragPos && ucDragPos.type === "actor") actorOv[ucDragPos.id] = { x: ucDragPos.x, y: ucDragPos.y };
    if (ucDragPos && ucDragPos.type === "usecase") ucOv[ucDragPos.id] = { x: ucDragPos.x, y: ucDragPos.y };
    const actorDefs = u.actors.map((a) => ({ node: a, ...ucActorBoxOf(a) }));
    const ucDefs = u.useCases.map((x) => ({ node: x, ...ucUseCaseBoxOf(x) }));
    // 参与者：自动列（左侧）；有手动覆盖用覆盖
    let actorColW = 0; for (const a of actorDefs) actorColW = Math.max(actorColW, a.w);
    const actorRaw = {}; let autoAy = UC.MARGIN;
    for (const a of actorDefs) {
      const ov = actorOv[a.node.id];
      if (ov) actorRaw[a.node.id] = { x: Math.round(ov.x), y: Math.round(ov.y), w: a.w, h: a.h };
      else { actorRaw[a.node.id] = { x: UC.MARGIN, y: autoAy, w: a.w, h: a.h }; autoAy += a.h + UC.ACTOR_GAP; }
    }
    const contentStartX = UC.MARGIN + (actorDefs.length ? actorColW + UC.ACTOR_COL_GAP : 0);
    // 系统边界：横向排一行；框 = 内含用例并集 + 内边距 + 标题带；空边界 220×84
    const boundaryRaw = {}; const ucRaw = {};
    let cursorX = contentStartX; const by0 = UC.MARGIN;
    let maxBottom = UC.MARGIN;
    for (const b of u.boundaries) {
      const members = ucDefs.filter((x) => x.node.boundaryId === b.id);
      const n = members.length;
      if (!n) {
        boundaryRaw[b.id] = { x: cursorX, y: by0, w: UC.BND_MIN_W, h: UC.BND_MIN_H };
        maxBottom = Math.max(maxBottom, by0 + UC.BND_MIN_H);
        cursorX += UC.BND_MIN_W + UC.BND_GAP;
        continue;
      }
      const cols = n <= 1 ? 1 : 2;
      const colW = [0, 0];
      const rowH = UC.USECASE_H + UC.USECASE_GAP_Y;
      members.forEach((m, idx) => { const c = idx % cols; colW[c] = Math.max(colW[c], m.w); });
      const gridX = cursorX + UC.BND_PAD;
      const gridY = by0 + UC.BND_TAB_H + UC.BND_PAD_TOP;
      const colX = []; let acc = gridX;
      for (let c = 0; c < cols; c += 1) { colX[c] = acc; acc += colW[c] + UC.USECASE_GAP_X; }
      members.forEach((m, idx) => {
        const c = idx % cols, r = Math.floor(idx / cols);
        const ov = ucOv[m.node.id];
        if (ov) ucRaw[m.node.id] = { x: Math.round(ov.x), y: Math.round(ov.y), w: m.w, h: m.h };
        else ucRaw[m.node.id] = { x: colX[c], y: gridY + r * rowH, w: m.w, h: m.h };
      });
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const m of members) { const p = ucRaw[m.node.id]; if (!p) continue; minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x + p.w); maxY = Math.max(maxY, p.y + p.h); }
      const titleW = Math.ceil(textW(ucBoundaryDisplay(b), 12, "700")) + 32;
      const bx = minX - UC.BND_PAD;
      const by = minY - UC.BND_TAB_H - UC.BND_PAD_TOP;
      const bw = Math.max(UC.BND_MIN_W, (maxX - minX) + 2 * UC.BND_PAD, titleW);
      const bh = Math.max(UC.BND_MIN_H, (maxY - minY) + UC.BND_TAB_H + UC.BND_PAD_TOP + UC.BND_PAD);
      boundaryRaw[b.id] = { x: bx, y: by, w: bw, h: bh };
      maxBottom = Math.max(maxBottom, by + bh);
      cursorX = bx + bw + UC.BND_GAP;
    }
    // 未归属用例：已有边界时排在边界下方一行（每行最多 3 个）；无边界时排在参与者右侧
    const un = ucDefs.filter((x) => !x.node.boundaryId);
    let unCursorX = contentStartX, unY = u.boundaries.length ? maxBottom + UC.UN_GAP : UC.MARGIN, inRow = 0;
    for (const m of un) {
      const ov = ucOv[m.node.id];
      if (ov) { ucRaw[m.node.id] = { x: Math.round(ov.x), y: Math.round(ov.y), w: m.w, h: m.h }; continue; }
      if (inRow >= 3) { unCursorX = contentStartX; unY += UC.USECASE_H + UC.USECASE_GAP_Y; inRow = 0; }
      ucRaw[m.node.id] = { x: unCursorX, y: unY, w: m.w, h: m.h };
      unCursorX += m.w + UC.USECASE_GAP_X; inRow += 1;
    }
    // 归一化（读取旧 / 手改负坐标时整图平移）
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const acc = (b) => { if (!b) return; minX = Math.min(minX, b.x); minY = Math.min(minY, b.y); maxX = Math.max(maxX, b.x + b.w); maxY = Math.max(maxY, b.y + b.h); };
    for (const id in actorRaw) acc(actorRaw[id]);
    for (const id in boundaryRaw) acc(boundaryRaw[id]);
    for (const id in ucRaw) acc(ucRaw[id]);
    if (!isFinite(minX)) { minX = 0; minY = 0; maxX = 0; maxY = 0; }
    const dx = minX < UC.MARGIN ? Math.round(UC.MARGIN - minX) : 0;
    const dy = minY < UC.MARGIN ? Math.round(UC.MARGIN - minY) : 0;
    const sh = (b) => ({ x: b.x + dx, y: b.y + dy, w: b.w, h: b.h });
    const out = {
      width: Math.max(380, Math.ceil(maxX + dx + UC.MARGIN)), height: Math.max(240, Math.ceil(maxY + dy + UC.MARGIN)),
      shift: { x: dx, y: dy }, actorBoxes: {}, boundaryBoxes: {}, ucBoxes: {}, edgeGeo: {}
    };
    for (const id in actorRaw) out.actorBoxes[id] = sh(actorRaw[id]);
    for (const id in boundaryRaw) out.boundaryBoxes[id] = sh(boundaryRaw[id]);
    for (const id in ucRaw) out.ucBoxes[id] = sh(ucRaw[id]);
    // 关系几何：直线 + 两端裁剪 + 中点标签
    for (const e of u.relations) {
      const fk = ucNodeKind(e.fromId), tk = ucNodeKind(e.toId); if (!fk || !tk) continue;
      const fb = fk === "actor" ? out.actorBoxes[e.fromId] : out.ucBoxes[e.fromId];
      const tb = tk === "actor" ? out.actorBoxes[e.toId] : out.ucBoxes[e.toId];
      if (!fb || !tb) continue;
      const fc = { x: fb.x + fb.w / 2, y: fb.y + fb.h / 2 }, tc = { x: tb.x + tb.w / 2, y: tb.y + tb.h / 2 };
      const start = fk === "actor" ? ucRectClip(fc.x, fc.y, fb.w, fb.h, tc.x, tc.y) : ucEllipseClip(fc.x, fc.y, fb.w / 2, fb.h / 2, tc.x, tc.y);
      const end = tk === "actor" ? ucRectClip(tc.x, tc.y, tb.w, tb.h, fc.x, fc.y) : ucEllipseClip(tc.x, tc.y, tb.w / 2, tb.h / 2, fc.x, fc.y);
      let text = "";
      if (e.kind === "include" || e.kind === "extend") text = UC_STEREO[e.kind];
      else if (e.kind === "association") text = (e.label || "").trim();
      const mid = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
      let label = null;
      if (text) { const w = Math.ceil(textW(text, 11, "700")) + 12; const h = 16; label = { text, x: mid.x - w / 2, y: mid.y - h / 2, w, h }; }
      out.edgeGeo[e.id] = { pts: [start, end], label, kind: e.kind };
    }
    return out;
  }

  // ---- 防重叠（§17 同款语义 · 用例图独立求解器；被拖 / 新建的元素让位） ----
  function ucShapesFromLayout(lay) {
    const shapes = [];
    const u = ucOf();
    u.actors.forEach((a) => { const b = lay.actorBoxes[a.id]; if (b) shapes.push({ key: "actor:" + a.id, type: "actor", id: a.id, name: ucActorDisplay(a), x: b.x, y: b.y, w: b.w, h: b.h }); });
    u.boundaries.forEach((bd) => { const b = lay.boundaryBoxes[bd.id]; if (b) shapes.push({ key: "boundary:" + bd.id, type: "boundary", id: bd.id, name: ucBoundaryDisplay(bd), x: b.x, y: b.y, w: b.w, h: b.h }); });
    u.useCases.forEach((uc) => { const b = lay.ucBoxes[uc.id]; if (b) shapes.push({ key: "usecase:" + uc.id, type: "usecase", id: uc.id, ownerId: uc.boundaryId || null, name: ucUseCaseDisplay(uc), x: b.x, y: b.y, w: b.w, h: b.h }); });
    return shapes;
  }
  function ucConflictPairs(shapes) {
    const out = [];
    for (let i = 0; i < shapes.length; i += 1) for (let j = i + 1; j < shapes.length; j += 1) {
      const a = shapes[i], b = shapes[j];
      if (a.type === "boundary" && b.type === "usecase" && b.ownerId === a.id) continue;
      if (b.type === "boundary" && a.type === "usecase" && a.ownerId === b.id) continue;
      if (rectsConflict(a, b, UC_AVOID_GAP)) out.push([a, b]);
    }
    return out;
  }
  function ucRingOffsets(maxR) {
    // 8px 栅格 Chebyshev 环，由近到远（等距：先上后下、先左后右的确定性顺序）
    const list = [];
    for (let r = 1; r <= maxR; r += 1) {
      const ring = [];
      for (let dy = -r; dy <= r; dy += 1) for (let dx = -r; dx <= r; dx += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        ring.push({ dx: dx * UC_AVOID_STEP, dy: dy * UC_AVOID_STEP });
      }
      ring.sort((p, q) => (p.dy - q.dy) || (p.dx - q.dx));
      for (const o of ring) list.push(o);
    }
    return list;
  }
  let UC_RING_CACHE = null;
  function ucRelocateShape(shape, tagSet, opts) {
    // 在当前布局上寻找「该形状（或其边界）不参与任何冲突」的最近合法位置（8px 栅格；写回 layout 覆盖）
    // opts.noFallback（r2）：环上限内找不到合法空位时不走兜底、恢复原覆盖并返回 false（调用方继续尝试其它候选）
    const noFallback = !!(opts && opts.noFallback);
    const lay0 = computeUcLayout(); const sh0 = lay0.shift || { x: 0, y: 0 };
    const seed = { x: shape.x - sh0.x, y: shape.y - sh0.y };
    const kind = shape.type; // "actor" | "usecase"
    if (kind !== "actor" && kind !== "usecase") return false;
    const ownKey = kind + ":" + shape.id;
    const boundaryKey = kind === "usecase" ? (shape.ownerId ? "boundary:" + shape.ownerId : null) : null;
    const layLive = ucOf().layout;
    const prevOv = ((layLive && (kind === "actor" ? layLive.actors : layLive.useCases)) || {})[shape.id] || null;
    if (!UC_RING_CACHE) UC_RING_CACHE = ucRingOffsets(UC_AVOID_RINGS);
    const valid = () => {
      const lay = computeUcLayout(); const shapes = ucShapesFromLayout(lay);
      for (const [a, b] of ucConflictPairs(shapes)) {
        const keys = [a.key, b.key];
        if (keys.includes(ownKey) || (boundaryKey && keys.includes(boundaryKey))) return false;
      }
      return true;
    };
    let found = null;
    for (const off of UC_RING_CACHE) {
      const x = seed.x + off.dx, y = seed.y + off.dy;
      if (x < 0 || y < 0 || x > UC_CLAMP || y > UC_CLAMP) continue;
      ucSetOverride(kind, shape.id, x, y);
      if (valid()) { found = { x, y }; break; }
    }
    if (!found) {
      if (noFallback) { if (prevOv) ucSetOverride(kind, shape.id, prevOv.x, prevOv.y); else ucDeleteOverride(kind, shape.id); return false; }
      // 兜底：放到所有图形最右缘 + 16
      const lay = computeUcLayout(); let maxRight = 0;
      for (const arr of [lay.actorBoxes, lay.ucBoxes, lay.boundaryBoxes]) for (const id in arr) maxRight = Math.max(maxRight, arr[id].x + arr[id].w);
      const x = Math.min(UC_CLAMP, maxRight + 16), y = Math.max(0, seed.y);
      ucSetOverride(kind, shape.id, x, y); found = { x, y };
    } else {
      // 保持找到的位置（已在循环内写入）
    }
    void tagSet;
    return true;
  }
  function ucBoundaryMembers(bid) { return ucUseCases().filter((x) => x.boundaryId === bid); }
  function ucBoundaryRestBoxConflicts(memberId, bid, lay) {
    // r2（边界框–边界框冲突 · 预判）：把 memberId 从边界 bid 的内含用例里「拿掉」后，其余内含用例撑出的边界框
    // （并集 + 内边距 + 标题带）若仍与某个其它图形冲突 → 移动 memberId 不可能让该边界无冲突，跳过（免整环空搜）
    const b = ucBoundaryById(bid); if (!b) return true;
    const others = ucUseCases().filter((x) => x.boundaryId === bid && x.id !== memberId);
    if (!others.length) return false;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const o of others) { const p = lay.ucBoxes[o.id]; if (!p) continue; minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x + p.w); maxY = Math.max(maxY, p.y + p.h); }
    if (!isFinite(minX)) return false;
    const titleW = Math.ceil(textW(ucBoundaryDisplay(b), 12, "700")) + 32;
    const box = { x: minX - UC.BND_PAD, y: minY - UC.BND_TAB_H - UC.BND_PAD_TOP, w: Math.max(UC.BND_MIN_W, (maxX - minX) + 2 * UC.BND_PAD, titleW), h: Math.max(UC.BND_MIN_H, (maxY - minY) + UC.BND_TAB_H + UC.BND_PAD_TOP + UC.BND_PAD) };
    for (const s of ucShapesFromLayout(lay)) {
      if (s.type === "usecase" && s.ownerId === bid) continue;
      if (s.type === "boundary" && s.id === bid) continue;
      if (rectsConflict(box, s, UC_AVOID_GAP)) return true;
    }
    return false;
  }
  function ucShiftBoundaryRigid(members) {
    // r2 兜底（边界–边界冲突）：若移动任一单个内含用例都不能消除冲突（B 内其余成员本身仍压着对方），
    // 改为把该边界的全部内含用例按同一 8px 环偏移整体平移（各自写回覆盖），取第一个「边界与全部内含用例都不参与任何冲突」的偏移；
    // 环上限内找不到 → 恢复原覆盖并返回 false（调用方走最右缘兜底）。
    const ids = members.map((m) => m.id);
    if (!ids.length) return false;
    const lay0 = computeUcLayout(); const sh0 = lay0.shift || { x: 0, y: 0 };
    const seeds = ids.map((id) => { const b = lay0.ucBoxes[id]; return { id, x: b.x - sh0.x, y: b.y - sh0.y }; });
    const lv = ucOf().layout;
    const prev = ids.map((id) => { const rec = lv && lv.useCases && lv.useCases[id]; return rec ? { x: rec.x, y: rec.y } : null; });
    const restore = () => ids.forEach((id, i) => { if (prev[i]) ucSetOverride("usecase", id, prev[i].x, prev[i].y); else ucDeleteOverride("usecase", id); });
    const watch = new Set(["boundary:" + (members[0].boundaryId || "")].concat(ids.map((id) => "usecase:" + id)));
    if (!UC_RING_CACHE) UC_RING_CACHE = ucRingOffsets(UC_AVOID_RINGS);
    const valid = () => {
      const lay = computeUcLayout(); const shp = ucShapesFromLayout(lay);
      for (const [a, b] of ucConflictPairs(shp)) { if (watch.has(a.key) || watch.has(b.key)) return false; }
      return true;
    };
    for (const off of UC_RING_CACHE) {
      let ok = true;
      for (const s of seeds) { const x = s.x + off.dx, y = s.y + off.dy; if (x < 0 || y < 0 || x > UC_CLAMP || y > UC_CLAMP) { ok = false; break; } }
      if (!ok) continue;
      for (const s of seeds) ucSetOverride("usecase", s.id, s.x + off.dx, s.y + off.dy);
      if (valid()) return true;
    }
    restore();
    return false;
  }
  function ucYieldBoundaryConflict(a, b, shapes, lay, noteMoved) {
    // r2（§20.5.3 边界框–边界框冲突）：两系统边界框相互冲突 → 文档序靠后的边界让位。
    // 边界框没有手动覆盖、不能自己移动 → 让位落在「内含用例」上（写回 useCase.layout.useCases，边界框随成员重算）：
    //   ① 让位边界 B 内有含用例 → 取 B 内文档序最后一个用例；它若在环上限内无合法空位（如 B 内另有用例才压到对方）→ 按文档序逆序再试其余内含用例；
    //   ② B 为空边界 → 退到另一边界 A 内文档序最后一个用例（防御性：当前布局引擎下空边界恒排在上一图形右缘 +44，此分支不可达）；
    //   ③ 两边界都为空 → 不让位（返回 false；正常布局不可达），由调用方跳过该对、继续处理其余冲突。
    //   单个成员都让不动（其余成员本身仍压着对方）→ B 的全部内含用例按同一 8px 环偏移整体平移；仍不行 → 兜底最右缘 + 16。
    // 返回 true 表示已让位一次（调用方重新结算布局与冲突）。
    const bs = ucBoundaries();
    const ia = bs.findIndex((x) => x.id === a.id), ib = bs.findIndex((x) => x.id === b.id);
    const yielder = ia <= ib ? b : a; // 文档序靠后的边界让位（a 在 b 前 → b 让位）
    const other = yielder === b ? a : b;
    let members = ucBoundaryMembers(yielder.id).slice().reverse(); // 文档序最后一个优先
    if (!members.length) members = ucBoundaryMembers(other.id).slice().reverse(); // ② 空边界退到另一边界的内含用例
    if (!members.length) return false; // ③ 两边界都为空：不可达，保留现状
    const boundaryShapeOf = (bid) => shapes.find((s) => s.key === "boundary:" + bid) || null; // toast 报被让位的边界名
    for (const m of members) {
      const sh = shapes.find((s) => s.key === "usecase:" + m.id); if (!sh) continue;
      if (ucBoundaryRestBoxConflicts(m.id, m.boundaryId, lay)) continue;
      if (ucRelocateShape(sh, null, { noFallback: true })) { noteMoved(boundaryShapeOf(m.boundaryId) || sh); return true; }
    }
    // 单个成员都让不动 → 把该边界的全部内含用例整体按同一 8px 环偏移平移（写回各自覆盖；边界框随成员重算）
    const shiftBid = members[0].boundaryId || yielder.id;
    if (ucShiftBoundaryRigid(ucBoundaryMembers(shiftBid))) {
      noteMoved(boundaryShapeOf(shiftBid) || { key: "boundary:" + shiftBid, name: ucBoundaryDisplay(ucBoundaryById(shiftBid)) });
      return true;
    }
    // 环上限内所有候选都无合法空位 → 兜底（文档序最后一个内含用例放到全部图形最右缘 + 16，同 §17 兜底）
    const m0 = members[0]; const sh0 = shapes.find((s) => s.key === "usecase:" + m0.id);
    if (!sh0 || !ucRelocateShape(sh0, null)) return false;
    noteMoved(boundaryShapeOf(m0.boundaryId) || sh0);
    return true;
  }
  function ucLegalizeOverlaps(activeKeys) {
    const av = { count: 0, moved: [] };
    const u = ucOf(); if (!hasUcContent()) return av;
    const keys = (activeKeys || []).filter(Boolean);
    const noteMoved = (shape) => { av.count += 1; av.moved.push({ key: shape.key, name: shape.name }); };
    let guard = 0;
    for (const k of keys) {
      const kind = k.split(":")[0];
      if (kind !== "actor" && kind !== "usecase") continue;
      let guard2 = 0;
      while (guard2 < 12 && guard < UC_AVOID_MAX_MOVES) {
        guard2 += 1; guard += 1;
        const lay = computeUcLayout(); const shapes = ucShapesFromLayout(lay);
        const own = shapes.find((s) => s.key === k); if (!own) break;
        const bndKey = kind === "usecase" && own.ownerId ? "boundary:" + own.ownerId : null;
        const involved = ucConflictPairs(shapes).some(([a, b]) => [a.key, b.key].includes(k) || (bndKey && ([a.key, b.key].includes(bndKey))));
        if (!involved) break;
        if (!ucRelocateShape(own, null)) break;
        noteMoved(own);
      }
    }
    // 遗留冲突（非本次操作对象，如旧工程 / 手改数据）：按文档序靠后单元让位
    let guard3 = 0;
    while (guard3 < UC_AVOID_MAX_MOVES) {
      guard3 += 1;
      const lay = computeUcLayout(); const shapes = ucShapesFromLayout(lay);
      const conflicts = ucConflictPairs(shapes);
      if (!conflicts.length) break;
      // ① 边界框–边界框冲突优先：文档序靠后的边界让位（让位落在其内含用例上；空–空不可让位 → 跳过该对）
      const bb = conflicts.find(([x, y]) => x.type === "boundary" && y.type === "boundary");
      if (bb && ucYieldBoundaryConflict(bb[0], bb[1], shapes, lay, noteMoved)) continue;
      // ② 其余：边界 vs 非边界 → 非边界让位；非边界 vs 非边界 → 文档序靠后者让位
      let pick = null;
      for (const [a, b] of conflicts) {
        if (a.type === "boundary" && b.type === "boundary") continue; // 空–空边界对（不可达）：跳过，继续处理其余冲突
        if (a.type === "boundary") pick = b;
        else if (b.type === "boundary") pick = a;
        else pick = shapes.indexOf(b) >= shapes.indexOf(a) ? b : a;
        break;
      }
      if (!pick || (pick.type !== "actor" && pick.type !== "usecase")) break;
      if (!ucRelocateShape(pick, null)) break;
      noteMoved(pick);
    }
    void u;
    return av;
  }

  // ---- 渲染（预览） ----
  function ucTopRoundedPath(x, y, w, h, r) {
    return "M " + f1(x) + " " + f1(y + h) + " L " + f1(x) + " " + f1(y + r) + " Q " + f1(x) + " " + f1(y) + " " + f1(x + r) + " " + f1(y) + " L " + f1(x + w - r) + " " + f1(y) + " Q " + f1(x + w) + " " + f1(y) + " " + f1(x + w) + " " + f1(y + r) + " L " + f1(x + w) + " " + f1(y + h) + " Z";
  }
  function ucArrowPath(d, color) {
    // 开放箭头（include / extend）：尖端在 (x2,y2)，方向由 (x1,y1)→(x2,y2)
    const x1 = d.x1, y1 = d.y1, x2 = d.x2, y2 = d.y2;
    const ang = Math.atan2(y2 - y1, x2 - x1);
    const len = 10, spread = 0.42;
    const p1 = { x: x2 - len * Math.cos(ang - spread), y: y2 - len * Math.sin(ang - spread) };
    const p2 = { x: x2 - len * Math.cos(ang + spread), y: y2 - len * Math.sin(ang + spread) };
    return '<path class="uc-arrow" d="M ' + f1(p1.x) + " " + f1(p1.y) + " L " + f1(x2) + " " + f1(y2) + " L " + f1(p2.x) + " " + f1(p2.y) + '" fill="none" stroke="' + color + '" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>';
  }
  function ucHollowTriPath(d, color) {
    const x1 = d.x1, y1 = d.y1, x2 = d.x2, y2 = d.y2;
    const ang = Math.atan2(y2 - y1, x2 - x1);
    const len = 12, half = 5.5;
    const bx = x2 - len * Math.cos(ang), by = y2 - len * Math.sin(ang);
    const p1 = { x: bx + half * Math.sin(ang), y: by - half * Math.cos(ang) };
    const p2 = { x: bx - half * Math.sin(ang), y: by + half * Math.cos(ang) };
    return '<polygon class="uc-tri" points="' + f1(x2) + "," + f1(y2) + " " + f1(p1.x) + "," + f1(p1.y) + " " + f1(p2.x) + "," + f1(p2.y) + '" fill="#ffffff" stroke="' + color + '" stroke-width="1.5" stroke-linejoin="round"/>';
  }
  function ucEdgeSvg(e, g, selected) {
    const a = g.pts[0], b = g.pts[1];
    const color = selected ? UC_COLORS.accent : UC_COLORS.edge;
    const out = [];
    out.push('<g class="uc-edge-group' + (selected ? " is-selected" : "") + '" data-uc-edge="' + esc(e.id) + '" data-uc-kind="' + esc(e.kind) + '">');
    // 透明命中热区（14px 屏幕；低倍放大为世界单位）
    out.push('<line class="uc-edge-halo" x1="' + f1(a.x) + '" y1="' + f1(a.y) + '" x2="' + f1(b.x) + '" y2="' + f1(b.y) + '" stroke="transparent" stroke-width="' + f1(14 / (ui.zoom || 1)) + '" pointer-events="stroke"/>');
    const dash = e.kind === "include" || e.kind === "extend" ? ' stroke-dasharray="6 4"' : "";
    const sw = selected ? 2.4 : 1.5;
    // 端点处给箭头 / 三角让出线端（视觉更干净）：线画到端点多一点，箭头覆盖在上
    out.push('<line class="uc-edge-line" x1="' + f1(a.x) + '" y1="' + f1(a.y) + '" x2="' + f1(b.x) + '" y2="' + f1(b.y) + '" stroke="' + color + '" stroke-width="' + sw + '"' + dash + ' stroke-linecap="round"/>');
    if (e.kind === "include" || e.kind === "extend") out.push(ucArrowPath({ x1: a.x, y1: a.y, x2: b.x, y2: b.y }, color));
    else if (e.kind === "generalization") out.push(ucHollowTriPath({ x1: a.x, y1: a.y, x2: b.x, y2: b.y }, color));
    out.push("</g>");
    return out.join("");
  }
  function ucEdgeLabelSvg(e, g, selected) {
    if (!g.label) return "";
    const lg = g.label;
    const color = selected ? UC_COLORS.accent : UC_COLORS.label;
    // r2（D2）：标签片本身是关系命中区的一部分（data-uc-edge + pointer-events=all）——
    // 单击标签任意位置选中该关系；双击标签（用例间关系）打开类型选择器，不再穿透到下层 / 空白
    return '<g class="uc-edge-label-layer" data-uc-edge-label="' + esc(e.id) + '" data-uc-edge="' + esc(e.id) + '" pointer-events="all">' +
      '<rect class="uc-edge-label-bg" x="' + f1(lg.x) + '" y="' + f1(lg.y) + '" width="' + f1(lg.w) + '" height="' + f1(lg.h) + '" rx="3" fill="#ffffff" fill-opacity="0.94" pointer-events="all"/>' +
      '<text class="uc-edge-label' + (e.kind === "include" || e.kind === "extend" ? " is-stereo" : "") + '" x="' + f1(lg.x + lg.w / 2) + '" y="' + f1(lg.y + lg.h / 2 + 0.5) + '" text-anchor="middle" dominant-baseline="central" font-size="11" font-weight="700" fill="' + color + '">' + esc(lg.text) + "</text></g>";
  }
  function ucActorSvg(a, b, selected) {
    const cx = b.x + b.w / 2, top = b.y;
    const color = selected ? UC_COLORS.accent : UC_COLORS.actor;
    const name = ucActorDisplay(a);
    // 小人：头 r=6 + 躯干 + 手臂 + 双腿（图标高 42）
    const headCy = top + 7, headR = 6.5;
    const neck = headCy + headR;
    const hip = top + 27;
    const armY = top + 17;
    const legsEnd = top + 41;
    const out = [];
    out.push('<g class="uc-actor' + (selected ? " is-selected" : "") + '" data-uc-actor="' + esc(a.id) + '">');
    out.push('<rect class="uc-actor-bg" x="' + f1(b.x) + '" y="' + f1(b.y) + '" width="' + f1(b.w) + '" height="' + f1(b.h) + '" rx="6" fill="transparent"/>');
    out.push('<ellipse class="uc-actor-halo" cx="' + f1(cx) + '" cy="' + f1(top + 21) + '" rx="16" ry="23" fill="none" stroke="' + color + '" stroke-width="' + (selected ? 2 : 0) + '"/>');
    out.push('<circle cx="' + f1(cx) + '" cy="' + f1(headCy) + '" r="' + headR + '" fill="none" stroke="' + color + '" stroke-width="1.7"/>');
    out.push('<line x1="' + f1(cx) + '" y1="' + f1(neck) + '" x2="' + f1(cx) + '" y2="' + f1(hip) + '" stroke="' + color + '" stroke-width="1.7" stroke-linecap="round"/>');
    out.push('<line x1="' + f1(cx - 10) + '" y1="' + f1(armY) + '" x2="' + f1(cx + 10) + '" y2="' + f1(armY) + '" stroke="' + color + '" stroke-width="1.7" stroke-linecap="round"/>');
    out.push('<line x1="' + f1(cx) + '" y1="' + f1(hip) + '" x2="' + f1(cx - 8) + '" y2="' + f1(legsEnd) + '" stroke="' + color + '" stroke-width="1.7" stroke-linecap="round"/>');
    out.push('<line x1="' + f1(cx) + '" y1="' + f1(hip) + '" x2="' + f1(cx + 8) + '" y2="' + f1(legsEnd) + '" stroke="' + color + '" stroke-width="1.7" stroke-linecap="round"/>');
    out.push('<text class="uc-actor-name" x="' + f1(cx) + '" y="' + f1(b.y + b.h - 8) + '" text-anchor="middle" font-size="' + UC.ACTOR_FS + '" font-weight="' + (selected ? "700" : "600") + '" fill="' + (selected ? UC_COLORS.accent : UC_COLORS.actor) + '">' + esc(fitText(name, UC.ACTOR_FS, b.w - 4, "600")) + "</text>");
    out.push('<rect class="name-hit" data-uc-name-hit="actor:' + esc(a.id) + '" x="' + f1(b.x + 4) + '" y="' + f1(b.y + b.h - 22) + '" width="' + f1(b.w - 8) + '" height="18" rx="3" fill="transparent" pointer-events="all"/>');
    out.push("</g>");
    return out.join("");
  }
  function ucUseCaseSvg(u, b, selected) {
    const color = selected ? UC_COLORS.accent : UC_COLORS.stroke;
    const name = ucUseCaseDisplay(u);
    const out = [];
    out.push('<g class="uc-usecase' + (selected ? " is-selected" : "") + '" data-uc-usecase="' + esc(u.id) + '">');
    out.push('<ellipse class="uc-usecase-shape" cx="' + f1(b.x + b.w / 2) + '" cy="' + f1(b.y + b.h / 2) + '" rx="' + f1(b.w / 2) + '" ry="' + f1(b.h / 2) + '" fill="' + UC_COLORS.fill + '" stroke="' + color + '" stroke-width="' + (selected ? 2.4 : 1.5) + '"/>');
    out.push('<text class="uc-usecase-name" x="' + f1(b.x + b.w / 2) + '" y="' + f1(b.y + b.h / 2 + 0.5) + '" text-anchor="middle" dominant-baseline="central" font-size="' + UC.USECASE_FS + '" font-weight="' + (selected ? "700" : "600") + '" fill="#1f2328">' + esc(fitText(name, UC.USECASE_FS, b.w - 18, "600")) + "</text>");
    out.push('<ellipse class="name-hit" data-uc-name-hit="usecase:' + esc(u.id) + '" cx="' + f1(b.x + b.w / 2) + '" cy="' + f1(b.y + b.h / 2) + '" rx="' + f1(b.w / 2 - 2) + '" ry="' + f1(b.h / 2 - 2) + '" fill="transparent" pointer-events="all"/>');
    out.push("</g>");
    return out.join("");
  }
  function renderUcPreview() {
    layoutInfo = computeUcLayout();
    const info = layoutInfo;
    const svg = els.diagram;
    const empty = !hasUcContent();
    els.emptyState.hidden = !empty;
    svg.style.display = empty ? "none" : "block";
    updateZoomUi(empty);
    if (empty) { if (renameUi) closeRenameUi(); svg.innerHTML = ""; els.canvasCaption.textContent = "实时预览 · 用例图（与导出 .drawio 同布局）"; return; }
    svg.setAttribute("viewBox", "0 0 " + info.width + " " + info.height);
    svg.setAttribute("width", Math.round(info.width * ui.zoom));
    svg.setAttribute("height", Math.round(info.height * ui.zoom));
    svg.style.width = Math.round(info.width * ui.zoom) + "px";
    svg.style.height = Math.round(info.height * ui.zoom) + "px";
    const out = [];
    const zz = ui.zoom || 1;
    // 1) 系统边界（在底层）
    for (const bd of ucBoundaries()) {
      const b = info.boundaryBoxes[bd.id]; if (!b) continue;
      const on = ucSel && ucSel.type === "uc-boundary" && ucSel.id === bd.id;
      out.push('<g class="uc-boundary' + (on ? " is-selected" : "") + '" data-uc-boundary="' + esc(bd.id) + '">');
      out.push('<rect class="uc-bnd-box" x="' + f1(b.x) + '" y="' + f1(b.y) + '" width="' + f1(b.w) + '" height="' + f1(b.h) + '" rx="6" fill="rgba(255,255,255,0.6)" stroke="' + (on ? UC_COLORS.accent : UC_COLORS.bStroke) + '" stroke-width="' + (on ? 2.2 : 1.4) + '"/>');
      out.push('<path class="uc-bnd-head" d="' + ucTopRoundedPath(b.x + 1, b.y + 1, b.w - 2, UC.BND_TAB_H - 1, 5) + '" fill="' + UC_COLORS.bFill + '" stroke="' + UC_COLORS.bStroke + '" stroke-width="1.2"/>');
      out.push('<text class="uc-bnd-name" x="' + f1(b.x + 12) + '" y="' + f1(b.y + UC.BND_TAB_H / 2 + 0.5) + '" dominant-baseline="central" font-size="12" font-weight="700" fill="' + UC_COLORS.bText + '">' + esc(fitText(ucBoundaryDisplay(bd), 12, Math.max(20, b.w - 24), "700")) + "</text>");
      out.push('<rect class="name-hit" data-uc-name-hit="boundary:' + esc(bd.id) + '" x="' + f1(b.x) + '" y="' + f1(b.y) + '" width="' + f1(b.w) + '" height="' + UC.BND_TAB_H + '" rx="4" fill="transparent" pointer-events="all"/>');
      out.push("</g>");
    }
    // 2) 关系
    for (const e of ucEdges()) { const g = info.edgeGeo[e.id]; if (g) out.push(ucEdgeSvg(e, g, !!(ucSel && ucSel.type === "uc-edge" && ucSel.id === e.id))); }
    // 3) 参与者
    for (const a of ucActors()) { const b = info.actorBoxes[a.id]; if (b) out.push(ucActorSvg(a, b, !!(ucSel && ucSel.type === "uc-actor" && ucSel.id === a.id))); }
    // 4) 用例
    for (const x of ucUseCases()) { const b = info.ucBoxes[x.id]; if (b) out.push(ucUseCaseSvg(x, b, !!(ucSel && ucSel.type === "uc-usecase" && ucSel.id === x.id))); }
    // 4b) 关系标签层（画在用例之上，避免 «include» / «extend» / 关联标签被椭圆遮住）
    for (const e of ucEdges()) { const g = info.edgeGeo[e.id]; if (g) out.push(ucEdgeLabelSvg(e, g, !!(ucSel && ucSel.type === "uc-edge" && ucSel.id === e.id))); }
    // 5) 「＋」连线把手（参与者 / 用例右缘；屏幕恒定半径 ÷ zoom）
    out.push('<g class="uc-lnk-layer">');
    for (const a of ucActors()) {
      const b = info.actorBoxes[a.id]; if (!b) continue;
      const hx = b.x + b.w, hy = b.y + 21;
      const r = 8 / zz, hr = 12 / zz;
      out.push('<g class="uc-lnk-dot" data-uc-lnk-hit="actor:' + esc(a.id) + '"><circle cx="' + f1(hx) + '" cy="' + f1(hy) + '" r="' + f1(r) + '" fill="#ffffff" stroke="' + UC_COLORS.accent + '" stroke-width="' + f1(1.4 / zz) + '"/><line x1="' + f1(hx - r * 0.5) + '" y1="' + f1(hy) + '" x2="' + f1(hx + r * 0.5) + '" y2="' + f1(hy) + '" stroke="' + UC_COLORS.accent + '" stroke-width="' + f1(1.6 / zz) + '"/><line x1="' + f1(hx) + '" y1="' + f1(hy - r * 0.5) + '" x2="' + f1(hx) + '" y2="' + f1(hy + r * 0.5) + '" stroke="' + UC_COLORS.accent + '" stroke-width="' + f1(1.6 / zz) + '"/><circle class="uc-lnk-hit" cx="' + f1(hx) + '" cy="' + f1(hy) + '" r="' + f1(hr) + '" fill="transparent" style="cursor:crosshair"/></g>');
    }
    for (const x of ucUseCases()) {
      const b = info.ucBoxes[x.id]; if (!b) continue;
      const hx = b.x + b.w, hy = b.y + b.h / 2;
      const r = 8 / zz, hr = 12 / zz;
      out.push('<g class="uc-lnk-dot" data-uc-lnk-hit="usecase:' + esc(x.id) + '"><circle cx="' + f1(hx) + '" cy="' + f1(hy) + '" r="' + f1(r) + '" fill="#ffffff" stroke="' + UC_COLORS.accent + '" stroke-width="' + f1(1.4 / zz) + '"/><line x1="' + f1(hx - r * 0.5) + '" y1="' + f1(hy) + '" x2="' + f1(hx + r * 0.5) + '" y2="' + f1(hy) + '" stroke="' + UC_COLORS.accent + '" stroke-width="' + f1(1.6 / zz) + '"/><line x1="' + f1(hx) + '" y1="' + f1(hy - r * 0.5) + '" x2="' + f1(hx) + '" y2="' + f1(hy + r * 0.5) + '" stroke="' + UC_COLORS.accent + '" stroke-width="' + f1(1.6 / zz) + '"/><circle class="uc-lnk-hit" cx="' + f1(hx) + '" cy="' + f1(hy) + '" r="' + f1(hr) + '" fill="transparent" style="cursor:crosshair"/></g>');
    }
    out.push("</g>");
    // 6) 拖动落点提示 chip（拖动用例时）
    if (ucDrag && ucDrag.kind === "uc-move" && ucDrag.active && ucDrag.chip && ucDragPos) {
      const b = ucDrag.type === "actor" ? info.actorBoxes[ucDrag.id] : info.ucBoxes[ucDrag.id];
      if (b) {
        const c = ucDrag.chip;
        const cw = Math.ceil(textW(c.label, 11.5, "600")) + 18, ch = 22;
        const cx = b.x + b.w / 2 - cw / 2, cy = b.y - 30;
        const bg = c.cls === "in" ? "#2563eb" : c.cls === "out" ? "#b45309" : "#475569";
        out.push('<g class="uc-drop-chip" data-uc-chip="' + esc(c.cls) + '"><rect x="' + f1(cx) + '" y="' + f1(cy) + '" width="' + f1(cw) + '" height="' + ch + '" rx="6" fill="' + bg + '" fill-opacity="0.94"/><text x="' + f1(cx + cw / 2) + '" y="' + f1(cy + ch / 2 + 0.5) + '" text-anchor="middle" dominant-baseline="central" font-size="11.5" font-weight="600" fill="#ffffff">' + esc(c.label) + "</text></g>");
      }
    }
    svg.innerHTML = out.join("");
    els.canvasCaption.textContent = "实时预览 · 用例图（与导出 .drawio 同布局 · " + info.width + "×" + info.height + "）";
    if (renameUi) positionRenameInput();
    if (ucDrag && ucDrag.kind === "uc-link" && ucDrag.ghost) ucDrawGhost();
  }

  // ---- 左栏「类图 / 用例图」分类树 ----
  function ucCatCountText() { if (activeView === "class") return pkgs().length + " 包 · " + nodes().filter((n) => n.kind === "class").length + " 类 · " + nodes().filter((n) => n.kind === "interface").length + " 接口"; const u = ucOf(); return u.actors.length + " 参与者 · " + u.useCases.length + " 用例 · " + u.boundaries.length + " 边界"; }
  function ucTreeRows(out) {
    const u = ucOf();
    const arrow = (key, collapsible, collapsed) => collapsible ? '<span class="t-arrow' + (collapsed ? " is-collapsed" : "") + '" data-tree-toggle="' + esc(key) + '" title="' + (collapsed ? "展开" : "折叠") + '" aria-hidden="true"></span>' : '<span class="t-arrow is-leaf" aria-hidden="true"></span>';
    const onUcSel = (type, id) => !!(ucSel && ucSel.type === type && ucSel.id === id);
    // ① 系统边界（含其下用例）
    for (const bd of u.boundaries) {
      const key = "sb:" + bd.id; const kids = u.useCases.filter((x) => x.boundaryId === bd.id);
      const hasKids = kids.length > 0; const collapsed = hasKids && treeUi.collapsed.has(key);
      const on = onUcSel("uc-boundary", bd.id);
      out.push('<div class="t-uc-row t-uc-boundary' + (on ? " on" : "") + '" role="treeitem" tabindex="0" aria-level="2"' + (hasKids ? ' aria-expanded="' + (collapsed ? "false" : "true") + '"' : "") + ' data-uc-sel="boundary:' + esc(bd.id) + '" data-tree-row="' + esc(key) + '" style="padding-left:34px">' +
        arrow(key, hasKids, collapsed) + '<span class="t-uc-ico" aria-hidden="true"><svg viewBox="0 0 18 18" width="16" height="16"><rect x="1.5" y="3" width="15" height="12" rx="2" fill="var(--pkg-tab)" stroke="var(--pkg-line)" stroke-width="1.3"/><rect x="1.5" y="3" width="15" height="4.4" rx="2" fill="var(--pkg-tab)" stroke="var(--pkg-line)" stroke-width="1.2"/></svg></span>' +
        '<span class="t-name">' + esc(ucBoundaryDisplay(bd)) + '</span><span class="t-sub">边界</span></div>');
      if (!collapsed) for (const x of kids) out.push(ucUseCaseRow(x, 3));
    }
    // ② 参与者分组
    if (u.actors.length) {
      const gCollapsed = treeUi.collapsed.has(UC_GROUP_ACTORS);
      out.push('<div class="t-uc-group' + (gCollapsed ? " is-collapsed" : "") + '" role="treeitem" tabindex="0" aria-level="2" aria-expanded="' + (gCollapsed ? "false" : "true") + '" data-tree-group="' + esc(UC_GROUP_ACTORS) + '" style="padding-left:34px">' +
        arrow(UC_GROUP_ACTORS, true, gCollapsed) + '<span class="t-uc-group-text">参与者</span></div>');
      if (!gCollapsed) for (const a of u.actors) {
        const on = onUcSel("uc-actor", a.id);
        out.push('<div class="t-uc-row' + (on ? " on" : "") + '" role="treeitem" tabindex="0" aria-level="3" data-uc-sel="actor:' + esc(a.id) + '" style="padding-left:48px">' +
          '<span class="t-arrow is-leaf" aria-hidden="true"></span><span class="t-uc-ico" aria-hidden="true"><svg viewBox="0 0 18 18" width="16" height="16"><circle cx="9" cy="4.2" r="2.6" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M9 6.8v5M4.5 9h9M9 11.8 5.8 16M9 11.8 12.2 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg></span>' +
          '<span class="t-name">' + esc(ucActorDisplay(a)) + '</span></div>');
      }
    }
    // ③ 未归属分组（仅有未归属用例时）
    const un = u.useCases.filter((x) => !x.boundaryId);
    if (un.length) {
      const gCollapsed = treeUi.collapsed.has(UC_GROUP_UNASSIGNED);
      out.push('<div class="t-uc-group' + (gCollapsed ? " is-collapsed" : "") + '" role="treeitem" tabindex="0" aria-level="2" aria-expanded="' + (gCollapsed ? "false" : "true") + '" data-tree-group="' + esc(UC_GROUP_UNASSIGNED) + '" style="padding-left:34px">' +
        arrow(UC_GROUP_UNASSIGNED, true, gCollapsed) + '<span class="t-uc-group-text">未归属</span></div>');
      if (!gCollapsed) for (const x of un) out.push(ucUseCaseRow(x, 3));
    }
  }
  function ucUseCaseRow(x, level) {
    const on = !!(ucSel && ucSel.type === "uc-usecase" && ucSel.id === x.id);
    return '<div class="t-uc-row' + (on ? " on" : "") + '" role="treeitem" tabindex="0" aria-level="' + level + '" data-uc-sel="usecase:' + esc(x.id) + '" style="padding-left:' + (6 + level * 14) + 'px">' +
      '<span class="t-arrow is-leaf" aria-hidden="true"></span><span class="t-uc-ico" aria-hidden="true"><svg viewBox="0 0 18 18" width="16" height="16"><ellipse cx="9" cy="9" rx="7" ry="4.6" fill="var(--class-fill)" stroke="var(--class-stroke)" stroke-width="1.3"/></svg></span>' +
      '<span class="t-name">' + esc(ucUseCaseDisplay(x)) + '</span></div>';
  }

  // ---- 右栏表单（用例图） ----
  function ucRelChips(curKind, curId) {
    const rels = ucEdges().filter((e) => e.fromId === curId || e.toId === curId);
    return rels.map((e) => {
      const isFrom = e.fromId === curId;
      const other = isFrom ? e.toId : e.fromId;
      const arrow = isFrom ? "→" : "←";
      return '<button class="rel-chip" type="button" data-uc-sel="uc-edge:' + esc(e.id) + '"><b>' + UC_EDGE_DEFS[e.kind].short + "</b> " + arrow + " " + esc(ucNodeDisplay(other)) + "</button>";
    }).join("");
  }
  function ucRelBoxHtml(node, kind) {
    const curId = node.id;
    const others = [...ucActors().filter((a) => a.id !== curId).map((a) => ({ id: a.id, kind: "actor", name: ucActorDisplay(a) })), ...ucUseCases().filter((x) => x.id !== curId).map((x) => ({ id: x.id, kind: "usecase", name: ucUseCaseDisplay(x) }))];
    const kinds = UC_EDGE_ORDER.filter((k) => (kind === "actor" ? (k === "association" || k === "generalization") : true));
    const kindOpts = kinds.map((k) => '<option value="' + k + '"' + (k === (kind === "actor" ? "association" : "include") ? " selected" : "") + ">" + esc(UC_EDGE_DEFS[k].label) + "</option>").join("");
    const targetOpts = others.length ? others.map((o) => '<option value="' + esc(o.id) + '">' + esc((o.kind === "actor" ? "参与者" : "用例") + " · " + o.name) + "</option>").join("") : '<option value="">（没有其他参与者 / 用例）</option>';
    return '<div class="iextra" style="border:1px solid var(--line);border-radius:6px;margin-top:6px">' +
      '<div class="row"><label>类型</label><select data-role="uc-newrel-kind">' + kindOpts + "</select></div>" +
      '<div class="row"><label>目标</label><select data-role="uc-newrel-target">' + targetOpts + "</select></div>" +
      '<div class="row" style="justify-content:flex-end"><button class="btn sm" type="button" data-act="uc-cancel-relbox">取消</button><button class="btn sm primary" type="button" data-act="uc-add-rel-confirm"' + (others.length ? "" : " disabled") + ">添加关系</button></div>" +
      '<span class="fhint">参与者侧：关联（参与者 → 用例）、泛化（参与者 / 用例 → 同类型）；用例侧：包含 / 扩展（用例 → 用例）、泛化（用例 → 用例）。也可以直接在预览里从元素右缘 ＋ 把手拖到目标。</span>' +
      "</div>";
  }
  function ucModelFormHtml() {
    const u = ucOf();
    return '<div class="form-empty"><div class="fe-ico" aria-hidden="true">◧</div><p>在左侧或预览里选中一个<b>参与者 / 用例 / 系统边界 / 关系</b>，即可编辑它的属性。</p></div>' +
      '<div class="fbody">' +
      '<div class="fsec-title">工程信息</div>' +
      '<label class="fld"><span class="flabel">工程名称（也是导出文件名）</span><input class="finput" data-bind="model.name" value="' + escAttr(model.name) + '" maxlength="60" placeholder="未命名工程" autocomplete="off"><div class="ferr" id="name-err"' + ((model.name || "").trim() ? " hidden" : "") + '>工程名称不能为空</div></label>' +
      '<div class="fstat">' + u.actors.length + " 个参与者 · " + u.useCases.length + " 个用例 · " + u.boundaries.length + " 个系统边界 · " + u.relations.length + " 条关系</div>" +
      '<div class="ffoot"><button class="btn sm" type="button" data-act="sample">加载示例模型</button><button class="btn sm danger" type="button" data-act="clear-model">清空模型</button></div>' +
      '<span class="fhint">当前正在编辑「用例图」视图；类图内容请切到顶栏「类图」查看。</span>' +
      "</div>";
  }
  function ucActorFormHtml(a) {
    const rels = ucEdges().filter((e) => e.fromId === a.id || e.toId === a.id);
    return '<div class="fhead"><div class="fkind"><span class="pill uc-actor">参与者</span> actor</div><div class="ftitle">' + esc(ucActorDisplay(a)) + "</div></div>" +
      '<div class="fbody">' +
      '<label class="fld"><span class="flabel">名称 *</span><input class="finput" data-bind="uc.name" value="' + escAttr(a.name) + '" maxlength="40" placeholder="如：顾客" autocomplete="off"><div class="ferr" id="name-err"' + ((a.name || "").trim() ? " hidden" : "") + '>名称不能为空</div></label>' +
      '<div class="fsec-title">关系 <span class="cnt">' + rels.length + "</span></div>" +
      '<div class="rel-list">' + (ucRelChips("actor", a.id) || '<span class="fhint">暂无关系</span>') + "</div>" +
      '<button class="btn sm" type="button" data-act="uc-toggle-relbox" style="margin-top:4px">＋ 新建关系</button>' +
      (ucUi.relBox ? ucRelBoxHtml(a, "actor") : "") +
      '<div class="ffoot"><button class="btn sm" type="button" data-act="uc-dup-actor">复制</button><span class="grow"></span><button class="btn sm danger" type="button" data-act="uc-del-actor">删除参与者</button></div>' +
      "</div>";
  }
  function ucUseCaseFormHtml(x) {
    const rels = ucEdges().filter((e) => e.fromId === x.id || e.toId === x.id);
    const opts = ['<option value=""' + (!x.boundaryId ? " selected" : "") + ">（未归属）</option>"].concat(ucBoundaries().map((b) => '<option value="' + esc(b.id) + '"' + (x.boundaryId === b.id ? " selected" : "") + ">" + esc(ucBoundaryDisplay(b)) + "</option>")).join("");
    return '<div class="fhead"><div class="fkind"><span class="pill uc-usecase">用例</span> use case</div><div class="ftitle">' + esc(ucUseCaseDisplay(x)) + "</div></div>" +
      '<div class="fbody">' +
      '<label class="fld"><span class="flabel">名称 *</span><input class="finput" data-bind="uc.name" value="' + escAttr(x.name) + '" maxlength="40" placeholder="如：下单" autocomplete="off"><div class="ferr" id="name-err"' + ((x.name || "").trim() ? " hidden" : "") + '>名称不能为空</div></label>' +
      '<label class="fld"><span class="flabel">所属系统边界</span><select class="fselect" data-bind-change="uc.boundaryId">' + opts + "</select></label>" +
      '<div class="fsec-title">关系 <span class="cnt">' + rels.length + "</span></div>" +
      '<div class="rel-list">' + (ucRelChips("usecase", x.id) || '<span class="fhint">暂无关系</span>') + "</div>" +
      '<button class="btn sm" type="button" data-act="uc-toggle-relbox" style="margin-top:4px">＋ 新建关系</button>' +
      (ucUi.relBox ? ucRelBoxHtml(x, "usecase") : "") +
      '<div class="ffoot"><button class="btn sm" type="button" data-act="uc-dup-usecase">复制</button><span class="grow"></span><button class="btn sm danger" type="button" data-act="uc-del-usecase">删除用例</button></div>' +
      "</div>";
  }
  function ucBoundaryFormHtml(b) {
    const n = ucUseCases().filter((x) => x.boundaryId === b.id).length;
    return '<div class="fhead"><div class="fkind"><span class="pill uc-boundary">系统边界</span> boundary</div><div class="ftitle">' + esc(ucBoundaryDisplay(b)) + "</div></div>" +
      '<div class="fbody">' +
      '<label class="fld"><span class="flabel">名称 *</span><input class="finput" data-bind="uc.name" value="' + escAttr(b.name) + '" maxlength="40" placeholder="如：电商订单系统" autocomplete="off"><div class="ferr" id="name-err"' + ((b.name || "").trim() ? " hidden" : "") + '>名称不能为空</div></label>' +
      '<div class="fstat">包含 ' + n + " 个用例；边界框随内含用例自动定界（不单独拖动 / 改大小）</div>" +
      '<div class="fsec-title">在此边界中新建</div>' +
      '<div style="display:flex;gap:6px;margin-bottom:4px"><button class="btn sm" type="button" data-act="uc-add-usecase-here">＋ 用例</button></div>' +
      '<div class="ffoot"><button class="btn sm danger" type="button" data-act="uc-del-boundary">删除系统边界</button></div>' +
      "</div>";
  }
  function ucEdgeFormHtml(e) {
    const fk = ucNodeKind(e.fromId), tk = ucNodeKind(e.toId);
    if (!fk || !tk) return "";
    const def = UC_EDGE_DEFS[e.kind] || UC_EDGE_DEFS.association;
    const kinds = ucKindsFor(fk, tk);
    const kindOpts = kinds.map((k) => '<option value="' + k + '"' + (k === e.kind ? " selected" : "") + ">" + esc(UC_EDGE_DEFS[k].label) + "</option>").join("");
    const nodes = [...ucActors().map((a) => ({ id: a.id, kind: "actor", name: ucActorDisplay(a) })), ...ucUseCases().map((x) => ({ id: x.id, kind: "usecase", name: ucUseCaseDisplay(x) }))];
    const nodeOpts = (cur) => nodes.map((o) => '<option value="' + esc(o.id) + '"' + (o.id === cur ? " selected" : "") + ">" + esc((o.kind === "actor" ? "参与者" : "用例") + " · " + o.name) + "</option>").join("");
    const glyph = e.kind === "generalization" ? "──▷" : e.kind === "association" ? "──" : "- - ▷";
    const labelField = e.kind === "association"
      ? '<label class="fld"><span class="flabel">标签（可选）</span><input class="finput" data-bind="uc.label" value="' + escAttr(e.label || "") + '" maxlength="40" placeholder="如：下单" autocomplete="off"></label>'
      : '<div class="fstat">' + (e.kind === "include" || e.kind === "extend" ? "中点固定标注 " + UC_STEREO[e.kind] + "（不可改）" : "泛化关系不显示标签") + "</div>";
    return '<div class="fhead"><div class="fkind"><span class="pill rel">关系</span> ' + esc(def.short) + '</div><div class="ftitle">' + esc(ucNodeDisplay(e.fromId)) + " " + glyph + " " + esc(ucNodeDisplay(e.toId)) + "</div></div>" +
      '<div class="fbody">' +
      '<label class="fld"><span class="flabel">关系类型</span><select class="fselect" data-bind-change="uc.kind">' + kindOpts + "</select></label>" +
      '<label class="fld"><span class="flabel">起点（源）</span><select class="fselect" data-bind-change="uc.from">' + nodeOpts(e.fromId) + "</select></label>" +
      '<label class="fld"><span class="flabel">终点（目标）</span><select class="fselect" data-bind-change="uc.to">' + nodeOpts(e.toId) + "</select></label>" +
      labelField +
      (ucEdges().filter((x) => x.id !== e.id).length ? '<span class="fhint">双击用例到用例的连线可快速切换类型（包含 / 扩展 / 泛化）。</span>' : "") +
      '<div class="fstat">' + esc(def.desc) + "</div>" +
      '<div class="ffoot"><button class="btn sm danger" type="button" data-act="uc-del-edge">删除关系</button></div>' +
      "</div>";
  }
  function renderUcForm() {
    if (!ucSel) { els.form.innerHTML = ucModelFormHtml(); return; }
    if (ucSel.type === "uc-actor") { const a = ucActorById(ucSel.id); if (!a) { ucSel = null; renderUcForm(); return; } els.form.innerHTML = ucActorFormHtml(a); return; }
    if (ucSel.type === "uc-usecase") { const x = ucUseCaseById(ucSel.id); if (!x) { ucSel = null; renderUcForm(); return; } els.form.innerHTML = ucUseCaseFormHtml(x); return; }
    if (ucSel.type === "uc-boundary") { const b = ucBoundaryById(ucSel.id); if (!b) { ucSel = null; renderUcForm(); return; } els.form.innerHTML = ucBoundaryFormHtml(b); return; }
    if (ucSel.type === "uc-edge") { const e = ucEdgeById(ucSel.id); if (!e) { ucSel = null; renderUcForm(); return; } els.form.innerHTML = ucEdgeFormHtml(e); return; }
  }
  function focusUcNameField() {
    const inp = els.form.querySelector('[data-bind="uc.name"]');
    if (inp) { inp.focus(); try { inp.select(); } catch (e) { /* ignore */ } }
  }

  // ---- 用例图编辑操作 ----
  function ucContextBoundaryId() {
    if (ucSel && ucSel.type === "uc-boundary") return ucSel.id;
    if (ucSel && ucSel.type === "uc-usecase") { const x = ucUseCaseById(ucSel.id); return x ? x.boundaryId || null : null; }
    return null;
  }
  function firstFreeUcSpot(w, h) {
    // 简单：在当前内容下方找落点（新建参与者 / 用例用）；随后 legalize 精调
    const info = layoutInfo && activeView === "usecase" ? layoutInfo : null;
    if (!info) return { x: UC.MARGIN, y: UC.MARGIN };
    let maxBottom = 0; for (const arr of [info.actorBoxes, info.ucBoxes, info.boundaryBoxes]) for (const id in arr) maxBottom = Math.max(maxBottom, arr[id].y + arr[id].h);
    const sh = info.shift || { x: 0, y: 0 };
    return { x: Math.max(0, UC.MARGIN), y: Math.max(UC.MARGIN, Math.round(maxBottom + UC.UN_GAP - sh.y)) };
  }
  function addUcActor(name) {
    const a = { id: uid("ac"), name: name || "新参与者" };
    ucActors().push(a);
    const spot = firstFreeUcSpot(UC.ACTOR_W_MIN, UC.ACTOR_H);
    ucSetOverride("actor", a.id, spot.x, spot.y);
    ucLegalizeOverlaps(["actor:" + a.id]);
    selectUc({ type: "uc-actor", id: a.id });
    save(); focusUcNameField();
    return a;
  }
  function addUcUseCase(boundaryId, name, at) {
    const x = { id: uid("uc"), name: name || "新用例", boundaryId: boundaryId || null };
    ucUseCases().push(x);
    const b = ucUseCaseBoxOf(x);
    let spot;
    if (at) spot = { x: Math.max(0, Math.round(at.x - b.w / 2)), y: Math.max(0, Math.round(at.y - b.h / 2)) };
    else if (boundaryId && layoutInfo && layoutInfo.boundaryBoxes && layoutInfo.boundaryBoxes[boundaryId]) {
      const bb = layoutInfo.boundaryBoxes[boundaryId]; const sh = layoutInfo.shift || { x: 0, y: 0 };
      spot = { x: Math.max(0, Math.round(bb.x - sh.x + UC.BND_PAD)), y: Math.max(0, Math.round(bb.y - sh.y + bb.h - UC.BND_PAD - b.h)) };
    } else spot = firstFreeUcSpot(b.w, b.h);
    ucSetOverride("usecase", x.id, spot.x, spot.y);
    ucLegalizeOverlaps(["usecase:" + x.id]);
    selectUc({ type: "uc-usecase", id: x.id });
    save(); focusUcNameField();
    return x;
  }
  function addUcBoundary(name) {
    const b = { id: uid("sb"), name: name || "新系统边界" };
    ucBoundaries().push(b);
    selectUc({ type: "uc-boundary", id: b.id });
    save(); focusUcNameField();
    return b;
  }
  function deleteUcActor(id) {
    const a = ucActorById(id); if (!a) return;
    model.useCase.relations = ucEdges().filter((e) => e.fromId !== id && e.toId !== id);
    model.useCase.actors = ucActors().filter((x) => x.id !== id);
    ucDeleteOverride("actor", id);
    if (ucSel && ucSel.id === id) ucSel = null;
  }
  function deleteUcUseCase(id) {
    const x = ucUseCaseById(id); if (!x) return;
    model.useCase.relations = ucEdges().filter((e) => e.fromId !== id && e.toId !== id);
    model.useCase.useCases = ucUseCases().filter((y) => y.id !== id);
    ucDeleteOverride("usecase", id);
    if (ucSel && ucSel.id === id) ucSel = null;
  }
  function deleteUcBoundary(id) {
    const b = ucBoundaryById(id); if (!b) return;
    for (const x of ucUseCases()) if (x.boundaryId === id) x.boundaryId = null;
    model.useCase.boundaries = ucBoundaries().filter((y) => y.id !== id);
    if (ucSel && ucSel.id === id) ucSel = null;
  }
  function confirmDeleteUcActor(a) {
    const nRel = ucEdges().filter((e) => e.fromId === a.id || e.toId === a.id).length;
    askConfirm("删除参与者", "<p>删除参与者「" + esc(ucActorDisplay(a)) + "」？</p>" + (nRel ? "<p style=\"color:var(--ink-2)\">与它相连的 " + nRel + " 条关系将一并删除。</p>" : ""), () => { deleteUcActor(a.id); refreshAll(); save(); showToast("已删除参与者"); });
  }
  function confirmDeleteUcUseCase(x) {
    const nRel = ucEdges().filter((e) => e.fromId === x.id || e.toId === x.id).length;
    askConfirm("删除用例", "<p>删除用例「" + esc(ucUseCaseDisplay(x)) + "」？</p>" + (nRel ? "<p style=\"color:var(--ink-2)\">与它相连的 " + nRel + " 条关系将一并删除。</p>" : ""), () => { deleteUcUseCase(x.id); refreshAll(); save(); showToast("已删除用例"); });
  }
  function confirmDeleteUcBoundary(b) {
    const n = ucUseCases().filter((x) => x.boundaryId === b.id).length;
    askConfirm("删除系统边界", "<p>删除系统边界「" + esc(ucBoundaryDisplay(b)) + "」？</p>" + (n ? "<p style=\"color:var(--ink-2)\">边界内的 " + n + " 个用例不会删除，将变为未归属。</p>" : ""), () => { deleteUcBoundary(b.id); refreshAll(); save(); showToast("已删除系统边界"); });
  }
  function confirmDeleteUcEdge(e) {
    const def = UC_EDGE_DEFS[e.kind] || UC_EDGE_DEFS.association;
    askConfirm("删除关系", "<p>删除这条「" + esc(def.short) + "」关系（" + esc(ucNodeDisplay(e.fromId)) + " → " + esc(ucNodeDisplay(e.toId)) + "）？</p>", () => { model.useCase.relations = ucEdges().filter((x) => x.id !== e.id); if (ucSel && ucSel.id === e.id) ucSel = null; refreshAll(); save(); showToast("已删除关系"); });
  }
  function requestDeleteUcSelected() {
    if (!ucSel) return false;
    if (ucSel.type === "uc-actor") { const a = ucActorById(ucSel.id); if (!a) return false; confirmDeleteUcActor(a); return true; }
    if (ucSel.type === "uc-usecase") { const x = ucUseCaseById(ucSel.id); if (!x) return false; confirmDeleteUcUseCase(x); return true; }
    if (ucSel.type === "uc-boundary") { const b = ucBoundaryById(ucSel.id); if (!b) return false; confirmDeleteUcBoundary(b); return true; }
    if (ucSel.type === "uc-edge") { const e = ucEdgeById(ucSel.id); if (!e) return false; confirmDeleteUcEdge(e); return true; }
    return false;
  }
  function resetUcLayout() {
    if (!hasUcManualLayout()) return;
    delete model.useCase.layout;
    save(); refreshAll();
    showToast("已重置为自动布局");
  }
  function ucItemByType(type, id) {
    if (type === "uc-actor") return ucActorById(id);
    if (type === "uc-usecase") return ucUseCaseById(id);
    if (type === "uc-boundary") return ucBoundaryById(id);
    return null;
  }

  // ---- 双击空白新建菜单（用例图） ----
  function openUcCreateMenu(clientX, clientY, vx, vy, boundaryId) {
    createMenu = { view: "usecase", clientX, clientY, vx, vy, boundaryId: boundaryId || null };
    const menu = $("create-menu"); if (!menu) return;
    const targetLabel = boundaryId ? "在「" + esc(ucBoundaryDisplay(ucBoundaryById(boundaryId))) + "」边界内新建" : "边界外（未归属）新建";
    const items = [{ kind: "uc-actor", label: "参与者", ico: "A" }, { kind: "uc-usecase", label: "用例", ico: "U" }, { kind: "uc-boundary", label: "边界", ico: "B" }];
    menu.innerHTML = '<div class="create-target">' + targetLabel + "</div>" +
      items.map((it) => '<button class="create-item" type="button" role="menuitem" data-create="' + it.kind + '"><span class="create-ico ' + it.kind + '">' + it.ico + '</span><span class="create-label">' + it.label + "</span></button>").join("");
    menu.hidden = false;
    const mw = menu.offsetWidth || 168, mh = menu.offsetHeight || 156;
    menu.style.left = Math.min(Math.max(6, clientX + 2), Math.max(6, window.innerWidth - mw - 6)) + "px";
    menu.style.top = Math.min(Math.max(6, clientY + 2), Math.max(6, window.innerHeight - mh - 6)) + "px";
    const first = menu.querySelector(".create-item"); if (first) first.focus();
  }
  function createUcAt(kind) {
    const cm = createMenu; if (!cm) return;
    const vx = cm.vx, vy = cm.vy, bctx = cm.boundaryId || null;
    closeCreateMenu();
    if (kind === "uc-actor") { addUcActor("新参与者"); showToast("已新建参与者"); return; }
    if (kind === "uc-usecase") { const sh = (layoutInfo && layoutInfo.shift) || { x: 0, y: 0 }; addUcUseCase(bctx, "新用例", { x: vx - sh.x, y: vy - sh.y }); showToast(bctx ? "已新建用例（归入「" + ucBoundaryDisplay(ucBoundaryById(bctx)) + "」边界）" : "已新建用例"); return; }
    if (kind === "uc-boundary") { addUcBoundary("新系统边界"); showToast("已新建系统边界"); return; }
  }
  function ucBoundaryAtPoint(v) {
    if (!layoutInfo || activeView !== "usecase") return null;
    const boxes = layoutInfo.boundaryBoxes || {};
    for (const b of ucBoundaries()) { const bx = boxes[b.id]; if (!bx) continue; if (v.x >= bx.x && v.x <= bx.x + bx.w && v.y >= bx.y && v.y <= bx.y + bx.h) return b.id; }
    return null;
  }
  function ucBoundaryAtPointInBoxes(boxes, v) {
    for (const b of ucBoundaries()) { const bx = boxes[b.id]; if (!bx) continue; if (v.x >= bx.x && v.x <= bx.x + bx.w && v.y >= bx.y && v.y <= bx.y + bx.h) return b.id; }
    return null;
  }
  function openUcCreateMenuAt(e) {
    let v;
    const empty = !hasUcContent();
    if (empty || !layoutInfo || els.diagram.style.display === "none") {
      const r = els.canvasScroll.getBoundingClientRect();
      v = { x: Math.max(UC.MARGIN, e.clientX - r.left + els.canvasScroll.scrollLeft - 14), y: Math.max(UC.MARGIN, e.clientY - r.top + els.canvasScroll.scrollTop - 14) };
    } else v = clientToView(e.clientX, e.clientY);
    const bid = empty ? null : ucBoundaryAtPoint(v);
    openUcCreateMenu(e.clientX, e.clientY, v.x, v.y, bid);
  }

  // ---- 用例图指针交互（选中 / 拖动 / ＋ 把手连线 / 双击判定） ----
  function addUcDragListeners() { window.addEventListener("pointermove", ucOnMove); window.addEventListener("pointerup", ucOnUp); window.addEventListener("pointercancel", ucOnCancel); }
  function endUcDragListeners() { window.removeEventListener("pointermove", ucOnMove); window.removeEventListener("pointerup", ucOnUp); window.removeEventListener("pointercancel", ucOnCancel); }
  function ucRemoveGhost() { const g = els.diagram && els.diagram.querySelector("#uc-ghost-line"); if (g) g.remove(); }
  function ucDrawGhost() {
    const d = ucDrag; if (!d || d.kind !== "uc-link" || !layoutInfo) return;
    let g = els.diagram.querySelector("#uc-ghost-line");
    if (!g) {
      const ns = "http://www.w3.org/2000/svg"; g = document.createElementNS(ns, "line"); g.setAttribute("id", "uc-ghost-line"); g.setAttribute("pointer-events", "none"); g.setAttribute("stroke-width", "2"); g.setAttribute("stroke-dasharray", "5 4"); els.diagram.appendChild(g);
    }
    const sb = d.srcKind === "actor" ? layoutInfo.actorBoxes[d.sourceId] : layoutInfo.ucBoxes[d.sourceId];
    if (sb) { g.setAttribute("x1", sb.x + sb.w); g.setAttribute("y1", d.srcKind === "actor" ? sb.y + 21 : sb.y + sb.h / 2); }
    g.setAttribute("x2", d.cur ? d.cur.x : 0); g.setAttribute("y2", d.cur ? d.cur.y : 0);
    g.setAttribute("stroke", d.valid === false ? UC_COLORS.bad : UC_COLORS.accent);
  }
  function ucLinkCandidate(srcKind, sourceId, tk, targetId) {
    // 返回默认建立的关系 { ok, kind, fromId, toId, reason }
    if (!tk || !targetId) return { ok: false, reason: "no-target" };
    if (targetId === sourceId) return { ok: false, reason: "不能连到自身" };
    let kind, fromId = sourceId, toId = targetId;
    if (srcKind === "actor" && tk === "usecase") kind = "association";
    else if (srcKind === "usecase" && tk === "actor") { kind = "association"; fromId = targetId; toId = sourceId; }
    else if (srcKind === "actor" && tk === "actor") kind = "generalization";
    else kind = "include"; // usecase → usecase
    const check = canUcLink(kind, fromId, toId, null);
    return { ok: check.ok, kind, fromId, toId, reason: check.reason || "" };
  }
  function ucNodeTargetAtClient(x, y) {
    let el = null; try { el = document.elementFromPoint(x, y); } catch (e) { /* ignore */ }
    if (!el || !el.closest) return null;
    const ue = el.closest("[data-uc-usecase]"); if (ue) return { kind: "usecase", id: ue.getAttribute("data-uc-usecase") };
    const ae = el.closest("[data-uc-actor]"); if (ae) return { kind: "actor", id: ae.getAttribute("data-uc-actor") };
    return null;
  }
  function onUcSvgPointerDown(e) {
    if (e.button !== 0) return;
    if (renameUi) { const r = renameUi; r.input.blur(); if (renameUi) closeRenameUi(); e.preventDefault(); return; }
    if (anyDlgOpen()) return;
    const t = e.target;
    const lh = t.closest ? t.closest("[data-uc-lnk-hit]") : null;
    if (lh) {
      const raw = lh.getAttribute("data-uc-lnk-hit") || ""; const i = raw.indexOf(":");
      const kind = raw.slice(0, i), id = raw.slice(i + 1);
      if (ucNodeKind(id)) {
        selectUc(kind === "actor" ? { type: "uc-actor", id } : { type: "uc-usecase", id });
        ucDrag = { kind: "uc-link", srcKind: kind, sourceId: id, x0: e.clientX, y0: e.clientY, active: false, target: null, cur: null, valid: null };
        addUcDragListeners();
        e.preventDefault();
        return;
      }
    }
    const aEl = t.closest ? t.closest("[data-uc-actor]") : null;
    if (aEl) { const id = aEl.getAttribute("data-uc-actor"); if (ucActorById(id)) { selectUc({ type: "uc-actor", id }); startUcNodeDrag(e, "actor", id); } return; }
    const uEl = t.closest ? t.closest("[data-uc-usecase]") : null;
    if (uEl) { const id = uEl.getAttribute("data-uc-usecase"); if (ucUseCaseById(id)) { selectUc({ type: "uc-usecase", id }); startUcNodeDrag(e, "usecase", id); } return; }
    const bEl = t.closest ? t.closest("[data-uc-boundary]") : null;
    if (bEl) { const id = bEl.getAttribute("data-uc-boundary"); if (ucBoundaryById(id)) selectUc({ type: "uc-boundary", id }); return; }
    const eEl = t.closest ? t.closest("[data-uc-edge]") : null;
    if (eEl) { const id = eEl.getAttribute("data-uc-edge"); if (ucEdgeById(id)) selectUc({ type: "uc-edge", id }); return; }
    selectUc(null);
  }
  function startUcNodeDrag(e, type, id) {
    if (!layoutInfo || activeView !== "usecase") return;
    const b = type === "actor" ? layoutInfo.actorBoxes[id] : layoutInfo.ucBoxes[id]; if (!b) return;
    const sh = layoutInfo.shift || { x: 0, y: 0 };
    const u = type === "usecase" ? ucUseCaseById(id) : null;
    ucDrag = {
      kind: "uc-move", type, id, x0: e.clientX, y0: e.clientY, active: false,
      startRaw: { x: Math.round(b.x - sh.x), y: Math.round(b.y - sh.y) },
      pending: null, dropTarget: undefined, chip: null,
      startBoundaryId: type === "usecase" && u ? (u.boundaryId || null) : null,
      frozenBoundaryBoxes: clone(layoutInfo.boundaryBoxes || {})
    };
    addUcDragListeners();
    e.preventDefault();
  }
  function ucOnMove(e) {
    const d = ucDrag; if (!d) return;
    if (d.kind === "uc-link") {
      if (!d.active) { if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 5) return; d.active = true; }
      const v = clientToView(e.clientX, e.clientY);
      d.cur = v;
      const tgt = ucNodeTargetAtClient(e.clientX, e.clientY);
      const cand = tgt ? ucLinkCandidate(d.srcKind, d.sourceId, tgt.kind, tgt.id) : null;
      d.target = tgt && cand && cand.ok ? tgt : null;
      d.valid = !tgt ? null : !!(cand && cand.ok);
      d.candidate = cand;
      ucDrawGhost();
      return;
    }
    if (d.kind === "uc-move") {
      if (!d.active) { if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 5) return; d.active = true; }
      const dx = (e.clientX - d.x0) / (ui.zoom || 1), dy = (e.clientY - d.y0) / (ui.zoom || 1);
      const raw = { x: Math.max(0, Math.min(UC_CLAMP, Math.round(d.startRaw.x + dx))), y: Math.max(0, Math.min(UC_CLAMP, Math.round(d.startRaw.y + dy))) };
      d.pending = raw;
      ucDragPos = { type: d.type, id: d.id, x: raw.x, y: raw.y };
      if (d.type === "usecase") {
        const v = clientToView(e.clientX, e.clientY);
        const hit = ucBoundaryAtPointInBoxes(d.frozenBoundaryBoxes, v) || null;
        const cur = d.startBoundaryId || null;
        d.dropTarget = hit;
        if (hit === cur) d.chip = { label: hit ? "留在「" + ucBoundaryDisplay(ucBoundaryById(hit)) + "」边界" : "留在边界外（未归属）", cls: "same" };
        else if (hit) d.chip = { label: "移入「" + ucBoundaryDisplay(ucBoundaryById(hit)) + "」边界", cls: "in" };
        else d.chip = { label: "移到边界外（未归属）", cls: "out" };
      }
      renderUcPreview();
      return;
    }
  }
  function ucOnUp(e) {
    const d = ucDrag; if (!d) return;
    if (d.kind === "uc-link") {
      endUcDragListeners(); ucDrag = null; ucRemoveGhost();
      if (!d.active) return;
      const tgt = ucNodeTargetAtClient(e.clientX, e.clientY);
      if (!tgt) { showToast("拖到另一个参与者或用例上松开即可建立关系"); return; }
      const cand = ucLinkCandidate(d.srcKind, d.sourceId, tgt.kind, tgt.id);
      if (cand.reason === "不能连到自身") return;
      if (!cand.ok) { showToast("无法建立关系：" + cand.reason); return; }
      const edge = ucCreateEdge(cand.kind, cand.fromId, cand.toId, "");
      selectUc({ type: "uc-edge", id: edge.id });
      save();
      const fname = ucNodeDisplay(cand.fromId), tname = ucNodeDisplay(cand.toId);
      if (cand.kind === "association") showToast("已建立关联：" + fname + " — " + tname + "（可在右栏改标签）", 3200);
      else if (cand.kind === "generalization") showToast("已建立泛化关系：" + fname + " → " + tname, 3000);
      else showToast("已建立包含关系：" + fname + " → " + tname + "（双击连线可切换类型）", 3200);
      return;
    }
    if (d.kind === "uc-move") {
      endUcDragListeners();
      const pending = d.pending; const wasActive = d.active;
      const chipTarget = d.dropTarget; const wasUsecase = d.type === "usecase";
      ucDrag = null; ucDragPos = null;
      if (!wasActive || !pending) { renderUcPreview(); return; }
      if (d.type === "actor") ucSetOverride("actor", d.id, pending.x, pending.y);
      else ucSetOverride("usecase", d.id, pending.x, pending.y);
      let movedBoundaryMsg = "";
      if (wasUsecase) {
        const x = ucUseCaseById(d.id); const cur = d.startBoundaryId || null;
        const target = chipTarget === undefined ? cur : (chipTarget || null);
        if (x && target !== cur) {
          x.boundaryId = target;
          movedBoundaryMsg = target ? "已移入「" + ucBoundaryDisplay(ucBoundaryById(target)) + "」边界" : "已移到边界外（未归属）";
        }
      }
      const av = ucLegalizeOverlaps([d.type + ":" + d.id]);
      const sfx = ucAvoidToastSuffix(av);
      renderTree(); renderUcPreview(); renderUcForm(); save();
      const nm = d.type === "actor" ? ucActorDisplay(ucActorById(d.id)) : ucUseCaseDisplay(ucUseCaseById(d.id));
      // r2：移动 + 避让 toast 统一为类图 §17 形态（避让后缀写在括号内：「…可恢复自动布局；已自动避让重叠：…」）
      if (movedBoundaryMsg) showToast(movedBoundaryMsg + "（停在落点，位置已保存" + sfx + "）", 3200);
      else showToast("已移动「" + nm + "」（位置已保存、导出同步；「重置布局」可恢复自动布局" + sfx + "）", 3400);
      return;
    }
  }
  function ucOnCancel() {
    ucCancelDrag();
  }
  function ucCancelDrag() {
    const d = ucDrag;
    endUcDragListeners(); ucDrag = null; ucDragPos = null;
    ucRemoveGhost();
    const lay = els.diagram && els.diagram.querySelector("#uc-ghost-line"); if (lay) lay.remove();
    if (d && activeView === "usecase") renderUcPreview();
  }
  function onUcCanvasBlankPointerDown(e) {
    if (e.button !== 0 || anyDlgOpen()) { lastUcDown = { t: 0, x: 0, y: 0, key: "" }; lastUcBlank = { t: 0, x: 0, y: 0 }; return; }
    const t = e.target;
    if (t.closest && t.closest(".inline-rename-wrap")) { lastUcDown = { t: 0, x: 0, y: 0, key: "" }; lastUcBlank = { t: 0, x: 0, y: 0 }; return; }
    const nameHit = t.closest ? t.closest("[data-uc-name-hit]") : null;
    if (nameHit) {
      const key = nameHit.getAttribute("data-uc-name-hit") || "";
      const now = performance.now();
      if (lastUcDown.t && lastUcDown.key === "N:" + key && now - lastUcDown.t < 450 && Math.hypot(e.clientX - lastUcDown.x, e.clientY - lastUcDown.y) < 6) {
        lastUcDown = { t: 0, x: 0, y: 0, key: "" };
        e.preventDefault(); e.stopPropagation();
        const ci = key.indexOf(":"); const k = key.slice(0, ci), id = key.slice(ci + 1);
        if (k === "actor") openInlineRename("uc-actor", id); else if (k === "usecase") openInlineRename("uc-usecase", id); else openInlineRename("uc-boundary", id);
        return;
      }
      lastUcDown = { t: now, x: e.clientX, y: e.clientY, key: "N:" + key };
      return;
    }
    lastUcDown.t = 0;
    const edgeHit = t.closest ? t.closest("[data-uc-edge]") : null;
    if (edgeHit) {
      if (ucDrag) return;
      const key = edgeHit.getAttribute("data-uc-edge") || "";
      const now = performance.now();
      if (lastUcBlank.t && lastUcBlank.key === "E:" + key && now - lastUcBlank.t < 450 && Math.hypot(e.clientX - lastUcBlank.x, e.clientY - lastUcBlank.y) < 6) {
        lastUcBlank = { t: 0, x: 0, y: 0, key: "" };
        e.preventDefault(); e.stopPropagation();
        ucEdgeDblClick(key, e.clientX, e.clientY);
        return;
      }
      lastUcBlank = { t: now, x: e.clientX, y: e.clientY, key: "E:" + key };
      if (kindPick && kindPick.view === "usecase" && kindPick.edgeId !== key) closeKindPicker();
      return;
    }
    lastUcBlank.key = "";
    if (t.closest && (t.closest("[data-uc-actor]") || t.closest("[data-uc-usecase]") || t.closest("[data-uc-lnk-hit]") || t.closest("#empty-state") || t.closest("#create-menu"))) { lastUcBlank.t = 0; return; }
    if (!t.closest || !t.closest("#diagram")) { lastUcBlank.t = 0; return; }
    if (ucDrag) { lastUcBlank.t = 0; return; }
    const now = performance.now();
    if (lastUcBlank.t && now - lastUcBlank.t < 450 && Math.hypot(e.clientX - lastUcBlank.x, e.clientY - lastUcBlank.y) < 6) {
      lastUcBlank = { t: 0, x: 0, y: 0, key: "" };
      e.preventDefault(); e.stopPropagation();
      openUcCreateMenuAt(e);
      return;
    }
    lastUcBlank = { t: now, x: e.clientX, y: e.clientY, key: "" };
  }

  // ---- 双击用例间连线 → 切换关系类型（复用 §18 选择器同一 DOM / 键盘 / 关闭逻辑） ----
  function ucKindGlyphSvg(kind) {
    if (kind === "generalization") return kindGlyphSvg("inheritance");
    if (kind === "include" || kind === "extend") return kindGlyphSvg("dependency");
    return kindGlyphSvg("association");
  }
  function ucKindPickItems(edge) {
    const fk = ucNodeKind(edge.fromId), tk = ucNodeKind(edge.toId);
    return ucKindsFor(fk, tk).map((kind) => {
      const current = kind === edge.kind;
      const dup = !current && ucEdges().some((x) => x.id !== edge.id && x.kind === kind && x.fromId === edge.fromId && x.toId === edge.toId);
      return { kind, current, disabled: dup, note: dup ? "已存在相同关系" : "" };
    });
  }
  function ucEdgeDblClick(edgeId, clientX, clientY) {
    const e = ucEdgeById(edgeId); if (!e) return;
    const kinds = ucKindsFor(ucNodeKind(e.fromId), ucNodeKind(e.toId));
    if (kinds.length >= 2) { openUcKindPicker(edgeId, clientX, clientY); return; }
    selectUc({ type: "uc-edge", id: edgeId }); // 两端合法类型唯一（关联 / 泛化）：按单击选中
  }
  function openUcKindPicker(edgeId, clientX, clientY) {
    const edge = ucEdgeById(edgeId); if (!edge || anyDlgOpen()) return;
    closeCreateMenu(); closeMultList();
    kindPick = { view: "usecase", edgeId, x: clientX, y: clientY };
    const menu = $("kind-picker"); if (!menu) return;
    const items = ucKindPickItems(edge);
    const head = '<div class="kp-head"><span class="kp-title">切换关系类型</span><span class="kp-target">' + esc(ucNodeDisplay(edge.fromId)) + " → " + esc(ucNodeDisplay(edge.toId)) + "</span></div>";
    const rows = items.map((it) => '<button class="kp-item' + (it.current ? " is-current" : "") + (it.disabled ? " is-disabled" : "") + '" type="button" role="menuitemradio" aria-checked="' + (it.current ? "true" : "false") + '" data-kind-pick="' + it.kind + '"' + (it.disabled ? ' aria-disabled="true" title="' + escAttr("已存在相同的「" + UC_EDGE_DEFS[it.kind].short + "」关系，不能重复") + '"' : "") + ">" +
      ucKindGlyphSvg(it.kind) +
      '<span class="kp-name">' + esc(UC_EDGE_DEFS[it.kind].short) + "</span>" +
      (it.current ? '<span class="kp-chk" aria-hidden="true">✓</span>' : "") +
      (it.disabled ? '<span class="kp-note">' + esc(it.note) + "</span>" : "") +
      "</button>").join("");
    menu.setAttribute("aria-label", "切换关系类型：" + ucNodeDisplay(edge.fromId) + " → " + ucNodeDisplay(edge.toId));
    menu.innerHTML = head + rows;
    menu.hidden = false;
    const mw = menu.offsetWidth || 236, mh = menu.offsetHeight || 240;
    menu.style.left = Math.min(Math.max(6, clientX + 2), Math.max(6, window.innerWidth - mw - 6)) + "px";
    menu.style.top = Math.min(Math.max(6, clientY + 2), Math.max(6, window.innerHeight - mh - 6)) + "px";
    const cur = menu.querySelector('.kp-item[aria-checked="true"]') || menu.querySelector('.kp-item:not([aria-disabled="true"])');
    if (cur) { cur.focus(); try { cur.scrollIntoView({ block: "nearest" }); } catch (e2) { /* ignore */ } }
  }
  function pickUcKind(kind) {
    const pk = kindPick; if (!pk) return;
    const edge = ucEdgeById(pk.edgeId);
    if (!edge) { closeKindPicker(); return; }
    if (kind === edge.kind) { closeKindPicker(); return; }
    const res = setUcEdgeKind(edge, kind);
    if (!res.ok) { showToast("不能改为该类型：" + res.reason); return; }
    closeKindPicker();
    renderUcForm();
    afterUcEdit({ noTree: true });
    showToast("已将关系类型切换为「" + UC_EDGE_DEFS[kind].short + "」");
  }

  // ---- 用例图表单事件 ----
  function onUcFormClick(e) {
    const selEl = e.target.closest("[data-uc-sel]");
    if (selEl) { const raw = selEl.getAttribute("data-uc-sel") || ""; const i = raw.indexOf(":"); selectUc({ type: raw.slice(0, i), id: raw.slice(i + 1) }); return; }
    const btn = e.target.closest("[data-act]"); if (!btn) return;
    const act = btn.getAttribute("data-act");
    const a = ucSel && ucSel.type === "uc-actor" ? ucActorById(ucSel.id) : null;
    const x = ucSel && ucSel.type === "uc-usecase" ? ucUseCaseById(ucSel.id) : null;
    const bd = ucSel && ucSel.type === "uc-boundary" ? ucBoundaryById(ucSel.id) : null;
    const edge = ucSel && ucSel.type === "uc-edge" ? ucEdgeById(ucSel.id) : null;
    switch (act) {
      case "sample": loadSample(); break;
      case "clear-model": askConfirm("清空模型", "<p>将删除当前工程的全部内容（类图：包、类、接口、关系与备注；用例图：参与者、用例、系统边界与关系）及手动布局，且无法恢复。确定清空？</p>", () => { model = normalizeModel({ name: model.name }); sel = null; ucSel = null; closeCreateMenu(); closeKindPicker(); treeUi.collapsed.clear(); lastSelAncKey = ""; lastUcSelAncKey = ""; ucUi.relBox = false; refreshAll(); save(); showToast("已清空模型"); }); break;
      case "uc-toggle-relbox": ucUi.relBox = !ucUi.relBox; renderUcForm(); break;
      case "uc-cancel-relbox": ucUi.relBox = false; renderUcForm(); break;
      case "uc-add-rel-confirm": {
        const kindEl = els.form.querySelector('[data-role="uc-newrel-kind"]');
        const targetEl = els.form.querySelector('[data-role="uc-newrel-target"]');
        const curNode = a || x; if (!curNode || !kindEl || !targetEl || !targetEl.value) { showToast("请选择目标元素"); return; }
        let kind = kindEl.value, fromId = curNode.id, toId = targetEl.value;
        const fk = ucNodeKind(fromId), tk = ucNodeKind(toId);
        if (kind === "association" && fk === "usecase" && tk === "actor") { fromId = targetEl.value; toId = curNode.id; }
        const check = canUcLink(kind, fromId, toId, null);
        if (!check.ok) { showToast("无法添加：" + check.reason); return; }
        const edgeNew = ucCreateEdge(kind, fromId, toId, "");
        ucUi.relBox = false;
        selectUc({ type: "uc-edge", id: edgeNew.id });
        save();
        showToast("已新建" + UC_EDGE_DEFS[kind].short + "关系");
        break;
      }
      case "uc-add-usecase-here": { if (bd) { addUcUseCase(bd.id, "新用例"); save(); showToast("已在「" + ucBoundaryDisplay(bd) + "」边界中新建用例"); } break; }
      // r2：复制后接避让结算（副本作为「本次操作对象」让位；§20.5.3 触发点含「复制」）
      case "uc-dup-actor": { if (a) { const copy = clone(a); copy.id = uid("ac"); copy.name = (((a.name || "").trim() || "未命名") + " 副本").slice(0, 40); ucActors().splice(ucActors().indexOf(a) + 1, 0, copy); selectUc({ type: "uc-actor", id: copy.id }); const av = afterUcEdit({ active: ["actor:" + copy.id], deferToast: true }); showToast("已复制" + (av.count ? ucAvoidToastSuffix(av) + "（位置已保存、导出同步；「重置布局」可恢复自动布局）" : "")); } break; }
      case "uc-dup-usecase": { if (x) { const copy = clone(x); copy.id = uid("uc"); copy.name = (((x.name || "").trim() || "未命名") + " 副本").slice(0, 40); ucUseCases().splice(ucUseCases().indexOf(x) + 1, 0, copy); selectUc({ type: "uc-usecase", id: copy.id }); const av = afterUcEdit({ active: ["usecase:" + copy.id], deferToast: true }); showToast("已复制" + (av.count ? ucAvoidToastSuffix(av) + "（位置已保存、导出同步；「重置布局」可恢复自动布局）" : "")); } break; }
      case "uc-del-actor": if (a) confirmDeleteUcActor(a); break;
      case "uc-del-usecase": if (x) confirmDeleteUcUseCase(x); break;
      case "uc-del-boundary": if (bd) confirmDeleteUcBoundary(bd); break;
      case "uc-del-edge": if (edge) confirmDeleteUcEdge(edge); break;
      default: break;
    }
  }
  function onUcFormInput(t, bind, v) {
    if (bind === "uc.name") {
      let item = null, kind = null;
      if (ucSel && ucSel.type === "uc-actor") { item = ucActorById(ucSel.id); kind = "actor"; }
      else if (ucSel && ucSel.type === "uc-usecase") { item = ucUseCaseById(ucSel.id); kind = "usecase"; }
      else if (ucSel && ucSel.type === "uc-boundary") { item = ucBoundaryById(ucSel.id); kind = "boundary"; }
      if (!item) return;
      item.name = v; setNameError(!v.trim());
      const title = els.form.querySelector(".ftitle");
      if (title) title.textContent = v.trim() || (kind === "actor" ? "未命名参与者" : kind === "usecase" ? "未命名用例" : "未命名边界");
      afterUcEdit({ noTree: false });
      return;
    }
    if (bind === "uc.label") {
      const edge = ucSel && ucSel.type === "uc-edge" ? ucEdgeById(ucSel.id) : null; if (!edge) return;
      edge.label = v;
      afterUcEdit({ noTree: true });
    }
  }
  function onUcFormChange(t, bind) {
    if (bind === "uc.boundaryId") {
      const x = ucSel && ucSel.type === "uc-usecase" ? ucUseCaseById(ucSel.id) : null; if (!x) return;
      x.boundaryId = t.value || null;
      afterUcEdit({ form: true, active: ["usecase:" + x.id] });
      return;
    }
    if (bind === "uc.kind") {
      const edge = ucSel && ucSel.type === "uc-edge" ? ucEdgeById(ucSel.id) : null; if (!edge) return;
      const res = setUcEdgeKind(edge, t.value);
      if (!res.ok) { showToast("不能改为该类型：" + res.reason); renderUcForm(); return; }
      renderUcForm(); afterUcEdit({ noTree: true });
      return;
    }
    if (bind === "uc.from" || bind === "uc.to") {
      const edge = ucSel && ucSel.type === "uc-edge" ? ucEdgeById(ucSel.id) : null; if (!edge) return;
      const nf = bind === "uc.from" ? t.value : edge.fromId;
      const nt = bind === "uc.to" ? t.value : edge.toId;
      if (nf === nt) { showToast("关系的起点和终点不能是同一个元素"); renderUcForm(); return; }
      const kinds = ucKindsFor(ucNodeKind(nf), ucNodeKind(nt));
      if (!kinds.length) { showToast("这两个元素之间没有可用的关系类型"); renderUcForm(); return; }
      let nextKind = edge.kind;
      if (!kinds.includes(nextKind)) nextKind = kinds.includes("association") ? "association" : kinds[0];
      const check = canUcLink(nextKind, nf, nt, edge.id);
      if (!check.ok) { showToast("无法修改：" + check.reason); renderUcForm(); return; }
      const changedKind = nextKind !== edge.kind;
      edge.fromId = nf; edge.toId = nt; edge.kind = nextKind;
      renderUcForm(); afterUcEdit({ noTree: true });
      if (changedKind) showToast("该组合下已自动切换为「" + UC_EDGE_DEFS[nextKind].short + "」");
    }
  }

  // ---- 用例图导出（多页单文件：纯类图输出与旧版逐字节相同） ----
  function buildUcDrawioPage() {
    const info = computeUcLayout();
    const u = ucOf();
    const cells = ['<mxCell id="0"/>', '<mxCell id="1" parent="0"/>'];
    const escB = (s) => escHtml(s);
    for (const bd of u.boundaries) {
      const b = info.boundaryBoxes[bd.id]; if (!b) continue;
      const st = "swimlane;whiteSpace=wrap;html=1;startSize=" + UC.BND_TAB_H + ";horizontal=1;rounded=0;fillColor=" + UC_COLORS.bFill + ";strokeColor=" + UC_COLORS.bStroke + ";strokeWidth=1.3;fontStyle=1;fontSize=12;fontColor=" + UC_COLORS.bText + ";align=left;spacingLeft=12;container=1;collapsible=0;recursiveResize=0;";
      cells.push('<mxCell id="uc-boundary-' + xmlAttr(bd.id) + '" value="' + xmlAttr(escB(ucBoundaryDisplay(bd))) + '" style="' + xmlAttr(st) + '" vertex="1" parent="1"><mxGeometry x="' + numFmt(b.x) + '" y="' + numFmt(b.y) + '" width="' + numFmt(b.w) + '" height="' + numFmt(b.h) + '" as="geometry"/></mxCell>');
    }
    for (const a of u.actors) {
      const b = info.actorBoxes[a.id]; if (!b) continue;
      const st = "shape=umlActor;verticalLabelPosition=bottom;verticalAlign=top;html=1;outlineConnect=0;strokeColor=" + UC_COLORS.actor + ";fillColor=#ffffff;fontSize=" + UC.ACTOR_FS + ";fontColor=" + UC_COLORS.actor + ";";
      const ax = b.x + (b.w - UC.ACTOR_ICON_W) / 2;
      cells.push('<mxCell id="uc-actor-' + xmlAttr(a.id) + '" value="' + xmlAttr(escB(ucActorDisplay(a))) + '" style="' + xmlAttr(st) + '" vertex="1" parent="1"><mxGeometry x="' + numFmt(ax) + '" y="' + numFmt(b.y) + '" width="' + UC.ACTOR_ICON_W + '" height="' + UC.ACTOR_ICON_H + '" as="geometry"/></mxCell>');
    }
    for (const x of u.useCases) {
      const b = info.ucBoxes[x.id]; if (!b) continue;
      const bd = x.boundaryId && info.boundaryBoxes[x.boundaryId] ? info.boundaryBoxes[x.boundaryId] : null;
      const gx = b.x - (bd ? bd.x : 0), gy = b.y - (bd ? bd.y : 0);
      const st = "ellipse;whiteSpace=wrap;html=1;fillColor=" + UC_COLORS.fill + ";strokeColor=" + UC_COLORS.stroke + ";strokeWidth=1.5;fontSize=" + UC.USECASE_FS + ";fontColor=#1f2328;";
      cells.push('<mxCell id="uc-usecase-' + xmlAttr(x.id) + '" value="' + xmlAttr(escB(ucUseCaseDisplay(x))) + '" style="' + xmlAttr(st) + '" vertex="1" parent="' + (bd ? "uc-boundary-" + xmlAttr(x.boundaryId) : "1") + '"><mxGeometry x="' + numFmt(gx) + '" y="' + numFmt(gy) + '" width="' + numFmt(b.w) + '" height="' + numFmt(b.h) + '" as="geometry"/></mxCell>');
    }
    for (const e of u.relations) {
      const g = info.edgeGeo[e.id]; if (!g) continue;
      const fk = ucNodeKind(e.fromId), tk = ucNodeKind(e.toId); if (!fk || !tk) continue;
      const src = (fk === "actor" ? "uc-actor-" : "uc-usecase-") + xmlAttr(e.fromId);
      const tgt = (tk === "actor" ? "uc-actor-" : "uc-usecase-") + xmlAttr(e.toId);
      const st = UC_EXPORT_EDGE_STYLES[e.kind] || UC_EXPORT_EDGE_STYLES.association;
      cells.push('<mxCell id="uc-rel-' + xmlAttr(e.id) + '" value="" style="' + xmlAttr(st) + '" edge="1" parent="1" source="' + src + '" target="' + tgt + '"><mxGeometry relative="1" as="geometry"/></mxCell>');
      if (g.label) {
        const lg = g.label;
        const lst = "text;html=1;align=center;verticalAlign=middle;fontSize=11;fontStyle=1;fontColor=" + UC_COLORS.label + ";strokeColor=none;fillColor=none;";
        cells.push('<mxCell id="uc-rel-label-' + xmlAttr(e.id) + '" value="' + xmlAttr(escB(lg.text)) + '" style="' + xmlAttr(lst) + '" vertex="1" parent="1"><mxGeometry x="' + numFmt(lg.x) + '" y="' + numFmt(lg.y) + '" width="' + numFmt(lg.w) + '" height="' + numFmt(lg.h) + '" as="geometry"/></mxCell>');
      }
    }
    return { width: info.width, height: info.height, cells, counts: { actors: u.actors.length, useCases: u.useCases.length, boundaries: u.boundaries.length, relations: u.relations.length } };
  }

  // ============================================================
  // 静态事件绑定 & 初始化
  // ============================================================
  function loadSample() {
    closeRenameUi(); dropMemberUi(); closeNoteEditUi();
    const keepName = model.name || "";
    model = normalizeModel(sampleModel()); model.name = keepName; // v7：加载示例只替换内容，不改工程名
    sel = null; ui.relBox = false; ui.zoom = 1; closeCreateMenu();
    ucSel = null; if (ucDrag) ucCancelDrag(); ucDragPos = null; ucUi.relBox = false; lastUcSelAncKey = "";
    treeUi.collapsed.clear(); lastSelAncKey = ""; closeKindPicker(); // v20（§19 / §18）：加载示例回全部展开、关选择器
    els.canvasScroll.scrollLeft = 0; els.canvasScroll.scrollTop = 0;
    refreshAll(); save();
    showToast("已加载示例模型");
  }
  function bindStatic() {
    els.tree.addEventListener("click", (e) => {
      // v20（§19）：点折叠箭头只切换折叠 / 展开，不改变选中、不触发选中揭示
      const tog = e.target.closest ? e.target.closest("[data-tree-toggle]") : null;
      if (tog) { lastTreeRowClick = { t: 0, key: "" }; toggleTreeCollapse(tog.getAttribute("data-tree-toggle")); return; }
      // v22（用例图）：分类行（类图 / 用例图）—— 点文字 = 切换视图；两次点击同行（<450ms）= 折叠 / 展开；点箭头由上面的 data-tree-toggle 处理（不改激活）
      const catRowEl = e.target.closest ? e.target.closest("[data-tree-cat]") : null;
      if (catRowEl) {
        const cat = catRowEl.getAttribute("data-tree-cat");
        const key = cat === "class" ? UC_CAT_CLASS : UC_CAT_UC;
        const now = performance.now();
        if (lastCatClick.t && lastCatClick.key === cat && now - lastCatClick.t < 450) {
          lastCatClick = { t: 0, key: "" };
          toggleTreeCollapse(key);
          focusTreeRow(key);
          return;
        }
        lastCatClick = { t: now, key: cat };
        if (activeView !== cat) setActiveView(cat); else renderTree();
        focusTreeRow(key);
        return;
      }
      // v22（用例图）：用例图元素行（参与者 / 用例 / 边界）—— 点选 + 必要时切到用例图视图；边界行整行双击折叠 / 展开
      const ucRowEl = e.target.closest ? e.target.closest("[data-uc-sel]") : null;
      if (ucRowEl) {
        const raw = ucRowEl.getAttribute("data-uc-sel") || ""; const ci = raw.indexOf(":");
        const typ = raw.slice(0, ci), uid2 = raw.slice(ci + 1);
        if (activeView !== "usecase") setActiveView("usecase");
        selectUc({ type: "uc-" + typ, id: uid2 });
        const bndKey2 = ucRowEl.hasAttribute("aria-expanded") ? ucRowEl.getAttribute("data-tree-row") : null;
        const now2 = performance.now();
        if (bndKey2) {
          if (lastTreeRowClick.t && lastTreeRowClick.key === "R:" + raw && now2 - lastTreeRowClick.t < 450) {
            lastTreeRowClick = { t: 0, key: "" };
            toggleTreeCollapse(bndKey2);
            focusTreeRow(bndKey2);
            return;
          }
          lastTreeRowClick = { t: now2, key: "R:" + raw };
        } else lastTreeRowClick = { t: 0, key: "" };
        const again2 = els.tree.querySelector('[data-uc-sel="' + cssEsc(raw) + '"]');
        if (again2 && again2.focus) again2.focus();
        return;
      }
      // 「未分包」分组行（不可选中）：两次点击同组（<450ms）= 折叠 / 展开
      const groupRow = e.target.closest ? e.target.closest("[data-tree-group]") : null;
      if (groupRow) {
        const gk = groupRow.getAttribute("data-tree-group");
        const now = performance.now();
        if (lastTreeRowClick.t && lastTreeRowClick.key === "G:" + gk && now - lastTreeRowClick.t < 450) {
          lastTreeRowClick = { t: 0, key: "" };
          toggleTreeCollapse(gk);
          focusTreeRow(gk);
          return;
        }
        lastTreeRowClick = { t: now, key: "G:" + gk };
        return;
      }
      const row = e.target.closest("[data-sel]");
      if (!row) return;
      const key = row.getAttribute("data-sel");
      const [type, id] = key.split(":");
      select({ type, id });
      // 整行双击（两次 click 同可折叠包行 <450ms）= 折叠 / 展开；单击仍是选中。节点行无动作。
      // v21（#87 修复 D2 / AC-232）：仅可折叠行（有子项 → 有 aria-expanded）才切换；叶子包行只选中、不写折叠记录。
      const pkgKey = row.hasAttribute("aria-expanded") ? row.getAttribute("data-tree-row") : null;
      const now = performance.now();
      if (pkgKey) {
        if (lastTreeRowClick.t && lastTreeRowClick.key === "R:" + key && now - lastTreeRowClick.t < 450) {
          lastTreeRowClick = { t: 0, key: "" };
          toggleTreeCollapse(pkgKey);
          focusTreeRow(pkgKey);
          return;
        }
        lastTreeRowClick = { t: now, key: "R:" + key };
      } else {
        lastTreeRowClick = { t: 0, key: "" };
      }
      const again = els.tree.querySelector('[data-sel="' + cssEsc(key) + '"]');
      if (again && again.focus) again.focus(); // 重绘后恢复焦点（键盘可继续用 ← / →）
    });
    els.tree.addEventListener("keydown", (e) => {
      // v20（§19）键盘：聚焦在可折叠行（包行 /「未分包」分组）上 ← 收起 / → 展开；Enter / Space = 选中（分组行 = 切换折叠）
      const row = e.target && e.target.closest ? e.target.closest("[data-tree-row],[data-tree-group],[data-sel],[data-uc-sel]") : null;
      if (!row) return;
      const key = row.getAttribute("data-tree-row") || row.getAttribute("data-tree-group");
      const isGroup = row.hasAttribute("data-tree-group");
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        if (!row.hasAttribute("aria-expanded")) return; // 叶子包 / 节点：无动作
        const expanded = row.getAttribute("aria-expanded") === "true";
        if ((e.key === "ArrowLeft" && expanded) || (e.key === "ArrowRight" && !expanded)) {
          e.preventDefault();
          toggleTreeCollapse(key);
          focusTreeRow(key);
        }
        return;
      }
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        if (isGroup) { toggleTreeCollapse(key); focusTreeRow(key); }
        else if (row.hasAttribute("data-tree-cat")) {
          const cat = row.getAttribute("data-tree-cat");
          if (activeView !== cat) setActiveView(cat); else renderTree();
          focusTreeRow(cat === "class" ? UC_CAT_CLASS : UC_CAT_UC);
        } else if (row.hasAttribute("data-uc-sel")) {
          const raw = row.getAttribute("data-uc-sel"); const ci = raw.indexOf(":");
          if (activeView !== "usecase") setActiveView("usecase");
          selectUc({ type: "uc-" + raw.slice(0, ci), id: raw.slice(ci + 1) });
          const again = els.tree.querySelector('[data-uc-sel="' + cssEsc(raw) + '"]'); if (again && again.focus) again.focus();
        } else {
          const s = row.getAttribute("data-sel");
          if (s) { const [type, id] = s.split(":"); select({ type, id }); const again = els.tree.querySelector('[data-sel="' + cssEsc(s) + '"]'); if (again && again.focus) again.focus(); }
        }
      }
    });
    // v19（§17）：左树 / 空态 ＋ 新建后同样做一次避让（自动流变化若与手动元素冲突 → 手动覆盖者让位；正常无冲突零改动）
    const addThenSelect = (kind, id) => { const av = legalizeOverlaps([kind + ":" + id]); save(); select({ type: kind, id }); focusNameField(); if (av.count) showToast(avoidToastMsg(av), 2800); };
    $("btn-add-pkg").addEventListener("click", () => { const p = addPackage(null, "新包"); addThenSelect("pkg", p.id); });
    $("btn-add-class").addEventListener("click", () => { const n = addNode("class", contextPackageId(), "新类"); addThenSelect("node", n.id); });
    $("btn-add-iface").addEventListener("click", () => { const n = addNode("interface", contextPackageId(), "新接口"); addThenSelect("node", n.id); });
    els.emptyAddClass.addEventListener("click", () => {
      if (activeView === "usecase") { addUcActor("新参与者"); showToast("已新建参与者"); return; }
      const n = addNode("class", null, "新类"); addThenSelect("node", n.id);
    });
    // v22（用例图）：视图 tab / 用例图工具条按钮
    document.querySelectorAll("#view-tabs .view-tab").forEach((b) => b.addEventListener("click", () => setActiveView(b.getAttribute("data-view"))));
    const vtEl = $("view-tabs");
    if (vtEl) vtEl.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      const next = activeView === "class" ? "usecase" : "class";
      setActiveView(next);
      const nb = document.querySelector('#view-tabs .view-tab[data-view="' + next + '"]'); if (nb) nb.focus();
    });
    const baEl = $("btn-add-actor"), buEl = $("btn-add-usecase"), bbEl = $("btn-add-boundary");
    if (baEl) baEl.addEventListener("click", () => { addUcActor("新参与者"); showToast("已新建参与者"); });
    if (buEl) buEl.addEventListener("click", () => { addUcUseCase(ucContextBoundaryId(), "新用例"); showToast("已新建用例"); });
    if (bbEl) bbEl.addEventListener("click", () => { addUcBoundary("新系统边界"); showToast("已新建系统边界"); });
    els.emptySample.addEventListener("click", loadSample);
    els.btnSample.addEventListener("click", loadSample);
    els.btnHelp.addEventListener("click", () => openDlg("dlg-help"));
    els.btnExport.addEventListener("click", openExportModal);
    els.zoomOut.addEventListener("click", () => zoomStep(-1));
    els.zoomIn.addEventListener("click", () => zoomStep(1));
    els.zoomPct.addEventListener("click", zoomReset100);
    els.zoomFit.addEventListener("click", zoomFit);
    els.btnResetLayout.addEventListener("click", askResetLayout);
    els.btnCanvasFs.addEventListener("click", () => setCanvasFs(!fsUi.on));
    els.btnSystemFs.addEventListener("click", toggleSystemFs);
    // v19（§16）：非全屏模式左右栏隐藏 / 显示（独立切换）
    if (els.btnPaneLeft) els.btnPaneLeft.addEventListener("click", () => setPaneVisible("left", !paneUi.left));
    if (els.btnPaneRight) els.btnPaneRight.addEventListener("click", () => setPaneVisible("right", !paneUi.right));
    document.addEventListener("fullscreenchange", syncFsUi);
    document.addEventListener("webkitfullscreenchange", syncFsUi);
    // v17（v9）：＋ 把手悬停由指针几何管理（悬停「节点框 ∪ 热区」90ms 显示；移出后 400ms 隐藏）
    document.addEventListener("pointermove", (e) => { if (e.pointerType === "touch") return; lnkEvaluate({ x: e.clientX, y: e.clientY }); }, { passive: true });
    document.documentElement.addEventListener("pointerleave", () => lnkEvaluate(null));
    window.addEventListener("blur", () => lnkEvaluate(null));
    els.canvasScroll.addEventListener("wheel", (e) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const now = Date.now();
      if (now - (ui.lastZoomWheel || 0) < 40) return;
      ui.lastZoomWheel = now;
      zoomWheelStep(e.deltaY < 0 ? 1 : -1, { x: e.clientX, y: e.clientY });
    }, { passive: false });
    $("btn-download-drawio").addEventListener("click", downloadDrawio);
    $("btn-copy-xml").addEventListener("click", copyXml);
    $("btn-confirm-ok").addEventListener("click", () => { const cb = confirmCb; confirmCb = null; closeDlg("dlg-confirm"); if (cb) cb(); });
    document.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => { const id = b.getAttribute("data-close"); if (id === "dlg-confirm") confirmCb = null; closeDlg(id); }));
    ["dlg-export", "dlg-help", "dlg-confirm"].forEach((id) => { const dlg = $(id); dlg.addEventListener("mousedown", (e) => { if (e.target === dlg) { if (id === "dlg-confirm") confirmCb = null; closeDlg(id); } }); });
    document.addEventListener("keydown", (e) => {
      if (renameUi || memberUi || noteEditUi) return; // v7（#45）/ v15（#43）/ v16 备注：内联编辑中不触发画布快捷键（Esc / Enter 由输入框自行处理）
      if (e.key === "F2") {
        const t = e.target;
        const tag = t && t.tagName ? String(t.tagName).toUpperCase() : "";
        const inField = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (t && t.isContentEditable);
        if (activeView === "usecase" && !inField && !anyDlgOpen() && !createMenu && !projUi.open && ucSel && (ucSel.type === "uc-actor" || ucSel.type === "uc-usecase" || ucSel.type === "uc-boundary") && ucItemByType(ucSel.type, ucSel.id)) { e.preventDefault(); openInlineRename(ucSel.type, ucSel.id); return; }
        if (!inField && !anyDlgOpen() && !createMenu && !projUi.open && sel && (sel.type === "node" || sel.type === "pkg" || sel.type === "note")) {
          if (sel.type === "note" && noteById(sel.id)) { e.preventDefault(); openInlineNote(sel.id); }
          else if ((sel.type === "node" && nodeById(sel.id)) || (sel.type === "pkg" && pkgById(sel.id))) { e.preventDefault(); openInlineRename(sel.type, sel.id); }
        }
        return;
      }
      // v19（Demo v11 · 0.5.0 §15）：快捷键删除 —— 选中类 / 接口 / 包 / 关系 / 备注后按 Delete 或 Backspace（不带 Ctrl / ⌘ / Alt）
      if (e.key === "Delete" || e.key === "Backspace") {
        if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return; // 仅无修饰键（Shift+Delete 等不触发）
        if (e.repeat) return; // 长按重复：忽略（不会连删）
        if (e.isComposing || e.keyCode === 229) return;
        if (isDeleteShortcutBlocked(e)) return;
        if (activeView === "usecase") { if (requestDeleteUcSelected()) { e.preventDefault(); return; } return; }
        if (requestDeleteSelected()) { e.preventDefault(); return; }
        return;
      }
      if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && (e.key === "F" || e.key === "f")) {
        const t = e.target;
        const tag = t && t.tagName ? String(t.tagName).toUpperCase() : "";
        const inField = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (t && t.isContentEditable);
        if (!inField && !anyDlgOpen()) { e.preventDefault(); setCanvasFs(!fsUi.on); }
        return;
      }
      if (e.key === "Escape") {
        if (kindPick) { closeKindPicker(); e.preventDefault(); return; } // v20（§18）：Esc 关闭类型选择器（不改类型）
        if (drag) { onDragCancel(); e.preventDefault(); return; }
        if (ucDrag) { ucCancelDrag(); e.preventDefault(); return; }
        const order = ["dlg-confirm", "dlg-export", "dlg-help"];
        for (const id of order) { if (!$(id).hidden) { if (id === "dlg-confirm") confirmCb = null; closeDlg(id); e.preventDefault(); return; } }
        if (createMenu) { closeCreateMenu(); e.preventDefault(); return; }
        if (projUi.open) { closeProjMenu(); e.preventDefault(); return; }
        if (fsUi.on) {
          e.preventDefault();
          if (document.fullscreenElement || document.webkitFullscreenElement) { try { (document.exitFullscreen || document.webkitExitFullscreen).call(document); } catch (err) { /* ignore */ } return; }
          setCanvasFs(false);
          return;
        }
        return;
      }
      if (!(e.ctrlKey || e.metaKey)) return;
      if (anyDlgOpen()) return;
      if (e.key === "=" || e.key === "+") { e.preventDefault(); zoomStep(1); }
      else if (e.key === "-" || e.key === "_") { e.preventDefault(); zoomStep(-1); }
      else if (e.key === "0") { e.preventDefault(); zoomReset100(); }
    });
    els.modelName.addEventListener("input", () => {
      model.name = els.modelName.value; save();
      const f = els.form.querySelector('[data-bind="model.name"]');
      if (f) { f.value = model.name; setNameError(!model.name.trim()); }
      if (projUi.open) renderProjMenu();
    });
    // v7：工程切换器
    $("btn-proj-menu").addEventListener("click", () => { if (projUi.open) closeProjMenu(); else openProjMenu(); });
    $("proj-menu").addEventListener("click", (e) => {
      const actEl = e.target.closest ? e.target.closest("[data-proj-act]") : null;
      if (!actEl) return;
      const act = actEl.getAttribute("data-proj-act");
      const pid = actEl.getAttribute("data-proj");
      if (act === "pick") switchProject(pid);
      else if (act === "rename") startProjRename(pid);
      else if (act === "dup") duplicateProject(pid);
      else if (act === "del") requestDeleteProject(pid);
    });
    $("proj-menu").addEventListener("keydown", (e) => {
      const t = e.target;
      if (t && t.getAttribute && t.getAttribute("data-role") === "proj-rename") {
        if (e.key === "Enter") { e.preventDefault(); commitProjRename(t.getAttribute("data-proj"), t.value); }
        else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); projUi.renamingId = null; renderProjMenu(); }
      }
    });
    $("proj-menu").addEventListener("focusout", (e) => {
      const t = e.target;
      if (t && t.getAttribute && t.getAttribute("data-role") === "proj-rename" && projUi.renamingId) {
        commitProjRename(t.getAttribute("data-proj"), t.value);
      }
    });
    $("btn-proj-new").addEventListener("click", () => newProject());
    // v7：双击创建菜单
    $("create-menu").addEventListener("click", (e) => {
      const b = e.target.closest ? e.target.closest("[data-create]") : null;
      if (b) createAt(b.getAttribute("data-create"));
    });
    $("create-menu").addEventListener("keydown", (e) => {
      if (!createMenu) return;
      const items = Array.prototype.slice.call($("create-menu").querySelectorAll(".create-item"));
      const idx = items.indexOf(document.activeElement);
      if (e.key === "ArrowDown") { e.preventDefault(); if (items.length) items[(idx + 1) % items.length].focus(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); if (items.length) items[(idx - 1 + items.length) % items.length].focus(); }
    });
    els.canvasScroll.addEventListener("pointerdown", onCanvasBlankPointerDown, true);
    document.addEventListener("mousedown", (e) => {
      const t = e.target;
      if (createMenu && !(t.closest && t.closest("#create-menu"))) closeCreateMenu();
      if (projUi.open && !(t.closest && t.closest("#proj-wrap"))) closeProjMenu();
      if (kindPick && !(t.closest && t.closest("#kind-picker"))) closeKindPicker(); // v20（§18）：点外部关闭选择器（不改类型）
    });
    // v20（§18）：关系类型选择器 —— 点选 / 键盘（↑ ↓ Home End Enter Space Esc；Tab 焦点移出关闭）
    const kpEl = $("kind-picker");
    if (kpEl) {
      kpEl.addEventListener("mousedown", (e) => {
        // 选择器内按下（含置灰项：disabled 按钮不派发事件、目标为菜单本身）：阻止默认聚焦 / 失焦，
        // 焦点始终由脚本管理（kpMove / 打开时聚焦当前项）—— 避免 focusout 把选择器关掉。
        e.preventDefault();
      });
      kpEl.addEventListener("click", (e) => {
        const b = e.target.closest ? e.target.closest("[data-kind-pick]") : null;
        if (b && b.getAttribute("aria-disabled") !== "true") pickKind(b.getAttribute("data-kind-pick")); // 置灰项不可点（aria-disabled，不拦截焦点）
      });
      kpEl.addEventListener("keydown", (e) => {
        if (!kindPick) return;
        if (e.key === "ArrowDown") { e.preventDefault(); e.stopPropagation(); kpMove(1); }
        else if (e.key === "ArrowUp") { e.preventDefault(); e.stopPropagation(); kpMove(-1); }
        else if (e.key === "Home") { e.preventDefault(); kpMove("first"); }
        else if (e.key === "End") { e.preventDefault(); kpMove("last"); }
        else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeKindPicker(); }
      });
      kpEl.addEventListener("focusout", (e) => {
        if (!kindPick) return;
        const next = e.relatedTarget;
        if (!next || !kpEl.contains(next)) closeKindPicker();
      });
    }
    els.form.addEventListener("click", onFormClick);
    els.form.addEventListener("mousedown", onFormMousedown);
    els.form.addEventListener("input", onFormInput);
    els.form.addEventListener("keydown", onFormKeydown);
    els.form.addEventListener("focusout", onFormFocusOut);
    els.form.addEventListener("paste", onFormPaste);
    els.form.addEventListener("change", onFormChange);
    document.addEventListener("mousedown", (e) => {
      if (!ui.multOpen) return;
      if (e.target.closest && e.target.closest(".combo")) return;
      closeMultList();
    });
    els.diagram.addEventListener("pointerdown", onSvgPointerDown);
    els.diagram.addEventListener("dragstart", (e) => e.preventDefault());
  }

  function init() {
    els = {
      modelName: $("model-name"), btnHelp: $("btn-help"), btnSample: $("btn-sample"), btnExport: $("btn-export"),
      treeCounts: $("tree-counts"), tree: $("tree"), form: $("form"), diagram: $("diagram"), emptyState: $("empty-state"),
      emptyAddClass: $("empty-add-class"), emptySample: $("empty-sample"), toast: $("toast"), confirmBody: $("confirm-body"),
      exportBody: $("export-body"), canvasCaption: $("canvas-caption"), canvasHint: $("canvas-hint"),
      canvasScroll: $("canvas-scroll"), zoomOut: $("zoom-out"), zoomIn: $("zoom-in"), zoomPct: $("zoom-pct"), zoomFit: $("zoom-fit"),
      btnResetLayout: $("btn-reset-layout"), workspace: $("workspace"), stage: $("canvas-stage"),
      app: $("app"), btnCanvasFs: $("btn-canvas-fs"), btnSystemFs: $("btn-system-fs"),
      btnPaneLeft: $("btn-pane-left"), btnPaneRight: $("btn-pane-right")
    };
    ucHintSnap = { text: els.canvasHint.textContent, title: els.canvasHint.title }; // v22：保存类图视图的画布提示快照（切回时恢复）
    const res = loadStore();
    store = res.store;
    model = activeProject().model;
    // v19（§17）：打开工程时避让 —— 0.4.0 及以前 / 手改数据可能含重叠；对全部工程做一次确定性避让并写回 layout 覆盖
    let loadAvoid = { count: 0, moved: [] };
    if (store && store.projects) {
      for (const p of store.projects) { model = p.model; drag = null; const r = legalizeOverlaps(null); if (p.id === store.activeId) loadAvoid = r; }
      model = activeProject().model;
    }
    // v22（用例图）：打开工程时避让（同 §17 口径；用例图独立求解器，只动用例图手动覆盖）
    let loadAvoidUc = { count: 0, moved: [] };
    if (store && store.projects) {
      for (const p of store.projects) { model = p.model; if (hasUcContent()) { const ru = ucLegalizeOverlaps(null); if (p.id === store.activeId) loadAvoidUc = ru; } }
      model = activeProject().model;
    }
    bindStatic();
    syncFsUi();
    syncPaneUi();
    syncViewUi();
    refreshAll();
    save();
    if (loadAvoid.count) setTimeout(() => showToast(avoidToastMsg(loadAvoid), 3600), 120);
    if (loadAvoidUc.count) setTimeout(() => showToast(ucAvoidToastMsg(loadAvoidUc), 3600), 160);
    if (res.migrated) setTimeout(() => showToast("已将原有模型迁移为工程「" + projectDisplayName(activeProject()) + "」", 4200), 80);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();

  // 测试钩子（仅调试/自检用）
  window.__umlDemo = { getModel: () => model, getSel: () => sel, getZoom: () => ui.zoom, buildDrawio, select, computeLayout, resetLayout,
    getStore: () => store, getProjects: () => (store ? store.projects.map((p) => ({ id: p.id, name: p.model.name })) : []), getActiveId: () => (store ? store.activeId : null),
    getCreateMenu: () => createMenu, findFreeSpot, switchProject, newProject, duplicateProject, renameProject, deleteProject: requestDeleteProject,
    getRename: () => (renameUi ? { type: renameUi.type, id: renameUi.id, original: renameUi.original, value: renameUi.input.value } : null), openInlineRename,
    getMember: () => (memberUi ? { nodeId: memberUi.nodeId, list: memberUi.list, value: memberUi.input.value, placeholderOpen: memberUi.placeholderOpen } : null), openInlineMember,
    getNoteEdit: () => (noteEditUi ? { noteId: noteEditUi.noteId, original: noteEditUi.original, value: noteEditUi.input.value } : null), openInlineNote, addNote, deleteNote, noteMetrics, wrapNoteLines, nearestPointOnPolyline,
    getCanvasFs: () => ({ on: fsUi.on, visibleId: lnkUi.visibleId, targetId: lnkUi.targetId, pinnedId: lnkUi.pinnedId, sysFullscreen: !!(document.fullscreenElement || document.webkitFullscreenElement) }), setCanvasFs, toggleSystemFs, LNK,
    getDrag: () => (drag ? { kind: drag.kind, active: !!drag.active, relationId: drag.relationId || null, segment: drag.segment, index: drag.index } : null), getLayoutInfo: () => layoutInfo, routeOf, ROUTE_MAX, ROUTE_R, ROUTE_THRESH,
    // v19（Demo v11 · 0.5.0）：§15 / §16 / §17 调试与自检钩子
    getPaneUi: () => ({ left: paneUi.left, right: paneUi.right }), setPaneVisible,
    AVOID_GAP, AVOID_STEP, AVOID_RINGS, AVOID_MAX_MOVES, legalizeOverlaps, layoutConflicts, shapesFromLayout, requestDeleteSelected, isDeleteShortcutBlocked,
    // v20（Demo v12 · 0.6.0）：§18 / §19 调试与自检钩子
    getKindPick: () => (kindPick ? { edgeId: kindPick.edgeId, x: kindPick.x, y: kindPick.y } : null), kindPickItems, setEdgeKind, openKindPicker, closeKindPicker, pickKind,
    getTreeUi: () => ({ collapsed: [...treeUi.collapsed] }), toggleTreeCollapse,
    // v22（Demo v13 · 用例图）调试与自检钩子
    getActiveView: () => activeView, setActiveView, getUcSel: () => ucSel, selectUc, ucOf, computeUcLayout, buildUcDrawioPage, ucLegalizeOverlaps, ucKindsFor, ucKindPickItems, ucCreateEdge, canUcLink, ucSetOverride, hasUcManualLayout, ucConflictPairs, ucShapesFromLayout, sampleUseCase, ucNodeKind, ucNodeDisplay };
})();
