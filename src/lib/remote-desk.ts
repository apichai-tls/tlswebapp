import crypto from "crypto";
import { prisma } from "@/lib/prisma";

export const REMOTE_DEVICE_PREFIX = "remote_desk:device:";
export const REMOTE_SESSION_PREFIX = "remote_desk:session:";
export const REMOTE_FRAME_PREFIX = "remote_desk:frame:";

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
  type: "click" | "dblclick" | "rightclick" | "move" | "wheel" | "key" | "text" | "hotkey";
  /** Normalized 0..1 coordinates relative to remote screen */
  x?: number;
  y?: number;
  deltaY?: number;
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
 * Generates a self-contained Windows PowerShell 5.1 Host Agent script.
 * Zero external dependencies — uses built-in .NET System.Drawing + User32.dll P/Invoke.
 */
export function buildWindowsAgentScript(params: {
  serverUrl: string;
  deviceToken: string;
  deviceName: string;
}): string {
  const safeUrl = params.serverUrl.replace(/\/+$/, "");
  const safeToken = params.deviceToken;
  const safeName = params.deviceName.replace(/"/g, "'");

  return `# ==============================================================================
# TLS Remote Desk - Windows Host Agent v1.0
# Device: ${safeName}
# Server: ${safeUrl}
# Requirements: Windows 10/11 (Built-in PowerShell 5.1 + .NET — Zero Installs)
# ==============================================================================
param(
  [string]$ServerUrl = "${safeUrl}",
  [string]$DeviceToken = "${safeToken}",
  [int]$MaxWidth = 1280,
  [int]$JpegQuality = 55
)

$ErrorActionPreference = "SilentlyContinue"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

# Native Win32 Mouse & Keyboard Injection via User32.dll
Add-Type @"
using System;
using System.Runtime.InteropServices;

public class TlsInputHelper {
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
    public const uint MOUSEEVENTF_WHEEL = 0x0800;
    public const uint KEYEVENTF_KEYUP = 0x0002;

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

    public static void Scroll(int x, int y, int delta) {
        SetCursorPos(x, y);
        mouse_event(MOUSEEVENTF_WHEEL, 0, 0, delta, UIntPtr.Zero);
    }

    public static void PressVk(byte vk) {
        keybd_event(vk, 0, 0, UIntPtr.Zero);
        keybd_event(vk, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
    }
}
"@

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
        "move" { [TlsInputHelper]::SetCursorPos($px, $py) | Out-Null }
        "click" { [TlsInputHelper]::LeftClick($px, $py) }
        "dblclick" { [TlsInputHelper]::DoubleClick($px, $py) }
        "rightclick" { [TlsInputHelper]::RightClick($px, $py) }
        "wheel" {
            $delta = if ($ev.deltaY -gt 0) { -240 } else { 240 }
            [TlsInputHelper]::Scroll($px, $py, $delta)
        }
        "text" {
            if ($ev.text) {
                $escaped = [string]$ev.text -replace '([+^%~(){}\\[\\]])', '{$1}'
                [System.Windows.Forms.SendKeys]::SendWait($escaped)
            }
        }
        "key" {
            switch ($ev.key) {
                "Enter"     { [System.Windows.Forms.SendKeys]::SendWait("{ENTER}") }
                "Backspace" { [System.Windows.Forms.SendKeys]::SendWait("{BACKSPACE}") }
                "Tab"       { [System.Windows.Forms.SendKeys]::SendWait("{TAB}") }
                "Escape"    { [System.Windows.Forms.SendKeys]::SendWait("{ESC}") }
                "Delete"    { [System.Windows.Forms.SendKeys]::SendWait("{DELETE}") }
                "ArrowUp"   { [System.Windows.Forms.SendKeys]::SendWait("{UP}") }
                "ArrowDown" { [System.Windows.Forms.SendKeys]::SendWait("{DOWN}") }
                "ArrowLeft" { [System.Windows.Forms.SendKeys]::SendWait("{LEFT}") }
                "ArrowRight"{ [System.Windows.Forms.SendKeys]::SendWait("{RIGHT}") }
                "Home"      { [System.Windows.Forms.SendKeys]::SendWait("{HOME}") }
                "End"       { [System.Windows.Forms.SendKeys]::SendWait("{END}") }
                "PageUp"    { [System.Windows.Forms.SendKeys]::SendWait("{PGUP}") }
                "PageDown"  { [System.Windows.Forms.SendKeys]::SendWait("{PGDN}") }
                "Win"       { [TlsInputHelper]::PressVk(0x5B) }
                default {
                    if ($ev.key.Length -eq 1) {
                        $escaped = [string]$ev.key -replace '([+^%~(){}\\[\\]])', '{$1}'
                        [System.Windows.Forms.SendKeys]::SendWait($escaped)
                    }
                }
            }
        }
        "hotkey" {
            switch ($ev.key) {
                "Ctrl+C"   { [System.Windows.Forms.SendKeys]::SendWait("^c") }
                "Ctrl+V"   { [System.Windows.Forms.SendKeys]::SendWait("^v") }
                "Ctrl+A"   { [System.Windows.Forms.SendKeys]::SendWait("^a") }
                "Ctrl+P"   { [System.Windows.Forms.SendKeys]::SendWait("^p") }
                "Alt+Tab"  { [System.Windows.Forms.SendKeys]::SendWait("%{TAB}") }
                "Alt+F4"   { [System.Windows.Forms.SendKeys]::SendWait("%{F4}") }
                "Win+D"    { [TlsInputHelper]::PressVk(0x5B) }
            }
        }
    }
}

$headers = @{
    "Authorization" = "Bearer $DeviceToken"
    "Content-Type"  = "application/json"
}

Write-Host "======================================================" -ForegroundColor Cyan
Write-Host "  TLS Remote Desk Host Agent Running" -ForegroundColor Green
Write-Host "  Device : ${safeName}" -ForegroundColor White
Write-Host "  Server : $ServerUrl" -ForegroundColor Gray
Write-Host "  Keep this window open for unattended remote access." -ForegroundColor Yellow
Write-Host "======================================================" -ForegroundColor Cyan

$activeCode = $null
$seq = 0

while ($true) {
    try {
        $bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
        if (-not $activeCode) {
            # Idle mode: send lightweight heartbeat every 4 seconds
            $payload = @{
                action       = "heartbeat"
                hostname     = $env:COMPUTERNAME
                osVersion    = [System.Environment]::OSVersion.VersionString
                screenWidth  = $bounds.Width
                screenHeight = $bounds.Height
                agentVersion = "1.0.0"
            } | ConvertTo-Json -Compress

            $res = Invoke-RestMethod -Uri "$ServerUrl/api/remote-desk/agent" -Method Post -Headers $headers -Body $payload -TimeoutSec 10
            if ($res.activeSessionCode) {
                $activeCode = $res.activeSessionCode
                $seq = 0
                Write-Host "[$(Get-Date -Format 'HH:mm:ss')] Remote session started: $activeCode" -ForegroundColor Green
            } else {
                Start-Sleep -Seconds 4
            }
        } else {
            # Active remote session: capture screen & execute queued mouse/keyboard events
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
            } | ConvertTo-Json -Compress

            $res = Invoke-RestMethod -Uri "$ServerUrl/api/remote-desk/agent" -Method Post -Headers $headers -Body $payload -TimeoutSec 12
            if ($res.status -eq "ended" -or -not $res.ok) {
                Write-Host "[$(Get-Date -Format 'HH:mm:ss')] Remote session ended: $activeCode" -ForegroundColor Yellow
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
            Start-Sleep -Milliseconds 180
        }
    } catch {
        Write-Host "[$(Get-Date -Format 'HH:mm:ss')] Reconnecting..." -ForegroundColor DarkYellow
        Start-Sleep -Seconds 3
    }
}
`;
}
