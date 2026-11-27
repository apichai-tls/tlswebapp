"use client";

import { Suspense, useState, useEffect, useCallback } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { motion } from "framer-motion";
import { useAuth } from "@/providers/auth-provider";
import { Logo } from "@/components/logo";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Mail,
  Lock,
  ArrowRight,
  ArrowLeft,
  Loader2,
  Clock,
  Sparkles,
  Eye,
  EyeOff,
  ShieldCheck,
  Send,
  KeyRound,
  RefreshCw,
  ExternalLink,
  CheckCircle2,
  Copy,
} from "lucide-react";
import { toast } from "sonner";

const REMEMBER_CRED_KEY = "tls_remembered_cred_v2";
const REMEMBER_CRED_MASK = "ThatLaundryShop_RememberMe_2026_Mask";

function encodeRememberedPassword(plain: string): string {
  try {
    const bytes = new TextEncoder().encode(plain);
    const mask = new TextEncoder().encode(REMEMBER_CRED_MASK);
    const out = new Uint8Array(bytes.length);
    for (let i = 0; i < bytes.length; i++) {
      out[i] = bytes[i] ^ mask[i % mask.length];
    }
    let bin = "";
    for (let i = 0; i < out.length; i++) {
      bin += String.fromCharCode(out[i]);
    }
    return btoa(bin);
  } catch {
    return "";
  }
}

function decodeRememberedPassword(encoded: string): string {
  try {
    const bin = atob(encoded);
    const mask = new TextEncoder().encode(REMEMBER_CRED_MASK);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i) ^ mask[i % mask.length];
    }
    return new TextDecoder().decode(out);
  } catch {
    return "";
  }
}

type AuthView = "credentials" | "two_factor" | "link_telegram" | "forgot_password";

