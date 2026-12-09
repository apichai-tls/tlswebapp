"use server";

import fs from "fs";
import path from "path";
import { GoogleGenAI } from "@google/genai";
import { prisma } from "@/lib/prisma";

let cachedCompanyLogoBase64: string | null = null;
function loadCompanyLogoBase64(): string | null {
  if (cachedCompanyLogoBase64 !== null) return cachedCompanyLogoBase64;
  try {
    const logoPath = path.join(process.cwd(), "public", "logo.png");
    if (fs.existsSync(logoPath)) {
      cachedCompanyLogoBase64 = fs.readFileSync(logoPath).toString("base64");
      return cachedCompanyLogoBase64;
    }
  } catch (err) {
    console.warn("[AI Image Gen] Could not load public/logo.png:", err);
  }
  return null;
}
import { assertServerActionAuthorized } from "@/lib/server-auth";
import { createPettyCashTransactionAction } from "@/actions/db";
import {
  loadModelRoutingConfig,
  loadResolvedGeminiApiKey,
  loadResolvedOpenAiApiKey,
} from "@/lib/ai-brain/model-routing";
import { isOpenAiModel } from "@/lib/ai-brain/model-options";
import { generateOpenAiImage } from "@/lib/ai-brain/openai";
import {
  gatherStaffCopilotContext,
  runStaffCopilotWithGemini,
  type CopilotTurn,
  type StaffCopilotResult,
} from "@/lib/ai-brain/staff-copilot";

export async function askStaffCopilotAction(params: {
  message: string;
  history: CopilotTurn[];
  currentTab?: string;
  imageAttachment?: { base64: string; mimeType: string; fileName?: string } | null;
}): Promise<{
  success: boolean;
  data?: StaffCopilotResult;
  error?: string;
}> {
  try {
    const actor = await assertServerActionAuthorized({
      requireWrite: false,
      forbidRoles: ["rider"],
    });

    const cleanMessage = (params.message || "").trim();
    if (!cleanMessage && !params.imageAttachment) {
      return { success: false, error: "Please enter a message or attach an image." };
    }

    const [context, routing, resolvedKey, resolvedOpenAiKey] = await Promise.all([
      gatherStaffCopilotContext({
        message: cleanMessage || "Please analyze this uploaded image.",
        history: Array.isArray(params.history) ? params.history.slice(-10) : [],
        user: {
          id: actor.id,
          name: actor.name || actor.email?.split("@")[0] || "Staff",
          email: actor.email || undefined,
          role: actor.role || "staff",
          department: actor.department || null,
          branchId: actor.branchId || null,
        },
        currentTab: params.currentTab,
      }),
      loadModelRoutingConfig(),
      loadResolvedGeminiApiKey(),
      loadResolvedOpenAiApiKey(),
    ]);

    const result = await runStaffCopilotWithGemini({
      message: cleanMessage || "Please analyze this uploaded image.",
      history: Array.isArray(params.history) ? params.history.slice(-10) : [],
      context,
      apiKey: resolvedKey.apiKey,
      openAiApiKey: resolvedOpenAiKey.apiKey,
      primaryModel: routing.chat || "gemini-4-hydrogen",
      fallbackModel: routing.fallback || "gemini-2.5-flash",
      imageAttachment: params.imageAttachment || null,
    });

    return { success: true, data: result };
  } catch (error: any) {
    console.error("askStaffCopilotAction failed:", error);
    return {
      success: false,
      error: error?.message || "AI Assistant could not process your request.",
    };
  }
}

