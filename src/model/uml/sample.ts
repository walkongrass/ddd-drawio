import type { Classifier, ClassRelation, MemberLine, Model, PackageNode, SequenceDiagram, UseCaseDiagram } from "./types";

function lines(classifierKey: string, field: "a" | "m", texts: string[]): MemberLine[] {
    return texts.map((text, index) => ({ id: `m-${classifierKey}-${field}${index + 1}`, text }));
}

/**
 * Built-in sample model "电商订单系统" (spec §1.7) — also the golden input.
 * 3 packages / 5 classes / 1 interface / 5 relations / 12 attributes /
 * 9 methods. Ids follow the demo sample (pkg-order, n-order, e-order-items…)
 * so export cell ids stay stable (pkg-pkg-order, node-n-order,
 * rel-e-order-items).
 */
export function createSampleModel(): Model {
    const packages: PackageNode[] = [
        { id: "pkg-order", parentId: null, name: "订单" },
        { id: "pkg-product", parentId: null, name: "商品" },
        { id: "pkg-pay", parentId: null, name: "支付" }
    ];

    const classifiers: Classifier[] = [
        {
            id: "n-order-item",
            kind: "class",
            packageId: "pkg-order",
            name: "订单行 OrderItem",
            abstract: false,
            attributes: lines("order-item", "a", ["- productId: UUID", "- quantity: int", "- unitPrice: Money"]),
            methods: lines("order-item", "m", ["+ subtotal(): Money"])
        },
        {
            id: "n-order",
            kind: "class",
            packageId: "pkg-order",
            name: "订单 Order",
            abstract: false,
            attributes: lines("order", "a", ["- id: UUID", "- customerId: UUID", "- items: List<OrderItem>", "- status: OrderStatus"]),
            methods: lines("order", "m", [
                "+ addItem(productId: UUID, qty: int): void",
                "+ total(): Money",
                "{static} + create(customerId: UUID): Order"
            ])
        },
        {
            id: "n-product",
            kind: "class",
            packageId: "pkg-product",
            name: "商品 Product",
            abstract: false,
            attributes: lines("product", "a", ["- id: UUID", "- name: String", "- price: Money"]),
            methods: lines("product", "m", ["+ isAvailable(): boolean"])
        },
        {
            id: "n-channel",
            kind: "interface",
            packageId: "pkg-pay",
            name: "支付渠道 PaymentChannel",
            abstract: false,
            attributes: [],
            methods: lines("channel", "m", ["+ pay(orderId: UUID, amount: Money): PaymentResult", "+ refund(paymentId: UUID): boolean"])
        },
        {
            id: "n-card",
            kind: "class",
            packageId: "pkg-pay",
            name: "银行卡支付 CardPayment",
            abstract: false,
            attributes: lines("card", "a", ["- cardNo: String"]),
            methods: lines("card", "m", ["+ pay(orderId: UUID, amount: Money): PaymentResult"])
        },
        {
            id: "n-alipay",
            kind: "class",
            packageId: "pkg-pay",
            name: "支付宝支付 AlipayPayment",
            abstract: false,
            attributes: lines("alipay", "a", ["- account: String"]),
            methods: lines("alipay", "m", ["+ pay(orderId: UUID, amount: Money): PaymentResult"])
        }
    ];

    const relations: ClassRelation[] = [
        {
            id: "e-order-items",
            kind: "COMPOSITION",
            fromId: "n-order",
            toId: "n-order-item",
            label: "订单项",
            fromMultiplicity: "",
            toMultiplicity: "0..*"
        },
        {
            id: "e-item-product",
            kind: "ASSOCIATION",
            fromId: "n-order-item",
            toId: "n-product",
            label: "",
            fromMultiplicity: "",
            toMultiplicity: "1"
        },
        {
            id: "e-order-pay",
            kind: "DEPENDENCY",
            fromId: "n-order",
            toId: "n-channel",
            label: "发起支付",
            fromMultiplicity: "",
            toMultiplicity: ""
        },
        {
            id: "e-card-channel",
            kind: "REALIZATION",
            fromId: "n-card",
            toId: "n-channel",
            label: "",
            fromMultiplicity: "",
            toMultiplicity: ""
        },
        {
            id: "e-alipay-channel",
            kind: "REALIZATION",
            fromId: "n-alipay",
            toId: "n-channel",
            label: "",
            fromMultiplicity: "",
            toMultiplicity: ""
        }
    ];

    return { name: "电商订单系统", packages, classifiers, relations };
}

/**
 * Built-in sample use case diagram "电商订单系统" (spec v1.10 §20.1.3 / AC-255, Demo v14):
 * 1 boundary / 4 actors / 8 use cases / 10 relations (6 association, 2 include, 1 extend,
 * 1 generalization). Ids follow Demo v14 so export cell ids stay stable
 * (uc-actor-ac-customer, uc-usecase-uc-order, uc-rel-ur-c-order …).
 */