function LoginForm() {
  const [view, setView] = useState<AuthView>("credentials");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // 2FA OTP state
  const [otpState, setOtpState] = useState<{
    challengeId: string;
    maskedTelegram: string;
    expiresAt: string;
    trustDeviceDays: number;
  } | null>(null);
  const [otpCode, setOtpCode] = useState("");
  const [trustDevice, setTrustDevice] = useState(true);
  const [resendCooldown, setResendCooldown] = useState(0);

  // 1-Click Telegram Binding state
  const [linkState, setLinkState] = useState<{
    challengeId: string;
    deepLinkUrl: string;
    botUsername: string;
    expiresAt: string;
  } | null>(null);
  const [isCheckingLink, setIsCheckingLink] = useState(false);

  // Forgot Password via Telegram state
  const [forgotStep, setForgotStep] = useState<"email" | "reset">("email");
  const [forgotEmail, setForgotEmail] = useState("");
  const [forgotChallenge, setForgotChallenge] = useState<{
    challengeId: string;
    maskedTelegram: string;
    expiresAt: string;
  } | null>(null);
  const [forgotOtp, setForgotOtp] = useState("");
  const [forgotNewPassword, setForgotNewPassword] = useState("");
  const [forgotConfirmPassword, setForgotConfirmPassword] = useState("");
  const [showForgotPwd, setShowForgotPwd] = useState(false);

  const { user, isLoading, login, finalizeLoginSession } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const logoutReason = searchParams.get("reason");

  const persistRememberedCredentials = useCallback(
    (emailVal: string, pwdVal: string, shouldRemember: boolean) => {
      try {
        localStorage.removeItem("rememberedPassword");
        if (shouldRemember) {
          localStorage.setItem("rememberedEmail", emailVal.trim());
          const encoded = encodeRememberedPassword(pwdVal);
          if (encoded) {
            localStorage.setItem(REMEMBER_CRED_KEY, encoded);
          }
        } else {
          localStorage.removeItem("rememberedEmail");
          localStorage.removeItem(REMEMBER_CRED_KEY);
        }
      } catch {}
    },
    []
  );

  const redirectAuthenticatedUser = useCallback(
    (targetUser: { role: string }) => {
      const rawRedirect = searchParams.get("redirect");
      const safeRedirect =
        rawRedirect &&
        rawRedirect.startsWith("/") &&
        !rawRedirect.startsWith("//") &&
        !rawRedirect.startsWith("/\\")
          ? rawRedirect
          : null;

      if (safeRedirect) {
        window.location.href = safeRedirect;
      } else {
        import("@capacitor/core")
          .then(({ Capacitor }) => {
            if (Capacitor.isNativePlatform() && targetUser.role !== "rider") {
              const preferredApkRoute =
                typeof window !== "undefined"
                  ? localStorage.getItem("tls_apk_default_route") || "/billing"
                  : "/billing";
              router.push(preferredApkRoute);
            } else {
              window.location.href = targetUser.role === "rider" ? "/rider" : "/admin";
            }
          })
          .catch(() => {
            window.location.href = targetUser.role === "rider" ? "/rider" : "/admin";
          });
      }
    },
    [router, searchParams]
  );

  useEffect(() => {
    try {
      const savedEmail = localStorage.getItem("rememberedEmail");
      const savedEncPwd = localStorage.getItem(REMEMBER_CRED_KEY);
      const legacyPlainPwd = localStorage.getItem("rememberedPassword");

      if (savedEmail) {
        setEmail(savedEmail);
        setRememberMe(true);
      }

      if (savedEncPwd) {
        const decoded = decodeRememberedPassword(savedEncPwd);
        if (decoded) {
          setPassword(decoded);
          setRememberMe(true);
        }
      } else if (legacyPlainPwd) {
        setPassword(legacyPlainPwd);
        setRememberMe(true);
        const enc = encodeRememberedPassword(legacyPlainPwd);
        if (enc) localStorage.setItem(REMEMBER_CRED_KEY, enc);
        localStorage.removeItem("rememberedPassword");
      }
    } catch {}
  }, []);

  // Automatically redirect if user already has an active remembered session
  useEffect(() => {
    if (!isLoading && user && !logoutReason) {
      redirectAuthenticatedUser(user);
    }
  }, [isLoading, user, logoutReason, redirectAuthenticatedUser]);

  // Resend cooldown timer
  useEffect(() => {
    if (resendCooldown <= 0) return;
    const t = setTimeout(() => setResendCooldown((v) => Math.max(0, v - 1)), 1000);
    return () => clearTimeout(t);
  }, [resendCooldown]);

  const checkTelegramLinkStatus = useCallback(
    async (manual = false) => {
      if (!linkState?.challengeId) return;
      if (manual) setIsCheckingLink(true);
      try {
        const res = await fetch("/api/auth/telegram-2fa", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "check_link",
            challengeId: linkState.challengeId,
          }),
        });
        const data = await res.json();
        if (!res.ok || !data?.success) {
          if (manual) toast.error(data?.error || "ตรวจสอบสถานะการผูก Telegram ไม่สำเร็จ");
          return;
        }
        if (data.linked && data.challengeId) {
          setOtpState({
            challengeId: data.challengeId,
            maskedTelegram: data.maskedTelegram || "Telegram",
            expiresAt: data.expiresAt,
            trustDeviceDays: Number(data.trustDeviceDays ?? 30),
          });
          setOtpCode("");
          setResendCooldown(60);
          setView("two_factor");
          toast.success("ผูกบัญชี Telegram สำเร็จ! กรุณากรอกรหัส OTP 6 หลักที่ส่งไปในแชท");
        } else if (manual) {
          toast.info("ยังไม่พบการกด Start ใน Telegram กรุณากดปุ่ม Start ในแชทกับบอทอีกครั้ง");
        }
      } catch {
        if (manual) toast.error("ไม่สามารถตรวจสอบสถานะการเชื่อมต่อ Telegram ได้");
      } finally {
        if (manual) setIsCheckingLink(false);
      }
    },
    [linkState]
  );

  // Auto-poll Telegram link status every 2.5s while on link_telegram screen
  useEffect(() => {
    if (view !== "link_telegram" || !linkState?.challengeId) return;
    const interval = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      checkTelegramLinkStatus(false);
    }, 2500);
    return () => clearInterval(interval);
  }, [view, linkState?.challengeId, checkTelegramLinkStatus]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) {
      toast.error("Please enter an email address");
      return;
    }
    if (!password.trim()) {
      toast.error("Please enter a password");
      return;
    }

    setIsSubmitting(true);

    try {
      const result = await login(email.trim(), password, rememberMe);

      if (result.status === "otp_required") {
        setOtpState({
          challengeId: result.challengeId,
          maskedTelegram: result.maskedTelegram,
          expiresAt: result.expiresAt,
          trustDeviceDays: result.trustDeviceDays,
        });
        setOtpCode("");
        setResendCooldown(60);
        setView("two_factor");
        setIsSubmitting(false);
        toast.info(`ส่งรหัส OTP 6 หลักไปยัง ${result.maskedTelegram} แล้ว`);
        return;
      }

      if (result.status === "link_required") {
        setLinkState({
          challengeId: result.challengeId,
          deepLinkUrl: result.deepLinkUrl,
          botUsername: result.botUsername,
          expiresAt: result.expiresAt,
        });
        setView("link_telegram");
        setIsSubmitting(false);
        return;
      }

      persistRememberedCredentials(email, password, rememberMe);
      toast.success(`Welcome back, ${result.user.role}!`);
      redirectAuthenticatedUser(result.user);
    } catch (error: any) {
      toast.error(error.message || "Login failed. Please try again.");
      setIsSubmitting(false);
    }
  };

  const handleVerifyTwoFactor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!otpState?.challengeId) return;
    const cleanOtp = otpCode.replace(/\D/g, "");
    if (cleanOtp.length !== 6) {
      toast.error("กรุณากรอกรหัส OTP 6 หลัก");
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch("/api/auth/telegram-2fa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "verify_2fa",
          challengeId: otpState.challengeId,
          code: cleanOtp,
          trustDevice,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success || !data?.user) {
        toast.error(data?.error || "รหัส OTP ไม่ถูกต้อง");
        setIsSubmitting(false);
        return;
      }

      persistRememberedCredentials(email, password, rememberMe);
      const loggedInUser = await finalizeLoginSession(data.user, rememberMe);
      toast.success(`ยืนยันตัวตนสำเร็จ! Welcome back, ${loggedInUser.role}`);
      redirectAuthenticatedUser(loggedInUser);
    } catch {
      toast.error("เกิดข้อผิดพลาดในการยืนยัน OTP");
      setIsSubmitting(false);
    }
  };

  const handleResendOtp = async () => {
    if (!otpState?.challengeId || resendCooldown > 0) return;
    setIsSubmitting(true);
    try {
      const res = await fetch("/api/auth/telegram-2fa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "resend_2fa",
          challengeId: otpState.challengeId,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        toast.error(data?.error || "ไม่สามารถส่งรหัส OTP ใหม่ได้");
      } else {
        setOtpState((prev) =>
          prev
            ? {
                ...prev,
                challengeId: data.challengeId,
                maskedTelegram: data.maskedTelegram || prev.maskedTelegram,
                expiresAt: data.expiresAt,
              }
            : null
        );
        setResendCooldown(60);
        toast.success("ส่งรหัส OTP ใหม่ไปยัง Telegram แล้ว");
      }
    } catch {
      toast.error("ไม่สามารถส่งรหัส OTP ใหม่ได้");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleForgotRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!forgotEmail.trim()) {
      toast.error("กรุณากรอกอีเมลของบัญชี");
      return;
    }
    setIsSubmitting(true);
    try {
      const res = await fetch("/api/auth/telegram-2fa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "forgot_request",
          email: forgotEmail.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        toast.error(data?.error || "ไม่สามารถส่ง OTP รีเซ็ตรหัสผ่านได้");
        setIsSubmitting(false);
        return;
      }
      setForgotChallenge({
        challengeId: data.challengeId,
        maskedTelegram: data.maskedTelegram,
        expiresAt: data.expiresAt,
      });
      setForgotOtp("");
      setForgotNewPassword("");
      setForgotConfirmPassword("");
      setForgotStep("reset");
      toast.success(`ส่งรหัส OTP รีเซ็ตรหัสผ่านไปยัง ${data.maskedTelegram} แล้ว`);
    } catch {
      toast.error("ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleForgotResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!forgotChallenge?.challengeId) return;
    const cleanOtp = forgotOtp.replace(/\D/g, "");
    if (cleanOtp.length !== 6) {
      toast.error("กรุณากรอกรหัส OTP 6 หลัก");
      return;
    }
    if (forgotNewPassword.length < 6) {
      toast.error("รหัสผ่านใหม่ต้องมีอย่างน้อย 6 ตัวอักษร");
      return;
    }
    if (forgotNewPassword !== forgotConfirmPassword) {
      toast.error("รหัสผ่านใหม่ทั้งสองช่องไม่ตรงกัน");
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch("/api/auth/telegram-2fa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "forgot_verify_reset",
          challengeId: forgotChallenge.challengeId,
          code: cleanOtp,
          newPassword: forgotNewPassword,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        toast.error(data?.error || "ไม่สามารถรีเซ็ตรหัสผ่านได้");
        setIsSubmitting(false);
        return;
      }

      try {
        localStorage.removeItem(REMEMBER_CRED_KEY);
        localStorage.removeItem("rememberedPassword");
      } catch {}
      setEmail(forgotEmail.trim());
      setPassword("");
      setView("credentials");
      setForgotStep("email");
      setForgotChallenge(null);
      toast.success("ตั้งรหัสผ่านใหม่สำเร็จแล้ว! กรุณาเข้าสู่ระบบด้วยรหัสผ่านใหม่");
    } catch {
      toast.error("เกิดข้อผิดพลาดในการรีเซ็ตรหัสผ่าน");
    } finally {
      setIsSubmitting(false);
    }
  };

  if (view === "two_factor" && otpState) {
    return (
      <form onSubmit={handleVerifyTwoFactor} className="space-y-5">
        <div className="p-4 rounded-2xl bg-sky-50 border border-sky-200/80 flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-sky-600 text-white flex items-center justify-center shrink-0">
            <ShieldCheck size={20} />
          </div>
          <div className="text-xs space-y-1">
            <p className="font-bold text-slate-900 text-sm">ยืนยันตัวตน 2 ชั้น (Telegram 2FA)</p>
            <p className="text-slate-600 leading-relaxed">
              ระบบได้ส่งรหัส OTP 6 หลักไปยัง{" "}
              <span className="font-bold text-sky-700">{otpState.maskedTelegram}</span> แล้ว
              (หมดอายุใน 5 นาที)
            </p>
          </div>
        </div>

        <div className="space-y-2">
          <Label htmlFor="otpCode" className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            รหัส OTP 6 หลัก (Telegram)
          </Label>
          <Input
            id="otpCode"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            placeholder="000000"
            value={otpCode}
            onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
            autoFocus
            className="h-14 text-center text-2xl font-black tracking-[0.45em] bg-slate-50 border-slate-200 focus:bg-white rounded-xl"
          />
        </div>

        {otpState.trustDeviceDays > 0 && (
          <label className="flex items-center gap-2.5 text-xs sm:text-sm font-medium text-slate-600 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={trustDevice}
              onChange={(e) => setTrustDevice(e.target.checked)}
              className="w-4 h-4 rounded border-slate-300 text-indigo-600 accent-indigo-600 cursor-pointer"
            />
            <span>จำอุปกรณ์นี้ไม่ต้องขอ OTP อีก {otpState.trustDeviceDays} วัน</span>
          </label>
        )}

        <Button
          type="submit"
          disabled={isSubmitting || otpCode.length !== 6}
          className="w-full h-12 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-semibold shadow-sm shadow-indigo-600/20 text-base cursor-pointer"
        >
          {isSubmitting ? <Loader2 className="animate-spin" size={20} /> : "ยืนยันและเข้าสู่ระบบ"}
        </Button>

        <div className="flex items-center justify-between pt-1 text-xs">
          <button
            type="button"
            onClick={() => {
              setView("credentials");
              setOtpState(null);
              setOtpCode("");
            }}
            className="text-slate-500 hover:text-slate-800 font-semibold flex items-center gap-1 cursor-pointer"
          >
            <ArrowLeft size={14} /> กลับไปหน้า Sign In
          </button>
          <button
            type="button"
            onClick={handleResendOtp}
            disabled={resendCooldown > 0 || isSubmitting}
            className="text-indigo-600 hover:text-indigo-700 disabled:text-slate-400 font-bold cursor-pointer"
          >
            {resendCooldown > 0 ? `ขอรหัสใหม่ใน ${resendCooldown}s` : "ส่งรหัส OTP อีกครั้ง"}
          </button>
        </div>
      </form>
    );
  }

  if (view === "link_telegram" && linkState) {
    const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=180x180&data=${encodeURIComponent(
      linkState.deepLinkUrl
    )}`;
    const startToken = linkState.deepLinkUrl.split("start=")[1] || "";
    const nativeTgUrl = `tg://resolve?domain=${encodeURIComponent(
      linkState.botUsername
    )}&start=${encodeURIComponent(startToken)}`;

    const handleCopyTelegramLink = async () => {
      try {
        await navigator.clipboard.writeText(linkState.deepLinkUrl);
        toast.success("คัดลอกลิงก์ผูก Telegram แล้ว นำไปเปิดในแอป/เบราว์เซอร์ได้เลย");
      } catch {
        toast.error("ไม่สามารถคัดลอกลิงก์ได้");
      }
    };

    return (
      <div className="space-y-5">
        <div className="p-4 rounded-2xl bg-sky-50 border border-sky-200/80 space-y-1.5">
          <div className="flex items-center gap-2 text-sky-900 font-bold text-sm">
            <Send size={16} className="text-sky-600" />
            <span>ผูกบัญชี Telegram เพื่อใช้งาน 2FA</span>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            บัญชีของคุณยังไม่ได้เชื่อมต่อ Telegram กรุณากดปุ่มด้านล่างหรือสแกน QR Code จากนั้นกดปุ่ม{" "}
            <span className="font-bold text-slate-900">Start</span> ในแอป Telegram
          </p>
        </div>

        <div className="flex flex-col items-center gap-3 p-4 rounded-2xl bg-slate-50 border border-slate-200/80">
          <img
            src={qrUrl}
            alt="Telegram Link QR"
            width={160}
            height={160}
            className="rounded-xl border border-slate-200 bg-white p-1.5 shadow-2xs"
          />
          <a
            href={nativeTgUrl}
            className="w-full h-11 bg-[#229ED9] hover:bg-[#1b8cc2] text-white rounded-xl font-bold text-sm flex items-center justify-center gap-2 shadow-sm transition-colors"
          >
            <Send size={16} />
            <span>เปิดแอป Telegram โดยตรง (@{linkState.botUsername})</span>
          </a>

          <div className="grid grid-cols-2 gap-2 w-full">
            <a
              href={linkState.deepLinkUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="h-9 px-3 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 transition-colors"
            >
              <ExternalLink size={13} />
              <span>เปิดผ่านเว็บ t.me</span>
            </a>
            <Button
              type="button"
              variant="outline"
              onClick={handleCopyTelegramLink}
              className="h-9 px-3 bg-white hover:bg-slate-100 border-slate-200 text-slate-700 rounded-xl font-bold text-xs gap-1.5 cursor-pointer"
            >
              <Copy size={13} />
              <span>คัดลอกลิงก์</span>
            </Button>
          </div>
        </div>

        <div className="flex items-center justify-center gap-2 text-xs font-semibold text-slate-500">
          <Loader2 size={14} className="animate-spin text-sky-600" />
          <span>กำลังรอการกด Start ใน Telegram อัตโนมัติ...</span>
        </div>

        <div className="flex items-center justify-between pt-1">
          <button
            type="button"
            onClick={() => {
              setView("credentials");
              setLinkState(null);
            }}
            className="text-xs text-slate-500 hover:text-slate-800 font-semibold flex items-center gap-1 cursor-pointer"
          >
            <ArrowLeft size={14} /> กลับไปหน้า Sign In
          </button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => checkTelegramLinkStatus(true)}
            disabled={isCheckingLink}
            className="text-xs font-bold gap-1.5 cursor-pointer"
          >
            <RefreshCw size={13} className={isCheckingLink ? "animate-spin" : ""} />
            <span>ตรวจสอบอีกครั้ง</span>
          </Button>
        </div>
      </div>
    );
  }

  if (view === "forgot_password") {
    return (
      <div className="space-y-5">
        <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200/80 flex items-start gap-2.5">
          <KeyRound size={18} className="text-amber-600 shrink-0 mt-0.5" />
          <div className="text-xs space-y-0.5">
            <p className="font-bold text-amber-950">รีเซ็ตรหัสผ่านผ่าน Telegram OTP</p>
            <p className="text-amber-800">
              {forgotStep === "email"
                ? "กรอกอีเมลของบัญชี ระบบจะส่งรหัส OTP 6 หลักไปยัง Telegram ที่ผูกไว้"
                : `กรอกรหัส OTP ที่ส่งไปยัง ${forgotChallenge?.maskedTelegram || "Telegram"} และตั้งรหัสผ่านใหม่`}
            </p>
          </div>
        </div>

        {forgotStep === "email" ? (
          <form onSubmit={handleForgotRequest} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="forgotEmail" className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Email Address
              </Label>
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
                <Input
                  id="forgotEmail"
                  type="email"
                  placeholder="staff@tls.com"
                  value={forgotEmail}
                  onChange={(e) => setForgotEmail(e.target.value)}
                  className="pl-10 h-12 bg-slate-50 border-transparent focus:bg-white focus:border-slate-300 rounded-xl shadow-sm text-base"
                  autoFocus
                />
              </div>
            </div>

            <Button
              type="submit"
              disabled={isSubmitting}
              className="w-full h-12 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-semibold text-base cursor-pointer"
            >
              {isSubmitting ? <Loader2 className="animate-spin" size={20} /> : "ส่งรหัส OTP ไปยัง Telegram"}
            </Button>
          </form>
        ) : (
          <form onSubmit={handleForgotResetSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="forgotOtp" className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                รหัส OTP 6 หลัก
              </Label>
              <Input
                id="forgotOtp"
                type="text"
                inputMode="numeric"
                maxLength={6}
                placeholder="000000"
                value={forgotOtp}
                onChange={(e) => setForgotOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
                className="h-12 text-center text-xl font-black tracking-[0.4em] bg-slate-50 rounded-xl"
                autoFocus
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="forgotNewPwd" className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                รหัสผ่านใหม่ (อย่างน้อย 6 ตัวอักษร)
              </Label>
              <div className="relative">
                <Lock className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={17} />
                <Input
                  id="forgotNewPwd"
                  type={showForgotPwd ? "text" : "password"}
                  placeholder="••••••••"
                  value={forgotNewPassword}
                  onChange={(e) => setForgotNewPassword(e.target.value)}
                  className="pl-10 pr-10 h-11 bg-slate-50 rounded-xl text-sm"
                />
                <button
                  type="button"
                  onClick={() => setShowForgotPwd((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  tabIndex={-1}
                >
                  {showForgotPwd ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="forgotConfirmPwd" className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                ยืนยันรหัสผ่านใหม่
              </Label>
              <div className="relative">
                <CheckCircle2 className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={17} />
                <Input
                  id="forgotConfirmPwd"
                  type={showForgotPwd ? "text" : "password"}
                  placeholder="••••••••"
                  value={forgotConfirmPassword}
                  onChange={(e) => setForgotConfirmPassword(e.target.value)}
                  className="pl-10 h-11 bg-slate-50 rounded-xl text-sm"
                />
              </div>
            </div>

            <Button
              type="submit"
              disabled={isSubmitting}
              className="w-full h-12 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-semibold text-base cursor-pointer"
            >
              {isSubmitting ? <Loader2 className="animate-spin" size={20} /> : "บันทึกรหัสผ่านใหม่"}
            </Button>
          </form>
        )}

        <button
          type="button"
          onClick={() => {
            setView("credentials");
            setForgotStep("email");
            setForgotChallenge(null);
          }}
          className="text-xs text-slate-500 hover:text-slate-800 font-semibold flex items-center gap-1 cursor-pointer"
        >
          <ArrowLeft size={14} /> กลับไปหน้า Sign In
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={handleLogin} className="space-y-6">
      {logoutReason === "timeout" && (
        <div className="flex items-start gap-3 p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-medium">
          <Clock size={18} className="text-amber-600 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <p className="font-bold text-amber-950">เซสชันหมดอายุ (Session Timed Out)</p>
            <p className="text-amber-800">ไม่มีการเคลื่อนไหวเกินเวลาที่กำหนด กรุณาเข้าสู่ระบบใหม่อีกครั้ง</p>
          </div>
        </div>
      )}

      {logoutReason === "new_deploy" && (
        <div className="flex items-start gap-3 p-3.5 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-900 text-xs font-medium">
          <Sparkles size={18} className="text-indigo-600 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <p className="font-bold text-indigo-950">อัปเดตระบบเวอร์ชันใหม่ (System Updated)</p>
            <p className="text-indigo-800">ระบบมีการอัปเดตเวอร์ชันใหม่ กรุณาเข้าสู่ระบบใหม่อีกครั้งเพื่อใช้งานเวอร์ชันล่าสุด</p>
          </div>
        </div>
      )}

      <div className="space-y-2">
        <Label htmlFor="email" className="text-xs font-semibold uppercase tracking-wider text-slate-500">
          Email Address
        </Label>
        <div className="relative">
          <Mail className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
          <Input
            id="email"
            type="email"
            placeholder="admin@tls.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="pl-10 h-12 bg-slate-50 border-transparent focus:bg-white focus:border-slate-300 focus:ring-4 focus:ring-slate-100 transition-all rounded-xl shadow-sm text-base"
            autoComplete="email"
            autoFocus
          />
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <Label htmlFor="password" className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Password
          </Label>
          <button
            type="button"
            onClick={() => {
              setForgotEmail(email.trim());
              setForgotStep("email");
              setForgotChallenge(null);
              setView("forgot_password");
            }}
            className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 cursor-pointer"
          >
            ลืมรหัสผ่าน?
          </button>
        </div>
        <div className="relative">
          <Lock className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
          <Input
            id="password"
            type={showPassword ? "text" : "password"}
            placeholder="••••••••"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            className="pl-10 pr-10 h-12 bg-slate-50 border-transparent focus:bg-white focus:border-slate-300 focus:ring-4 focus:ring-slate-100 transition-all rounded-xl shadow-sm text-base"
          />
          <button
            type="button"
            onClick={() => setShowPassword((v) => !v)}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
            tabIndex={-1}
            aria-label={showPassword ? "Hide password" : "Show password"}
          >
            {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
          </button>
        </div>
      </div>

      <div className="flex items-center gap-2 mt-2">
        <input
          type="checkbox"
          id="rememberMe"
          checked={rememberMe}
          onChange={(e) => {
            const checked = e.target.checked;
            setRememberMe(checked);
            if (!checked) {
              localStorage.removeItem("rememberedEmail");
              localStorage.removeItem(REMEMBER_CRED_KEY);
              localStorage.removeItem("rememberedPassword");
            }
          }}
          className="w-4 h-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900 accent-slate-900 cursor-pointer"
        />
        <Label htmlFor="rememberMe" className="text-sm font-medium text-slate-600 cursor-pointer select-none">
          Remember Me
        </Label>
      </div>

      <Button
        type="submit"
        disabled={isSubmitting}
        className="w-full h-12 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-semibold shadow-sm shadow-indigo-600/20 transition-all group border-none text-base mt-4 cursor-pointer"
      >
        {isSubmitting ? (
          <Loader2 className="animate-spin" size={20} />
        ) : (
          <>
            Sign In
            <ArrowRight className="ml-2 group-hover:translate-x-1 transition-transform opacity-80" size={18} />
          </>
        )}
      </Button>
    </form>
  );
}

export default function LoginPage() {
  return (
    <div className="min-h-screen relative flex items-center justify-center bg-slate-50 px-4 py-12 font-sans selection:bg-indigo-100 selection:text-indigo-900 overflow-hidden">
      <div className="pointer-events-none absolute -top-40 left-1/2 -translate-x-1/2 w-[720px] h-[420px] rounded-full bg-gradient-to-tr from-indigo-200/40 via-sky-100/30 to-transparent blur-3xl" />
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
        className="relative z-10 w-full max-w-md rounded-3xl border border-slate-200/80 bg-white/95 backdrop-blur-xl px-8 py-10 shadow-xl shadow-slate-900/5"
      >
        <div className="flex justify-center mb-8">
          <Logo className="h-24" />
        </div>

        <div className="text-center mb-8 space-y-1.5">
          <h1 className="text-2xl font-black tracking-tight text-slate-900">Sign in to your account</h1>
          <p className="text-xs sm:text-sm font-medium text-slate-500">
            Welcome back to That Laundry Shop Workspace
          </p>
        </div>

        <Suspense fallback={<div className="flex justify-center py-8"><Loader2 className="animate-spin text-slate-400" size={24} /></div>}>
          <LoginForm />
        </Suspense>

        <div className="mt-8 pt-6 border-t border-slate-100 text-center">
          <p className="text-xs font-medium text-slate-400">
            &copy; {new Date().getFullYear()} That Laundry Shop.
          </p>
        </div>
      </motion.div>
    </div>
  );
}
