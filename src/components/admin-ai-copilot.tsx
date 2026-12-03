"use client";

import React, { useState, useRef, useEffect } from "react";
import {
  Sparkles,
  X,
  Send,
  Loader2,
  Bot,
  User,
  Maximize2,
  Minimize2,
  RotateCcw,
  CheckCircle2,
  ClipboardPlus,
  StickyNote,
  MessageSquareText,
  Copy,
  Check,
  ExternalLink,
  PlusCircle,
  ArrowRight,
  Database,
  CreditCard,
  Receipt,
  Truck,
  RefreshCw,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { AiMarkdown } from "@/components/ai-markdown";
import {
  askStaffCopilotAction,
  executeCopilotCreateTaskAction,
  executeCopilotAddJobNoteAction,
  executeCopilotRecordOrderPaymentAction,
  executeCopilotRecordPettyCashAction,
  executeCopilotUpdateOrderStatusAction,
  executeCopilotAssignRiderAction,
} from "@/actions/ai-copilot";
import type { CopilotProposedAction } from "@/lib/ai-brain/staff-copilot";

interface CopilotMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  model?: string;
  suggestedFollowUps?: string[];
  proposedActions?: CopilotProposedAction[];
  lookedUpEntities?: {
    ordersCount: number;
    customersCount: number;
    servicesCount: number;
    tasksCount: number;
    hasSalesMarketingData?: boolean;
  };
}

interface AdminAiCopilotProps {
  currentUser: {
    id?: string;
    name?: string | null;
    email?: string | null;
    role?: string | null;
    department?: string | null;
  } | null;
  activeTab: string;
  onNavigateTab: (tab: any) => void;
  onOpenJobById: (jobId: string) => void;
  onOpenCreateJob: () => void;
}

const TAB_LABELS: Record<string, string> = {
  dashboard: "Dashboard",
  jobs: "All Jobs",
  pos: "POS Terminal",
  customers: "Customers (CRM)",
  inbox: "Social Inbox",
  services: "Service Menu",
  dispatch: "Dispatch Schedule",
  riders: "Riders",
  tasks: "Tasks",
  supplies: "Order Supplies",
  "petty-cash": "Petty Cash",
  reports: "Reports & Analytics",
  marketing: "Marketing & Promos",
  "top-spenders": "Top Spenders",
  "building-report": "Building BD Report",
  "ai-brain": "AI Brain",
};

function getStarterPrompts(activeTab: string): string[] {
  switch (activeTab) {
    case "inbox":
      return [
        "Draft a polite WhatsApp reply for a customer asking about wash & fold prices and next-day delivery",
        "Check if there are any stuck or delayed orders right now so I can update customers",
        "Help me create a follow-up task for a customer garment complaint",
      ];
    case "jobs":
    case "dispatch":
      return [
        "Show me the oldest active or stuck orders right now that need attention",
        "Check active riders available today and help coordinate pickups",
        "Create a high-priority task to follow up on unpaid completed orders",
      ];
    case "pos":
    case "services":
      return [
        "Quote regular vs member prices for Wash & Fold kilo and Dry Cleaning suits",
        "What is our SOP for Express 24h orders and discounts?",
        "Look up a customer's wallet balance and membership tier",
      ];
    case "tasks":
      return [
        "Summarize our open tasks and tell me which ones are urgent",
        "Help me create a new task for branch operations",
        "Check if any stuck orders don't have a follow-up task yet",
      ];
    case "marketing":
    case "reports":
    case "top-spenders":
    case "building-report":
      return [
        "Analyze our last 30d sales trends, top services, and week-over-week growth",
        "Suggest 2 high-ROI marketing campaigns for Bangkok & Pattaya condo/hotel customers with ready-to-send EN/TH copy",
        "Review our voucher redemption performance and how to boost VIP & member retention",
      ];
    case "petty-cash":
      return [
        "Record a petty cash expense for detergent or fuel today",
        "Guide me step-by-step on submitting a Thai accounting compliant petty cash claim",
        "Check if any completed orders are still unpaid",
      ];
    default:
      return [
        "Record a payment for an order or log a petty cash expense",
        "What orders are stuck, unpaid, or need a rider assigned right now?",
        "Analyze our recent sales trends, top services, and suggest a marketing campaign",
        "Guide me step-by-step on how to use this screen and solve common issues",
      ];
  }
}

