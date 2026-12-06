import Link from "next/link";
import { Logo } from "@/components/logo";
import {
  LayoutDashboard,
  Smartphone,
  ArrowRight,
  Shirt,
  Users,
  Truck,
} from "lucide-react";

export default function Home() {
  return (
    <main className="relative flex min-h-screen flex-col items-center justify-between overflow-hidden bg-slate-50 px-4 py-8 sm:px-6 sm:py-12">
      {/* Subtle ambient background accents */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden"
      >
        <div
          className="absolute inset-0 opacity-[0.45]"
          style={{
            backgroundImage:
              "radial-gradient(#cbd5e1 1px, transparent 1px)",
            backgroundSize: "24px 24px",
          }}
        />
        <div className="absolute -top-32 left-1/2 h-[420px] w-[720px] -translate-x-1/2 rounded-full bg-gradient-to-b from-blue-100/80 via-sky-100/50 to-transparent blur-3xl" />
        <div className="absolute -bottom-32 right-0 h-[320px] w-[420px] rounded-full bg-indigo-100/50 blur-3xl" />
      </div>

      {/* Top status bar */}
      <div className="relative z-10 flex w-full max-w-4xl items-center justify-center">
        <div className="inline-flex items-center gap-2 rounded-full border border-slate-200/80 bg-white/80 px-3.5 py-1.5 text-xs font-medium text-slate-600 shadow-xs backdrop-blur-sm">
          <span className="relative flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
          </span>
          Operations Portal
        </div>
      </div>

      {/* Center Content */}
      <div className="relative z-10 my-auto flex w-full max-w-3xl flex-col items-center py-8 text-center">
        {/* Brand Logo */}
        <div className="mb-5 flex items-center justify-center">
          <Logo className="h-32 sm:h-36" />
        </div>

        {/* Heading & Copy */}
        <h1 className="text-3xl font-extrabold tracking-tight text-slate-900 sm:text-5xl text-balance">
          Laundry Management System
        </h1>
        <p className="mt-3.5 max-w-xl text-base leading-relaxed text-slate-600 sm:text-lg text-balance">
          Manage laundry orders, customer CRM, POS billing, and rider
          deliveries — all in one unified workspace.
        </p>

        {/* Portal Navigation Cards */}
        <div className="mt-9 grid w-full max-w-2xl grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-5">
          {/* Admin Dashboard Card */}
          <Link
            href="/admin"
            className="group relative flex flex-col justify-between rounded-2xl border border-slate-200/90 bg-white/95 p-6 text-left shadow-sm backdrop-blur-sm transition-all duration-200 hover:-translate-y-1 hover:border-blue-300 hover:shadow-xl hover:shadow-slate-900/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
          >
            <div>
              <div className="flex items-center justify-between">
                <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-slate-900 text-white shadow-sm transition-transform duration-200 group-hover:scale-105">
                  <LayoutDashboard size={22} />
                </div>
                <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-600">
                  Staff &amp; CSO
                </span>
              </div>
              <h2 className="mt-5 text-lg font-bold text-slate-900">
                Admin Dashboard
              </h2>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-500">
                Manage orders, POS receipts, customer profiles, wallets, and
                branch dispatch.
              </p>
            </div>
            <div className="mt-6 flex items-center gap-1.5 text-sm font-semibold text-blue-600">
              <span>Open Dashboard</span>
              <ArrowRight
                size={16}
                className="transition-transform duration-200 group-hover:translate-x-1"
              />
            </div>
          </Link>

          {/* Rider App Card */}
          <Link
            href="/rider"
            className="group relative flex flex-col justify-between overflow-hidden rounded-2xl bg-gradient-to-br from-blue-600 via-blue-600 to-indigo-700 p-6 text-left text-white shadow-lg shadow-blue-600/20 ring-1 ring-white/15 transition-all duration-200 hover:-translate-y-1 hover:shadow-xl hover:shadow-blue-600/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
          >
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -right-10 -top-10 h-32 w-32 rounded-full bg-white/10 blur-2xl"
            />
            <div className="relative">
              <div className="flex items-center justify-between">
                <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-white/15 text-white ring-1 ring-white/20 backdrop-blur-sm transition-transform duration-200 group-hover:scale-105">
                  <Smartphone size={22} />
                </div>
                <span className="rounded-full bg-white/15 px-2.5 py-1 text-[11px] font-semibold text-blue-50 ring-1 ring-white/15">
                  Mobile Fleet
                </span>
              </div>
              <h2 className="mt-5 text-lg font-bold text-white">Rider App</h2>
              <p className="mt-1.5 text-sm leading-relaxed text-blue-100/90">
                View assigned pick-ups &amp; drop-offs, navigate routes, and
                upload proof photos.
              </p>
            </div>
            <div className="relative mt-6 flex items-center gap-1.5 text-sm font-semibold text-white">
              <span>Launch Rider App</span>
              <ArrowRight
                size={16}
                className="transition-transform duration-200 group-hover:translate-x-1"
              />
            </div>
          </Link>
        </div>

        {/* Feature Capability Strip */}
        <div className="mt-8 flex flex-wrap items-center justify-center gap-x-6 gap-y-2.5 text-xs font-medium text-slate-500">
          <div className="flex items-center gap-1.5">
            <Shirt size={14} className="text-blue-600" />
            <span>Orders &amp; POS Billing</span>
          </div>
          <span className="hidden h-1 w-1 rounded-full bg-slate-300 sm:inline-block" />
          <div className="flex items-center gap-1.5">
            <Users size={14} className="text-blue-600" />
            <span>Customer CRM &amp; Wallets</span>
          </div>
          <span className="hidden h-1 w-1 rounded-full bg-slate-300 sm:inline-block" />
          <div className="flex items-center gap-1.5">
            <Truck size={14} className="text-blue-600" />
            <span>Live Fleet Dispatch</span>
          </div>
        </div>
      </div>

      {/* Minimal Footer */}
      <footer className="relative z-10 text-center text-xs text-slate-400">
        &copy; {new Date().getFullYear()} That Laundry Shop &middot; Laundry Management System
      </footer>
    </main>
  );
}
