"use client";

import React, { useState, useEffect, useRef, useCallback, useSyncExternalStore } from "react";
import { shopStore } from "@/lib/store";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { toast } from "sonner";
import {
  Monitor,
  Plus,
  RefreshCw,
  ShieldCheck,
  KeyRound,
  Download,
  Copy,
  Trash2,
  Maximize2,
  Minimize2,
  Power,
  Send,
  MousePointerClick,
  Keyboard,
  Wifi,
  WifiOff,
  ExternalLink,
  Clock,
  Terminal,
  MessageSquare,
  CheckCircle2,
  Lock,
  Loader2,
  Sparkles,
} from "lucide-react";

interface RemoteDevicePublic {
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

interface RemoteAuditLog {
  id: string;
  entityId: string;
  action: string;
  userName: string;
  details: Record<string, any>;
  createdAt: string;
}

interface ActiveSessionState {
  code: string;
  mode: "webrtc" | "agent";
  status: "waiting" | "pending_approval" | "connected" | "ended";
  deviceId?: string | null;
  deviceName?: string | null;
  branchName?: string | null;
  hostUserName?: string | null;
  quality?: "low" | "medium" | "high";
  chatMessages?: Array<{
    id: string;
    sender: "viewer" | "host";
    senderName: string;
    text: string;
    createdAt: string;
  }>;
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
  ],
};

function formatRelativeTime(iso?: string | null): string {
  if (!iso) return "Never connected";
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 10) return "Just now";
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return new Date(iso).toLocaleDateString();
}

