import { NextResponse } from "next/server";
import {
  findRemoteDeviceByToken,
  saveRemoteDevice,
  getRemoteSession,
  saveRemoteSession,
  saveRemoteFrame,
  deleteRemoteFrame,
  sha256,
} from "@/lib/remote-desk";

export async function POST(request: Request) {
  const authHeader = request.headers.get("authorization") || "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  if (!token) {
    return NextResponse.json({ error: "Missing device token" }, { status: 401 });
  }

  const body = await request.json().catch(() => ({}));
  const action = String(body.action || "heartbeat");
  const nowIso = new Date().toISOString();

  // 1. Check if this is a registered Unattended Branch PC device
  const device = await findRemoteDeviceByToken(token);

  // 2. If not a permanent device, check if it's an ad-hoc QuickSupport 6-digit full-control session!
  if (!device) {
    const code = String(body.code || "").trim();
    if (!code) {
      return NextResponse.json({ error: "Invalid device token" }, { status: 401 });
    }
    const session = await getRemoteSession(code);
    if (!session || !session.quickSupportTokenHash || session.quickSupportTokenHash !== sha256(token)) {
      return NextResponse.json({ error: "Invalid QuickSupport session token" }, { status: 401 });
    }

    if (action === "end_session" || session.status === "ended") {
      session.status = "ended";
      session.updatedAt = nowIso;
      await Promise.all([saveRemoteSession(session), deleteRemoteFrame(code)]);
      return NextResponse.json({ ok: false, status: "ended", inputs: [] });
    }

    if (action === "push_frame") {
      const imageBase64 = typeof body.imageBase64 === "string" ? body.imageBase64 : "";
      if (imageBase64 && imageBase64.length < 1_500_000) {
        await saveRemoteFrame({
          code: session.code,
          seq: Number(body.seq || 0),
          imageBase64,
          width: Number(body.width || 1280),
          height: Number(body.height || 720),
          updatedAt: nowIso,
        });
      }

      const pendingInputs = Array.isArray(session.inputQueue) ? [...session.inputQueue] : [];
      if (pendingInputs.length > 0 || (body.hostname && !session.deviceName?.includes(String(body.hostname)))) {
        session.inputQueue = [];
        session.updatedAt = nowIso;
        await saveRemoteSession(session);
      }

      return NextResponse.json({
        ok: true,
        status: session.status,
        quality: session.quality || "medium",
        inputs: pendingInputs,
      });
    }

    return NextResponse.json({ ok: true, status: session.status, inputs: [] });
  }

  // Permanent Registered Branch PC flow
  device.lastSeenAt = nowIso;
  if (body.hostname) device.hostname = String(body.hostname).slice(0, 120);
  if (body.osVersion) device.osVersion = String(body.osVersion).slice(0, 120);
  if (typeof body.screenWidth === "number") device.screenWidth = body.screenWidth;
  if (typeof body.screenHeight === "number") device.screenHeight = body.screenHeight;
  if (body.agentVersion) device.agentVersion = String(body.agentVersion).slice(0, 32);

  if (action === "heartbeat") {
    let activeCode = device.activeSessionCode || null;
    if (activeCode) {
      const sess = await getRemoteSession(activeCode);
      if (!sess || sess.status === "ended") {
        activeCode = null;
        device.activeSessionCode = null;
      }
    }
    await saveRemoteDevice(device);
    return NextResponse.json({
      ok: true,
      deviceId: device.id,
      activeSessionCode: activeCode,
    });
  }

  if (action === "push_frame") {
    const code = String(body.code || device.activeSessionCode || "").trim();
    const session = await getRemoteSession(code);
    if (!session || session.status === "ended" || session.deviceId !== device.id) {
      device.activeSessionCode = null;
      await saveRemoteDevice(device);
      return NextResponse.json({ ok: false, status: "ended", inputs: [] });
    }

    const imageBase64 = typeof body.imageBase64 === "string" ? body.imageBase64 : "";
    if (imageBase64 && imageBase64.length < 1_500_000) {
      await saveRemoteFrame({
        code: session.code,
        seq: Number(body.seq || 0),
        imageBase64,
        width: Number(body.width || device.screenWidth || 1280),
        height: Number(body.height || device.screenHeight || 720),
        updatedAt: nowIso,
      });
    }

    const pendingInputs = Array.isArray(session.inputQueue) ? [...session.inputQueue] : [];
    if (pendingInputs.length > 0 || session.status !== "connected") {
      session.inputQueue = [];
      session.status = "connected";
      session.updatedAt = nowIso;
      await saveRemoteSession(session);
    }

    await saveRemoteDevice(device);

    return NextResponse.json({
      ok: true,
      status: session.status,
      quality: session.quality || "medium",
      inputs: pendingInputs,
    });
  }

  if (action === "end_session") {
    const code = String(body.code || device.activeSessionCode || "").trim();
    if (code) {
      const session = await getRemoteSession(code);
      if (session && session.deviceId === device.id) {
        session.status = "ended";
        session.updatedAt = nowIso;
        await saveRemoteSession(session);
      }
      await deleteRemoteFrame(code);
    }
    device.activeSessionCode = null;
    await saveRemoteDevice(device);
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: "Unknown agent action" }, { status: 400 });
}
