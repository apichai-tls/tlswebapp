"use client";

import React, { useState, useEffect, useRef, useMemo, useSyncExternalStore } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Phone,
  User,
  MapPin,
  DoorClosed,
  ChevronDown,
  Search,
  Loader2,
  ArrowLeft,
  CheckCircle2,
  UserPlus,
  UserCheck,
  AlertCircle,
  X,
  ArrowLeftRight,
  Database,
  Globe,
} from "lucide-react";
import { toast } from "sonner";
import { COUNTRY_CODES } from "@/lib/country-codes";
import { lookupCustomerByPhoneAction, addCustomerAddressAction } from "@/actions/db";
import { ensurePoisLoaded } from "@/lib/api";
import { customerStore, poiStore, type Customer } from "@/lib/store";
import { searchLocation, type SearchResult } from "@/lib/map-api";

export interface WalkinCustomerPopupProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  branchId?: string | null;
  branchName?: string | null;
  initialRoomNo?: string | null;
  onSelectCustomer: (customer: Customer) => void;
  onOpenFullCrmForm?: () => void;
  previewOnly?: boolean;
}

const POPULAR_COUNTRIES = [
  { code: "+66", flag: "🇹🇭", label: "TH" },
  { code: "+44", flag: "🇬🇧", label: "UK" },
  { code: "+1", flag: "🇺🇸", label: "US" },
  { code: "+61", flag: "🇦🇺", label: "AU" },
  { code: "+65", flag: "🇸🇬", label: "SG" },
  { code: "+852", flag: "🇭🇰", label: "HK" },
  { code: "+49", flag: "🇩🇪", label: "DE" },
  { code: "+33", flag: "🇫🇷", label: "FR" },
  { code: "+7", flag: "🇷🇺", label: "RU" },
];

function parsePhoneParts(raw?: string | null): { code: string; local: string } {
  const s = String(raw || "").trim();
  if (!s || s === "-") return { code: "+66", local: "" };
  if (s.startsWith("+")) {
    const spaceIdx = s.indexOf(" ");
    if (spaceIdx > 0) {
      return {
        code: s.slice(0, spaceIdx),
        local: s.slice(spaceIdx + 1).trim(),
      };
    }
    const digitsOnly = s.replace(/\D/g, "");
    const sortedCodes = [...COUNTRY_CODES]
      .map((c) => c.code.replace(/\D/g, ""))
      .filter(Boolean)
      .sort((a, b) => b.length - a.length);
    const matched = sortedCodes.find((cc) => digitsOnly.startsWith(cc));
    if (matched) {
      return {
        code: `+${matched}`,
        local: digitsOnly.slice(matched.length),
      };
    }
  }
  return { code: "+66", local: s };
}

function cleanDisplayAddress(raw?: string | null): string {
  const s = String(raw || "").trim();
  if (!s || s === "-" || s === "--") return "";
  return s.replace(/\s*\(Room\s*[^)]+\)\s*$/i, "").trim();
}

function cleanDisplayRoom(customer?: Customer | null): string {
  if (!customer) return "";
  const direct = String(customer.roomNo || "").trim();
  if (direct && direct !== "-") return direct;
  const sec = String(customer.secondaryAddress || "").trim();
  if (sec && sec !== "-") {
    const stripped = sec.replace(/^Room\s+/i, "").trim();
    if (stripped && stripped !== "-") return stripped;
  }
  return "";
}

function formatFullPhone(code: string, local: string): string {
  const cleanLocal = local.replace(/[^\d\s-]/g, "").trim();
  if (!cleanLocal) return "";
  const codeDigits = String(code || "").replace(/\D/g, "");
  const cleanCode = codeDigits ? `+${codeDigits}` : "+66";
  return `${cleanCode} ${cleanLocal}`;
}

interface LargeCountryCodePickerProps {
  value: string;
  onChange: (code: string) => void;
  heightClass?: string;
  largeDisplay?: boolean;
}