export function AdminAiCopilot({
  currentUser,
  activeTab,
  onNavigateTab,
  onOpenJobById,
  onOpenCreateJob,
}: AdminAiCopilotProps) {
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [executingKey, setExecutingKey] = useState<string | null>(null);
  const [executedKeys, setExecutedKeys] = useState<Record<string, string>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const staffName = currentUser?.name || currentUser?.email?.split("@")[0] || "there";

  const makeWelcomeMessage = (): CopilotMessage => ({
    id: "welcome",
    role: "assistant",
    content: `Hi **${staffName}**! 👋 I'm your **TLS AI Assistant** — your hands-on work assistant across every department.\n\nJust tell me what you need done:\n- **Accounting & Payments** — record order payments & log petty cash expenses\n- **Operations & Dispatch** — move order stages, assign riders, add order notes & create tasks\n- **CSO, Sales & Marketing** — look up orders/customers/prices, draft EN/TH replies, analyze sales trends & build promo campaigns\n- **System Coach** — step-by-step guidance whenever you're stuck\n\n*Chat with me naturally in English or ภาษาไทย!*`,
    suggestedFollowUps: getStarterPrompts(activeTab).slice(0, 3),
  });

  const [messages, setMessages] = useState<CopilotMessage[]>(() => [makeWelcomeMessage()]);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (open && scrollRef.current) {
      scrollRef.current.scrollTo({
        top: scrollRef.current.scrollHeight,
        behavior: "smooth",
      });
    }
  }, [messages, loading, open]);

  if (!currentUser || (currentUser.role || "").trim().toLowerCase() === "rider") return null;

  const handleSend = async (customText?: string) => {
    const text = (customText ?? input).trim();
    if (!text || loading) return;

    const userMsg: CopilotMessage = {
      id: `u-${Date.now()}`,
      role: "user",
      content: text,
    };

    const nextMessages = [...messages, userMsg];
    setMessages(nextMessages);
    setInput("");
    if (textareaRef.current) {
      textareaRef.current.style.height = "60px";
    }
    setLoading(true);

    try {
      const history = nextMessages
        .filter((m) => m.id !== "welcome")
        .slice(-10)
        .map((m) => ({ role: m.role, content: m.content }));

      const res = await askStaffCopilotAction({
        message: text,
        history: history.slice(0, -1),
        currentTab: activeTab,
      });

      if (res.success && res.data) {
        const aiMsg: CopilotMessage = {
          id: `a-${Date.now()}`,
          role: "assistant",
          content: res.data.reply,
          model: res.data.modelUsed,
          suggestedFollowUps: res.data.suggestedFollowUps,
          proposedActions: res.data.proposedActions,
          lookedUpEntities: res.data.lookedUpEntities,
        };
        setMessages((prev) => [...prev, aiMsg]);
      } else {
        toast.error(res.error || "AI Copilot could not respond");
      }
    } catch (err: any) {
      toast.error(err?.message || "Failed to reach AI Copilot");
    } finally {
      setLoading(false);
    }
  };

  const handleResetChat = () => {
    setMessages([makeWelcomeMessage()]);
    setExecutedKeys({});
    toast.success("Started a new AI Copilot conversation");
  };

  const handleCopyText = (key: string, text: string) => {
    try {
      navigator.clipboard.writeText(text);
      setCopiedKey(key);
      toast.success("Copied to clipboard");
      setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 2000);
    } catch {
      toast.error("Copy failed");
    }
  };

  const handleExecuteAction = async (actionKey: string, action: CopilotProposedAction) => {
    if (action.type === "navigate_tab") {
      onNavigateTab(action.tab);
      toast.success(`Switched to ${TAB_LABELS[action.tab] || action.tab}`);
      return;
    }
    if (action.type === "open_job") {
      onOpenJobById(action.jobId);
      return;
    }
    if (action.type === "open_create_job") {
      onOpenCreateJob();
      return;
    }
    if (action.type === "draft_customer_reply") {
      handleCopyText(actionKey, action.replyText);
      return;
    }
    if (action.type === "draft_marketing_campaign") {
      handleCopyText(actionKey, action.copyText);
      return;
    }

    if (action.type === "create_task") {
      setExecutingKey(actionKey);
      try {
        const res = await executeCopilotCreateTaskAction({
          title: action.title,
          description: action.description,
          priority: action.priority,
          jobId: action.jobId,
          assignedToName: action.assignedToName,
        });
        if (res.success && res.data) {
          setExecutedKeys((prev) => ({
            ...prev,
            [actionKey]: `Created Task: "${res.data!.title}"`,
          }));
          toast.success(`Task created: ${res.data.title}`);
        } else {
          toast.error(res.error || "Failed to create task");
        }
      } finally {
        setExecutingKey(null);
      }
      return;
    }

    if (action.type === "add_job_note") {
      setExecutingKey(actionKey);
      try {
        const res = await executeCopilotAddJobNoteAction({
          jobId: action.jobId,
          note: action.note,
        });
        if (res.success) {
          setExecutedKeys((prev) => ({
            ...prev,
            [actionKey]: `Added note to Order #${action.jobId}`,
          }));
          toast.success(`Note added to Order #${action.jobId}`);
        } else {
          toast.error(res.error || "Failed to add order note");
        }
      } finally {
        setExecutingKey(null);
      }
      return;
    }

    if (action.type === "record_order_payment") {
      setExecutingKey(actionKey);
      try {
        const res = await executeCopilotRecordOrderPaymentAction({
          jobId: action.jobId,
          amount: action.amount,
          paymentChannel: action.paymentChannel,
          paymentScope: action.paymentScope,
          note: action.note,
        });
        if (res.success && res.data) {
          setExecutedKeys((prev) => ({
            ...prev,
            [actionKey]: `Recorded ฿${res.data!.amount.toLocaleString()} (${res.data!.paymentChannel}) on #${res.data!.jobId}`,
          }));
          toast.success(`Payment recorded on Order #${res.data.jobId}`);
        } else {
          toast.error(res.error || "Failed to record payment");
        }
      } finally {
        setExecutingKey(null);
      }
      return;
    }

    if (action.type === "record_petty_cash_expense") {
      setExecutingKey(actionKey);
      try {
        const res = await executeCopilotRecordPettyCashAction({
          amount: action.amount,
          category: action.category,
          description: action.description,
          vendorName: action.vendorName,
          invoiceNo: action.invoiceNo,
          branchId: action.branchId,
          paymentMethod: action.paymentMethod,
        });
        if (res.success && res.data) {
          setExecutedKeys((prev) => ({
            ...prev,
            [actionKey]: `Recorded Petty Cash ฿${res.data!.amount.toLocaleString()} (${res.data!.category})`,
          }));
          toast.success(`Petty Cash expense recorded (฿${res.data.amount.toLocaleString()})`);
        } else {
          toast.error(res.error || "Failed to record petty cash expense");
        }
      } finally {
        setExecutingKey(null);
      }
      return;
    }

    if (action.type === "update_order_status") {
      setExecutingKey(actionKey);
      try {
        const res = await executeCopilotUpdateOrderStatusAction({
          jobId: action.jobId,
          status: action.status,
          subStatus: action.subStatus,
          reason: action.reason,
        });
        if (res.success && res.data) {
          setExecutedKeys((prev) => ({
            ...prev,
            [actionKey]: `Moved Order #${res.data!.jobId} → ${res.data!.status.toUpperCase()}`,
          }));
          toast.success(`Order #${res.data.jobId} moved to ${res.data.status}`);
        } else {
          toast.error(res.error || "Failed to update order status");
        }
      } finally {
        setExecutingKey(null);
      }
      return;
    }

    if (action.type === "assign_rider") {
      setExecutingKey(actionKey);
      try {
        const res = await executeCopilotAssignRiderAction({
          jobId: action.jobId,
          riderId: action.riderId,
          leg: action.leg,
        });
        if (res.success && res.data) {
          setExecutedKeys((prev) => ({
            ...prev,
            [actionKey]: `Assigned ${res.data!.riderName} (${res.data!.leg}) to #${res.data!.jobId}`,
          }));
          toast.success(`Assigned ${res.data.riderName} to Order #${res.data.jobId}`);
        } else {
          toast.error(res.error || "Failed to assign rider");
        }
      } finally {
        setExecutingKey(null);
      }
    }
  };

  return (
    <>
      {/* Floating Copilot Launcher Button */}
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="fixed bottom-5 right-5 z-40 group flex items-center gap-2.5 pl-3.5 pr-4 py-2.5 rounded-full bg-gradient-to-r from-slate-950 via-indigo-900 to-violet-900 text-white shadow-xl shadow-indigo-900/30 border border-indigo-400/30 hover:scale-[1.03] active:scale-[0.98] transition-all cursor-pointer"
          title="Open TLS AI Staff Copilot"
        >
          <span className="relative flex h-7 w-7 items-center justify-center rounded-full bg-indigo-500/30 border border-indigo-300/40">
            <Sparkles size={15} className="text-indigo-200 group-hover:text-white transition-colors" />
            <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-400 ring-2 ring-slate-950" />
          </span>
          <div className="text-left leading-tight">
            <div className="text-xs font-black tracking-tight">AI Assistant</div>
            <div className="text-[10px] text-indigo-200/90 font-medium">Guide &amp; assist</div>
          </div>
        </button>
      )}

      {/* Slide-Over Conversational AI Copilot Drawer */}
      {open && (
        <div
          className={`fixed top-0 right-0 bottom-0 z-50 flex flex-col bg-white border-l border-slate-200 shadow-2xl transition-all duration-200 w-full ${
            expanded ? "sm:w-[680px]" : "sm:w-[460px]"
          }`}
        >
          {/* Drawer Header */}
          <div className="px-4 py-3.5 bg-gradient-to-r from-slate-950 via-indigo-950 to-slate-900 text-white flex items-center justify-between gap-2 shrink-0 border-b border-indigo-500/20">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 flex items-center justify-center shadow-inner shrink-0 border border-white/20">
                <Bot size={18} className="text-white" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <h2 className="text-sm font-black tracking-tight truncate">TLS AI Assistant</h2>
                  <span className="px-1.5 py-0.2 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 text-[9.5px] font-bold">
                    Live
                  </span>
                </div>
                <p className="text-[10.5px] text-slate-300 truncate">
                  Assisting {staffName} · Viewing{" "}
                  <strong className="text-indigo-200">{TAB_LABELS[activeTab] || activeTab}</strong>
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={handleResetChat}
                disabled={loading}
                className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                title="New conversation"
              >
                <RotateCcw size={14} />
              </button>
              <button
                type="button"
                onClick={() => setExpanded((v) => !v)}
                className="hidden sm:inline-flex p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                title={expanded ? "Compact width" : "Expand width"}
              >
                {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                title="Close AI Copilot"
              >
                <X size={16} />
              </button>
            </div>
          </div>

          {/* Scrollable Message Stream */}
          <div
            ref={scrollRef}
            className="flex-1 overflow-y-auto px-4 py-4 space-y-4 bg-slate-50/70"
          >
            {messages.map((msg, msgIdx) => {
              const isUser = msg.role === "user";
              const isLatest = msgIdx === messages.length - 1;
              const lookupSummary =
                msg.lookedUpEntities &&
                (msg.lookedUpEntities.ordersCount > 0 ||
                  msg.lookedUpEntities.customersCount > 0 ||
                  msg.lookedUpEntities.servicesCount > 0 ||
                  msg.lookedUpEntities.tasksCount > 0 ||
                  msg.lookedUpEntities.hasSalesMarketingData)
                  ? [
                      msg.lookedUpEntities.hasSalesMarketingData ? "sales & marketing trends" : null,
                      msg.lookedUpEntities.ordersCount > 0
                        ? `${msg.lookedUpEntities.ordersCount} orders`
                        : null,
                      msg.lookedUpEntities.customersCount > 0
                        ? `${msg.lookedUpEntities.customersCount} customers`
                        : null,
                      msg.lookedUpEntities.servicesCount > 0
                        ? `${msg.lookedUpEntities.servicesCount} prices`
                        : null,
                      msg.lookedUpEntities.tasksCount > 0
                        ? `${msg.lookedUpEntities.tasksCount} tasks`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")
                  : null;

              return (
                <div key={msg.id} className="space-y-2">
                  <div className={`flex items-start gap-2.5 ${isUser ? "justify-end" : "justify-start"}`}>
                    {!isUser && (
                      <div className="w-7 h-7 rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white flex items-center justify-center shrink-0 mt-0.5 shadow-2xs">
                        <Bot size={14} />
                      </div>
                    )}

                    <div
                      className={`rounded-2xl ${
                        isUser
                          ? "max-w-[82%] bg-slate-900 text-white px-3.5 py-2.5 text-[12.5px] leading-relaxed whitespace-pre-wrap shadow-xs"
                          : "flex-1 min-w-0 bg-white border border-slate-200/90 text-slate-800 px-4 py-3 shadow-2xs"
                      }`}
                    >
                      {isUser ? (
                        <div>{msg.content}</div>
                      ) : (
                        <>
                          {lookupSummary && (
                            <div className="mb-2 inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-indigo-50/80 border border-indigo-100 text-[10px] font-bold text-indigo-700">
                              <Database size={10} />
                              <span>Checked live: {lookupSummary}</span>
                            </div>
                          )}
                          <AiMarkdown content={msg.content} />

                          {/* Interactive 1-Click Action Cards */}
                          {msg.proposedActions && msg.proposedActions.length > 0 && (
                            <div className="mt-3 pt-2.5 border-t border-slate-100 space-y-2">
                              {msg.proposedActions.map((act, actIdx) => {
                                const actionKey = `${msg.id}-act-${actIdx}`;
                                const doneMsg = executedKeys[actionKey];
                                const isBusy = executingKey === actionKey;

                                if (act.type === "create_task") {
                                  return (
                                    <div
                                      key={actionKey}
                                      className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-3 space-y-2"
                                    >
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="text-[10px] font-black uppercase text-indigo-700 flex items-center gap-1">
                                          <ClipboardPlus size={12} />
                                          Proposed Task
                                        </span>
                                        <span className="px-1.5 py-0.5 rounded text-[9.5px] font-black uppercase bg-white border border-indigo-200 text-indigo-700">
                                          {act.priority}
                                        </span>
                                      </div>
                                      <div className="text-xs font-black text-slate-900">{act.title}</div>
                                      {act.description && (
                                        <p className="text-[11px] text-slate-600 leading-snug">
                                          {act.description}
                                        </p>
                                      )}
                                      <div className="flex flex-wrap items-center gap-2 text-[10.5px] text-slate-500">
                                        {act.jobId && (
                                          <span className="font-mono font-bold bg-white px-1.5 py-0.5 rounded border border-slate-200 text-slate-700">
                                            Order #{act.jobId}
                                          </span>
                                        )}
                                        {act.assignedToName && (
                                          <span>Assign: <strong>{act.assignedToName}</strong></span>
                                        )}
                                      </div>
                                      {doneMsg ? (
                                        <div className="flex items-center justify-between gap-2 pt-1">
                                          <span className="text-[11px] font-bold text-emerald-700 flex items-center gap-1">
                                            <CheckCircle2 size={13} /> {doneMsg}
                                          </span>
                                          <button
                                            type="button"
                                            onClick={() => onNavigateTab("tasks")}
                                            className="text-[10.5px] font-bold text-indigo-600 hover:underline cursor-pointer"
                                          >
                                            Open Tasks →
                                          </button>
                                        </div>
                                      ) : (
                                        <Button
                                          type="button"
                                          size="sm"
                                          disabled={isBusy}
                                          onClick={() => handleExecuteAction(actionKey, act)}
                                          className="w-full h-8 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-[11px] font-bold gap-1.5 cursor-pointer"
                                        >
                                          {isBusy ? (
                                            <Loader2 size={12} className="animate-spin" />
                                          ) : (
                                            <ClipboardPlus size={12} />
                                          )}
                                          <span>{isBusy ? "Creating Task..." : `Confirm & ${act.label}`}</span>
                                        </Button>
                                      )}
                                    </div>
                                  );
                                }

                                if (act.type === "add_job_note") {
                                  return (
                                    <div
                                      key={actionKey}
                                      className="rounded-xl border border-amber-200 bg-amber-50/50 p-3 space-y-2"
                                    >
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="text-[10px] font-black uppercase text-amber-800 flex items-center gap-1">
                                          <StickyNote size={12} />
                                          Add Order Note
                                        </span>
                                        <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-white border border-amber-200 text-amber-900">
                                          #{act.jobId}
                                        </span>
                                      </div>
                                      <p className="text-[11.5px] text-slate-700 bg-white/80 border border-amber-100 rounded-lg p-2">
                                        {act.note}
                                      </p>
                                      {doneMsg ? (
                                        <div className="text-[11px] font-bold text-emerald-700 flex items-center gap-1">
                                          <CheckCircle2 size={13} /> {doneMsg}
                                        </div>
                                      ) : (
                                        <Button
                                          type="button"
                                          size="sm"
                                          disabled={isBusy}
                                          onClick={() => handleExecuteAction(actionKey, act)}
                                          className="w-full h-8 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-[11px] font-bold gap-1.5 cursor-pointer"
                                        >
                                          {isBusy ? (
                                            <Loader2 size={12} className="animate-spin" />
                                          ) : (
                                            <StickyNote size={12} />
                                          )}
                                          <span>{isBusy ? "Saving Note..." : `Confirm & Save Note to #${act.jobId}`}</span>
                                        </Button>
                                      )}
                                    </div>
                                  );
                                }

                                if (act.type === "draft_customer_reply") {
                                  return (
                                    <div
                                      key={actionKey}
                                      className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3 space-y-2"
                                    >
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="text-[10px] font-black uppercase text-emerald-800 flex items-center gap-1">
                                          <MessageSquareText size={12} />
                                          Ready-to-Send Reply ({act.channel})
                                        </span>
                                        {act.customerName && (
                                          <span className="text-[10px] font-bold text-emerald-700">
                                            To: {act.customerName}
                                          </span>
                                        )}
                                      </div>
                                      <div className="text-[11.5px] text-slate-800 bg-white border border-emerald-200/80 rounded-lg p-2.5 whitespace-pre-wrap leading-relaxed">
                                        {act.replyText}
                                      </div>
                                      <div className="flex items-center gap-1.5">
                                        <Button
                                          type="button"
                                          size="sm"
                                          onClick={() => handleCopyText(actionKey, act.replyText)}
                                          className="flex-1 h-8 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[11px] font-bold gap-1.5 cursor-pointer"
                                        >
                                          {copiedKey === actionKey ? (
                                            <>
                                              <Check size={12} /> Copied!
                                            </>
                                          ) : (
                                            <>
                                              <Copy size={12} /> Copy Reply
                                            </>
                                          )}
                                        </Button>
                                        <Button
                                          type="button"
                                          size="sm"
                                          variant="outline"
                                          onClick={() => onNavigateTab("inbox")}
                                          className="h-8 px-2.5 rounded-lg text-[11px] font-bold cursor-pointer"
                                        >
                                          <ExternalLink size={11} className="mr-1" /> Inbox
                                        </Button>
                                      </div>
                                    </div>
                                  );
                                }

                                if (act.type === "draft_marketing_campaign") {
                                  return (
                                    <div
                                      key={actionKey}
                                      className="rounded-xl border border-violet-200 bg-violet-50/50 p-3 space-y-2"
                                    >
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="text-[10px] font-black uppercase text-violet-800 flex items-center gap-1">
                                          <Sparkles size={12} />
                                          Marketing Campaign Draft ({act.channel})
                                        </span>
                                      </div>
                                      <div className="text-xs font-black text-slate-900">
                                        {act.campaignTitle}
                                      </div>
                                      <div className="flex flex-wrap gap-1.5 text-[10px]">
                                        <span className="px-2 py-0.5 rounded-md bg-white border border-violet-200 text-violet-800 font-bold">
                                          Target: {act.targetAudience}
                                        </span>
                                        {act.offerHook && (
                                          <span className="px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-800 font-bold">
                                            Hook: {act.offerHook}
                                          </span>
                                        )}
                                      </div>
                                      <div className="text-[11.5px] text-slate-800 bg-white border border-violet-200/80 rounded-lg p-2.5 whitespace-pre-wrap leading-relaxed">
                                        {act.copyText}
                                      </div>
                                      <div className="flex items-center gap-1.5">
                                        <Button
                                          type="button"
                                          size="sm"
                                          onClick={() => handleCopyText(actionKey, act.copyText)}
                                          className="flex-1 h-8 bg-violet-600 hover:bg-violet-700 text-white rounded-lg text-[11px] font-bold gap-1.5 cursor-pointer"
                                        >
                                          {copiedKey === actionKey ? (
                                            <>
                                              <Check size={12} /> Copied!
                                            </>
                                          ) : (
                                            <>
                                              <Copy size={12} /> Copy Campaign Copy
                                            </>
                                          )}
                                        </Button>
                                        <Button
                                          type="button"
                                          size="sm"
                                          variant="outline"
                                          onClick={() => onNavigateTab("marketing")}
                                          className="h-8 px-2.5 rounded-lg text-[11px] font-bold cursor-pointer"
                                        >
                                          <ExternalLink size={11} className="mr-1" /> Marketing
                                        </Button>
                                      </div>
                                    </div>
                                  );
                                }

                                if (act.type === "record_order_payment") {
                                  return (
                                    <div
                                      key={actionKey}
                                      className="rounded-xl border border-emerald-300 bg-emerald-50/60 p-3 space-y-2"
                                    >
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="text-[10px] font-black uppercase text-emerald-800 flex items-center gap-1">
                                          <CreditCard size={12} />
                                          Record Order Payment
                                        </span>
                                        <span className="font-mono text-[10px] font-black px-1.5 py-0.5 rounded bg-white border border-emerald-200 text-emerald-900">
                                          #{act.jobId}
                                        </span>
                                      </div>
                                      <div className="flex items-baseline justify-between gap-2">
                                        <span className="text-base font-black text-emerald-900">
                                          ฿{act.amount.toLocaleString()}
                                        </span>
                                        <span className="text-[10.5px] font-bold text-emerald-800">
                                          {act.paymentChannel} · {act.paymentScope.toUpperCase()} Paid
                                        </span>
                                      </div>
                                      {act.customerName && (
                                        <div className="text-[11px] text-slate-600">
                                          Customer: <strong>{act.customerName}</strong>
                                        </div>
                                      )}
                                      {doneMsg ? (
                                        <div className="text-[11px] font-bold text-emerald-700 flex items-center gap-1">
                                          <CheckCircle2 size={13} /> {doneMsg}
                                        </div>
                                      ) : (
                                        <Button
                                          type="button"
                                          size="sm"
                                          disabled={isBusy}
                                          onClick={() => handleExecuteAction(actionKey, act)}
                                          className="w-full h-8 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[11px] font-bold gap-1.5 cursor-pointer"
                                        >
                                          {isBusy ? (
                                            <Loader2 size={12} className="animate-spin" />
                                          ) : (
                                            <CreditCard size={12} />
                                          )}
                                          <span>{isBusy ? "Recording Payment..." : `Confirm & Record ฿${act.amount.toLocaleString()}`}</span>
                                        </Button>
                                      )}
                                    </div>
                                  );
                                }

                                if (act.type === "record_petty_cash_expense") {
                                  return (
                                    <div
                                      key={actionKey}
                                      className="rounded-xl border border-rose-200 bg-rose-50/50 p-3 space-y-2"
                                    >
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="text-[10px] font-black uppercase text-rose-800 flex items-center gap-1">
                                          <Receipt size={12} />
                                          Record Petty Cash Expense
                                        </span>
                                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-white border border-rose-200 text-rose-700">
                                          {act.category}
                                        </span>
                                      </div>
                                      <div className="flex items-baseline justify-between gap-2">
                                        <span className="text-base font-black text-rose-900">
                                          ฿{act.amount.toLocaleString()}
                                        </span>
                                        <span className="text-[10.5px] font-bold text-slate-600">
                                          {act.paymentMethod || "Cash"}
                                          {act.branchName ? ` · ${act.branchName}` : ""}
                                        </span>
                                      </div>
                                      <p className="text-[11px] text-slate-700 bg-white/80 border border-rose-100 rounded-lg p-2">
                                        {act.description}
                                        {act.vendorName ? ` · Vendor: ${act.vendorName}` : ""}
                                        {act.invoiceNo ? ` · Inv: ${act.invoiceNo}` : ""}
                                      </p>
                                      {doneMsg ? (
                                        <div className="flex items-center justify-between gap-2 pt-0.5">
                                          <span className="text-[11px] font-bold text-emerald-700 flex items-center gap-1">
                                            <CheckCircle2 size={13} /> {doneMsg}
                                          </span>
                                          <button
                                            type="button"
                                            onClick={() => onNavigateTab("petty-cash")}
                                            className="text-[10.5px] font-bold text-indigo-600 hover:underline cursor-pointer"
                                          >
                                            Attach Receipt →
                                          </button>
                                        </div>
                                      ) : (
                                        <Button
                                          type="button"
                                          size="sm"
                                          disabled={isBusy}
                                          onClick={() => handleExecuteAction(actionKey, act)}
                                          className="w-full h-8 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-[11px] font-bold gap-1.5 cursor-pointer"
                                        >
                                          {isBusy ? (
                                            <Loader2 size={12} className="animate-spin" />
                                          ) : (
                                            <Receipt size={12} />
                                          )}
                                          <span>{isBusy ? "Recording Expense..." : `Confirm & Log ฿${act.amount.toLocaleString()} Expense`}</span>
                                        </Button>
                                      )}
                                    </div>
                                  );
                                }

                                if (act.type === "update_order_status") {
                                  return (
                                    <div
                                      key={actionKey}
                                      className="rounded-xl border border-sky-200 bg-sky-50/50 p-3 space-y-2"
                                    >
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="text-[10px] font-black uppercase text-sky-800 flex items-center gap-1">
                                          <RefreshCw size={12} />
                                          Update Order Stage
                                        </span>
                                        <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-white border border-sky-200 text-sky-900">
                                          #{act.jobId} → {act.status.toUpperCase()}
                                        </span>
                                      </div>
                                      {act.reason && (
                                        <p className="text-[11px] text-slate-600">{act.reason}</p>
                                      )}
                                      {doneMsg ? (
                                        <div className="text-[11px] font-bold text-emerald-700 flex items-center gap-1">
                                          <CheckCircle2 size={13} /> {doneMsg}
                                        </div>
                                      ) : (
                                        <Button
                                          type="button"
                                          size="sm"
                                          disabled={isBusy}
                                          onClick={() => handleExecuteAction(actionKey, act)}
                                          className="w-full h-8 bg-sky-600 hover:bg-sky-700 text-white rounded-lg text-[11px] font-bold gap-1.5 cursor-pointer"
                                        >
                                          {isBusy ? (
                                            <Loader2 size={12} className="animate-spin" />
                                          ) : (
                                            <RefreshCw size={12} />
                                          )}
                                          <span>{isBusy ? "Updating..." : `Confirm Move #${act.jobId} to ${act.status.toUpperCase()}`}</span>
                                        </Button>
                                      )}
                                    </div>
                                  );
                                }

                                if (act.type === "assign_rider") {
                                  return (
                                    <div
                                      key={actionKey}
                                      className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-3 space-y-2"
                                    >
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="text-[10px] font-black uppercase text-indigo-800 flex items-center gap-1">
                                          <Truck size={12} />
                                          Assign Rider ({act.leg})
                                        </span>
                                        <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-white border border-indigo-200 text-indigo-900">
                                          #{act.jobId}
                                        </span>
                                      </div>
                                      <div className="text-xs font-black text-slate-900">
                                        Rider: {act.riderName}
                                      </div>
                                      {doneMsg ? (
                                        <div className="text-[11px] font-bold text-emerald-700 flex items-center gap-1">
                                          <CheckCircle2 size={13} /> {doneMsg}
                                        </div>
                                      ) : (
                                        <Button
                                          type="button"
                                          size="sm"
                                          disabled={isBusy}
                                          onClick={() => handleExecuteAction(actionKey, act)}
                                          className="w-full h-8 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-[11px] font-bold gap-1.5 cursor-pointer"
                                        >
                                          {isBusy ? (
                                            <Loader2 size={12} className="animate-spin" />
                                          ) : (
                                            <Truck size={12} />
                                          )}
                                          <span>{isBusy ? "Assigning..." : `Confirm Assign ${act.riderName}`}</span>
                                        </Button>
                                      )}
                                    </div>
                                  );
                                }

                                if (act.type === "open_job") {
                                  return (
                                    <Button
                                      key={actionKey}
                                      type="button"
                                      size="sm"
                                      variant="outline"
                                      onClick={() => handleExecuteAction(actionKey, act)}
                                      className="w-full h-8 justify-between rounded-xl text-[11px] font-bold border-indigo-200 text-indigo-700 hover:bg-indigo-50 cursor-pointer"
                                    >
                                      <span>{act.label || `Open Order #${act.jobId}`}</span>
                                      <ArrowRight size={12} />
                                    </Button>
                                  );
                                }

                                if (act.type === "open_create_job") {
                                  return (
                                    <Button
                                      key={actionKey}
                                      type="button"
                                      size="sm"
                                      onClick={() => handleExecuteAction(actionKey, act)}
                                      className="w-full h-8 justify-between rounded-xl text-[11px] font-bold bg-indigo-600 hover:bg-indigo-700 text-white cursor-pointer"
                                    >
                                      <span className="flex items-center gap-1.5">
                                        <PlusCircle size={13} />
                                        {act.label || "Create New Laundry Job"}
                                      </span>
                                      <ArrowRight size={12} />
                                    </Button>
                                  );
                                }

                                // navigate_tab
                                return (
                                  <Button
                                    key={actionKey}
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={() => handleExecuteAction(actionKey, act)}
                                    className="w-full h-8 justify-between rounded-xl text-[11px] font-bold border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer"
                                  >
                                    <span>{act.label}</span>
                                    <ArrowRight size={12} />
                                  </Button>
                                );
                              })}
                            </div>
                          )}

                          {msg.model && (
                            <div className="mt-2.5 pt-1.5 border-t border-slate-100 flex items-center justify-between text-[10px] text-slate-400">
                              <span className="inline-flex items-center gap-1 font-semibold text-indigo-500">
                                <Sparkles size={9} /> {msg.model}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleCopyText(`msg-${msg.id}`, msg.content)}
                                className="hover:text-slate-700 inline-flex items-center gap-1 cursor-pointer"
                              >
                                {copiedKey === `msg-${msg.id}` ? (
                                  <>
                                    <Check size={10} className="text-emerald-600" /> Copied
                                  </>
                                ) : (
                                  <>
                                    <Copy size={10} /> Copy
                                  </>
                                )}
                              </button>
                            </div>
                          )}
                        </>
                      )}
                    </div>

                    {isUser && (
                      <div className="w-7 h-7 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0 mt-0.5">
                        <User size={13} />
                      </div>
                    )}
                  </div>

                  {/* Clickable Follow-Up Suggestions (shown after latest assistant turn) */}
                  {!isUser && isLatest && !loading && msg.suggestedFollowUps && msg.suggestedFollowUps.length > 0 && (
                    <div className="pl-9 flex flex-wrap gap-1.5">
                      {msg.suggestedFollowUps.map((sug, sIdx) => (
                        <button
                          key={sIdx}
                          type="button"
                          onClick={() => handleSend(sug)}
                          className="text-left text-[11px] font-semibold px-2.5 py-1.5 rounded-xl bg-white hover:bg-indigo-50 text-slate-700 hover:text-indigo-700 border border-slate-200/90 hover:border-indigo-200 shadow-2xs transition-all cursor-pointer"
                        >
                          {sug}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}

            {loading && (
              <div className="flex items-start gap-2.5">
                <div className="w-7 h-7 rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white flex items-center justify-center shrink-0">
                  <Loader2 size={13} className="animate-spin" />
                </div>
                <div className="bg-white border border-indigo-200/80 rounded-2xl px-3.5 py-2.5 text-xs font-semibold text-indigo-700 shadow-2xs">
                  Checking live data &amp; thinking...
                </div>
              </div>
            )}
          </div>

          {/* Multi-Line Auto-Growing Composer */}
          <div className="p-3 border-t border-slate-200 bg-white shrink-0">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSend();
              }}
              className="rounded-2xl border border-slate-200 bg-slate-50/70 focus-within:bg-white focus-within:border-indigo-400 focus-within:ring-2 focus-within:ring-indigo-100 transition-all p-2 space-y-1.5"
            >
              <textarea
                ref={textareaRef}
                rows={2}
                value={input}
                disabled={loading}
                onChange={(e) => {
                  setInput(e.target.value);
                  const el = e.target;
                  el.style.height = "auto";
                  el.style.height = `${Math.min(150, Math.max(60, el.scrollHeight))}px`;
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    if (input.trim() && !loading) {
                      handleSend();
                    }
                  }
                }}
                placeholder="Ask anything or describe the task you need help with (EN / ภาษาไทย)..."
                className="w-full min-h-[60px] max-h-[150px] resize-none bg-transparent px-1.5 py-1 text-[12.5px] leading-relaxed text-slate-800 placeholder:text-slate-400 focus:outline-none"
              />
              <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/70">
                <span className="text-[10px] text-slate-400 pl-1">
                  Enter to send · Shift+Enter new line
                </span>
                <Button
                  type="submit"
                  size="sm"
                  disabled={loading || !input.trim()}
                  className="h-8 px-3.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold gap-1.5 cursor-pointer"
                >
                  {loading ? <Loader2 size={13} className="animate-spin" /> : <Send size={12} />}
                  <span>Send</span>
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
