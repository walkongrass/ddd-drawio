import type { Model } from "./types";

/**
 * The product sample model「电商订单系统」(product plan v4 §1 sample data,
 * identical to tests/fixtures/sample-model.json). Used by the empty-state
 * "load sample model" action; callers get a fresh deep clone every time.
 */
const SAMPLE_MODEL: Model = {
    name: "电商订单系统",
    description: "示例模型：一个简化电商系统的 4 个限界上下文与核心领域模型。",
    contexts: [
        {
            id: "ctx-order",
            name: "订单",
            code: "Ordering",
            type: "CORE",
            responsibility: "负责下单、支付、取消与履约状态流转，是系统的核心域。",
            team: "交易组"
        },
        {
            id: "ctx-catalog",
            name: "商品目录",
            code: "Catalog",
            type: "SUPPORTING",
            responsibility: "商品、类目、价格与上下架管理。",
            team: "商品组"
        },
        {
            id: "ctx-inventory",
            name: "库存",
            code: "Inventory",
            type: "SUPPORTING",
            responsibility: "可售库存的锁定、扣减与回补。",
            team: "供应链组"
        },
        {
            id: "ctx-payment",
            name: "支付",
            code: "Payment",
            type: "GENERIC",
            responsibility: "对接支付渠道完成收款、退款与对账。",
            team: "支付组"
        }
    ],
    relationships: [
        {
            id: "rel-1",
            fromContextId: "ctx-order",
            toContextId: "ctx-catalog",
            pattern: "CUSTOMER_SUPPLIER",
            label: "查询商品与价格",
            note: ""
        },
        {
            id: "rel-2",
            fromContextId: "ctx-order",
            toContextId: "ctx-inventory",
            pattern: "ANTICORRUPTION_LAYER",
            label: "锁定 / 扣减库存",
            note: ""
        },
        {
            id: "rel-3",
            fromContextId: "ctx-order",
            toContextId: "ctx-payment",
            pattern: "OPEN_HOST_SERVICE",
            label: "发起支付 / 接收支付结果",
            note: ""
        },
        {
            id: "rel-4",
            fromContextId: "ctx-catalog",
            toContextId: "ctx-inventory",
            pattern: "SHARED_KERNEL",
            label: "共享 SKU 编码",
            note: ""
        }
    ],
    aggregates: [
        {
            id: "agg-order",
            contextId: "ctx-order",
            name: "订单 Order",
            description: "承载下单、支付、取消的完整生命周期。",
            attributes: ["id: OrderId", "customerId: CustomerId", "status: OrderStatus", "totalAmount: Money"],
            methods: ["addItem(productId, quantity): void", "pay(paymentId): void", "cancel(reason): void"],
            entities: [
                {
                    id: "ent-order-item",
                    name: "订单项 OrderItem",
                    description: "订单中的一行商品明细。",
                    attributes: ["productId: ProductId", "quantity: int", "unitPrice: Money"],
                    methods: ["subtotal(): Money"]
                }
            ],
            valueObjects: [
                {
                    id: "vo-address",
                    name: "收货地址 Address",
                    description: "下单时填写的配送地址快照。",
                    attributes: ["province / city / detail"],
                    methods: []
                },
                {
                    id: "vo-money",
                    name: "金额 Money",
                    description: "币种 + 数值。",
                    attributes: ["amount", "currency"],
                    methods: ["add(other): Money"]
                },
                {
                    id: "vo-status",
                    name: "订单状态 OrderStatus",
                    description: "待支付 / 已支付 / 已发货 / 已完成 / 已取消。",
                    attributes: [],
                    methods: []
                }
            ],
            events: [
                { id: "ev-order-placed", name: "订单已创建 OrderPlaced", description: "用户提交订单并锁定库存后发出。" },
                { id: "ev-order-paid", name: "订单已支付 OrderPaid", description: "支付成功回调确认后发出。" },
                { id: "ev-order-cancelled", name: "订单已取消 OrderCancelled", description: "用户取消或超时未支付时发出。" }
            ],
            repository: { name: "OrderRepository", description: "按订单号 / 客户查询并保存订单。" },
            invariants: ["订单至少包含 1 个订单项", "已支付订单不可修改商品或金额", "订单总金额 = 各订单项小计之和"]
        },
        {
            id: "agg-customer",
            contextId: "ctx-order",
            name: "客户 Customer",
            description: "下单客户档案（该上下文只保留交易所需的最少信息）。",
            attributes: ["id: CustomerId", "phone: 手机号"],
            methods: ["changeContact(contact): void"],
            entities: [],
            valueObjects: [
                {
                    id: "vo-contact",
                    name: "联系方式 Contact",
                    description: "",
                    attributes: ["phone", "email"],
                    methods: []
                }
            ],
            events: [{ id: "ev-customer-registered", name: "客户已注册 CustomerRegistered", description: "新客户完成注册时发出。" }],
            repository: { name: "CustomerRepository", description: "" },
            invariants: ["手机号全局唯一"]
        },
        {
            id: "agg-stock",
            contextId: "ctx-inventory",
            name: "库存项 StockItem",
            description: "以 SKU + 仓库为粒度的库存记录。",
            attributes: ["skuId: SkuId", "quantity: int", "reserved: int"],
            methods: ["reserve(quantity): void", "deduct(quantity): void"],
            entities: [],
            valueObjects: [
                {
                    id: "vo-sku",
                    name: "SKU 编码 SkuCode",
                    description: "",
                    attributes: ["value"],
                    methods: []
                }
            ],
            events: [
                { id: "ev-stock-reserved", name: "库存已锁定 StockReserved", description: "下单时预占库存。" },
                { id: "ev-stock-deducted", name: "库存已扣减 StockDeducted", description: "支付成功后实际扣减。" }
            ],
            repository: { name: "StockItemRepository", description: "" },
            invariants: ["可用库存 = 现有库存 − 已锁定 ≥ 0"]
        },
        {
            id: "agg-payment",
            contextId: "ctx-payment",
            name: "支付单 Payment",
            description: "一次收款请求及其结果。",
            attributes: ["paymentId: PaymentId", "orderId: OrderId", "amount: Money", "status: PaymentStatus"],
            methods: ["markSucceeded(): void", "markFailed(reason): void"],
            entities: [],
            valueObjects: [
                {
                    id: "vo-txn",
                    name: "支付流水号 TransactionNo",
                    description: "",
                    attributes: ["channel", "no"],
                    methods: []
                }
            ],
            events: [
                { id: "ev-payment-succeeded", name: "支付已成功 PaymentSucceeded", description: "渠道确认收款成功。" },
                { id: "ev-payment-failed", name: "支付已失败 PaymentFailed", description: "渠道返回失败或超时。" }
            ],
            repository: { name: "PaymentRepository", description: "" },
            invariants: ["同一订单的有效支付单不超过 1 个"]
        },
        {
            id: "agg-product",
            contextId: "ctx-catalog",
            name: "商品 Product",
            description: "可售卖的商品及其价格。",
            attributes: ["productId: ProductId", "name: string", "status: OnSale | OffShelf"],
            methods: ["changePrice(price): void"],
            entities: [],
            valueObjects: [
                {
                    id: "vo-price",
                    name: "价格 Price",
                    description: "",
                    attributes: ["amount: Money"],
                    methods: []
                }
            ],
            events: [{ id: "ev-product-published", name: "商品已上架 ProductPublished", description: "商品首次上架或重新上架。" }],
            repository: { name: "ProductRepository", description: "" },
            invariants: ["上架商品必须填写价格"]
        }
    ],
    domainServices: [
        {
            id: "svc-pricing",
            contextId: "ctx-order",
            name: "订单定价服务 PricingService",
            description: "计算订单应付金额（含优惠分摊）。",
            uses: ["agg-order"]
        },
        {
            id: "svc-allocation",
            contextId: "ctx-inventory",
            name: "库存分配服务 AllocationService",
            description: "按仓库优先级为订单锁定库存。",
            uses: ["agg-stock"]
        }
    ],
    aggregateReferences: [
        {
            id: "ref-1",
            contextId: "ctx-order",
            fromAggregateId: "agg-order",
            toAggregateId: "agg-customer",
            label: "customerId",
            note: ""
        }
    ]
};

/** Returns a fresh deep copy of the product sample model. */
export function createSampleModel(): Model {
    return structuredClone(SAMPLE_MODEL);
}