export function AdminRemoteDesk() {
  const shopLocations = useSyncExternalStore(shopStore.subscribe, shopStore.getSnapshot, shopStore.getSnapshot);

  const [devices, setDevices] = useState<RemoteDevicePublic[]>([]);
  const [logs, setLogs] = useState<RemoteAuditLog[]>([]);
  const [canManageDevices, setCanManageDevices] = useState(false);
  const [loading, setLoading] = useState(true);

  // Quick connect by 6-digit code
  const [joinCode, setJoinCode] = useState("");
  const [isJoining, setIsJoining] = useState(false);

  // QuickSupport Full-Control Host modal (TeamViewer/AnyDesk-style 6-digit code)
  const [isCreatingQs, setIsCreatingQs] = useState(false);
  const [quickSupportInfo, setQuickSupportInfo] = useState<{
    code: string;
    deviceName: string;
    windowsScript: string;
    macScript: string;
  } | null>(null);

  // Register Branch PC modal
  const [registerOpen, setRegisterOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newBranchId, setNewBranchId] = useState("");
  const [newPin, setNewPin] = useState("");
  const [isRegistering, setIsRegistering] = useState(false);

  // Agent Setup modal (shown after registering or rotating token)
  const [setupInfo, setSetupInfo] = useState<{
    deviceName: string;
    deviceToken: string;
    agentScript: string;
    macAgentScript?: string;
  } | null>(null);

  // Unattended PIN Connect modal
  const [pinTargetDevice, setPinTargetDevice] = useState<RemoteDevicePublic | null>(null);
  const [connectPin, setConnectPin] = useState("");
  const [isConnectingDevice, setIsConnectingDevice] = useState(false);

  // Active Remote Session Viewer
  const [activeSession, setActiveSession] = useState<ActiveSessionState | null>(null);
  const [agentFrameUrl, setAgentFrameUrl] = useState<string | null>(null);
  const [agentResolution, setAgentResolution] = useState<{ w: number; h: number } | null>(null);
  const [fpsCount, setFpsCount] = useState<number>(0);
  const [quality, setQuality] = useState<"low" | "medium" | "high">("medium");
  const [controlEnabled, setControlEnabled] = useState(true);
  const [keyboardCapture, setKeyboardCapture] = useState(true);
  const [quickText, setQuickText] = useState("");
  const [chatInput, setChatInput] = useState("");
  const [showChat, setShowChat] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const viewerContainerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const lastSeqRef = useRef<number>(0);
  const addedHostIceCountRef = useRef<number>(0);
  const frameTimestampsRef = useRef<number[]>([]);
  const isDraggingRef = useRef<boolean>(false);
  const dragMovedRef = useRef<boolean>(false);
  const lastMoveSentRef = useRef<number>(0);

  const loadDevices = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await fetch("/api/remote-desk/devices", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      setDevices(Array.isArray(data.devices) ? data.devices : []);
      setLogs(Array.isArray(data.logs) ? data.logs : []);
      if (typeof data.canManageDevices === "boolean") {
        setCanManageDevices(data.canManageDevices);
      }
    } catch {
      // ignore network blip
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDevices();
    const timer = setInterval(() => loadDevices(true), 8000);
    return () => clearInterval(timer);
  }, [loadDevices]);

  // Clean up WebRTC on unmount
  const closeWebRTC = useCallback(() => {
    if (pcRef.current) {
      try {
        pcRef.current.close();
      } catch {}
      pcRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    addedHostIceCountRef.current = 0;
  }, []);

  const handleDisconnect = useCallback(async () => {
    const code = activeSession?.code;
    closeWebRTC();
    setActiveSession(null);
    setAgentFrameUrl(null);
    setAgentResolution(null);
    lastSeqRef.current = 0;
    if (code) {
      try {
        await fetch("/api/remote-desk/sessions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "end", code }),
        });
      } catch {}
    }
    loadDevices(true);
  }, [activeSession?.code, closeWebRTC, loadDevices]);

  // Poll active session (Agent frames OR WebRTC signaling)
  useEffect(() => {
    if (!activeSession || activeSession.status === "ended") return;
    let cancelled = false;
    const code = activeSession.code;
    const mode = activeSession.mode;

    const pollOnce = async () => {
      if (cancelled) return;
      try {
        const res = await fetch(
          `/api/remote-desk/sessions?code=${encodeURIComponent(code)}&frame=${mode === "agent" ? "1" : "0"}&lastSeq=${lastSeqRef.current}`,
          { cache: "no-store" }
        );
        if (!res.ok) return;
        const data = await res.json();
        if (cancelled) return;

        const sess = data.session;
        if (!sess || sess.status === "ended") {
          toast.info("Remote session ended");
          closeWebRTC();
          setActiveSession(null);
          setAgentFrameUrl(null);
          loadDevices(true);
          return;
        }

        setActiveSession((prev) =>
          prev
            ? {
                ...prev,
                status: sess.status,
                chatMessages: sess.chatMessages || [],
                quality: sess.quality || prev.quality,
              }
            : null
        );

        if (mode === "agent" && data.frame?.imageBase64) {
          lastSeqRef.current = data.frame.seq;
          setAgentFrameUrl(`data:image/jpeg;base64,${data.frame.imageBase64}`);
          if (data.frame.width && data.frame.height) {
            setAgentResolution({ w: data.frame.width, h: data.frame.height });
          }
          const now = Date.now();
          frameTimestampsRef.current = [...frameTimestampsRef.current.filter((t) => now - t < 3000), now];
          setFpsCount(Number((frameTimestampsRef.current.length / 3).toFixed(1)));
        }

        if (mode === "webrtc" && sess.status === "connected" && sess.offer && !pcRef.current) {
          // Initialize WebRTC receiver peer connection
          const pc = new RTCPeerConnection(RTC_CONFIG);
          pcRef.current = pc;

          pc.ontrack = (event) => {
            if (videoRef.current && event.streams[0]) {
              videoRef.current.srcObject = event.streams[0];
            }
          };

          pc.onicecandidate = (event) => {
            if (event.candidate) {
              fetch("/api/remote-desk/sessions", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  action: "ice",
                  code,
                  role: "viewer",
                  candidate: event.candidate.toJSON(),
                }),
              }).catch(() => {});
            }
          };

          await pc.setRemoteDescription(new RTCSessionDescription(sess.offer));
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);

          await fetch("/api/remote-desk/sessions", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "answer",
              code,
              answer: { type: answer.type, sdp: answer.sdp },
            }),
          });
        }

        if (mode === "webrtc" && pcRef.current && Array.isArray(sess.hostCandidates)) {
          const newCandidates = sess.hostCandidates.slice(addedHostIceCountRef.current);
          for (const cand of newCandidates) {
            try {
              await pcRef.current.addIceCandidate(new RTCIceCandidate(cand));
            } catch {}
          }
          addedHostIceCountRef.current = sess.hostCandidates.length;
        }
      } catch {
        // ignore transient errors
      }
    };

    pollOnce();
    const interval = setInterval(pollOnce, mode === "agent" ? 160 : 1200);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [activeSession?.code, activeSession?.mode, closeWebRTC, loadDevices]);

  // Send OS input event to Windows/Mac Host Agent
  const sendAgentInput = useCallback(
    async (event: Record<string, any>) => {
      if (!activeSession || activeSession.mode !== "agent" || !controlEnabled) return;
      try {
        await fetch("/api/remote-desk/sessions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "input",
            code: activeSession.code,
            event,
          }),
        });
      } catch {}
    },
    [activeSession, controlEnabled]
  );

  // Capture keyboard when viewing Windows/Mac Agent session
  useEffect(() => {
    if (!activeSession || activeSession.mode !== "agent" || !keyboardCapture || !controlEnabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;

      const specialKeys = [
        "Enter",
        "Backspace",
        "Tab",
        "Escape",
        "Delete",
        "ArrowUp",
        "ArrowDown",
        "ArrowLeft",
        "ArrowRight",
        "Home",
        "End",
        "PageUp",
        "PageDown",
        "F1",
        "F2",
        "F3",
        "F4",
        "F5",
        "F11",
        "F12",
      ];
      if (specialKeys.includes(e.key)) {
        e.preventDefault();
        sendAgentInput({ type: "key", key: e.key });
      } else if ((e.ctrlKey || e.metaKey) && ["c", "v", "x", "z", "y", "a", "s", "p", "w", "t"].includes(e.key.toLowerCase())) {
        e.preventDefault();
        sendAgentInput({ type: "hotkey", key: `Ctrl+${e.key.toUpperCase()}` });
      } else if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault();
        sendAgentInput({ type: "key", key: e.key });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeSession, keyboardCapture, controlEnabled, sendAgentInput]);

  const handleCreateQuickSupport = async () => {
    setIsCreatingQs(true);
    try {
      const res = await fetch("/api/remote-desk/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "create_quicksupport" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to create QuickSupport session");
      setQuickSupportInfo({
        code: data.code,
        deviceName: data.session?.deviceName || "My Computer",
        windowsScript: data.windowsScript,
        macScript: data.macScript,
      });
      toast.success(`Full-Control Session Code: ${data.code.slice(0, 3)}-${data.code.slice(3)}`);
    } catch (err: any) {
      toast.error(err?.message || "Failed to start QuickSupport");
    } finally {
      setIsCreatingQs(false);
    }
  };

  const handleRegisterDevice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return toast.error("Enter a PC name (e.g. 15 Sukhumvit POS-1)");
    if (!/^\d{4,8}$/.test(newPin.trim())) return toast.error("PIN must be 4 to 8 digits");

    setIsRegistering(true);
    try {
      const matchedBranch = shopLocations.find((s) => s.id === newBranchId);
      const res = await fetch("/api/remote-desk/devices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newName.trim(),
          branchId: newBranchId || null,
          branchName: matchedBranch?.name || null,
          pin: newPin.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to register PC");

      toast.success(`Registered "${data.device.name}"`);
      setRegisterOpen(false);
      setNewName("");
      setNewBranchId("");
      setNewPin("");
      setSetupInfo({
        deviceName: data.device.name,
        deviceToken: data.deviceToken,
        agentScript: data.agentScript,
        macAgentScript: data.macAgentScript,
      });
      loadDevices(true);
    } catch (err: any) {
      toast.error(err.message || "Failed to register device");
    } finally {
      setIsRegistering(false);
    }
  };

  const handleRotateAndShowSetup = async (device: RemoteDevicePublic) => {
    if (!confirm(`Generate a new Windows Host Agent script & token for "${device.name}"? (Any older script on that PC will need to be replaced.)`)) {
      return;
    }
    try {
      const res = await fetch("/api/remote-desk/devices", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: device.id, rotateToken: true }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to generate script");
      setSetupInfo({
        deviceName: device.name,
        deviceToken: data.deviceToken,
        agentScript: data.agentScript,
        macAgentScript: data.macAgentScript,
      });
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  const handleDeleteDevice = async (device: RemoteDevicePublic) => {
    if (!confirm(`Remove "${device.name}" from TLS Remote Desk?`)) return;
    try {
      const res = await fetch(`/api/remote-desk/devices?id=${encodeURIComponent(device.id)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Failed to remove device");
      toast.success(`Removed "${device.name}"`);
      loadDevices(true);
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  const handleConnectUnattended = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pinTargetDevice) return;
    setIsConnectingDevice(true);
    try {
      const res = await fetch("/api/remote-desk/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "connect_device",
          deviceId: pinTargetDevice.id,
          pin: connectPin.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Connection failed");

      lastSeqRef.current = 0;
      setAgentFrameUrl(null);
      setActiveSession(data.session);
      setPinTargetDevice(null);
      setConnectPin("");
      toast.success(`Connected to ${pinTargetDevice.name}`);
    } catch (err: any) {
      toast.error(err.message || "Failed to connect");
    } finally {
      setIsConnectingDevice(false);
    }
  };

  const handleJoinByCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = joinCode.replace(/\D/g, "");
    if (clean.length !== 6) {
      toast.error("Please enter a valid 6-digit session code");
      return;
    }
    setIsJoining(true);
    try {
      const res = await fetch("/api/remote-desk/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "join_by_code", code: clean }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Session not found");

      closeWebRTC();
      lastSeqRef.current = 0;
      setAgentFrameUrl(null);
      setActiveSession(data.session);
      setJoinCode("");
      if (data.session?.mode === "agent") {
        toast.success("Connected with Full OS Control (Mouse & Keyboard)!");
      } else {
        toast.info("Waiting for branch staff to approve screen share...");
      }
    } catch (err: any) {
      toast.error(err.message || "Could not join session");
    } finally {
      setIsJoining(false);
    }
  };

  const downloadAgentScript = (scriptText: string, devName: string) => {
    const safeName = devName.replace(/[^a-zA-Z0-9_-]+/g, "_").slice(0, 40) || "tls_pc";
    const blob = new Blob([scriptText], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `tls-remote-agent-${safeName}.ps1`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadLauncherBat = (devName: string) => {
    const safeName = devName.replace(/[^a-zA-Z0-9_-]+/g, "_").slice(0, 40) || "tls_pc";
    const bat = `@echo off\r\ntitle TLS Remote Desk Agent - ${devName}\r\npowershell -ExecutionPolicy Bypass -File "%~dp0tls-remote-agent-${safeName}.ps1"\r\npause\r\n`;
    const blob = new Blob([bat], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `START-TLS-REMOTE-${safeName}.bat`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadMacAgentCommand = (scriptText: string, devName: string) => {
    const safeName = devName.replace(/[^a-zA-Z0-9_-]+/g, "_").slice(0, 40) || "tls_mac";
    const blob = new Blob([scriptText], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `START-TLS-REMOTE-${safeName}.command`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const getNormalizedCoords = (e: React.MouseEvent<HTMLElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    return { x, y };
  };

  const handleScreenMouseDown = (e: React.MouseEvent<HTMLElement>) => {
    if (!activeSession || activeSession.mode !== "agent" || !controlEnabled) return;
    if (e.button === 2) return; // handled by onContextMenu
    const { x, y } = getNormalizedCoords(e);
    if (e.button === 1) {
      e.preventDefault();
      sendAgentInput({ type: "middleclick", x, y });
      return;
    }
    isDraggingRef.current = true;
    dragMovedRef.current = false;
    sendAgentInput({ type: "mousedown", button: "left", x, y });
  };

  const handleScreenMouseMove = (e: React.MouseEvent<HTMLElement>) => {
    if (!activeSession || activeSession.mode !== "agent" || !controlEnabled) return;
    const now = Date.now();
    if (now - lastMoveSentRef.current < (isDraggingRef.current ? 75 : 180)) return;
    lastMoveSentRef.current = now;
    const { x, y } = getNormalizedCoords(e);
    if (isDraggingRef.current) {
      dragMovedRef.current = true;
    }
    sendAgentInput({ type: "move", x, y });
  };

  const handleScreenMouseUp = (e: React.MouseEvent<HTMLElement>) => {
    if (!activeSession || activeSession.mode !== "agent" || !controlEnabled) return;
    if (!isDraggingRef.current) return;
    isDraggingRef.current = false;
    const { x, y } = getNormalizedCoords(e);
    sendAgentInput({ type: "mouseup", button: "left", x, y });
  };

  const handleScreenMouseAction = (
    e: React.MouseEvent<HTMLElement>,
    type: "click" | "dblclick" | "rightclick"
  ) => {
    if (!activeSession) return;
    if (type === "rightclick") e.preventDefault();
    const { x, y } = getNormalizedCoords(e);

    if (activeSession.mode === "agent") {
      if (!controlEnabled) return;
      // Left click is already executed cleanly via mousedown + mouseup (supports drag & click)
      if (type === "click") return;
      sendAgentInput({ type, x, y });
    } else if (activeSession.mode === "webrtc" && type === "click") {
      fetch("/api/remote-desk/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "annotate", code: activeSession.code, x, y }),
      }).catch(() => {});
    }
  };

  const handleScreenWheel = (e: React.WheelEvent<HTMLElement>) => {
    if (!activeSession || activeSession.mode !== "agent") return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width;
    const y = (e.clientY - rect.top) / rect.height;
    sendAgentInput({ type: "wheel", x, y, deltaY: e.deltaY });
  };

  const handleSendQuickText = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickText.trim()) return;
    await sendAgentInput({ type: "text", text: quickText });
    setQuickText("");
    toast.success("Sent text to remote PC");
  };

  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSession || !chatInput.trim()) return;
    const text = chatInput.trim();
    setChatInput("");
    try {
      const res = await fetch("/api/remote-desk/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "chat", code: activeSession.code, text }),
      });
      const data = await res.json();
      if (res.ok && Array.isArray(data.chatMessages)) {
        setActiveSession((prev) => (prev ? { ...prev, chatMessages: data.chatMessages } : null));
      }
    } catch {}
  };

  const toggleFullscreen = async () => {
    if (!viewerContainerRef.current) return;
    try {
      if (!document.fullscreenElement) {
        await viewerContainerRef.current.requestFullscreen();
        setIsFullscreen(true);
      } else {
        await document.exitFullscreen();
        setIsFullscreen(false);
      }
    } catch {}
  };

  const onlineCount = devices.filter((d) => d.isOnline).length;

  // ============================================================================
  // ACTIVE REMOTE VIEWER CONSOLE
  // ============================================================================
  if (activeSession) {
    return (
      <div
        ref={viewerContainerRef}
        className="flex flex-col h-[calc(100vh-5rem)] bg-slate-950 text-white rounded-3xl overflow-hidden border border-slate-800 shadow-2xl m-3 sm:m-5"
      >
        {/* Top Control Bar */}
        <div className="px-4 py-2.5 bg-slate-900 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-indigo-600 flex items-center justify-center shrink-0">
              <Monitor size={16} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-black text-sm truncate">{activeSession.deviceName || "Remote PC"}</span>
                <Badge
                  className={`text-[10px] font-black uppercase border-none ${
                    activeSession.status === "connected"
                      ? "bg-emerald-500/20 text-emerald-300"
                      : "bg-amber-500/20 text-amber-300"
                  }`}
                >
                  {activeSession.status === "connected"
                    ? activeSession.mode === "agent"
                      ? `OS Control • ${fpsCount} FPS`
                      : "Live Screen View"
                    : "Waiting for approval..."}
                </Badge>
                {agentResolution && (
                  <span className="text-[11px] font-mono text-slate-400 hidden sm:inline">
                    {agentResolution.w}×{agentResolution.h}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-400">
                Session #{activeSession.code.slice(0, 3)}-{activeSession.code.slice(3)}
                {activeSession.branchName ? ` • ${activeSession.branchName}` : ""}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {activeSession.mode === "agent" && (
              <>
                <select
                  value={quality}
                  onChange={async (e) => {
                    const q = e.target.value as "low" | "medium" | "high";
                    setQuality(q);
                    await fetch("/api/remote-desk/sessions", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ action: "set_quality", code: activeSession.code, quality: q }),
                    });
                  }}
                  className="h-8 px-2.5 rounded-lg bg-slate-800 border border-slate-700 text-xs font-bold text-slate-200 cursor-pointer"
                >
                  <option value="low">Fast (Low Q)</option>
                  <option value="medium">Balanced</option>
                  <option value="high">Sharp (High Q)</option>
                </select>

                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setControlEnabled((v) => !v)}
                  className={`h-8 px-2.5 text-xs font-bold rounded-lg border cursor-pointer ${
                    controlEnabled
                      ? "bg-emerald-600/20 border-emerald-500/60 text-emerald-200 hover:bg-emerald-600/30"
                      : "bg-slate-800 border-slate-700 text-slate-400 hover:bg-slate-700"
                  }`}
                >
                  <MousePointerClick size={13} className="mr-1.5" />
                  {controlEnabled ? "Full Control ON" : "View Only"}
                </Button>

                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setKeyboardCapture((v) => !v)}
                  className={`h-8 px-2.5 text-xs font-bold rounded-lg border cursor-pointer ${
                    keyboardCapture
                      ? "bg-indigo-600/20 border-indigo-500/60 text-indigo-200 hover:bg-indigo-600/30"
                      : "bg-slate-800 border-slate-700 text-slate-400 hover:bg-slate-700"
                  }`}
                >
                  <Keyboard size={13} className="mr-1.5" />
                  {keyboardCapture ? "Keyboard ON" : "Keyboard OFF"}
                </Button>
              </>
            )}

            <Button
              size="sm"
              variant="outline"
              onClick={() => setShowChat((v) => !v)}
              className="h-8 px-2.5 text-xs font-bold rounded-lg bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700 cursor-pointer"
            >
              <MessageSquare size={13} className="mr-1.5" />
              Chat
              {(activeSession.chatMessages?.length || 0) > 0 && (
                <span className="ml-1.5 px-1.5 rounded-full bg-indigo-500 text-white text-[10px]">
                  {activeSession.chatMessages?.length}
                </span>
              )}
            </Button>

            <Button
              size="sm"
              variant="outline"
              onClick={toggleFullscreen}
              className="h-8 w-8 p-0 rounded-lg bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700 cursor-pointer"
              title="Toggle Fullscreen"
            >
              {isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            </Button>

            <Button
              size="sm"
              onClick={handleDisconnect}
              className="h-8 px-3 text-xs font-bold rounded-lg bg-rose-600 hover:bg-rose-700 text-white cursor-pointer gap-1.5"
            >
              <Power size={13} />
              Disconnect
            </Button>
          </div>
        </div>

        {/* Agent Hotkeys & Quick Text Bar */}
        {activeSession.mode === "agent" && (
          <div className="px-4 py-2 bg-slate-900/70 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 mr-1">Shortcuts:</span>
              {[
                { label: "Ctrl+C", ev: { type: "hotkey", key: "Ctrl+C" } },
                { label: "Ctrl+V", ev: { type: "hotkey", key: "Ctrl+V" } },
                { label: "Ctrl+Z", ev: { type: "hotkey", key: "Ctrl+Z" } },
                { label: "Ctrl+S", ev: { type: "hotkey", key: "Ctrl+S" } },
                { label: "Ctrl+P", ev: { type: "hotkey", key: "Ctrl+P" } },
                { label: "Alt+Tab", ev: { type: "hotkey", key: "Alt+Tab" } },
                { label: "Win+D", ev: { type: "hotkey", key: "Win+D" } },
                { label: "Task Mgr", ev: { type: "hotkey", key: "Ctrl+Shift+Esc" } },
                { label: "Esc", ev: { type: "key", key: "Escape" } },
                { label: "Enter", ev: { type: "key", key: "Enter" } },
              ].map((s) => (
                <button
                  key={s.label}
                  type="button"
                  onClick={() => sendAgentInput(s.ev)}
                  className="px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-bold text-slate-200 cursor-pointer transition-colors"
                >
                  {s.label}
                </button>
              ))}
            </div>

            <form onSubmit={handleSendQuickText} className="flex items-center gap-1.5">
              <Input
                value={quickText}
                onChange={(e) => setQuickText(e.target.value)}
                placeholder="Type/paste Thai or English text to remote PC..."
                className="h-7 w-60 text-xs bg-slate-800 border-slate-700 text-white placeholder:text-slate-500 rounded-lg"
              />
              <Button type="submit" size="sm" className="h-7 px-2.5 text-[11px] bg-indigo-600 hover:bg-indigo-500 rounded-lg cursor-pointer">
                <Send size={11} className="mr-1" /> Paste
              </Button>
            </form>
          </div>
        )}

        {/* Main Viewport + Optional Chat */}
        <div className="flex-1 flex min-h-0 overflow-hidden">
          <div className="flex-1 flex items-center justify-center bg-black relative overflow-hidden p-2 select-none">
            {activeSession.status === "pending_approval" ? (
              <div className="text-center space-y-3 p-8">
                <Loader2 size={36} className="animate-spin text-indigo-400 mx-auto" />
                <h3 className="text-lg font-black text-white">Waiting for Branch Staff Approval</h3>
                <p className="text-xs text-slate-400 max-w-sm">
                  A security prompt has been sent to <strong>{activeSession.hostUserName || "the branch staff"}</strong>.
                  The screen will appear as soon as they click <strong>Allow</strong>.
                </p>
              </div>
            ) : activeSession.mode === "agent" ? (
              agentFrameUrl ? (
                <img
                  src={agentFrameUrl}
                  alt="Remote Desktop"
                  draggable={false}
                  onMouseDown={handleScreenMouseDown}
                  onMouseMove={handleScreenMouseMove}
                  onMouseUp={handleScreenMouseUp}
                  onMouseLeave={handleScreenMouseUp}
                  onClick={(e) => handleScreenMouseAction(e, "click")}
                  onDoubleClick={(e) => handleScreenMouseAction(e, "dblclick")}
                  onContextMenu={(e) => handleScreenMouseAction(e, "rightclick")}
                  onWheel={handleScreenWheel}
                  className={`max-w-full max-h-full object-contain rounded-lg shadow-2xl border border-slate-800 ${
                    controlEnabled ? "cursor-crosshair" : "cursor-default"
                  }`}
                />
              ) : (
                <div className="text-center space-y-3">
                  <Loader2 size={34} className="animate-spin text-indigo-400 mx-auto" />
                  <p className="text-sm font-bold text-slate-300">Connecting to Full-Control Host Agent...</p>
                  <p className="text-xs text-slate-500">
                    Waiting for first screen frame from {activeSession.deviceName}. Make sure the QuickSupport or Branch Agent script is running on the remote computer.
                  </p>
                </div>
              )
            ) : (
              <div className="relative w-full h-full flex items-center justify-center">
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  onClick={(e) => handleScreenMouseAction(e, "click")}
                  className="max-w-full max-h-full object-contain rounded-lg cursor-pointer"
                />
                <div className="absolute bottom-3 left-1/2 -translate-x-1/2 px-3.5 py-1.5 rounded-full bg-slate-900/90 border border-amber-500/40 text-[11px] font-semibold text-amber-200 backdrop-blur-md pointer-events-none flex items-center gap-1.5 shadow-lg">
                  <MousePointerClick size={13} className="text-amber-400 shrink-0" />
                  <span>Browser View-Only Mode (Click to point) — For full TeamViewer/AnyDesk mouse &amp; keyboard control, ask the user to run QuickSupport Full Control</span>
                </div>
              </div>
            )}
          </div>

          {showChat && (
            <div className="w-80 bg-slate-900 border-l border-slate-800 flex flex-col shrink-0">
              <div className="px-4 py-3 border-b border-slate-800 font-bold text-xs uppercase tracking-wider text-slate-300 flex items-center justify-between">
                <span>Session Chat</span>
              </div>
              <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
                {(activeSession.chatMessages || []).length === 0 ? (
                  <p className="text-xs text-slate-500 text-center py-8">No messages yet.</p>
                ) : (
                  (activeSession.chatMessages || []).map((m) => (
                    <div
                      key={m.id}
                      className={`p-2.5 rounded-xl text-xs ${
                        m.sender === "viewer"
                          ? "bg-indigo-600/30 border border-indigo-500/40 ml-4"
                          : "bg-slate-800 border border-slate-700 mr-4"
                      }`}
                    >
                      <div className="text-[10px] font-bold text-slate-400 mb-0.5">{m.senderName}</div>
                      <div className="text-slate-100">{m.text}</div>
                    </div>
                  ))
                )}
              </div>
              <form onSubmit={handleSendChat} className="p-3 border-t border-slate-800 flex gap-2">
                <Input
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder="Message branch staff..."
                  className="h-9 text-xs bg-slate-800 border-slate-700 text-white rounded-xl"
                />
                <Button type="submit" size="sm" className="h-9 px-3 bg-indigo-600 hover:bg-indigo-500 rounded-xl cursor-pointer">
                  <Send size={13} />
                </Button>
              </form>
            </div>
          )}
        </div>
      </div>
    );
  }

  // ============================================================================
  // MAIN REMOTE DESK DASHBOARD
  // ============================================================================
  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-6xl mx-auto w-full space-y-6 animate-in fade-in slide-in-from-bottom-3 duration-400">
      {/* Hero Banner */}
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-slate-950 via-slate-900 to-indigo-950 text-white p-6 sm:p-8 shadow-xl shadow-slate-950/20 border border-slate-800/80">
        <div className="pointer-events-none absolute -right-16 -top-16 w-80 h-80 rounded-full bg-indigo-500/15 blur-3xl" />
        <div className="pointer-events-none absolute right-32 -bottom-20 w-72 h-72 rounded-full bg-emerald-500/10 blur-2xl" />

        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-2">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-black tracking-wider uppercase bg-white/10 text-indigo-200 backdrop-blur-md border border-white/15">
              <Monitor size={12} className="text-indigo-400" />
              TLS Remote Desk • Screen &amp; OS Control
            </span>
            <h1 className="text-2xl sm:text-3xl lg:text-4xl font-black tracking-tight text-white">
              Remote Access Console
            </h1>
            <p className="text-xs sm:text-sm text-slate-300 font-medium max-w-xl leading-relaxed">
              View and control branch POS PCs remotely with Unattended PIN access (Windows Host Agent) or connect instantly to any staff browser via 6-digit Session Code.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <div className="px-4 py-2.5 rounded-2xl bg-white/5 border border-white/10 backdrop-blur-md">
              <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Branch PCs Online</div>
              <div className="text-lg font-black text-white mt-0.5 flex items-center gap-2">
                <span className={`w-2.5 h-2.5 rounded-full ${onlineCount > 0 ? "bg-emerald-400 animate-pulse" : "bg-slate-500"}`} />
                <span>{onlineCount} / {devices.length}</span>
              </div>
            </div>

            <Button
              type="button"
              disabled={isCreatingQs}
              onClick={handleCreateQuickSupport}
              className="bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs h-11 px-4 rounded-2xl shadow-lg shadow-emerald-500/25 cursor-pointer gap-1.5"
            >
              {isCreatingQs ? <Loader2 size={15} className="animate-spin" /> : <MousePointerClick size={15} />}
              <span>Share My PC (Full Control)</span>
            </Button>

            {canManageDevices && (
              <Button
                onClick={() => setRegisterOpen(true)}
                className="bg-indigo-500 hover:bg-indigo-400 text-white font-bold text-xs h-11 px-5 rounded-2xl shadow-lg shadow-indigo-500/30 cursor-pointer gap-1.5"
              >
                <Plus size={16} />
                <span>Register Branch PC</span>
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Quick Connect by 6-Digit Session Code (Attended Zero-Install Mode) */}
      <div className="bg-white rounded-3xl border border-slate-200/80 p-5 sm:p-6 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-indigo-50 text-indigo-600 border border-indigo-200/70 flex items-center justify-center shrink-0">
            <Sparkles size={20} />
          </div>
          <div>
            <h2 className="text-base font-black text-slate-900">Quick Connect via 6-Digit Code (Full Control or Screen View)</h2>
            <p className="text-xs text-slate-500 font-medium mt-0.5">
              Enter a colleague&apos;s <strong>QuickSupport 6-digit code</strong> for full TeamViewer/AnyDesk mouse &amp; keyboard control, or their header <strong>Remote ID</strong> for instant browser screen view.
            </p>
          </div>
        </div>

        <form onSubmit={handleJoinByCode} className="flex items-center gap-2 shrink-0">
          <Input
            value={joinCode}
            onChange={(e) => setJoinCode(e.target.value.replace(/[^\d-]/g, "").slice(0, 7))}
            placeholder="e.g. 482-915"
            className="h-11 w-44 text-center font-mono text-base font-black tracking-widest rounded-xl border-slate-200 bg-slate-50 focus:bg-white"
          />
          <Button
            type="submit"
            disabled={isJoining}
            className="h-11 px-5 bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs rounded-xl cursor-pointer gap-1.5"
          >
            {isJoining ? <Loader2 size={14} className="animate-spin" /> : <Monitor size={14} />}
            <span>Connect</span>
          </Button>
        </form>
      </div>

      {/* Registered Branch POS PCs (Unattended Full OS Control) */}
      <div className="bg-white rounded-3xl border border-slate-200/80 p-5 sm:p-6 shadow-xs space-y-5">
        <div className="flex items-center justify-between gap-3 pb-4 border-b border-slate-100">
          <div>
            <h2 className="text-lg font-black text-slate-900 tracking-tight">Registered Branch POS PCs</h2>
            <p className="text-xs text-slate-500 font-medium">
              Full Windows desktop mouse &amp; keyboard control with Unattended Access PIN.
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => loadDevices()}
            className="h-9 px-3 rounded-xl text-xs font-bold border-slate-200 cursor-pointer gap-1.5"
          >
            <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
            <span>Refresh</span>
          </Button>
        </div>

        {loading ? (
          <div className="py-12 text-center text-slate-400 text-sm flex items-center justify-center gap-2">
            <Loader2 size={18} className="animate-spin" /> Loading registered branch PCs...
          </div>
        ) : devices.length === 0 ? (
          <div className="py-12 text-center space-y-3 bg-slate-50/70 rounded-2xl border border-dashed border-slate-200">
            <Monitor size={34} className="mx-auto text-slate-300" />
            <div>
              <p className="text-sm font-bold text-slate-700">No Branch POS PCs registered yet</p>
              <p className="text-xs text-slate-500 mt-0.5 max-w-md mx-auto">
                Click <strong>Register Branch PC</strong> to generate a 1-click Windows Host Agent script (uses built-in PowerShell — no installation needed).
              </p>
            </div>
            <Button
              onClick={() => setRegisterOpen(true)}
              className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs h-9 px-4 rounded-xl cursor-pointer gap-1.5"
            >
              <Plus size={14} /> Register First Branch PC
            </Button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {devices.map((dev) => (
              <div
                key={dev.id}
                className={`rounded-2xl border p-4 transition-all flex flex-col justify-between gap-4 ${
                  dev.isOnline
                    ? "bg-white border-emerald-200/90 shadow-xs hover:shadow-md"
                    : "bg-slate-50/70 border-slate-200/80"
                }`}
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h3 className="font-extrabold text-slate-900 text-sm truncate">{dev.name}</h3>
                      </div>
                      <p className="text-[11px] font-semibold text-slate-500 truncate mt-0.5">
                        {dev.branchName || "Unassigned Branch"} • <span className="font-mono">{dev.id}</span>
                      </p>
                    </div>
                    <Badge
                      className={`shrink-0 text-[10px] font-black uppercase border-none flex items-center gap-1 ${
                        dev.isOnline
                          ? "bg-emerald-100 text-emerald-800"
                          : "bg-slate-200/80 text-slate-600"
                      }`}
                    >
                      {dev.isOnline ? <Wifi size={10} /> : <WifiOff size={10} />}
                      {dev.isOnline ? "Online" : "Offline"}
                    </Badge>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5 text-[11px] bg-slate-50 rounded-xl p-2.5 border border-slate-100">
                    <div>
                      <span className="text-slate-400 block text-[10px] font-bold uppercase">Hostname</span>
                      <span className="font-bold text-slate-700 truncate block">{dev.hostname || "—"}</span>
                    </div>
                    <div>
                      <span className="text-slate-400 block text-[10px] font-bold uppercase">Screen</span>
                      <span className="font-mono font-bold text-slate-700">
                        {dev.screenWidth && dev.screenHeight ? `${dev.screenWidth}×${dev.screenHeight}` : "—"}
                      </span>
                    </div>
                    <div className="col-span-2 pt-1 border-t border-slate-200/60 flex items-center justify-between text-slate-500">
                      <span className="flex items-center gap-1 text-[10px] font-semibold">
                        <Clock size={10} /> Last seen: {formatRelativeTime(dev.lastSeenAt)}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    disabled={!dev.isOnline}
                    onClick={() => {
                      setPinTargetDevice(dev);
                      setConnectPin("");
                    }}
                    className={`flex-1 h-9 text-xs font-bold rounded-xl cursor-pointer gap-1.5 ${
                      dev.isOnline
                        ? "bg-indigo-600 hover:bg-indigo-700 text-white shadow-xs"
                        : "bg-slate-200 text-slate-500 cursor-not-allowed"
                    }`}
                  >
                    <Lock size={12} />
                    <span>Connect (PIN)</span>
                  </Button>

                  {canManageDevices && (
                    <>
                      <Button
                        variant="outline"
                        size="icon"
                        onClick={() => handleRotateAndShowSetup(dev)}
                        className="h-9 w-9 rounded-xl border-slate-200 hover:border-indigo-300 hover:text-indigo-700 cursor-pointer"
                        title="Generate / Download Windows or Mac Host Agent"
                      >
                        <Terminal size={14} />
                      </Button>

                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => handleDeleteDevice(dev)}
                        className="h-9 w-9 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                        title="Remove PC"
                      >
                        <Trash2 size={14} />
                      </Button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Audit Log */}
      <div className="bg-white rounded-3xl border border-slate-200/80 p-5 sm:p-6 shadow-xs space-y-4">
        <div className="flex items-center gap-2">
          <ShieldCheck size={18} className="text-emerald-600" />
          <h2 className="text-base font-black text-slate-900">Remote Access Security Audit Log</h2>
        </div>

        {logs.length === 0 ? (
          <p className="text-xs text-slate-400 py-4">No remote access activity recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-[10px] uppercase font-black text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-3 py-2.5">Time</th>
                  <th className="px-3 py-2.5">User</th>
                  <th className="px-3 py-2.5">Action</th>
                  <th className="px-3 py-2.5">Target / Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {logs.slice(0, 12).map((l) => (
                  <tr key={l.id} className="hover:bg-slate-50/70">
                    <td className="px-3 py-2.5 font-mono text-slate-500 whitespace-nowrap">
                      {new Date(l.createdAt).toLocaleString()}
                    </td>
                    <td className="px-3 py-2.5 font-bold text-slate-800">{l.userName}</td>
                    <td className="px-3 py-2.5">
                      <Badge
                        className={`text-[10px] font-bold border-none ${
                          l.action === "pin_failed"
                            ? "bg-rose-100 text-rose-700"
                            : l.action.includes("connect") || l.action.includes("join")
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-slate-100 text-slate-700"
                        }`}
                      >
                        {l.action}
                      </Badge>
                    </td>
                    <td className="px-3 py-2.5 text-slate-600">
                      {l.details?.deviceName || l.entityId}
                      {l.details?.branchName ? ` (${l.details.branchName})` : ""}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Register Branch PC Modal */}
      <Dialog open={registerOpen} onOpenChange={setRegisterOpen}>
        <DialogContent className="max-w-md rounded-2xl">
          <form onSubmit={handleRegisterDevice}>
            <DialogHeader>
              <DialogTitle className="text-lg font-black flex items-center gap-2">
                <Monitor size={18} className="text-indigo-600" />
                Register Branch POS PC
              </DialogTitle>
              <DialogDescription className="text-xs">
                Creates an unattended Windows Host Agent script with a secure Access PIN.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4 py-4">
              <div className="space-y-1.5">
                <Label className="text-xs font-bold">PC Name</Label>
                <Input
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="e.g. 15 Sukhumvit POS-1"
                  className="rounded-xl"
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold">Branch (Optional)</Label>
                <select
                  value={newBranchId}
                  onChange={(e) => setNewBranchId(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm bg-white"
                >
                  <option value="">-- Select Branch --</option>
                  {shopLocations.map((shop) => (
                    <option key={shop.id} value={shop.id}>
                      {shop.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold">Unattended Access PIN (4–8 digits)</Label>
                <Input
                  required
                  type="password"
                  inputMode="numeric"
                  value={newPin}
                  onChange={(e) => setNewPin(e.target.value.replace(/\D/g, "").slice(0, 8))}
                  placeholder="e.g. 246810"
                  className="rounded-xl font-mono tracking-widest"
                />
                <p className="text-[11px] text-slate-500">
                  Admins must enter this PIN every time they connect to this PC.
                </p>
              </div>
            </div>

            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setRegisterOpen(false)} className="rounded-xl cursor-pointer">
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={isRegistering}
                className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl cursor-pointer"
              >
                {isRegistering ? "Registering..." : "Register & Generate Agent"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Windows Agent Setup Modal */}
      <Dialog open={!!setupInfo} onOpenChange={(o) => !o && setSetupInfo(null)}>
        <DialogContent className="max-w-xl rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-lg font-black flex items-center gap-2">
              <CheckCircle2 size={20} className="text-emerald-600" />
              Windows Host Agent Ready — {setupInfo?.deviceName}
            </DialogTitle>
            <DialogDescription className="text-xs">
              Zero installation required. Download both files onto the branch Windows PC into the same folder, then double-click the <code>.bat</code> file.
            </DialogDescription>
          </DialogHeader>

          {setupInfo && (
            <div className="space-y-4 py-2">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <Button
                  type="button"
                  onClick={() => downloadAgentScript(setupInfo.agentScript, setupInfo.deviceName)}
                  className="h-11 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl cursor-pointer gap-1.5"
                >
                  <Download size={14} />
                  Win 1: Agent (.ps1)
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => downloadLauncherBat(setupInfo.deviceName)}
                  className="h-11 border-indigo-200 text-indigo-700 hover:bg-indigo-50 font-bold text-xs rounded-xl cursor-pointer gap-1.5"
                >
                  <Download size={14} />
                  Win 2: Start (.bat)
                </Button>
                {setupInfo.macAgentScript && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => downloadMacAgentCommand(setupInfo.macAgentScript!, setupInfo.deviceName)}
                    className="h-11 border-emerald-200 text-emerald-700 hover:bg-emerald-50 font-bold text-xs rounded-xl cursor-pointer gap-1.5"
                  >
                    <Download size={14} />
                    macOS (.command)
                  </Button>
                )}
              </div>

              <div className="p-3.5 rounded-xl bg-slate-900 text-slate-200 text-xs space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-black uppercase tracking-wider text-indigo-300">
                    One-Time Device Token (Save Safely)
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(setupInfo.deviceToken);
                      toast.success("Device token copied");
                    }}
                    className="text-[11px] font-bold text-indigo-300 hover:text-white flex items-center gap-1 cursor-pointer"
                  >
                    <Copy size={11} /> Copy
                  </button>
                </div>
                <div className="font-mono text-[11px] break-all text-emerald-300">{setupInfo.deviceToken}</div>
              </div>

              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs space-y-1">
                <p className="font-extrabold">Tip: Auto-start with Windows (Unattended)</p>
                <p className="leading-relaxed">
                  Press <code className="px-1 bg-amber-100 rounded font-bold">Win + R</code>, type{" "}
                  <code className="px-1 bg-amber-100 rounded font-bold">shell:startup</code>, and drop a shortcut to the{" "}
                  <code>.bat</code> file inside so this POS PC comes online automatically whenever it boots!
                </p>
              </div>
            </div>
          )}

          <DialogFooter>
            <Button onClick={() => setSetupInfo(null)} className="rounded-xl bg-slate-900 text-white cursor-pointer">
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* QuickSupport Full OS Control Modal (TeamViewer / AnyDesk Style 6-Digit Code) */}
      <Dialog open={!!quickSupportInfo} onOpenChange={(o) => !o && setQuickSupportInfo(null)}>
        <DialogContent className="max-w-xl rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-lg font-black flex items-center gap-2">
              <MousePointerClick size={20} className="text-emerald-600" />
              Share My Computer — Full Mouse &amp; Keyboard Control
            </DialogTitle>
            <DialogDescription className="text-xs">
              Just like TeamViewer / AnyDesk: run the lightweight QuickSupport launcher on your computer and give the 6-digit code below to your colleague so they can control your mouse &amp; keyboard.
            </DialogDescription>
          </DialogHeader>

          {quickSupportInfo && (
            <div className="space-y-4 py-2">
              <div className="p-4 rounded-2xl bg-slate-900 text-white flex items-center justify-between gap-3">
                <div>
                  <div className="text-[10px] font-black uppercase tracking-widest text-emerald-400">
                    Your 6-Digit Full-Control Code
                  </div>
                  <div className="text-3xl font-mono font-black tracking-[0.2em] mt-1">
                    {quickSupportInfo.code.slice(0, 3)}-{quickSupportInfo.code.slice(3)}
                  </div>
                </div>
                <Button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(quickSupportInfo.code);
                    toast.success("6-digit Full-Control Code copied!");
                  }}
                  className="bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs rounded-xl cursor-pointer gap-1.5"
                >
                  <Copy size={14} /> Copy Code
                </Button>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-extrabold text-slate-700">
                  Step 1: Download &amp; Run on This Computer (Zero Installation)
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <Button
                    type="button"
                    onClick={() => downloadAgentScript(quickSupportInfo.windowsScript, `QS_${quickSupportInfo.code}`)}
                    className="h-11 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl cursor-pointer gap-1.5"
                  >
                    <Download size={14} />
                    Win 1: Agent (.ps1)
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => downloadLauncherBat(`QS_${quickSupportInfo.code}`)}
                    className="h-11 border-indigo-200 text-indigo-700 hover:bg-indigo-50 font-bold text-xs rounded-xl cursor-pointer gap-1.5"
                  >
                    <Download size={14} />
                    Win 2: Start (.bat)
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => downloadMacAgentCommand(quickSupportInfo.macScript, `QS_${quickSupportInfo.code}`)}
                    className="h-11 border-emerald-200 text-emerald-700 hover:bg-emerald-50 font-bold text-xs rounded-xl cursor-pointer gap-1.5"
                  >
                    <Download size={14} />
                    macOS (.command)
                  </Button>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-950 text-xs space-y-1">
                <p className="font-extrabold">How it works (TeamViewer / AnyDesk style):</p>
                <p>1. <strong>Windows:</strong> Save both <code>.ps1</code> and <code>.bat</code> in Downloads and double-click the <code>.bat</code> file.</p>
                <p>2. <strong>macOS:</strong> Double-click the <code>.command</code> file (first time: right-click → Open, and allow Screen Recording &amp; Accessibility in System Settings).</p>
                <p>3. Give the 6-digit code to your colleague — they enter it in <strong>Remote Desk → Quick Connect</strong> and immediately gain full mouse &amp; keyboard control!</p>
              </div>
            </div>
          )}

          <DialogFooter>
            <Button onClick={() => setQuickSupportInfo(null)} className="rounded-xl bg-slate-900 text-white cursor-pointer">
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Unattended PIN Connect Modal */}
      <Dialog open={!!pinTargetDevice} onOpenChange={(o) => !o && setPinTargetDevice(null)}>
        <DialogContent className="max-w-sm rounded-2xl">
          <form onSubmit={handleConnectUnattended}>
            <DialogHeader>
              <DialogTitle className="text-base font-black flex items-center gap-2">
                <KeyRound size={18} className="text-indigo-600" />
                Connect to {pinTargetDevice?.name}
              </DialogTitle>
              <DialogDescription className="text-xs">
                Enter the Unattended Access PIN for this branch PC.
              </DialogDescription>
            </DialogHeader>

            <div className="py-4">
              <Input
                autoFocus
                required
                type="password"
                inputMode="numeric"
                value={connectPin}
                onChange={(e) => setConnectPin(e.target.value.replace(/\D/g, "").slice(0, 8))}
                placeholder="Enter PIN"
                className="h-12 text-center font-mono text-lg font-black tracking-[0.3em] rounded-xl"
              />
            </div>

            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setPinTargetDevice(null)} className="rounded-xl cursor-pointer">
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={isConnectingDevice}
                className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl cursor-pointer gap-1.5"
              >
                {isConnectingDevice && <Loader2 size={14} className="animate-spin" />}
                <span>Start Remote Control</span>
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
