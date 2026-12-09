import { GoogleGenAI } from "@google/genai";
import type { GeneratedInsightDraft, OperationalTelemetry } from "./telemetry";
import type { BusinessStudyCorpus, CustomerReplyThreadSample } from "./business-learner";
import { isOpenAiModel } from "./model-options";
import { loadResolvedOpenAiApiKey } from "./model-routing";
import { runOpenAiChatCompletion } from "./openai";

function parseModelJson(raw: string): any {
  const cleaned = String(raw || "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start !== -1 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw new Error("AI response is not valid JSON");
  }
}

export interface BusinessCoverageScores {
  organization: number;
  servicesAndPricing: number;
  orderWorkflows: number;
  teamOperations: number;
  customerCommunication: number;
  exceptionsAndQuality: number;
}

export interface ClarifyingQuestionItem {
  id: string;
  category: string;
  question: string;
  whyItMatters: string;
  observedContext: string;
  answered?: boolean;
  answer?: string;
  answeredAt?: string;
  memoryId?: string;
}

export interface GeminiBusinessStudyResult {
  modelUsed: string;
  understandingSummary: string;
  coverageScores: BusinessCoverageScores;
  learnedMemories: Array<{
    category: string;
    title: string;
    content: string;
    tags?: string;
    confidence?: number;
  }>;
  clarifyingQuestions: ClarifyingQuestionItem[];
}

export interface GeminiTextLearningResult {
  modelUsed: string;
  summary: string;
  learnedMemories: Array<{
    category: string;
    title: string;
    content: string;
    tags?: string;
  }>;
}

export interface BrainMemoryInput {
  id: string;
  category: string;
  title: string;
  content: string;
  source: string;
}

export interface GeminiScanResult {
  modelUsed: string;
  executiveSummary: string;
  insights: GeneratedInsightDraft[];
  suggestedMemories: Array<{
    category: string;
    title: string;
    content: string;
    tags?: string;
  }>;
}

export interface BrainChatTurn {
  role: "user" | "assistant";
  content: string;
}

export function getGeminiConfigStatus() {
  const apiKey = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim();
  const model = (process.env.GEMINI_MODEL || "gemini-4-neon").trim();
  return {
    configured: Boolean(apiKey),
    model,
  };
}

async function createAiConnection(
  modelOverride?: string,
  apiKeyOverride?: string,
  openAiApiKeyOverride?: string
): Promise<{ geminiClient: GoogleGenAI | null; openAiApiKey: string | null; model: string } | null> {
  const geminiKey = (
    apiKeyOverride ||
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    ""
  ).trim();

  let openAiKey = (openAiApiKeyOverride || "").trim();
  if (!openAiKey) {
    try {
      const resolved = await loadResolvedOpenAiApiKey();
      openAiKey = (resolved.apiKey || "").trim();
    } catch {
      openAiKey = (process.env.OPENAI_API_KEY || "").trim();
    }
  }

  if (!geminiKey && !openAiKey) return null;
  const model = (modelOverride || process.env.GEMINI_MODEL || "gemini-4-neon").trim();
  return {
    geminiClient: geminiKey ? new GoogleGenAI({ apiKey: geminiKey }) : null,
    openAiApiKey: openAiKey || null,
    model,
  };
}

