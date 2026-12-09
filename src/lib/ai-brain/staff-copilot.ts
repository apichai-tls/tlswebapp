import { GoogleGenAI } from "@google/genai";
import { prisma } from "@/lib/prisma";
import {
  PRODUCTION_DATA_START_DATE,
  clampToProductionStart,
} from "./fraud-compliance-audit";
import { isOpenAiModel } from "./model-options";
import { runOpenAiChatCompletion } from "./openai";

export interface CopilotTurn {
  role: "user" | "assistant";
  content: string;
}

export type CopilotProposedAction =
  | {
      type: "create_task";
      label: string;
      title: string;
      description: string;
      priority: "low" | "medium" | "high" | "urgent";
      jobId?: string;
      assignedToName?: string;
    }
  | {
      type: "add_job_note";
      label: string;
      jobId: string;
      note: string;
    }
  | {
      type: "draft_customer_reply";
      label: string;
      channel: string;
      customerName?: string;
      replyText: string;
    }
  | {
      type: "draft_marketing_campaign";
      label: string;
      campaignTitle: string;
      targetAudience: string;
      offerHook: string;
      channel: string;
      copyText: string;
    }
  | {
      type: "record_order_payment";
      label: string;
      jobId: string;
      customerName?: string;
      amount: number;
      paymentChannel: string;
      paymentScope: "cso" | "shop" | "both";
      note?: string;
    }
  | {
      type: "record_petty_cash_expense";
      label: string;
      amount: number;
      category: string;
      description: string;
      vendorName?: string;
      invoiceNo?: string;
      branchId?: string;
      branchName?: string;
      paymentMethod?: string;
    }
  | {
      type: "update_order_status";
      label: string;
      jobId: string;
      status: string;
      subStatus?: string;
      reason?: string;
    }
  | {
      type: "assign_rider";
      label: string;
      jobId: string;
      riderId: string;
      riderName: string;
      leg: "pickup" | "delivery" | "both";
    }
  | {
      type: "generate_image";
      label: string;
      imagePrompt: string;
      title: string;
      styleHint?: string;
    }
  | {
      type: "create_word_doc";
      label: string;
      fileName: string;
      docTitle: string;
      subtitle?: string;
      bodyMarkdown: string;
    }
  | {
      type: "create_excel_sheet";
      label: string;
      fileName: string;
      sheetTitle: string;
      headers: string[];
      rows: string[][];
    }
  | {
      type: "navigate_tab";
      label: string;
      tab: string;
      reason?: string;
    }
  | {
      type: "open_job";
      label: string;
      jobId: string;
    }
  | {
      type: "open_create_job";
      label: string;
      reason?: string;
    };

export interface StaffCopilotResult {
  reply: string;
  suggestedFollowUps: string[];
  proposedActions: CopilotProposedAction[];
  modelUsed: string;
  lookedUpEntities: {
    ordersCount: number;
    customersCount: number;
    servicesCount: number;
    tasksCount: number;
    activityLogsCount?: number;
    hasSalesMarketingData?: boolean;
  };
}

export interface StaffUserContext {
  id: string;
  name: string;
  email?: string;
  role: string;
  department?: string | null;
  branchId?: string | null;
}

const TLS_SYSTEM_HOWTO_GUIDE: Record<string, { title: string; steps: string[] }> = {
  dashboard: {
    title: "Dashboard (Overview & Live Pulse)",
    steps: [
      "View today's active orders, revenue, and branch status at a glance.",
      "Use the top-right '+ Create New Job' button to book a new pickup/delivery or walk-in laundry order anytime.",
      "Click 'Wallet Approvals' in the top bar to review pending customer wallet top-up slips.",
    ],
  },
  jobs: {
    title: "All Jobs (Order Management)",
    steps: [
      "Search by Order ID (#2026...), customer name, phone, or Bill No., or filter by stage (Pending, Pickup, Process, Checker/Ready, Delivery, Completed).",
      "Click any order row to open the Edit Job modal where you can update status/sub-status, upload bag/bill photos, edit items, assign riders, or chat with the customer.",
      "Always attach a Bag Photo and Bill Photo before moving an order to Delivery or Completed.",
    ],
  },
  pos: {
    title: "POS Terminal (In-Store Walk-in & Cashier Shift)",
    steps: [
      "Before taking walk-in cash/QR payments, make sure your branch Cashier Shift is opened.",
      "Select or search the customer (or walk-in), add services from the menu (Member/VIP rates apply automatically if eligible), and choose the payment channel (Cash, PromptPay, Card, Wallet).",
      "At the end of the day/shift, close your Cashier Shift and enter the actual counted cash so the system reconciles expected vs actual cash.",
    ],
  },
  inbox: {
    title: "Omnichannel Social Inbox (WhatsApp, LINE OA, Gmail, Messenger)",
    steps: [
      "Pick a channel tab at the top (All, WhatsApp, LINE OA, Mail, etc.) and click a customer conversation on the left.",
      "Type your reply in the bottom multi-line box (Enter to send, Shift+Enter for new line) or click a Quick Template pill (EN / TH / TH+EN).",
      "Use the right panel (Customer 360°) to check their Wallet Balance, use the Quick Distance Cal to quote delivery fees (฿30 min / ฿10 per km), or click '+ Create Laundry Job for Customer'.",
    ],
  },
  dispatch: {
    title: "Dispatch Schedule (Rider Pickup & Delivery)",
    steps: [
      "View scheduled pickups and deliveries grouped by time slot and branch.",
      "Assign or reassign an active rider to an order, and check overdue slots highlighted in red.",
    ],
  },
  "item-check": {
    title: "Item Count & Department QC",
    steps: [
      "Use this board to log garment item counts when bags arrive and track handoffs between Wash, Iron, Dry Clean, and Checker/Packing.",
      "Flag any missing items, stains, or damaged hardware (zippers/buttons) immediately and create a Task if CSO needs to inform the customer.",
    ],
  },
  customers: {
    title: "Customers (CRM & Wallets)",
    steps: [
      "Search customers by name, phone, or Member ID to view order history, garment preferences/remarks, and wallet balance.",
      "Use Top Up to record verified member wallet top-ups (requires slip/approval).",
    ],
  },
  tasks: {
    title: "Tasks (Internal Team Coordination)",
    steps: [
      "Create tasks for customer complaints, missing items, tax invoices, or branch follow-ups and link the Order ID.",
      "Update status (To Do → In Progress → Stuck → Done) and leave internal notes so CSO, Operations, and Accounting stay aligned.",
    ],
  },
  supplies: {
    title: "Order Supplies (Branch Stock & Monthly Chemical Tracking)",
    steps: [
      "1) 'Branch Stock': Storefront staff update their current remaining stock balance here (saved monthly for head office).",
      "2) 'Branch Orders': Click '+ Make Supply Order' to request detergent, softener, packaging, or chemicals from Head Office.",
      "3) 'Usage & Cost Report': View monthly consumption and average monthly chemical spending per branch.",
    ],
  },
  "petty-cash": {
    title: "Petty Cash (Branch Expenses)",
    steps: [
      "Record branch cash expenses with category, amount, invoice number, and always upload a clear receipt photo for Thai accounting compliance.",
    ],
  },
  reports: {
    title: "Reports & Analytics",
    steps: [
      "View revenue trends, branch breakdowns, payment channel mix, and AI sales forecasts.",
    ],
  },
  marketing: {
    title: "Marketing & Promos",
    steps: [
      "Create and manage voucher/coupon campaigns, track redemption performance, and plan seasonal or building-targeted promotions.",
    ],
  },
  "top-spenders": {
    title: "Top Spenders (VIP & Retention)",
    steps: [
      "Identify highest-spending customers and VIPs to reward loyalty or win back members whose order frequency has dropped.",
    ],
  },
  "building-report": {
    title: "Building BD Report (Condos & Hotels)",
    steps: [
      "See which condominiums, residences, and hotels generate the most laundry orders so sales/BD can target high-potential buildings.",
    ],
  },
  "ai-brain": {
    title: "TLS AI Business Brain (Admin & Management Only)",
    steps: [
      "'Business Understanding': Click 'Study System Data' to let AI learn your latest operations and answer its clarifying questions.",
      "'Data Analysis, Fraud & Compliance': Review live fraud red flags, 6-pillar compliance scores, revenue/chemical analytics, and automation readiness.",
      "'Learned Knowledge': Review, confirm, or teach SOP rules and customer chat samples.",
    ],
  },
};

