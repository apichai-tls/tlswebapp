"use server";

import { prisma } from "@/lib/prisma";
import { assertServerActionAuthorized } from "@/lib/server-auth";
import {
  loadModelRoutingConfig,
  loadResolvedGeminiApiKey,
} from "@/lib/ai-brain/model-routing";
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
    if (!cleanMessage) {
      return { success: false, error: "Please enter a message." };
    }

    const [context, routing, resolvedKey] = await Promise.all([
      gatherStaffCopilotContext({
        message: cleanMessage,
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
    ]);

    const result = await runStaffCopilotWithGemini({
      message: cleanMessage,
      history: Array.isArray(params.history) ? params.history.slice(-10) : [],
      context,
      apiKey: resolvedKey.apiKey,
      primaryModel: routing.chat || "gemini-4-hydrogen",
      fallbackModel: routing.fallback || "gemini-2.5-flash",
    });

    return { success: true, data: result };
  } catch (error: any) {
    console.error("askStaffCopilotAction failed:", error);
    return {
      success: false,
      error: error?.message || "AI Copilot could not process your request.",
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