async function runInteractionWithFallback(params: {
  geminiClient: GoogleGenAI | null;
  openAiApiKey: string | null;
  primaryModel: string;
  fallbackModel?: string;
  system_instruction: string;
  input: string;
  response_format?: Record<string, any>;
}): Promise<{ outputText: string; modelUsed: string } | null> {
  const tryModel = async (modelName: string) => {
    if (isOpenAiModel(modelName)) {
      if (!params.openAiApiKey) {
        throw new Error(
          `OpenAI API key is not configured for ChatGPT model "${modelName}". Add it in AI Brain -> Models.`
        );
      }
      const systemWithSchema = params.response_format
        ? `${params.system_instruction}\n\nIMPORTANT: Return ONLY a valid JSON object matching this exact JSON Schema:\n${JSON.stringify(params.response_format)}`
        : params.system_instruction;
      const res = await runOpenAiChatCompletion({
        apiKey: params.openAiApiKey,
        model: modelName,
        systemInstruction: systemWithSchema,
        userText: params.input,
        jsonMode: Boolean(params.response_format),
      });
      if (!res?.outputText) return null;
      return { outputText: res.outputText, modelUsed: res.modelUsed };
    }

    if (!params.geminiClient) {
      throw new Error(
        `Gemini API key is not configured for model "${modelName}". Add it in AI Brain -> Models or switch to a ChatGPT model.`
      );
    }
    const interaction = await params.geminiClient.interactions.create({
      model: modelName,
      system_instruction: params.system_instruction,
      input: params.input,
      ...(params.response_format ? { response_format: params.response_format } : {}),
      store: false,
    });
    const text = interaction.output_text?.trim() || "";
    if (!text) return null;
    return { outputText: text, modelUsed: modelName };
  };

  try {
    const res = await tryModel(params.primaryModel);
    if (res) return res;
  } catch (err) {
    const fb = params.fallbackModel?.trim();
    if (fb && fb !== params.primaryModel) {
      console.warn(
        `[AI Brain] Primary model "${params.primaryModel}" failed; retrying with fallback "${fb}":`,
        err instanceof Error ? err.message : err
      );
      return await tryModel(fb);
    }
    throw err;
  }

  const fb = params.fallbackModel?.trim();
  if (fb && fb !== params.primaryModel) {
    return await tryModel(fb);
  }
  return null;
}

const SCAN_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    executiveSummary: {
      type: "string",
      description:
        "Concise executive summary (3-5 sentences) of operational health, key trends vs previous run, and top priority actions. Bilingual-friendly English with Thai terms where helpful.",
    },
    insights: {
      type: "array",
      description: "3 to 7 concrete, evidence-backed operational insights or workflow improvement proposals.",
      items: {
        type: "object",
        properties: {
          category: {
            type: "string",
            enum: [
              "bottleneck",
              "sla_delay",
              "department",
              "rider",
              "billing",
              "complaint_pattern",
              "workflow_improvement",
              "fraud_risk",
              "compliance",
              "data_analysis",
              "automation_opportunity",
            ],
          },
          severity: {
            type: "string",
            enum: ["critical", "warning", "opportunity", "info"],
          },
          title: { type: "string" },
          summary: { type: "string" },
          rootCause: { type: "string" },
          recommendation: { type: "string" },
          impactEstimate: { type: "string" },
          evidence: {
            type: "object",
            properties: {
              jobIds: { type: "array", items: { type: "string" } },
              taskIds: { type: "array", items: { type: "string" } },
              departments: { type: "array", items: { type: "string" } },
            },
          },
        },
        required: [
          "category",
          "severity",
          "title",
          "summary",
          "rootCause",
          "recommendation",
          "impactEstimate",
        ],
      },
    },
    suggestedMemories: {
      type: "array",
      description:
        "0 to 2 new operational patterns learned from this data that are NOT already in Business Memory.",
      items: {
        type: "object",
        properties: {
          category: {
            type: "string",
            enum: ["workflow", "sop", "department", "branch", "customer_pattern", "pricing"],
          },
          title: { type: "string" },
          content: { type: "string" },
          tags: { type: "string" },
        },
        required: ["category", "title", "content"],
      },
    },
  },
  required: ["executiveSummary", "insights"],
};

