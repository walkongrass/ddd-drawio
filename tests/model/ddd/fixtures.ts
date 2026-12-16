import { createEmptyModel, type Model } from "@/model/ddd/types";

/** A small, fully valid model (no hard errors, no soft warnings). */
export function validModel(): Model {
    const model = createEmptyModel("电商订单系统");
    model.description = "示例模型";
    model.contexts = [
        { id: "ctx-order", name: "订单上下文", code: "Ordering", type: "CORE" },
        { id: "ctx-inventory", name: "库存上下文", code: "Inventory", type: "SUPPORTING" }
    ];
    model.relationships = [
        {
            id: "rel-order-inventory",
            fromContextId: "ctx-order",
            toContextId: "ctx-inventory",
            pattern: "CUSTOMER_SUPPLIER",
            label: "预留库存"
        }
    ];
    model.aggregates = [
        {
            id: "agg-order",
            contextId: "ctx-order",
            name: "订单",
            attributes: ["id: OrderId", "status: OrderStatus"],
            methods: ["addItem(productId, quantity): void", "pay(): void"],
            entities: [
                {
                    id: "ent-order-line",
                    name: "订单行",
                    attributes: ["productId: ProductId"],
                    methods: ["subtotal(): Money"]
                }
            ],
            valueObjects: [
                {
                    id: "vo-address",
                    name: "收货地址",
                    attributes: ["city: string"],
                    methods: []
                }
            ],
            events: [{ id: "evt-order-paid", name: "订单已支付" }],
            repository: { name: "订单仓储" },
            invariants: ["订单金额 ≥ 0"]
        },
        {
            id: "agg-customer",
            contextId: "ctx-order",
            name: "客户",
            attributes: ["id: CustomerId"],
            methods: [],
            entities: [{ id: "ent-profile", name: "客户档案", attributes: [], methods: [] }],
            valueObjects: [],
            events: [{ id: "evt-customer-registered", name: "客户已注册" }],
            repository: null,
            invariants: []
        },
        {
            id: "agg-stock",
            contextId: "ctx-inventory",
            name: "库存",
            attributes: [],
            methods: [],
            entities: [],
            valueObjects: [{ id: "vo-quantity", name: "库存数量", attributes: [], methods: [] }],
            events: [{ id: "evt-stock-reserved", name: "库存已预留" }],
            repository: null,
            invariants: []
        }
    ];
    model.domainServices = [
        { id: "svc-pricing", contextId: "ctx-order", name: "计价服务", uses: ["agg-order"] }
    ];
    model.aggregateReferences = [
        {
            id: "ref-order-customer",
            contextId: "ctx-order",
            fromAggregateId: "agg-order",
            toAggregateId: "agg-customer",
            label: "customerId"
        }
    ];
    return model;
}

export function clone<T>(value: T): T {
    return structuredClone(value);
}
