import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { resolveRequestUser, isAdminOrSuperadmin } from "@/lib/server-auth";
import {
  getRemoteDeskAccessPolicy,
  saveRemoteDeskAccessPolicy,
  isUserAllowedRemoteDesk,
  logRemoteDeskActivity,
} from "@/lib/remote-desk";

function canManageAccessPolicy(user: { role?: string | null; permissions?: string[] } | null): boolean {
  if (!user) return false;
  if (isAdminOrSuperadmin(user)) return true;
  return Boolean(user.permissions?.includes("settings") || user.permissions?.includes("users"));
}

export async function GET(request: Request) {
  const { user } = await resolveRequestUser(request);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const policy = await getRemoteDeskAccessPolicy();
  const allowed = isUserAllowedRemoteDesk(user, policy);
  const canManagePolicy = canManageAccessPolicy(user);
  const canManageDevices = canManagePolicy || (allowed && policy.allowAllManageDevices);

  const { searchParams } = new URL(request.url);
  const includeUsers = searchParams.get("includeUsers") === "1" && canManagePolicy;

  let users: Array<{
    id: string;
    name: string;
    email: string;
    role: string;
    department?: string | null;
    area?: string | null;
    branchId?: string | null;
    isAdmin: boolean;
    allowed: boolean;
  }> | undefined;

  if (includeUsers) {
    const dbUsers = await prisma.adminUser.findMany({
      orderBy: [{ role: "asc" }, { name: "asc" }],
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        department: true,
        area: true,
        branchId: true,
      },
    });
    users = dbUsers.map((u) => {
      const roleLower = String(u.role || "").toLowerCase();
      const isAdmin = roleLower === "admin" || roleLower === "superadmin";
      return {
        id: u.id,
        name: u.name || u.email,
        email: u.email,
        role: u.role,
        department: u.department,
        area: u.area,
        branchId: u.branchId,
        isAdmin,
        allowed: isUserAllowedRemoteDesk(u, policy),
      };
    });
  }

  return NextResponse.json({
    allowed,
    canManagePolicy,
    canManageDevices,
    policy,
    ...(users ? { users } : {}),
  });
}

export async function POST(request: Request) {
  const { user } = await resolveRequestUser(request);
  if (!canManageAccessPolicy(user)) {
    return NextResponse.json({ error: "Admin or Settings permission required" }, { status: 403 });
  }

  const body = await request.json().catch(() => ({}));
  const current = await getRemoteDeskAccessPolicy();

  const nextPolicy = await saveRemoteDeskAccessPolicy({
    mode: body.mode === "selected" ? "selected" : body.mode === "all" ? "all" : current.mode,
    allowedUserIds: Array.isArray(body.allowedUserIds)
      ? body.allowedUserIds.map(String).filter(Boolean)
      : current.allowedUserIds,
    blockedUserIds: Array.isArray(body.blockedUserIds)
      ? body.blockedUserIds.map(String).filter(Boolean)
      : current.blockedUserIds,
    allowAllManageDevices:
      typeof body.allowAllManageDevices === "boolean"
        ? body.allowAllManageDevices
        : current.allowAllManageDevices,
    updatedAt: new Date().toISOString(),
    updatedBy: user?.name || user?.email || "Admin",
  });

  await logRemoteDeskActivity({
    entityId: "access_policy",
    action: "update_access_policy",
    userId: user?.id,
    userName: user?.name || user?.email,
    details: {
      mode: nextPolicy.mode,
      allowedCount: nextPolicy.allowedUserIds.length,
      blockedCount: nextPolicy.blockedUserIds.length,
      allowAllManageDevices: nextPolicy.allowAllManageDevices,
    },
  });

  return NextResponse.json({
    ok: true,
    policy: nextPolicy,
  });
}
