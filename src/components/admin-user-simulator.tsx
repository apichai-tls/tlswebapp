"use client";

import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { Eye, Lock, LogOut, Search, RefreshCw, Store, ChevronDown, Check, Users } from "lucide-react";
import { useAuth, type User } from "@/providers/auth-provider";
import { getUsers } from "@/actions/users";
import {
  getUserAssignedBranchIds,
  getCleanBranchName,
  type BranchOption,
} from "@/components/branch-filter-dropdown";

const ROLE_PRIORITY: Record<string, number> = {
  manager: 0,
  accounting: 1,
  cso: 2,
  marketing: 3,
  spectator: 4,
  admin: 5,
  superadmin: 6,
};

function normalizePermissions(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((p) => String(p));
  }
  if (typeof raw === "string" && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.map((p) => String(p)) : [];
    } catch {
      return raw
        .split(",")
        .map((p) => p.trim())
        .filter(Boolean);
    }
  }
  return [];
}

function getRoleBadgeStyle(role: string): string {
  switch (role.toLowerCase()) {
    case "manager":
      return "bg-indigo-100 text-indigo-800 border-indigo-200";
    case "accounting":
      return "bg-emerald-100 text-emerald-800 border-emerald-200";
    case "cso":
      return "bg-sky-100 text-sky-800 border-sky-200";
    case "marketing":
      return "bg-pink-100 text-pink-800 border-pink-200";
    case "spectator":
      return "bg-slate-100 text-slate-700 border-slate-200";
    case "admin":
    case "superadmin":
      return "bg-amber-100 text-amber-800 border-amber-200";
    default:
      return "bg-slate-100 text-slate-700 border-slate-200";
  }
}

function getBranchSummaryLabel(u: User, shopLocations: BranchOption[]): string {
  const role = (u.role || "").toLowerCase();
  if (role === "admin" || role === "superadmin" || role === "accounting") {
    return "All Branches";
  }
  const assignedIds = getUserAssignedBranchIds(u, shopLocations);
  if (assignedIds.length === 0) {
    return u.area || u.branchId || "Unassigned";
  }
  if (assignedIds.length === shopLocations.length && shopLocations.length > 1) {
    return "All Branches";
  }
  return assignedIds
    .map((id) => {
      const shop = shopLocations.find((s) => s.id === id);
      return shop ? getCleanBranchName(shop.name) || shop.name : id;
    })
    .join(" / ");
}

interface AdminUserSimulatorProps {
  shopLocations: BranchOption[];
}

