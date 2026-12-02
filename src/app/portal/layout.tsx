"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  CustomerAuthProvider,
  useCustomerAuth,
} from "@/providers/customer-auth-provider";
import {
  Home,
  Package,
  CalendarPlus,
  Wallet,
  User,
  Sparkles,
  Globe,
  MessageCircle,
  LogOut,
  Smartphone,
  Tablet,
  Monitor,
  RotateCcw,
  Wifi,
  BatteryCharging,
  Signal,
  Lock,
  Eye,
  EyeOff,
  CheckCircle2,
  PhoneCall,
  Download,
  X,
} from "lucide-react";

type DevicePreset = "iphone" | "max" | "ipad_portrait" | "ipad_landscape";

function PortalShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const {
    customer,
    lang,
    setLang,
    logout,
    isLoading,
    portalEnabled,
    portalAllowed,
    isStaffPreview,
    enableStaffPreview,
    disableStaffPreview,
  } = useCustomerAuth();
  const isLoginPage = pathname?.startsWith("/portal/login");

  const [mounted, setMounted] = useState(false);
  const [isInsideIframe, setIsInsideIframe] = useState(false);
  const [isMobileScreen, setIsMobileScreen] = useState(false);
  const [simulatorMode, setSimulatorMode] = useState<boolean>(true);
  const [devicePreset, setDevicePreset] = useState<DevicePreset>("iphone");
  const [iframePath, setIframePath] = useState<string>(pathname || "/portal");
  const [iframeKey, setIframeKey] = useState<number>(0);
  const [clockStr, setClockStr] = useState<string>("09:41");
  const [deferredInstallPrompt, setDeferredInstallPrompt] = useState<any>(null);
  const [showInstallModal, setShowInstallModal] = useState(false);

  useEffect(() => {
    setMounted(true);
    const inFrame = typeof window !== "undefined" && window.self !== window.top;
    setIsInsideIframe(inFrame);

    // Point manifest link to customer mobile app manifest when on /portal
    if (typeof document !== "undefined") {
      let manifestLink = document.querySelector(
        'link[rel="manifest"]'
      ) as HTMLLinkElement | null;
      if (!manifestLink) {
        manifestLink = document.createElement("link");
        manifestLink.rel = "manifest";
        document.head.appendChild(manifestLink);
      }
      manifestLink.href = "/manifest-customer.json";
    }

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredInstallPrompt(e);
    };
    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);

    const checkScreen = () => {
      setIsMobileScreen(window.innerWidth < 768);
    };
    checkScreen();
    window.addEventListener("resize", checkScreen);

    try {
      const savedSim = localStorage.getItem("tls_portal_sim_mode");
      if (savedSim !== null) {
        setSimulatorMode(savedSim === "true");
      }
    } catch {}

    const updateClock = () => {
      const now = new Date();
      setClockStr(
        now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false })
      );
    };
    updateClock();
    const timer = setInterval(updateClock, 30000);

    return () => {
      window.removeEventListener("resize", checkScreen);
      window.removeEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
      clearInterval(timer);
    };
  }, []);

  const handleInstallClick = async () => {
    if (deferredInstallPrompt) {
      deferredInstallPrompt.prompt();
      try {
        await deferredInstallPrompt.userChoice;
      } catch {}
      setDeferredInstallPrompt(null);
    } else {
      setShowInstallModal(true);
    }
  };

  // Notify parent frame when navigating inside the iframe
  useEffect(() => {
    if (isInsideIframe && pathname && typeof window !== "undefined") {
      try {
        window.parent.postMessage(
          { type: "TLS_PORTAL_PATH_CHANGE", pathname },
          window.location.origin
        );
      } catch {}
    }
  }, [isInsideIframe, pathname]);

  // Listen to path changes from inside the simulator iframe
  useEffect(() => {
    if (isInsideIframe || typeof window === "undefined") return;
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (event.data?.type === "TLS_PORTAL_PATH_CHANGE" && event.data?.pathname) {
        setIframePath(event.data.pathname);
        if (window.location.pathname !== event.data.pathname) {
          window.history.replaceState(null, "", event.data.pathname);
        }
      }
    };
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [isInsideIframe]);

  const toggleSimulatorMode = (nextVal: boolean) => {
    setSimulatorMode(nextVal);
    try {
      localStorage.setItem("tls_portal_sim_mode", String(nextVal));
    } catch {}
    if (!nextVal && iframePath && iframePath !== pathname) {
      router.replace(iframePath);
    } else if (nextVal && pathname) {
      setIframePath(pathname);
    }
  };

  useEffect(() => {
    if (!isLoading && !portalAllowed && typeof window !== "undefined") {
      if (window.top && window.top !== window.self) {
        window.top.location.href = "/login";
      } else {
        window.location.replace("/login");
      }
    }
  }, [isLoading, portalAllowed]);

  // Do not render any Customer Portal UI or Simulator frame while checking access or when disabled (redirects to /login)
  if (isLoading || !portalAllowed) {
    return <div className="min-h-screen bg-slate-50" />;
  }

  // Render Mobile / iPad App Simulator Frame when on Desktop & Simulator Mode is ON & not already inside the iframe
  if (mounted && !isInsideIframe && !isMobileScreen && simulatorMode) {
    const isIpad = devicePreset === "ipad_portrait" || devicePreset === "ipad_landscape";
    const frameWidth =
      devicePreset === "iphone"
        ? 393
        : devicePreset === "max"
        ? 430
        : devicePreset === "ipad_portrait"
        ? 744
        : 1024;
    const frameHeight =
      devicePreset === "iphone"
        ? 844
        : devicePreset === "max"
        ? 900
        : devicePreset === "ipad_portrait"
        ? 1024
        : 740;

    return (
      <div className="min-h-screen bg-gradient-to-br from-[#131728] via-[#222945] to-[#1a2037] flex flex-col items-center justify-between p-3 sm:p-5 select-none">
        {/* Top Simulator Control Bar */}
        <div className="w-full max-w-5xl bg-[#181d33]/95 backdrop-blur-md border border-white/10 rounded-2xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 shadow-2xl">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#222945] border border-white/15 flex items-center justify-center text-amber-300 shadow-inner">
              {isIpad ? <Tablet className="w-4 h-4" /> : <Smartphone className="w-4 h-4" />}
            </div>
            <div>
              <div className="text-xs font-extrabold text-white tracking-tight flex items-center gap-2">
                <span>{isIpad ? "Customer iPad App Simulator" : "Customer Mobile App Simulator"}</span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${
                    portalEnabled
                      ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                      : "bg-amber-500/20 text-amber-300 border border-amber-500/30"
                  }`}
                >
                  {portalEnabled ? "Public Live" : "Public Closed (Preview)"}
                </span>
              </div>
              <div className="text-[11px] text-slate-400 font-mono">
                {iframePath}
              </div>
            </div>
          </div>

          {/* Device Size Presets */}
          <div className="flex flex-wrap items-center gap-1.5 bg-black/30 p-1 rounded-xl border border-white/5">
            <button
              type="button"
              onClick={() => setDevicePreset("iphone")}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
                devicePreset === "iphone"
                  ? "bg-[#222945] text-white ring-1 ring-amber-400/50 shadow-xs"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              <Smartphone className="w-3.5 h-3.5" />
              <span>iPhone (393px)</span>
            </button>
            <button
              type="button"
              onClick={() => setDevicePreset("max")}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
                devicePreset === "max"
                  ? "bg-[#222945] text-white ring-1 ring-amber-400/50 shadow-xs"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              <Smartphone className="w-3.5 h-3.5" />
              <span>Pro Max (430px)</span>
            </button>
            <button
              type="button"
              onClick={() => setDevicePreset("ipad_portrait")}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
                devicePreset === "ipad_portrait"
                  ? "bg-[#222945] text-white ring-1 ring-amber-400/50 shadow-xs"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              <Tablet className="w-3.5 h-3.5" />
              <span>iPad Portrait (744px)</span>
            </button>
            <button
              type="button"
              onClick={() => setDevicePreset("ipad_landscape")}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
                devicePreset === "ipad_landscape"
                  ? "bg-[#222945] text-white ring-1 ring-amber-400/50 shadow-xs"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              <Tablet className="w-3.5 h-3.5 rotate-90" />
              <span>iPad Landscape (1024px)</span>
            </button>
            <button
              type="button"
              onClick={() => setIframeKey((k) => k + 1)}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10"
              title="Reload Device Frame"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Switch to Full Web View */}
          <button
            type="button"
            onClick={() => toggleSimulatorMode(false)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold border border-white/15 transition-colors"
          >
            <Monitor className="w-3.5 h-3.5 text-amber-300" />
            <span>Full Web View</span>
          </button>
        </div>

        {/* Realistic Phone / iPad Bezel */}
        <div className="my-auto py-3 flex items-center justify-center w-full overflow-x-auto">
          <div
            className={`relative ${
              isIpad ? "rounded-[38px] p-3.5" : "rounded-[52px] p-3"
            } bg-slate-900 shadow-[0_25px_70px_-15px_rgba(0,0,0,0.75)] border-[3px] border-slate-700/80 ring-1 ring-white/10 transition-all duration-200`}
            style={{
              width: `min(${frameWidth + 28}px, calc(100vw - 24px))`,
              height: `min(${frameHeight + 28}px, calc(100vh - 96px))`,
            }}
          >
            {/* Side Hardware Buttons */}
            {!isIpad && (
              <>
                <div className="absolute -left-[5px] top-28 w-[3px] h-8 bg-slate-700 rounded-l-md" />
                <div className="absolute -left-[5px] top-40 w-[3px] h-14 bg-slate-700 rounded-l-md" />
                <div className="absolute -left-[5px] top-56 w-[3px] h-14 bg-slate-700 rounded-l-md" />
                <div className="absolute -right-[5px] top-44 w-[3px] h-20 bg-slate-700 rounded-r-md" />
              </>
            )}

            {/* Inner Screen */}
            <div
              className={`w-full h-full ${
                isIpad ? "rounded-[26px]" : "rounded-[40px]"
              } bg-white overflow-hidden flex flex-col relative`}
            >
              {/* iOS / iPadOS Status Bar */}
              <div
                className={`${
                  isIpad ? "h-8 px-5" : "h-11 px-6"
                } bg-[#222945] text-white flex items-center justify-between shrink-0 border-b border-white/10 select-none z-20`}
              >
                <div className="flex items-center gap-2 w-28">
                  <span className="text-xs font-extrabold text-white tracking-tight">
                    {clockStr}
                  </span>
                  {isIpad && (
                    <span className="text-[10px] font-semibold text-white/60">
                      iPadOS
                    </span>
                  )}
                </div>

                {isIpad ? (
                  <div className="w-2.5 h-2.5 rounded-full bg-black/50 ring-2 ring-white/20" />
                ) : (
                  <div className="w-24 h-6 rounded-full bg-black flex items-center justify-end pr-2.5 ring-1 ring-white/10">
                    <div className="w-2.5 h-2.5 rounded-full bg-[#222945] ring-1 ring-slate-700" />
                  </div>
                )}

                <div className="flex items-center justify-end gap-1.5 text-white w-28">
                  {isIpad && <span className="text-[10px] font-bold">100%</span>}
                  <Signal className="w-3.5 h-3.5" />
                  <Wifi className="w-3.5 h-3.5" />
                  <BatteryCharging className="w-4 h-4 text-emerald-400" />
                </div>
              </div>

              {/* Actual Viewport Iframe */}
              <iframe
                key={iframeKey}
                src={iframePath}
                title="Customer App Preview"
                className="w-full flex-1 border-0 bg-slate-50"
              />

              {/* Bottom Home Indicator Bar */}
              <div className="h-5 bg-white flex items-center justify-center shrink-0">
                <div
                  className={`${
                    isIpad ? "w-44" : "w-32"
                  } h-1 rounded-full bg-slate-900/80`}
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const navItems = [
    {
      href: "/portal",
      labelEn: "Home",
      labelTh: "หน้าหลัก",
      icon: Home,
      exact: true,
    },
    {
      href: "/portal/orders",
      labelEn: "Orders",
      labelTh: "รายการซัก",
      icon: Package,
      exact: false,
    },
    {
      href: "/portal/book",
      labelEn: "Book Pickup",
      labelTh: "นัดรับผ้า",
      icon: CalendarPlus,
      exact: false,
      highlight: true,
    },
    {
      href: "/portal/wallet",
      labelEn: "Wallet",
      labelTh: "กระเป๋าเงิน",
      icon: Wallet,
      exact: false,
    },
    {
      href: "/portal/profile",
      labelEn: "Profile",
      labelTh: "โปรไฟล์",
      icon: User,
      exact: false,
    },
  ];

  const isActive = (href: string, exact?: boolean) => {
    if (!pathname) return false;
    if (exact) return pathname === href;
    return pathname === href || pathname.startsWith(href + "/");
  };

  const staffPreviewBanner = !portalEnabled && isStaffPreview && (
    <div className="bg-amber-950 text-amber-100 border-b border-amber-800/80 px-3 py-1.5 text-[11px] flex items-center justify-between gap-2 z-50">
      <div className="flex items-center gap-1.5 font-semibold truncate">
        <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
        <span className="truncate">
          {lang === "en"
            ? "Staff Preview Mode (Closed to public — Enable in Admin Settings)"
            : "โหมดทดสอบสำหรับทีมงาน (ยังไม่เปิดให้ลูกค้าทั่วไปใช้งาน)"}
        </span>
      </div>
      <button
        type="button"
        onClick={disableStaffPreview}
        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-800/80 hover:bg-amber-700 text-amber-100 font-bold text-[10px] shrink-0 transition-colors cursor-pointer"
        title="ออกจากโหมดทดสอบและดีดกลับไปหน้า /login"
      >
        <EyeOff className="w-3 h-3" />
        <span>{lang === "en" ? "Exit Preview (/login)" : "ออกจากโหมดทดสอบ (/login)"}</span>
      </button>
    </div>
  );

  if (isLoginPage) {
    return (
      <div className="min-h-screen bg-slate-50 relative flex flex-col">
        {staffPreviewBanner}
        {mounted && !isInsideIframe && !isMobileScreen && (
          <div className="fixed bottom-4 right-4 z-50">
            <button
              type="button"
              onClick={() => toggleSimulatorMode(true)}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-slate-900 hover:bg-slate-800 text-white text-xs font-extrabold shadow-xl border border-slate-700 transition-all"
            >
              <Smartphone className="w-4 h-4 text-sky-400" />
              <span>Mobile App Simulator</span>
            </button>
          </div>
        )}
        <div className="flex-1">{children}</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#f4f6fa] flex flex-col pb-24 md:pb-8">
      {staffPreviewBanner}
      {/* Top Navigation Header in Company Brand Color #222945 */}
      <header className="sticky top-0 z-40 bg-[#222945] text-white border-b border-white/10 shadow-md">
        <div className="max-w-5xl mx-auto px-4 h-16 flex items-center justify-between gap-3">
          {/* Brand Logo */}
          <Link href="/portal" className="flex items-center gap-2.5 group">
            {customer?.brand === "noname_laundry" ? (
              <div className="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center text-amber-300 shadow-sm group-hover:scale-105 transition-transform">
                <Sparkles className="w-5 h-5" />
              </div>
            ) : (
              <div className="w-10 h-10 rounded-xl bg-white p-1 flex items-center justify-center shadow-sm group-hover:scale-105 transition-transform">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/logo.png"
                  alt="That Laundry Shop"
                  className="h-8 w-auto object-contain"
                />
              </div>
            )}
            <div>
              <div className="font-extrabold text-white tracking-tight leading-none text-sm sm:text-base">
                {customer?.brand === "noname_laundry"
                  ? "Noname Laundry"
                  : "That Laundry Shop"}
              </div>
              <div className="text-[10px] text-amber-300/90 font-semibold uppercase tracking-wider mt-0.5">
                {lang === "en" ? "Laundry Concierge" : "บริการซักรีดระดับพรีเมียม"}
              </div>
            </div>
          </Link>

          {/* Desktop Center Navigation */}
          <nav className="hidden md:flex items-center gap-1 bg-black/25 p-1 rounded-xl border border-white/10">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = isActive(item.href, item.exact);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-bold transition-all ${
                    active
                      ? "bg-white text-[#222945] shadow-xs"
                      : "text-slate-300 hover:text-white hover:bg-white/10"
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span>{lang === "en" ? item.labelEn : item.labelTh}</span>
                </Link>
              );
            })}
          </nav>

          {/* Right Actions: Simulator Button + Install App + Language Switcher + WhatsApp Support + Logout */}
          <div className="flex items-center gap-1.5 sm:gap-2">
            {mounted && !isInsideIframe && !isMobileScreen && (
              <button
                type="button"
                onClick={() => toggleSimulatorMode(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-bold border border-white/15 transition-colors"
                title="Open Mobile App Simulator"
              >
                <Smartphone className="w-3.5 h-3.5 text-amber-300" />
                <span>Mobile View</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleInstallClick}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white border border-white/15 text-xs font-bold transition-colors"
              title="Install Mobile App"
            >
              <Download className="w-3.5 h-3.5 text-amber-300" />
              <span className="hidden sm:inline">
                {lang === "en" ? "Get App" : "ติดตั้งแอป"}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setLang(lang === "en" ? "th" : "en")}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-white/15 bg-white/10 hover:bg-white/20 text-xs font-bold text-white transition-colors"
              title="Switch Language"
            >
              <Globe className="w-3.5 h-3.5 text-amber-300" />
              <span>{lang === "en" ? "EN" : "TH"}</span>
            </button>

            <a
              href="https://wa.me/66614122245"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-400/30 text-xs font-bold transition-colors"
              title="WhatsApp Concierge Support"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">WhatsApp</span>
            </a>

            {customer && (
              <button
                type="button"
                onClick={logout}
                className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-300 hover:text-rose-300 hover:bg-rose-500/20 transition-colors"
                title={lang === "en" ? "Sign out" : "ออกจากระบบ"}
              >
                <LogOut className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-5xl w-full mx-auto px-4 py-5">
        {isLoading && !customer ? (
          <div className="flex flex-col items-center justify-center py-24 gap-3">
            <div className="w-10 h-10 rounded-full border-3 border-[#222945] border-t-transparent animate-spin" />
            <p className="text-sm text-slate-500 font-medium">
              {lang === "en" ? "Loading your laundry portal..." : "กำลังโหลดข้อมูลของคุณ..."}
            </p>
          </div>
        ) : (
          children
        )}
      </main>

      {/* Mobile Bottom Navigation Bar */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200/90 px-2 py-1.5 safe-area-inset-bottom shadow-[0_-8px_30px_rgba(34,41,69,0.08)]">
        <div className="grid grid-cols-5 gap-1 max-w-md mx-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = isActive(item.href, item.exact);
            if (item.highlight) {
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className="flex flex-col items-center justify-center -mt-5"
                >
                  <div
                    className={`w-12 h-12 rounded-2xl flex items-center justify-center shadow-lg transition-transform active:scale-95 ${
                      active
                        ? "bg-[#222945] text-amber-300 ring-4 ring-[#222945]/15"
                        : "bg-[#222945] text-white shadow-[#222945]/30"
                    }`}
                  >
                    <Icon className="w-5 h-5" />
                  </div>
                  <span
                    className={`text-[10px] font-extrabold mt-1 ${
                      active ? "text-[#222945]" : "text-slate-600"
                    }`}
                  >
                    {lang === "en" ? "Pickup" : "นัดรับผ้า"}
                  </span>
                </Link>
              );
            }

            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex flex-col items-center justify-center py-1 rounded-xl transition-colors ${
                  active ? "text-[#222945]" : "text-slate-400 hover:text-slate-600"
                }`}
              >
                <Icon className={`w-5 h-5 ${active ? "stroke-[2.5px]" : ""}`} />
                <span className={`text-[10px] mt-0.5 ${active ? "font-extrabold" : "font-semibold"}`}>
                  {lang === "en" ? item.labelEn : item.labelTh}
                </span>
              </Link>
            );
          })}
        </div>
      </nav>

      {/* Install Mobile App Modal (PWA / iOS / Android APK) */}
      {showInstallModal && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setShowInstallModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-sky-50 text-sky-600 flex items-center justify-center">
                  <Smartphone className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-extrabold text-slate-900 text-base">
                    {lang === "en"
                      ? "Install That Laundry Shop App"
                      : "ติดตั้งแอป That Laundry Shop"}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {lang === "en"
                      ? "Add to your iPhone or Android home screen"
                      : "เพิ่มไอคอนแอปไว้บนหน้าจอมือถือของคุณ"}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowInstallModal(false)}
                className="p-1.5 rounded-xl text-slate-400 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs text-slate-700">
              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-1">
                <div className="font-extrabold text-slate-900">
                  🍎 iPhone / iPad (Safari)
                </div>
                <p className="text-slate-600">
                  {lang === "en"
                    ? "Tap the Share icon at the bottom of Safari, then select 'Add to Home Screen'."
                    : "กดปุ่มแชร์ (Share) ด้านล่างของ Safari แล้วเลือก 'เพิ่มไปยังหน้าจอโฮม (Add to Home Screen)'"}
                </p>
              </div>

              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-1">
                <div className="font-extrabold text-slate-900">
                  🤖 Android (Chrome / Native App)
                </div>
                <p className="text-slate-600">
                  {lang === "en"
                    ? "Tap the 3-dot browser menu and select 'Install App' or 'Add to Home Screen'."
                    : "กดเมนูจุด 3 จุดมุมขวาบนของ Chrome แล้วเลือก 'ติดตั้งแอป (Install App)'"}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowInstallModal(false)}
              className="w-full py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold"
            >
              {lang === "en" ? "Got It" : "เข้าใจแล้ว"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function PortalLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <CustomerAuthProvider>
      <PortalShell>{children}</PortalShell>
    </CustomerAuthProvider>
  );
}