export async function executeCopilotGenerateImageAction(params: {
  prompt: string;
}): Promise<{
  success: boolean;
  data?: { dataUrl: string; mimeType: string; modelUsed: string };
  error?: string;
}> {
  try {
    await assertServerActionAuthorized({
      requireWrite: false,
      forbidRoles: ["rider"],
    });

    const cleanPrompt = (params.prompt || "").trim();
    if (!cleanPrompt) {
      return { success: false, error: "Image prompt is required." };
    }

    const [routing, resolvedKey, resolvedOpenAiKey] = await Promise.all([
      loadModelRoutingConfig(),
      loadResolvedGeminiApiKey(),
      loadResolvedOpenAiApiKey(),
    ]);

    const companyLogoBase64 = loadCompanyLogoBase64();
    const companyLogoBuffer = companyLogoBase64 ? Buffer.from(companyLogoBase64, "base64") : null;

    // Enforce company-only branding on every generated image/poster
    const companyBrandedPrompt = `${cleanPrompt}\n\n[Official Company Branding: Strictly for That Laundry Shop (Bangkok & Pattaya, Thailand · Hotline +66 94 691 6668 · thatlaundryshop.com). Feature the official That Laundry Shop logo prominently as the main brand mark. Never generate branding for any external or unrelated company.]`;

    const selectedImageModel = (routing.image_presentation || "").trim();
    const preferOpenAiImage =
      (selectedImageModel ? isOpenAiModel(selectedImageModel) : isOpenAiModel(routing.chat)) ||
      !resolvedKey.apiKey;

    // Use OpenAI Image Generation when selected in AI Brain -> Models (Images, Posters & Presentations) or when Gemini key is unavailable
    if (preferOpenAiImage && resolvedOpenAiKey.apiKey) {
      try {
        const oaImg = await generateOpenAiImage({
          apiKey: resolvedOpenAiKey.apiKey,
          prompt: companyBrandedPrompt,
          logoBuffer: companyLogoBuffer,
          preferredModel: isOpenAiModel(selectedImageModel) ? selectedImageModel : undefined,
        });
        if (oaImg) {
          return { success: true, data: oaImg };
        }
      } catch (oaErr: any) {
        if (!resolvedKey.apiKey) {
          return { success: false, error: oaErr?.message || "OpenAI image generation failed." };
        }
        console.warn("[AI Image Gen] OpenAI failed, trying Gemini fallback:", oaErr);
      }
    }

    if (!resolvedKey.apiKey) {
      return {
        success: false,
        error: "No OpenAI or Gemini API key is configured. Add one in AI Brain → Models.",
      };
    }

    const client = new GoogleGenAI({ apiKey: resolvedKey.apiKey });
    const finalPrompt = companyLogoBase64
      ? `MANDATORY COMPANY LOGO RULE: Use ONLY the EXACT provided official "That Laundry Shop" company logo image cleanly and prominently in the header/corner of this design. Do NOT invent, alter, redraw, or substitute any other company logo or emblem.\n\nDESIGN BRIEF:\n${companyBrandedPrompt}`
      : companyBrandedPrompt;

    const defaultGeminiImageModels = ["gemini-3.1-flash-image", "gemini-2.5-flash-image"];
    const candidateModels =
      selectedImageModel && selectedImageModel.startsWith("gemini-")
        ? [selectedImageModel, ...defaultGeminiImageModels.filter((m) => m !== selectedImageModel)]
        : defaultGeminiImageModels;
    let lastError: string = "Image generation failed";

    for (const modelName of candidateModels) {
      // Path A: Interactions API (modern) with official company logo reference
      try {
        const interactionInput: any = companyLogoBase64
          ? [
              { type: "text", text: finalPrompt },
              { type: "image", data: companyLogoBase64, mime_type: "image/png" },
            ]
          : finalPrompt;

        const interaction: any = await client.interactions.create({
          model: modelName,
          response_modalities: ["image"],
          input: interactionInput,
          store: false,
        });

        const outputs: any[] = [];
        if (Array.isArray(interaction?.outputs)) {
          outputs.push(...interaction.outputs);
        }
        if (Array.isArray(interaction?.steps)) {
          for (const st of interaction.steps) {
            if (Array.isArray(st?.content)) outputs.push(...st.content);
          }
        }

        const imgPart = outputs.find(
          (item) => item && item.type === "image" && typeof item.data === "string" && item.data.length > 50
        );
        if (imgPart) {
          const mime = imgPart.mime_type || imgPart.mimeType || "image/png";
          return {
            success: true,
            data: {
              dataUrl: `data:${mime};base64,${imgPart.data}`,
              mimeType: mime,
              modelUsed: modelName,
            },
          };
        }
      } catch (err: any) {
        lastError = err?.message || String(err);
        console.warn(`[AI Image Gen · interactions] Model "${modelName}" failed:`, lastError);
      }

      // Path B: generateContent with responseModalities: ['IMAGE', 'TEXT'] + official company logo
      try {
        const partsInput: any[] = [{ text: finalPrompt }];
        if (companyLogoBase64) {
          partsInput.push({
            inlineData: {
              mimeType: "image/png",
              data: companyLogoBase64,
            },
          });
        }

        const gcRes: any = await client.models.generateContent({
          model: modelName,
          config: {
            responseModalities: ["IMAGE", "TEXT"],
          },
          contents: [
            {
              role: "user",
              parts: partsInput,
            },
          ],
        });

        const parts: any[] = gcRes?.candidates?.[0]?.content?.parts || [];
        const inlinePart = parts.find(
          (p) => p?.inlineData?.data && typeof p.inlineData.data === "string" && p.inlineData.data.length > 50
        );
        if (inlinePart) {
          const mime = inlinePart.inlineData.mimeType || "image/png";
          return {
            success: true,
            data: {
              dataUrl: `data:${mime};base64,${inlinePart.inlineData.data}`,
              mimeType: mime,
              modelUsed: modelName,
            },
          };
        }
      } catch (err: any) {
        lastError = err?.message || String(err);
        console.warn(`[AI Image Gen · generateContent] Model "${modelName}" failed:`, lastError);
      }
    }

    return {
      success: false,
      error: `Could not generate image (${lastError}).`,
    };
  } catch (error: any) {
    console.error("executeCopilotGenerateImageAction failed:", error);
    return {
      success: false,
      error: error?.message || "Image generation failed.",
    };
  }
}

