"use client";

import React, { useEffect, useMemo, useState, useRef } from "react";
import { format } from "date-fns";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Fuel,
  Wrench,
  Camera,
  Image as ImageIcon,
  X,
  Loader2,
  CheckCircle2,
  Clock,
  XCircle,
  UserCheck,
  Car,
  Receipt,
  History,
  Info,
} from "lucide-react";
import { toast } from "sonner";
import { createRiderPettyCashExpenseAction } from "@/actions/db";
import { getClientAuthHeaders } from "@/lib/client-auth";
import { compressRiderImage } from "@/lib/rider-image-upload";

export interface RiderExpenseContextData {
  enabled: boolean;
  area: "BKK" | "PTY";
  managers: Array<{ id: string; name: string; branchId: string }>;
  categories: string[];
  vehiclePlates: string[];
  riderVehiclePlate: string;
  myExpenses: Array<{
    id: string;
    txNumber?: string | null;
    amount: number;
    holderName: string;
    category: string;
    description: string;
    vehiclePlate?: string | null;
    receiptUrls: string[];
    status: string;
    rejectReason?: string | null;
    transactionDate: string | Date;
    createdAt: string | Date;
  }>;
}

interface RiderExpenseModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  riderId: string;
  riderName: string;
  riderVehiclePlate?: string;
  context: RiderExpenseContextData | null;
  onSubmitted: () => Promise<void> | void;
}

const QUICK_DESCRIPTIONS = [
  "เติมน้ำมัน",
  "ค่าทางด่วน",
  "ปะยาง / เปลี่ยนยาง",
  "เปลี่ยนน้ำมันเครื่อง",
  "ซ่อมบำรุงรถ",
];

