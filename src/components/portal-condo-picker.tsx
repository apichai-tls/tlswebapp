"use client";

import React, { useState, useEffect, useRef } from "react";
import { useCustomerAuth } from "@/providers/customer-auth-provider";
import { Building2, MapPin, Navigation, Loader2, CheckCircle2, Search } from "lucide-react";

export interface CondoPOI {
  id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
}

interface PortalCondoPickerProps {
  lang: "en" | "th";
  condoName: string;
  onChangeCondoName: (val: string) => void;
  addressText: string;
  onChangeAddressText: (val: string) => void;
  latitude: number | null;
  longitude: number | null;
  onChangeCoords: (lat: number | null, lng: number | null) => void;
  pois?: CondoPOI[];
}

export function PortalCondoPicker({
  lang,
  condoName,
  onChangeCondoName,
  addressText,
  onChangeAddressText,
  latitude,
  longitude,
  onChangeCoords,
  pois = [],
}: PortalCondoPickerProps) {
  const { portalFetch } = useCustomerAuth();
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [locatingGps, setLocatingGps] = useState(false);
  const [remotePois, setRemotePois] = useState<CondoPOI[]>([]);
  const [searchingRemote, setSearchingRemote] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  // Debounced server search across all 2,878 Bangkok POIs
  useEffect(() => {
    const q = condoName.trim();
    if (q.length < 2) {
      setRemotePois([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      setSearchingRemote(true);
      try {
        const res = await portalFetch(
          `/api/portal/catalog?q=${encodeURIComponent(q)}`,
          { cache: "no-store" }
        );
        if (res.ok && !cancelled) {
          const data = await res.json();
          if (Array.isArray(data?.pois)) {
            setRemotePois(data.pois);
          }
        }
      } catch {
      } finally {
        if (!cancelled) setSearchingRemote(false);
      }
    }, 220);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [condoName, portalFetch]);

  const filteredPois = React.useMemo(() => {
    const q = condoName.trim().toLowerCase();
    if (!q) return pois.slice(0, 8);
    const terms = q.split(/\s+/);
    const combined = [...remotePois, ...pois];
    const seen = new Set<string>();
    const matches: CondoPOI[] = [];
    for (const p of combined) {
      if (seen.has(p.id)) continue;
      const hay = `${p.name} ${p.address}`.toLowerCase();
      if (terms.every((t) => hay.includes(t))) {
        seen.add(p.id);
        matches.push(p);
        if (matches.length >= 12) break;
      }
    }
    return matches;
  }, [condoName, pois, remotePois]);

  const handleUseCurrentGps = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      return;
    }
    setLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        onChangeCoords(lat, lng);
        setLocatingGps(false);
      },
      () => {
        onChangeCoords(13.736717, 100.563186);
        setLocatingGps(false);
      },
      { enableHighAccuracy: true, timeout: 6000 }
    );
  };

  return (
    <div ref={containerRef} className="space-y-3">
      <div className="relative">
        <div className="flex items-center justify-between mb-1">
          <label className="block text-xs font-bold text-slate-600">
            <Building2 className="w-3.5 h-3.5 inline mr-1 text-sky-600" />
            {lang === "en"
              ? "Condo / Building / Hotel Name *"
              : "ค้นหาชื่อคอนโด / อาคาร / โรงแรม *"}
          </label>
          <button
            type="button"
            onClick={handleUseCurrentGps}
            disabled={locatingGps}
            className="inline-flex items-center gap-1 text-[11px] font-bold text-sky-600 hover:text-sky-700"
          >
            {locatingGps ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <Navigation className="w-3 h-3" />
            )}
            <span>
              {lang === "en" ? "Pin Current GPS" : "ปักหมุด GPS ปัจจุบัน"}
            </span>
          </button>
        </div>

        <div className="relative">
          <input
            type="text"
            value={condoName}
            onFocus={() => setDropdownOpen(true)}
            onChange={(e) => {
              onChangeCondoName(e.target.value);
              setDropdownOpen(true);
            }}
            placeholder={
              lang === "en"
                ? "Type to search condo (e.g. Park Origin, Noble, Ideo...)"
                : "พิมพ์ชื่อคอนโดเพื่อค้นหาอัตโนมัติ (เช่น Park Origin, Noble...)"
            }
            className="w-full pl-3.5 pr-9 py-2.5 rounded-xl border border-slate-200 bg-white text-sm font-medium focus:border-sky-500 outline-none"
            required
          />
          {searchingRemote ? (
            <Loader2 className="w-4 h-4 text-sky-600 animate-spin absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          ) : (
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          )}
        </div>

        {dropdownOpen && filteredPois.length > 0 && (
          <div className="absolute z-50 left-0 right-0 mt-1 bg-white rounded-2xl border border-slate-200 shadow-xl max-h-56 overflow-y-auto divide-y divide-slate-100">
            <div className="px-3 py-1.5 bg-slate-50 text-[10px] font-extrabold uppercase tracking-wider text-slate-400 flex items-center justify-between">
              <span>
                {lang === "en"
                  ? "Verified Bangkok Condos & Buildings"
                  : "รายชื่อคอนโดและอาคารในระบบ"}
              </span>
              <span>{filteredPois.length}</span>
            </div>
            {filteredPois.map((poi) => (
              <button
                key={poi.id}
                type="button"
                onClick={() => {
                  onChangeCondoName(poi.name);
                  if (poi.address && poi.address !== poi.name) {
                    onChangeAddressText(poi.address);
                  }
                  if (poi.lat && poi.lng) {
                    onChangeCoords(poi.lat, poi.lng);
                  }
                  setDropdownOpen(false);
                }}
                className="w-full text-left px-3.5 py-2.5 hover:bg-sky-50/70 transition-colors flex items-start gap-2.5"
              >
                <MapPin className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-bold text-slate-900 truncate">
                    {poi.name}
                  </div>
                  {poi.address && (
                    <div className="text-[11px] text-slate-500 truncate">
                      {poi.address}
                    </div>
                  )}
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* GPS Pin Status & Interactive Map Preview */}
      {latitude && longitude && (
        <div className="rounded-2xl border border-sky-200 bg-sky-50/50 p-2.5 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <div className="flex items-center gap-1.5 font-bold text-sky-800">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
              <span>
                {lang === "en" ? "GPS Pin Locked" : "ปักหมุดพิกัด GPS แล้ว"}
              </span>
              <span className="text-[10px] font-mono text-slate-500">
                ({latitude.toFixed(4)}, {longitude.toFixed(4)})
              </span>
            </div>
            <a
              href={`https://www.google.com/maps?q=${latitude},${longitude}`}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[11px] font-bold text-sky-600 hover:underline"
            >
              {lang === "en" ? "View on Google Maps ↗" : "เปิดดูแผนที่ ↗"}
            </a>
          </div>
          <div className="w-full h-32 rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
            <iframe
              title="Condo GPS Pin"
              width="100%"
              height="100%"
              loading="lazy"
              src={`https://maps.google.com/maps?q=${latitude},${longitude}&z=16&output=embed`}
              className="border-0 w-full h-full"
            />
          </div>
        </div>
      )}
    </div>
  );
}