export async function executeCopilotCreateTaskAction(params: {
  title: string;
  description?: string;
  priority?: "low" | "medium" | "high" | "urgent";
  jobId?: string;
  assignedToName?: string;
}): Promise<{
  success: boolean;
  data?: { id: string; title: string };
  error?: string;
}> {
  try {
    const actor = await assertServerActionAuthorized({
      requireWrite: true,
      forbidRoles: ["rider"],
    });

    const cleanTitle = (params.title || "").trim();
    if (!cleanTitle) {
      return { success: false, error: "Task title is required." };
    }

    const priority = (["low", "medium", "high", "urgent"].includes(params.priority || "")
      ? params.priority
      : "medium") as string;

    const cleanJobId = params.jobId ? params.jobId.replace(/^#/, "").trim() : null;
    const actorName = actor.name || actor.email?.split("@")[0] || "Staff";

    const created = await prisma.task.create({
      data: {
        title: cleanTitle,
        description: (params.description || "").trim() || null,
        priority,
        status: "todo",
        jobId: cleanJobId || null,
        assignedToName: params.assignedToName?.trim() || null,
        createdById: actor.id,
        createdByName: actorName,
      },
      select: { id: true, title: true },
    });

    await prisma.activityLog
      .create({
        data: {
          entityType: "task",
          entityId: created.id,
          action: "CREATE_VIA_AI_COPILOT",
          userId: actor.id,
          userName: actorName,
          details: JSON.stringify({
            title: created.title,
            priority,
            jobId: cleanJobId,
          }),
        },
      })
      .catch(() => {});

    return { success: true, data: created };
  } catch (error: any) {
    console.error("executeCopilotCreateTaskAction failed:", error);
    return {
      success: false,
      error: error?.message || "Failed to create task.",
    };
  }
}

export async function executeCopilotAddJobNoteAction(params: {
  jobId: string;
  note: string;
}): Promise<{
  success: boolean;
  data?: { jobId: string };
  error?: string;
}> {
  try {
    const actor = await assertServerActionAuthorized({
      requireWrite: true,
      forbidRoles: ["rider"],
    });

    const cleanJobId = (params.jobId || "").replace(/^#/, "").trim();
    const cleanNote = (params.note || "").trim();
    if (!cleanJobId || !cleanNote) {
      return { success: false, error: "Order ID and note text are required." };
    }

    const job = await prisma.job.findUnique({
      where: { id: cleanJobId },
      select: { id: true, adminNotesJson: true },
    });
    if (!job) {
      return { success: false, error: `Order #${cleanJobId} not found.` };
    }

    const actorName = actor.name || actor.email?.split("@")[0] || "Staff";
    let notes: any[] = [];
    if (job.adminNotesJson) {
      try {
        const parsed = JSON.parse(job.adminNotesJson);
        if (Array.isArray(parsed)) notes = parsed;
      } catch {}
    }

    notes.push({
      id: `copilot-${Date.now()}`,
      text: cleanNote,
      author: `${actorName} (via AI Copilot)`,
      createdAt: new Date().toISOString(),
    });

    await prisma.job.update({
      where: { id: cleanJobId },
      data: { adminNotesJson: JSON.stringify(notes) },
    });

    await prisma.activityLog
      .create({
        data: {
          entityType: "job",
          entityId: cleanJobId,
          action: "ADD_NOTE_VIA_AI_COPILOT",
          userId: actor.id,
          userName: actorName,
          details: JSON.stringify({ note: cleanNote.slice(0, 200) }),
        },
      })
      .catch(() => {});

    return { success: true, data: { jobId: cleanJobId } };
  } catch (error: any) {
    console.error("executeCopilotAddJobNoteAction failed:", error);
    return {
      success: false,
      error: error?.message || "Failed to add note to order.",
    };
  }
}

export async function executeCopilotRecordOrderPaymentAction(params: {
  jobId: string;
  amount: number;
  paymentChannel: string;
  paymentScope: "cso" | "shop" | "both";
  note?: string;
}): Promise<{
  success: boolean;
  data?: { jobId: string; paymentChannel: string; amount: number };
  error?: string;
}> {
  try {
    const actor = await assertServerActionAuthorized({
      requireWrite: true,
      forbidRoles: ["rider"],
    });

    const cleanJobId = (params.jobId || "").replace(/^#/, "").trim();
    const amt = Math.round((Number(params.amount) || 0) * 100) / 100;
    if (!cleanJobId || amt <= 0) {
      return { success: false, error: "Valid Order ID and payment amount (> 0) are required." };
    }

    const job = await prisma.job.findUnique({
      where: { id: cleanJobId },
      select: {
        id: true,
        isPaid: true,
        isShopPaid: true,
        totalAmount: true,
        fee: true,
        adminNotesJson: true,
      },
    });
    if (!job) {
      return { success: false, error: `Order #${cleanJobId} not found.` };
    }

    // Fraud safety guardrail: prevent overwriting an already fully paid bill via AI Assistant
    if (job.isPaid && job.isShopPaid) {
      return {
        success: false,
        error: `Order #${cleanJobId} is already marked fully paid (CSO + Shop). Please open the order directly to review or adjust.`,
      };
    }

    const now = new Date();
    const actorName = actor.name || actor.email?.split("@")[0] || "Staff";
    const channel = (params.paymentChannel || "PromptPay").trim();
    const scope = params.paymentScope || "both";

    let notes: any[] = [];
    if (job.adminNotesJson) {
      try {
        const parsed = JSON.parse(job.adminNotesJson);
        if (Array.isArray(parsed)) notes = parsed;
      } catch {}
    }

    notes.push({
      id: `ai-pay-${Date.now()}`,
      text: `Recorded payment ฿${amt.toLocaleString()} via ${channel} (${scope.toUpperCase()} Paid)${
        params.note ? ` — ${params.note}` : ""
      }`,
      author: `${actorName} (via TLS AI Assistant)`,
      createdAt: now.toISOString(),
    });

    const updateData: Record<string, any> = {
      paymentChannel: channel,
      paymentMethod: channel,
      adminNotesJson: JSON.stringify(notes),
    };
    if (scope === "cso" || scope === "both") {
      updateData.isPaid = true;
      updateData.csoPaidAt = now;
    }
    if (scope === "shop" || scope === "both") {
      updateData.isShopPaid = true;
      updateData.shopPaidAt = now;
    }

    await prisma.job.update({
      where: { id: cleanJobId },
      data: updateData,
    });

    await prisma.activityLog
      .create({
        data: {
          entityType: "job",
          entityId: cleanJobId,
          action: "RECORD_PAYMENT_VIA_AI_ASSISTANT",
          userId: actor.id,
          userName: actorName,
          details: JSON.stringify({
            amount: amt,
            paymentChannel: channel,
            paymentScope: scope,
            orderTotal: job.totalAmount ?? job.fee ?? 0,
            note: params.note || null,
          }),
        },
      })
      .catch(() => {});

    return { success: true, data: { jobId: cleanJobId, paymentChannel: channel, amount: amt } };
  } catch (error: any) {
    console.error("executeCopilotRecordOrderPaymentAction failed:", error);
    return {
      success: false,
      error: error?.message || "Failed to record order payment.",
    };
  }
}

export async function executeCopilotRecordPettyCashAction(params: {
  amount: number;
  category: string;
  description: string;
  vendorName?: string;
  invoiceNo?: string;
  branchId?: string;
  paymentMethod?: string;
  receiptUrls?: string[];
}): Promise<{
  success: boolean;
  data?: { id: string; amount: number; category: string };
  error?: string;
}> {
  try {
    const actor = await assertServerActionAuthorized({
      requireWrite: true,
      forbidRoles: ["rider"],
    });

    const amt = Math.round((Number(params.amount) || 0) * 100) / 100;
    const desc = (params.description || "").trim();
    if (amt <= 0 || !desc) {
      return { success: false, error: "Valid expense amount (> 0) and description are required." };
    }

    const actorName = actor.name || actor.email?.split("@")[0] || "Staff";
    const resolvedBranchId = params.branchId?.trim() || actor.branchId || null;

    const res = await createPettyCashTransactionAction({
      type: "EXPENSE",
      amount: amt,
      holderId: actor.id,
      holderName: actorName,
      branchId: resolvedBranchId,
      category: (params.category || "Other").trim(),
      description: desc,
      vendorName: params.vendorName?.trim() || null,
      invoiceNo: params.invoiceNo?.trim() || null,
      paymentMethod: (params.paymentMethod || "Cash").trim(),
      receiptUrls: Array.isArray(params.receiptUrls) ? params.receiptUrls : [],
      transactionDate: new Date(),
    });

    if (!res.success || !res.id) {
      return { success: false, error: res.error || "Failed to record petty cash expense." };
    }

    await prisma.activityLog
      .create({
        data: {
          entityType: "petty_cash",
          entityId: res.id,
          action: "RECORD_PETTY_CASH_VIA_AI_ASSISTANT",
          userId: actor.id,
          userName: actorName,
          details: JSON.stringify({
            amount: amt,
            category: params.category,
            description: desc,
            invoiceNo: params.invoiceNo || null,
            hasReceipt: Boolean(params.receiptUrls && params.receiptUrls.length > 0),
          }),
        },
      })
      .catch(() => {});

    return {
      success: true,
      data: { id: res.id, amount: amt, category: (params.category || "Other").trim() },
    };
  } catch (error: any) {
    console.error("executeCopilotRecordPettyCashAction failed:", error);
    return {
      success: false,
      error: error?.message || "Failed to record petty cash expense.",
    };
  }
}

export async function executeCopilotUpdateOrderStatusAction(params: {
  jobId: string;
  status: string;
  subStatus?: string;
  reason?: string;
}): Promise<{
  success: boolean;
  data?: { jobId: string; status: string };
  error?: string;
}> {
  try {
    const actor = await assertServerActionAuthorized({
      requireWrite: true,
      forbidRoles: ["rider"],
    });

    const cleanJobId = (params.jobId || "").replace(/^#/, "").trim();
    const nextStatus = (params.status || "").trim().toLowerCase();
    const allowedStatuses = [
      "tba",
      "pending",
      "accepted",
      "pickup",
      "picked_up",
      "processing",
      "billing",
      "delivery",
      "completed",
    ];
    if (!cleanJobId || !allowedStatuses.includes(nextStatus)) {
      return {
        success: false,
        error: `Invalid Order ID or status "${nextStatus}". Allowed: ${allowedStatuses.join(", ")}.`,
      };
    }

    const job = await prisma.job.findUnique({
      where: { id: cleanJobId },
      select: { id: true, status: true, adminNotesJson: true },
    });
    if (!job) {
      return { success: false, error: `Order #${cleanJobId} not found.` };
    }

    const now = new Date();
    const actorName = actor.name || actor.email?.split("@")[0] || "Staff";
    let notes: any[] = [];
    if (job.adminNotesJson) {
      try {
        const parsed = JSON.parse(job.adminNotesJson);
        if (Array.isArray(parsed)) notes = parsed;
      } catch {}
    }

    notes.push({
      id: `ai-st-${Date.now()}`,
      text: `Status changed: ${job.status} → ${nextStatus}${
        params.subStatus ? ` (${params.subStatus})` : ""
      }${params.reason ? ` — ${params.reason}` : ""}`,
      author: `${actorName} (via TLS AI Assistant)`,
      createdAt: now.toISOString(),
    });

    await prisma.job.update({
      where: { id: cleanJobId },
      data: {
        status: nextStatus,
        ...(params.subStatus !== undefined ? { subStatus: params.subStatus } : {}),
        ...(nextStatus === "completed" ? { completedAt: now } : {}),
        adminNotesJson: JSON.stringify(notes),
      },
    });

    await prisma.activityLog
      .create({
        data: {
          entityType: "job",
          entityId: cleanJobId,
          action: "UPDATE_STATUS_VIA_AI_ASSISTANT",
          userId: actor.id,
          userName: actorName,
          details: JSON.stringify({
            from: job.status,
            to: nextStatus,
            subStatus: params.subStatus || null,
            reason: params.reason || null,
          }),
        },
      })
      .catch(() => {});

    return { success: true, data: { jobId: cleanJobId, status: nextStatus } };
  } catch (error: any) {
    console.error("executeCopilotUpdateOrderStatusAction failed:", error);
    return {
      success: false,
      error: error?.message || "Failed to update order status.",
    };
  }
}

export async function executeCopilotAssignRiderAction(params: {
  jobId: string;
  riderId: string;
  leg: "pickup" | "delivery" | "both";
}): Promise<{
  success: boolean;
  data?: { jobId: string; riderName: string; leg: string };
  error?: string;
}> {
  try {
    const actor = await assertServerActionAuthorized({
      requireWrite: true,
      forbidRoles: ["rider"],
    });

    const cleanJobId = (params.jobId || "").replace(/^#/, "").trim();
    const cleanRiderId = (params.riderId || "").trim();
    if (!cleanJobId || !cleanRiderId) {
      return { success: false, error: "Order ID and Rider are required." };
    }

    const [job, rider] = await Promise.all([
      prisma.job.findUnique({ where: { id: cleanJobId }, select: { id: true } }),
      prisma.rider.findUnique({
        where: { id: cleanRiderId },
        select: { id: true, name: true, nickname: true, isActive: true },
      }),
    ]);

    if (!job) return { success: false, error: `Order #${cleanJobId} not found.` };
    if (!rider || !rider.isActive) return { success: false, error: "Selected rider is not active." };

    const leg = params.leg || "both";
    const updateData: Record<string, any> = { riderId: rider.id };
    if (leg === "pickup" || leg === "both") updateData.pickupRiderId = rider.id;
    if (leg === "delivery" || leg === "both") updateData.deliveryRiderId = rider.id;

    await prisma.job.update({
      where: { id: cleanJobId },
      data: updateData,
    });

    const actorName = actor.name || actor.email?.split("@")[0] || "Staff";
    const riderLabel = rider.nickname ? `${rider.name} (${rider.nickname})` : rider.name;

    await prisma.activityLog
      .create({
        data: {
          entityType: "job",
          entityId: cleanJobId,
          action: "ASSIGN_RIDER_VIA_AI_ASSISTANT",
          userId: actor.id,
          userName: actorName,
          details: JSON.stringify({ riderId: rider.id, riderName: riderLabel, leg }),
        },
      })
      .catch(() => {});

    return { success: true, data: { jobId: cleanJobId, riderName: riderLabel, leg } };
  } catch (error: any) {
    console.error("executeCopilotAssignRiderAction failed:", error);
    return {
      success: false,
      error: error?.message || "Failed to assign rider.",
    };
  }
}
