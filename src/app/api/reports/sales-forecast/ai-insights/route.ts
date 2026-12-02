import { NextRequest, NextResponse } from "next/server";
import { GoogleGenAI } from "@google/genai";
import { resolveRequestUser, canAccessFinancialData } from "@/lib/server-auth";
import {
  loadModelRoutingConfig,
  loadResolvedGeminiApiKey,
} from "@/lib/ai-brain/model-routing";
import type { SalesForecastResult } from "@/lib/sales-forecast-engine";

export const dynamic = "force-dynamic";

export interface ForecastAiInsights {
  modelUsed: string;
  generatedAt: string;
  executiveSummary: string;
  seasonalityInsights: string[];
  anomalyExplanations: string[];
  growthOpportunities: Array<{
    title: string;
    detail: string;
    expectedImpact: "High" | "Medium" | "Low";
  }>;
  riskAlerts: Array<{
    title: string;
    detail: string;
    severity: "high" | "medium" | "low";
  }>;
  actionItems: Array<{
    action: string;
    owner: string;
    timeframe: string;
  }>;
}

const FORECAST_INSIGHTS_SCHEMA = {
  type: "object",
  properties: {
    executiveSummary: {
      type: "string",
      description:
        "3-4 sentence executive summary of projected revenue, growth momentum, cashflow health, and key takeaway for laundry shop management.",
    },
    seasonalityInsights: {
      type: "array",
      description: "2-4 concise observations on day-of-week demand peaks, slow days, and staffing/capacity implications.",
      items: { type: "string" },
    },
    anomalyExplanations: {
      type: "array",
      description: "1-3 observations interpreting any detected historical spikes or drops.",
      items: { type: "string" },
    },
    growthOpportunities: {
      type: "array",
      description: "2-4 concrete revenue/margin opportunities across branches, retail/corporate segments, categories, or wallet top-ups.",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          detail: { type: "string" },
          expectedImpact: { type: "string", enum: ["High", "Medium", "Low"] },
        },
        required: ["title", "detail", "expectedImpact"],
      },
    },
    riskAlerts: {
      type: "array",
      description: "1-3 concrete risks (declining branches, forecast uncertainty, channel concentration, corporate/retail imbalance).",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          detail: { type: "string" },
          severity: { type: "string", enum: ["high", "medium", "low"] },
        },
        required: ["title", "detail", "severity"],
      },
    },
    actionItems: {
      type: "array",
      description: "3-5 prioritized, immediately actionable next steps for branch managers, marketing, or operations.",
      items: {
        type: "object",
        properties: {
          action: { type: "string" },
          owner: { type: "string" },
          timeframe: { type: "string" },
        },
        required: ["action", "owner", "timeframe"],
      },
    },
  },
  required: [
    "executiveSummary",
    "seasonalityInsights",
    "anomalyExplanations",
    "growthOpportunities",
    "riskAlerts",
    "actionItems",
  ],
};

