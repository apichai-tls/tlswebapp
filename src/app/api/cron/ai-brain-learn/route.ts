import crypto from "crypto";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import {
  collectBusinessStudyCorpus,
  collectCustomerReplyThreads,
} from "@/lib/ai-brain/business-learner";
import {
  learnCustomerReplyStyleWithAi,
  studyBusinessWithGemini,
} from "@/lib/ai-brain/gemini";
import {
  loadModelRoutingConfig,
  loadResolvedGeminiApiKey,
  loadResolvedOpenAiApiKey,
} from "@/lib/ai-brain/model-routing";

export const dynamic = "force-dynamic";
// Learning pass takes 1–2 minutes (business study + customer reply study)
export const maxDuration = 300;

function verifyCronToken(request: Request): boolean {
  // No hard-coded fallback: this job only runs when CRON_SECRET is configured in the environment
  const expectedToken = (process.env.CRON_SECRET || "").trim();
  if (!expectedToken) return false;

  // Header-only (Bearer or x-cron-secret) so the secret never appears in URLs or access logs
  const authHeader = request.headers.get("authorization");
  const bearerToken = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : null;
  const headerToken = request.headers.get("x-cron-secret")?.trim();
  const suppliedToken = bearerToken || headerToken || "";

  if (!suppliedToken || suppliedToken.length !== expectedToken.length) {
    return false;
  }
  return crypto.timingSafeEqual(Buffer.from(suppliedToken), Buffer.from(expectedToken));
}

export async function GET(request: Request) {
  if (!(process.env.CRON_SECRET || "").trim()) {
    return NextResponse.json(
      { success: false, error: "CRON_SECRET is not configured on this server." },
      { status: 503 }
    );
  }
  if (!verifyCronToken(request)) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { searchParams } = new URL(request.url);
    const force = searchParams.get("force") === "1" || searchParams.get("force") === "true";
    const windowDays = Math.max(7, Math.min(90, Number(searchParams.get("days") || 30) || 30));

    // Skip if a learning run already completed within the last 18 hours (unless forced)
    if (!force) {
      const latest = await prisma.aiBrainRun.findFirst({
        where: { status: "learning_completed" },
        orderBy: { createdAt: "desc" },
        select: { id: true, createdAt: true },
      });
      if (latest && Date.now() - latest.createdAt.getTime() < 18 * 60 * 60 * 1000) {
        return NextResponse.json({
          success: true,
          skipped: true,
          reason: `Already studied recently at ${latest.createdAt.toISOString()}`,
        });
      }
    }

    const [routing, geminiKey, openAiKey] = await Promise.all([
      loadModelRoutingConfig(),
      loadResolvedGeminiApiKey(),
      loadResolvedOpenAiApiKey(),
    ]);

    if (!geminiKey.apiKey && !openAiKey.apiKey) {
      return NextResponse.json(
        { success: false, error: "No OpenAI or Gemini API key configured." },
        { status: 400 }
      );
    }

    const [corpus, replyThreads, existingMemories] = await Promise.all([
      collectBusinessStudyCorpus(windowDays),
      collectCustomerReplyThreads(Math.max(windowDays, 60), 22),
      prisma.aiBrainMemory.findMany({
        where: { isActive: true },
        orderBy: { updatedAt: "desc" },
        take: 100,
      }),
    ]);

    const memInputs = existingMemories.map((m) => ({
      id: m.id,
      category: m.category,
      title: m.title,
      content: m.content,
      source: m.source,
    }));

    // 1. Study full business snapshot
    const studyResult = await studyBusinessWithGemini({
      corpus,
      existingMemories: memInputs,
      modelOverride: routing.study,
      fallbackModel: routing.fallback,
      apiKeyOverride: geminiKey.apiKey || undefined,
    });

    let newBusinessMemories = 0;
    if (studyResult) {
      for (const lm of studyResult.learnedMemories) {
        const exists = await prisma.aiBrainMemory.findFirst({
          where: { title: { equals: lm.title.trim(), mode: "insensitive" } },
        });
        if (!exists) {
          await prisma.aiBrainMemory.create({
            data: {
              category: lm.category || "workflow",
              title: lm.title.trim(),
              content: lm.content.trim(),
              tags: lm.tags || "system-study,auto-cron",
              source: "ai_learned",
              confidence: lm.confidence ?? 0.85,
              isActive: true,
              createdByName: `Auto AI Study (${studyResult.modelUsed})`,
            },
          });
          newBusinessMemories++;
        }
      }

      await prisma.aiBrainRun.create({
        data: {
          windowDays,
          status: "learning_completed",
          modelUsed: studyResult.modelUsed,
          executiveSummary: studyResult.understandingSummary,
          metricsJson: JSON.stringify({
            mode: "learning",
            source: "auto_cron",
            coverageScores: studyResult.coverageScores,
            clarifyingQuestions: studyResult.clarifyingQuestions,
          }),
          insightsCount: newBusinessMemories,
          triggeredByName: "Auto Daily Learning Cron",
        },
      });
    }

    // 2. Study real Customer -> Staff reply threads
    let newReplyMemories = 0;
    let replyModelUsed: string | null = null;
    if (replyThreads.length > 0) {
      const replyResult = await learnCustomerReplyStyleWithAi({
        threads: replyThreads,
        existingMemories: memInputs,
        modelOverride: routing.study || routing.chat,
        fallbackModel: routing.fallback,
        apiKeyOverride: geminiKey.apiKey || undefined,
      });
      if (replyResult) {
        replyModelUsed = replyResult.modelUsed;
        for (const lm of replyResult.learnedMemories) {
          const exists = await prisma.aiBrainMemory.findFirst({
            where: { title: { equals: lm.title.trim(), mode: "insensitive" } },
          });
          if (!exists) {
            await prisma.aiBrainMemory.create({
              data: {
                category: "customer_communication",
                title: lm.title.trim(),
                content: lm.content.trim(),
                tags: lm.tags || "customer-replies,social-inbox,auto-cron",
                source: "ai_learned",
                confidence: 0.9,
                isActive: true,
                createdByName: `Auto Reply Study (${replyResult.modelUsed})`,
              },
            });
            newReplyMemories++;
          }
        }
      }
    }

    return NextResponse.json({
      success: true,
      modelUsed: studyResult?.modelUsed || replyModelUsed || routing.study,
      coverageScores: studyResult?.coverageScores || null,
      threadsAnalyzed: replyThreads.length,
      newBusinessMemories,
      newReplyMemories,
    });
  } catch (err: unknown) {
    console.error("[cron/ai-brain-learn] Error:", err);
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : "Auto AI Brain learning failed" },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  return GET(request);
}
