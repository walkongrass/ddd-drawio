import { createSampleModel } from "@/model/uml/sample";
import type { Classifier, ClassRelation, MemberLine, Model, PackageNode } from "@/model/uml/types";

function lines(prefix: string, field: "a" | "m", texts: string[]): MemberLine[] {
    return texts.map((text, index) => ({ id: `m-${prefix}-${field}${index + 1}`, text }));
}

function classifier(
    id: string,
    kind: "class" | "interface",
    packageId: string | null,
    name: string,
    attributes: string[] = [],
    methods: string[] = [],
    abstract = false
): Classifier {
    const key = id.replace(/^n-/, "");
    return {
        id,
        kind,
        packageId,
        name,
        abstract: kind === "class" ? abstract : false,
        attributes: lines(key, "a", attributes),
        methods: lines(key, "m", methods)
    };
}

function relation(
    id: string,
    kind: ClassRelation["kind"],
    fromId: string,
    toId: string,
    label = "",
    fromMultiplicity = "",
    toMultiplicity = ""
): ClassRelation {
    return { id, kind, fromId, toId, label, fromMultiplicity, toMultiplicity };
}

export function sampleZhModel(): Model {
    return createSampleModel();
}

/**
 * Sixth golden fixture (v1.2 schema v3): root package overrides on the sample model —
 * ① pkg-order moved right/down and enlarged (positive override), ② pkg-pay at x = −60
 * (left overflow → whole-diagram normalization shift dx = 88, page grows).
 */
export function overridesModel(): Model {
    const model = createSampleModel();
    model.layout = {
        packages: {
            "pkg-order": { x: 120, y: 80, w: 380, h: 380 },
            "pkg-pay": { x: -60, y: 210 }
        }
    };
    return model;
}

/**
 * Seventh golden fixture (v1.3 schema v3 classifier overrides) on the sample model:
 * ① in-package manual node — 订单行 OrderItem sits far right/bottom inside 订单包 (relative
 *   coordinates exported via its package parent; the package natural size grows to enclose it);
 * ② root-level manual node — 商品 Product moved out to the root level with world coordinates
 *   x = −60 / y = −40 (left/top overflow → whole-diagram dx/dy normalization, root cell non-negative);
 * ③ page size includes both manual nodes and `outOfPage` validation still passes.
 */
export function nodeOverridesModel(): Model {
    const model = createSampleModel();
    for (const classifier of model.classifiers) {
        if (classifier.id === "n-product") {
            classifier.packageId = null;
        }
    }
    model.layout = {
        classifiers: {
            "n-order-item": { x: 420, y: 360 },
            "n-product": { x: -60, y: -40 }
        }
    };
    return model;
}

/**
 * Special characters in every user-controlled field: & < > " ' + Chinese
 * parentheses + generics List<...> + double quotes, «», mixed-case markers.
 */
export function specialModel(): Model {
    const packages: PackageNode[] = [{ id: "sp-pkg", parentId: null, name: `A&B <包> "一" 'x'（组）` }];
    const classifiers: Classifier[] = [
        classifier(
            "sp-child",
            "class",
            "sp-pkg",
            `子类 Child & <派生> "Q"`,
            [
                `- items: List<Map<String, Int>>`,
                `- formula: a < b && c > d`,
                `{ABSTRACT} - quoted: "x" 'y' & z`,
                `{Static} + count: int = 3`
            ],
            [
                `+ find<T>(id: String): List<T>`,
                `~ {aBsTrAcT} + apply(a: A&B): void`,
                `+ "quoted"(): 'single' & <ok>`
            ]
        ),
        classifier(
            "sp-parent",
            "class",
            "sp-pkg",
            `父类 Parent «基» & "P"`,
            [`- id: UUID`],
            [`{abstract} + run(): void`],
            true
        ),
        classifier(
            "sp-iface",
            "interface",
            "sp-pkg",
            `I/O & <流> "接口"`,
            [],
            [`+ read(buf: byte[]): int & long`, `{static} + open(): Closeable`]
        )
    ];
    const relations: ClassRelation[] = [
        relation("sp-inherit", "INHERITANCE", "sp-child", "sp-parent", `继承 & <泛化> "x"`, "0..*", "a&b<c>"),
        relation("sp-depend", "DEPENDENCY", "sp-child", "sp-iface", `使用 'I/O' & <流>（依赖）`, "", "n")
    ];
    return {
        name: `订单 & <退款> "测试" 'v1'（含特殊字符）`,
        packages,
        classifiers,
        relations
    };
}

/**
 * Nested layout fixture: 3-level package nesting (平台 → 订单域 → 聚合), an
 * empty package, an unassigned class, interface two-line header, abstract
 * class, empty sections (narrow band), cross-package relations and all six
 * relation kinds.
 */