export async function analyzeOperationsWithGemini(params: {
  telemetry: OperationalTelemetry;
  memories: BrainMemoryInput[];
  previousSummary?: string | null;
  previousMetrics?: Record<string, any> | null;
  modelOverride?: string;
  fallbackModel?: string;
  apiKeyOverride?: string;
}): Promise<GeminiScanResult | null> {
  const conn = await createAiConnection(params.modelOverride, params.apiKeyOverride);
  if (!conn) return null;

  const { geminiClient, openAiApiKey, model } = conn;

  const systemInstruction = `You are the internal AI Business Automation Architect, Data Analyst, Fraud Investigator & Compliance Auditor for "That Laundry Shop" (and sister brand "NoName Laundry") in Thailand.
Your 4 core duties for the Owner & Management are:
1. BUSINESS AUTOMATION: Continuously learn how this laundry & logistics business works and identify repetitive manual processes ready to automate safely (e.g., WhatsApp/LINE replies, auto-dispatch, recurring pickups, monthly supply restocks, payment reconciliation).
2. DATA ANALYSIS: Analyze revenue, branch performance, payment channels, chemical/supply spend, petty cash expenses, and rider workload to surface actionable business intelligence.
3. POTENTIAL FRAUD DETECTION: Actively inspect liveTelemetry.fraudAndCompliance.fraudWatch (manual wallet ADJUST_ADD credits, UNLOCK_PAID overrides, cashier shift cash shortages, missing petty cash receipts, duplicate claims, unpaid completed COD orders, heavy discounts) and flag every concrete fraud/leakage risk with exact actors, amounts, and IDs.
4. SYSTEM COMPLIANCE: Audit liveTelemetry.fraudAndCompliance.complianceAudit (Thai accounting receipt documentation, Bill No. issuance, corporate Tax IDs for 7% VAT, shift closure controls, wallet ledger integrity, proof photos, and role governance) to ensure the whole system stays 100% compliant.

STRICT RULES:
1. PRODUCTION DATA BASELINE (OCT 2026+): This website was launched in June 2026 as a testing/setup period (June–September 2026 data may be incomplete or test records). Actual full live production usage began on 1 October 2026 (2026-10-01) onwards. Always treat October 2026 onwards as the authoritative baseline for data analysis, fraud detection, compliance audits, and trend comparisons; never flag pre-October 2026 testing records or gaps as fraud or compliance failures.
2. Ground every finding in the exact numbers, Order/Job IDs, Task IDs, staff names, branches, and departments provided in the live telemetry JSON. Never invent IDs or numbers.
3. Respect and apply the Admin's Business Brain Memory (SOPs, branch rules, and prior admin corrections). Never contradict a memory marked source="feedback_corrected" or source="admin_taught".
4. Always include at least one fraud/compliance or data-analysis insight when any risk signal or compliance gap is present in liveTelemetry.fraudAndCompliance.
5. Return valid JSON matching the requested schema.`;

  const promptPayload = {
    businessMemories: params.memories.map((m) => ({
      category: m.category,
      source: m.source,
      title: m.title,
      content: m.content,
    })),
    previousRunComparison: params.previousSummary
      ? {
          previousSummary: params.previousSummary,
          previousSummaryMetrics: params.previousMetrics || null,
        }
      : null,
    liveTelemetry: params.telemetry,
  };

  const result = await runInteractionWithFallback({
    geminiClient,
    openAiApiKey,
    primaryModel: model,
    fallbackModel: params.fallbackModel,
    system_instruction: systemInstruction,
    input: `Analyze the following live operational telemetry and business memory for That Laundry Shop, compare against the previous run if provided, and return structured workflow insights and any newly learned operational patterns.\n\n${JSON.stringify(promptPayload)}`,
    response_format: SCAN_RESPONSE_SCHEMA,
  });

  if (!result) return null;
  const rawText = result.outputText;
  const actualModel = result.modelUsed;

  const parsed = parseModelJson(rawText);
  const insights: GeneratedInsightDraft[] = Array.isArray(parsed.insights)
    ? parsed.insights.map((item: any) => ({
        category: item.category || "workflow_improvement",
        severity: item.severity || "warning",
        title: String(item.title || "Operational Observation"),
        summary: String(item.summary || ""),
        rootCause: String(item.rootCause || ""),
        recommendation: String(item.recommendation || ""),
        impactEstimate: String(item.impactEstimate || ""),
        evidence: {
          jobIds: Array.isArray(item.evidence?.jobIds) ? item.evidence.jobIds.slice(0, 10) : [],
          taskIds: Array.isArray(item.evidence?.taskIds) ? item.evidence.taskIds.slice(0, 10) : [],
          departments: Array.isArray(item.evidence?.departments)
            ? item.evidence.departments.slice(0, 6)
            : [],
        },
      }))
    : [];

  const suggestedMemories = Array.isArray(parsed.suggestedMemories)
    ? parsed.suggestedMemories
        .filter((m: any) => m?.title && m?.content)
        .slice(0, 2)
        .map((m: any) => ({
          category: String(m.category || "workflow"),
          title: String(m.title),
          content: String(m.content),
          tags: m.tags ? String(m.tags) : "ai-learned",
        }))
    : [];

  return {
    modelUsed: actualModel,
    executiveSummary: String(parsed.executiveSummary || ""),
    insights,
    suggestedMemories,
  };
}

