import crypto from "crypto";
import { prisma } from "@/lib/prisma";

export const REMOTE_DEVICE_PREFIX = "remote_desk:device:";
export const REMOTE_SESSION_PREFIX = "remote_desk:session:";
export const REMOTE_FRAME_PREFIX = "remote_desk:frame:";
export const REMOTE_ACCESS_POLICY_KEY = "remote_desk:access_policy";

export interface RemoteDeskAccessPolicy {
  /** "all" = every company user (except blockedUserIds) can use Remote Desk; "selected" = only allowedUserIds (+ admins) */
  mode: "all" | "selected";
  allowedUserIds: string[];
  blockedUserIds: string[];
  /** Whether non-admin users can register/delete permanent branch PCs */
  allowAllManageDevices: boolean;
  updatedAt?: string;
  updatedBy?: string;
}

export const DEFAULT_REMOTE_DESK_ACCESS_POLICY: RemoteDeskAccessPolicy = {
  mode: "all",
  allowedUserIds: [],
  blockedUserIds: [],
  allowAllManageDevices: false,
};

export function normalizeRemoteDeskAccessPolicy(raw: unknown): RemoteDeskAccessPolicy {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_REMOTE_DESK_ACCESS_POLICY };
  }
  const obj = raw as Record<string, unknown>;
  return {
    mode: obj.mode === "selected" ? "selected" : "all",
    allowedUserIds: Array.isArray(obj.allowedUserIds)
      ? obj.allowedUserIds.map(String).filter(Boolean)
      : [],
    blockedUserIds: Array.isArray(obj.blockedUserIds)
      ? obj.blockedUserIds.map(String).filter(Boolean)
      : [],
    allowAllManageDevices: Boolean(obj.allowAllManageDevices),
    updatedAt: typeof obj.updatedAt === "string" ? obj.updatedAt : undefined,
    updatedBy: typeof obj.updatedBy === "string" ? obj.updatedBy : undefined,
  };
}

export async function getRemoteDeskAccessPolicy(): Promise<RemoteDeskAccessPolicy> {
  try {
    const row = await prisma.setting.findUnique({
      where: { key: REMOTE_ACCESS_POLICY_KEY },
    });
    if (!row?.value) return { ...DEFAULT_REMOTE_DESK_ACCESS_POLICY };
    return normalizeRemoteDeskAccessPolicy(JSON.parse(row.value));
  } catch {
    return { ...DEFAULT_REMOTE_DESK_ACCESS_POLICY };
  }
}

export async function saveRemoteDeskAccessPolicy(
  policy: RemoteDeskAccessPolicy
): Promise<RemoteDeskAccessPolicy> {
  const normalized = normalizeRemoteDeskAccessPolicy(policy);
  const value = JSON.stringify(normalized);
  await prisma.setting.upsert({
    where: { key: REMOTE_ACCESS_POLICY_KEY },
    update: { value },
    create: { key: REMOTE_ACCESS_POLICY_KEY, value },
  });
  return normalized;
}

export function isUserAllowedRemoteDesk(
  user: { id?: string | null; role?: string | null; permissions?: string[] } | null,
  policy: RemoteDeskAccessPolicy
): boolean {
  if (!user || !user.id) return false;
  const role = String(user.role || "").toLowerCase();
  if (role === "admin" || role === "superadmin") return true;
  if (role === "rider") {
    return policy.mode === "selected"
      ? policy.allowedUserIds.includes(user.id)
      : !policy.blockedUserIds.includes(user.id);
  }
  if (policy.mode === "selected") {
    return policy.allowedUserIds.includes(user.id);
  }
  return !policy.blockedUserIds.includes(user.id);
}

export type RemoteSessionMode = "webrtc" | "agent";
export type RemoteSessionStatus = "waiting" | "pending_approval" | "connected" | "ended";

export interface RemoteDeviceRecord {
  id: string;
  name: string;
  branchId?: string | null;
  branchName?: string | null;
  deviceTokenHash: string;
  unattendedPinHash: string;
  hostname?: string | null;
  osVersion?: string | null;
  screenWidth?: number | null;
  screenHeight?: number | null;
  agentVersion?: string | null;
  lastSeenAt?: string | null;
  activeSessionCode?: string | null;
  createdBy?: string | null;
  createdAt: string;
}

export interface RemoteDevicePublic {
  id: string;
  name: string;
  branchId?: string | null;
  branchName?: string | null;
  hostname?: string | null;
  osVersion?: string | null;
  screenWidth?: number | null;
  screenHeight?: number | null;
  agentVersion?: string | null;
  lastSeenAt?: string | null;
  isOnline: boolean;
  activeSessionCode?: string | null;
  createdBy?: string | null;
  createdAt: string;
}

export interface RemoteInputEvent {
  id: string;
  type:
    | "click"
    | "dblclick"
    | "rightclick"
    | "middleclick"
    | "mousedown"
    | "mouseup"
    | "move"
    | "wheel"
    | "key"
    | "text"
    | "hotkey";
  /** Normalized 0..1 coordinates relative to remote screen */
  x?: number;
  y?: number;
  deltaY?: number;
  button?: "left" | "right" | "middle";
  key?: string;
  text?: string;
  createdAt: number;
}