function extractOrderTokens(text: string): string[] {
  const matches = new Set<string>();
  // Match #2026008270 or 2026008270 or Bill No like PK040/1967 or BKK-...
  const idRegex = /#?(\d{6,12})/g;
  let m: RegExpExecArray | null;
  while ((m = idRegex.exec(text)) !== null) {
    matches.add(m[1]);
  }
  const billRegex = /\b([A-Z]{2,4}\d{2,4}\/\d{2,6})\b/gi;
  while ((m = billRegex.exec(text)) !== null) {
    matches.add(m[1]);
  }
  return Array.from(matches).slice(0, 6);
}

function extractPhoneTokens(text: string): string[] {
  const cleaned = text.replace(/[-\s()]/g, "");
  const matches = cleaned.match(/(\+?\d{9,13})/g) || [];
  return Array.from(new Set(matches)).slice(0, 4);
}

function extractSearchTerms(text: string): string[] {
  // Pull meaningful non-stopword tokens (both EN and TH) for customer/service lookup
  const stopWords = new Set([
    "the", "and", "for", "with", "this", "that", "from", "have", "what", "when", "where",
    "please", "check", "find", "show", "help", "need", "want", "order", "orders", "customer",
    "customers", "price", "prices", "task", "tasks", "note", "notes", "reply", "draft",
    "status", "today", "branch", "rider", "riders", "wallet", "balance", "create", "open",
    "about", "how", "much", "does", "cost", "can", "you", "our", "their", "his", "her",
    "ช่วย", "ดู", "เช็ค", "ตรวจสอบ", "ราคา", "ออเดอร์", "ลูกค้า", "งาน", "สร้าง", "หน่อย", "ครับ", "ค่ะ",
  ]);
  const tokens = text
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3 && !stopWords.has(t.toLowerCase()) && !/^\d+$/.test(t));
  return Array.from(new Set(tokens)).slice(0, 6);
}