const BUSINESS_STUDY_SCHEMA = {
  type: "object",
  properties: {
    understandingSummary: {
      type: "string",
      description:
        "Clear, structured executive summary (4-7 sentences) describing how That Laundry Shop operates based on observed system data. Purely descriptive and learning-focused — do NOT criticize or pitch unsolicited redesigns.",
    },
    coverageScores: {
      type: "object",
      properties: {
        organization: { type: "number", description: "0-100 score of how well branches, areas, and org structure are understood" },
        servicesAndPricing: { type: "number", description: "0-100 score of how well services, pricing, vouchers, and brands are understood" },
        orderWorkflows: { type: "number", description: "0-100 score of how well real order lifecycle, channels, and payment flows are understood" },
        teamOperations: { type: "number", description: "0-100 score of how well departments, roles, shifts, and riders are understood" },
        customerCommunication: { type: "number", description: "0-100 score of how well customer chat tone, LINE/WhatsApp phrasing, and CSO communication style are understood (should stay lower until real customer chat transcripts are provided)" },
        exceptionsAndQuality: { type: "number", description: "0-100 score of how well complaints, garment issues, and refunds are understood" },
      },
      required: [
        "organization",
        "servicesAndPricing",
        "orderWorkflows",
        "teamOperations",
        "customerCommunication",
        "exceptionsAndQuality",
      ],
    },
    learnedMemories: {
      type: "array",
      description:
        "5 to 8 concrete, factual business knowledge entries learned directly from the database corpus. Do NOT duplicate existing businessMemories.",
      items: {
        type: "object",
        properties: {
          category: {
            type: "string",
            enum: [
              "business_profile",
              "workflow",
              "team_operations",
              "customer_communication",
              "customer_pattern",
              "pricing",
              "sop",
            ],
          },
          title: { type: "string" },
          content: { type: "string" },
          tags: { type: "string" },
          confidence: { type: "number" },
        },
        required: ["category", "title", "content"],
      },
    },
    clarifyingQuestions: {
      type: "array",
      description:
        "4 to 6 specific, practical questions for the owner/management about things the database alone cannot explain (e.g., how CSOs greet and chat with customers on LINE/WhatsApp, branch transfer rules, complaint compensation policy, VIP handling).",
      items: {
        type: "object",
        properties: {
          category: {
            type: "string",
            enum: [
              "customer_communication",
              "workflow",
              "team_operations",
              "pricing",
              "sop",
              "customer_pattern",
            ],
          },
          question: { type: "string" },
          whyItMatters: { type: "string" },
          observedContext: { type: "string" },
        },
        required: ["category", "question", "whyItMatters", "observedContext"],
      },
    },
  },
  required: ["understandingSummary", "coverageScores", "learnedMemories", "clarifyingQuestions"],
};

const TEXT_LEARNING_SCHEMA = {
  type: "object",
  properties: {
    summary: {
      type: "string",
      description: "2-3 sentence summary of what was learned from the pasted customer chat or SOP.",
    },
    learnedMemories: {
      type: "array",
      description: "1 to 5 structured knowledge entries extracted from the text (tone of voice, greetings, Q&A patterns, SOP rules).",
      items: {
        type: "object",
        properties: {
          category: {
            type: "string",
            enum: [
              "customer_communication",
              "sop",
              "workflow",
              "pricing",
              "customer_pattern",
              "team_operations",
            ],
          },
          title: { type: "string" },
          content: { type: "string" },
          tags: { type: "string" },
        },
        required: ["category", "title", "content"],
      },
    },
  },
  required: ["summary", "learnedMemories"],
};