export interface RemoteAnnotation {
  id: string;
  x: number; // 0..1
  y: number; // 0..1
  label?: string;
  createdAt: number;
}

export interface RemoteChatMessage {
  id: string;
  sender: "viewer" | "host";
  senderName: string;
  text: string;
  createdAt: string;
}

export interface RemoteSessionRecord {
  code: string; // 6 digits
  mode: RemoteSessionMode;
  status: RemoteSessionStatus;
  deviceId?: string | null;
  deviceName?: string | null;
  branchName?: string | null;
  hostUserId?: string | null;
  hostUserName?: string | null;
  viewerUserId?: string | null;
  viewerUserName?: string | null;
  requireApproval: boolean;
  /** Optional bearer token hash for ad-hoc QuickSupport full-OS-control agent sessions */
  quickSupportTokenHash?: string | null;
  offer?: { type: string; sdp: string } | null;
  answer?: { type: string; sdp: string } | null;
  hostCandidates: Array<Record<string, unknown>>;
  viewerCandidates: Array<Record<string, unknown>>;
  inputQueue: RemoteInputEvent[];
  annotations: RemoteAnnotation[];
  chatMessages: RemoteChatMessage[];
  quality?: "low" | "medium" | "high";
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
}

export interface RemoteFrameRecord {
  code: string;
  seq: number;
  imageBase64: string; // JPEG base64 without data URL prefix
  width: number;
  height: number;
  updatedAt: string;
}