export function nestedModel(): Model {
    const packages: PackageNode[] = [
        { id: "p-platform", parentId: null, name: "平台" },
        { id: "p-order", parentId: "p-platform", name: "订单域" },
        { id: "p-aggregate", parentId: "p-order", name: "聚合" },
        { id: "p-empty", parentId: null, name: "空包" }
    ];
    const classifiers: Classifier[] = [
        classifier(
            "n-order",
            "class",
            "p-aggregate",
            "订单 Order",
            ["- id: UUID", "- status: OrderStatus"],
            ["+ total(): Money", "+ addItem(item: OrderItem): void"]
        ),
        classifier("n-order-item", "class", "p-aggregate", "订单行 OrderItem", ["- productId: UUID", "- quantity: int"], []),
        classifier("n-repo", "interface", "p-order", "仓储 Repository<T>", [], ["+ save(entity: T): void", "+ findById(id: UUID): T"]),
        classifier("n-entity", "class", "p-platform", "抽象实体 Entity", ["- id: UUID"], ["{abstract} + validate(): boolean"], true),
        classifier("n-util", "class", null, "工具 Util", [], ["{static} + format(money: Money): String"]),
        classifier(
            "n-service",
            "class",
            "p-order",
            "订单服务 OrderService",
            ["- repo: Repository<Order>"],
            ["+ place(order: Order): void", "+ cancel(id: UUID): void"]
        )
    ];
    const relations: ClassRelation[] = [
        relation("r-inherit", "INHERITANCE", "n-order", "n-entity", "", "", ""),
        relation("r-realize", "REALIZATION", "n-service", "n-repo", "", "", ""),
        relation("r-assoc", "ASSOCIATION", "n-order", "n-util", "记录", "", "1"),
        relation("r-aggregate", "AGGREGATION", "n-order", "n-order-item", "", "", ""),
        relation("r-compose", "COMPOSITION", "n-order", "n-service", "包含", "1", "0..*"),
        relation("r-depend", "DEPENDENCY", "n-service", "n-util", "调用", "", ""),
        relation("r-depend-rev", "DEPENDENCY", "n-repo", "n-order", "读取", "", "")
    ];
    return { name: "嵌套布局", packages, classifiers, relations };
}

/** Boundary fixture: one empty package (172×50) + one member-less class (empty sections) — page height hits the 240 minimum. */
export function boundaryEmptyModel(): Model {
    return {
        name: "边界",
        packages: [{ id: "p-empty", parentId: null, name: "空包" }],
        classifiers: [classifier("n-empty", "class", null, "空类")],
        relations: []
    };
}

/** Single unassigned class with no members: page hits the 380×240 minimum on both axes. */
export function minPageModel(): Model {
    return {
        name: "最小页面",
        packages: [],
        classifiers: [classifier("n-only", "class", null, "A")],
        relations: []
    };
}

/** Three top-level packages in one row; edge from the left class to the right class crosses the middle class → between-columns lane. */
export function betweenLaneModel(): Model {
    return {
        name: "列间道",
        packages: [
            { id: "p-left", parentId: null, name: "左" },
            { id: "p-mid", parentId: null, name: "中" },
            { id: "p-right", parentId: null, name: "右" }
        ],
        classifiers: [
            classifier("n-left", "class", "p-left", "A", ["- a: int"]),
            classifier("n-mid", "class", "p-mid", "B", ["- b1: int", "- b2: int", "- b3: int", "- b4: int"]),
            classifier("n-right", "class", "p-right", "C", ["- c: int"])
        ],
        relations: [relation("r-ac", "DEPENDENCY", "n-left", "n-right", "", "", "")]
    };
}

/** One package with three stacked classes: edges A→C and B→A (vertical) must route through right lanes. */
export function rightLaneModel(): Model {
    return {
        name: "右侧线道",
        packages: [{ id: "p-col", parentId: null, name: "列" }],
        classifiers: [
            classifier("n-a", "class", "p-col", "A", ["- a: int"]),
            classifier("n-b", "class", "p-col", "B", ["- b: int"]),
            classifier("n-c", "class", "p-col", "C", ["- c: int"])
        ],
        relations: [
            relation("r-ac", "DEPENDENCY", "n-a", "n-c", "", "", ""),
            relation("r-ca", "ASSOCIATION", "n-c", "n-a", "", "", "")
        ]
    };
}

/**
 * Eighth golden fixture (v0.2.0 §10.5 / §10.8): a directed association (7th relation kind —
 * solid line + open arrow at the target end) carrying label and multiplicities, with an
 * association class anchored below the relation midpoint. Locks the DIRECTED_ASSOCIATION
 * export style, the free-endpoint `rel-assoc-{edgeId}` dashed edge (order + points) and the
 * page size including the anchored node.
 */