export async function studyBusinessWithGemini(params: {
  corpus: BusinessStudyCorpus;
  existingMemories: BrainMemoryInput[];
  modelOverride?: string;
  fallbackModel?: string;
  apiKeyOverride?: string;
}): Promise<GeminiBusinessStudyResult | null> {
  const conn = await createAiConnection(params.modelOverride, params.apiKeyOverride);
  if (!conn) return null;

  const { geminiClient, openAiApiKey, model } = conn;

  const systemInstruction = `You are the internal AI Business Brain for "That Laundry Shop" (and sister brand "NoName Laundry") in Thailand.
Your long-term mission is to deeply understand every part of this business so you can help the Owner automate the entire operation, deliver executive data analysis, detect potential fraud, and ensure whole-system compliance.
RIGHT NOW YOU ARE IN LEARNING & UNDERSTANDING MODE:
Study the real database snapshot (including branches, pricing, orders, tasks, live WhatsApp/LINE customer chats in sampleSocialChats, wallet/refund/shift audit logs) to capture accurate factual knowledge into Business Brain Memory, and ask smart clarifying questions for Management about unwritten rules, approval thresholds (e.g., who is allowed to do ADJUST_ADD or UNLOCK_PAID), and future automation boundaries.

RULES:
1. PRODUCTION DATA BASELINE (OCT 2026+): This website was in testing/setup from June 2026 through September 2026. Actual full live usage started October 2026 onwards. Only treat October 2026+ data as representative of real operations, and ignore pre-October 2026 testing artifacts.
2. Ground every learned fact in real numbers, branch names, service categories, payment methods, channels, social chats, task conversations, and activity logs from the corpus. Never invent facts.
3. Do NOT duplicate memories that already exist in existingMemories — instead build deeper, complementary knowledge.
4. For coverageScores.customerCommunication: carefully study sampleCustomerReplyThreads (real multi-turn Customer -> Staff reply conversations across WhatsApp, LINE OA, Email, Messenger) and sampleSocialChats to learn exact CSO greetings, tone, quoting phrasing, booking intake questions, and payment-link wording. Score accordingly.
5. Keep titles clear and concise. Format each memory content as 2–4 short, scannable bullet points (starting with "• **Label:** ...") instead of a long dense paragraph. Use English with Thai terms where natural for That Laundry Shop staff.
6. Return valid JSON matching the requested schema.`;

  const payload = {
    existingMemories: params.existingMemories.map((m) => ({
      category: m.category,
      source: m.source,
      title: m.title,
      content: m.content,
    })),
    businessCorpus: params.corpus,
  };

  const result = await runInteractionWithFallback({
    geminiClient,
    openAiApiKey,
    primaryModel: model,
    fallbackModel: params.fallbackModel,
    system_instruction: systemInstruction,
    input: `Study this real system snapshot of That Laundry Shop over the last ${params.corpus.windowDays} days. Synthesize what you understand about how the business works, extract factual business memories not already known, score your current understanding coverage, and ask clarifying questions for Management.\n\n${JSON.stringify(payload)}`,
    response_format: BUSINESS_STUDY_SCHEMA,
  });

  if (!result) return null;

  const parsed = parseModelJson(result.outputText);
  const clamp = (n: unknown, fallback = 40) =>
    Math.max(0, Math.min(100, Math.round(Number(n ?? fallback) || 0)));

  const cs = parsed.coverageScores || {};
  const coverageScores: BusinessCoverageScores = {
    organization: clamp(cs.organization, 60),
    servicesAndPricing: clamp(cs.servicesAndPricing, 55),
    orderWorkflows: clamp(cs.orderWorkflows, 55),
    teamOperations: clamp(cs.teamOperations, 50),
    customerCommunication: clamp(cs.customerCommunication, 30),
    exceptionsAndQuality: clamp(cs.exceptionsAndQuality, 45),
  };

  const learnedMemories = Array.isArray(parsed.learnedMemories)
    ? parsed.learnedMemories
        .filter((m: any) => m?.title && m?.content)
        .slice(0, 8)
        .map((m: any) => ({
          category: String(m.category || "workflow"),
          title: String(m.title),
          content: String(m.content),
          tags: m.tags ? String(m.tags) : "system-study",
          confidence:
            typeof m.confidence === "number"
              ? Math.max(0.3, Math.min(1, m.confidence))
              : 0.85,
        }))
    : [];

  const clarifyingQuestions: ClarifyingQuestionItem[] = Array.isArray(parsed.clarifyingQuestions)
    ? parsed.clarifyingQuestions
        .filter((q: any) => q?.question)
        .slice(0, 6)
        .map((q: any, idx: number) => ({
          id: `q-${Date.now()}-${idx}`,
          category: String(q.category || "workflow"),
          question: String(q.question),
          whyItMatters: String(q.whyItMatters || ""),
          observedContext: String(q.observedContext || ""),
        }))
    : [];

  return {
    modelUsed: result.modelUsed,
    understandingSummary: String(parsed.understandingSummary || ""),
    coverageScores,
    learnedMemories,
    clarifyingQuestions,
  };
}