export function sha256(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

export function hashPin(deviceId: string, pin: string): string {
  return sha256(`tls-remote-pin:${deviceId}:${pin.trim()}`);
}

export function generateDeviceToken(): string {
  return `tlsra_${crypto.randomBytes(24).toString("hex")}`;
}

export function generateSessionCode(): string {
  const num = crypto.randomInt(100000, 999999);
  return String(num);
}

export function normalizeSessionCode(raw: string): string {
  return String(raw || "").replace(/\D/g, "").slice(0, 6);
}

export function isDeviceOnline(lastSeenAt?: string | null): boolean {
  if (!lastSeenAt) return false;
  const ts = new Date(lastSeenAt).getTime();
  if (Number.isNaN(ts)) return false;
  return Date.now() - ts < 35_000; // Online if heartbeat received within 35s
}

export function toPublicDevice(d: RemoteDeviceRecord): RemoteDevicePublic {
  return {
    id: d.id,
    name: d.name,
    branchId: d.branchId ?? null,
    branchName: d.branchName ?? null,
    hostname: d.hostname ?? null,
    osVersion: d.osVersion ?? null,
    screenWidth: d.screenWidth ?? null,
    screenHeight: d.screenHeight ?? null,
    agentVersion: d.agentVersion ?? null,
    lastSeenAt: d.lastSeenAt ?? null,
    isOnline: isDeviceOnline(d.lastSeenAt),
    activeSessionCode: d.activeSessionCode ?? null,
    createdBy: d.createdBy ?? null,
    createdAt: d.createdAt,
  };
}

export async function listRemoteDevices(): Promise<RemoteDeviceRecord[]> {
  const rows = await prisma.setting.findMany({
    where: { key: { startsWith: REMOTE_DEVICE_PREFIX } },
  });
  const devices: RemoteDeviceRecord[] = [];
  for (const row of rows) {
    try {
      devices.push(JSON.parse(row.value) as RemoteDeviceRecord);
    } catch {
      // ignore corrupted entry
    }
  }
  return devices.sort((a, b) => a.name.localeCompare(b.name));
}

export async function getRemoteDevice(id: string): Promise<RemoteDeviceRecord | null> {
  const row = await prisma.setting.findUnique({
    where: { key: `${REMOTE_DEVICE_PREFIX}${id}` },
  });
  if (!row) return null;
  try {
    return JSON.parse(row.value) as RemoteDeviceRecord;
  } catch {
    return null;
  }
}

export async function findRemoteDeviceByToken(token: string): Promise<RemoteDeviceRecord | null> {
  if (!token || !token.startsWith("tlsra_")) return null;
  const hash = sha256(token);
  const all = await listRemoteDevices();
  return all.find((d) => d.deviceTokenHash === hash) || null;
}

export async function saveRemoteDevice(device: RemoteDeviceRecord): Promise<void> {
  const key = `${REMOTE_DEVICE_PREFIX}${device.id}`;
  const value = JSON.stringify(device);
  await prisma.setting.upsert({
    where: { key },
    update: { value },
    create: { key, value },
  });
}

export async function deleteRemoteDevice(id: string): Promise<void> {
  await prisma.setting.deleteMany({
    where: { key: `${REMOTE_DEVICE_PREFIX}${id}` },
  });
}

export async function getRemoteSession(code: string): Promise<RemoteSessionRecord | null> {
  const clean = normalizeSessionCode(code);
  if (clean.length !== 6) return null;
  const row = await prisma.setting.findUnique({
    where: { key: `${REMOTE_SESSION_PREFIX}${clean}` },
  });
  if (!row) return null;
  try {
    const session = JSON.parse(row.value) as RemoteSessionRecord;
    if (session.expiresAt && new Date(session.expiresAt).getTime() < Date.now()) {
      return { ...session, status: "ended" };
    }
    return session;
  } catch {
    return null;
  }
}

export async function saveRemoteSession(session: RemoteSessionRecord): Promise<void> {
  const key = `${REMOTE_SESSION_PREFIX}${session.code}`;
  const value = JSON.stringify(session);
  await prisma.setting.upsert({
    where: { key },
    update: { value },
    create: { key, value },
  });
}

export async function getRemoteFrame(code: string): Promise<RemoteFrameRecord | null> {
  const clean = normalizeSessionCode(code);
  if (clean.length !== 6) return null;
  const row = await prisma.setting.findUnique({
    where: { key: `${REMOTE_FRAME_PREFIX}${clean}` },
  });
  if (!row) return null;
  try {
    return JSON.parse(row.value) as RemoteFrameRecord;
  } catch {
    return null;
  }
}

export async function saveRemoteFrame(frame: RemoteFrameRecord): Promise<void> {
  const key = `${REMOTE_FRAME_PREFIX}${frame.code}`;
  const value = JSON.stringify(frame);
  await prisma.setting.upsert({
    where: { key },
    update: { value },
    create: { key, value },
  });
}

export async function deleteRemoteFrame(code: string): Promise<void> {
  const clean = normalizeSessionCode(code);
  if (!clean) return;
  await prisma.setting.deleteMany({
    where: { key: `${REMOTE_FRAME_PREFIX}${clean}` },
  });
}

export async function logRemoteDeskActivity(params: {
  entityId: string;
  action: string;
  userId?: string | null;
  userName?: string | null;
  details: Record<string, unknown>;
}): Promise<void> {
  try {
    await prisma.activityLog.create({
      data: {
        entityId: params.entityId,
        entityType: "remote_desk",
        action: params.action,
        userId: params.userId || null,
        userName: params.userName || "System",
        details: JSON.stringify(params.details),
      },
    });
  } catch (err) {
    console.error("[RemoteDesk] Failed to write ActivityLog:", err);
  }
}

export async function getRecentRemoteDeskLogs(limit = 20) {
  const rows = await prisma.activityLog.findMany({
    where: { entityType: "remote_desk" },
    orderBy: { createdAt: "desc" },
    take: limit,
  });
  return rows.map((r) => ({
    id: r.id,
    entityId: r.entityId,
    action: r.action,
    userName: r.userName || "Unknown",
    details: r.details ? (() => { try { return JSON.parse(r.details); } catch { return {}; } })() : {},
    createdAt: r.createdAt.toISOString(),
  }));
}

/**
 * Generates a self-contained Windows PowerShell 5.1 Host Agent script (v2.0).
 * Zero external dependencies — uses built-in .NET System.Drawing + DPI-aware User32.dll P/Invoke.
 * Supports BOTH permanent Unattended Branch PCs AND ad-hoc TeamViewer/AnyDesk-style QuickSupport 6-digit codes.
 */
export function buildWindowsAgentScript(params: {
  serverUrl: string;
  deviceToken: string;
  deviceName: string;
  quickSupportCode?: string | null;
}): string {
  const safeUrl = params.serverUrl.replace(/\/+$/, "");
  const safeToken = params.deviceToken;
  const safeName = params.deviceName.replace(/"/g, "'");
  const qsCode = params.quickSupportCode ? normalizeSessionCode(params.quickSupportCode) : "";
  const formattedQs = qsCode ? `${qsCode.slice(0, 3)}-${qsCode.slice(3)}` : "";

  return `# ==============================================================================
# TLS Remote Desk - Windows Full OS Control Host Agent v2.0
# Device : ${safeName}
# Mode   : ${qsCode ? `QuickSupport 6-Digit Code (${formattedQs})` : "Unattended Branch PC"}
# Server : ${safeUrl}
# Requirements: Windows 10/11 (Built-in PowerShell 5.1 + .NET — Zero Installs)
# ==============================================================================
param(
  [string]$ServerUrl = "${safeUrl}",
  [string]$DeviceToken = "${safeToken}",
  [string]$QuickSupportCode = "${qsCode}",
  [int]$MaxWidth = 1280,
  [int]$JpegQuality = 55
)

$ErrorActionPreference = "SilentlyContinue"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

# Native Win32 DPI-Aware Mouse & Keyboard Injection via User32.dll
Add-Type @"
using System;
using System.Runtime.InteropServices;

public class TlsInputHelper {
    [DllImport("user32.dll")]
    public static extern bool SetProcessDPIAware();

    [DllImport("user32.dll")]
    public static extern bool SetCursorPos(int X, int Y);

    [DllImport("user32.dll")]
    public static extern void mouse_event(uint dwFlags, int dx, int dy, int dwData, UIntPtr dwExtraInfo);

    [DllImport("user32.dll")]
    public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);

    public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    public const uint MOUSEEVENTF_LEFTUP = 0x0004;
    public const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
    public const uint MOUSEEVENTF_RIGHTUP = 0x0010;
    public const uint MOUSEEVENTF_MIDDLEDOWN = 0x0020;
    public const uint MOUSEEVENTF_MIDDLEUP = 0x0040;
    public const uint MOUSEEVENTF_WHEEL = 0x0800;
    public const uint KEYEVENTF_KEYUP = 0x0002;

    public static void LeftDown(int x, int y) {
        SetCursorPos(x, y);
        mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
    }

    public static void LeftUp(int x, int y) {
        SetCursorPos(x, y);
        mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, UIntPtr.Zero);
    }

    public static void RightDown(int x, int y) {
        SetCursorPos(x, y);
        mouse_event(MOUSEEVENTF_RIGHTDOWN, 0, 0, 0, UIntPtr.Zero);
    }

    public static void RightUp(int x, int y) {
        SetCursorPos(x, y);
        mouse_event(MOUSEEVENTF_RIGHTUP, 0, 0, 0, UIntPtr.Zero);
    }

    public static void LeftClick(int x, int y) {
        SetCursorPos(x, y);
        mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
        mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, UIntPtr.Zero);
    }

    public static void DoubleClick(int x, int y) {
        LeftClick(x, y);
        System.Threading.Thread.Sleep(60);
        LeftClick(x, y);
    }

    public static void RightClick(int x, int y) {
        SetCursorPos(x, y);
        mouse_event(MOUSEEVENTF_RIGHTDOWN, 0, 0, 0, UIntPtr.Zero);
        mouse_event(MOUSEEVENTF_RIGHTUP, 0, 0, 0, UIntPtr.Zero);
    }

    public static void MiddleClick(int x, int y) {
        SetCursorPos(x, y);
        mouse_event(MOUSEEVENTF_MIDDLEDOWN, 0, 0, 0, UIntPtr.Zero);
        mouse_event(MOUSEEVENTF_MIDDLEUP, 0, 0, 0, UIntPtr.Zero);
    }

    public static void Scroll(int x, int y, int delta) {
        SetCursorPos(x, y);
        mouse_event(MOUSEEVENTF_WHEEL, 0, 0, delta, UIntPtr.Zero);
    }

    public static void PressVk(byte vk) {
        keybd_event(vk, 0, 0, UIntPtr.Zero);
        keybd_event(vk, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
    }

    public static void PressCombo(byte mod1, byte key) {
        keybd_event(mod1, 0, 0, UIntPtr.Zero);
        keybd_event(key, 0, 0, UIntPtr.Zero);
        keybd_event(key, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
        keybd_event(mod1, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
    }

    public static void PressCombo3(byte mod1, byte mod2, byte key) {
        keybd_event(mod1, 0, 0, UIntPtr.Zero);
        keybd_event(mod2, 0, 0, UIntPtr.Zero);
        keybd_event(key, 0, 0, UIntPtr.Zero);
        keybd_event(key, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
        keybd_event(mod2, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
        keybd_event(mod1, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
    }
}
"@

# Enable DPI awareness so mouse coordinates match physical screen pixels on 125%/150% displays!
[TlsInputHelper]::SetProcessDPIAware() | Out-Null

$jpegCodec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq "image/jpeg" } | Select-Object -First 1

function Capture-ScreenBase64([int]$targetWidth, [int]$quality) {
    $bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
    $srcW = $bounds.Width
    $srcH = $bounds.Height
    $bmp = New-Object System.Drawing.Bitmap($srcW, $srcH)
    $gfx = [System.Drawing.Graphics]::FromImage($bmp)
    $gfx.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
    $gfx.Dispose()

    $outW = $srcW
    $outH = $srcH
    $finalBmp = $bmp
    if ($srcW -gt $targetWidth -and $targetWidth -gt 0) {
        $ratio = $targetWidth / [double]$srcW
        $outW = [int]$targetWidth
        $outH = [int][Math]::Round($srcH * $ratio)
        $resized = New-Object System.Drawing.Bitmap($outW, $outH)
        $rgfx = [System.Drawing.Graphics]::FromImage($resized)
        $rgfx.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::Bilinear
        $rgfx.DrawImage($bmp, 0, 0, $outW, $outH)
        $rgfx.Dispose()
        $bmp.Dispose()
        $finalBmp = $resized
    }

    $ms = New-Object System.IO.MemoryStream
    $encParams = New-Object System.Drawing.Imaging.EncoderParameters(1)
    $encParams.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]$quality)
    $finalBmp.Save($ms, $jpegCodec, $encParams)
    $finalBmp.Dispose()
    $bytes = $ms.ToArray()
    $ms.Dispose()
    return @{
        base64 = [Convert]::ToBase64String($bytes)
        width = $srcW
        height = $srcH
    }
}

function Invoke-RemoteInput($ev) {
    $bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
    $px = if ($null -ne $ev.x) { [int][Math]::Round([double]$ev.x * $bounds.Width) } else { 0 }
    $py = if ($null -ne $ev.y) { [int][Math]::Round([double]$ev.y * $bounds.Height) } else { 0 }

    switch ($ev.type) {
        "move"        { [TlsInputHelper]::SetCursorPos($px, $py) | Out-Null }
        "mousedown"   {
            if ($ev.button -eq "right") { [TlsInputHelper]::RightDown($px, $py) }
            else { [TlsInputHelper]::LeftDown($px, $py) }
        }
        "mouseup"     {
            if ($ev.button -eq "right") { [TlsInputHelper]::RightUp($px, $py) }
            else { [TlsInputHelper]::LeftUp($px, $py) }
        }
        "click"       { [TlsInputHelper]::LeftClick($px, $py) }
        "dblclick"    { [TlsInputHelper]::DoubleClick($px, $py) }
        "rightclick"  { [TlsInputHelper]::RightClick($px, $py) }
        "middleclick" { [TlsInputHelper]::MiddleClick($px, $py) }
        "wheel" {
            $delta = if ($ev.deltaY -gt 0) { -240 } else { 240 }
            [TlsInputHelper]::Scroll($px, $py, $delta)
        }
        "text" {
            if ($ev.text) {
                # Use OS Clipboard + Ctrl+V so Thai, Unicode, and special symbols paste cleanly!
                try {
                    Set-Clipboard -Value ([string]$ev.text)
                    Start-Sleep -Milliseconds 30
                    [TlsInputHelper]::PressCombo(0x11, 0x56)
                } catch {
                    $escaped = [string]$ev.text -replace '([+^%~(){}\\[\\]])', '{$1}'
                    [System.Windows.Forms.SendKeys]::SendWait($escaped)
                }
            }
        }
        "key" {
            switch ($ev.key) {
                "Enter"     { [System.Windows.Forms.SendKeys]::SendWait("{ENTER}") }
                "Backspace" { [System.Windows.Forms.SendKeys]::SendWait("{BACKSPACE}") }
                "Tab"       { [System.Windows.Forms.SendKeys]::SendWait("{TAB}") }
                "Escape"    { [System.Windows.Forms.SendKeys]::SendWait("{ESC}") }
                "Delete"    { [System.Windows.Forms.SendKeys]::SendWait("{DELETE}") }
                " "         { [System.Windows.Forms.SendKeys]::SendWait(" ") }
                "Space"     { [System.Windows.Forms.SendKeys]::SendWait(" ") }
                "ArrowUp"   { [System.Windows.Forms.SendKeys]::SendWait("{UP}") }
                "ArrowDown" { [System.Windows.Forms.SendKeys]::SendWait("{DOWN}") }
                "ArrowLeft" { [System.Windows.Forms.SendKeys]::SendWait("{LEFT}") }
                "ArrowRight"{ [System.Windows.Forms.SendKeys]::SendWait("{RIGHT}") }
                "Home"      { [System.Windows.Forms.SendKeys]::SendWait("{HOME}") }
                "End"       { [System.Windows.Forms.SendKeys]::SendWait("{END}") }
                "PageUp"    { [System.Windows.Forms.SendKeys]::SendWait("{PGUP}") }
                "PageDown"  { [System.Windows.Forms.SendKeys]::SendWait("{PGDN}") }
                "F1"        { [System.Windows.Forms.SendKeys]::SendWait("{F1}") }
                "F2"        { [System.Windows.Forms.SendKeys]::SendWait("{F2}") }
                "F3"        { [System.Windows.Forms.SendKeys]::SendWait("{F3}") }
                "F4"        { [System.Windows.Forms.SendKeys]::SendWait("{F4}") }
                "F5"        { [System.Windows.Forms.SendKeys]::SendWait("{F5}") }
                "F11"       { [System.Windows.Forms.SendKeys]::SendWait("{F11}") }
                "F12"       { [System.Windows.Forms.SendKeys]::SendWait("{F12}") }
                "Win"       { [TlsInputHelper]::PressVk(0x5B) }
                default {
                    if ($ev.key.Length -eq 1) {
                        $ch = [string]$ev.key
                        if ([int][char]$ch[0] -gt 127) {
                            Set-Clipboard -Value $ch
                            [TlsInputHelper]::PressCombo(0x11, 0x56)
                        } else {
                            $escaped = $ch -replace '([+^%~(){}\\[\\]])', '{$1}'
                            [System.Windows.Forms.SendKeys]::SendWait($escaped)
                        }
                    }
                }
            }
        }
        "hotkey" {
            switch ($ev.key) {
                "Ctrl+C"         { [TlsInputHelper]::PressCombo(0x11, 0x43) }
                "Ctrl+V"         { [TlsInputHelper]::PressCombo(0x11, 0x56) }
                "Ctrl+X"         { [TlsInputHelper]::PressCombo(0x11, 0x58) }
                "Ctrl+Z"         { [TlsInputHelper]::PressCombo(0x11, 0x5A) }
                "Ctrl+Y"         { [TlsInputHelper]::PressCombo(0x11, 0x59) }
                "Ctrl+A"         { [TlsInputHelper]::PressCombo(0x11, 0x41) }
                "Ctrl+S"         { [TlsInputHelper]::PressCombo(0x11, 0x53) }
                "Ctrl+P"         { [TlsInputHelper]::PressCombo(0x11, 0x50) }
                "Ctrl+W"         { [TlsInputHelper]::PressCombo(0x11, 0x57) }
                "Ctrl+T"         { [TlsInputHelper]::PressCombo(0x11, 0x54) }
                "Alt+Tab"        { [TlsInputHelper]::PressCombo(0x12, 0x09) }
                "Alt+F4"         { [TlsInputHelper]::PressCombo(0x12, 0x73) }
                "Win+D"          { [TlsInputHelper]::PressCombo(0x5B, 0x44) }
                "Win+R"          { [TlsInputHelper]::PressCombo(0x5B, 0x52) }
                "Ctrl+Shift+Esc" { [TlsInputHelper]::PressCombo3(0x11, 0x10, 0x1B) }
            }
        }
    }
}

$headers = @{
    "Authorization" = "Bearer $DeviceToken"
    "Content-Type"  = "application/json"
}

Write-Host "======================================================" -ForegroundColor Cyan
Write-Host "  TLS Remote Desk - Full OS Control Agent v2.0" -ForegroundColor Green
Write-Host "  Device : ${safeName}" -ForegroundColor White
if ($QuickSupportCode) {
    $dispCode = $QuickSupportCode.Substring(0,3) + "-" + $QuickSupportCode.Substring(3)
    Write-Host "  SESSION CODE : $dispCode  (Share this 6-digit code!)" -ForegroundColor Yellow
    try { Set-Clipboard -Value $QuickSupportCode } catch {}
}
Write-Host "  Server : $ServerUrl" -ForegroundColor Gray
Write-Host "  Keep this window open while remote control is active." -ForegroundColor Gray
Write-Host "======================================================" -ForegroundColor Cyan

$activeCode = if ($QuickSupportCode) { $QuickSupportCode } else { $null }
$seq = 0

while ($true) {
    try {
        $bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
        if (-not $activeCode) {
            # Unattended idle mode: send lightweight heartbeat every 3 seconds
            $payload = @{
                action       = "heartbeat"
                hostname     = $env:COMPUTERNAME
                osVersion    = [System.Environment]::OSVersion.VersionString
                screenWidth  = $bounds.Width
                screenHeight = $bounds.Height
                agentVersion = "2.0.0"
            } | ConvertTo-Json -Compress

            $res = Invoke-RestMethod -Uri "$ServerUrl/api/remote-desk/agent" -Method Post -Headers $headers -Body $payload -TimeoutSec 10
            if ($res.activeSessionCode) {
                $activeCode = $res.activeSessionCode
                $seq = 0
                Write-Host "[$(Get-Date -Format 'HH:mm:ss')] Remote control started: $activeCode" -ForegroundColor Green
            } else {
                Start-Sleep -Seconds 3
            }
        } else {
            # Active remote control session: capture screen & execute mouse/keyboard input
            $q = $JpegQuality
            $mw = $MaxWidth
            $cap = Capture-ScreenBase64 -targetWidth $mw -quality $q
            $seq++

            $payload = @{
                action       = "push_frame"
                code         = $activeCode
                seq          = $seq
                imageBase64  = $cap.base64
                width        = $cap.width
                height       = $cap.height
                hostname     = $env:COMPUTERNAME
                osVersion    = [System.Environment]::OSVersion.VersionString
            } | ConvertTo-Json -Compress

            $res = Invoke-RestMethod -Uri "$ServerUrl/api/remote-desk/agent" -Method Post -Headers $headers -Body $payload -TimeoutSec 12
            if ($res.status -eq "ended" -or -not $res.ok) {
                Write-Host "[$(Get-Date -Format 'HH:mm:ss')] Remote session ended: $activeCode" -ForegroundColor Yellow
                if ($QuickSupportCode) {
                    Write-Host "QuickSupport session finished. You may close this window." -ForegroundColor Cyan
                    break
                }
                $activeCode = $null
                Start-Sleep -Seconds 2
                continue
            }

            if ($res.quality -eq "low") { $JpegQuality = 35; $MaxWidth = 960 }
            elseif ($res.quality -eq "high") { $JpegQuality = 72; $MaxWidth = 1440 }
            else { $JpegQuality = 55; $MaxWidth = 1280 }

            if ($res.inputs -and $res.inputs.Count -gt 0) {
                foreach ($ev in $res.inputs) {
                    Invoke-RemoteInput $ev
                }
            }
            if ($res.status -eq "waiting") {
                Start-Sleep -Milliseconds 1200
            } else {
                Start-Sleep -Milliseconds 110
            }
        }
    } catch {
        Write-Host "[$(Get-Date -Format 'HH:mm:ss')] Reconnecting..." -ForegroundColor DarkYellow
        Start-Sleep -Seconds 3
    }
}
`;
}

/**
 * Generates a self-contained macOS `.command` Full OS Control Host Agent script (v2.0).
 * Uses built-in macOS `screencapture`, `sips`, `pbcopy`, and `swift` CoreGraphics `CGEvent` (zero external installs).
 */
export function buildMacAgentScript(params: {
  serverUrl: string;
  deviceToken: string;
  deviceName: string;
  quickSupportCode?: string | null;
}): string {
  const safeUrl = params.serverUrl.replace(/\/+$/, "");
  const safeToken = params.deviceToken;
  const safeName = params.deviceName.replace(/"/g, "'");
  const qsCode = params.quickSupportCode ? normalizeSessionCode(params.quickSupportCode) : "";
  const formattedQs = qsCode ? `${qsCode.slice(0, 3)}-${qsCode.slice(3)}` : "";

  return `#!/bin/bash
# ==============================================================================
# TLS Remote Desk - macOS Full OS Control Host Agent v2.0
# Device : ${safeName}
# Mode   : ${qsCode ? `QuickSupport 6-Digit Code (${formattedQs})` : "Unattended Mac"}
# Server : ${safeUrl}
# Note   : On first run, macOS may ask for Screen Recording & Accessibility
#          permission in System Settings -> Privacy & Security.
# ==============================================================================

SERVER_URL="${safeUrl}"
DEVICE_TOKEN="${safeToken}"
QUICKSUPPORT_CODE="${qsCode}"

echo "======================================================"
echo "  TLS Remote Desk - macOS Full OS Control Agent v2.0"
echo "  Device : ${safeName}"
if [ -n "$QUICKSUPPORT_CODE" ]; then
  echo "  SESSION CODE : ${formattedQs}  (Share this 6-digit code!)"
  echo -n "$QUICKSUPPORT_CODE" | pbcopy 2>/dev/null || true
fi
echo "  Server : $SERVER_URL"
echo "  Keep this window open while remote control is active."
echo "======================================================"

TMPDIR_AGENT="/tmp/tls_remote_agent_$$"
mkdir -p "$TMPDIR_AGENT"
trap 'rm -rf "$TMPDIR_AGENT"' EXIT

# Build lightweight Swift CoreGraphics input injector (supports mouse move/click/drag/scroll + keyboard/hotkeys)
cat << 'SWIFT_EOF' > "$TMPDIR_AGENT/inject.swift"
import Foundation
import CoreGraphics

let args = CommandLine.arguments
if args.count < 2 { exit(0) }

let mainDisplay = CGMainDisplayID()
let screenW = Double(CGDisplayPixelsWide(mainDisplay))
let screenH = Double(CGDisplayPixelsHigh(mainDisplay))

let evType = args[1]
let nx = args.count > 2 ? (Double(args[2]) ?? 0.0) : 0.0
let ny = args.count > 3 ? (Double(args[3]) ?? 0.0) : 0.0
let pt = CGPoint(x: nx * screenW, y: ny * screenH)

func postMouse(_ type: CGEventType, _ button: CGMouseButton = .left, clicks: Int64 = 1) {
    if let e = CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: pt, mouseButton: button) {
        e.setIntegerValueField(.mouseEventClickState, value: clicks)
        e.post(tap: .cghidEventTap)
    }
}

func postKey(_ keyCode: CGKeyCode, flags: CGEventFlags = []) {
    if let down = CGEvent(keyboardEventSource: nil, virtualKey: keyCode, keyDown: true) {
        down.flags = flags
        down.post(tap: .cghidEventTap)
    }
    if let up = CGEvent(keyboardEventSource: nil, virtualKey: keyCode, keyDown: false) {
        up.flags = flags
        up.post(tap: .cghidEventTap)
    }
}

switch evType {
case "move":
    postMouse(.mouseMoved)
case "mousedown":
    let btn = args.count > 4 && args[4] == "right" ? CGMouseButton.right : CGMouseButton.left
    postMouse(btn == .right ? .rightMouseDown : .leftMouseDown, btn)
case "mouseup":
    let btn = args.count > 4 && args[4] == "right" ? CGMouseButton.right : CGMouseButton.left
    postMouse(btn == .right ? .rightMouseUp : .leftMouseUp, btn)
case "click":
    postMouse(.leftMouseDown, .left, clicks: 1)
    postMouse(.leftMouseUp, .left, clicks: 1)
case "dblclick":
    postMouse(.leftMouseDown, .left, clicks: 1)
    postMouse(.leftMouseUp, .left, clicks: 1)
    usleep(50000)
    postMouse(.leftMouseDown, .left, clicks: 2)
    postMouse(.leftMouseUp, .left, clicks: 2)
case "rightclick":
    postMouse(.rightMouseDown, .right, clicks: 1)
    postMouse(.rightMouseUp, .right, clicks: 1)
case "wheel":
    let dy = Int32(args.count > 4 ? (Double(args[4]) ?? 0) : 0)
    let scrollAmt: Int32 = dy > 0 ? -4 : 4
    if let e = CGEvent(scrollWheelEvent2Source: nil, units: .line, wheelCount: 1, wheel1: scrollAmt, wheel2: 0, wheel3: 0) {
        e.post(tap: .cghidEventTap)
    }
case "key":
    let k = args.count > 2 ? args[2] : ""
    let map: [String: CGKeyCode] = [
        "Enter": 36, "Backspace": 51, "Tab": 48, "Escape": 53, "Delete": 117,
        " ": 49, "Space": 49, "ArrowUp": 126, "ArrowDown": 125, "ArrowLeft": 123, "ArrowRight": 124,
        "Home": 115, "End": 119, "PageUp": 116, "PageDown": 121
    ]
    if let code = map[k] {
        postKey(code)
    }
case "hotkey":
    let hk = args.count > 2 ? args[2] : ""
    switch hk {
    case "Ctrl+C": postKey(8, flags: .maskCommand)
    case "Ctrl+V": postKey(9, flags: .maskCommand)
    case "Ctrl+X": postKey(7, flags: .maskCommand)
    case "Ctrl+Z": postKey(6, flags: .maskCommand)
    case "Ctrl+A": postKey(0, flags: .maskCommand)
    case "Ctrl+S": postKey(1, flags: .maskCommand)
    case "Ctrl+P": postKey(35, flags: .maskCommand)
    case "Ctrl+W": postKey(13, flags: .maskCommand)
    case "Ctrl+T": postKey(17, flags: .maskCommand)
    case "Alt+Tab": postKey(48, flags: .maskCommand)
    default: break
    }
default:
    break
}
SWIFT_EOF

INJECT_BIN="$TMPDIR_AGENT/inject"
swiftc "$TMPDIR_AGENT/inject.swift" -o "$INJECT_BIN" 2>/dev/null || INJECT_BIN=""

python3 - "$SERVER_URL" "$DEVICE_TOKEN" "$QUICKSUPPORT_CODE" "$TMPDIR_AGENT" "$INJECT_BIN" << 'PY_EOF'
import sys, os, time, json, base64, subprocess, urllib.request, urllib.error

server_url, token, qs_code, tmpdir, inject_bin = sys.argv[1:6]
active_code = qs_code if qs_code else None
seq = 0
max_w = 1280
quality = 55

def post_api(payload):
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        f"{server_url}/api/remote-desk/agent",
        data=data,
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=12) as resp:
        return json.loads(resp.read().decode("utf-8"))

def capture_jpeg(target_w):
    raw_path = os.path.join(tmpdir, "screen.jpg")
    subprocess.run(["screencapture", "-x", "-t", "jpg", raw_path], check=False, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    if not os.path.exists(raw_path):
        return "", 1280, 800
    subprocess.run(["sips", "--resampleWidth", str(target_w), raw_path], check=False, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    with open(raw_path, "rb") as f:
        b64 = base64.b64encode(f.read()).decode("ascii")
    return b64, target_w, int(target_w * 0.625)

def run_input(ev):
    t = ev.get("type", "")
    x = str(ev.get("x", 0))
    y = str(ev.get("y", 0))
    if t == "text":
        txt = str(ev.get("text", ""))
        if txt:
            p = subprocess.Popen(["pbcopy"], stdin=subprocess.PIPE)
            p.communicate(txt.encode("utf-8"))
            if inject_bin:
                subprocess.run([inject_bin, "hotkey", "Ctrl+V"], check=False)
            else:
                subprocess.run(["osascript", "-e", 'tell application "System Events" to keystroke "v" using command down'], check=False)
        return
    if t == "key":
        k = str(ev.get("key", ""))
        if len(k) == 1 and ord(k) >= 32:
            p = subprocess.Popen(["pbcopy"], stdin=subprocess.PIPE)
            p.communicate(k.encode("utf-8"))
            if inject_bin:
                subprocess.run([inject_bin, "hotkey", "Ctrl+V"], check=False)
            else:
                subprocess.run(["osascript", "-e", 'tell application "System Events" to keystroke "v" using command down'], check=False)
            return
        if inject_bin:
            subprocess.run([inject_bin, "key", k], check=False)
        return
    if t == "hotkey":
        if inject_bin:
            subprocess.run([inject_bin, "hotkey", str(ev.get("key", ""))], check=False)
        return
    if inject_bin:
        if t in ("mousedown", "mouseup"):
            subprocess.run([inject_bin, t, x, y, str(ev.get("button", "left"))], check=False)
        elif t == "wheel":
            subprocess.run([inject_bin, "wheel", x, y, str(ev.get("deltaY", 0))], check=False)
        elif t in ("move", "click", "dblclick", "rightclick"):
            subprocess.run([inject_bin, t, x, y], check=False)

while True:
    try:
        if not active_code:
            res = post_api({
                "action": "heartbeat",
                "hostname": os.uname().nodename,
                "osVersion": f"macOS {os.uname().release}",
                "screenWidth": 1440,
                "screenHeight": 900,
                "agentVersion": "2.0.0-mac",
            })
            if res.get("activeSessionCode"):
                active_code = res["activeSessionCode"]
                seq = 0
                print(f"[TLS Remote Desk] Session started: {active_code}", flush=True)
            else:
                time.sleep(3)
        else:
            b64, w, h = capture_jpeg(max_w)
            seq += 1
            res = post_api({
                "action": "push_frame",
                "code": active_code,
                "seq": seq,
                "imageBase64": b64,
                "width": w,
                "height": h,
                "hostname": os.uname().nodename,
                "osVersion": f"macOS {os.uname().release}",
            })
            if res.get("status") == "ended" or not res.get("ok"):
                print(f"[TLS Remote Desk] Session ended: {active_code}", flush=True)
                if qs_code:
                    break
                active_code = None
                time.sleep(2)
                continue
            q = res.get("quality", "medium")
            max_w = 960 if q == "low" else (1440 if q == "high" else 1280)
            for ev in (res.get("inputs") or []):
                run_input(ev)
            time.sleep(1.2 if res.get("status") == "waiting" else 0.14)
    except Exception as e:
        print(f"[TLS Remote Desk] Reconnecting... ({e})", flush=True)
        time.sleep(3)
PY_EOF
`;
}
