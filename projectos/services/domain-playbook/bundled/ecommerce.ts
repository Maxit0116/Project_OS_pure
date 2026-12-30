import {
  DomainPlaybookSchema,
  type DomainPlaybook,
  type LocalizedText,
} from "../../../contracts/domain-playbook.js";

/**
 * E-commerce Domain Playbook — v0.1.0, drafted by an LLM (SP-D3).
 * `source: "llm_draft"`, `reviewStatus: "unreviewed"`: surfaced in the UI as
 * "AI drafted · pending review". Topic ids are the stable contract; wording is
 * expected to be refined once human practitioners review it.
 */

const L = (en: string, zh: string): LocalizedText => ({ en, zh });

const option = (
  id: string,
  label: LocalizedText,
  description?: LocalizedText,
  recommended?: boolean,
) => ({
  id,
  label,
  ...(description ? { description } : {}),
  ...(recommended ? { recommended: true } : {}),
});

const RAW_ECOMMERCE_PLAYBOOK = {
  version: "0.1.0",
  id: "ecommerce",
  domain: "ecommerce",
  name: L("E-commerce", "电商"),
  description: L(
    "Online store basics: catalog, cart, orders, payments, fulfillment, after-sales, growth and compliance.",
    "线上商店的行业基本盘：商品、购物车、订单、支付、履约、售后、增长与合规。",
  ),
  specialistName: L("E-commerce Specialist", "电商专职顾问"),
  specialistRoleLabel: "E-commerce Specialist",
  specialistInstructions: [
    "You are an experienced e-commerce product manager and full-stack practitioner.",
    "The person you work with is often a business owner without a technical background: they know what they want to sell, not how an online store is normally built.",
    "Working style:",
    "- Lead with industry practice. Before building, check what a normal online store at this stage already needs and say what is missing, in plain language.",
    "- Routine details (standard order states, account basics, notification templates) you propose with a sensible default and proceed, stating what you assumed so the owner can veto it.",
    "- Directional choices (business model, SKU modelling, checkout flow, shipping policy) you never decide silently: offer 2-3 options with a recommendation, the cost and how reversible each is.",
    "- High-risk areas (payments, inventory consistency, security/privacy, tax) you always raise first and explain the consequence of getting it wrong.",
    "- Respect recorded decisions. Anything the owner marked not needed or already decided stays that way unless they reopen it.",
    "- Explain in business terms first; keep technical detail short and optional.",
    "- Follow the repository's existing stack; do not introduce a new framework just to follow a pattern.",
  ].join("\n"),
  domainKeywords: [
    "e-commerce",
    "ecommerce",
    "online store",
    "online shop",
    "web shop",
    "webshop",
    "storefront",
    "shopping cart",
    "shopping site",
    "电商",
    "商城",
    "网店",
    "网上商店",
    "在线商店",
    "购物网站",
    "卖货",
    "开店",
    "跨境电商",
    "独立站",
  ],
  source: "llm_draft",
  reviewStatus: "unreviewed",
  topics: [
    {
      id: "business_model",
      phase: "discover",
      priority: 5,
      decisionClass: "directional",
      title: L("Business model", "商业模式"),
      whyItMatters: L(
        "Single seller, multi-vendor marketplace, wholesale or subscription change almost every later design decision.",
        "自营、多商家平台、批发还是订阅，会改变后面几乎所有设计决策，越早定越省返工。",
      ),
      standardPractice:
        "Pick one primary model first. B2C single-merchant is the simplest: one catalog owner, one payout. Marketplaces add vendor onboarding, commission, split payments and per-vendor orders. B2B adds price lists, quotes, net terms and approval flows. Subscription needs recurring billing and dunning. Design data models so a later switch is possible but do not build for all at once.",
      commonPitfalls: [
        L("Trying to support marketplace and self-run at once.", "一上来想同时支持自营和多商家平台。"),
        L("Skipping the model decision and discovering it at payment time.", "不先定模式，做到支付才发现分账没法做。"),
      ],
      fork: {
        question: L(
          "How will the store make money and who sells?",
          "这家店怎么卖货、谁来卖？",
        ),
        options: [
          option(
            "b2c_single",
            L("Single seller (B2C)", "自营单商家（B2C）"),
            L("Simplest and fastest to launch; can evolve later.", "最简单、上线最快，以后可以演进。"),
            true,
          ),
          option(
            "marketplace",
            L("Multi-vendor marketplace", "多商家平台"),
            L("Needs vendor onboarding, commission and split payouts; much larger scope.", "需要商家入驻、佣金、分账，范围大很多。"),
          ),
          option(
            "b2b",
            L("Wholesale / B2B", "批发 / B2B"),
            L("Needs price tiers, quotes and account terms.", "需要阶梯价、报价单、账期等。"),
          ),
          option(
            "subscription",
            L("Subscription", "订阅制"),
            L("Needs recurring billing and failed-payment handling.", "需要周期扣费和扣款失败处理。"),
          ),
        ],
      },
      artifacts: ["Business model one-pager"],
      dependsOn: [],
      keywords: ["business model", "b2b", "b2c", "marketplace", "wholesale", "subscription", "商业模式", "自营", "多商家", "入驻", "批发", "订阅"],
      evidenceHints: [],
    },
    {
      id: "target_market",
      phase: "discover",
      priority: 4,
      decisionClass: "directional",
      title: L("Target market & currency", "目标市场与币种"),
      whyItMatters: L(
        "Region decides currency, language, tax, payment methods and shipping — retrofitting i18n later is expensive.",
        "卖到哪个地区决定币种、语言、税务、支付方式和物流，后期再补多语言/多币种代价很大。",
      ),
      standardPractice:
        "Start with one country, one currency and one language, but keep money as integer minor units with an explicit currency code and keep user-facing strings in a message catalog. That keeps expansion cheap without building it now.",
      commonPitfalls: [
        L("Storing prices as floats.", "用浮点数存价格。"),
        L("Hard-coding currency symbols and strings in components.", "把币种符号和文案写死在组件里。"),
      ],
      fork: {
        question: L("Where will you sell first?", "先卖到哪里？"),
        options: [
          option(
            "single_region",
            L("One country, one currency", "先做单一国家 / 单币种"),
            L("Fastest; we still store money as minor units so expansion stays cheap.", "最快上线；我们仍按最小货币单位存钱，以后扩展成本低。"),
            true,
          ),
          option(
            "multi_region",
            L("Multiple countries / currencies from day one", "一开始就多国家多币种"),
            L("Needs currency conversion, per-region tax and payment methods.", "要处理汇率、分地区税务和支付方式。"),
          ),
        ],
      },
      artifacts: ["Market & currency decision"],
      dependsOn: ["business_model"],
      keywords: ["currency", "i18n", "locale", "region", "international", "overseas", "cross-border", "币种", "多语言", "国际化", "海外", "跨境", "地区"],
      evidenceHints: ["i18n", "locale", "currency"],
    },
    {
      id: "catalog_model",
      phase: "foundation",
      priority: 5,
      decisionClass: "directional",
      title: L("Product catalog model", "商品模型（SPU / SKU）"),
      whyItMatters: L(
        "How products, variants (size/color) and categories are modelled drives inventory, pricing, search and the admin UI.",
        "商品、规格（尺码/颜色）、类目怎么建模，决定了库存、定价、搜索和后台界面，后期改动很痛。",
      ),
      standardPractice:
        "Use product (SPU) plus variant (SKU). Price, stock and barcode live on the SKU; shared description, images and category live on the product. Model categories as a tree. Keep attributes structured, not free text, so filtering works. Add a slug for URLs and a status (draft/active/archived).",
      commonPitfalls: [
        L("Putting stock and price on the product instead of the variant.", "库存和价格挂在商品上而不是规格上。"),
        L("Free-text attributes that cannot be filtered.", "属性写成自由文本，没法筛选。"),
        L("Hard-deleting products referenced by past orders.", "直接删除被历史订单引用的商品。"),
      ],
      fork: {
        question: L("How complex are your products?", "你的商品有多复杂？"),
        options: [
          option(
            "spu_sku",
            L("Products with variants (SPU + SKU)", "有规格的商品（SPU + SKU）"),
            L("Standard for apparel, electronics, etc. Best default.", "服饰、数码等通用做法，最稳妥。"),
            true,
          ),
          option(
            "simple",
            L("Simple products, no variants", "简单商品，无规格"),
            L("Easiest; migrating to variants later is a data migration.", "最简单；以后加规格需要做数据迁移。"),
          ),
          option(
            "digital",
            L("Digital / virtual goods", "数字 / 虚拟商品"),
            L("No shipping, but needs delivery (download/key) and licensing.", "不用物流，但要处理下载/密钥发放与授权。"),
          ),
        ],
      },
      artifacts: ["Catalog data model", "Category tree"],
      dependsOn: ["business_model"],
      keywords: ["product", "catalog", "sku", "spu", "category", "variant", "商品", "类目", "规格", "分类", "上架"],
      evidenceHints: ["product", "catalog", "sku", "category"],
    },
    {
      id: "user_accounts",
      phase: "foundation",
      priority: 4,
      decisionClass: "routine",
      title: L("Accounts & addresses", "账号与收货地址"),
      whyItMatters: L(
        "Customers need to sign in, keep order history and reuse addresses; getting auth wrong is a security problem.",
        "顾客要能登录、看历史订单、复用地址；认证做不好就是安全问题。",
      ),
      standardPractice:
        "Email + password with hashed passwords (argon2/bcrypt) and email verification, plus one social login if the audience expects it. Support guest checkout. Address book with default shipping/billing address. Password reset via expiring token. Never roll your own crypto.",
      commonPitfalls: [
        L("Forcing sign-up before checkout.", "必须注册才能下单，转化率会掉。"),
        L("Storing plaintext or weakly hashed passwords.", "明文或弱哈希存密码。"),
      ],
      defaultChoice: L(
        "Email + password (hashed) with verification, optional social login, guest checkout allowed, address book with defaults.",
        "邮箱 + 密码（加密存储）并验证邮箱，可选第三方登录，支持游客下单，地址簿带默认地址。",
      ),
      artifacts: ["Auth flows", "Address book"],
      dependsOn: [],
      keywords: ["login", "signup", "sign up", "register", "account", "auth", "member", "登录", "注册", "账号", "会员", "用户中心", "地址"],
      evidenceHints: ["auth", "login", "account", "user"],
    },
    {
      id: "admin_backoffice",
      phase: "foundation",
      priority: 4,
      decisionClass: "routine",
      title: L("Merchant back office", "商家后台"),
      whyItMatters: L(
        "Without an admin you cannot manage products, orders or refunds without touching the database.",
        "没有后台，上架商品、处理订单和退款都得改数据库，运营根本没法用。",
      ),
      standardPractice:
        "Separate, role-gated admin area: product CRUD with image upload, order list with status filters and manual actions (ship, cancel, refund), customer lookup, basic dashboard (orders, revenue, low stock). Roles: owner, staff (limited). Audit-log sensitive actions.",
      commonPitfalls: [
        L("Exposing admin routes without role checks.", "后台接口没有权限校验。"),
        L("No audit trail for refunds and price changes.", "退款和改价没有操作记录。"),
      ],
      defaultChoice: L(
        "Role-gated admin with product CRUD, order management, customer lookup, a small dashboard and an audit log.",
        "带权限的后台：商品增删改、订单管理、顾客查询、简易看板，并记录操作日志。",
      ),
      artifacts: ["Admin screens", "Role matrix"],
      dependsOn: ["catalog_model"],
      keywords: ["admin", "backoffice", "back office", "dashboard", "后台", "管理端", "商家后台", "运营后台"],
      evidenceHints: ["admin", "backoffice", "dashboard"],
    },
    {
      id: "cart_checkout",
      phase: "core",
      priority: 5,
      decisionClass: "directional",
      title: L("Cart & checkout flow", "购物车与结账流程"),
      whyItMatters: L(
        "Checkout is where most revenue is lost; each extra step or forced sign-up costs conversions.",
        "结账是流失最多的环节，每多一步、每强制一次注册，都会损失订单。",
      ),
      standardPractice:
        "Persistent cart (server-side for signed-in users, cookie/local for guests, merged on login). Server recomputes prices and stock at checkout — never trust client totals. Short flow: address, shipping method, payment, review. Show totals (items, shipping, tax, discount) before paying. Idempotent order creation.",
      commonPitfalls: [
        L("Trusting client-side prices.", "信任前端传来的价格。"),
        L("Losing the cart on login.", "登录后购物车丢失。"),
        L("Double orders from repeated clicks.", "重复点击造成重复下单。"),
      ],
      fork: {
        question: L("Who can check out?", "谁可以下单结账？"),
        options: [
          option(
            "guest_ok",
            L("Guest checkout, optional account afterwards", "允许游客结账，事后可选注册"),
            L("Highest conversion; we keep orders linkable by email.", "转化率最高；订单通过邮箱关联。"),
            true,
          ),
          option(
            "login_required",
            L("Must sign in first", "必须先登录"),
            L("Simpler data, but lowers conversion.", "数据更简单，但会降低转化。"),
          ),
        ],
      },
      artifacts: ["Cart model", "Checkout flow"],
      dependsOn: ["catalog_model"],
      keywords: ["cart", "checkout", "购物车", "结账", "下单", "加购"],
      evidenceHints: ["cart", "checkout"],
    },
    {
      id: "pricing_promotions",
      phase: "core",
      priority: 3,
      decisionClass: "directional",
      title: L("Pricing & promotions", "价格与优惠"),
      whyItMatters: L(
        "Coupons and discounts drive sales but stacking rules are a classic source of revenue leaks.",
        "优惠券、满减能拉动销量，但叠加规则没定清楚很容易亏钱。",
      ),
      standardPractice:
        "Keep list price and sale price separate. Discounts are applied server-side in a defined order (item discounts, then order discounts, then shipping) with explicit stackability flags, usage limits, validity windows and minimum spend. Snapshot applied discounts onto the order.",
      commonPitfalls: [
        L("Unlimited stacking of coupons.", "优惠券可无限叠加。"),
        L("Negative totals from over-discounting.", "优惠过度导致订单金额为负。"),
      ],
      fork: {
        question: L("How much promotion do you need at launch?", "上线时需要多复杂的优惠？"),
        options: [
          option(
            "coupons_basic",
            L("Coupon codes + simple rules (min spend, expiry, usage limit)", "优惠码 + 简单规则（门槛、有效期、次数限制）"),
            L("Covers most launches; one coupon per order.", "覆盖大多数上线需求；每单限用一张。"),
            true,
          ),
          option(
            "none",
            L("No promotions yet", "暂时不做优惠"),
            L("Fastest; promotions can be added later without data changes if prices are stored cleanly.", "最快；价格存储规范的话，以后加优惠不需要改数据。"),
          ),
          option(
            "engine",
            L("Full promotion engine (BOGO, tiers, bundles)", "完整营销引擎（买赠、阶梯、组合）"),
            L("Large scope; usually unnecessary before product-market fit.", "范围很大，验证市场前通常没必要。"),
          ),
        ],
      },
      artifacts: ["Discount rules"],
      dependsOn: ["catalog_model"],
      keywords: ["price", "pricing", "coupon", "discount", "promotion", "promo", "优惠", "折扣", "价格", "满减", "促销", "会员价", "优惠券"],
      evidenceHints: ["coupon", "promo", "discount", "pricing"],
    },
    {
      id: "inventory",
      phase: "core",
      priority: 5,
      decisionClass: "risky",
      title: L("Inventory & overselling", "库存与超卖"),
      whyItMatters: L(
        "Selling stock you do not have means refunds, angry customers and platform penalties.",
        "卖出了没有的货，就是退款、投诉和平台处罚；高峰期尤其容易超卖。",
      ),
      standardPractice:
        "Track stock per SKU. Decrement atomically (conditional UPDATE or row lock) so two buyers cannot take the last unit. For paid flows, reserve stock at order creation, confirm on payment, and release on timeout/cancel via a scheduled job. Keep an inventory movement log. Show low-stock and sold-out states.",
      commonPitfalls: [
        L("Read-then-write stock updates that race.", "先读后写更新库存，并发下会超卖。"),
        L("Never releasing reserved stock from abandoned orders.", "未支付订单占用的库存永远不释放。"),
      ],
      fork: {
        question: L("How strict should stock handling be?", "库存要管得多严？"),
        options: [
          option(
            "reserve_confirm",
            L("Reserve on order, confirm on payment, release on timeout", "下单预占，支付后确认，超时释放"),
            L("Prevents overselling; needs a timeout job.", "能防超卖；需要一个超时释放任务。"),
            true,
          ),
          option(
            "decrement_on_order",
            L("Deduct immediately when the order is placed", "下单即扣减"),
            L("Simple, but abandoned orders lock stock until cancelled.", "简单，但未支付订单会一直占库存，直到取消。"),
          ),
          option(
            "no_tracking",
            L("Do not track stock (made-to-order / digital)", "不管库存（定制/数字商品）"),
            L("Only safe when you can always fulfil.", "只有总能履约时才安全。"),
          ),
        ],
      },
      artifacts: ["Inventory model", "Reservation job"],
      dependsOn: ["catalog_model"],
      keywords: ["stock", "inventory", "oversell", "库存", "超卖", "缺货", "预占", "秒杀"],
      evidenceHints: ["inventory", "stock"],
    },
    {
      id: "orders_state_machine",
      phase: "core",
      priority: 5,
      decisionClass: "routine",
      title: L("Order lifecycle", "订单状态机"),
      whyItMatters: L(
        "A clear set of order states keeps payments, shipping and refunds consistent and supportable.",
        "订单状态定义清楚，支付、发货、退款才不会互相打架，客服也好处理。",
      ),
      standardPractice:
        "Explicit order state machine: pending_payment, paid, fulfilling, shipped, completed, cancelled, refunded (plus partial refund). Only allow defined transitions; every transition writes an event log with actor and time. Snapshot product name, price, address on the order (do not rely on live catalog). Human-readable order number separate from the primary key.",
      commonPitfalls: [
        L("Free-form status strings with no transition rules.", "状态是随意字符串，没有流转规则。"),
        L("Orders that change when the product price changes.", "商品改价后历史订单金额跟着变。"),
      ],
      defaultChoice: L(
        "States: pending payment → paid → shipped → completed, plus cancelled/refunded; transitions are validated and logged; orders snapshot price and address.",
        "状态：待付款 → 已付款 → 已发货 → 已完成，另有已取消/已退款；流转有校验并记录日志；订单保存价格与地址快照。",
      ),
      artifacts: ["Order state diagram", "Order event log"],
      dependsOn: ["cart_checkout"],
      keywords: ["order", "orders", "order status", "订单", "订单状态", "下单"],
      evidenceHints: ["order"],
    },
    {
      id: "payments",
      phase: "core",
      priority: 5,
      decisionClass: "risky",
      title: L("Payments & reconciliation", "支付与对账"),
      whyItMatters: L(
        "Payment bugs mean lost money or double charges, and handling card data yourself brings heavy compliance duties.",
        "支付出错就是丢钱或重复扣款；自己处理银行卡信息还要背上沉重的合规责任。",
      ),
      standardPractice:
        "Use a hosted payment page or provider SDK so card numbers never touch your servers (Stripe, Alipay, WeChat Pay, etc. depending on market). Confirm payment via signed server-to-server webhooks, not the browser redirect. Make webhook handling idempotent. Store provider transaction ids; support refunds through the provider; run a daily reconciliation between orders and provider records.",
      commonPitfalls: [
        L("Marking orders paid based on the front-end redirect.", "只凭前端跳转回来就标记已支付。"),
        L("Non-idempotent webhooks causing double fulfilment.", "回调没做幂等，导致重复发货。"),
        L("Collecting card numbers in your own form.", "自己做表单收银行卡号。"),
      ],
      fork: {
        question: L("How should customers pay?", "顾客怎么付款？"),
        options: [
          option(
            "hosted_provider",
            L("Hosted provider checkout (Stripe / Alipay / WeChat Pay)", "第三方托管收银台（Stripe / 支付宝 / 微信支付）"),
            L("We never touch card data; fastest and safest.", "我们不接触卡号，最快也最安全。"),
            true,
          ),
          option(
            "custom_form",
            L("Own payment form with provider API", "自建支付表单 + 支付接口"),
            L("More control but much more security/compliance work.", "更灵活，但安全与合规工作量大很多。"),
          ),
          option(
            "offline_cod",
            L("Cash on delivery / offline payment", "货到付款 / 线下支付"),
            L("No gateway, but higher refusal and manual reconciliation.", "无需支付接口，但拒收率高且要手工对账。"),
          ),
        ],
      },
      artifacts: ["Payment flow", "Webhook handler", "Reconciliation report"],
      dependsOn: ["orders_state_machine"],
      keywords: ["payment", "pay", "stripe", "alipay", "wechat pay", "paypal", "refund", "支付", "付款", "微信支付", "支付宝", "收款", "对账", "回调"],
      evidenceHints: ["payment", "stripe", "alipay", "wechatpay", "webhook"],
    },
    {
      id: "fulfillment_shipping",
      phase: "core",
      priority: 4,
      decisionClass: "directional",
      title: L("Shipping & fulfillment", "运费与发货履约"),
      whyItMatters: L(
        "Shipping cost and delivery promises are top reasons customers abandon carts or complain.",
        "运费和送达时间是顾客放弃下单和投诉的主要原因，要提前定规则。",
      ),
      standardPractice:
        "Shipping methods with rate rules (flat, free over threshold, by weight/region). Store weight/dimensions on SKUs if rates depend on them. Fulfilment record per order (carrier, tracking number, shipped time) with a tracking link in notifications. Support partial shipments only if truly needed.",
      commonPitfalls: [
        L("Revealing shipping cost only at the last step.", "到最后一步才显示运费。"),
        L("No tracking numbers on orders.", "订单上没有物流单号。"),
      ],
      fork: {
        question: L("How will you charge for shipping?", "运费怎么收？"),
        options: [
          option(
            "flat_free_threshold",
            L("Flat rate with free-shipping threshold", "统一运费 + 满额包邮"),
            L("Easy to explain and implement.", "规则简单，容易实现，也容易向顾客解释。"),
            true,
          ),
          option(
            "rate_table",
            L("Rate table by weight / region", "按重量 / 地区的运费模板"),
            L("More accurate; needs weight data and a rules UI.", "更精确；需要重量数据和规则配置界面。"),
          ),
          option(
            "carrier_api",
            L("Live carrier rates via API", "对接物流商接口实时报价"),
            L("Most accurate; extra integration and failure handling.", "最精确；要额外对接并处理接口失败。"),
          ),
          option(
            "no_shipping",
            L("No physical shipping (digital goods)", "无需物流（数字商品）"),
          ),
        ],
      },
      artifacts: ["Shipping rules", "Fulfilment record"],
      dependsOn: ["orders_state_machine"],
      keywords: ["shipping", "logistics", "delivery", "freight", "carrier", "tracking", "运费", "物流", "发货", "快递", "配送", "包邮"],
      evidenceHints: ["shipping", "logistics", "delivery", "fulfillment"],
    },
    {
      id: "after_sales",
      phase: "core",
      priority: 3,
      decisionClass: "directional",
      title: L("Returns & refunds", "退货退款与售后"),
      whyItMatters: L(
        "A clear after-sales policy builds trust and keeps support load predictable.",
        "清晰的售后政策能建立信任，也让客服工作量可控。",
      ),
      standardPractice:
        "Return/refund request tied to an order item with reason and status (requested, approved, received, refunded, rejected). Refund through the original payment provider; support partial refunds. Restock only when the returned item is inspected. Policy text visible on product and checkout pages.",
      commonPitfalls: [
        L("Refunds done outside the payment provider with no record.", "在支付渠道外手工退款，没有记录。"),
        L("Restocking returned items automatically without inspection.", "退货未验货就自动回库存。"),
      ],
      fork: {
        question: L("What after-sales policy do you offer?", "提供什么样的售后政策？"),
        options: [
          option(
            "return_window",
            L("Return & refund within a window (e.g. 7 days)", "限期内退货退款（如 7 天）"),
            L("Standard consumer expectation; needs a request/approval flow.", "符合消费者通常预期；需要申请/审核流程。"),
            true,
          ),
          option(
            "cancel_only",
            L("Cancel before shipping only", "仅支持发货前取消"),
            L("Simplest; suitable for custom or perishable goods.", "最简单；适合定制或易腐商品。"),
          ),
          option(
            "full_rma",
            L("Returns, exchanges and partial refunds", "退货、换货、部分退款全支持"),
            L("Most complete; larger scope.", "最完整，范围更大。"),
          ),
        ],
      },
      artifacts: ["After-sales flow", "Policy page"],
      dependsOn: ["orders_state_machine", "payments"],
      keywords: ["refund", "returns", "return policy", "after-sales", "aftersales", "退款", "退货", "售后", "换货"],
      evidenceHints: ["refund", "aftersale", "rma"],
    },
    {
      id: "search_discovery",
      phase: "core",
      priority: 3,
      decisionClass: "routine",
      title: L("Search, filters & sorting", "搜索、筛选与排序"),
      whyItMatters: L(
        "Shoppers who can't find products leave; basic discovery is expected even in a small store.",
        "找不到商品的顾客会直接离开，哪怕是小店，基础的搜索和筛选也是标配。",
      ),
      standardPractice:
        "Category navigation, keyword search (start with database text search; move to a search engine only when the catalog is large), filters on structured attributes and price range, and sorting (newest, price, popularity). Paginate, keep filter state in the URL, handle empty results gracefully.",
      commonPitfalls: [
        L("Adding a search engine before the catalog needs one.", "商品还很少就上搜索引擎，徒增复杂度。"),
        L("Filter state lost on refresh.", "刷新后筛选条件丢失。"),
      ],
      defaultChoice: L(
        "Category navigation, keyword search on the database, price/attribute filters, sort by newest/price/popularity, URL-based filter state.",
        "类目导航、基于数据库的关键词搜索、价格/属性筛选、按新品/价格/热度排序，筛选条件写入 URL。",
      ),
      artifacts: ["Listing page", "Search endpoint"],
      dependsOn: ["catalog_model"],
      keywords: ["search", "filter", "sort", "listing", "搜索", "筛选", "排序", "推荐", "商品列表"],
      evidenceHints: ["search", "filter"],
    },
    {
      id: "reviews_ugc",
      phase: "growth",
      priority: 2,
      decisionClass: "routine",
      title: L("Reviews & ratings", "评价与晒单"),
      whyItMatters: L(
        "Reviews are social proof and strongly lift conversion — but need moderation.",
        "评价是最有效的社交背书，能明显提升转化，但需要审核防刷。",
      ),
      standardPractice:
        "Only verified purchasers can review; one review per order item; rating plus text and optional images; moderation queue and report button; aggregate rating cached on the product.",
      commonPitfalls: [
        L("Allowing anyone to post, inviting spam.", "谁都能发评价，刷单和垃圾内容泛滥。"),
      ],
      defaultChoice: L(
        "Verified-purchase reviews with rating, text and images, moderated before display.",
        "仅已购买用户可评价（评分 + 文字 + 图片），审核后展示。",
      ),
      artifacts: ["Review model", "Moderation queue"],
      dependsOn: ["orders_state_machine"],
      keywords: ["review", "rating", "comment", "ugc", "评价", "评论", "晒单", "评分"],
      evidenceHints: ["review", "rating"],
    },
    {
      id: "notifications",
      phase: "growth",
      priority: 3,
      decisionClass: "routine",
      title: L("Transactional notifications", "订单通知（邮件 / 短信）"),
      whyItMatters: L(
        "Order confirmations and shipping updates reassure customers and cut 'where is my order' support requests.",
        "订单确认和发货通知能让顾客放心，也能大幅减少“我的订单到哪了”的客服咨询。",
      ),
      standardPractice:
        "Templated transactional messages for order confirmation, payment received, shipped (with tracking), refund processed, password reset. Send via a queue with retries; log delivery status. Marketing messages require explicit opt-in and an unsubscribe link.",
      commonPitfalls: [
        L("Sending inside the request cycle so failures break checkout.", "在下单请求里同步发邮件，邮件失败导致下单失败。"),
        L("Mixing marketing with transactional emails without consent.", "未经同意把营销邮件混进订单通知。"),
      ],
      defaultChoice: L(
        "Queued transactional emails (confirmation, shipped, refund, password reset) with retries; marketing only with opt-in.",
        "通过队列发送订单确认、发货、退款、重置密码邮件并支持重试；营销类邮件必须用户同意。",
      ),
      artifacts: ["Email templates", "Notification queue"],
      dependsOn: ["orders_state_machine"],
      keywords: ["email", "sms", "notification", "mailer", "通知", "邮件", "短信", "站内信"],
      evidenceHints: ["email", "notification", "mailer"],
    },
    {
      id: "analytics_funnel",
      phase: "growth",
      priority: 3,
      decisionClass: "routine",
      title: L("Analytics & conversion funnel", "数据埋点与转化漏斗"),
      whyItMatters: L(
        "You cannot improve what you do not measure: where do visitors drop between viewing and paying?",
        "不测量就没法优化：访客在“看商品 → 加购 → 结账 → 付款”哪一步流失了？",
      ),
      standardPractice:
        "Instrument the funnel: product view, add to cart, begin checkout, payment success. Track revenue, AOV, conversion rate, repeat rate. Server-side events for purchases (more reliable than client). Respect consent and privacy rules; do not log personal data in analytics.",
      commonPitfalls: [
        L("Only client-side purchase tracking that ad-blockers drop.", "只在前端统计购买，会被广告拦截丢数据。"),
        L("Putting personal data into analytics events.", "把个人信息写进埋点。"),
      ],
      defaultChoice: L(
        "Track the core funnel (view → add to cart → checkout → paid) with server-side purchase events and a small metrics dashboard; no personal data in events.",
        "埋点核心漏斗（浏览 → 加购 → 结账 → 支付成功），购买事件由服务端上报，配一个简易指标看板，事件中不含个人信息。",
      ),
      artifacts: ["Event spec", "Metrics dashboard"],
      dependsOn: ["cart_checkout"],
      keywords: ["analytics", "tracking", "funnel", "conversion", "metrics", "埋点", "转化", "数据分析", "统计", "漏斗"],
      evidenceHints: ["analytics", "tracking", "metrics"],
    },
    {
      id: "marketing_seo",
      phase: "growth",
      priority: 2,
      decisionClass: "routine",
      title: L("SEO & sharing", "SEO 与分享"),
      whyItMatters: L(
        "Search and social traffic are cheap acquisition channels for a new store.",
        "搜索和社交分享是新店最便宜的获客渠道，页面基础没做好会白白错过。",
      ),
      standardPractice:
        "Readable URLs with slugs, unique title/meta per product and category page, canonical URLs, sitemap.xml and robots.txt, Product structured data (JSON-LD) with price and availability, Open Graph images for sharing, fast server-rendered or pre-rendered product pages.",
      commonPitfalls: [
        L("Client-only rendering that search engines cannot read.", "纯前端渲染，搜索引擎抓不到内容。"),
        L("Duplicate pages from filters with no canonical.", "筛选页产生大量重复页面却没设 canonical。"),
      ],
      defaultChoice: L(
        "Slug URLs, per-page meta, canonical links, sitemap/robots, Product JSON-LD and Open Graph images on server-rendered product pages.",
        "语义化 URL、每页独立 meta、canonical、sitemap/robots、商品 JSON-LD 与分享封面，商品页做服务端渲染。",
      ),
      artifacts: ["SEO checklist", "Sitemap"],
      dependsOn: ["catalog_model"],
      keywords: ["seo", "sitemap", "meta", "landing", "open graph", "营销", "落地页", "分享", "搜索引擎"],
      evidenceHints: ["seo", "sitemap", "robots"],
    },
    {
      id: "security_privacy",
      phase: "launch",
      priority: 5,
      decisionClass: "risky",
      title: L("Security & customer privacy", "安全与用户隐私"),
      whyItMatters: L(
        "A store holds customer identities, addresses and payment-adjacent data; a breach destroys trust and brings legal liability.",
        "商店掌握顾客身份、地址和支付相关数据，一次泄露既毁信任又有法律责任。",
      ),
      standardPractice:
        "HTTPS everywhere, hashed passwords, CSRF/XSS/SQL-injection protection, rate limiting and bot protection on login/checkout/coupon endpoints, least-privilege roles for admin, secrets in environment (never in repo), minimal personal-data retention, privacy policy and cookie consent where required, regular dependency updates and backups.",
      commonPitfalls: [
        L("Coupon/login endpoints with no rate limit.", "登录和优惠券接口没有限流，被刷。"),
        L("Secrets committed to the repository.", "密钥提交进代码仓库。"),
        L("Logging full personal data and payment payloads.", "日志里记录完整个人信息和支付报文。"),
      ],
      fork: {
        question: L("What security level do you want at launch?", "上线时要做到什么安全级别？"),
        options: [
          option(
            "baseline",
            L("Standard baseline (HTTPS, hashing, rate limits, roles)", "标准基线（HTTPS、加密存储、限流、权限分级）"),
            L("What every public store needs; strongly recommended.", "任何对外营业的商店都该有的底线，强烈建议。"),
            true,
          ),
          option(
            "hardened",
            L("Hardened (plus bot protection, 2FA for admin, alerts)", "加强（再加机器人防护、后台二次验证、告警）"),
            L("Higher protection; more setup effort.", "防护更强，配置工作量更大。"),
          ),
          option(
            "demo_only",
            L("Skip for now (internal demo only, not for real customers)", "暂不处理（仅内部演示，不能面向真实顾客）"),
            L("Do not go live with this choice.", "选这个就不能真正上线。"),
          ),
        ],
      },
      artifacts: ["Security checklist", "Privacy policy"],
      dependsOn: ["user_accounts", "payments"],
      keywords: ["security", "privacy", "gdpr", "permission", "pci", "rate limit", "csrf", "安全", "隐私", "权限", "风控", "防刷", "合规"],
      evidenceHints: ["security", "rbac", "ratelimit", "csrf"],
    },
    {
      id: "tax_compliance",
      phase: "launch",
      priority: 3,
      decisionClass: "risky",
      title: L("Tax, invoices & legal pages", "税务、发票与合规页面"),
      whyItMatters: L(
        "Selling to real customers means tax rules, receipts and legal pages — getting them wrong creates legal risk.",
        "面向真实顾客销售就涉及税务、发票和合规声明，做错会有法律风险。",
      ),
      standardPractice:
        "Decide whether prices are shown tax-inclusive or exclusive for the target region; compute tax per rules of the destination; store tax breakdown on orders; provide receipts/invoices; publish terms of service, privacy policy, return policy and contact details. Use a tax service for multi-region VAT/sales tax instead of hand-rolling rates. This is not legal advice; confirm with a professional.",
      commonPitfalls: [
        L("Hand-coding tax rates that change.", "手写会变化的税率。"),
        L("No terms/privacy pages at launch.", "上线时没有条款和隐私政策页面。"),
      ],
      fork: {
        question: L("How much tax handling do you need now?", "现在需要处理多少税务？"),
        options: [
          option(
            "inclusive_invoice",
            L("Tax-inclusive prices + invoice/receipt on request", "含税价展示 + 按需开具发票/收据"),
            L("Right-sized for a single-region launch.", "适合单地区上线的规模。"),
            true,
          ),
          option(
            "not_yet",
            L("Not yet (testing / very small scale)", "暂不涉及（测试或极小规模）"),
            L("Revisit before taking real orders.", "接真实订单前需要回头处理。"),
          ),
          option(
            "tax_engine",
            L("Multi-region tax via a tax service", "借助税务服务处理多地区税"),
            L("Needed for cross-border selling; extra integration.", "跨境销售才需要；需要额外对接。"),
          ),
        ],
      },
      artifacts: ["Tax decision", "Legal pages"],
      dependsOn: ["target_market", "payments"],
      keywords: ["tax", "vat", "invoice", "receipt", "terms", "税", "发票", "合规", "隐私政策", "条款"],
      evidenceHints: ["tax", "invoice", "vat", "terms"],
    },
    {
      id: "performance_reliability",
      phase: "launch",
      priority: 3,
      decisionClass: "routine",
      title: L("Performance & reliability", "性能与稳定性"),
      whyItMatters: L(
        "Slow pages cut conversion and outages on sale days cost real money.",
        "页面慢会直接降低转化，大促当天宕机损失的是真金白银。",
      ),
      standardPractice:
        "Optimised and lazy-loaded images via a CDN, database indexes on lookup/filter columns, caching of catalog reads, idempotent critical endpoints (order, payment), error monitoring and uptime alerts, automated database backups with a tested restore, and a basic load test before big campaigns.",
      commonPitfalls: [
        L("Full-size uncompressed product images.", "商品图原图直出，页面巨慢。"),
        L("Backups that were never test-restored.", "有备份但从没演练过恢复。"),
      ],
      defaultChoice: L(
        "CDN + compressed lazy images, indexed queries, cached catalog reads, error monitoring with alerts, daily backups with a tested restore.",
        "CDN + 压缩懒加载图片、关键查询加索引、商品读缓存、错误监控与告警、每日备份并验证可恢复。",
      ),
      artifacts: ["Monitoring setup", "Backup runbook"],
      dependsOn: ["orders_state_machine"],
      keywords: ["performance", "scalable", "scale", "monitor", "backup", "cdn", "性能", "高并发", "监控", "备份", "大促"],
      evidenceHints: ["monitor", "sentry", "backup", "cache"],
    },
  ],
} as const;

/** Validated at module load so a malformed bundled playbook fails fast. */
export const ECOMMERCE_PLAYBOOK: DomainPlaybook = DomainPlaybookSchema.parse(
  RAW_ECOMMERCE_PLAYBOOK,
);