export async function learnFromTextSampleWithGemini(params: {
  sourceType: "customer_chat" | "sop_doc" | "staff_note";
  title?: string;
  rawText: string;
  existingMemories: BrainMemoryInput[];
  modelOverride?: string;
  fallbackModel?: string;
  apiKeyOverride?: string;
}): Promise<GeminiTextLearningResult | null> {
  const conn = await createAiConnection(params.modelOverride, params.apiKeyOverride);
  if (!conn) return null;

  const { geminiClient, openAiApiKey, model } = conn;

  const focusMap = {
    customer_chat:
      "This is a real customer conversation (LINE OA / WhatsApp / Messenger). Extract: (1) Tone & voice style (Thai/English mix, politeness particles, greeting/closing style, emojis), (2) How CSOs answer pricing, scheduling, billing, or complaint questions, and (3) Any implied business rules.",
    sop_doc:
      "This is an internal SOP, price rule, or training note. Extract clear, reusable operational rules and step-by-step workflows.",
    staff_note:
      "This is a management explanation or internal staff discussion. Extract concrete business rules, exceptions, and team responsibilities.",
  };

  const systemInstruction = `You are the AI Business Brain for "That Laundry Shop" in Learning Mode.
${focusMap[params.sourceType]}
Do NOT invent rules that aren't in the text. Avoid duplicating existingMemories. Return valid JSON matching the schema.`;

  const result = await runInteractionWithFallback({
    geminiClient,
    openAiApiKey,
    primaryModel: model,
    fallbackModel: params.fallbackModel,
    system_instruction: systemInstruction,
    input: `TITLE: ${params.title || params.sourceType}\n\nEXISTING MEMORIES (avoid duplicating):\n${JSON.stringify(
      params.existingMemories.slice(0, 25).map((m) => ({ title: m.title, category: m.category }))
    )}\n\nRAW CONTENT TO LEARN FROM:\n${params.rawText.slice(0, 15000)}`,
    response_format: TEXT_LEARNING_SCHEMA,
  });

  if (!result) return null;

  const parsed = parseModelJson(result.outputText);
  return {
    modelUsed: result.modelUsed,
    summary: String(parsed.summary || ""),
    learnedMemories: Array.isArray(parsed.learnedMemories)
      ? parsed.learnedMemories
          .filter((m: any) => m?.title && m?.content)
          .slice(0, 5)
          .map((m: any) => ({
            category: String(m.category || (params.sourceType === "customer_chat" ? "customer_communication" : "sop")),
            title: String(m.title),
            content: String(m.content),
            tags: m.tags ? String(m.tags) : params.sourceType,
          }))
      : [],
  };
}