export function RiderExpenseModal({
  open,
  onOpenChange,
  riderId,
  riderName,
  riderVehiclePlate,
  context,
  onSubmitted,
}: RiderExpenseModalProps) {
  const [activeTab, setActiveTab] = useState<"create" | "history">("create");
  const [selectedManagerId, setSelectedManagerId] = useState<string>("");
  const [selectedCategory, setSelectedCategory] = useState<string>("");
  const [selectedPlate, setSelectedPlate] = useState<string>("");
  const [amount, setAmount] = useState<string>("");
  const [description, setDescription] = useState<string>("");
  const [receiptUrls, setReceiptUrls] = useState<string[]>([]);
  const [isUploading, setIsUploading] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const prevRiderKeyRef = useRef<string>("");

  const managers = context?.managers || [];
  const categories = context?.categories || [
    "Transport & Fuel (ค่าน้ำมัน/ทางด่วน/ค่ารถ)",
    "Maintenance & Parts (ค่าซ่อมบำรุง/อะไหล่)",
  ];
  const ownPlate = (context?.riderVehiclePlate || riderVehiclePlate || "").trim();
  const orderedVehiclePlates = useMemo(() => {
    const list: string[] = [];
    const seen = new Set<string>();
    if (ownPlate) {
      seen.add(ownPlate);
      list.push(ownPlate);
    }
    (context?.vehiclePlates || []).forEach((p) => {
      const trimmed = String(p || "").trim();
      if (trimmed && !seen.has(trimmed)) {
        seen.add(trimmed);
        list.push(trimmed);
      }
    });
    return list;
  }, [ownPlate, context?.vehiclePlates]);
  const myExpenses = context?.myExpenses || [];

  // Initialize sensible defaults when opening or switching rider
  useEffect(() => {
    if (!open) return;
    if (managers.length === 1) {
      setSelectedManagerId(managers[0].id);
    } else if (!managers.some((m) => m.id === selectedManagerId)) {
      setSelectedManagerId("");
    }
    if (!selectedCategory || !categories.includes(selectedCategory)) {
      setSelectedCategory(categories[0] || "");
    }
    const riderKey = `${riderId}|${ownPlate}`;
    const riderChanged = prevRiderKeyRef.current !== riderKey;
    prevRiderKeyRef.current = riderKey;
    if (riderChanged || !selectedPlate || !orderedVehiclePlates.includes(selectedPlate)) {
      setSelectedPlate(ownPlate || orderedVehiclePlates[0] || "");
    }
  }, [open, riderId, ownPlate, managers.length, categories, orderedVehiclePlates]);

  const handleUploadReceiptFiles = async (files: FileList | null) => {
    const fileList = files ? Array.from(files) : [];
    if (fileList.length === 0) return;
    setIsUploading(true);
    try {
      const uploaded: string[] = [];
      for (let i = 0; i < fileList.length; i++) {
        const raw = fileList[i];
        let uploadFile: File = raw;
        try {
          const compressed = await compressRiderImage(raw, {
            fileName: `expense-${Date.now()}-${i}`,
          });
          uploadFile = compressed.file;
          URL.revokeObjectURL(compressed.previewUrl);
        } catch {
          // fallback to original file
        }

        const subType = "receipts";
        let publicUrl = "";
        try {
          const urlRes = await fetch("/api/upload-url", {
            method: "POST",
            headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
            body: JSON.stringify({
              entityType: "rider",
              entityId: riderId || "unknown",
              subType,
              contentType: uploadFile.type || "image/jpeg",
            }),
          });
          if (!urlRes.ok) throw new Error("Failed to authorize upload");
          const urlData = await urlRes.json();
          const putRes = await fetch(urlData.uploadUrl, {
            method: "PUT",
            headers: { "Content-Type": uploadFile.type || "image/jpeg" },
            body: uploadFile,
          });
          if (!putRes.ok) throw new Error("GCS PUT failed");
          publicUrl = urlData.publicUrl || urlData.filePath;
        } catch {
          const formData = new FormData();
          formData.append("file", uploadFile);
          formData.append("entityType", "rider");
          formData.append("entityId", riderId || "unknown");
          formData.append("subType", subType);
          const localRes = await fetch("/api/upload-local", {
            method: "POST",
            headers: { ...getClientAuthHeaders() },
            body: formData,
          });
          if (!localRes.ok) {
            const errJson = await localRes.json().catch(() => ({}));
            throw new Error(errJson.error || "อัปโหลดรูปไม่สำเร็จ");
          }
          const localData = await localRes.json();
          publicUrl = localData.publicUrl;
        }

        if (publicUrl) uploaded.push(publicUrl);
      }

      if (uploaded.length > 0) {
        setReceiptUrls((prev) => [...prev, ...uploaded]);
        toast.success(`แนบรูปใบเสร็จ ${uploaded.length} รูปแล้ว`);
      }
    } catch (err: any) {
      toast.error(err?.message || "อัปโหลดรูปใบเสร็จไม่สำเร็จ");
    } finally {
      setIsUploading(false);
    }
  };

  const handleSubmit = async () => {
    if (!selectedManagerId) {
      toast.error("กรุณาเลือก Manager ที่รับเงินมา");
      return;
    }
    if (!selectedCategory) {
      toast.error("กรุณาเลือกหมวดหมู่รายจ่าย");
      return;
    }
    const amt = parseFloat(amount);
    if (isNaN(amt) || amt <= 0) {
      toast.error("กรุณาระบุจำนวนเงินที่มากกว่า 0");
      return;
    }
    if (!description.trim()) {
      toast.error("กรุณาระบุรายละเอียด");
      return;
    }
    if (receiptUrls.length === 0) {
      toast.error("กรุณาแนบรูปใบเสร็จอย่างน้อย 1 รูป");
      return;
    }

    const finalPlate = selectedPlate.trim();

    setIsSubmitting(true);
    try {
      const res = await createRiderPettyCashExpenseAction({
        holderId: selectedManagerId,
        category: selectedCategory,
        amount: amt,
        description: description.trim(),
        vehiclePlate: finalPlate || null,
        receiptUrls,
        previewRiderId: riderId,
      });

      if (res.success) {
        const mgrName = managers.find((m) => m.id === selectedManagerId)?.name || "Manager";
        toast.success(`บันทึกรายจ่าย ${res.txNumber || ""} ฿${amt.toLocaleString()} (ตัดกระเป๋า ${mgrName}) แล้ว`);
        setAmount("");
        setDescription("");
        setReceiptUrls([]);
        if (managers.length > 1) setSelectedManagerId("");
        await onSubmitted();
        setActiveTab("history");
      } else {
        toast.error(res.error || "บันทึกรายจ่ายไม่สำเร็จ");
      }
    } catch (err: any) {
      toast.error(err?.message || "เกิดข้อผิดพลาดในการบันทึกรายจ่าย");
    } finally {
      setIsSubmitting(false);
    }
  };

  const renderStatusBadge = (status: string) => {
    if (status === "APPROVED") {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10.5px] font-bold">
          <CheckCircle2 size={11} /> Approved
        </span>
      );
    }
    if (status === "REVIEWED") {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 text-[10.5px] font-bold">
          <CheckCircle2 size={11} /> Reviewed
        </span>
      );
    }
    if (status === "REJECTED") {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 text-[10.5px] font-bold">
          <XCircle size={11} /> Rejected
        </span>
      );
    }
    if (status === "VOID") {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10.5px] font-bold">
          Void
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 text-[10.5px] font-bold">
        <Clock size={11} /> Pending
      </span>
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[420px] w-[95vw] max-h-[90vh] flex flex-col p-0 overflow-hidden bg-white rounded-2xl border-slate-200">
        <DialogHeader className="px-4 pt-4 pb-3 border-b border-slate-100 bg-gradient-to-r from-amber-50 to-orange-50/60 shrink-0">
          <div className="flex items-center justify-between gap-2 pr-7">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0 shadow-xs">
                <Fuel size={18} />
              </div>
              <div className="min-w-0">
                <DialogTitle className="text-base font-black text-slate-900 leading-tight">
                  บันทึกรายจ่ายรถ / น้ำมัน
                </DialogTitle>
                <DialogDescription className="text-[11px] text-slate-500 mt-0.5 truncate">
                  {riderName} • โซน {context?.area || "BKK"}
                </DialogDescription>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1.5 mt-3 p-1 rounded-xl bg-white/90 border border-amber-200/70">
            <button
              type="button"
              onClick={() => setActiveTab("create")}
              className={`h-8 rounded-lg text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                activeTab === "create"
                  ? "bg-slate-900 text-white shadow-2xs"
                  : "text-slate-600 hover:bg-slate-50"
              }`}
            >
              <Receipt size={13} /> บันทึกรายจ่าย
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("history")}
              className={`h-8 rounded-lg text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                activeTab === "history"
                  ? "bg-slate-900 text-white shadow-2xs"
                  : "text-slate-600 hover:bg-slate-50"
              }`}
            >
              <History size={13} /> ประวัติของฉัน ({myExpenses.length})
            </button>
          </div>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto px-4 py-3.5 space-y-4">
          {activeTab === "create" ? (
            <>
              {/* 1. Manager selector */}
              <div className="space-y-1.5">
                <Label className="text-xs font-extrabold text-slate-800 flex items-center gap-1.5">
                  <UserCheck size={14} className="text-indigo-600" />
                  <span>รับเงินจาก Manager คนไหน?</span>
                  <span className="text-rose-500">*</span>
                </Label>
                {managers.length === 0 ? (
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700">
                    ไม่พบรายชื่อ Manager ในโซนของคุณ กรุณาติดต่อฝ่ายบัญชี
                  </div>
                ) : (
                  <div className={`grid gap-2 ${managers.length > 1 ? "grid-cols-2" : "grid-cols-1"}`}>
                    {managers.map((m) => {
                      const active = selectedManagerId === m.id;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setSelectedManagerId(m.id)}
                          className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex items-center justify-between gap-2 ${
                            active
                              ? "border-indigo-600 bg-indigo-50 text-indigo-950 ring-2 ring-indigo-500/20"
                              : "border-slate-200 bg-white hover:bg-slate-50 text-slate-700"
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-sm font-black truncate">{m.name}</div>
                            <div className="text-[10.5px] font-semibold text-slate-500">
                              {m.branchId === "SHOP-MOLCJ2X8" ? "Pattaya" : "ซอย 15 (BKK)"}
                            </div>
                          </div>
                          {active && <CheckCircle2 size={18} className="text-indigo-600 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* 2. Category (2 options only) */}
              <div className="space-y-1.5">
                <Label className="text-xs font-extrabold text-slate-800">
                  หมวดหมู่รายจ่าย <span className="text-rose-500">*</span>
                </Label>
                <div className="grid grid-cols-2 gap-2">
                  {categories.map((cat, idx) => {
                    const active = selectedCategory === cat;
                    const isFuel = idx === 0 || cat.toLowerCase().includes("fuel");
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setSelectedCategory(cat)}
                        className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex items-center gap-2.5 ${
                          active
                            ? isFuel
                              ? "border-amber-500 bg-amber-50 text-amber-950 ring-2 ring-amber-400/25"
                              : "border-blue-500 bg-blue-50 text-blue-950 ring-2 ring-blue-400/25"
                            : "border-slate-200 bg-white hover:bg-slate-50 text-slate-700"
                        }`}
                      >
                        <span
                          className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                            isFuel ? "bg-amber-100 text-amber-700" : "bg-blue-100 text-blue-700"
                          }`}
                        >
                          {isFuel ? <Fuel size={16} /> : <Wrench size={16} />}
                        </span>
                        <span className="text-xs font-extrabold leading-snug">
                          {isFuel ? "ค่าน้ำมัน / ทางด่วน" : "ค่าซ่อมบำรุง / อะไหล่"}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 3. Amount & Vehicle Plate */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs font-extrabold text-slate-800">
                    จำนวนเงิน (฿) <span className="text-rose-500">*</span>
                  </Label>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm font-black text-slate-400 pointer-events-none">
                      ฿
                    </span>
                    <Input
                      type="number"
                      inputMode="decimal"
                      step="any"
                      min="0"
                      value={amount}
                      onChange={(e) => setAmount(e.target.value)}
                      placeholder="0.00"
                      className="h-11 pl-7 rounded-xl font-mono font-black text-base bg-white border-slate-300"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-extrabold text-slate-800 flex items-center gap-1">
                    <Car size={13} className="text-slate-500" />
                    <span>ทะเบียนรถ</span>
                  </Label>
                  <select
                    value={selectedPlate}
                    onChange={(e) => setSelectedPlate(e.target.value)}
                    className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-800 outline-none focus:border-indigo-500"
                  >
                    {orderedVehiclePlates.map((plate) => (
                      <option key={plate} value={plate}>
                        {plate}
                      </option>
                    ))}
                    <option value="">-- ไม่ระบุทะเบียน --</option>
                  </select>
                </div>
              </div>

              {/* 4. Description + Quick chips */}
              <div className="space-y-1.5">
                <Label className="text-xs font-extrabold text-slate-800">
                  รายละเอียด <span className="text-rose-500">*</span>
                </Label>
                <Input
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="เช่น เติมน้ำมัน ปตท., เปลี่ยนยางหน้า..."
                  className="h-10 rounded-xl text-xs font-semibold bg-white border-slate-300"
                />
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {QUICK_DESCRIPTIONS.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => setDescription(chip)}
                      className="px-2.5 py-1 rounded-full bg-slate-100 hover:bg-slate-200 text-[11px] font-semibold text-slate-700 cursor-pointer"
                    >
                      + {chip}
                    </button>
                  ))}
                </div>
              </div>

              {/* 5. Mandatory Receipt Photos */}
              <div className="space-y-2">
                <Label className="text-xs font-extrabold text-slate-800 flex items-center justify-between">
                  <span>
                    รูปถ่ายใบเสร็จ / บิล <span className="text-rose-500">* (บังคับอย่างน้อย 1 รูป)</span>
                  </span>
                  <span className="text-[11px] font-bold text-slate-500">{receiptUrls.length} รูป</span>
                </Label>

                <input
                  ref={cameraInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={(e) => {
                    handleUploadReceiptFiles(e.target.files);
                    e.target.value = "";
                  }}
                />
                <input
                  ref={galleryInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    handleUploadReceiptFiles(e.target.files);
                    e.target.value = "";
                  }}
                />

                <div className="grid grid-cols-2 gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={isUploading}
                    onClick={() => cameraInputRef.current?.click()}
                    className="h-11 rounded-xl border-dashed border-2 border-amber-300 bg-amber-50/50 hover:bg-amber-50 text-amber-900 font-bold text-xs gap-1.5 cursor-pointer"
                  >
                    {isUploading ? <Loader2 size={15} className="animate-spin" /> : <Camera size={15} />}
                    ถ่ายรูปใบเสร็จ
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={isUploading}
                    onClick={() => galleryInputRef.current?.click()}
                    className="h-11 rounded-xl border-dashed border-2 border-slate-300 bg-slate-50/60 hover:bg-slate-100 text-slate-800 font-bold text-xs gap-1.5 cursor-pointer"
                  >
                    <ImageIcon size={15} />
                    เลือกจากอัลบั้ม
                  </Button>
                </div>

                {receiptUrls.length > 0 && (
                  <div className="grid grid-cols-3 gap-2 pt-1">
                    {receiptUrls.map((url, idx) => (
                      <div key={`${url}-${idx}`} className="relative rounded-xl overflow-hidden border border-slate-200 bg-slate-50 aspect-square">
                        <a href={url} target="_blank" rel="noreferrer" className="block w-full h-full">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={url} alt={`Receipt ${idx + 1}`} className="w-full h-full object-cover" />
                        </a>
                        <button
                          type="button"
                          onClick={() => setReceiptUrls((prev) => prev.filter((_, i) => i !== idx))}
                          className="absolute top-1 right-1 w-6 h-6 rounded-full bg-rose-600 text-white flex items-center justify-center shadow cursor-pointer"
                          title="ลบรูป"
                        >
                          <X size={12} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="pt-2">
                <Button
                  type="button"
                  disabled={
                    isSubmitting ||
                    isUploading ||
                    !selectedManagerId ||
                    !selectedCategory ||
                    !amount ||
                    !description.trim() ||
                    receiptUrls.length === 0
                  }
                  onClick={handleSubmit}
                  className="w-full h-12 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-black text-sm shadow-sm cursor-pointer disabled:opacity-50"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 size={16} className="animate-spin mr-2" />
                      กำลังบันทึก...
                    </>
                  ) : (
                    "ยืนยันบันทึกรายจ่าย"
                  )}
                </Button>
              </div>
            </>
          ) : (
            <div className="space-y-3">
              <div className="flex items-start gap-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-[11px] text-slate-600 font-medium">
                <Info size={14} className="text-slate-500 shrink-0 mt-0.5" />
                <span>
                  ประวัติแสดงเฉพาะรายการที่คุณบันทึก (ดูได้อย่างเดียว) หากบันทึกผิดพลาดกรุณาแจ้ง Manager หรือฝ่ายบัญชีเพื่อแก้ไข/ยกเลิก
                </span>
              </div>

              {myExpenses.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-400 font-semibold">
                  ยังไม่มีประวัติการบันทึกรายจ่าย
                </div>
              ) : (
                <div className="space-y-2.5">
                  {myExpenses.map((tx) => (
                    <div
                      key={tx.id}
                      className={`p-3 rounded-xl border bg-white space-y-2 ${
                        tx.status === "REJECTED" || tx.status === "VOID"
                          ? "border-slate-200 opacity-75"
                          : "border-slate-200"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-black text-slate-900 truncate">{tx.description}</div>
                          <div className="text-[10.5px] font-mono text-slate-400 mt-0.5">
                            {tx.txNumber || tx.id.slice(0, 8)} •{" "}
                            {format(new Date(tx.transactionDate), "dd MMM yyyy, HH:mm")}
                          </div>
                        </div>
                        <div className="text-right shrink-0 space-y-1">
                          <div className="text-sm font-black font-mono text-rose-600">
                            -฿{Number(tx.amount || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                          </div>
                          <div>{renderStatusBadge(tx.status)}</div>
                        </div>
                      </div>

                      <div className="flex items-center flex-wrap gap-1.5 text-[10.5px]">
                        <span className="px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 font-bold">
                          ตัดกระเป๋า: {tx.holderName}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-semibold">
                          {tx.category.split("(")[0].trim()}
                        </span>
                        {tx.vehiclePlate && (
                          <span className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 font-bold">
                            {tx.vehiclePlate}
                          </span>
                        )}
                      </div>

                      {tx.rejectReason && (
                        <div className="text-[11px] font-semibold text-rose-600 bg-rose-50/70 px-2.5 py-1.5 rounded-lg">
                          เหตุผล: {tx.rejectReason.replace(/\s*\[Task:\s*[^\]]+\]/gi, "")}
                        </div>
                      )}

                      {tx.receiptUrls && tx.receiptUrls.length > 0 && (
                        <div className="flex items-center gap-1.5 pt-0.5 overflow-x-auto">
                          {tx.receiptUrls.map((url, idx) => (
                            <a
                              key={idx}
                              href={url}
                              target="_blank"
                              rel="noreferrer"
                              className="w-12 h-12 rounded-lg overflow-hidden border border-slate-200 shrink-0 bg-slate-50"
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img src={url} alt={`Receipt ${idx + 1}`} className="w-full h-full object-cover" />
                            </a>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
