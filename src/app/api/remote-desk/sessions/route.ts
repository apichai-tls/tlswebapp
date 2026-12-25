import crypto from "crypto";
import { NextResponse } from "next/server";
import { resolveRequestUser, isAdminOrSuperadmin, isSimulationReadOnlyRequest, SIMULATION_READONLY_ERROR_MESSAGE } from "@/lib/server-auth";
import {
  getRemoteDevice,
  saveRemoteDevice,
  getRemoteSession,
  saveRemoteSession,
  getRemoteFrame,
  deleteRemoteFrame,
  generateSessionCode,
  generateDeviceToken,
  normalizeSessionCode,
  sha256,
  hashPin,
  isDeviceOnline,
  logRemoteDeskActivity,
  getRemoteDeskAccessPolicy,
  isUserAllowedRemoteDesk,
  buildWindowsAgentScript,
  buildMacAgentScript,
  type RemoteSessionRecord,
  type RemoteInputEvent,
} from "@/lib/remote-desk";

async function canViewRemoteDesk(user: { id?: string | null; role?: string | null; permissions?: string[] } | null): Promise<boolean> {
  if (!user) return false;
  if (isAdminOrSuperadmin(user)) return true;
  const policy = await getRemoteDeskAccessPolicy();
  return isUserAllowedRemoteDesk(user, policy);
}