function LargeCountryCodePicker({
  value,
  onChange,
  heightClass = "h-[120px] sm:h-[144px] lg:h-[168px]",
  largeDisplay = false,
}: LargeCountryCodePickerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        if (!value || value === "+") {
          onChange("+66");
        }
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [isOpen, value, onChange]);

  const selected = useMemo(
    () =>
      COUNTRY_CODES.find((c) => c.code === value) || {
        code: value || "+66",
        country: "Custom",
        flag: "🌐",
      },
    [value]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return COUNTRY_CODES;
    return COUNTRY_CODES.filter(
      (c) =>
        c.country.toLowerCase().includes(q) ||
        c.code.toLowerCase().includes(q)
    );
  }, [search]);

  return (
    <div className="relative shrink-0" ref={containerRef}>
      <div
        className={`${heightClass} ${
          largeDisplay
            ? "px-5 sm:px-7 gap-3 sm:gap-4 rounded-3xl"
            : "px-4 sm:px-5 gap-2.5 rounded-3xl"
        } border-2 border-slate-200 bg-slate-50 focus-within:bg-white focus-within:border-indigo-500 flex items-center transition-colors`}
      >
        <span
          className={`${
            largeDisplay
              ? "text-4xl sm:text-5xl lg:text-6xl"
              : "text-4xl sm:text-5xl"
          } leading-none select-none shrink-0`}
        >
          {selected.flag}
        </span>
        <input
          type="text"
          inputMode="tel"
          autoComplete="off"
          value={value}
          placeholder="+66"
          aria-label="Country code"
          onFocus={(e) => {
            setSearch("");
            setIsOpen(true);
            e.currentTarget.select();
          }}
          onChange={(e) => {
            const raw = e.target.value.replace(/[^\d+]/g, "");
            const digitsOnly = raw.replace(/\+/g, "").slice(0, 4);
            const normalized = digitsOnly
              ? `+${digitsOnly}`
              : raw.startsWith("+")
                ? "+"
                : "";
            onChange(normalized);
            setSearch(digitsOnly);
            setIsOpen(true);
          }}
          onBlur={(e) => {
            if (!containerRef.current?.contains(e.relatedTarget as Node)) {
              if (!value || value === "+") {
                onChange("+66");
              }
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setIsOpen(false);
            }
          }}
          className={
            largeDisplay
              ? "w-[4.6ch] bg-transparent outline-none font-mono text-4xl sm:text-5xl md:text-6xl lg:text-7xl font-black text-slate-900 placeholder:text-slate-400"
              : "w-[4.4ch] bg-transparent outline-none font-mono text-3xl sm:text-4xl md:text-5xl font-black text-slate-900 placeholder:text-slate-400"
          }
        />
        <button
          type="button"
          tabIndex={-1}
          onClick={() => {
            setIsOpen((prev) => !prev);
            setSearch("");
          }}
          className="p-1.5 rounded-lg hover:bg-slate-200/70 text-slate-400 hover:text-slate-700 transition-colors cursor-pointer shrink-0"
          title="Browse country codes"
        >
          <ChevronDown size={largeDisplay ? 32 : 28} />
        </button>
      </div>

      {isOpen && (
        <div className="absolute left-0 top-full mt-2 w-80 sm:w-[420px] rounded-2xl bg-white border border-slate-200 shadow-2xl z-[120] overflow-hidden">
          <div className="p-3 border-b border-slate-100 bg-slate-50 flex items-center gap-2.5">
            <Search size={18} className="text-slate-400 shrink-0" />
            <input
              type="text"
              autoComplete="off"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search country or code..."
              className="w-full bg-transparent text-lg py-1.5 font-medium outline-none"
            />
          </div>
          <div className="max-h-72 overflow-y-auto p-1.5">
            {filtered.length === 0 ? (
              <div className="py-4 text-center text-base text-slate-400">
                No matching country
              </div>
            ) : (
              filtered.map((c) => (
                <button
                  key={`${c.code}-${c.country}`}
                  type="button"
                  onClick={() => {
                    onChange(c.code);
                    setIsOpen(false);
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-4 py-3.5 rounded-xl text-lg font-semibold transition-colors cursor-pointer ${
                    c.code === value
                      ? "bg-indigo-50 text-indigo-700"
                      : "text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  <span className="flex items-center gap-3 truncate">
                    <span className="text-2xl leading-none">{c.flag}</span>
                    <span className="truncate">{c.country}</span>
                  </span>
                  <span className="font-mono text-base text-slate-500 shrink-0">
                    {c.code}
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

interface AddressSearchOverlayProps {
  initialValue: string;
  localData: (SearchResult & { isLocal?: boolean })[];
  onSelectLocation: (loc: SearchResult & { isLocal?: boolean }) => void;
  onUseCustomText: (text: string) => void;
  onClose: () => void;
}

function AddressSearchOverlay({
  initialValue,
  localData,
  onSelectLocation,
  onUseCustomText,
  onClose,
}: AddressSearchOverlayProps) {
  const [query, setQuery] = useState(initialValue);
  const [googleResults, setGoogleResults] = useState<SearchResult[]>([]);
  const [hasSearchedGoogle, setHasSearchedGoogle] = useState(false);
  const [loading, setLoading] = useState(false);

  const trimmed = query.trim();
  const localResults = useMemo(() => {
    if (trimmed.length < 2) return [];
    const terms = trimmed.toLowerCase().split(/\s+/);
    return localData
      .filter((item) => {
        const target = `${item.name} ${item.address}`.toLowerCase();
        return terms.every((t) => target.includes(t));
      })
      .slice(0, 15);
  }, [localData, trimmed]);

  const combinedResults = useMemo(() => {
    const merged: (SearchResult & { isLocal?: boolean })[] = [...localResults];
    for (const g of googleResults) {
      const gName = g.name.toLowerCase().trim();
      if (!merged.some((m) => m.name.toLowerCase().trim() === gName)) {
        merged.push(g);
      }
    }
    return merged;
  }, [localResults, googleResults]);

  const handleManualGoogleSearch = async () => {
    if (trimmed.length < 3 || loading) return;
    setLoading(true);
    try {
      const data = await searchLocation(trimmed, true);
      setGoogleResults(Array.isArray(data) ? data : []);
      setHasSearchedGoogle(true);
    } catch {
      setGoogleResults([]);
      setHasSearchedGoogle(true);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="absolute inset-0 z-[80] bg-white flex flex-col">
      <div className="h-2 shrink-0 bg-gradient-to-r from-indigo-600 via-blue-600 to-emerald-500" />

      {/* Overlay Header */}
      <div className="px-6 sm:px-10 py-4 border-b border-slate-100 flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3.5 min-w-0">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-2 h-12 px-5 rounded-2xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-base sm:text-lg font-bold text-slate-800 transition-colors cursor-pointer shrink-0"
          >
            <ArrowLeft size={20} />
            <span>Back</span>
          </button>
          <h3 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight truncate">
            Select Hotel / Address
          </h3>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="w-11 h-11 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-500 hover:text-slate-900 flex items-center justify-center transition-colors cursor-pointer shrink-0"
          aria-label="Close address search"
        >
          <X size={22} />
        </button>
      </div>

      {/* Search Bar Row */}
      <div className="px-6 sm:px-10 py-5 border-b border-slate-100 bg-slate-50/70 shrink-0">
        <div className="flex flex-col sm:flex-row items-stretch gap-3.5">
          <div className="relative flex-1">
            <Search
              size={30}
              className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
            />
            <Input
              type="text"
              autoComplete="off"
              autoFocus
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setGoogleResults([]);
                setHasSearchedGoogle(false);
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.stopPropagation();
                  onClose();
                } else if (e.key === "Enter" && trimmed.length > 0) {
                  e.preventDefault();
                  onUseCustomText(trimmed);
                }
              }}
              placeholder="Search hotel, condo, or street name..."
              className="h-[80px] sm:h-[96px] pl-16 pr-16 rounded-3xl border-2 border-indigo-300 focus:border-indigo-600 bg-white text-2xl sm:text-4xl md:text-4xl font-extrabold shadow-xs"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  setGoogleResults([]);
                  setHasSearchedGoogle(false);
                }}
                className="absolute right-4 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center transition-colors cursor-pointer"
                aria-label="Clear search"
              >
                <X size={22} />
              </button>
            )}
          </div>

          {trimmed.length > 0 && (
            <button
              type="button"
              onClick={() => onUseCustomText(trimmed)}
              className="h-[80px] sm:h-[96px] px-6 sm:px-8 max-w-full sm:max-w-[340px] rounded-3xl bg-slate-900 hover:bg-slate-800 text-white text-lg sm:text-2xl font-extrabold shrink-0 cursor-pointer transition-colors truncate"
              title={`Use "${trimmed}"`}
            >
              {trimmed.length > 18 ? "Use Typed Address" : `Use "${trimmed}"`}
            </button>
          )}
        </div>
      </div>

      {/* Scrollable Results Body */}
      <div className="flex-1 overflow-y-auto px-6 sm:px-10 py-5 space-y-3">
        {trimmed.length < 2 ? (
          <div className="h-full min-h-[220px] flex flex-col items-center justify-center text-center gap-3 text-slate-400">
            <MapPin size={52} className="text-slate-300" />
            <p className="text-xl sm:text-2xl font-bold text-slate-500">
              Type a hotel, condo, or street name to search (at least 2 characters)
            </p>
            {localData.length > 0 && (
              <p className="text-base sm:text-lg font-medium text-slate-400">
                {localData.length.toLocaleString()} saved locations ready for instant search
              </p>
            )}
          </div>
        ) : (
          <>
            {!hasSearchedGoogle && trimmed.length >= 3 && (
              <button
                type="button"
                disabled={loading}
                onClick={handleManualGoogleSearch}
                className="h-[76px] sm:h-[84px] w-full px-6 rounded-2xl bg-indigo-50 hover:bg-indigo-100 border-2 border-indigo-200 text-indigo-700 text-xl sm:text-2xl font-extrabold flex items-center justify-center gap-3 transition-colors cursor-pointer disabled:opacity-60"
              >
                {loading ? (
                  <Loader2 size={26} className="animate-spin shrink-0" />
                ) : (
                  <Globe size={26} className="shrink-0" />
                )}
                <span className="truncate">
                  Search &ldquo;{trimmed}&rdquo; on Google Maps
                </span>
              </button>
            )}

            {combinedResults.map((result, idx) => (
              <button
                key={`${result.placeId || "loc"}-${idx}`}
                type="button"
                onClick={() => onSelectLocation(result)}
                className={`w-full px-6 py-5 rounded-2xl border-2 text-left flex items-start gap-4 transition-all cursor-pointer ${
                  result.isLocal
                    ? "border-amber-100 hover:border-amber-400 hover:bg-amber-50/50 bg-white"
                    : "border-slate-100 hover:border-indigo-400 hover:bg-indigo-50/60 bg-white"
                }`}
              >
                {result.isLocal ? (
                  <Database size={28} className="mt-1 shrink-0 text-amber-500" />
                ) : (
                  <MapPin size={28} className="mt-1 shrink-0 text-indigo-500" />
                )}
                <div className="flex-1 min-w-0">
                  <p
                    className={`text-2xl sm:text-3xl font-extrabold truncate ${
                      result.isLocal ? "text-amber-950" : "text-slate-900"
                    }`}
                  >
                    {result.name}
                  </p>
                  {result.address && result.address !== result.name && (
                    <p
                      className={`text-base sm:text-lg font-medium line-clamp-2 mt-1 ${
                        result.isLocal ? "text-amber-700/80" : "text-slate-500"
                      }`}
                    >
                      {result.address}
                    </p>
                  )}
                </div>
              </button>
            ))}

            {hasSearchedGoogle && combinedResults.length === 0 && (
              <div className="py-12 px-6 text-center rounded-2xl bg-slate-50 border-2 border-dashed border-slate-200">
                <p className="text-xl sm:text-2xl font-bold text-slate-600">
                  No locations found on Google Maps
                </p>
                <p className="text-base sm:text-lg text-slate-500 mt-1.5">
                  Tap the dark button above to use your typed address.
                </p>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export function WalkinCustomerPopup({
  open,
  onOpenChange,
  branchId,
  branchName,
  initialRoomNo,
  onSelectCustomer,
  onOpenFullCrmForm,
  previewOnly = false,
}: WalkinCustomerPopupProps) {
  const pois = useSyncExternalStore(
    poiStore.subscribe,
    poiStore.getSnapshot,
    poiStore.getSnapshot
  );
  const localPois = useMemo(
    () =>
      pois.map((p) => ({
        name: p.name,
        address: p.address,
        lat: p.coords.lat,
        lng: p.coords.lng,
        placeId: p.placeId || p.id,
        isLocal: true,
      })),
    [pois]
  );

  const [step, setStep] = useState<"phone" | "details">("phone");
  const [lookupCode, setLookupCode] = useState("+66");
  const [lookupLocal, setLookupLocal] = useState("");
  const [isChecking, setIsChecking] = useState(false);

  const [foundCustomer, setFoundCustomer] = useState<Customer | null>(null);
  const [fullName, setFullName] = useState("");
  const [phoneCode, setPhoneCode] = useState("+66");
  const [phoneLocal, setPhoneLocal] = useState("");
  const [hotelAddress, setHotelAddress] = useState("");
  const [hotelCoords, setHotelCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [addressSearchOpen, setAddressSearchOpen] = useState(false);
  const [roomNo, setRoomNo] = useState("");

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (open) {
      void ensurePoisLoaded();
      setStep("phone");
      setLookupCode("+66");
      setLookupLocal("");
      setIsChecking(false);
      setFoundCustomer(null);
      setFullName("");
      setPhoneCode("+66");
      setPhoneLocal("");
      setHotelAddress("");
      setHotelCoords(null);
      setAddressSearchOpen(false);
      setRoomNo((initialRoomNo || "").trim());
      setErrorMsg(null);
      setIsSubmitting(false);
    }
  }, [open, initialRoomNo]);

  const handleLookupPhone = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setErrorMsg(null);
    const digits = lookupLocal.replace(/\D/g, "");
    if (digits.length < 6) {
      setErrorMsg("Please enter a valid phone number (at least 6 digits).");
      return;
    }

    const formatted = formatFullPhone(lookupCode, lookupLocal);

    if (previewOnly) {
      setFoundCustomer(null);
      setFullName("");
      setPhoneCode(lookupCode);
      setPhoneLocal(lookupLocal.trim());
      setHotelAddress("");
      setHotelCoords(null);
      setRoomNo((initialRoomNo || "").trim());
      setStep("details");
      return;
    }

    setIsChecking(true);
    try {
      const res = await lookupCustomerByPhoneAction(formatted);
      if (!res.success) {
        setErrorMsg(res.error || "Unable to check phone number. Please try again.");
        return;
      }

      if (res.customer) {
        const cust = res.customer as Customer;
        const parsed = parsePhoneParts(cust.phone || formatted);
        setFoundCustomer(cust);
        setFullName(String(cust.name || "").trim());
        setPhoneCode(parsed.code);
        setPhoneLocal(parsed.local);
        setHotelAddress(cleanDisplayAddress(cust.defaultAddress));
        if (
          cust.defaultCoords &&
          Number(cust.defaultCoords.lat) &&
          Number(cust.defaultCoords.lng)
        ) {
          setHotelCoords({
            lat: Number(cust.defaultCoords.lat),
            lng: Number(cust.defaultCoords.lng),
          });
        } else {
          setHotelCoords(null);
        }
        setRoomNo(cleanDisplayRoom(cust) || (initialRoomNo || "").trim());
      } else {
        setFoundCustomer(null);
        setFullName("");
        setPhoneCode(lookupCode);
        setPhoneLocal(lookupLocal.trim());
        setHotelAddress("");
        setHotelCoords(null);
        setRoomNo((initialRoomNo || "").trim());
      }
      setStep("details");
    } catch (err: any) {
      setErrorMsg(err?.message || "Unable to check phone number. Please try again.");
    } finally {
      setIsChecking(false);
    }
  };

  const handleSubmitDetails = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setErrorMsg(null);

    const trimmedName = fullName.trim();
    const digits = phoneLocal.replace(/\D/g, "");
    if (!trimmedName) {
      setErrorMsg("Please enter your full name.");
      return;
    }
    if (digits.length < 6) {
      setErrorMsg("Please enter a valid phone number (at least 6 digits).");
      return;
    }

    if (previewOnly) {
      toast.info("Preview mode — no customer data was saved.");
      onOpenChange(false);
      return;
    }

    const nextPhone = formatFullPhone(phoneCode, phoneLocal);
    const nextNameUpper = trimmedName.toUpperCase();
    const nextAddr = hotelAddress.trim();
    const nextRoom = roomNo.trim();

    setIsSubmitting(true);
    try {
      if (foundCustomer) {
        const origNameUpper = String(foundCustomer.name || "").trim().toUpperCase();
        const origPhone = String(foundCustomer.phone || "").trim();
        const origAddr = cleanDisplayAddress(foundCustomer.defaultAddress);
        const origRoom = cleanDisplayRoom(foundCustomer);
        const origLat = Number(foundCustomer.defaultCoords?.lat) || 0;
        const origLng = Number(foundCustomer.defaultCoords?.lng) || 0;
        const nextLat = hotelCoords?.lat || 0;
        const nextLng = hotelCoords?.lng || 0;

        const updates: Partial<Customer> & Record<string, any> = {};
        if (nextNameUpper !== origNameUpper) {
          updates.name = nextNameUpper;
        }
        if (nextPhone !== origPhone) {
          updates.phone = nextPhone;
          if (
            foundCustomer.isWhatsapp ||
            (foundCustomer.whatsappId && foundCustomer.whatsappId.trim() === origPhone)
          ) {
            updates.whatsappId = nextPhone;
          }
        }
        if (
          nextAddr !== origAddr ||
          Math.abs(nextLat - origLat) > 0.0001 ||
          Math.abs(nextLng - origLng) > 0.0001
        ) {
          updates.defaultAddress = nextAddr || "-";
          updates.defaultCoords = hotelCoords
            ? { lat: hotelCoords.lat, lng: hotelCoords.lng }
            : { lat: 0, lng: 0 };
        }
        if (nextRoom !== origRoom) {
          updates.roomNo = nextRoom || "";
          updates.secondaryAddress = nextRoom ? `Room ${nextRoom}` : "";
        }

        let resultCustomer: Customer = foundCustomer;
        if (Object.keys(updates).length > 0) {
          const updated = await customerStore.updateCustomer(foundCustomer.id, updates);
          resultCustomer = {
            ...foundCustomer,
            ...updates,
            ...(updated || {}),
          } as Customer;
          if (foundCustomer.id && nextAddr && nextAddr !== origAddr) {
            void addCustomerAddressAction(foundCustomer.id, {
              label: "Hotel",
              placeName: nextAddr,
              address: nextAddr,
              roomNumber: nextRoom || undefined,
              isPrimary: true,
            }).catch((addrErr) => {
              console.error("Failed to save Walk-in CustomerAddress:", addrErr);
            });
          }
          toast.success("Customer details updated and loaded.");
        } else {
          toast.success("Existing customer loaded.");
        }

        onSelectCustomer(resultCustomer);
        onOpenChange(false);
      } else {
        const created = await customerStore.addCustomer({
          name: nextNameUpper,
          phone: nextPhone,
          defaultAddress: nextAddr || "-",
          defaultCoords: hotelCoords
            ? { lat: hotelCoords.lat, lng: hotelCoords.lng }
            : { lat: 0, lng: 0 },
          roomNo: nextRoom || null,
          secondaryAddress: nextRoom ? `Room ${nextRoom}` : null,
          branchId: branchId || undefined,
          isWhatsapp: true,
          whatsappId: nextPhone,
          isNew: true,
          isMember: false,
          isVIP: false,
          isCorporate: false,
          creditBalance: 0,
          sourceSystem: "pos_walkin_popup",
        });
        if (created?.id && nextAddr) {
          void addCustomerAddressAction(created.id, {
            label: "Hotel",
            placeName: nextAddr,
            address: nextAddr,
            roomNumber: nextRoom || undefined,
            isPrimary: true,
          }).catch((addrErr) => {
            console.error("Failed to save Walk-in CustomerAddress:", addrErr);
          });
        }
        toast.success("New customer added and loaded.");
        onSelectCustomer(created as Customer);
        onOpenChange(false);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || "Failed to save customer details. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && addressSearchOpen) {
          setAddressSearchOpen(false);
          return;
        }
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent
        showCloseButton={false}
        overlayClassName="bg-slate-950/80 backdrop-blur-md"
        className="z-[60] flex flex-col gap-0 w-[94vw] sm:w-[90vw] max-w-[94vw] sm:max-w-[90vw] min-h-[84vh] max-h-[94vh] rounded-3xl p-0 overflow-hidden bg-white border border-slate-200 shadow-2xl"
      >
        <div className="h-2 shrink-0 bg-gradient-to-r from-indigo-600 via-blue-600 to-emerald-500" />

        {/* Header */}
        <DialogHeader className="px-6 sm:px-10 py-4 border-b border-slate-100 flex-row flex-wrap lg:flex-nowrap items-center justify-between gap-4 space-y-0 shrink-0">
          <div className="flex items-center gap-4 min-w-0 shrink-0">
            <div className="w-14 h-14 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shadow-sm shrink-0">
              {step === "phone" ? (
                <Phone size={28} />
              ) : foundCustomer ? (
                <UserCheck size={28} />
              ) : (
                <UserPlus size={28} />
              )}
            </div>
            <div className="min-w-0 text-left">
              <div className="flex items-center gap-2.5 flex-wrap">
                <DialogTitle className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
                  Customer Check-In
                </DialogTitle>
                {previewOnly && (
                  <span className="px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-800 text-xs font-black uppercase tracking-wider">
                    Preview
                  </span>
                )}
              </div>
              {branchName && (
                <p className="text-sm sm:text-base font-semibold text-slate-500 truncate mt-0.5">
                  {branchName}
                </p>
              )}
            </div>
          </div>

          {step === "details" && (
            <div
              className={`order-3 lg:order-2 flex-1 min-w-[280px] max-w-3xl mx-auto flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 px-4 py-2.5 rounded-2xl border ${
                foundCustomer
                  ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                  : "bg-indigo-50 border-indigo-200 text-indigo-900"
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                {foundCustomer ? (
                  <CheckCircle2 size={24} className="text-emerald-600 shrink-0" />
                ) : (
                  <UserPlus size={24} className="text-indigo-600 shrink-0" />
                )}
                <div className="min-w-0">
                  <span className="text-base sm:text-lg font-extrabold block leading-tight">
                    {foundCustomer ? "Welcome Back!" : "New Customer"}
                  </span>
                  <span className="text-xs sm:text-sm font-medium opacity-85 block truncate">
                    {foundCustomer
                      ? "Please review your details below. You may edit any field if anything changed."
                      : "Please fill in your details below to continue."}
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setAddressSearchOpen(false);
                  setStep("phone");
                  setErrorMsg(null);
                }}
                className="inline-flex items-center gap-1.5 h-10 px-4 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-sm font-bold text-slate-700 cursor-pointer shrink-0"
              >
                <ArrowLeft size={16} />
                <span>Change Phone</span>
              </button>
            </div>
          )}

          <div className="order-2 lg:order-3 flex items-center gap-2.5 shrink-0">
            {onOpenFullCrmForm && (
              <button
                type="button"
                onClick={onOpenFullCrmForm}
                className="inline-flex items-center gap-2 h-11 px-4 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-sm font-bold text-slate-600 hover:text-slate-900 transition-colors cursor-pointer"
                title="Switch to full staff CRM form"
              >
                <ArrowLeftRight size={16} />
                <span>Full CRM Form</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              className="w-11 h-11 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-500 hover:text-slate-900 flex items-center justify-center transition-colors cursor-pointer"
              aria-label="Close"
            >
              <X size={22} />
            </button>
          </div>
        </DialogHeader>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 sm:px-10 lg:px-14 py-4 sm:py-6 flex flex-col justify-center">
          <div className="w-full">
          {step === "phone" ? (
            <form onSubmit={handleLookupPhone} autoComplete="off" className="space-y-6 sm:space-y-7">
              <div className="space-y-2 text-center sm:text-left">
                <h3 className="text-4xl sm:text-5xl lg:text-6xl font-black text-slate-900 tracking-tight">
                  Enter Your Phone Number
                </h3>
                <p className="text-xl sm:text-2xl text-slate-500 font-medium">
                  We will check if you already have a profile with us.
                </p>
              </div>

              <div className="space-y-5">
                <div className="flex items-stretch gap-4">
                  <LargeCountryCodePicker
                    value={lookupCode}
                    onChange={setLookupCode}
                    heightClass="h-[120px] sm:h-[156px] lg:h-[180px]"
                    largeDisplay
                  />
                  <Input
                    type="tel"
                    inputMode="tel"
                    autoComplete="off"
                    autoFocus
                    value={lookupLocal}
                    onChange={(e) => {
                      setLookupLocal(e.target.value.replace(/[^\d\s-]/g, ""));
                      if (errorMsg) setErrorMsg(null);
                    }}
                    placeholder="081 234 5678"
                    className="h-[120px] sm:h-[156px] lg:h-[180px] flex-1 px-6 sm:px-8 rounded-3xl border-2 border-slate-200 focus:border-indigo-500 text-5xl sm:text-7xl md:text-7xl lg:text-8xl font-black tracking-wider bg-white shadow-xs"
                  />
                </div>

                {/* Quick-tap popular country codes */}
                <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-9 gap-2.5 sm:gap-3 pt-1">
                  {POPULAR_COUNTRIES.map((c) => {
                    const active = lookupCode === c.code;
                    return (
                      <button
                        key={`${c.code}-${c.label}`}
                        type="button"
                        onClick={() => setLookupCode(c.code)}
                        className={`h-14 sm:h-16 px-3 rounded-2xl text-base sm:text-lg font-bold border inline-flex items-center justify-center gap-2 transition-all cursor-pointer ${
                          active
                            ? "bg-indigo-600 text-white border-indigo-600 shadow-xs"
                            : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                        }`}
                      >
                        <span className="text-xl sm:text-2xl leading-none">{c.flag}</span>
                        <span className="font-mono">{c.code}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {errorMsg && (
                <div className="flex items-center gap-3 px-6 py-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-lg sm:text-xl font-semibold">
                  <AlertCircle size={24} className="shrink-0" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <Button
                type="submit"
                disabled={isChecking}
                className="h-[84px] sm:h-[96px] w-full rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white text-2xl sm:text-3xl font-extrabold shadow-lg shadow-indigo-500/25 cursor-pointer"
              >
                {isChecking ? (
                  <span className="inline-flex items-center gap-3">
                    <Loader2 size={28} className="animate-spin" />
                    Checking...
                  </span>
                ) : (
                  "Continue"
                )}
              </Button>
            </form>
          ) : (
            <form onSubmit={handleSubmitDetails} autoComplete="off" className="space-y-6 sm:space-y-7">
              {/* 4 Large Full-Width Inputs — 2 rows for maximum height & font size */}
              <div className="space-y-6">
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <div className="space-y-2.5">
                    <label className="text-2xl sm:text-3xl font-black text-slate-800 flex items-center gap-2.5">
                      <User size={28} className="text-indigo-600" />
                      <span>
                        Full Name <span className="text-rose-500">*</span>
                      </span>
                    </label>
                    <Input
                      type="text"
                      autoComplete="off"
                      autoFocus={!foundCustomer}
                      value={fullName}
                      onChange={(e) => {
                        setFullName(e.target.value);
                        if (errorMsg) setErrorMsg(null);
                      }}
                      placeholder="e.g. John Smith"
                      className="h-[120px] sm:h-[144px] lg:h-[168px] px-6 sm:px-7 rounded-3xl border-2 border-slate-200 focus:border-indigo-500 text-4xl sm:text-5xl md:text-5xl lg:text-6xl font-black bg-white"
                    />
                  </div>

                  <div className="space-y-2.5">
                    <label className="text-2xl sm:text-3xl font-black text-slate-800 flex items-center gap-2.5">
                      <Phone size={28} className="text-indigo-600" />
                      <span>
                        Phone Number <span className="text-rose-500">*</span>
                      </span>
                    </label>
                    <div className="flex items-stretch gap-3">
                      <LargeCountryCodePicker
                        value={phoneCode}
                        onChange={setPhoneCode}
                        heightClass="h-[120px] sm:h-[144px] lg:h-[168px]"
                      />
                      <Input
                        type="tel"
                        inputMode="tel"
                        autoComplete="off"
                        value={phoneLocal}
                        onChange={(e) => {
                          setPhoneLocal(e.target.value.replace(/[^\d\s-]/g, ""));
                          if (errorMsg) setErrorMsg(null);
                        }}
                        placeholder="081 234 5678"
                        className="h-[120px] sm:h-[144px] lg:h-[168px] flex-1 px-6 sm:px-7 rounded-3xl border-2 border-slate-200 focus:border-indigo-500 text-4xl sm:text-5xl md:text-5xl lg:text-6xl font-black tracking-wide bg-white"
                      />
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  <div className="lg:col-span-8 space-y-2.5">
                    <label className="text-2xl sm:text-3xl font-black text-slate-800 flex items-center gap-2.5">
                      <MapPin size={28} className="text-slate-400" />
                      <span>
                        Hotel / Address{" "}
                        <span className="text-slate-400 font-semibold text-xl">(Optional)</span>
                      </span>
                    </label>
                    <button
                      type="button"
                      onClick={() => setAddressSearchOpen(true)}
                      className="h-[120px] sm:h-[144px] lg:h-[168px] w-full px-6 sm:px-7 rounded-3xl border-2 border-slate-200 hover:border-indigo-400 focus:border-indigo-500 bg-white flex items-center justify-between gap-4 text-left transition-colors cursor-pointer"
                    >
                      <span
                        className={`flex-1 min-w-0 truncate text-4xl sm:text-5xl md:text-5xl lg:text-6xl font-black ${
                          hotelAddress.trim() ? "text-slate-900" : "text-slate-400"
                        }`}
                      >
                        {hotelAddress.trim() || "Tap to search hotel / address..."}
                      </span>
                      <div className="flex items-center gap-3 shrink-0">
                        {hotelCoords && hotelAddress.trim() && (
                          <CheckCircle2 size={32} className="text-emerald-600" />
                        )}
                        {hotelAddress.trim() ? (
                          <span
                            role="button"
                            tabIndex={0}
                            aria-label="Clear address"
                            onClick={(e) => {
                              e.stopPropagation();
                              setHotelAddress("");
                              setHotelCoords(null);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                e.stopPropagation();
                                setHotelAddress("");
                                setHotelCoords(null);
                              }
                            }}
                            className="w-12 h-12 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center transition-colors"
                          >
                            <X size={24} />
                          </span>
                        ) : (
                          <Search size={32} className="text-slate-400" />
                        )}
                      </div>
                    </button>
                  </div>

                  <div className="lg:col-span-4 space-y-2.5">
                    <label className="text-2xl sm:text-3xl font-black text-slate-800 flex items-center gap-2.5">
                      <DoorClosed size={28} className="text-slate-400" />
                      <span>
                        Room No.{" "}
                        <span className="text-slate-400 font-semibold text-xl">(Optional)</span>
                      </span>
                    </label>
                    <Input
                      type="text"
                      autoComplete="off"
                      value={roomNo}
                      onChange={(e) => setRoomNo(e.target.value)}
                      placeholder="e.g. 1204"
                      className="h-[120px] sm:h-[144px] lg:h-[168px] px-6 sm:px-7 rounded-3xl border-2 border-slate-200 focus:border-indigo-500 text-4xl sm:text-5xl md:text-5xl lg:text-6xl font-black bg-white"
                    />
                  </div>
                </div>
              </div>

              {errorMsg && (
                <div className="flex items-center gap-3 px-6 py-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-lg sm:text-xl font-semibold">
                  <AlertCircle size={24} className="shrink-0" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <Button
                type="submit"
                disabled={isSubmitting}
                className={`h-[104px] sm:h-[120px] w-full rounded-3xl text-white text-3xl sm:text-4xl lg:text-5xl font-black shadow-lg cursor-pointer ${
                  foundCustomer
                    ? "bg-emerald-600 hover:bg-emerald-700 shadow-emerald-500/20"
                    : "bg-indigo-600 hover:bg-indigo-700 shadow-indigo-500/20"
                }`}
              >
                {isSubmitting ? (
                  <span className="inline-flex items-center gap-3">
                    <Loader2 size={28} className="animate-spin" />
                    Saving...
                  </span>
                ) : foundCustomer ? (
                  "Confirm & Continue"
                ) : (
                  "Submit & Continue"
                )}
              </Button>
            </form>
          )}
          </div>
        </div>

        {addressSearchOpen && (
          <AddressSearchOverlay
            initialValue={hotelAddress}
            localData={localPois}
            onSelectLocation={(loc) => {
              setHotelAddress(loc.name);
              setHotelCoords({ lat: loc.lat, lng: loc.lng });
              setAddressSearchOpen(false);
            }}
            onUseCustomText={(text) => {
              if (text.trim() !== hotelAddress.trim()) {
                setHotelCoords(null);
              }
              setHotelAddress(text.trim());
              setAddressSearchOpen(false);
            }}
            onClose={() => setAddressSearchOpen(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