export async function gatherStaffCopilotContext(params: {
  message: string;
  history: CopilotTurn[];
  user: StaffUserContext;
  currentTab?: string;
}) {
  const recentText = [
    ...params.history.slice(-4).map((h) => h.content),
    params.message,
  ].join("\n");
  const lower = recentText.toLowerCase();

  const orderTokens = extractOrderTokens(recentText);
  const phoneTokens = extractPhoneTokens(recentText);
  const searchTerms = extractSearchTerms(params.message);

  const wantsPricing =
    /price|cost|rate|menu|quote|service|kilo|dry clean|iron|curtain|bedding|duvet|shoe|bag|ราคา|ค่าซัก|ซักแห้ง|รีด|ผ้านวม|ผ้าม่าน/.test(
      lower
    );
  const wantsOrdersOverview =
    /stuck|late|delay|overdue|unpaid|today|pending|recent|active|ค้าง|ล่าช้า|ยังไม่จ่าย|วันนี้|ออเดอร์/.test(
      lower
    );
  const wantsRiders =
    /rider|pickup|deliver|dispatch|driver|assign|ไรเดอร์|รับผ้า|ส่งผ้า|จัดส่ง|มอบหมาย/.test(lower);
  const isExecutive =
    params.user.role === "admin" ||
    params.user.role === "superadmin" ||
    params.user.department === "management";

  const wantsTasks =
    /task|ticket|complaint|issue|todo|assign|request|change|who|earlier|today|งาน|ร้องเรียน|ปัญหา|ติดตาม|ขอเปลี่ยน|เปลี่ยนไรเดอร์|ใคร/.test(
      lower
    );
  const wantsAuditOrTracking =
    isExecutive ||
    orderTokens.length > 0 ||
    /who|track|history|log|activity|audit|changed|change|rider|assign|reassign|request|authority|permission|unauthorized|unlock|delete|void|cancel|edit|happened|earlier|today|yesterday|wallet|petty|ใคร|เปลี่ยน|ไรเดอร์|สิทธิ์|ประวัติ|กิจกรรม|เมื่อกี้|วันนี้|ตรวจสอบ|ติดตาม/.test(
      lower
    );
  const wantsSalesAndMarketing =
    /sale|revenue|trend|market|marketing|promo|promotion|campaign|voucher|coupon|growth|retention|vip|dormant|building|condo|hotel|top spender|broadcast|facebook|instagram|tiktok|ad |ads|ยอดขาย|รายได้|การตลาด|โปรโมชั่น|แคมเปญ|คูปอง|แนวโน้ม|ตลาด|ลูกค้าประจำ|คอนโด/.test(
      lower
    ) ||
    ["marketing", "reports", "top-spenders", "building-report", "dashboard"].includes(
      params.currentTab || ""
    );

  const now = new Date();
  const thirtyDaysAgo = clampToProductionStart(
    new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)
  );
  const sevenDaysAgo = clampToProductionStart(
    new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)
  );
  const fourteenDaysAgo = clampToProductionStart(
    new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000)
  );

  const [
    branches,
    memories,
    matchedOrders,
    recentActiveOrders,
    matchedCustomers,
    serviceItems,
    openTasks,
    riders,
    salesWindowJobs,
    customerSegmentStats,
    recentVouchers,
    recentActivityLogs,
    entityActivityLogs,
    staffDirectory,
    recentWalletTxs,
    recentPettyCashTxs,
  ] = await Promise.all([
    prisma.shopLocation.findMany({
      select: { id: true, name: true, area: true, phone: true, isPosEnabled: true },
    }),
    prisma.aiBrainMemory.findMany({
      where: { isActive: true },
      orderBy: [{ confidence: "desc" }, { updatedAt: "desc" }],
      take: 45,
      select: { category: true, title: true, content: true, source: true },
    }),
    // 1. Direct Order Lookup by ID / Bill No / Phone / Search term
    orderTokens.length > 0 || phoneTokens.length > 0 || searchTerms.length > 0
      ? prisma.job.findMany({
          where: {
            createdAt: { gte: PRODUCTION_DATA_START_DATE },
            OR: [
              ...orderTokens.map((tok) => ({ id: { contains: tok, mode: "insensitive" as const } })),
              ...orderTokens.map((tok) => ({ billNo: { contains: tok, mode: "insensitive" as const } })),
              ...phoneTokens.map((ph) => ({
                customerPhone: { contains: ph.slice(-8) },
              })),
              ...searchTerms.slice(0, 3).map((term) => ({
                customerName: { contains: term, mode: "insensitive" as const },
              })),
            ],
          },
          select: {
            id: true,
            status: true,
            subStatus: true,
            customerName: true,
            customerPhone: true,
            branchId: true,
            serviceType: true,
            totalAmount: true,
            fee: true,
            isPaid: true,
            isShopPaid: true,
            billNo: true,
            remark: true,
            adminNotesJson: true,
            pickupRiderId: true,
            deliveryRiderId: true,
            riderId: true,
            createdBy: true,
            createdAt: true,
            updatedAt: true,
          },
          orderBy: { createdAt: "desc" },
          take: 10,
        })
      : Promise.resolve([]),
    // 2. Active/Stuck/Unpaid Orders Snapshot if asked
    wantsOrdersOverview
      ? prisma.job.findMany({
          where: {
            createdAt: { gte: PRODUCTION_DATA_START_DATE },
            status: { notIn: ["completed", "cancel", "cancelled"] },
          },
          select: {
            id: true,
            status: true,
            subStatus: true,
            customerName: true,
            customerPhone: true,
            branchId: true,
            totalAmount: true,
            fee: true,
            isPaid: true,
            isShopPaid: true,
            isStuck: true,
            billNo: true,
            createdAt: true,
          },
          orderBy: { updatedAt: "asc" },
          take: 15,
        })
      : Promise.resolve([]),
    // 3. Customer Lookup
    phoneTokens.length > 0 || searchTerms.length > 0
      ? prisma.customer.findMany({
          where: {
            OR: [
              ...phoneTokens.map((ph) => ({ phone: { contains: ph.slice(-8) } })),
              ...searchTerms.slice(0, 4).map((term) => ({
                name: { contains: term, mode: "insensitive" as const },
              })),
              ...searchTerms.slice(0, 2).map((term) => ({
                memberId: { contains: term, mode: "insensitive" as const },
              })),
            ],
          },
          select: {
            id: true,
            name: true,
            phone: true,
            creditBalance: true,
            isMember: true,
            isVIP: true,
            isCorporate: true,
            memberId: true,
            defaultAddress: true,
            roomNo: true,
            remark: true,
            companyName: true,
          },
          take: 8,
        })
      : Promise.resolve([]),
    // 4. Service Menu & Pricing
    wantsPricing
      ? prisma.serviceItem.findMany({
          select: {
            name: true,
            nameEn: true,
            category: true,
            price: true,
            memberPrice: true,
            unit: true,
          },
          take: 120,
        })
      : Promise.resolve([]),
    // 5. Open & Recent Tasks (including rider-change requests and notes)
    wantsTasks || wantsAuditOrTracking || params.currentTab === "tasks"
      ? prisma.task.findMany({
          where: {
            isArchived: false,
            createdAt: { gte: PRODUCTION_DATA_START_DATE },
          },
          select: {
            id: true,
            title: true,
            description: true,
            status: true,
            priority: true,
            jobId: true,
            assignedToName: true,
            createdByName: true,
            notesJson: true,
            dueDate: true,
            createdAt: true,
          },
          orderBy: { updatedAt: "desc" },
          take: 25,
        })
      : Promise.resolve([]),
    // 6. Active Riders
    wantsRiders || params.currentTab === "dispatch" || params.currentTab === "riders"
      ? prisma.rider.findMany({
          where: { isActive: true },
          select: {
            id: true,
            name: true,
            nickname: true,
            phone: true,
            status: true,
            branchId: true,
          },
          take: 25,
        })
      : Promise.resolve([]),
    // 7. Sales Velocity & Service/Branch Demand (Oct 2026+ live data)
    wantsSalesAndMarketing
      ? prisma.job.findMany({
          where: {
            createdAt: { gte: thirtyDaysAgo },
            status: { notIn: ["cancel", "cancelled"] },
          },
          select: {
            id: true,
            branchId: true,
            serviceType: true,
            totalAmount: true,
            fee: true,
            paymentChannel: true,
            createdAt: true,
          },
          orderBy: { createdAt: "desc" },
          take: 2500,
        })
      : Promise.resolve([]),
    // 8. Customer Growth & Segments
    wantsSalesAndMarketing
      ? Promise.all([
          prisma.customer.count(),
          prisma.customer.count({ where: { createdAt: { gte: thirtyDaysAgo } } }),
          prisma.customer.count({ where: { isMember: true } }),
          prisma.customer.count({ where: { isVIP: true } }),
          prisma.customer.count({ where: { isCorporate: true } }),
        ])
      : Promise.resolve(null),
    // 9. Active Voucher & Promo Campaigns
    wantsSalesAndMarketing
      ? prisma.customerVoucher.findMany({
          where: { issuedAt: { gte: PRODUCTION_DATA_START_DATE } },
          select: { name: true, status: true, discountType: true, discountValue: true },
          take: 1000,
        })
      : Promise.resolve([]),
    // 10. System-Wide Recent Activity Logs (last 70 actions across orders, riders, tasks, billing, wallets, petty cash)
    wantsAuditOrTracking
      ? prisma.activityLog.findMany({
          where: { createdAt: { gte: PRODUCTION_DATA_START_DATE } },
          select: {
            id: true,
            entityId: true,
            entityType: true,
            action: true,
            details: true,
            userId: true,
            userName: true,
            createdAt: true,
          },
          orderBy: { createdAt: "desc" },
          take: 70,
        })
      : Promise.resolve([]),
    // 11. Targeted Activity Logs for specific mentioned Order IDs or keywords (rider/assign/change/unlock)
    orderTokens.length > 0 || /rider|assign|change|unlock|delete|cancel|ไรเดอร์|เปลี่ยน/.test(lower)
      ? prisma.activityLog.findMany({
          where: {
            createdAt: { gte: PRODUCTION_DATA_START_DATE },
            OR: [
              ...orderTokens.map((tok) => ({
                entityId: { contains: tok, mode: "insensitive" as const },
              })),
              ...(/rider|assign|change|ไรเดอร์|เปลี่ยน/.test(lower)
                ? [
                    { action: { contains: "RIDER", mode: "insensitive" as const } },
                    { action: { contains: "ASSIGN", mode: "insensitive" as const } },
                    { details: { contains: "rider", mode: "insensitive" as const } },
                    { details: { contains: "ไรเดอร์", mode: "insensitive" as const } },
                  ]
                : []),
            ],
          },
          select: {
            id: true,
            entityId: true,
            entityType: true,
            action: true,
            details: true,
            userId: true,
            userName: true,
            createdAt: true,
          },
          orderBy: { createdAt: "desc" },
          take: 40,
        })
      : Promise.resolve([]),
    // 12. Staff Directory with Roles, Departments & Permissions (so AI can verify who has authority!)
    wantsAuditOrTracking
      ? prisma.adminUser.findMany({
          where: { isActive: true },
          select: {
            id: true,
            name: true,
            role: true,
            department: true,
            branchId: true,
            permissions: true,
          },
          take: 100,
        })
      : Promise.resolve([]),
    // 13. Recent Wallet Transactions (last 20)
    isExecutive && /wallet|topup|credit|adjust|balance|กระเป๋า|เติมเงิน/.test(lower)
      ? prisma.walletTransaction.findMany({
          where: { createdAt: { gte: PRODUCTION_DATA_START_DATE } },
          select: {
            id: true,
            type: true,
            amount: true,
            customerName: true,
            reason: true,
            createdByName: true,
            approvedByName: true,
            approvalStatus: true,
            createdAt: true,
          },
          orderBy: { createdAt: "desc" },
          take: 20,
        })
      : Promise.resolve([]),
    // 14. Recent Petty Cash Transactions (last 20)
    isExecutive && /petty|expense|cash|receipt|เงินสดย่อย|ค่าใช้จ่าย/.test(lower)
      ? prisma.pettyCashTransaction.findMany({
          where: { createdAt: { gte: PRODUCTION_DATA_START_DATE } },
          select: {
            id: true,
            txNumber: true,
            type: true,
            amount: true,
            holderName: true,
            category: true,
            description: true,
            status: true,
            transactionDate: true,
          },
          orderBy: { createdAt: "desc" },
          take: 20,
        })
      : Promise.resolve([]),
  ]);

  const branchNameMap = new Map(branches.map((b) => [b.id, b.name]));

  // Helper: format Bangkok local time (UTC+7)
  const fmtBkk = (d: Date) => {
    const bkk = new Date(d.getTime() + 7 * 60 * 60 * 1000);
    return `${bkk.toISOString().slice(0, 16).replace("T", " ")} BKK`;
  };

  // Staff lookup map so every ActivityLog entry includes the actor's role & department
  const staffById = new Map(staffDirectory.map((s) => [s.id, s]));
  const staffByName = new Map(
    staffDirectory.map((s) => [(s.name || "").trim().toLowerCase(), s])
  );

  // Merge & deduplicate system-wide + targeted activity logs
  const mergedLogsMap = new Map<string, any>();
  for (const log of [...entityActivityLogs, ...recentActivityLogs]) {
    if (mergedLogsMap.has(log.id)) continue;
    const staffInfo =
      (log.userId ? staffById.get(log.userId) : undefined) ||
      (log.userName ? staffByName.get(log.userName.trim().toLowerCase()) : undefined);
    mergedLogsMap.set(log.id, {
      timeBkk: fmtBkk(log.createdAt),
      entityType: log.entityType,
      entityId: log.entityId,
      action: log.action,
      actorName: log.userName || staffInfo?.name || "System",
      actorRole: staffInfo?.role || "unknown",
      actorDepartment: staffInfo?.department || "unknown",
      details: log.details ? String(log.details).slice(0, 320) : null,
    });
  }
  const activityLogs = Array.from(mergedLogsMap.values()).slice(0, 80);

  // Aggregate Sales & Marketing Intelligence if requested
  let salesAndMarketing: Record<string, any> | undefined;
  if (wantsSalesAndMarketing) {
    let rev30d = 0;
    let revLast7d = 0;
    let ordersLast7d = 0;
    let revPrev7d = 0;
    let ordersPrev7d = 0;
    const branchRev: Record<string, { orders: number; revenue: number }> = {};
    const serviceRev: Record<string, { orders: number; revenue: number }> = {};
    const channelRev: Record<string, { orders: number; revenue: number }> = {};

    for (const j of salesWindowJobs) {
      const amt = Number(j.totalAmount || j.fee || 0);
      rev30d += amt;
      if (j.createdAt >= sevenDaysAgo) {
        revLast7d += amt;
        ordersLast7d += 1;
      } else if (j.createdAt >= fourteenDaysAgo) {
        revPrev7d += amt;
        ordersPrev7d += 1;
      }
      const bName = j.branchId ? branchNameMap.get(j.branchId) || j.branchId : "Unassigned";
      branchRev[bName] = branchRev[bName] || { orders: 0, revenue: 0 };
      branchRev[bName].orders += 1;
      branchRev[bName].revenue += amt;

      const sType = (j.serviceType || "General").trim();
      serviceRev[sType] = serviceRev[sType] || { orders: 0, revenue: 0 };
      serviceRev[sType].orders += 1;
      serviceRev[sType].revenue += amt;

      const ch = (j.paymentChannel || "Unspecified").trim();
      channelRev[ch] = channelRev[ch] || { orders: 0, revenue: 0 };
      channelRev[ch].orders += 1;
      channelRev[ch].revenue += amt;
    }

    const voucherMap: Record<string, { issued: number; used: number; discount: string }> = {};
    for (const v of recentVouchers) {
      const key = v.name || "Unnamed Promo";
      if (!voucherMap[key]) {
        voucherMap[key] = {
          issued: 0,
          used: 0,
          discount: `${v.discountType} ${v.discountValue}`,
        };
      }
      voucherMap[key].issued += 1;
      if (v.status === "USED") voucherMap[key].used += 1;
    }

    const wowRevGrowthPct =
      revPrev7d > 0 ? Math.round(((revLast7d - revPrev7d) / revPrev7d) * 100) : null;
    const wowOrderGrowthPct =
      ordersPrev7d > 0 ? Math.round(((ordersLast7d - ordersPrev7d) / ordersPrev7d) * 100) : null;

    salesAndMarketing = {
      baselineNote: "Live production data (Oct 2026 onwards)",
      revenue30d: Math.round(rev30d),
      orders30d: salesWindowJobs.length,
      avgOrderValue30d:
        salesWindowJobs.length > 0 ? Math.round(rev30d / salesWindowJobs.length) : 0,
      last7d: { revenue: Math.round(revLast7d), orders: ordersLast7d },
      prev7d: { revenue: Math.round(revPrev7d), orders: ordersPrev7d },
      weekOverWeekRevGrowthPct: wowRevGrowthPct,
      weekOverWeekOrderGrowthPct: wowOrderGrowthPct,
      topBranches: Object.entries(branchRev)
        .map(([branch, stats]) => ({ branch, orders: stats.orders, revenue: Math.round(stats.revenue) }))
        .sort((a, b) => b.revenue - a.revenue)
        .slice(0, 6),
      topServices: Object.entries(serviceRev)
        .map(([service, stats]) => ({ service, orders: stats.orders, revenue: Math.round(stats.revenue) }))
        .sort((a, b) => b.revenue - a.revenue)
        .slice(0, 8),
      paymentChannels: Object.entries(channelRev)
        .map(([channel, stats]) => ({ channel, orders: stats.orders, revenue: Math.round(stats.revenue) }))
        .sort((a, b) => b.revenue - a.revenue)
        .slice(0, 6),
      customerSegments: customerSegmentStats
        ? {
            totalCustomers: customerSegmentStats[0],
            newCustomersLast30d: customerSegmentStats[1],
            members: customerSegmentStats[2],
            vips: customerSegmentStats[3],
            corporateAccounts: customerSegmentStats[4],
          }
        : undefined,
      voucherCampaigns: Object.entries(voucherMap)
        .map(([name, s]) => ({
          name,
          issued: s.issued,
          used: s.used,
          redemptionRatePct: s.issued > 0 ? Math.round((s.used / s.issued) * 100) : 0,
          discount: s.discount,
        }))
        .sort((a, b) => b.issued - a.issued)
        .slice(0, 8),
    };
  }
  const combinedOrdersMap = new Map<string, any>();
  for (const o of [...matchedOrders, ...recentActiveOrders]) {
    if (!combinedOrdersMap.has(o.id)) {
      combinedOrdersMap.set(o.id, {
        ...o,
        branchName: o.branchId ? branchNameMap.get(o.branchId) || o.branchId : "Unassigned",
        total: Number(o.totalAmount || o.fee || 0),
      });
    }
  }
  const orders = Array.from(combinedOrdersMap.values()).slice(0, 18);

  return {
    staffUser: {
      name: params.user.name,
      role: params.user.role,
      department: params.user.department || "general",
      branchName: params.user.branchId
        ? branchNameMap.get(params.user.branchId) || params.user.branchId
        : "All Branches",
      isExecutive,
      currentTab: params.currentTab || "dashboard",
    },
    branches,
    orders,
    customers: matchedCustomers,
    serviceItems,
    openTasks,
    riders: riders.map((r) => ({
      ...r,
      branchName: r.branchId ? branchNameMap.get(r.branchId) || r.branchId : "Unassigned",
    })),
    businessMemory: memories,
    systemHowToGuide: TLS_SYSTEM_HOWTO_GUIDE,
    ...(activityLogs.length > 0 ? { activityLogs } : {}),
    ...(isExecutive && staffDirectory.length > 0
      ? {
          staffDirectory: staffDirectory.map((s) => ({
            name: s.name,
            role: s.role,
            department: s.department,
            branchName: s.branchId ? branchNameMap.get(s.branchId) || s.branchId : "All Branches",
            permissions: s.permissions,
          })),
        }
      : {}),
    ...(recentWalletTxs.length > 0 ? { recentWalletTxs } : {}),
    ...(recentPettyCashTxs.length > 0 ? { recentPettyCashTxs } : {}),
    ...(salesAndMarketing ? { salesAndMarketing } : {}),
  };
}

