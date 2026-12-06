"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import { ProtectedRoute } from "@/components/protected-route";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import {
  Monitor,
  ShieldCheck,
  Copy,
  StopCircle,
  Check,
  X,
  Send,
  Loader2,
  ArrowLeft,
  Radio,
} from "lucide-react";

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
  ],
};

function RemoteHostContent() {
  const [sessionCode, setSessionCode] = useState<string | null>(null);
  const [status, setStatus] = useState<"idle" | "waiting" | "pending_approval" | "connected" | "ended">("idle");
  const [viewerName, setViewerName] = useState<string | null>(null);
  const [annotations, setAnnotations] = useState<Array<{ id: string; x: number; y: number; label?: string }>>([]);
  const [chatMessages, setChatMessages] = useState<Array<{ id: string; sender: "viewer" | "host"; senderName: string; text: string; createdAt: string }>>([]);
  const [chatInput, setChatInput] = useState("");
  const [isStarting, setIsStarting] = useState(false);

  const streamRef = useRef<MediaStream | null>(null);
  const previewVideoRef = useRef<HTMLVideoElement>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const answerSetRef = useRef(false);
  const addedViewerIceCountRef = useRef(0);

  const stopSharing = useCallback(async (notifyServer = true) => {
    const code = sessionCode;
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
    if (previewVideoRef.current) {
      previewVideoRef.current.srcObject = null;
    }
    answerSetRef.current = false;
    addedViewerIceCountRef.current = 0;
    setSessionCode(null);
    setStatus("idle");
    setViewerName(null);
    setAnnotations([]);

    if (notifyServer && code) {
      try {
        await fetch("/api/remote-desk/sessions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "end", code }),
        });
      } catch {}
    }
  }, [sessionCode]);

  useEffect(() => {
    return () => {
      stopSharing(false);
    };
  }, [stopSharing]);

  const startSharing = async () => {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      toast.error("Screen sharing is not supported in this browser. Please use Chrome or Edge on Desktop.");
      return;
    }
    setIsStarting(true);
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 15, max: 30 } },
        audio: false,
      });
      streamRef.current = stream;

      const res = await fetch("/api/remote-desk/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "create_host_session" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to start remote session");

      setSessionCode(data.session.code);
      setStatus("waiting");
      toast.success("Screen share ready! Share the 6-digit code with Admin.");

      // Attach preview
      setTimeout(() => {
        if (previewVideoRef.current) {
          previewVideoRef.current.srcObject = stream;
        }
      }, 50);

      // End session automatically if user clicks browser's native "Stop sharing" button
      const videoTrack = stream.getVideoTracks()[0];
      if (videoTrack) {
        videoTrack.onended = () => {
          stopSharing(true);
        };
      }
    } catch (err: any) {
      if (err?.name !== "NotAllowedError") {
        toast.error(err?.message || "Could not start screen sharing");
      }
    } finally {
      setIsStarting(false);
    }
  };

  const handleDecision = async (approve: boolean) => {
    if (!sessionCode) return;
    try {
      const res = await fetch("/api/remote-desk/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: approve ? "approve" : "deny", code: sessionCode }),
      });
      if (!res.ok) throw new Error("Failed to update session");

      if (!approve) {
        toast.info("Connection request denied");
        await stopSharing(false);
        return;
      }

      setStatus("connected");
      toast.success("Approved! Connecting live screen stream...");

      // Start WebRTC offer
      if (streamRef.current && !pcRef.current) {
        const pc = new RTCPeerConnection(RTC_CONFIG);
        pcRef.current = pc;

        streamRef.current.getTracks().forEach((track) => {
          pc.addTrack(track, streamRef.current!);
        });

        pc.onicecandidate = (event) => {
          if (event.candidate) {
            fetch("/api/remote-desk/sessions", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                action: "ice",
                code: sessionCode,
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
            code: sessionCode,
            offer: { type: offer.type, sdp: offer.sdp },
          }),
        });
      }
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  // Poll session state while sharing
  useEffect(() => {
    if (!sessionCode) return;
    let cancelled = false;

    const poll = async () => {
      if (cancelled) return;
      try {
        const res = await fetch(`/api/remote-desk/sessions?code=${encodeURIComponent(sessionCode)}`, {
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = await res.json();
        if (cancelled) return;

        const sess = data.session;
        if (!sess || sess.status === "ended") {
          toast.info("Remote support session ended");
          stopSharing(false);
          return;
        }

        setStatus(sess.status);
        setViewerName(sess.viewerUserName || null);
        setAnnotations(sess.annotations || []);
        setChatMessages(sess.chatMessages || []);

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

    poll();
    const timer = setInterval(poll, 1200);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [sessionCode, stopSharing]);

  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sessionCode || !chatInput.trim()) return;
    const text = chatInput.trim();
    setChatInput("");
    try {
      const res = await fetch("/api/remote-desk/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "chat", code: sessionCode, text }),
      });
      const data = await res.json();
      if (res.ok && Array.isArray(data.chatMessages)) {
        setChatMessages(data.chatMessages);
      }
    } catch {}
  };

  return (
    <div className="min-h-screen bg-slate-950 text-white p-4 sm:p-8 flex flex-col items-center justify-center">
      <div className="w-full max-w-4xl space-y-6">
        {/* Top Bar */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-indigo-600 flex items-center justify-center shadow-lg shadow-indigo-600/30">
              <Monitor size={20} />
            </div>
            <div>
              <h1 className="text-xl font-black tracking-tight">TLS Remote Support — Screen Share</h1>
              <p className="text-xs text-slate-400">Zero-install live screen sharing with Admin support</p>
            </div>
          </div>

          <a
            href="/admin#remote-desk"
            className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-300 hover:text-white px-3 py-2 rounded-xl bg-slate-900 border border-slate-800"
          >
            <ArrowLeft size={14} /> Back to Admin
          </a>
        </div>

        {/* Idle State */}
        {!sessionCode ? (
          <div className="bg-slate-900 border border-slate-800 rounded-3xl p-8 sm:p-12 text-center space-y-6 shadow-2xl">
            <div className="w-16 h-16 rounded-3xl bg-indigo-500/15 border border-indigo-500/30 text-indigo-400 flex items-center justify-center mx-auto">
              <Radio size={30} />
            </div>
            <div className="space-y-2 max-w-md mx-auto">
              <h2 className="text-2xl font-black">Share Your Screen with Admin</h2>
              <p className="text-sm text-slate-400 leading-relaxed">
                Click below to generate a one-time 6-digit Session Code. Nothing is installed, and you can stop sharing at any second.
              </p>
            </div>
            <Button
              onClick={startSharing}
              disabled={isStarting}
              className="h-12 px-8 rounded-2xl bg-indigo-600 hover:bg-indigo-500 text-white font-black text-sm shadow-lg shadow-indigo-600/30 cursor-pointer gap-2"
            >
              {isStarting ? <Loader2 size={16} className="animate-spin" /> : <Monitor size={16} />}
              <span>Start Screen Share</span>
            </Button>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Session Code & Approval Banner */}
            <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <div>
                  <span className="text-[10px] font-black uppercase tracking-widest text-slate-400 block">
                    Your 6-Digit Session Code
                  </span>
                  <div className="flex items-center gap-2.5 mt-1">
                    <span className="text-3xl font-mono font-black tracking-widest text-indigo-300">
                      {sessionCode.slice(0, 3)}-{sessionCode.slice(3)}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(sessionCode);
                        toast.success("Session code copied");
                      }}
                      className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                      title="Copy code"
                    >
                      <Copy size={15} />
                    </button>
                  </div>
                </div>

                <Badge
                  className={`text-xs font-black uppercase border-none ${
                    status === "connected"
                      ? "bg-emerald-500/20 text-emerald-300"
                      : status === "pending_approval"
                      ? "bg-amber-500/20 text-amber-300 animate-pulse"
                      : "bg-slate-800 text-slate-300"
                  }`}
                >
                  {status === "connected"
                    ? `Connected: ${viewerName || "Admin"}`
                    : status === "pending_approval"
                    ? "Approval Requested"
                    : "Waiting for Admin..."}
                </Badge>
              </div>

              <Button
                onClick={() => stopSharing(true)}
                className="h-10 px-5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs cursor-pointer gap-1.5"
              >
                <StopCircle size={15} /> Stop Sharing
              </Button>
            </div>

            {/* Incoming Approval Security Prompt */}
            {status === "pending_approval" && (
              <div className="bg-amber-500/15 border border-amber-400/50 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <ShieldCheck size={24} className="text-amber-300 shrink-0" />
                  <div>
                    <h3 className="font-black text-amber-100 text-sm">
                      {viewerName || "An Admin"} is requesting to view your screen
                    </h3>
                    <p className="text-xs text-amber-200/80">
                      Only click Allow if you requested support from this person.
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Button
                    onClick={() => handleDecision(false)}
                    variant="outline"
                    className="h-9 px-4 rounded-xl border-rose-400/50 text-rose-200 hover:bg-rose-600/30 font-bold text-xs cursor-pointer gap-1"
                  >
                    <X size={14} /> Deny
                  </Button>
                  <Button
                    onClick={() => handleDecision(true)}
                    className="h-9 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs cursor-pointer gap-1"
                  >
                    <Check size={14} /> Allow Screen View
                  </Button>
                </div>
              </div>
            )}

            {/* Local Preview + Admin Pointer Overlay + Chat */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <div className="lg:col-span-2 bg-black rounded-2xl border border-slate-800 overflow-hidden relative aspect-video flex items-center justify-center">
                <video
                  ref={previewVideoRef}
                  autoPlay
                  muted
                  playsInline
                  className="w-full h-full object-contain"
                />
                {annotations.map((a) => (
                  <div
                    key={a.id}
                    style={{ left: `${a.x * 100}%`, top: `${a.y * 100}%` }}
                    className="absolute -translate-x-1/2 -translate-y-1/2 pointer-events-none"
                  >
                    <span className="block w-8 h-8 rounded-full border-4 border-rose-500 bg-rose-500/30 animate-ping" />
                    {a.label && (
                      <span className="mt-1 px-2 py-0.5 rounded bg-rose-600 text-white text-[10px] font-black shadow">
                        {a.label}
                      </span>
                    )}
                  </div>
                ))}
              </div>

              <div className="bg-slate-900 border border-slate-800 rounded-2xl flex flex-col h-72 lg:h-auto">
                <div className="px-4 py-3 border-b border-slate-800 text-xs font-black uppercase tracking-wider text-slate-300">
                  Support Chat
                </div>
                <div className="flex-1 overflow-y-auto p-3 space-y-2">
                  {chatMessages.length === 0 ? (
                    <p className="text-xs text-slate-500 text-center py-6">Messages with Admin appear here.</p>
                  ) : (
                    chatMessages.map((m) => (
                      <div
                        key={m.id}
                        className={`p-2.5 rounded-xl text-xs ${
                          m.sender === "host"
                            ? "bg-indigo-600/30 border border-indigo-500/40 ml-4"
                            : "bg-slate-800 border border-slate-700 mr-4"
                        }`}
                      >
                        <div className="text-[10px] font-bold text-slate-400">{m.senderName}</div>
                        <div>{m.text}</div>
                      </div>
                    ))
                  )}
                </div>
                <form onSubmit={handleSendChat} className="p-2.5 border-t border-slate-800 flex gap-2">
                  <Input
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    placeholder="Reply to Admin..."
                    className="h-9 text-xs bg-slate-800 border-slate-700 text-white rounded-xl"
                  />
                  <Button type="submit" size="sm" className="h-9 px-3 bg-indigo-600 hover:bg-indigo-500 rounded-xl cursor-pointer">
                    <Send size={13} />
                  </Button>
                </form>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function RemoteHostPage() {
  return (
    <ProtectedRoute>
      <RemoteHostContent />
    </ProtectedRoute>
  );
}
