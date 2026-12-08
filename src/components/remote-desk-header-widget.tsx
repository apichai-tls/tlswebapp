"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import {
  Monitor,
  Copy,
  RefreshCw,
  ShieldCheck,
  Check,
  X,
  StopCircle,
  MessageSquare,
  Send,
  Loader2,
} from "lucide-react";

const STORAGE_KEY = "tls_remote_desk_host_code_v1";

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
  ],
};

interface ChatMsg {
  id: string;
  sender: "viewer" | "host";
  senderName: string;
  text: string;
  createdAt: string;
}

export function RemoteDeskHeaderWidget({
  userName,
  branchName,
}: {
  userName?: string | null;
  branchName?: string | null;
}) {
  const [code, setCode] = useState<string | null>(null);
  const [status, setStatus] = useState<"waiting" | "pending_approval" | "connected" | "ended">("waiting");
  const [viewerName, setViewerName] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [isApproving, setIsApproving] = useState(false);
  const [chatMessages, setChatMessages] = useState<ChatMsg[]>([]);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatInput, setChatInput] = useState("");
  const [annotations, setAnnotations] = useState<Array<{ id: string; x: number; y: number; label?: string }>>([]);

  const streamRef = useRef<MediaStream | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const answerSetRef = useRef(false);
  const addedViewerIceCountRef = useRef(0);
  const mountedRef = useRef(true);
  const isCreatingRef = useRef(false);
  const isApprovingRef = useRef(false);

  const cleanupMedia = useCallback(() => {
    if (pcRef.current) {
      try {
        pcRef.current.close();
      } catch {}
      pcRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    answerSetRef.current = false;
    addedViewerIceCountRef.current = 0;
  }, []);

  const createFreshCode = useCallback(async (silent = true) => {
    if (isCreatingRef.current) return;
    isCreatingRef.current = true;
    setIsCreating(true);
    try {
      const res = await fetch("/api/remote-desk/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create_host_session",
          deviceName: userName ? `${userName}'s Screen` : "Staff Screen",
          branchName: branchName || null,
        }),
      });
      if (!res.ok) return;
      const data = await res.json();
      const newCode = data?.session?.code;
      if (newCode && mountedRef.current) {
        setCode(newCode);
        setStatus("waiting");
        setViewerName(null);
        setChatMessages([]);
        setAnnotations([]);
        try {
          sessionStorage.setItem(STORAGE_KEY, newCode);
        } catch {}
        if (!silent) {
          toast.success(`New Remote Code: ${newCode.slice(0, 3)}-${newCode.slice(3)}`);
        }
      }
    } catch {
      // ignore transient startup network errors
    } finally {
      isCreatingRef.current = false;
      if (mountedRef.current) setIsCreating(false);
    }
  }, [userName, branchName]);

  // Initialize or restore 6-digit code on mount
  useEffect(() => {
    mountedRef.current = true;
    const init = async () => {
      let saved: string | null = null;
      try {
        saved = sessionStorage.getItem(STORAGE_KEY);
      } catch {}

      if (saved && /^\d{6}$/.test(saved)) {
        try {
          const check = await fetch(`/api/remote-desk/sessions?code=${encodeURIComponent(saved)}`, {
            cache: "no-store",
          });
          if (check.ok) {
            const data = await check.json();
            if (data?.session && data.session.status !== "ended") {
              if (mountedRef.current) {
                setCode(saved);
                setStatus(data.session.status);
                setViewerName(data.session.viewerUserName || null);
              }
              return;
            }
          }
        } catch {}
      }

      await createFreshCode(true);
    };
    init();

    return () => {
      mountedRef.current = false;
      cleanupMedia();
    };
  }, [createFreshCode, cleanupMedia]);

  const stopSharing = useCallback(async (regenerate = true) => {
    const activeCode = code;
    cleanupMedia();
    setStatus("waiting");
    setViewerName(null);
    setChatOpen(false);
    setAnnotations([]);

    if (activeCode) {
      try {
        await fetch("/api/remote-desk/sessions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "end", code: activeCode }),
        });
      } catch {}
    }
    if (regenerate) {
      await createFreshCode(true);
    }
  }, [code, cleanupMedia, createFreshCode]);

  const handleAllow = async () => {
    if (!code) return;
    if (!navigator.mediaDevices?.getDisplayMedia) {
      toast.error("Screen sharing requires Desktop Chrome or Edge.");
      return;
    }

    isApprovingRef.current = true;
    setIsApproving(true);
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 15, max: 30 } },
        audio: false,
      });
      streamRef.current = stream;

      const videoTrack = stream.getVideoTracks()[0];
      if (videoTrack) {
        videoTrack.onended = () => {
          stopSharing(true);
        };
      }

      const approveRes = await fetch("/api/remote-desk/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "approve", code }),
      });
      if (!approveRes.ok) throw new Error("Failed to approve session");

      const pc = new RTCPeerConnection(RTC_CONFIG);
      pcRef.current = pc;
      stream.getTracks().forEach((track) => pc.addTrack(track, stream));

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          fetch("/api/remote-desk/sessions", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "ice",
              code,
              role: "host",
              candidate: event.candidate.toJSON(),
            }),
          }).catch(() => {});
        }
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      await fetch("/api/remote-desk/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "offer",
          code,
          offer: { type: offer.type, sdp: offer.sdp },
        }),
      });

      setStatus("connected");
      toast.success(`Now sharing screen with ${viewerName || "Admin"}`);
    } catch (err: any) {
      cleanupMedia();
      if (err?.name !== "NotAllowedError") {
        toast.error(err?.message || "Could not start screen sharing");
      } else {
        toast.info("Screen share cancelled");
      }
    } finally {
      isApprovingRef.current = false;
      setIsApproving(false);
    }
  };

  const handleDeny = async () => {
    if (!code) return;
    try {
      await fetch("/api/remote-desk/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "deny", code }),
      });
    } catch {}
    toast.info("Remote access request denied");
    await createFreshCode(true);
  };

  // Poll for incoming connection requests & WebRTC answer/ICE
  useEffect(() => {
    if (!code) return;
    let cancelled = false;

    const poll = async () => {
      if (cancelled || document.visibilityState === "hidden" || isApprovingRef.current) return;
      try {
        const res = await fetch(`/api/remote-desk/sessions?code=${encodeURIComponent(code)}`, {
          cache: "no-store",
        });
        if (res.status === 404) {
          if (status === "connected") {
            toast.info("Admin disconnected from remote session");
          }
          cleanupMedia();
          await createFreshCode(true);
          return;
        }
        if (!res.ok) return;
        const data = await res.json();
        if (cancelled) return;

        const sess = data?.session;
        if (!sess || sess.status === "ended") {
          if (status === "connected") {
            toast.info("Admin disconnected from remote session");
          }
          cleanupMedia();
          await createFreshCode(true);
          return;
        }

        setStatus(sess.status);
        setViewerName(sess.viewerUserName || null);
        setChatMessages(sess.chatMessages || []);
        setAnnotations(sess.annotations || []);

        if (pcRef.current && sess.answer && !answerSetRef.current) {
          answerSetRef.current = true;
          await pcRef.current.setRemoteDescription(new RTCSessionDescription(sess.answer));
        }

        if (pcRef.current && Array.isArray(sess.viewerCandidates)) {
          const fresh = sess.viewerCandidates.slice(addedViewerIceCountRef.current);
          for (const cand of fresh) {
            try {
              await pcRef.current.addIceCandidate(new RTCIceCandidate(cand));
            } catch {}
          }
          addedViewerIceCountRef.current = sess.viewerCandidates.length;
        }
      } catch {}
    };

    const intervalMs = status === "waiting" ? 15000 : 1500;
    const timer = setInterval(poll, intervalMs);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [code, status, cleanupMedia, createFreshCode]);

  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code || !chatInput.trim()) return;
    const text = chatInput.trim();
    setChatInput("");
    try {
      const res = await fetch("/api/remote-desk/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "chat", code, text }),
      });
      const data = await res.json();
      if (res.ok && Array.isArray(data.chatMessages)) {
        setChatMessages(data.chatMessages);
      }
    } catch {}
  };

  const formattedCode = code ? `${code.slice(0, 3)}-${code.slice(3)}` : "---";

  return (
    <>
      {/* Top Header Pill — visible on every staff screen */}
      <div
        className={`flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded-full text-[11px] font-bold border shadow-2xs transition-all ${
          status === "connected"
            ? "bg-emerald-50 text-emerald-800 border-emerald-300"
            : status === "pending_approval"
            ? "bg-amber-50 text-amber-800 border-amber-300 animate-pulse"
            : "bg-indigo-50/80 text-indigo-800 border-indigo-200/80 hover:border-indigo-300"
        }`}
        title="Your personal 6-digit Remote Support Code — share with Admin so they can view your screen"
      >
        <Monitor size={12} className={status === "connected" ? "text-emerald-600" : "text-indigo-600"} />
        <span className="hidden md:inline text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
          Remote ID:
        </span>
        <button
          type="button"
          onClick={async () => {
            if (!code) return;
            try {
              if (navigator.clipboard?.writeText) {
                await navigator.clipboard.writeText(code);
              } else {
                const ta = document.createElement("textarea");
                ta.value = code;
                ta.style.position = "fixed";
                ta.style.opacity = "0";
                document.body.appendChild(ta);
                ta.select();
                document.execCommand("copy");
                document.body.removeChild(ta);
              }
              toast.success(`Remote Code ${formattedCode} copied`);
            } catch {
              try {
                const ta = document.createElement("textarea");
                ta.value = code;
                ta.style.position = "fixed";
                ta.style.opacity = "0";
                document.body.appendChild(ta);
                ta.select();
                document.execCommand("copy");
                document.body.removeChild(ta);
                toast.success(`Remote Code ${formattedCode} copied`);
              } catch {
                toast.error(`Remote Code: ${formattedCode}`);
              }
            }
          }}
          className="font-mono font-black tracking-wider text-xs text-indigo-950 hover:text-indigo-600 flex items-center gap-1 cursor-pointer"
        >
          <span>{formattedCode}</span>
          <Copy size={11} className="text-indigo-400" />
        </button>

        {status === "connected" ? (
          <button
            type="button"
            onClick={() => stopSharing(true)}
            className="ml-0.5 px-2 py-0.5 rounded-full bg-rose-600 hover:bg-rose-700 text-white text-[10px] font-black cursor-pointer flex items-center gap-1"
            title="Stop Screen Sharing"
          >
            <StopCircle size={10} />
            Stop
          </button>
        ) : (
          <button
            type="button"
            disabled={isCreating}
            onClick={() => createFreshCode(false)}
            className="p-1 rounded-full hover:bg-indigo-100 text-indigo-500 hover:text-indigo-700 cursor-pointer"
            title="Generate a new 6-digit Remote Code"
          >
            <RefreshCw size={11} className={isCreating ? "animate-spin" : ""} />
          </button>
        )}
      </div>

      {/* Global Incoming Remote Request Popup */}
      {status === "pending_approval" && (
        <div className="fixed inset-0 z-[100] bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl max-w-md w-full p-6 space-y-5">
            <div className="flex items-start gap-3.5">
              <div className="w-12 h-12 rounded-2xl bg-indigo-100 text-indigo-700 flex items-center justify-center shrink-0">
                <ShieldCheck size={24} />
              </div>
              <div>
                <h3 className="text-lg font-black text-slate-900">Remote Support Request</h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  <strong className="text-slate-900">{viewerName || "An Admin"}</strong> entered your Remote ID (
                  <span className="font-mono font-bold text-indigo-700">{formattedCode}</span>) and is requesting to view your screen.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={handleDeny}
                className="h-10 px-4 rounded-xl border-rose-200 text-rose-600 hover:bg-rose-50 font-bold text-xs cursor-pointer gap-1.5"
              >
                <X size={14} />
                Deny
              </Button>
              <Button
                type="button"
                disabled={isApproving}
                onClick={handleAllow}
                className="h-10 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs cursor-pointer gap-1.5 shadow-sm"
              >
                {isApproving ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                Allow &amp; Share Screen
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Floating Live Support Bar + Chat while connected */}
      {status === "connected" && (
        <div className="fixed bottom-4 right-4 z-[95] flex flex-col items-end gap-2">
          {chatOpen && (
            <div className="w-80 bg-slate-900 text-white rounded-2xl border border-slate-700 shadow-2xl overflow-hidden flex flex-col h-72">
              <div className="px-3.5 py-2.5 bg-slate-800 border-b border-slate-700 flex items-center justify-between text-xs font-black">
                <span>Support Chat ({viewerName || "Admin"})</span>
                <button
                  type="button"
                  onClick={() => setChatOpen(false)}
                  className="text-slate-400 hover:text-white cursor-pointer"
                >
                  <X size={14} />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto p-3 space-y-2">
                {chatMessages.length === 0 ? (
                  <p className="text-[11px] text-slate-400 text-center py-6">Messages with Admin appear here.</p>
                ) : (
                  chatMessages.map((m) => (
                    <div
                      key={m.id}
                      className={`p-2 rounded-xl text-xs ${
                        m.sender === "host"
                          ? "bg-indigo-600/40 border border-indigo-500/40 ml-4"
                          : "bg-slate-800 border border-slate-700 mr-4"
                      }`}
                    >
                      <div className="text-[10px] font-bold text-slate-400">{m.senderName}</div>
                      <div>{m.text}</div>
                    </div>
                  ))
                )}
              </div>
              <form onSubmit={handleSendChat} className="p-2 border-t border-slate-800 flex gap-1.5">
                <Input
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder="Reply..."
                  className="h-8 text-xs bg-slate-800 border-slate-700 text-white rounded-lg"
                />
                <Button type="submit" size="sm" className="h-8 px-2.5 bg-indigo-600 hover:bg-indigo-500 rounded-lg cursor-pointer">
                  <Send size={12} />
                </Button>
              </form>
            </div>
          )}

          <div className="flex items-center gap-2 px-3.5 py-2 rounded-2xl bg-slate-900/95 text-white border border-emerald-500/50 shadow-2xl backdrop-blur-md">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
            <span className="text-xs font-bold">
              Sharing with <strong className="text-emerald-300">{viewerName || "Admin"}</strong>
            </span>
            <button
              type="button"
              onClick={() => setChatOpen((v) => !v)}
              className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
            >
              <MessageSquare size={12} />
              Chat
              {chatMessages.length > 0 && (
                <span className="px-1.5 rounded-full bg-indigo-500 text-[10px]">{chatMessages.length}</span>
              )}
            </button>
            <button
              type="button"
              onClick={() => stopSharing(true)}
              className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-[11px] font-black flex items-center gap-1 cursor-pointer"
            >
              <StopCircle size={12} />
              Stop
            </button>
          </div>
        </div>
      )}

      {/* Admin Laser Pointer Annotations on Screen */}
      {status === "connected" && annotations.length > 0 && (
        <div className="fixed inset-0 z-[90] pointer-events-none">
          {annotations.map((a) => (
            <div
              key={a.id}
              style={{ left: `${a.x * 100}%`, top: `${a.y * 100}%` }}
              className="absolute -translate-x-1/2 -translate-y-1/2"
            >
              <span className="block w-8 h-8 rounded-full border-4 border-rose-500 bg-rose-500/25 animate-ping" />
              {a.label && (
                <span className="mt-1 px-2 py-0.5 rounded bg-rose-600 text-white text-[10px] font-black shadow">
                  {a.label}
                </span>
              )}
            </div>
          ))}
        </div>
      )}
    </>
  );
}
