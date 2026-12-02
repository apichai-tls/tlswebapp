"use client";

import React, { useState, useEffect } from "react";
import {
  useCustomerAuth,
  type PortalCarePreferences,
} from "@/providers/customer-auth-provider";
import {
  PortalCondoPicker,
  type CondoPOI,
} from "@/components/portal-condo-picker";
import { toast } from "sonner";
import {
  User,
  MapPin,
  Plus,
  Trash2,
  CheckCircle2,
  Lock,
  Save,
  Loader2,
  Sparkles,
  Shirt,
  Droplets,
  Thermometer,
  Building2,
} from "lucide-react";

const DEFAULT_CARE_PREFS: PortalCarePreferences = {
  detergent: "standard",
  softener: "fresh_breeze",
  waterTemp: "cold",
  finishing: "fold",
  starch: "none",
  colorSeparation: true,
  delicateMeshBag: true,
  customNote: "",
};

export default function PortalProfilePage() {
  const { customer, lang, portalFetch, refreshCustomer } = useCustomerAuth();

  const [name, setName] = useState("");
  const [nickName, setNickName] = useState("");
  const [email, setEmail] = useState("");
  const [whatsappId, setWhatsappId] = useState("");
  const [lineId, setLineId] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [taxId, setTaxId] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);

  // Laundry Care Preferences State
  const [carePrefs, setCarePrefs] = useState<PortalCarePreferences>(
    DEFAULT_CARE_PREFS
  );
  const [savingCarePrefs, setSavingCarePrefs] = useState(false);

  // POIs for Condo Autocomplete
  const [pois, setPois] = useState<CondoPOI[]>([]);

  // New Address Modal / Form
  const [showAddAddress, setShowAddAddress] = useState(false);
  const [addrLabel, setAddrLabel] = useState("Home Condo");
  const [addrCondo, setAddrCondo] = useState("");
  const [addrStreet, setAddrStreet] = useState("");
  const [addrRoom, setAddrRoom] = useState("");
  const [addrLat, setAddrLat] = useState<number | null>(null);
  const [addrLng, setAddrLng] = useState<number | null>(null);
  const [addrNote, setAddrNote] = useState("");
  const [addrJuristic, setAddrJuristic] = useState(true);
  const [savingAddress, setSavingAddress] = useState(false);

  // Change PIN / Password
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [savingPassword, setSavingPassword] = useState(false);

  useEffect(() => {
    if (customer) {
      setName(customer.name || "");
      setNickName(customer.nickName || "");
      setEmail(customer.email || "");
      setWhatsappId(customer.whatsappId || customer.phone || "");
      setLineId(customer.lineId || "");
      setCompanyName(customer.companyName || "");
      setTaxId(customer.taxId || "");
      if (customer.carePreferences) {
        setCarePrefs({
          ...DEFAULT_CARE_PREFS,
          ...customer.carePreferences,
        });
      }
    }
  }, [customer]);

  // Load verified Bangkok condo POIs for address autocomplete
  useEffect(() => {
    if (!customer) return;
    portalFetch("/api/portal/catalog", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.pois) {
          setPois(data.pois);
        }
      })
      .catch(() => {});
  }, [customer, portalFetch]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      const res = await portalFetch("/api/portal/profile", {
        method: "PUT",
        body: JSON.stringify({
          name,
          nickName,
          email,
          whatsappId,
          lineId,
          companyName,
          taxId,
          carePreferences: carePrefs,
        }),
      });
      if (res.ok) {
        await refreshCustomer();
        toast.success(
          lang === "en" ? "Profile saved!" : "บันทึกข้อมูลส่วนตัวเรียบร้อยแล้ว"
        );
      } else {
        const err = await res.json();
        toast.error(err.error || "Could not update profile");
      }
    } catch {
      toast.error("Failed to save profile");
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSaveCarePreferences = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingCarePrefs(true);
    try {
      const res = await portalFetch("/api/portal/profile", {
        method: "PUT",
        body: JSON.stringify({
          carePreferences: carePrefs,
        }),
      });
      if (res.ok) {
        await refreshCustomer();
        toast.success(
          lang === "en"
            ? "Laundry care preferences saved! These will be automatically applied to your orders."
            : "บันทึกตั้งค่าการซักรีดส่วนตัวเรียบร้อยแล้ว! ระบบจะแนบข้อมูลนี้ในทุกออเดอร์ของคุณ"
        );
      } else {
        const err = await res.json();
        toast.error(err.error || "Could not save preferences");
      }
    } catch {
      toast.error("Failed to save preferences");
    } finally {
      setSavingCarePrefs(false);
    }
  };

  const handleAddAddress = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!addrCondo.trim() && !addrStreet.trim()) {
      toast.error(
        lang === "en"
          ? "Please enter Condo or Street name"
          : "กรุณากรอกชื่อคอนโดหรือที่อยู่"
      );
      return;
    }

    setSavingAddress(true);
    try {
      const res = await portalFetch("/api/portal/profile", {
        method: "POST",
        body: JSON.stringify({
          action: "add_address",
          label: addrLabel,
          placeName: addrCondo,
          address: addrStreet || addrCondo,
          roomNumber: addrRoom,
          latitude: addrLat,
          longitude: addrLng,
          deliveryNote: addrNote,
          leaveWithJuristic: addrJuristic,
          isPrimary: true,
        }),
      });
      if (res.ok) {
        await refreshCustomer();
        setShowAddAddress(false);
        setAddrCondo("");
        setAddrStreet("");
        setAddrRoom("");
        setAddrLat(null);
        setAddrLng(null);
        setAddrNote("");
        toast.success(
          lang === "en" ? "Address added" : "เพิ่มที่อยู่เรียบร้อยแล้ว"
        );
      }
    } catch {
      toast.error("Failed to add address");
    } finally {
      setSavingAddress(false);
    }
  };

  const handleSetPrimaryAddress = async (addressId: string) => {
    try {
      const res = await portalFetch("/api/portal/profile", {
        method: "POST",
        body: JSON.stringify({ action: "set_primary", addressId }),
      });
      if (res.ok) {
        await refreshCustomer();
        toast.success(
          lang === "en" ? "Default address updated" : "เปลี่ยนที่อยู่หลักแล้ว"
        );
      }
    } catch {}
  };

  const handleDeleteAddress = async (addressId: string) => {
    try {
      const res = await portalFetch("/api/portal/profile", {
        method: "POST",
        body: JSON.stringify({ action: "delete_address", addressId }),
      });
      if (res.ok) {
        await refreshCustomer();
        toast.success(lang === "en" ? "Address removed" : "ลบที่อยู่แล้ว");
      }
    } catch {}
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword.length < 4) {
      toast.error(
        lang === "en"
          ? "New PIN/Password must be at least 4 characters"
          : "รหัสผ่านใหม่ต้องมีอย่างน้อย 4 ตัวอักษร"
      );
      return;
    }

    setSavingPassword(true);
    try {
      const res = await portalFetch("/api/portal/profile", {
        method: "PUT",
        body: JSON.stringify({
          action: "change_password",
          currentPassword,
          newPassword,
        }),
      });
      if (res.ok) {
        setCurrentPassword("");
        setNewPassword("");
        toast.success(
          lang === "en"
            ? "PIN / Password updated!"
            : "เปลี่ยนรหัสผ่านเรียบร้อยแล้ว"
        );
      } else {
        const err = await res.json().catch(() => ({}));
        toast.error(err.error || "Could not update PIN/password");
      }
    } catch {
      toast.error("Failed to update password");
    } finally {
      setSavingPassword(false);
    }
  };

  const addresses = customer?.addresses || [];

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      {/* 1. Personal & Tax Information */}
      <form
        onSubmit={handleSaveProfile}
        className="bg-white rounded-3xl border border-slate-200/90 shadow-xs p-5 sm:p-6 space-y-4"
      >
        <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
          <div className="w-9 h-9 rounded-xl bg-[#222945] text-amber-300 flex items-center justify-center">
            <User className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-extrabold text-[#222945] text-base">
              {lang === "en" ? "Personal & Tax Profile" : "ข้อมูลส่วนตัวและใบกำกับภาษี"}
            </h2>
            <p className="text-xs text-slate-500">
              {lang === "en"
                ? `Registered Phone: ${customer?.phone || "-"}`
                : `เบอร์โทรที่ลงทะเบียน: ${customer?.phone || "-"}`}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <label className="block text-xs font-bold text-slate-600 mb-1">
              {lang === "en" ? "Full Name" : "ชื่อ - นามสกุล"}
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-600 mb-1">
              {lang === "en" ? "Preferred Name / Nickname" : "ชื่อเล่น"}
            </label>
            <input
              type="text"
              value={nickName}
              onChange={(e) => setNickName(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-600 mb-1">
              {lang === "en" ? "Email Address" : "อีเมล"}
            </label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-600 mb-1">
              {lang === "en" ? "WhatsApp Number" : "เบอร์ WhatsApp"}
            </label>
            <input
              type="text"
              value={whatsappId}
              onChange={(e) => setWhatsappId(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-600 mb-1">
              {lang === "en"
                ? "Company Name (For Tax Invoice)"
                : "ชื่อบริษัท (สำหรับออกใบกำกับภาษี)"}
            </label>
            <input
              type="text"
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
              placeholder={lang === "en" ? "Optional" : "ระบุถ้าต้องการใบกำกับภาษี"}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-600 mb-1">
              {lang === "en" ? "Tax ID (13 Digits)" : "เลขประจำตัวผู้เสียภาษี"}
            </label>
            <input
              type="text"
              value={taxId}
              onChange={(e) => setTaxId(e.target.value)}
              placeholder={lang === "en" ? "Optional" : "เลขผู้เสียภาษี 13 หลัก"}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm"
            />
          </div>
        </div>

        <div className="flex justify-end pt-2">
          <button
            type="submit"
            disabled={savingProfile}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#222945] hover:bg-[#191f36] text-white font-bold text-xs shadow-xs"
          >
            {savingProfile ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Save className="w-4 h-4 text-amber-300" />
            )}
            <span>{lang === "en" ? "Save Profile" : "บันทึกข้อมูลส่วนตัว"}</span>
          </button>
        </div>
      </form>

      {/* 2. Personalized Laundry Care Preferences */}
      <form
        onSubmit={handleSaveCarePreferences}
        className="bg-white rounded-3xl border border-[#222945]/15 shadow-xs p-5 sm:p-6 space-y-5"
      >
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#222945] text-amber-300 flex items-center justify-center shadow-2xs">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-extrabold text-[#222945] text-base">
                {lang === "en"
                  ? "My Laundry Care Preferences"
                  : "ตั้งค่าความต้องการซักรีดส่วนตัว"}
              </h2>
              <p className="text-xs text-slate-500">
                {lang === "en"
                  ? "Saved preferences are automatically attached to every order you book"
                  : "ระบบจะแนบความต้องการซักรีดของคุณให้ทีมซักและรีดอัตโนมัติในทุกออเดอร์"}
              </p>
            </div>
          </div>
        </div>

        {/* Detergent & Softener */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5 flex items-center gap-1.5">
              <Droplets className="w-3.5 h-3.5 text-sky-600" />
              <span>
                {lang === "en" ? "Detergent Preference" : "น้ำยาซักผ้าที่ต้องการ"}
              </span>
            </label>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  {
                    id: "standard",
                    labelEn: "Standard Premium",
                    labelTh: "สูตรมาตรฐานร้าน",
                  },
                  {
                    id: "hypoallergenic",
                    labelEn: "Hypoallergenic / Baby",
                    labelTh: "สูตรผิวแพ้ง่าย / เด็ก",
                  },
                  {
                    id: "organic",
                    labelEn: "Organic Gentle",
                    labelTh: "สูตรออร์แกนิกอ่อนโยน",
                  },
                  {
                    id: "customer_supplied",
                    labelEn: "My Own (In Bag)",
                    labelTh: "ใช้น้ำยาของลูกค้าเอง",
                  },
                ] as const
              ).map((opt) => {
                const active = carePrefs.detergent === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() =>
                      setCarePrefs((prev) => ({ ...prev, detergent: opt.id }))
                    }
                    className={`p-2.5 rounded-xl border text-left text-xs font-bold transition-all ${
                      active
                        ? "border-sky-500 bg-sky-50 text-sky-800 ring-2 ring-sky-500/15"
                        : "border-slate-200 text-slate-600 hover:bg-slate-50"
                    }`}
                  >
                    {lang === "en" ? opt.labelEn : opt.labelTh}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
              <span>
                {lang === "en"
                  ? "Fabric Softener & Scent"
                  : "น้ำยาปรับผ้านุ่มและกลิ่นหอม"}
              </span>
            </label>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  {
                    id: "fresh_breeze",
                    labelEn: "Fresh Breeze",
                    labelTh: "หอมสดชื่น (Fresh)",
                  },
                  {
                    id: "lavender",
                    labelEn: "Relaxing Lavender",
                    labelTh: "กลิ่นลาเวนเดอร์",
                  },
                  {
                    id: "unscented",
                    labelEn: "Gentle / Low Scent",
                    labelTh: "กลิ่นอ่อนพิเศษ",
                  },
                  {
                    id: "no_softener",
                    labelEn: "No Softener",
                    labelTh: "ไม่ใส่น้ำยาปรับผ้านุ่ม",
                  },
                ] as const
              ).map((opt) => {
                const active = carePrefs.softener === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() =>
                      setCarePrefs((prev) => ({ ...prev, softener: opt.id }))
                    }
                    className={`p-2.5 rounded-xl border text-left text-xs font-bold transition-all ${
                      active
                        ? "border-indigo-500 bg-indigo-50 text-indigo-800 ring-2 ring-indigo-500/15"
                        : "border-slate-200 text-slate-600 hover:bg-slate-50"
                    }`}
                  >
                    {lang === "en" ? opt.labelEn : opt.labelTh}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Water Temp, Finishing & Starch */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-slate-100">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5 flex items-center gap-1.5">
              <Thermometer className="w-3.5 h-3.5 text-amber-600" />
              <span>
                {lang === "en" ? "Water Temperature" : "อุณหภูมิน้ำที่ใช้ซัก"}
              </span>
            </label>
            <div className="space-y-1.5">
              {(
                [
                  {
                    id: "cold",
                    labelEn: "Cold Wash (Default)",
                    labelTh: "น้ำอุณหภูมิปกติ (ถนอมผ้า)",
                  },
                  {
                    id: "warm",
                    labelEn: "Warm Wash (40°C)",
                    labelTh: "น้ำอุ่น 40°C",
                  },
                  {
                    id: "hot_whites",
                    labelEn: "Hot for White Linens",
                    labelTh: "น้ำร้อนเฉพาะผ้าขาว",
                  },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() =>
                    setCarePrefs((prev) => ({ ...prev, waterTemp: opt.id }))
                  }
                  className={`w-full px-3 py-2 rounded-xl border text-left text-xs font-bold transition-all ${
                    carePrefs.waterTemp === opt.id
                      ? "border-sky-500 bg-sky-50 text-sky-800"
                      : "border-slate-200 text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  {lang === "en" ? opt.labelEn : opt.labelTh}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5 flex items-center gap-1.5">
              <Shirt className="w-3.5 h-3.5 text-emerald-600" />
              <span>
                {lang === "en" ? "Garment Finishing" : "การจัดเก็บผ้าหลังซัก/รีด"}
              </span>
            </label>
            <div className="space-y-1.5">
              {(
                [
                  {
                    id: "fold",
                    labelEn: "Neatly Folded in Bag",
                    labelTh: "พับเรียบร้อยใส่ถุง",
                  },
                  {
                    id: "hang_shirts",
                    labelEn: "Hang Shirts / Fold Rest",
                    labelTh: "แขวนเสื้อเชิ้ต / พับผ้าอื่น",
                  },
                  {
                    id: "hang_all",
                    labelEn: "Hang All on Hangers",
                    labelTh: "ใส่ไม้แขวนทั้งหมด",
                  },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() =>
                    setCarePrefs((prev) => ({ ...prev, finishing: opt.id }))
                  }
                  className={`w-full px-3 py-2 rounded-xl border text-left text-xs font-bold transition-all ${
                    carePrefs.finishing === opt.id
                      ? "border-emerald-500 bg-emerald-50 text-emerald-800"
                      : "border-slate-200 text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  {lang === "en" ? opt.labelEn : opt.labelTh}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              {lang === "en"
                ? "Ironing Starch Level"
                : "ระดับการอัดกลีบ (สำหรับงานรีด)"}
            </label>
            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  { id: "none", labelEn: "No Starch", labelTh: "ไม่อัดกลีบ" },
                  { id: "light", labelEn: "Light", labelTh: "อัดกลีบบาง" },
                  { id: "medium", labelEn: "Medium", labelTh: "ปานกลาง" },
                  { id: "heavy", labelEn: "Crisp / Heavy", labelTh: "อยู่ทรงพิเศษ" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() =>
                    setCarePrefs((prev) => ({ ...prev, starch: opt.id }))
                  }
                  className={`px-2.5 py-2 rounded-xl border text-center text-xs font-bold transition-all ${
                    carePrefs.starch === opt.id
                      ? "border-slate-900 bg-slate-900 text-white"
                      : "border-slate-200 text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  {lang === "en" ? opt.labelEn : opt.labelTh}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Extra Checkboxes & Permanent Care Note */}
        <div className="space-y-3 pt-2 border-t border-slate-100">
          <div className="flex flex-wrap gap-4">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={carePrefs.colorSeparation}
                onChange={(e) =>
                  setCarePrefs((prev) => ({
                    ...prev,
                    colorSeparation: e.target.checked,
                  }))
                }
                className="w-4 h-4 rounded text-sky-600"
              />
              <span className="text-xs font-semibold text-slate-700">
                {lang === "en"
                  ? "Always separate whites & dark colors"
                  : "แยกซักผ้าขาวและผ้าสีเข้มเสมอ"}
              </span>
            </label>

            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={carePrefs.delicateMeshBag}
                onChange={(e) =>
                  setCarePrefs((prev) => ({
                    ...prev,
                    delicateMeshBag: e.target.checked,
                  }))
                }
                className="w-4 h-4 rounded text-sky-600"
              />
              <span className="text-xs font-semibold text-slate-700">
                {lang === "en"
                  ? "Use mesh laundry net for delicates"
                  : "ใส่ถุงตาข่ายถนอมผ้าสำหรับชุดบอบบาง"}
              </span>
            </label>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-600 mb-1">
              {lang === "en"
                ? "Standing Care Note for Laundry Team (Optional)"
                : "หมายเหตุถาวรถึงทีมซักรีด (เช่น ห้ามปั่นแห้งเสื้อไหมพรม)"}
            </label>
            <input
              type="text"
              value={carePrefs.customNote}
              onChange={(e) =>
                setCarePrefs((prev) => ({
                  ...prev,
                  customNote: e.target.value,
                }))
              }
              placeholder={
                lang === "en"
                  ? "e.g. Please air-dry polo shirts, low heat on gym wear"
                  : "เช่น เสื้อโปโลห้ามเข้าเครื่องอบร้อน, ชุดออกกำลังกายใช้อุณหภูมิต่ำ"
              }
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs sm:text-sm"
            />
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={savingCarePrefs}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#222945] hover:bg-[#191f36] text-white font-bold text-xs shadow-sm"
          >
            {savingCarePrefs ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Save className="w-4 h-4 text-amber-300" />
            )}
            <span>
              {lang === "en"
                ? "Save Laundry Preferences"
                : "บันทึกการตั้งค่าซักรีด"}
            </span>
          </button>
        </div>
      </form>

      {/* 3. Condo & Address Book with GPS Map Pin */}
      <div className="bg-white rounded-3xl border border-slate-200/90 shadow-xs p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#222945] text-amber-300 flex items-center justify-center">
              <MapPin className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-extrabold text-[#222945] text-base">
                {lang === "en"
                  ? "Saved Condos & GPS Addresses"
                  : "สมุดที่อยู่คอนโดและพิกัด GPS"}
              </h2>
              <p className="text-xs text-slate-500">
                {lang === "en"
                  ? "Autocomplete Bangkok condos or pin your exact GPS location"
                  : "ค้นหาชื่อคอนโดอัตโนมัติพร้อมปักหมุด GPS ให้ไรเดอร์ไปรับ-ส่งแม่นยำ"}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowAddAddress(!showAddAddress)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#222945] hover:bg-[#191f36] text-white font-bold text-xs"
          >
            <Plus className="w-4 h-4 text-amber-300" />
            <span>{lang === "en" ? "Add Condo" : "เพิ่มคอนโด"}</span>
          </button>
        </div>

        {showAddAddress && (
          <form
            onSubmit={handleAddAddress}
            className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3"
          >
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">
                  {lang === "en" ? "Address Label" : "ป้ายกำกับที่อยู่"}
                </label>
                <input
                  type="text"
                  value={addrLabel}
                  onChange={(e) => setAddrLabel(e.target.value)}
                  placeholder="Home Condo / Office"
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-bold text-slate-600 mb-1">
                  {lang === "en" ? "Room / Unit No. *" : "เลขห้อง *"}
                </label>
                <input
                  type="text"
                  value={addrRoom}
                  onChange={(e) => setAddrRoom(e.target.value)}
                  placeholder="e.g. 12A / 88/12"
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-sm"
                />
              </div>
            </div>

            <PortalCondoPicker
              lang={lang}
              condoName={addrCondo}
              onChangeCondoName={setAddrCondo}
              addressText={addrStreet}
              onChangeAddressText={setAddrStreet}
              latitude={addrLat}
              longitude={addrLng}
              onChangeCoords={(lat, lng) => {
                setAddrLat(lat);
                setAddrLng(lng);
              }}
              pois={pois}
            />

            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1">
                {lang === "en"
                  ? "Street / Soi / Tower / Juristic Desk Note"
                  : "ถนน / ซอย / อาคาร / จุดฝากนิติบุคคล"}
              </label>
              <input
                type="text"
                value={addrStreet}
                onChange={(e) => setAddrStreet(e.target.value)}
                placeholder="e.g. Sukhumvit 55, Tower B Juristic Lobby"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAddAddress(false)}
                className="px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 bg-white"
              >
                {lang === "en" ? "Cancel" : "ยกเลิก"}
              </button>
              <button
                type="submit"
                disabled={savingAddress}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold"
              >
                {savingAddress
                  ? "Saving..."
                  : lang === "en"
                  ? "Save Condo Address"
                  : "บันทึกที่อยู่"}
              </button>
            </div>
          </form>
        )}

        <div className="space-y-2.5">
          {addresses.length === 0 ? (
            <div className="text-center py-6 text-xs text-slate-400">
              {customer?.defaultAddress
                ? `Default: ${customer.defaultAddress} ${
                    customer.roomNo ? `(Room ${customer.roomNo})` : ""
                  }`
                : lang === "en"
                ? "No saved addresses yet."
                : "ยังไม่มีที่อยู่ที่บันทึกไว้"}
            </div>
          ) : (
            addresses.map((addr) => (
              <div
                key={addr.id}
                className={`p-3.5 rounded-2xl border flex items-center justify-between gap-3 ${
                  addr.isPrimary
                    ? "border-sky-300 bg-sky-50/40"
                    : "border-slate-200"
                }`}
              >
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-slate-900 text-sm inline-flex items-center gap-1">
                      <Building2 className="w-3.5 h-3.5 text-sky-600" />
                      {addr.placeName || addr.label}
                    </span>
                    {addr.roomNumber && (
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-xs font-bold">
                        Room {addr.roomNumber}
                      </span>
                    )}
                    {addr.isPrimary && (
                      <span className="px-2 py-0.5 rounded-full bg-sky-100 text-sky-700 text-[10px] font-bold">
                        {lang === "en" ? "Primary" : "ที่อยู่หลัก"}
                      </span>
                    )}
                    {addr.latitude && addr.longitude && (
                      <a
                        href={`https://www.google.com/maps?q=${addr.latitude},${addr.longitude}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold hover:underline"
                      >
                        GPS Pin ↗
                      </a>
                    )}
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    {addr.address}
                  </div>
                </div>

                <div className="flex items-center gap-1.5">
                  {!addr.isPrimary && (
                    <button
                      type="button"
                      onClick={() => handleSetPrimaryAddress(addr.id)}
                      className="p-2 rounded-lg text-slate-400 hover:text-sky-600 hover:bg-sky-50"
                      title="Set as Primary"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleDeleteAddress(addr.id)}
                    className="p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                    title="Delete"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* 4. Security / Change PIN */}
      <form
        onSubmit={handleChangePassword}
        className="bg-white rounded-3xl border border-slate-200/90 shadow-xs p-5 sm:p-6 space-y-4"
      >
        <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
          <div className="w-9 h-9 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center">
            <Lock className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-extrabold text-slate-900 text-base">
              {lang === "en" ? "Change PIN / Password" : "เปลี่ยนรหัสผ่าน / PIN"}
            </h2>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <input
            type="password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            placeholder={
              lang === "en" ? "Current PIN / Password" : "รหัสผ่านปัจจุบัน"
            }
            className="px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm"
          />
          <input
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder={
              lang === "en"
                ? "New PIN / Password (4+ chars)"
                : "รหัสผ่านใหม่ (4 ตัวขึ้นไป)"
            }
            className="px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm"
          />
          <button
            type="submit"
            disabled={savingPassword || !newPassword}
            className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs disabled:opacity-50"
          >
            {savingPassword
              ? "Updating..."
              : lang === "en"
              ? "Update PIN"
              : "อัปเดตรหัสผ่าน"}
          </button>
        </div>
      </form>
    </div>
  );
}