export function directedAssociationModel(): Model {
    return {
        name: "有向关联与关联类",
        packages: [],
        classifiers: [
            classifier("n-customer", "class", null, "客户 Customer", ["- id: UUID"], ["+ placeOrder(): Order"]),
            classifier("n-order", "class", null, "订单 Order", ["- customerId: UUID"], []),
            classifier("n-order-line", "class", null, "订单行 OrderLine", ["- quantity: int"], ["+ subtotal(): Money"])
        ],
        relations: [
            {
                id: "e-customer-order",
                kind: "DIRECTED_ASSOCIATION",
                fromId: "n-customer",
                toId: "n-order",
                label: "下单",
                fromMultiplicity: "1",
                toMultiplicity: "0..*",
                associationClassId: "n-order-line"
            }
        ]
    };
}

/**
 * Ninth golden fixture (v1.5 §11.2 / §11.3 / §11.6): note labels + dashed links.
 * ① note on class 订单 Order inside 订单 package (auto placement: outermost container R right,
 *    pushed down by the neighbouring 营销 package);
 * ② note on package 订单 (auto placement: R right, shifted below note ①);
 * ③ note on the 订单 → 支付 relation, routed as a between-lanes polyline around 优惠券 and also
 *    carrying an association class anchored below the midpoint (note sits on the other side);
 * ④ manual note (layout.notes world x = −60 / y = −30) on 支付 Payment with a line break →
 *    negative-coordinate normalization shift dx / dy and page growth.
 */
export function notesModel(): Model {
    return {
        name: "备注示例",
        packages: [
            { id: "p-order", parentId: null, name: "订单" },
            { id: "p-mid", parentId: null, name: "营销" },
            { id: "p-pay", parentId: null, name: "支付" }
        ],
        classifiers: [
            classifier("n-order", "class", "p-order", "订单 Order", ["- id: UUID", "- total: Money"], ["+ submit(): void"]),
            classifier("n-item", "class", "p-order", "订单行 OrderItem", ["- qty: int"], []),
            classifier("n-mid", "class", "p-mid", "优惠券 Coupon", ["- code: String"], []),
            classifier("n-pay", "class", "p-pay", "支付 Payment", ["- amount: Money"], ["+ pay(): boolean"]),
            classifier("n-link", "class", null, "关联类 Link", ["- note: String"], [])
        ],
        relations: [
            {
                id: "r-order-pay",
                kind: "ASSOCIATION",
                fromId: "n-order",
                toId: "n-pay",
                label: "支付",
                fromMultiplicity: "1",
                toMultiplicity: "0..*",
                associationClassId: "n-link"
            },
            relation("r-order-item", "COMPOSITION", "n-order", "n-item", "包含", "1", "0..*")
        ],
        notes: [
            { id: "nt-order", text: "订单聚合根，状态变更需通知订单行", targetKind: "classifier", targetId: "n-order" },
            { id: "nt-package", text: "订单上下文边界", targetKind: "package", targetId: "p-order" },
            { id: "nt-relation", text: "下单后 30 分钟内完成支付", targetKind: "relation", targetId: "r-order-pay" },
            { id: "nt-manual", text: "手动位置备注\n第二行：归一化平移示例", targetKind: "classifier", targetId: "n-pay" }
        ],
        layout: { notes: { "nt-manual": { x: -60, y: -30 } } }
    };
}

/**
 * Tenth golden fixture (v1.7 §14.5 / §14.8): manual relation routes.
 * ① r-ac: association A→C dragged into a 2-waypoint manual route, carrying label,
 *    multiplicities and an anchored association class (which follows the manual polyline);
 * ② r-bc: dependency B→C with negative-coordinate waypoints → whole-page normalization
 *    shift; its relation note follows the manual polyline.
 */
export function manualRouteModel(): Model {
    return {
        name: "手动走线",
        packages: [],
        classifiers: [
            classifier("n-a", "class", null, "A", ["- a: int"]),
            classifier("n-b", "class", null, "B", ["- b: int"]),
            classifier("n-c", "class", null, "C", ["- c: int"]),
            classifier("n-link", "class", null, "关联类 Link", ["- note: String"])
        ],
        relations: [
            {
                id: "r-ac",
                kind: "ASSOCIATION",
                fromId: "n-a",
                toId: "n-c",
                label: "直接",
                fromMultiplicity: "1",
                toMultiplicity: "0..*",
                associationClassId: "n-link"
            },
            {
                id: "r-bc",
                kind: "DEPENDENCY",
                fromId: "n-b",
                toId: "n-c",
                label: "依赖",
                fromMultiplicity: "1",
                toMultiplicity: "1"
            }
        ],
        notes: [{ id: "nt-route", text: "手动走线旁注", targetKind: "relation", targetId: "r-bc" }],
        layout: {
            classifiers: {
                "n-a": { x: 100, y: 100 },
                "n-b": { x: 420, y: 100 },
                "n-c": { x: 100, y: 360 }
            },
            relations: {
                "r-ac": [{ x: 360, y: 120 }, { x: 360, y: 360 }],
                "r-bc": [{ x: -40, y: 260 }, { x: 60, y: 260 }]
            }
        }
    };
}
