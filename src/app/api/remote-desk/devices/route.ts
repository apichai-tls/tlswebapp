import crypto from "crypto";
import { NextResponse } from "next/server";
import { resolveRequestUser, isAdminOrSuperadmin } from "@/lib/server-auth";
import {
  listRemoteDevices,
  getRemoteDevice,
  saveRemoteDevice,
  deleteRemoteDevice,
  toPublicDevice,
  generateDeviceToken,
  sha256,
  hashPin,
  logRemoteDeskActivity,
  getRecentRemoteDeskLogs,
  buildWindowsAgentScript,
  type RemoteDeviceRecord,
} from "@/lib/remote-desk";

function canManageRemoteDesk(user: { role?: string | null; permissions?: string[] } | null): boolean {
  if (!user) return false;
  if (isAdminOrSuperadmin(user)) return true;
  return Boolean(user.permissions?.includes("settings") || user.permissions?.includes("remote-desk"));
}

export async function GET(request: Request) {
  const { user } = await resolveRequestUser(request);
  if (!canManageRemoteDesk(user)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const [devices, logs] = await Promise.all([
    listRemoteDevices(),
    getRecentRemoteDeskLogs(25),
  ]);

  return NextResponse.json({
    devices: devices.map(toPublicDevice),
    logs,
  });
}

export async function POST(request: Request) {
  const { user } = await resolveRequestUser(request);
  if (!canManageRemoteDesk(user)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => ({}));
  const name = String(body.name || "").trim();
  const branchId = body.branchId ? String(body.branchId).trim() : null;
  const branchName = body.branchName ? String(body.branchName).trim() : null;
  const pin = String(body.pin || "").trim();

  if (!name) {
    return NextResponse.json({ error: "Device name is required" }, { status: 400 });
  }
  if (!/^\d{4,8}$/.test(pin)) {
    return NextResponse.json({ error: "Unattended Access PIN must be 4 to 8 digits" }, { status: 400 });
  }

  const id = `PC-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
  const rawToken = generateDeviceToken();

  const record: RemoteDeviceRecord = {
    id,
    name,
    branchId,
    branchName,
    deviceTokenHash: sha256(rawToken),
    unattendedPinHash: hashPin(id, pin),
    createdBy: user?.name || user?.email || "Admin",
    createdAt: new Date().toISOString(),
  };

  await saveRemoteDevice(record);
  await logRemoteDeskActivity({
    entityId: id,
    action: "register_device",
    userId: user?.id,
    userName: user?.name || user?.email,
    details: { deviceName: name, branchName },
  });

  const origin = request.headers.get("origin") || new URL(request.url).origin;
  const script = buildWindowsAgentScript({
    serverUrl: origin,
    deviceToken: rawToken,
    deviceName: name,
  });

  return NextResponse.json({
    device: toPublicDevice(record),
    deviceToken: rawToken,
    agentScript: script,
  });
}

export async function PATCH(request: Request) {
  const { user } = await resolveRequestUser(request);
  if (!canManageRemoteDesk(user)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => ({}));
  const id = String(body.id || "").trim();
  if (!id) {
    return NextResponse.json({ error: "Device id is required" }, { status: 400 });
  }

  const existing = await getRemoteDevice(id);
  if (!existing) {
    return NextResponse.json({ error: "Device not found" }, { status: 404 });
  }

  let newToken: string | undefined;
  let agentScript: string | undefined;

  if (body.name && String(body.name).trim()) {
    existing.name = String(body.name).trim();
  }
  if (body.pin) {
    const pin = String(body.pin).trim();
    if (!/^\d{4,8}$/.test(pin)) {
      return NextResponse.json({ error: "PIN must be 4 to 8 digits" }, { status: 400 });
    }
    existing.unattendedPinHash = hashPin(existing.id, pin);
  }
  if (body.rotateToken === true) {
    newToken = generateDeviceToken();
    existing.deviceTokenHash = sha256(newToken);
    const origin = request.headers.get("origin") || new URL(request.url).origin;
    agentScript = buildWindowsAgentScript({
      serverUrl: origin,
      deviceToken: newToken,
      deviceName: existing.name,
    });
  }

  await saveRemoteDevice(existing);
  await logRemoteDeskActivity({
    entityId: existing.id,
    action: "update_device",
    userId: user?.id,
    userName: user?.name || user?.email,
    details: { deviceName: existing.name, rotatedToken: Boolean(newToken), updatedPin: Boolean(body.pin) },
  });

  return NextResponse.json({
    device: toPublicDevice(existing),
    ...(newToken ? { deviceToken: newToken, agentScript } : {}),
  });
}

export async function DELETE(request: Request) {
  const { user } = await resolveRequestUser(request);
  if (!canManageRemoteDesk(user)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id")?.trim();
  if (!id) {
    return NextResponse.json({ error: "Device id is required" }, { status: 400 });
  }

  const existing = await getRemoteDevice(id);
  await deleteRemoteDevice(id);

  await logRemoteDeskActivity({
    entityId: id,
    action: "delete_device",
    userId: user?.id,
    userName: user?.name || user?.email,
    details: { deviceName: existing?.name || id },
  });

  return NextResponse.json({ ok: true });
}