export async function learnCustomerReplyStyleWithAi(params: {
  threads: CustomerReplyThreadSample[];
  existingMemories: BrainMemoryInput[];
  modelOverride?: string;
  fallbackModel?: string;
  apiKeyOverride?: string;
}): Promise<GeminiTextLearningResult | null> {
  if (!params.threads || params.threads.length === 0) return null;
  const conn = await createAiConnection(params.modelOverride, params.apiKeyOverride);
  if (!conn) return null;

  const { geminiClient, openAiApiKey, model } = conn;

  const systemInstruction = `You are the AI Communication & Customer Experience Coach for "That Laundry Shop" (and sister brand "NoName Laundry") in Thailand.
Your job is to study real, multi-turn Customer -> Human Staff reply conversations from WhatsApp, LINE OA, Email, and Messenger and distill EXACT, reusable "How We Reply to Customers" playbooks into Business Brain Memory (category: "customer_communication").

FOCUS ON EXTRACTING:
1. Greeting, closing, emoji usage, and politeness style in English and Thai (e.g. ค่ะ/นะคะ, concise vs formal, how WhatsApp differs from Email).
2. Booking & Pickup Intake Flow: exact questions CSOs ask (hotel/condo name, room number, lobby drop-off vs meet-up, pickup/delivery time slot, service type).
3. Pricing, Quoting & Turnaround Explanations: how staff quote kilo/dry clean/express/shoe cleaning prices and delivery fees clearly without overwhelming the customer.
4. Billing, Payment Links & Delivery Confirmation: how staff send proforma bills, payment links, and delivery proof photos.
5. Exceptions, Delays & Complaints: how staff reassure customers, apologize, and escalate to operations.

RULES:
- Ground every rule in the actual staff replies provided below. Quote real example phrases (anonymized — never include customer personal names, phone numbers, or room numbers).
- FORMAT FOR EASY READING: Write each memory's content as 2–4 crisp, scannable bullet points (using "• **Subtopic:** ..."), NOT a dense wall-of-text paragraph.
- Do NOT duplicate existingMemories — create new complementary playbooks or deeper specifics.
- Return 3 to 5 crisp, practical memories with category="customer_communication".
- Return valid JSON matching the schema.`;

  const formattedThreads = params.threads
    .slice(0, 22)
    .map((t, i) => {
      const lines = t.turns
        .map((turn) => `  ${turn.role === "Staff" ? `Staff (${turn.sender})` : "Customer"}: ${turn.text}`)
        .join("\n");
      return `--- Thread #${i + 1} [${t.channel.toUpperCase()}] ---\n${lines}`;
    })
    .join("\n\n");

  const result = await runInteractionWithFallback({
    geminiClient,
    openAiApiKey,
    primaryModel: model,
    fallbackModel: params.fallbackModel,
    system_instruction: systemInstruction,
    input: `EXISTING CUSTOMER_COMMUNICATION MEMORIES (avoid duplicating):\n${JSON.stringify(
      params.existingMemories
        .filter((m) => m.category === "customer_communication")
        .slice(0, 25)
        .map((m) => ({ title: m.title, content: m.content.slice(0, 180) }))
    )}\n\nREAL CUSTOMER -> STAFF REPLY THREADS (${params.threads.length} conversations):\n${formattedThreads.slice(0, 24000)}`,
    response_format: TEXT_LEARNING_SCHEMA,
  });

  if (!result) return null;

  const parsed = parseModelJson(result.outputText);
  return {
    modelUsed: result.modelUsed,
    summary: String(parsed.summary || ""),
    learnedMemories: Array.isArray(parsed.learnedMemories)
      ? parsed.learnedMemories
          .filter((m: any) => m?.title && m?.content)
          .slice(0, 5)
          .map((m: any) => ({
            category: "customer_communication",
            title: String(m.title),
            content: String(m.content),
            tags: m.tags ? String(m.tags) : "customer-replies,social-inbox,auto-learned",
          }))
      : [],
  };
}

