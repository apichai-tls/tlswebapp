"use client";

import React, { useMemo } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Store, MapPin, CheckCircle2, LogOut, Calendar } from "lucide-react";
import {
  getCleanBranchName,
  type BranchOption,
} from "@/components/branch-filter-dropdown";

interface DailyBranchPickerModalProps {
  open: boolean;
  mandatory: boolean;
  branches: BranchOption[];
  currentBranchId: string | null;
  userName?: string;
  onSelectBranch: (branchId: string) => void;
  onClose?: () => void;
  onLogout?: () => void;
}

export function DailyBranchPickerModal({
  open,
  mandatory,
  branches,
  currentBranchId,
  userName,
  onSelectBranch,
  onClose,
  onLogout,
}: DailyBranchPickerModalProps) {
  const todayLabelTh = useMemo(() => {
    try {
      return new Intl.DateTimeFormat("th-TH", {
        timeZone: "Asia/Bangkok",
        dateStyle: "full",
      }).format(new Date());
    } catch {
      return new Date().toLocaleDateString("th-TH");
    }
  }, [open]);

  return (
    <Dialog
      open={open}
      onOpenChange={
        mandatory
          ? () => {}
          : (next) => {
              if (!next) onClose?.();
            }
      }
    >
      <DialogContent
        showCloseButton={!mandatory}
        className="z-[120] sm:max-w-lg w-[95vw] rounded-2xl p-0 overflow-hidden border border-slate-200 shadow-2xl bg-white"
      >
        <div className="bg-gradient-to-r from-indigo-600 via-indigo-600 to-blue-600 px-6 py-5 text-white">
          <DialogHeader className="space-y-2 text-left">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-xl bg-white/15 border border-white/25 flex items-center justify-center shrink-0">
                  <Store size={22} className="text-white" />
                </div>
                <div>
                  <DialogTitle className="text-lg font-black text-white tracking-tight">
                    {mandatory
                      ? "เลือกสาขาที่ประจำวันนี้"
                      : "สลับสาขาที่ประจำวันนี้"}
                  </DialogTitle>
                  <DialogDescription className="text-xs text-indigo-100 font-medium mt-0.5">
                    Select today&apos;s working branch
                    {userName ? ` • ${userName}` : ""}
                  </DialogDescription>
                </div>
              </div>
            </div>

            <div className="inline-flex items-center gap-1.5 self-start px-2.5 py-1 rounded-lg bg-white/15 text-[11px] font-bold text-white/95">
              <Calendar size={13} />
              <span>{todayLabelTh}</span>
            </div>
          </DialogHeader>
        </div>

        <div className="p-5 space-y-4">
          <p className="text-xs font-medium text-slate-600 leading-relaxed">
            สาขาที่คุณเลือกจะเป็นค่าเริ่มต้นสำหรับ{" "}
            <strong className="text-slate-900">Create Job</strong>,{" "}
            <strong className="text-slate-900">POS</strong> และ{" "}
            <strong className="text-slate-900">Walk-in Popup</strong> ของวันนี้{" "}
            <span className="text-slate-400">
              (หน้า All Jobs ยังดูรวมทุกสาขาที่ดูแลได้เหมือนเดิม)
            </span>
          </p>

          <div className="grid grid-cols-1 gap-2.5 max-h-[50vh] overflow-y-auto pr-0.5">
            {branches.map((branch) => {
              const isSelected = branch.id === currentBranchId;
              const areaUpper = (branch.area || "BKK").toUpperCase();
              const isPty = areaUpper === "PTY";

              return (
                <button
                  key={branch.id}
                  type="button"
                  onClick={() => onSelectBranch(branch.id)}
                  className={`w-full text-left p-4 rounded-xl border-2 transition-all flex items-center justify-between gap-3 cursor-pointer active:scale-[0.99] ${
                    isSelected
                      ? "border-indigo-600 bg-indigo-50/70 shadow-sm"
                      : "border-slate-200 bg-white hover:border-indigo-400 hover:bg-indigo-50/30"
                  }`}
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div
                      className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                        isSelected
                          ? "bg-indigo-600 text-white"
                          : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      <MapPin size={18} />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-black text-slate-900 truncate">
                          {getCleanBranchName(branch.name)}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded-md text-[10px] font-black border ${
                            isPty
                              ? "bg-amber-50 text-amber-700 border-amber-200"
                              : "bg-blue-50 text-blue-700 border-blue-200"
                          }`}
                        >
                          {areaUpper}
                        </span>
                      </div>
                      <p className="text-[11px] font-medium text-slate-500 truncate mt-0.5">
                        {branch.name}
                      </p>
                    </div>
                  </div>

                  <div className="shrink-0">
                    {isSelected ? (
                      <CheckCircle2 size={22} className="text-indigo-600" />
                    ) : (
                      <span className="text-xs font-bold text-indigo-600 px-2.5 py-1 rounded-lg bg-indigo-50 border border-indigo-100">
                        เลือก
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
            {mandatory ? (
              <p className="text-[11px] text-amber-700 font-semibold">
                * ต้องเลือกสาขาประจำวันก่อนเข้าใช้งาน
              </p>
            ) : (
              <span />
            )}

            <div className="flex items-center gap-2">
              {mandatory && onLogout && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={onLogout}
                  className="text-xs font-bold text-rose-600 border-rose-200 hover:bg-rose-50 hover:text-rose-700 gap-1.5 cursor-pointer"
                >
                  <LogOut size={14} />
                  <span>Switch Account / ออกจากระบบ</span>
                </Button>
              )}
              {!mandatory && onClose && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={onClose}
                  className="text-xs font-bold text-slate-600 cursor-pointer"
                >
                  ปิด / Cancel
                </Button>
              )}
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