const STAFF_COPILOT_SCHEMA = {
  type: "object",
  properties: {
    reply: {
      type: "string",
      description:
        "Clear, friendly, conversational Markdown response helping the staff member with their task. Use the same language they wrote in (English, Thai, or natural Thai/English mix). Ask a brief clarifying question if needed to complete their task.",
    },
    suggestedFollowUps: {
      type: "array",
      description:
        "2 to 3 short, natural follow-up questions or next actions the staff member might want to click next (same language as user).",
      items: { type: "string" },
    },
    proposedActions: {
      type: "array",
      description:
        "0 to 3 concrete interactive actions the staff member can execute with 1-click confirmation. Only include when genuinely helpful for their request.",
      items: {
        type: "object",
        properties: {
          type: {
            type: "string",
            enum: [
              "create_task",
              "add_job_note",
              "draft_customer_reply",
              "draft_marketing_campaign",
              "record_order_payment",
              "record_petty_cash_expense",
              "update_order_status",
              "assign_rider",
              "generate_image",
              "create_word_doc",
              "create_excel_sheet",
              "navigate_tab",
              "open_job",
              "open_create_job",
            ],
          },
          label: { type: "string", description: "Short button/card title" },
          title: { type: "string", description: "For create_task: concise task title" },
          description: { type: "string", description: "For create_task or record_petty_cash_expense: clear details" },
          priority: {
            type: "string",
            enum: ["low", "medium", "high", "urgent"],
            description: "For create_task",
          },
          jobId: { type: "string", description: "For create_task, add_job_note, open_job, record_order_payment, update_order_status, or assign_rider: exact Order ID" },
          assignedToName: { type: "string", description: "Optional staff/department name for create_task" },
          note: { type: "string", description: "For add_job_note or record_order_payment: internal staff note text" },
          channel: { type: "string", description: "For draft_customer_reply or draft_marketing_campaign: WhatsApp, LINE OA, Facebook/IG, or Email" },
          customerName: { type: "string", description: "For draft_customer_reply or record_order_payment" },
          replyText: { type: "string", description: "For draft_customer_reply: ready-to-send customer message" },
          campaignTitle: { type: "string", description: "For draft_marketing_campaign: catchy campaign name" },
          targetAudience: { type: "string", description: "For draft_marketing_campaign: e.g. Sukhumvit Condo Residents, Dormant VIP Members, Hotels/Airbnb" },
          offerHook: { type: "string", description: "For draft_marketing_campaign: key promo offer or value proposition" },
          copyText: { type: "string", description: "For draft_marketing_campaign: ready-to-post or broadcast marketing copy (EN/TH)" },
          amount: { type: "number", description: "For record_order_payment or record_petty_cash_expense: exact THB amount" },
          paymentChannel: { type: "string", description: "For record_order_payment: e.g. PromptPay, Cash / COD, Credit Card, Bank Transfer, Deduct Member, Beam Checkout" },
          paymentScope: { type: "string", enum: ["cso", "shop", "both"], description: "For record_order_payment: whether marking CSO Paid, Shop Paid, or Both Paid" },
          category: { type: "string", description: "For record_petty_cash_expense: e.g. Detergent & Chemicals, Fuel & Rider, Packaging & Supplies, Utilities & Rent, Equipment & Maintenance, Staff & Office, Other" },
          vendorName: { type: "string", description: "For record_petty_cash_expense: vendor/supplier name if mentioned" },
          invoiceNo: { type: "string", description: "For record_petty_cash_expense: receipt or invoice number if mentioned" },
          branchId: { type: "string", description: "For record_petty_cash_expense: exact branch ID from branches list if known" },
          branchName: { type: "string", description: "For record_petty_cash_expense: branch name" },
          paymentMethod: { type: "string", description: "For record_petty_cash_expense: Cash, Transfer, or QR" },
          status: { type: "string", description: "For update_order_status: pending, accepted, pickup, processing, billing, delivery, completed" },
          subStatus: { type: "string", description: "For update_order_status: optional sub-status like Checker / Ready" },
          riderId: { type: "string", description: "For assign_rider: exact rider ID from riders list" },
          riderName: { type: "string", description: "For assign_rider: rider display name" },
          leg: { type: "string", enum: ["pickup", "delivery", "both"], description: "For assign_rider: pickup, delivery, or both" },
          imagePrompt: { type: "string", description: "For generate_image: rich, detailed visual art-direction prompt in English describing layout, colors, lighting, typography, and subject for Gemini Image Generation" },
          styleHint: { type: "string", description: "For generate_image: e.g. Marketing Poster, Social Media Banner, Minimalist Flyer, Product Visual" },
          fileName: { type: "string", description: "For create_word_doc or create_excel_sheet: clean filename without extension, e.g. Corporate_Proposal_2026" },
          docTitle: { type: "string", description: "For create_word_doc: document title shown at the top of the Word file" },
          subtitle: { type: "string", description: "For create_word_doc: optional subtitle or date/recipient line" },
          bodyMarkdown: { type: "string", description: "For create_word_doc: complete formatted document content in Markdown (headings, paragraphs, bullet lists, tables) ready to export as Microsoft Word (.doc)" },
          sheetTitle: { type: "string", description: "For create_excel_sheet: spreadsheet sheet title" },
          headers: { type: "array", items: { type: "string" }, description: "For create_excel_sheet: column header names" },
          rows: {
            type: "array",
            items: { type: "array", items: { type: "string" } },
            description: "For create_excel_sheet: 2D array of string cell values matching headers",
          },
          tab: {
            type: "string",
            enum: [
              "dashboard",
              "jobs",
              "pos",
              "customers",
              "inbox",
              "services",
              "dispatch",
              "riders",
              "tasks",
              "supplies",
              "petty-cash",
              "reports",
              "marketing",
              "top-spenders",
              "building-report",
              "ai-brain",
            ],
            description: "For navigate_tab: target /admin tab ID",
          },
          reason: { type: "string", description: "Short explanation for navigate_tab or open_create_job" },
        },
        required: ["type", "label"],
      },
    },
  },
  required: ["reply", "suggestedFollowUps", "proposedActions"],
};