export function UserSimulatorButton({ shopLocations }: AdminUserSimulatorProps) {
  const { realUser, simulatedUser, isSimulating, startSimulation, stopSimulation } = useAuth();
  const [open, setOpen] = useState(false);
  const [staffList, setStaffList] = useState<User[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [search, setSearch] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);

  const realRole = String(realUser?.role || "").toLowerCase();
  const isRealAdmin = realRole === "admin" || realRole === "superadmin";

  const loadStaff = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await getUsers();
      if (res?.success && Array.isArray(res.data)) {
        const mapped: User[] = res.data
          .filter((u: any) => u?.isActive !== false && String(u?.role || "").toLowerCase() !== "rider")
          .filter((u: any) => u.id !== realUser?.id)
          .map((u: any) => ({
            id: String(u.id),
            email: String(u.email || ""),
            name: u.name ? String(u.name) : undefined,
            role: String(u.role || "manager"),
            department: u.department ? String(u.department) : undefined,
            isDepartmentHead: Boolean(u.isDepartmentHead),
            permissions: normalizePermissions(u.permissions),
            area: u.area ? String(u.area) : undefined,
            branchId: u.branchId ?? null,
          }))
          .sort((a, b) => {
            const pA = ROLE_PRIORITY[a.role.toLowerCase()] ?? 99;
            const pB = ROLE_PRIORITY[b.role.toLowerCase()] ?? 99;
            if (pA !== pB) return pA - pB;
            return (a.name || a.email).localeCompare(b.name || b.email);
          });
        setStaffList(mapped);
      }
    } finally {
      setIsLoading(false);
    }
  }, [realUser?.id]);

  useEffect(() => {
    if (!open) return;
    if (staffList.length === 0) {
      void loadStaff();
    }
  }, [open, staffList.length, loadStaff]);

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEsc);
    };
  }, [open]);

  const filteredStaff = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return staffList;
    return staffList.filter((u) => {
      const target = `${u.name || ""} ${u.email} ${u.role} ${u.area || ""} ${getBranchSummaryLabel(u, shopLocations)}`.toLowerCase();
      return target.includes(q);
    });
  }, [staffList, search, shopLocations]);

  if (!isRealAdmin) return null;

  const handleSelectUser = (u: User) => {
    const role = (u.role || "").toLowerCase();
    let initialBranchId: string | null = null;
    if (role !== "admin" && role !== "superadmin" && role !== "accounting") {
      const assignedIds = getUserAssignedBranchIds(u, shopLocations);
      if (u.branchId && assignedIds.includes(u.branchId)) {
        initialBranchId = u.branchId;
      } else if (assignedIds.length > 0) {
        initialBranchId = assignedIds[0];
      }
    }
    startSimulation(u, initialBranchId);
    setOpen(false);
    setSearch("");
  };

  return (
    <div ref={containerRef} className="relative print:hidden">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className={`h-9 px-3 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer shadow-2xs ${
          isSimulating
            ? "bg-amber-100 text-amber-950 border-amber-400 hover:bg-amber-200 ring-2 ring-amber-400/40"
            : "bg-white text-slate-700 border-slate-200/90 hover:bg-slate-50 hover:border-indigo-300"
        }`}
        title={isSimulating ? "Switch or exit simulated user view" : "Simulate user permissions (Read-Only)"}
      >
        <Eye size={14} className={isSimulating ? "text-amber-700 shrink-0" : "text-indigo-600 shrink-0"} />
        <span className="hidden sm:inline max-w-[140px] truncate">
          {isSimulating ? `Viewing: ${simulatedUser?.name || simulatedUser?.email}` : "View As"}
        </span>
        <ChevronDown size={13} className="opacity-70 shrink-0" />
      </button>

      {open && (
        <div className="absolute right-0 top-full mt-2 w-80 sm:w-96 rounded-2xl bg-white border border-slate-200 shadow-2xl z-[130] overflow-hidden">
          <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-100 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Users size={14} className="text-indigo-600 shrink-0" />
              <div className="min-w-0">
                <p className="text-xs font-black text-slate-900">Simulate User View</p>
                <p className="text-[10.5px] font-semibold text-amber-700 flex items-center gap-1">
                  <Lock size={10} /> ดูอย่างเดียว (Read-Only)
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void loadStaff()}
              disabled={isLoading}
              className="p-1.5 rounded-lg hover:bg-slate-200/70 text-slate-500 hover:text-slate-800 cursor-pointer disabled:opacity-50"
              title="Refresh user list"
            >
              <RefreshCw size={13} className={isLoading ? "animate-spin" : ""} />
            </button>
          </div>

          <div className="p-2.5 border-b border-slate-100">
            <div className="relative">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, role, branch..."
                autoFocus
                className="w-full h-8 pl-8 pr-3 rounded-lg border border-slate-200 bg-slate-50 focus:bg-white focus:border-indigo-400 text-xs font-medium outline-none"
              />
            </div>
          </div>

          {isSimulating && (
            <div className="p-2 border-b border-amber-100 bg-amber-50/70">
              <button
                type="button"
                onClick={() => {
                  stopSimulation();
                  setOpen(false);
                }}
                className="w-full h-8 px-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                <LogOut size={13} />
                กลับเป็น Admin ({realUser?.name || realUser?.email})
              </button>
            </div>
          )}

          <div className="max-h-80 overflow-y-auto p-1.5 space-y-0.5">
            {isLoading && staffList.length === 0 ? (
              <div className="py-8 text-center text-xs font-semibold text-slate-400">
                Loading users...
              </div>
            ) : filteredStaff.length === 0 ? (
              <div className="py-8 text-center text-xs font-semibold text-slate-400">
                No matching staff found
              </div>
            ) : (
              filteredStaff.map((u) => {
                const isSelected = simulatedUser?.id === u.id;
                return (
                  <button
                    key={u.id}
                    type="button"
                    onClick={() => handleSelectUser(u)}
                    className={`w-full text-left px-3 py-2 rounded-xl flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      isSelected
                        ? "bg-amber-50 border border-amber-300"
                        : "hover:bg-slate-50 border border-transparent"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-xs font-extrabold text-slate-900 truncate">
                          {u.name || u.email}
                        </span>
                        <span
                          className={`text-[9.5px] font-black uppercase px-1.5 py-0 rounded border ${getRoleBadgeStyle(
                            u.role
                          )}`}
                        >
                          {u.role}
                        </span>
                      </div>
                      <div className="text-[10.5px] text-slate-500 font-medium truncate mt-0.5 flex items-center gap-1">
                        <Store size={10} className="shrink-0 text-slate-400" />
                        <span className="truncate">{getBranchSummaryLabel(u, shopLocations)}</span>
                      </div>
                    </div>
                    {isSelected && <Check size={14} className="text-amber-700 shrink-0" />}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function UserSimulationBanner({ shopLocations }: AdminUserSimulatorProps) {
  const {
    realUser,
    simulatedUser,
    isSimulating,
    workingBranchId,
    setSimulatedWorkingBranchId,
    stopSimulation,
  } = useAuth();

  if (!isSimulating || !simulatedUser || !realUser) return null;

  const simRole = String(simulatedUser.role || "").toLowerCase();
  const isSimWideRole = simRole === "admin" || simRole === "superadmin" || simRole === "accounting";
  const assignedIds = isSimWideRole ? [] : getUserAssignedBranchIds(simulatedUser, shopLocations);
  const assignedShops = assignedIds
    .map((id) => shopLocations.find((s) => s.id === id))
    .filter((s): s is BranchOption => Boolean(s));

  return (
    <div className="sticky top-0 z-[45] bg-gradient-to-r from-amber-500 via-orange-500 to-amber-500 text-slate-950 px-4 py-2 border-b border-amber-600/40 shadow-md print:hidden">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-950 text-amber-300 text-[10.5px] font-black uppercase tracking-wider shrink-0">
            <Lock size={11} />
            View Only
          </span>
          <span className="inline-flex items-center gap-1.5 text-xs font-black text-slate-950 min-w-0">
            <Eye size={14} className="shrink-0" />
            <span className="truncate">
              กำลังจำลองมุมมองของ: {simulatedUser.name || simulatedUser.email}{" "}
              <span className="font-bold opacity-80">({simulatedUser.role})</span>
            </span>
          </span>

          {assignedShops.length > 1 && (
            <div className="flex items-center gap-1 flex-wrap ml-1">
              <span className="text-[11px] font-bold text-slate-900/80">ประจำสาขา:</span>
              {assignedShops.map((branch) => {
                const active = branch.id === workingBranchId;
                return (
                  <button
                    key={branch.id}
                    type="button"
                    onClick={() => setSimulatedWorkingBranchId(branch.id)}
                    className={`px-2 py-0.5 rounded-lg text-[11px] font-bold transition-colors cursor-pointer border ${
                      active
                        ? "bg-white text-slate-950 border-white shadow-2xs"
                        : "bg-slate-950/15 text-slate-950 border-slate-950/20 hover:bg-slate-950/25"
                    }`}
                  >
                    {getCleanBranchName(branch.name) || branch.name}
                  </button>
                );
              })}
            </div>
          )}

          {assignedShops.length === 1 && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-950/15 text-slate-950 text-[11px] font-bold">
              <Store size={11} />
              {getCleanBranchName(assignedShops[0].name) || assignedShops[0].name}
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={stopSimulation}
          className="h-7 px-3 rounded-lg bg-slate-950 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
        >
          <LogOut size={12} />
          ออกจากโหมดจำลอง
        </button>
      </div>
    </div>
  );
}
