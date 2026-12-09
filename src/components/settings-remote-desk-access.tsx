"use client";

import React, { useState, useEffect, useCallback, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import {
  Monitor,
  ShieldCheck,
  Users,
  Search,
  Save,
  RefreshCw,
  CheckCircle2,
  XCircle,
  Lock,
  Loader2,
  UserCheck,
  UserX,
} from "lucide-react";

interface RemoteDeskUserRow {
  id: string;
  name: string;
  email: string;
  role: string;
  department?: string | null;
  area?: string | null;
  branchId?: string | null;
  isAdmin: boolean;
  allowed: boolean;
}

interface RemoteDeskPolicy {
  mode: "all" | "selected";
  allowedUserIds: string[];
  blockedUserIds: string[];
  allowAllManageDevices: boolean;
  updatedAt?: string;
  updatedBy?: string;
}

export function SettingsRemoteDeskAccess() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [policy, setPolicy] = useState<RemoteDeskPolicy>({
    mode: "all",
    allowedUserIds: [],
    blockedUserIds: [],
    allowAllManageDevices: false,
  });
  const [users, setUsers] = useState<RemoteDeskUserRow[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);

  const loadPolicyAndUsers = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/remote-desk/access?includeUsers=1", {
        cache: "no-store",
      });
      if (!res.ok) throw new Error("Failed to load Remote Desk access settings");
      const data = await res.json();
      if (data.policy) setPolicy(data.policy);
      if (Array.isArray(data.users)) setUsers(data.users);
      setHasUnsavedChanges(false);
    } catch (err: any) {
      toast.error(err?.message || "Failed to load Remote Desk access policy");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadPolicyAndUsers();
  }, [loadPolicyAndUsers]);

  const isRowAllowed = useCallback(
    (u: RemoteDeskUserRow, currentPolicy: RemoteDeskPolicy) => {
      if (u.isAdmin) return true;
      if (currentPolicy.mode === "selected") {
        return currentPolicy.allowedUserIds.includes(u.id);
      }
      return !currentPolicy.blockedUserIds.includes(u.id);
    },
    []
  );

  const handleToggleUser = (u: RemoteDeskUserRow) => {
    if (u.isAdmin) {
      toast.info("Admin accounts always have Remote Desk access.");
      return;
    }
    setPolicy((prev) => {
      const currentlyAllowed = isRowAllowed(u, prev);
      if (prev.mode === "all") {
        const nextBlocked = currentlyAllowed
          ? Array.from(new Set([...prev.blockedUserIds, u.id]))
          : prev.blockedUserIds.filter((id) => id !== u.id);
        return { ...prev, blockedUserIds: nextBlocked };
      } else {
        const nextAllowed = currentlyAllowed
          ? prev.allowedUserIds.filter((id) => id !== u.id)
          : Array.from(new Set([...prev.allowedUserIds, u.id]));
        return { ...prev, allowedUserIds: nextAllowed };
      }
    });
    setHasUnsavedChanges(true);
  };

  const handleSetMode = (mode: "all" | "selected") => {
    setPolicy((prev) => {
      if (prev.mode === mode) return prev;
      if (mode === "selected") {
        // Carry over currently allowed non-admin users when switching to Selected mode
        const currentlyAllowedIds = users
          .filter((u) => !u.isAdmin && isRowAllowed(u, prev))
          .map((u) => u.id);
        return { ...prev, mode: "selected", allowedUserIds: currentlyAllowedIds };
      }
      // Switching back to "all": keep any explicitly disallowed users blocked if desired, or clear
      const currentlyBlockedIds = users
        .filter((u) => !u.isAdmin && !isRowAllowed(u, prev))
        .map((u) => u.id);
      return { ...prev, mode: "all", blockedUserIds: currentlyBlockedIds };
    });
    setHasUnsavedChanges(true);
  };

  const handleAllowAllUsers = () => {
    setPolicy((prev) => ({
      ...prev,
      mode: "all",
      blockedUserIds: [],
      allowedUserIds: users.filter((u) => !u.isAdmin).map((u) => u.id),
    }));
    setHasUnsavedChanges(true);
  };

  const handleAdminsOnly = () => {
    setPolicy((prev) => ({
      ...prev,
      mode: "selected",
      allowedUserIds: [],
      blockedUserIds: [],
    }));
    setHasUnsavedChanges(true);
  };

  const handleSavePolicy = async () => {
    setSaving(true);
    try {
      const res = await fetch("/api/remote-desk/access", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(policy),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to save policy");
      if (data.policy) setPolicy(data.policy);
      setHasUnsavedChanges(false);
      toast.success("Remote Desk user access settings saved!");
    } catch (err: any) {
      toast.error(err?.message || "Failed to save Remote Desk settings");
    } finally {
      setSaving(false);
    }
  };

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.role.toLowerCase().includes(q) ||
        (u.department || "").toLowerCase().includes(q) ||
        (u.area || "").toLowerCase().includes(q)
    );
  }, [users, searchQuery]);

  const allowedCount = useMemo(
    () => users.filter((u) => isRowAllowed(u, policy)).length,
    [users, policy, isRowAllowed]
  );

  return (
    <div className="bg-white rounded-3xl border border-slate-200/90 shadow-xs overflow-hidden">
      {/* Header */}
      <div className="p-5 sm:p-6 bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-indigo-500/20 border border-indigo-400/30 flex items-center justify-center shrink-0">
            <Monitor size={20} className="text-indigo-300" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-lg font-black tracking-tight text-white">
                Remote Desk Access Control
              </h2>
              <Badge className="bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 text-[10px] font-black">
                {allowedCount} / {users.length} Users Allowed
              </Badge>
            </div>
            <p className="text-xs text-slate-300 mt-1 max-w-2xl leading-relaxed">
              Manage which company users can access <strong>TLS Remote Desk</strong> to view and take full TeamViewer/AnyDesk-style mouse &amp; keyboard control of computers. By default, all company users are allowed.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={loadPolicyAndUsers}
            disabled={loading}
            className="h-9 px-3 rounded-xl bg-white/10 border-white/20 text-white hover:bg-white/20 text-xs font-bold cursor-pointer gap-1.5"
          >
            <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
            <span>Refresh</span>
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={handleSavePolicy}
            disabled={saving || !hasUnsavedChanges}
            className={`h-9 px-4 rounded-xl text-xs font-black cursor-pointer gap-1.5 shadow-md ${
              hasUnsavedChanges
                ? "bg-emerald-500 hover:bg-emerald-400 text-slate-950"
                : "bg-indigo-600/60 text-white/70"
            }`}
          >
            {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
            <span>{saving ? "Saving..." : hasUnsavedChanges ? "Save Changes" : "Saved"}</span>
          </Button>
        </div>
      </div>

      {/* Policy Mode & Quick Actions */}
      <div className="p-5 sm:p-6 space-y-5">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => handleSetMode("all")}
            className={`p-4 rounded-2xl border-2 text-left transition-all cursor-pointer flex items-start gap-3 ${
              policy.mode === "all"
                ? "border-indigo-600 bg-indigo-50/60 shadow-2xs"
                : "border-slate-200 bg-white hover:border-slate-300"
            }`}
          >
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                policy.mode === "all"
                  ? "bg-indigo-600 text-white"
                  : "bg-slate-100 text-slate-500"
              }`}
            >
              <Users size={17} />
            </div>
            <div>
              <div className="text-sm font-black text-slate-900 flex items-center gap-2">
                <span>All Company Users (Default)</span>
                {policy.mode === "all" && (
                  <Badge className="bg-indigo-600 text-white text-[9px] border-none">Active</Badge>
                )}
              </div>
              <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                Every user in the company can open Remote Desk and connect/control computers, except anyone you explicitly switch OFF below.
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => handleSetMode("selected")}
            className={`p-4 rounded-2xl border-2 text-left transition-all cursor-pointer flex items-start gap-3 ${
              policy.mode === "selected"
                ? "border-indigo-600 bg-indigo-50/60 shadow-2xs"
                : "border-slate-200 bg-white hover:border-slate-300"
            }`}
          >
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                policy.mode === "selected"
                  ? "bg-indigo-600 text-white"
                  : "bg-slate-100 text-slate-500"
              }`}
            >
              <ShieldCheck size={17} />
            </div>
            <div>
              <div className="text-sm font-black text-slate-900 flex items-center gap-2">
                <span>Selected Users Only</span>
                {policy.mode === "selected" && (
                  <Badge className="bg-indigo-600 text-white text-[9px] border-none">Active</Badge>
                )}
              </div>
              <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                Only Admins and specific staff members toggled ON below will see and be able to use Remote Desk.
              </p>
            </div>
          </button>
        </div>

        {/* Extra Option: Allow non-admins to register/manage permanent PCs */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-2xl bg-slate-50 border border-slate-200/80">
          <div className="flex items-start gap-2.5">
            <Lock size={16} className="text-indigo-600 mt-0.5 shrink-0" />
            <div>
              <div className="text-xs font-extrabold text-slate-900">
                Allow non-admin users to register or remove permanent Branch PCs
              </div>
              <p className="text-[11px] text-slate-500">
                When OFF (recommended), all allowed users can connect &amp; control PCs and use 6-digit QuickSupport, while only Admins can register/delete permanent Branch POS PCs.
              </p>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={policy.allowAllManageDevices}
            onClick={() => {
              setPolicy((prev) => ({
                ...prev,
                allowAllManageDevices: !prev.allowAllManageDevices,
              }));
              setHasUnsavedChanges(true);
            }}
            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
              policy.allowAllManageDevices ? "bg-indigo-600" : "bg-slate-300"
            }`}
          >
            <span
              className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition ${
                policy.allowAllManageDevices ? "translate-x-5" : "translate-x-0"
              }`}
            />
          </button>
        </div>

        {/* Search & Bulk Presets */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="relative flex-1 max-w-sm">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search user by name, email, role..."
              className="h-9 pl-9 text-xs rounded-xl bg-slate-50 border-slate-200 focus:bg-white"
            />
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleAllowAllUsers}
              className="h-8 px-3 rounded-xl text-xs font-bold border-emerald-200 text-emerald-700 bg-emerald-50/60 hover:bg-emerald-100 cursor-pointer gap-1.5"
            >
              <UserCheck size={13} />
              <span>Allow Everyone</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleAdminsOnly}
              className="h-8 px-3 rounded-xl text-xs font-bold border-slate-200 text-slate-700 hover:bg-slate-100 cursor-pointer gap-1.5"
            >
              <UserX size={13} />
              <span>Admins Only</span>
            </Button>
          </div>
        </div>

        {/* User Access Table */}
        {loading ? (
          <div className="py-12 text-center text-slate-400 text-xs flex items-center justify-center gap-2">
            <Loader2 size={16} className="animate-spin" /> Loading company users...
          </div>
        ) : (
          <div className="rounded-2xl border border-slate-200 overflow-hidden">
            <div className="overflow-x-auto max-h-[420px]">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase font-black text-slate-500 sticky top-0 z-10">
                  <tr>
                    <th className="px-4 py-3">User</th>
                    <th className="px-4 py-3">Role / Dept</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Remote Desk Access</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredUsers.map((u) => {
                    const allowed = isRowAllowed(u, policy);
                    return (
                      <tr key={u.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="px-4 py-2.5">
                          <div className="font-bold text-slate-900">{u.name}</div>
                          <div className="text-[11px] text-slate-400">{u.email}</div>
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <Badge className="bg-slate-100 text-slate-700 border-none text-[10px] font-bold uppercase">
                              {u.role}
                            </Badge>
                            {u.department && (
                              <span className="text-[11px] text-slate-500">{u.department}</span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-2.5">
                          {u.isAdmin ? (
                            <Badge className="bg-indigo-100 text-indigo-800 border-none text-[10px] font-bold gap-1">
                              <ShieldCheck size={11} /> Always Allowed (Admin)
                            </Badge>
                          ) : allowed ? (
                            <Badge className="bg-emerald-100 text-emerald-800 border-none text-[10px] font-bold gap-1">
                              <CheckCircle2 size={11} /> Allowed
                            </Badge>
                          ) : (
                            <Badge className="bg-rose-100 text-rose-700 border-none text-[10px] font-bold gap-1">
                              <XCircle size={11} /> Restricted
                            </Badge>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            role="switch"
                            aria-checked={allowed}
                            disabled={u.isAdmin}
                            onClick={() => handleToggleUser(u)}
                            className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors ${
                              u.isAdmin
                                ? "bg-indigo-400 opacity-60 cursor-not-allowed"
                                : allowed
                                ? "bg-emerald-500 cursor-pointer"
                                : "bg-slate-300 cursor-pointer"
                            }`}
                          >
                            <span
                              className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition ${
                                allowed ? "translate-x-5" : "translate-x-0"
                              }`}
                            />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                  {filteredUsers.length === 0 && (
                    <tr>
                      <td colSpan={4} className="px-4 py-8 text-center text-slate-400">
                        No users match your search.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {policy.updatedAt && (
          <p className="text-[11px] text-slate-400 text-right">
            Last updated by <strong>{policy.updatedBy || "Admin"}</strong> on{" "}
            {new Date(policy.updatedAt).toLocaleString()}
          </p>
        )}
      </div>
    </div>
  );
}