export function createUseCaseSample(): UseCaseDiagram {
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
            { id: "ur-c-browse", kind: "ASSOCIATION", fromId: "ac-customer", toId: "uc-browse", label: "" },
            { id: "ur-c-order", kind: "ASSOCIATION", fromId: "ac-customer", toId: "uc-order", label: "" },
            { id: "ur-c-query", kind: "ASSOCIATION", fromId: "ac-customer", toId: "uc-query", label: "" },
            { id: "ur-c-cancel", kind: "ASSOCIATION", fromId: "ac-customer", toId: "uc-cancel", label: "" },
            { id: "ur-pay-pay", kind: "ASSOCIATION", fromId: "ac-paygate", toId: "uc-pay", label: "" },
            { id: "ur-admin-manage", kind: "ASSOCIATION", fromId: "ac-admin", toId: "uc-manage", label: "" },
            { id: "ur-vip-gen", kind: "GENERALIZATION", fromId: "ac-vip", toId: "ac-customer", label: "" },
            { id: "ur-order-ship", kind: "INCLUDE", fromId: "uc-order", toId: "uc-ship", label: "" },
            { id: "ur-refund-query", kind: "INCLUDE", fromId: "uc-refund", toId: "uc-query", label: "" },
            { id: "ur-cancel-order", kind: "EXTEND", fromId: "uc-cancel", toId: "uc-order", label: "" }
        ]
    };
}

/**
 * Combined "加载示例" factory (spec §20.1.3): class diagram sample + use case diagram sample.
 * `createSampleModel()` deliberately stays class-only (the 10 frozen golden fixtures use it).
 */
export function createSampleProjectModel(): Model {
    const model = createSampleModel();
    model.useCase = createUseCaseSample();
    return model;
}

/**
 * Built-in sequence diagram sample "下单流程" (spec v1.17 §25.8 / AC-423): 1 diagram, 4
 * participants, 7 messages (sync ×3, async ×1 self-call, reply ×3) and 2 notes. Ids are fixed
 * because the sequence golden files depend on them (sd-order / sp-* / sm-1..sm-7 / sn-1..sn-2).
 */
export function createSequenceSample(): SequenceDiagram[] {
    return [
        {
            id: "sd-order",
            name: "下单流程",
            participants: [
                { id: "sp-customer", name: "顾客" },
                { id: "sp-order", name: "订单服务" },
                { id: "sp-stock", name: "库存服务" },
                { id: "sp-pay", name: "支付网关" }
            ],
            messages: [
                { id: "sm-1", kind: "sync", fromId: "sp-customer", toId: "sp-order", label: "placeOrder(items)" },
                { id: "sm-2", kind: "sync", fromId: "sp-order", toId: "sp-stock", label: "reserve(items)" },
                { id: "sm-3", kind: "reply", fromId: "sp-stock", toId: "sp-order", label: "reserved" },
                { id: "sm-4", kind: "sync", fromId: "sp-order", toId: "sp-pay", label: "pay(orderId, amount)" },
                { id: "sm-5", kind: "reply", fromId: "sp-pay", toId: "sp-order", label: "paid" },
                { id: "sm-6", kind: "async", fromId: "sp-order", toId: "sp-order", label: "publish OrderPlaced" },
                { id: "sm-7", kind: "reply", fromId: "sp-order", toId: "sp-customer", label: "orderId" }
            ],
            notes: [
                { id: "sn-1", text: "校验库存后发起支付", messageId: "sm-3" },
                { id: "sn-2", text: "下单成功后异步发布领域事件", messageId: "sm-6" }
            ]
        }
    ];
}

/**
 * Full "加载示例" model (spec v1.17 §25.8): class diagram + use case diagram + sequence diagram.
 * The older factories stay untouched so the 13 class / use case golden files remain byte-identical.
 */
export function createFullSampleModel(): Model {
    const model = createSampleProjectModel();
    model.sequence = createSequenceSample();
    return model;
}

/** Counts shown in the tree toolbar and export summary. */
export function modelCounts(model: Model): {
    packages: number;
    classes: number;
    interfaces: number;
    attributes: number;
    methods: number;
    relations: number;
    notes: number;
} {
    let classes = 0;
    let interfaces = 0;
    let attributes = 0;
    let methods = 0;
    for (const classifier of model.classifiers) {
        if (classifier.kind === "interface") {
            interfaces += 1;
        } else {
            classes += 1;
        }
        attributes += classifier.attributes.length;
        methods += classifier.methods.length;
    }
    return {
        packages: model.packages.length,
        classes,
        interfaces,
        attributes,
        methods,
        relations: model.relations.length,
        notes: (model.notes ?? []).length
    };
}