export async function POST(request: NextRequest) {
  try {
    const auth = await resolveRequestUser(request);
    if (!auth.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!canAccessFinancialData(auth.user)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await request.json();
    const forecast: SalesForecastResult | undefined = body?.forecast;
    if (!forecast || !forecast.kpis) {
      return NextResponse.json({ error: "Missing forecast payload" }, { status: 400 });
    }

    const { apiKey } = await loadResolvedGeminiApiKey();
    if (!apiKey) {
      return NextResponse.json(
        {
          error:
            "Gemini API key is not configured. Add GEMINI_API_KEY in environment or AI Brain Settings to enable AI Forecast Insights.",
        },
        { status: 503 }
      );
    }

    const routing = await loadModelRoutingConfig();
    const primaryModel = routing.ops_scan || routing.chat || "gemini-2.5-flash";
    const fallbackModel = routing.fallback || "gemini-2.5-flash";

    // Build a compact, PII-free digest for Gemini
    const digest = {
      horizonDays: forecast.horizonDays,
      branchFilter: forecast.branchId,
      segmentFilter: forecast.segment,
      historyDaysUsed: forecast.historyDaysUsed,
      actualSalesIncomeFormula: "Retail Sales (POS) + Corporate Sales + Member Top Up / New Members + Transport Fees",
      kpis: forecast.kpis,
      incomeStreams: forecast.incomeStreams,
      accuracy: forecast.accuracy,
      dowSeasonality: forecast.dowSeasonality,
      topBranches: forecast.branches.slice(0, 8),
      segments: forecast.segments,
      topCategories: forecast.categories.slice(0, 8),
      topItems: forecast.topItems.slice(0, 8),
      cashflowChannels: forecast.cashflowChannels.slice(0, 8),
      anomalies: forecast.anomalies.slice(0, 6),
    };

    const client = new GoogleGenAI({ apiKey });
    const systemInstruction = `You are the Chief Financial & Operations Analyst for "That Laundry Shop" (a multi-branch laundry & dry-cleaning business in Thailand, currency THB ฿).
In this business, "Actual Sales Income" is defined as the sum of 4 income streams:
1. Retail Sales (POS) — B2C laundry & dry-cleaning service sales
2. Corporate Sales — B2B & corporate account service sales
3. Member Top Up / New Members — wallet top-ups & member packages
4. Transport Fees — pickup & delivery fees

Analyze the statistical sales forecast data provided and return sharp, data-backed executive insights in JSON format.
Rules:
- Cite actual numbers (฿ amounts, %, order counts, branch names, categories, weekdays, and the 4 income streams) from the input data.
- Never invent figures not present in the digest.
- Focus on practical laundry business levers: growing Retail POS sales, expanding/retaining Corporate B2B accounts, boosting Member Top-Up/New Member conversions, optimizing Transport Fee recovery/rider routing around peak days, slow-day promos, and high-margin categories.
- Keep language clear, concise, and actionable.`;

    const inputPrompt = `Analyze this ${forecast.horizonDays}-day sales forecast digest and provide executive insights:\n\n${JSON.stringify(digest, null, 2)}`;

    const runModel = async (modelName: string) => {
      const interaction = await client.interactions.create({
        model: modelName,
        system_instruction: systemInstruction,
        input: inputPrompt,
        response_format: FORECAST_INSIGHTS_SCHEMA,
        store: false,
      });
      const text = interaction.output_text?.trim() || "";
      if (!text) return null;
      return { text, modelUsed: modelName };
    };

    let result: { text: string; modelUsed: string } | null = null;
    try {
      result = await runModel(primaryModel);
    } catch (err) {
      if (fallbackModel && fallbackModel !== primaryModel) {
        console.warn(
          `[Sales Forecast AI] Primary model "${primaryModel}" failed; retrying with "${fallbackModel}":`,
          err instanceof Error ? err.message : err
        );
        result = await runModel(fallbackModel);
      } else {
        throw err;
      }
    }

    if (!result) {
      return NextResponse.json(
        { error: "AI model returned an empty response" },
        { status: 502 }
      );
    }

    const parsed = JSON.parse(result.text);
    const insights: ForecastAiInsights = {
      modelUsed: result.modelUsed,
      generatedAt: new Date().toISOString(),
      executiveSummary: String(parsed.executiveSummary || ""),
      seasonalityInsights: Array.isArray(parsed.seasonalityInsights) ? parsed.seasonalityInsights : [],
      anomalyExplanations: Array.isArray(parsed.anomalyExplanations) ? parsed.anomalyExplanations : [],
      growthOpportunities: Array.isArray(parsed.growthOpportunities) ? parsed.growthOpportunities : [],
      riskAlerts: Array.isArray(parsed.riskAlerts) ? parsed.riskAlerts : [],
      actionItems: Array.isArray(parsed.actionItems) ? parsed.actionItems : [],
    };

    return NextResponse.json({ insights });
  } catch (err) {
    console.error("[API /reports/sales-forecast/ai-insights] Error:", err);
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to generate AI forecast insights",
      },
      { status: 500 }
    );
  }
}
