import type { Classifier, ClassRelation, MemberLine, Model, PackageNode } from "./types";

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