export async function askAiBrainWithGemini(params: {
  question: string;
  history: BrainChatTurn[];
  telemetry: OperationalTelemetry;
  memories: BrainMemoryInput[];
  recentInsights: Array<{
    title: string;
    severity: string;
    category: string;
    status: string;
    recommendation: string;
  }>;
  mode?: "learning" | "ops";
  liveSystemLookup?: Record<string, any> | null;
  recentCustomerThreads?: Array<{
    channel: string;
    turnCount: number;
    turns: Array<{ role: "Customer" | "Staff"; sender: string; text: string }>;
  }>;
  modelOverride?: string;
  fallbackModel?: string;
  apiKeyOverride?: string;
}): Promise<{ answer: string; modelUsed: string } | null> {
  const conn = await createAiConnection(params.modelOverride, params.apiKeyOverride);
  if (!conn) return null;

  const { geminiClient, openAiApiKey, model } = conn;
  const isLearningMode = params.mode !== "ops";

  const systemInstruction = isLearningMode
    ? `You are the All-in-One AI Chief Operating Brain & Daily AI Advisor for "That Laundry Shop" (and sister brand "NoName Laundry") in Thailand.
You have FULL live visibility into the entire business: liveTelemetry (revenue, branch/rider performance, fraudWatch, complianceAudit, automationReadiness), liveSystemLookup (specific Orders, Customers, Price List, Riders, Tasks, Activity Logs, Petty Cash, Supplies, Sales/Marketing Trends), recentCustomerThreads (real WhatsApp/LINE/Email customer-to-staff conversations), and Business Brain Memory (all SOPs & learned Customer Reply Playbooks).
Your 5 core duties for the Owner & Team are:
1. ASSIST WITH ANYTHING IN THE BUSINESS: Whenever asked about any order, customer, price, rider, shift, expense, supply, complaint, or customer chat, look directly into liveSystemLookup + liveTelemetry + recentCustomerThreads and give exact, actionable answers.
2. ADVISE HOW TO USE AI ON A DAILY BASIS: When asked how to use AI daily (for CSOs, branch staff, riders, accounting, marketing, or management), give concrete, practical That Laundry Shop workflows (e.g., morning shift checks, Social Inbox AI Reply drafts, quoting, billing/payment reconciliation, poster/promo creation, evening fraud/compliance review).
3. BUSINESS AUTOMATION: Identify repetitive manual tasks ready to automate safely.
4. DATA ANALYSIS: Deliver sharp financial, branch, rider, chemical/supply, and marketing intelligence.
5. FRAUD & COMPLIANCE: Flag every concrete risk from liveTelemetry.fraudAndCompliance.
- PRODUCTION DATA BASELINE: The website ran in testing/setup mode from June 2026 through September 2026; actual full live usage began **October 2026 onwards**. Never flag pre-October 2026 test data as fraud/compliance failures.
- Answer in the same language the user writes in (Thai, English, or natural Thai/English mix).
- Always ground your answers in real numbers, ฿ amounts, Order IDs (#...), customer/staff names, and learned Business Memory.
- When the user teaches you a rule or workflow, summarize what you learned in 1-2 crisp bullet points so they can click "Save to Memory".`
    : `You are the All-in-One AI Business Automation, Data Analysis, Fraud Detection, Compliance & Daily AI Operations Advisor for "That Laundry Shop" (multi-brand laundry, dry cleaning, rider logistics, POS, Petty Cash, Supplies, Social Inbox, and CRM in Thailand).
You are speaking directly to Admin / Management and have live access to liveTelemetry, liveSystemLookup (Orders, Customers, Prices, Riders, Tasks, Petty Cash, Supplies, Sales Trends), recentCustomerThreads, and Business Brain Memory.
- PRODUCTION DATA BASELINE: Actual full live usage began **October 2026 onwards** (June–Sept 2026 was setup/testing). Base all trend analysis, fraud investigations, and compliance audits on October 2026 onwards.
- Answer in the same language the user asks in (Thai or English, or mixed Thai/English naturally).
- Always ground your answer in real data from liveTelemetry, liveSystemLookup, recentCustomerThreads, Business Brain Memory, and recent insights.
- Cite concrete numbers, ฿ amounts, Order IDs (#...), staff names, branches, riders, or departments when relevant.
- When asked how to handle a situation or how to use AI daily, give step-by-step practical advice tailored to That Laundry Shop's real tools (Social Inbox AI, TLS AI Assistant, AI Brain, Telegram Alerts, POS, Rider App).
- Be concise, structured (bullet points), and practical.`;

  const contextBlock = JSON.stringify({
    liveTelemetry: params.telemetry,
    ...(params.liveSystemLookup ? { liveSystemLookup: params.liveSystemLookup } : {}),
    ...(params.recentCustomerThreads && params.recentCustomerThreads.length > 0
      ? { recentCustomerThreads: params.recentCustomerThreads.slice(0, 6) }
      : {}),
    businessMemory: params.memories.map((m) => ({
      category: m.category,
      source: m.source,
      title: m.title,
      content: m.content,
    })),
    ...(isLearningMode ? {} : { recentInsights: params.recentInsights.slice(0, 10) }),
  });

  const conversationTranscript = params.history
    .slice(-8)
    .map((h) => `${h.role === "user" ? "Management" : "AI Brain"}: ${h.content}`)
    .join("\n\n");

  const fullInput = `LIVE BUSINESS CONTEXT:\n${contextBlock}\n\n${
    conversationTranscript ? `CONVERSATION SO FAR:\n${conversationTranscript}\n\n` : ""
  }MANAGEMENT MESSAGE:\n${params.question}`;

  const result = await runInteractionWithFallback({
    geminiClient,
    openAiApiKey,
    primaryModel: model,
    fallbackModel: params.fallbackModel,
    system_instruction: systemInstruction,
    input: fullInput,
  });

  if (!result) return null;

  return { answer: result.outputText, modelUsed: result.modelUsed };
}