export async function GET(request: Request) {
  const { user } = await resolveRequestUser(request);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const code = normalizeSessionCode(searchParams.get("code") || "");
  const includeFrame = searchParams.get("frame") === "1";
  const lastSeq = Number(searchParams.get("lastSeq") || "0");

  if (code.length !== 6) {
    return NextResponse.json({ error: "Invalid 6-digit session code" }, { status: 400 });
  }

  const session = await getRemoteSession(code);
  if (!session) {
    return NextResponse.json({ error: "Session not found or expired" }, { status: 404 });
  }

  // Only the host, assigned viewer, or an allowed Remote Desk user can poll a session
  const isHost = session.hostUserId === user.id;
  const isViewer = session.viewerUserId === user.id;
  if (!isHost && !isViewer && !(await canViewRemoteDesk(user))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  let frame = null;
  if (includeFrame && session.mode === "agent" && session.status !== "ended") {
    const latest = await getRemoteFrame(code);
    if (latest && latest.seq !== lastSeq) {
      frame = latest;
    }
  }

  // Filter out stale annotations older than 5 seconds
  const now = Date.now();
  const activeAnnotations = (session.annotations || []).filter((a) => now - a.createdAt < 5000);

  return NextResponse.json({
    session: {
      ...session,
      annotations: activeAnnotations,
      inputQueue: undefined, // never expose raw input queue to polls
      quickSupportTokenHash: undefined,
    },
    frame,
  });
}

export async function POST(request: Request) {
  if (isSimulationReadOnlyRequest(request)) {
    return NextResponse.json({ error: SIMULATION_READONLY_ERROR_MESSAGE }, { status: 403 });
  }
  const { user } = await resolveRequestUser(request);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => ({}));
  const action = String(body.action || "");
  const nowIso = new Date().toISOString();

  // 1. Staff creates an Attended WebRTC Screen Share Session (zero-install browser mode)
  if (action === "create_host_session") {
    let code = generateSessionCode();
    // Ensure uniqueness
    for (let i = 0; i < 5; i++) {
      const existing = await getRemoteSession(code);
      if (!existing || existing.status === "ended") break;
      code = generateSessionCode();
    }

    const session: RemoteSessionRecord = {
      code,
      mode: "webrtc",
      status: "waiting",
      deviceName: String(body.deviceName || `${user.name || user.email}'s Screen`).slice(0, 80),
      branchName: body.branchName ? String(body.branchName).slice(0, 80) : null,
      hostUserId: user.id,
      hostUserName: user.name || user.email,
      requireApproval: true,
      hostCandidates: [],
      viewerCandidates: [],
      inputQueue: [],
      annotations: [],
      chatMessages: [],
      createdAt: nowIso,
      updatedAt: nowIso,
      expiresAt: new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString(),
    };

    await saveRemoteSession(session);
    await logRemoteDeskActivity({
      entityId: code,
      action: "create_host_session",
      userId: user.id,
      userName: user.name || user.email,
      details: { mode: "webrtc", deviceName: session.deviceName },
    });

    return NextResponse.json({ session });
  }

  // 1B. Staff creates a TeamViewer/AnyDesk-style QuickSupport Full OS Control session (6-digit code + Windows/Mac agent)
  if (action === "create_quicksupport") {
    if (!(await canViewRemoteDesk(user))) {
      return NextResponse.json({ error: "You do not have permission to use Remote Desk" }, { status: 403 });
    }
    let code = generateSessionCode();
    for (let i = 0; i < 5; i++) {
      const existing = await getRemoteSession(code);
      if (!existing || existing.status === "ended") break;
      code = generateSessionCode();
    }

    const qsToken = generateDeviceToken();
    const deviceName = String(body.deviceName || `${user.name || user.email}'s Computer`).slice(0, 80);
    const branchName = body.branchName ? String(body.branchName).slice(0, 80) : null;

    const session: RemoteSessionRecord = {
      code,
      mode: "agent",
      status: "waiting",
      deviceId: `QS-${code}`,
      deviceName,
      branchName,
      hostUserId: user.id,
      hostUserName: user.name || user.email,
      requireApproval: false,
      quickSupportTokenHash: sha256(qsToken),
      hostCandidates: [],
      viewerCandidates: [],
      inputQueue: [],
      annotations: [],
      chatMessages: [],
      quality: "medium",
      createdAt: nowIso,
      updatedAt: nowIso,
      expiresAt: new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString(),
    };

    await saveRemoteSession(session);
    await logRemoteDeskActivity({
      entityId: code,
      action: "create_quicksupport",
      userId: user.id,
      userName: user.name || user.email,
      details: { mode: "agent", deviceName },
    });

    const origin = request.headers.get("origin") || new URL(request.url).origin;
    const windowsScript = buildWindowsAgentScript({
      serverUrl: origin,
      deviceToken: qsToken,
      deviceName,
      quickSupportCode: code,
    });
    const macScript = buildMacAgentScript({
      serverUrl: origin,
      deviceToken: qsToken,
      deviceName,
      quickSupportCode: code,
    });

    return NextResponse.json({
      session: { ...session, quickSupportTokenHash: undefined },
      code,
      windowsScript,
      macScript,
    });
  }

  // 2. User connects to a registered Branch PC using Unattended Access PIN
  if (action === "connect_device") {
    if (!(await canViewRemoteDesk(user))) {
      return NextResponse.json({ error: "You do not have permission to use Remote Desk" }, { status: 403 });
    }

    const deviceId = String(body.deviceId || "").trim();
    const pin = String(body.pin || "").trim();
    const device = await getRemoteDevice(deviceId);
    if (!device) {
      return NextResponse.json({ error: "Registered device not found" }, { status: 404 });
    }
    if (!isDeviceOnline(device.lastSeenAt)) {
      return NextResponse.json({ error: "This PC is currently offline. Please make sure the TLS Remote Agent is running on it." }, { status: 409 });
    }
    if (hashPin(device.id, pin) !== device.unattendedPinHash) {
      await logRemoteDeskActivity({
        entityId: device.id,
        action: "pin_failed",
        userId: user.id,
        userName: user.name || user.email,
        details: { deviceName: device.name },
      });
      return NextResponse.json({ error: "Incorrect Unattended Access PIN" }, { status: 403 });
    }

    const code = generateSessionCode();
    const session: RemoteSessionRecord = {
      code,
      mode: "agent",
      status: "connected",
      deviceId: device.id,
      deviceName: device.name,
      branchName: device.branchName || null,
      viewerUserId: user.id,
      viewerUserName: user.name || user.email,
      requireApproval: false,
      hostCandidates: [],
      viewerCandidates: [],
      inputQueue: [],
      annotations: [],
      chatMessages: [],
      quality: "medium",
      createdAt: nowIso,
      updatedAt: nowIso,
      expiresAt: new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString(),
    };

    device.activeSessionCode = code;
    await Promise.all([
      saveRemoteSession(session),
      saveRemoteDevice(device),
      logRemoteDeskActivity({
        entityId: device.id,
        action: "connect_unattended",
        userId: user.id,
        userName: user.name || user.email,
        details: { deviceName: device.name, branchName: device.branchName, sessionCode: code },
      }),
    ]);

    return NextResponse.json({ session });
  }

  // All remaining actions operate on an existing session code
  const code = normalizeSessionCode(body.code || "");
  if (code.length !== 6) {
    return NextResponse.json({ error: "Valid 6-digit session code required" }, { status: 400 });
  }

  const session = await getRemoteSession(code);
  if (!session) {
    return NextResponse.json({ error: "Session not found or expired" }, { status: 404 });
  }

  // 3. Allowed company user joins an attended or QuickSupport session by 6-digit code
  if (action === "join_by_code") {
    if (!(await canViewRemoteDesk(user))) {
      return NextResponse.json({ error: "You do not have permission to use Remote Desk" }, { status: 403 });
    }
    if (session.status === "ended") {
      return NextResponse.json({ error: "This session has already ended" }, { status: 410 });
    }

    session.viewerUserId = user.id;
    session.viewerUserName = user.name || user.email;
    session.status = session.mode === "agent" ? "connected" : session.requireApproval ? "pending_approval" : "connected";
    session.updatedAt = nowIso;
    await saveRemoteSession(session);

    await logRemoteDeskActivity({
      entityId: session.code,
      action: session.mode === "agent" ? "join_quicksupport_control" : "join_by_code",
      userId: user.id,
      userName: user.name || user.email,
      details: { mode: session.mode, deviceName: session.deviceName, hostUserName: session.hostUserName },
    });

    return NextResponse.json({ session });
  }

  // 4. Host approves or denies incoming viewer request
  if (action === "approve" || action === "deny") {
    if (session.hostUserId !== user.id && !(await canViewRemoteDesk(user))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    session.status = action === "approve" ? "connected" : "ended";
    session.updatedAt = nowIso;
    await saveRemoteSession(session);
    return NextResponse.json({ session });
  }

  // 5. WebRTC signaling: offer / answer / ice
  if (action === "offer" && body.offer) {
    session.offer = body.offer;
    session.updatedAt = nowIso;
    await saveRemoteSession(session);
    return NextResponse.json({ ok: true });
  }

  if (action === "answer" && body.answer) {
    session.answer = body.answer;
    session.status = "connected";
    session.updatedAt = nowIso;
    await saveRemoteSession(session);
    return NextResponse.json({ ok: true });
  }

  if (action === "ice" && body.candidate) {
    const role = body.role === "host" ? "host" : "viewer";
    if (role === "host") {
      session.hostCandidates = [...(session.hostCandidates || []).slice(-40), body.candidate];
    } else {
      session.viewerCandidates = [...(session.viewerCandidates || []).slice(-40), body.candidate];
    }
    session.updatedAt = nowIso;
    await saveRemoteSession(session);
    return NextResponse.json({ ok: true });
  }

  // 6. Queue OS Mouse / Keyboard input for Windows/Mac Host Agent
  if (action === "input") {
    if (session.viewerUserId !== user.id && !(await canViewRemoteDesk(user))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const events: RemoteInputEvent[] = Array.isArray(body.events)
      ? body.events
      : body.event
      ? [body.event]
      : [];
    const normalized: RemoteInputEvent[] = events.slice(0, 20).map((e) => ({
      id: crypto.randomBytes(4).toString("hex"),
      type: e.type,
      x: typeof e.x === "number" ? Math.max(0, Math.min(1, e.x)) : undefined,
      y: typeof e.y === "number" ? Math.max(0, Math.min(1, e.y)) : undefined,
      deltaY: typeof e.deltaY === "number" ? e.deltaY : undefined,
      button:
        e.button === "right"
          ? ("right" as const)
          : e.button === "middle"
          ? ("middle" as const)
          : e.button === "left"
          ? ("left" as const)
          : undefined,
      key: typeof e.key === "string" ? e.key.slice(0, 32) : undefined,
      text: typeof e.text === "string" ? e.text.slice(0, 500) : undefined,
      createdAt: Date.now(),
    }));
    session.inputQueue = [...(session.inputQueue || []).slice(-40), ...normalized];
    session.updatedAt = nowIso;
    await saveRemoteSession(session);
    return NextResponse.json({ ok: true });
  }

  // 7. Browser view-only laser pointer annotation
  if (action === "annotate") {
    const x = Number(body.x);
    const y = Number(body.y);
    if (!Number.isNaN(x) && !Number.isNaN(y)) {
      const now = Date.now();
      session.annotations = [
        ...(session.annotations || []).filter((a) => now - a.createdAt < 5000),
        {
          id: crypto.randomBytes(4).toString("hex"),
          x: Math.max(0, Math.min(1, x)),
          y: Math.max(0, Math.min(1, y)),
          label: user.name || "Admin",
          createdAt: now,
        },
      ];
      session.updatedAt = nowIso;
      await saveRemoteSession(session);
    }
    return NextResponse.json({ ok: true });
  }

  // 8. Support chat message
  if (action === "chat") {
    const text = String(body.text || "").trim().slice(0, 500);
    if (text) {
      const sender = session.hostUserId === user.id ? "host" : "viewer";
      session.chatMessages = [
        ...(session.chatMessages || []).slice(-50),
        {
          id: crypto.randomBytes(4).toString("hex"),
          sender,
          senderName: user.name || user.email,
          text,
          createdAt: nowIso,
        },
      ];
      session.updatedAt = nowIso;
      await saveRemoteSession(session);
    }
    return NextResponse.json({ ok: true, chatMessages: session.chatMessages });
  }

  // 9. Update stream quality
  if (action === "set_quality" && ["low", "medium", "high"].includes(body.quality)) {
    session.quality = body.quality;
    session.updatedAt = nowIso;
    await saveRemoteSession(session);
    return NextResponse.json({ ok: true });
  }

  // 10. End session
  if (action === "end") {
    session.status = "ended";
    session.updatedAt = nowIso;
    await saveRemoteSession(session);
    if (session.deviceId) {
      const dev = await getRemoteDevice(session.deviceId);
      if (dev && dev.activeSessionCode === session.code) {
        dev.activeSessionCode = null;
        await saveRemoteDevice(dev);
      }
    }
    await deleteRemoteFrame(session.code);
    await logRemoteDeskActivity({
      entityId: session.deviceId || session.code,
      action: "end_session",
      userId: user.id,
      userName: user.name || user.email,
      details: { sessionCode: session.code, deviceName: session.deviceName },
    });
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}