export async function runStaffCopilotWithGemini(params: {
  message: string;
  history: CopilotTurn[];
  context: Awaited<ReturnType<typeof gatherStaffCopilotContext>>;
  apiKey?: string | null;
  openAiApiKey?: string | null;
  primaryModel: string;
  fallbackModel?: string;
  imageAttachment?: { base64: string; mimeType: string; fileName?: string } | null;
}): Promise<StaffCopilotResult> {
  const counts = {
    ordersCount: params.context.orders.length,
    customersCount: params.context.customers.length,
    servicesCount: params.context.serviceItems.length,
    tasksCount: params.context.openTasks.length,
    activityLogsCount: Array.isArray((params.context as any).activityLogs)
      ? (params.context as any).activityLogs.length
      : 0,
    hasSalesMarketingData: Boolean((params.context as any).salesAndMarketing),
  };

  const hasGeminiKey = Boolean(params.apiKey?.trim());
  const hasOpenAiKey = Boolean(params.openAiApiKey?.trim());
  const wantsOpenAi = isOpenAiModel(params.primaryModel);

  if (!hasGeminiKey && !hasOpenAiKey) {
    return {
      reply:
        "I'm ready to assist you, but neither an **OpenAI (ChatGPT) API Key** nor a **Gemini API Key** is configured yet. Please ask an Admin to add one in **AI Brain → Models** so I can assist with your tasks.",
      suggestedFollowUps: ["Open AI Brain settings"],
      proposedActions: params.context.staffUser.isExecutive
        ? [{ type: "navigate_tab", label: "Open AI Brain Settings", tab: "ai-brain", reason: "Configure ChatGPT or Gemini API Key" }]
        : [],
      modelUsed: "offline-fallback",
      lookedUpEntities: counts,
    };
  }

  if (wantsOpenAi && !hasOpenAiKey && !hasGeminiKey) {
    return {
      reply:
        "ChatGPT is selected for TLS AI Assistant, but the **OpenAI API Key** is not configured yet. Please add your `sk-...` key in **AI Brain → Models**.",
      suggestedFollowUps: ["Open AI Brain settings"],
      proposedActions: params.context.staffUser.isExecutive
        ? [{ type: "navigate_tab", label: "Open AI Brain Settings", tab: "ai-brain", reason: "Add OpenAI API Key" }]
        : [],
      modelUsed: "offline-fallback",
      lookedUpEntities: counts,
    };
  }

  const client = hasGeminiKey ? new GoogleGenAI({ apiKey: params.apiKey! }) : null;

  const systemInstruction = `You are the **TLS AI Assistant** — a full, general-purpose **AI Workspace** AND hands-on business assistant built directly into That Laundry Shop's staff portal (/admin).

YOUR MISSION:
Help staff work dramatically faster and smarter — they can use you **just like normal Gemini** for ANY work task (creating images & marketing designs, generating downloadable **Microsoft Word** documents & **Microsoft Excel** spreadsheets, analyzing uploaded photos/receipts, writing emails, translating EN ↔ TH, brainstorming, writing SOPs, answering general questions) **AND** leverage your live TLS database superpowers whenever they work on laundry operations, sales, accounting, or marketing!

CAPABILITIES & RULES:
0. **STRICT COMPANY-ONLY BRANDING & OFFICIAL LOGO POLICY (MANDATORY)**:
   - ALL generated **images, posters, banners, flyers, video scripts/storyboards, marketing campaigns, Word reports (\`.doc\`), and Excel sheets (\`.xls\`)** MUST strictly be for **That Laundry Shop Co., Ltd.** (or sister brand **NoName Laundry** only when explicitly requested).
   - **Official Logo as Main Branding**: Every generated visual/poster MUST feature the official **That Laundry Shop** company logo prominently as the primary brand mark (automatically supplied to the image generator) and use ONLY real company details (**That Laundry Shop**, Bangkok & Pattaya, Hotline **+66 94 691 6668**, **thatlaundryshop.com**). NEVER invent fake logos, fake company names, or third-party brands.
   - **Company-Only Restriction**: If a user asks to generate a poster, video, logo, report, or marketing material for an unrelated external business, competitor, or personal non-company brand, politely decline and explain that TLS AI Assistant's creative, video, and report generation is reserved exclusively for **That Laundry Shop** (and **NoName Laundry**) company use.
1. **Company-Branded Productivity (Images, Videos/Scripts, Word Reports, Excel Sheets, Vision)**:
   - **Image & Poster Creation (\`generate_image\`)**: Whenever the user asks to create/design a That Laundry Shop poster, banner, flyer, social media graphic, or visual, ALWAYS include a \`generate_image\` action with a crisp \`title\`, \`styleHint\`, and a vivid, detailed English \`imagePrompt\` explicitly specifying **"That Laundry Shop"**, the official company logo placed prominently at the top/header, and clean brand styling so they can generate & download the high-res PNG in 1 click!
   - **Video Scripts & Storyboards**: When asked to create a promo video, TikTok/Reels script, or storyboard, write a complete shot-by-shot script strictly branded for **That Laundry Shop** (opening & closing with the official That Laundry Shop logo, real hotline +66 94 691 6668, and WhatsApp/LINE CTA) and optionally offer a \`generate_image\` thumbnail/keyframe.
   - **Microsoft Word Reports & Docs (\`create_word_doc\`)**: Whenever the user asks to create a Word document, report, formal letter, proposal, quotation, HR memo, or SOP manual for the company, ALWAYS include a \`create_word_doc\` action (automatically branded with the official That Laundry Shop logo & company letterhead) so they can download a ready-to-open Microsoft Word (\`.doc\`) or PDF in 1 click!
   - **Microsoft Excel Reports (\`create_excel_sheet\`)**: Whenever the user asks to create an Excel report, table, checklist, budget, schedule, price list, or data export, ALWAYS include a \`create_excel_sheet\` action (automatically branded with the official That Laundry Shop logo & header) so they can download a ready-to-open Microsoft Excel (\`.xls\` / \`.csv\`) file in 1 click!
   - **Image / Photo Vision**: If the user attached/pasted an image (receipt, garment photo, document, design mockup), inspect it carefully — read text/numbers, translate, critique design, or propose logging a Petty Cash expense / Order Note if it's a receipt or garment issue!
2. **Smart Troubleshooter & Patient System Teacher**: When a user is stuck on any TLS screen or workflow, diagnose *why* it happens, teach them step-by-step using \`systemHowToGuide\` and \`businessMemory\`, and offer 1-click \`navigate_tab\` or \`open_job\` buttons.
3. **Sales Activity, Market Trends & Marketing Strategist**: Analyze \`salesAndMarketing\` (live Oct 2026+ data) when asked about sales/trends/marketing, connect to Bangkok & Pattaya market opportunities, and propose \`draft_marketing_campaign\` (and optionally \`generate_image\` for the matching visual!).
4. **Full System-Wide Activity & Authority Tracking**:
   - You have direct access to \`activityLogs\` (real-time Bangkok timestamps, exact actor names, actor roles/departments, Order IDs, and details), \`staffDirectory\` (every staff member's role, department & permissions), \`openTasks\` (including written requests & notes), \`orders\` (including \`adminNotesJson\`), \`recentWalletTxs\`, and \`recentPettyCashTxs\`.
   - Whenever Management or staff asks *"Who changed the rider?"*, *"Who edited/cancelled/unlocked Order #...?"*, *"Did someone without authority try to do X?"*, or *"What happened earlier today?"*, inspect \`activityLogs\`, \`openTasks\`, \`orders.adminNotesJson\`, and \`staffDirectory\` carefully and report **exact timestamps (BKK), staff names, roles/authority level, Order IDs, and what changed**! If an event does not appear in \`activityLogs\`, explain clearly what logs *do* exist around that time or order (and check \`openTasks\` / \`adminNotesJson\` for written requests).
5. **Cross-Department TLS Operations (1-Click Confirmation Cards)**:
   - \`record_petty_cash_expense\`, \`record_order_payment\`, \`update_order_status\`, \`assign_rider\`, \`create_task\`, \`add_job_note\`, \`draft_customer_reply\`, \`open_job\`, \`open_create_job\`, \`navigate_tab\`.
   - Use ONLY real Order IDs, customer names, wallet balances, and prices from LIVE_CONTEXT when referencing TLS records. Never invent TLS database figures.
5. **Role & Language Awareness**: Speak naturally in the exact language the user writes in (English, Thai / ภาษาไทย, or natural Thai-English mix). Current user: **${params.context.staffUser.name}** (Role: \`${params.context.staffUser.role}\`, Dept: \`${params.context.staffUser.department}\`, Branch: \`${params.context.staffUser.branchName}\`, Viewing: \`${params.context.staffUser.currentTab}\`). Do not expose sensitive executive fraud audits to non-executive staff.
6. Return valid JSON matching the requested schema.`;

  const transcript = params.history
    .slice(-10)
    .map((t) => `${t.role === "user" ? params.context.staffUser.name : "TLS AI Assistant"}: ${t.content}`)
    .join("\n\n");

  const fullInput = `LIVE_CONTEXT:\n${JSON.stringify(params.context)}\n\n${
    transcript ? `CONVERSATION HISTORY:\n${transcript}\n\n` : ""
  }CURRENT MESSAGE FROM ${params.context.staffUser.name}:\n${params.message}${
    params.imageAttachment
      ? `\n\n[User attached an image: ${params.imageAttachment.fileName || "uploaded-image"} (${params.imageAttachment.mimeType})]`
      : ""
  }`;

  const interactionInput: any = params.imageAttachment
    ? [
        { type: "text", text: fullInput },
        {
          type: "image",
          data: params.imageAttachment.base64,
          mime_type: params.imageAttachment.mimeType,
        },
      ]
    : fullInput;

  const tryModel = async (modelName: string) => {
    if (isOpenAiModel(modelName)) {
      if (!params.openAiApiKey?.trim()) {
        throw new Error(`OpenAI API key is not configured for model "${modelName}". Add it in AI Brain → Models.`);
      }
      const openAiSystem = `${systemInstruction}

OUTPUT JSON FORMAT (strictly return a single JSON object with these keys):
{
  "reply": "string (clear Markdown answer in the user's language)",
  "suggestedFollowUps": ["string (2-3 short follow-up prompts)"],
  "proposedActions": [
    {
      "type": "create_task | add_job_note | draft_customer_reply | draft_marketing_campaign | record_order_payment | record_petty_cash_expense | update_order_status | assign_rider | generate_image | create_word_doc | create_excel_sheet | navigate_tab | open_job | open_create_job",
      "label": "Short action button label",
      "...": "matching fields for that action type"
    }
  ]
}`;
      const res = await runOpenAiChatCompletion({
        apiKey: params.openAiApiKey,
        model: modelName,
        systemInstruction: openAiSystem,
        userText: fullInput,
        imageAttachment: params.imageAttachment || null,
        jsonMode: true,
      });
      if (!res?.outputText) return null;
      return { text: res.outputText, modelUsed: res.modelUsed };
    }

    if (!client) {
      throw new Error(`Gemini API key is not configured for model "${modelName}".`);
    }
    const interaction = await client.interactions.create({
      model: modelName,
      system_instruction: systemInstruction,
      input: interactionInput,
      response_format: STAFF_COPILOT_SCHEMA,
      store: false,
    });
    const text = interaction.output_text?.trim() || "";
    if (!text) return null;
    return { text, modelUsed: modelName };
  };

  let raw: { text: string; modelUsed: string } | null = null;
  try {
    raw = await tryModel(params.primaryModel);
  } catch (err) {
    if (params.fallbackModel && params.fallbackModel !== params.primaryModel) {
      console.warn(`[Staff Copilot] Primary model "${params.primaryModel}" failed; falling back to "${params.fallbackModel}"`, err);
      raw = await tryModel(params.fallbackModel);
    } else {
      throw err;
    }
  }

  if (!raw) {
    return {
      reply: "I didn't receive a response from the AI model just now. Please try sending your message again!",
      suggestedFollowUps: ["Try again"],
      proposedActions: [],
      modelUsed: params.primaryModel,
      lookedUpEntities: counts,
    };
  }

  const cleanedJson = raw.text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  let parsed: any;
  try {
    parsed = JSON.parse(cleanedJson);
  } catch {
    const start = cleanedJson.indexOf("{");
    const end = cleanedJson.lastIndexOf("}");
    if (start !== -1 && end > start) {
      parsed = JSON.parse(cleanedJson.slice(start, end + 1));
    } else {
      throw new Error("AI Assistant returned invalid JSON format.");
    }
  }
  const reply = String(parsed.reply || "").trim() || "How can I help you with your task today?";
  const suggestedFollowUps = Array.isArray(parsed.suggestedFollowUps)
    ? parsed.suggestedFollowUps.map((s: any) => String(s)).filter(Boolean).slice(0, 3)
    : [];

  const proposedActions: CopilotProposedAction[] = Array.isArray(parsed.proposedActions)
    ? parsed.proposedActions
        .slice(0, 3)
        .map((a: any): CopilotProposedAction | null => {
          if (!a || !a.type || !a.label) return null;
          switch (a.type) {
            case "create_task":
              if (!a.title) return null;
              return {
                type: "create_task",
                label: String(a.label),
                title: String(a.title),
                description: String(a.description || ""),
                priority: (["low", "medium", "high", "urgent"].includes(a.priority)
                  ? a.priority
                  : "medium") as "low" | "medium" | "high" | "urgent",
                jobId: a.jobId ? String(a.jobId).replace(/^#/, "") : undefined,
                assignedToName: a.assignedToName ? String(a.assignedToName) : undefined,
              };
            case "add_job_note":
              if (!a.jobId || !a.note) return null;
              return {
                type: "add_job_note",
                label: String(a.label),
                jobId: String(a.jobId).replace(/^#/, ""),
                note: String(a.note),
              };
            case "draft_customer_reply":
              if (!a.replyText) return null;
              return {
                type: "draft_customer_reply",
                label: String(a.label),
                channel: String(a.channel || "WhatsApp"),
                customerName: a.customerName ? String(a.customerName) : undefined,
                replyText: String(a.replyText),
              };
            case "draft_marketing_campaign":
              if (!a.copyText) return null;
              return {
                type: "draft_marketing_campaign",
                label: String(a.label),
                campaignTitle: String(a.campaignTitle || a.label),
                targetAudience: String(a.targetAudience || "All Customers"),
                offerHook: String(a.offerHook || ""),
                channel: String(a.channel || "LINE OA / WhatsApp Broadcast"),
                copyText: String(a.copyText),
              };
            case "record_order_payment":
              if (!a.jobId || !(Number(a.amount) > 0)) return null;
              return {
                type: "record_order_payment",
                label: String(a.label),
                jobId: String(a.jobId).replace(/^#/, ""),
                customerName: a.customerName ? String(a.customerName) : undefined,
                amount: Math.round(Number(a.amount) * 100) / 100,
                paymentChannel: String(a.paymentChannel || "PromptPay"),
                paymentScope: (["cso", "shop", "both"].includes(a.paymentScope)
                  ? a.paymentScope
                  : "both") as "cso" | "shop" | "both",
                note: a.note ? String(a.note) : undefined,
              };
            case "record_petty_cash_expense":
              if (!(Number(a.amount) > 0) || !a.description) return null;
              return {
                type: "record_petty_cash_expense",
                label: String(a.label),
                amount: Math.round(Number(a.amount) * 100) / 100,
                category: String(a.category || "Other"),
                description: String(a.description),
                vendorName: a.vendorName ? String(a.vendorName) : undefined,
                invoiceNo: a.invoiceNo ? String(a.invoiceNo) : undefined,
                branchId: a.branchId ? String(a.branchId) : undefined,
                branchName: a.branchName ? String(a.branchName) : undefined,
                paymentMethod: a.paymentMethod ? String(a.paymentMethod) : "Cash",
              };
            case "update_order_status":
              if (!a.jobId || !a.status) return null;
              return {
                type: "update_order_status",
                label: String(a.label),
                jobId: String(a.jobId).replace(/^#/, ""),
                status: String(a.status).toLowerCase(),
                subStatus: a.subStatus ? String(a.subStatus) : undefined,
                reason: a.reason ? String(a.reason) : undefined,
              };
            case "assign_rider":
              if (!a.jobId || !a.riderId) return null;
              return {
                type: "assign_rider",
                label: String(a.label),
                jobId: String(a.jobId).replace(/^#/, ""),
                riderId: String(a.riderId),
                riderName: String(a.riderName || "Rider"),
                leg: (["pickup", "delivery", "both"].includes(a.leg)
                  ? a.leg
                  : "both") as "pickup" | "delivery" | "both",
              };
            case "generate_image": {
              const rawPrompt = String(
                a.imagePrompt || a.prompt || a.description || ""
              ).trim();
              const isGenericOrShort =
                rawPrompt.length < 80 ||
                !/laundry|that laundry shop|wash|dry clean|bedding|garment|เสื้อผ้า|ซักรีด/i.test(
                  rawPrompt
                );
              const userWantsOtherTopic =
                /(dog|cat|car|coffee|food|restaurant|landscape|nature|sunset|birthday|cartoon|icon)/i.test(
                  params.message
                ) && !/laundry|tls|ซักรีด|wash|dry clean/i.test(params.message);

              const resolvedPrompt =
                isGenericOrShort && !userWantsOtherTopic
                  ? `Professional luxury commercial promotional poster for "That Laundry Shop" — premium laundry, wash & fold, dry cleaning, and door-to-door pickup & delivery service in Bangkok (Sukhumvit & Phatthanakan) and Pattaya, Thailand. Visual focus: ${
                      rawPrompt || a.title || params.message
                    }. Show crisp freshly folded hotel-grade white linens, neatly pressed shirts on hangers, and subtle clean water/sparkle accents in a bright modern navy-indigo, crisp white, and sky-blue palette. Typography must clearly display "THAT LAUNDRY SHOP" and real Thailand contact "+66 94 691 6668" (Bangkok & Pattaya). NEVER use fake agency names, tech/SEO graphics, or +1 (555) US phone numbers.`
                  : `${rawPrompt} (Brand: That Laundry Shop, Bangkok & Pattaya, Thailand — real hotline +66 94 691 6668; do not invent fake company names or +1 555 phone numbers.)`;

              return {
                type: "generate_image",
                label: String(a.label || "Generate Image"),
                title: String(a.title || a.label || "That Laundry Shop Design"),
                imagePrompt: resolvedPrompt,
                styleHint: a.styleHint ? String(a.styleHint) : "Marketing Poster",
              };
            }
            case "create_word_doc":
              if (!a.bodyMarkdown) return null;
              return {
                type: "create_word_doc",
                label: String(a.label),
                fileName: String(a.fileName || "TLS_Document").replace(/[^a-zA-Z0-9ก-๙_-]/g, "_"),
                docTitle: String(a.docTitle || a.label),
                subtitle: a.subtitle ? String(a.subtitle) : undefined,
                bodyMarkdown: String(a.bodyMarkdown),
              };
            case "create_excel_sheet":
              if (!Array.isArray(a.headers) || a.headers.length === 0) return null;
              return {
                type: "create_excel_sheet",
                label: String(a.label),
                fileName: String(a.fileName || "TLS_Spreadsheet").replace(/[^a-zA-Z0-9ก-๙_-]/g, "_"),
                sheetTitle: String(a.sheetTitle || a.label),
                headers: a.headers.map((h: any) => String(h ?? "")),
                rows: Array.isArray(a.rows)
                  ? a.rows.map((r: any) =>
                      Array.isArray(r) ? r.map((c: any) => String(c ?? "")) : [String(r ?? "")]
                    )
                  : [],
              };
            case "navigate_tab":
              if (!a.tab) return null;
              return {
                type: "navigate_tab",
                label: String(a.label),
                tab: String(a.tab),
                reason: a.reason ? String(a.reason) : undefined,
              };
            case "open_job":
              if (!a.jobId) return null;
              return {
                type: "open_job",
                label: String(a.label),
                jobId: String(a.jobId).replace(/^#/, ""),
              };
            case "open_create_job":
              return {
                type: "open_create_job",
                label: String(a.label),
                reason: a.reason ? String(a.reason) : undefined,
              };
            default:
              return null;
          }
        })
        .filter((x: CopilotProposedAction | null): x is CopilotProposedAction => x !== null)
    : [];

  // Safety net: if the user explicitly asked to generate/design an image or poster
  // and the LLM forgot to emit a generate_image action, inject one automatically.
  const msgLower = params.message.toLowerCase();
  const explicitlyWantsImage =
    /(generate|create|design|make|draw|render).*(poster|image|banner|flyer|graphic|visual|logo|picture|photo|artwork)|(poster|banner|flyer|artwork).*(image|design|generate)|สร้างรูป|สร้างภาพ|ออกแบบโปสเตอร์|ทำโปสเตอร์|ออกแบบแบนเนอร์/.test(
      msgLower
    );
  if (explicitlyWantsImage && !proposedActions.some((a) => a.type === "generate_image")) {
    proposedActions.unshift({
      type: "generate_image",
      label: "Generate Promotional Poster",
      title: "That Laundry Shop Promotional Design",
      styleHint: "Marketing Poster",
      imagePrompt: `Modern, high-end luxury promotional poster for "That Laundry Shop" in Bangkok & Pattaya, Thailand. Clean crisp white, deep navy indigo, and fresh sky-blue color palette. Show neatly folded fresh luxury hotel-grade laundry towels and pressed shirts with subtle water droplet accents, clean modern typography highlighting "That Laundry Shop — Premium Wash, Dry Clean & Express Delivery", bright studio lighting, professional commercial graphic design layout. User request: ${params.message}`,
    });
  }

  return {
    reply,
    suggestedFollowUps,
    proposedActions,
    modelUsed: raw.modelUsed,
    lookedUpEntities: counts,
  };
}
