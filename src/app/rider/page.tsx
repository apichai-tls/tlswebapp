"use client";

import { useState, useEffect, useRef, useMemo } from "react";
import { format, isToday, addDays, isSameDay, addMonths, isSameMonth, startOfDay, endOfDay, startOfMonth, endOfMonth } from "date-fns";
import { motion, AnimatePresence } from "framer-motion";
import { Logo } from "@/components/logo";
import { ProtectedRoute } from "@/components/protected-route";
import { addJobLogAction, updateJobAction, getRiderTransactionsAction, getJobsByIdsAction, getRiderPettyCashContextAction } from "@/actions/db";
import { RiderExpenseModal, type RiderExpenseContextData } from "@/components/rider-expense-modal";
import { getClientAuthHeaders } from "@/lib/client-auth";
import { useJobs } from "@/lib/use-jobs";
import { jobStore, Job, type AdminNoteLog } from "@/lib/store";
import { Input } from "@/components/ui/input";
import { findMatchingCustomer, isJobFullyPaid, getJobPackingCounts, getJobProcessingBranchId } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { MiniMap } from "@/components/map-loader";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
} from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  MapPin,
  Navigation,
  Route,
  Banknote,
  CheckCircle2,
  User,
  ArrowLeft,
  Truck,
  Package,
  Clock,
  MapIcon,
  X,
  Phone,
  MessageCircle,
  ExternalLink,
  ShieldCheck,
  ZoomIn,
  Image as ImageIcon,
  LogOut,
  ChevronLeft,
  ChevronRight,
  Calendar as CalendarIcon,
  Crown,
  Loader2,
  Zap,
  Info,
  CreditCard,
  Shirt,
  Layers,
  Receipt,
  Droplets,
  Wind,
  RefreshCw,
  Camera,
  Paperclip,
  AlertTriangle,
  RotateCcw,
  Download,
  Search,
  Sparkles,
  Fuel
} from "lucide-react";
import { toast } from "sonner";
import Link from "next/link";
import { useAuth } from "@/providers/auth-provider";
import { FitScreenToggle } from "@/components/fit-screen-toggle";
import { optimizeRiderRoute, calculateEstimatedDistanceKm, getTaskExpressPriorityTier } from "@/lib/route-optimizer";
import {
  compressRiderImage,
  uploadRiderPhotoWithFallback,
  revokePhotoEntries,
  type CapturedPhotoEntry,
  type RiderUploadBatchMetrics,
} from "@/lib/rider-image-upload";

// Framer Motion variants
const pageVariants = {
  initial: { opacity: 0, y: 16 },
  animate: { opacity: 1, y: 0, transition: { duration: 0.4, ease: [0, 0, 0.2, 1] as const } },
  exit: { opacity: 0, y: -16, transition: { duration: 0.2 } },
};

const cardVariants = {
  initial: { opacity: 0, y: 20, scale: 0.98 },
  animate: (i: number) => ({
    opacity: 1,
    y: 0,
    scale: 1,
    transition: {
      delay: i * 0.08,
      duration: 0.4,
      type: "spring" as const,
      stiffness: 260,
      damping: 22,
    },
  }),
  exit: { opacity: 0, y: -10, scale: 0.98, transition: { duration: 0.2 } },
};

import { useRiders } from "@/lib/use-riders";
import { riderStore, shopStore, realtimeStore } from "@/lib/store";
import { api, getClientAuthUser } from "@/lib/api";
import {
  initRiderLocalNotifications,
  dispatchRiderJobNotification,
  isAfter10AmBangkok,
  unlockRiderAlertAudio,
  startRiderBackgroundAlertService,
  stopRiderBackgroundAlertService,
  markRiderBackgroundSelfAction,
} from "@/lib/rider-notifications";
import { useCustomers } from "@/lib/use-customers";
import { useSyncExternalStore } from "react";




function extractAdminNotes(jsonStr?: string | null): { notes: AdminNoteLog[]; rawObject: any } {
  if (!jsonStr) return { notes: [], rawObject: null };
  try {
    const parsed = JSON.parse(jsonStr);
    if (Array.isArray(parsed)) {
      return { notes: parsed, rawObject: null };
    }
    if (parsed && typeof parsed === "object") {
      return {
        notes: Array.isArray(parsed.notes) ? parsed.notes : [],
        rawObject: parsed
      };
    }
  } catch {}
  return { notes: [], rawObject: null };
}

export interface RiderTask {
  taskId: string;
  job: Job;
  legType: "pickup" | "delivery";
  isCompleted: boolean;
  isActive: boolean;
  scheduledAt: Date;
  completedAt?: Date;
  targetLocation: string;
  targetCoords?: { lat: number; lng: number };
  distance: number;
  commission: number;
}

const RiderJobImages = ({ 
  jobId, 
  imageType, 
  initialValue,
  allowUpload = false
}: { 
  jobId: string, 
  imageType: 'bagImageUrl' | 'pickupProofImageUrl' | 'deliveryProofImageUrl', 
  initialValue?: string,
  allowUpload?: boolean
}) => {
  const parseUrls = (imgUrl: any): string[] => {
    if (!imgUrl) return [];
    let urls: string[] = [];
    try {
      const parsed = JSON.parse(imgUrl);
      const rawUrls = Array.isArray(parsed) ? parsed : [parsed];
      urls = rawUrls.map((u: string) => {
        if (typeof u === 'string' && !u.startsWith('http') && !u.startsWith('/')) {
          const cleanPath = u.replace(/^["'\\]+|["'\\]+$/g, '');
          return `https://storage.googleapis.com/tls-images-prod/${cleanPath}`;
        }
        return u;
      });
    } catch {
      const u = imgUrl;
      if (typeof u === 'string' && !u.startsWith('http') && !u.startsWith('/')) {
        const cleanPath = u.replace(/^["'\\]+|["'\\]+$/g, '');
        urls = [`https://storage.googleapis.com/tls-images-prod/${cleanPath}`];
      } else {
        urls = [u];
      }
    }
    return urls;
  };

  const [images, setImages] = useState<string[]>(() => parseUrls(initialValue));
  const [loading, setLoading] = useState(() => initialValue === undefined);
  const [selectedImage, setSelectedImage] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const lastKeyRef = useRef<string>(`${jobId}::${imageType}`);

  useEffect(() => {
    const currentKey = `${jobId}::${imageType}`;
    const isNewTarget = lastKeyRef.current !== currentKey;
    lastKeyRef.current = currentKey;

    // Image URLs are included in JOB_SELECT_FIELDS and synced via SSE/delta.
    if (initialValue !== undefined) {
      const parsed = parseUrls(initialValue);
      setImages(prev => {
        if (isNewTarget) return parsed;
        // Preserve any locally uploaded URLs not yet reflected in a parent's cached initialValue prop
        const merged = Array.from(new Set([...parsed, ...prev].filter(Boolean)));
        return JSON.stringify(merged) !== JSON.stringify(prev) ? merged : prev;
      });
      setLoading(false);
      return;
    }

    fetch(`/api/jobs/${jobId}/details`, { headers: { ...getClientAuthHeaders() } })
      .then(r => r.json())
      .then(data => {
        let urlData = data[imageType];
        if (imageType === 'deliveryProofImageUrl' && !urlData) {
          urlData = data.proofImageUrl;
        }
        const remoteUrls = parseUrls(urlData);
        setImages(prev => {
          if (isNewTarget) return remoteUrls;
          const merged = Array.from(new Set([...remoteUrls, ...prev].filter(Boolean)));
          return JSON.stringify(merged) !== JSON.stringify(prev) ? merged : prev;
        });
      })
      .catch(e => console.error(`Failed to load ${imageType}`, e))
      .finally(() => setLoading(false));
  }, [jobId, imageType, initialValue]);

  const handleUploadPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !jobId) return;

    setIsUploading(true);
    try {
      const actualContentType = file.type || 'image/jpeg';
      const subFolder = imageType === 'pickupProofImageUrl' ? 'proofs-pickup' : (imageType === 'deliveryProofImageUrl' ? 'proofs-delivery' : 'bags');
      const subType = `${subFolder}-${Date.now()}`;
      let publicUrl = "";

      try {
        const response = await fetch("/api/upload-url", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
          body: JSON.stringify({
            entityType: "job",
            entityId: jobId,
            subType,
            contentType: actualContentType,
          }),
        });

        if (!response.ok) throw new Error("Failed to get upload authorization");
        const data = await response.json();

        const uploadResponse = await fetch(data.uploadUrl, {
          method: "PUT",
          headers: { "Content-Type": actualContentType },
          body: file,
        });

        if (!uploadResponse.ok) throw new Error("Upload failed");
        publicUrl = data.publicUrl || data.filePath;
      } catch (gcsErr: any) {
        console.warn("[RiderJobImages] Direct GCS upload failed, falling back to /api/upload-local:", gcsErr?.message || gcsErr);
        const localFormData = new FormData();
        localFormData.append("file", file);
        localFormData.append("entityType", "job");
        localFormData.append("entityId", jobId);
        localFormData.append("subType", subType);

        const fallbackRes = await fetch("/api/upload-local", {
          method: "POST",
          headers: { ...getClientAuthHeaders() },
          body: localFormData,
        });
        if (!fallbackRes.ok) {
          const errData = await fallbackRes.json().catch(() => ({}));
          throw new Error(errData.error || "Upload fallback failed");
        }
        const fallbackData = await fallbackRes.json();
        publicUrl = fallbackData.publicUrl;
      }

      const updatedImages = Array.from(new Set([...images, publicUrl].filter(Boolean)));
      const payload: any = {
        [imageType]: JSON.stringify(updatedImages)
      };
      if (imageType === 'deliveryProofImageUrl') {
        payload.proofImageUrl = JSON.stringify(updatedImages);
      }

      await jobStore.updateJobDetails(jobId, payload);
      setImages(updatedImages);
      toast.success("Photo uploaded successfully! 📸");
    } catch (err: any) {
      console.error(err);
      toast.error("Failed to upload photo: " + (err.message || "Unknown error"));
    } finally {
      setIsUploading(false);
      if (e.target) e.target.value = "";
    }
  };

  if (loading && images.length === 0) return <div className="text-xs text-slate-400 mt-2">Loading images...</div>;
  if (images.length === 0 && !allowUpload) return null;

  return (
    <>
      <div className="mt-1.5 flex gap-2 overflow-x-auto pb-1.5 snap-x items-center">
        {images.map((url, idx) => (
          <div 
            key={idx} 
            className="w-16 h-16 sm:w-20 sm:h-20 rounded-xl border border-slate-200 overflow-hidden shadow-sm shrink-0 bg-slate-100 snap-center relative group cursor-pointer"
            onClick={() => setSelectedImage(url)}
          >
            <div className="absolute inset-0 bg-black/0 hover:bg-black/20 transition-colors flex items-center justify-center">
              <ZoomIn className="text-white opacity-0 hover:opacity-100 transition-opacity drop-shadow-md pointer-events-none" size={32} />
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={url} alt={`Image ${idx}`} className="w-full h-full object-cover" />
          </div>
        ))}

        {allowUpload && (
          <>
            <input 
              type="file" 
              accept="image/*" 
              ref={uploadInputRef} 
              className="hidden" 
              onChange={handleUploadPhoto} 
            />
            <button
              type="button"
              disabled={isUploading}
              onClick={() => uploadInputRef.current?.click()}
              className="w-16 h-16 sm:w-20 sm:h-20 rounded-xl border-2 border-dashed border-slate-300 hover:border-indigo-400 bg-white hover:bg-indigo-50/50 flex flex-col items-center justify-center text-slate-400 hover:text-indigo-600 transition-colors shrink-0 snap-center shadow-xs"
            >
              {isUploading ? (
                <Loader2 size={18} className="animate-spin text-indigo-600" />
              ) : (
                <>
                  <Camera size={18} />
                  <span className="text-[9px] font-bold mt-1">+ Add Photo</span>
                </>
              )}
            </button>
          </>
        )}
      </div>

      <Dialog open={!!selectedImage} onOpenChange={(open) => !open && setSelectedImage(null)}>
        <DialogContent className="max-w-3xl w-full h-[100dvh] sm:h-auto sm:w-[95vw] p-0 overflow-hidden bg-black/95 sm:bg-black/95 border-none rounded-none sm:rounded-2xl z-[100] flex flex-col justify-center items-center">
          <div className="relative w-full h-full sm:h-[85vh] flex items-center justify-center p-2 sm:p-0">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {selectedImage && <img src={selectedImage} alt="Full screen preview" className="max-w-full max-h-full object-contain pointer-events-none" />}
            <Button 
              variant="ghost" 
              className="absolute top-4 right-4 sm:top-2 sm:right-2 text-white bg-black/40 hover:bg-black/60 rounded-full w-10 h-10 p-0 flex items-center justify-center shadow-lg backdrop-blur-sm"
              onClick={() => setSelectedImage(null)}
            >
              <X size={24} />
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
};

export interface RiderTask {
  taskId: string;
  job: Job;
  legType: "pickup" | "delivery";
  isCompleted: boolean;
  isActive: boolean;
  scheduledAt: Date;
  completedAt?: Date;
  targetLocation: string;
  targetCoords?: { lat: number; lng: number };
  distance: number;
  commission: number;
}


function RiderJobCard({ task, customer, onClick, showCommission, isHistory = false, branchName, processingBranchName, stopNumber, distanceFromPrevKm }: { task: RiderTask, customer: any, onClick: () => void, showCommission: boolean, isHistory?: boolean, branchName?: string, processingBranchName?: string, stopNumber?: number, distanceFromPrevKm?: number }) {
  const job = task.job;
  const legType = task.legType;
  const customerIsVip = customer?.isVIP || false;
  const customerIsMember = customer?.isMember || false;

  // Date parsing
  const displayDate = task.scheduledAt ? new Date(task.scheduledAt) : new Date();
  const formattedTime = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(displayDate);
  const targetLocation = task.targetLocation;

  // Format pure branch name (compact single-line)
  const formattedBranch = (() => {
    if (!branchName) return null;
    const match = branchName.match(/\(([^)]+)\)/);
    const clean = match ? match[1].trim() : branchName.replace(/^That Laundry Shop\s*\(?/i, '').replace(/\)$/, '').trim();
    return clean.length > 14 ? clean.slice(0, 14) + '…' : clean;
  })();

  const formattedProcessingBranch = (() => {
    if (!processingBranchName || processingBranchName === branchName) return null;
    const match = processingBranchName.match(/\(([^)]+)\)/);
    const clean = match ? match[1].trim() : processingBranchName.replace(/^That Laundry Shop\s*\(?/i, '').replace(/\)$/, '').trim();
    return clean.length > 14 ? clean.slice(0, 14) + '…' : clean;
  })();

  // Parse Remark for specific tags
  const remarks = job.remark ? job.remark.split(" | ") : [];
  const isExpress50 = remarks.some(r => r.includes("Express 50%"));
  const isExpress100 = remarks.some(r => r.includes("Express 100%"));

  // Find Leg specific instruction (Pickup / Delivery)
  const legInstruction = remarks.find(r =>
    legType === 'pickup'
      ? (r.startsWith('ไปรับ:') || r.startsWith('Pickup:'))
      : (r.startsWith('ไปส่ง:') || r.startsWith('Delivery:'))
  );

  // Clean human remark string (filter out all system/billing tags)
  const cleanRemark = remarks.filter(r => {
    const t = r.trim();
    if (!t) return false;
    if (t.startsWith("Proforma:")) return false;
    if (t.startsWith("Discount:")) return false;
    if (t.startsWith("VAT:")) return false;
    if (t.startsWith("Promo:")) return false;
    if (t.startsWith("Req Tax Inv")) return false;
    if (t.startsWith("Free Delivery")) return false;
    if (t.includes("Express 50%") || t.includes("Express 100%") || t.startsWith("Express")) return false;
    if (t.startsWith("ไปรับ:") || t.startsWith("Pickup:")) return false;
    if (t.startsWith("ไปส่ง:") || t.startsWith("Delivery:")) return false;
    if (t.startsWith("[Noname Web Booking]")) return false;
    if (t.startsWith("TimeSlot:")) return false;
    if (t.startsWith("Services:")) return false;
    if (t.includes("อนุญาตให้ฝากนิติบุคคลได้")) return false;
    return true;
  }).map(r => r.replace(/^Note:\s*/i, "").trim()).filter(Boolean).join(" | ");

  const isWalkIn = job.source === 'pos' || (job.type as string) === 'in_store';
  const isPaidEffective = isJobFullyPaid(job) || (isWalkIn ? Boolean(job.isShopPaid) : Boolean(job.isPaid));
  const isCash = job.paymentChannel === "Cash / COD" || (job.paymentMethod || "").toLowerCase() === "cash";
  const needsCashCollection = isCash && !isPaidEffective && legType === "delivery";

  const rawNotesObj = extractAdminNotes(job.adminNotesJson).rawObject;
  const isLoadedOnVehicle = Boolean(
    rawNotesObj?.deliveryLoadedOnVehicleAt ||
    (Array.isArray(rawNotesObj?.deliveryLoadedImageUrls) && rawNotesObj.deliveryLoadedImageUrls.length > 0)
  );

  return (
    <div
      onClick={onClick}
      className={`group relative rounded-2xl bg-white border border-slate-200/90 border-l-4 shadow-xs cursor-pointer transition-all hover:shadow-md active:scale-[0.99] overflow-hidden ${
        legType === 'pickup'
          ? 'border-l-amber-500 hover:border-amber-300'
          : 'border-l-emerald-500 hover:border-emerald-300'
      } ${
        (job.status === "completed" || isHistory) ? "opacity-70 grayscale-[0.15]" : ""
      }`}
    >
      <div className="p-3.5 space-y-2.5">
        {/* Top Row: Stop Badge + Order ID + Branch on Left | Leg Type + Commission on Right */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
            {stopNumber && (
              <span className="inline-flex items-center gap-1 bg-indigo-600 text-white text-[11px] font-black px-2 py-0.5 rounded-lg shadow-2xs whitespace-nowrap shrink-0">
                <span>#{stopNumber}</span>
                {distanceFromPrevKm !== undefined && (
                  <span className="text-[10px] font-semibold text-indigo-100 border-l border-indigo-400/50 pl-1">
                    +{distanceFromPrevKm} km
                  </span>
                )}
              </span>
            )}
            <span className="text-xs font-bold font-mono text-slate-500 whitespace-nowrap">
              #{job.id.split('-')[0].toUpperCase()}
            </span>
            {formattedBranch && (
              <span
                className="text-slate-600 bg-slate-100 border border-slate-200/80 px-1.5 py-0.5 rounded-md text-[10px] font-bold whitespace-nowrap truncate max-w-[115px]"
                title={branchName}
              >
                {formattedBranch}
              </span>
            )}
            {formattedProcessingBranch && (
              <span
                className="text-white bg-indigo-600 px-1.5 py-0.5 rounded-md text-[10px] font-black whitespace-nowrap truncate max-w-[115px]"
                title={`สาขาที่รับผ้า/ซัก: ${processingBranchName}`}
              >
                ➔ {formattedProcessingBranch}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {legType === 'delivery' && !isHistory && !task.isCompleted && (
              isLoadedOnVehicle ? (
                <span
                  title="Loaded on Vehicle (เอาผ้าขึ้นรถแล้ว)"
                  className="inline-flex items-center justify-center p-1 rounded-lg border bg-teal-600 text-white border-teal-700 shadow-2xs shrink-0"
                >
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    width="13"
                    height="13"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="shrink-0"
                  >
                    <path d="M21 10V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l2-1.14" />
                    <path d="m7.5 4.27 9 5.15" />
                    <polyline points="3.29 7 12 12 20.71 7" />
                    <line x1="12" x2="12" y1="22" y2="12" />
                    <path d="M19 22v-7" strokeWidth="2.8" />
                    <path d="m16 18 3-3 3 3" strokeWidth="2.8" />
                  </svg>
                </span>
              ) : (
                <span
                  title="Wait Load (รอถ่ายรูปเอาผ้าขึ้นรถ)"
                  className="inline-flex items-center justify-center p-1 rounded-lg border bg-amber-50 text-amber-700 border-amber-300 shrink-0"
                >
                  <Camera size={12} />
                </span>
              )
            )}
            <span
              className={`inline-flex items-center gap-1 text-[10px] font-extrabold py-0.5 px-2 rounded-lg border whitespace-nowrap ${
                legType === 'pickup'
                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                  : 'bg-emerald-50 text-emerald-800 border-emerald-200'
              }`}
            >
              {legType === 'pickup' ? <Package size={11} /> : <Truck size={11} />}
              {legType.toUpperCase()}
            </span>
            {showCommission && (
              <span className="text-[11px] font-black text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded-lg border border-emerald-200 whitespace-nowrap">
                +฿{task.commission}
              </span>
            )}
          </div>
        </div>

        {/* Row 2: Customer Name + Tier Badges + Service Tags */}
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
            <h3 className="text-[15px] font-black text-slate-900 leading-snug truncate">
              {job.customerName || "Customer Guest"}
            </h3>
            {customerIsVip && (
              <span className="bg-amber-100 text-amber-800 text-[10px] px-1.5 py-0.5 rounded-md font-extrabold inline-flex items-center gap-0.5 whitespace-nowrap">
                <Crown size={11} className="fill-amber-500 text-amber-500" /> VIP
              </span>
            )}
            {!customerIsVip && customerIsMember && (
              <span className="bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] px-1.5 py-0.5 rounded-md font-extrabold whitespace-nowrap">
                MEMBER
              </span>
            )}
          </div>

          {/* Service & Packing Pills */}
          <div className="flex items-center gap-1 flex-wrap">
            {isExpress50 && (
              <span className="bg-orange-100 text-orange-700 text-[10px] px-1.5 py-0.5 rounded-md font-bold border border-orange-200 inline-flex items-center gap-0.5 whitespace-nowrap">
                <Zap size={10} className="fill-orange-500" /> EXP 50%
              </span>
            )}
            {isExpress100 && (
              <span className="bg-red-100 text-red-700 text-[10px] px-1.5 py-0.5 rounded-md font-bold border border-red-200 inline-flex items-center gap-0.5 whitespace-nowrap">
                <Zap size={10} className="fill-red-500" /> EXP 100%
              </span>
            )}
            {job.laundryTypes && job.laundryTypes.length > 0 && (
              <span className="bg-cyan-50 text-cyan-700 text-[10px] px-1.5 py-0.5 rounded-md font-bold border border-cyan-200 inline-flex items-center gap-1 whitespace-nowrap">
                <Layers size={10} />
                {job.laundryTypes.map(t => t.toUpperCase()).join(', ')}
              </span>
            )}
            {job.subStatus === 'billing' && <span className="bg-violet-50 text-violet-700 text-[10px] px-1.5 py-0.5 rounded-md font-bold border border-violet-200 inline-flex items-center gap-0.5 whitespace-nowrap"><Receipt size={10} /> BILL</span>}
            {job.subStatus === 'wash' && <span className="bg-blue-50 text-blue-700 text-[10px] px-1.5 py-0.5 rounded-md font-bold border border-blue-200 inline-flex items-center gap-0.5 whitespace-nowrap"><Droplets size={10} /> WASH</span>}
            {job.subStatus === 'dry' && <span className="bg-orange-50 text-orange-700 text-[10px] px-1.5 py-0.5 rounded-md font-bold border border-orange-200 inline-flex items-center gap-0.5 whitespace-nowrap"><Wind size={10} /> DRY</span>}
            {job.subStatus === 'iron' && <span className="bg-indigo-50 text-indigo-700 text-[10px] px-1.5 py-0.5 rounded-md font-bold border border-indigo-200 inline-flex items-center gap-0.5 whitespace-nowrap"><Shirt size={10} /> IRON</span>}
            {job.subStatus === 'ready' && <span className="bg-emerald-50 text-emerald-700 text-[10px] px-1.5 py-0.5 rounded-md font-bold border border-emerald-200 inline-flex items-center gap-0.5 whitespace-nowrap"><CheckCircle2 size={10} /> READY</span>}
            {(() => {
              const packing = getJobPackingCounts(job);
              if (packing.hangerCount <= 0 && packing.foldedCount <= 0) return null;
              return (
                <>
                  {packing.hangerCount > 0 && (
                    <span className="bg-indigo-50 text-indigo-700 text-[11px] px-1.5 py-0.5 rounded-md font-black border border-indigo-200 whitespace-nowrap">
                      {packing.hangerCount}H
                    </span>
                  )}
                  {packing.foldedCount > 0 && (
                    <span className="bg-emerald-50 text-emerald-700 text-[11px] px-1.5 py-0.5 rounded-md font-black border border-emerald-200 whitespace-nowrap">
                      {packing.foldedCount}F
                    </span>
                  )}
                </>
              );
            })()}
          </div>
        </div>

        {/* Row 3: Special Instruction Callout (if any) */}
        {legInstruction && (
          <div className="flex items-center gap-2 bg-amber-50/90 px-2.5 py-1.5 rounded-xl border border-amber-200/80">
            <Info size={14} className="text-amber-600 shrink-0" />
            <span className="text-xs font-bold text-amber-900 leading-snug">{legInstruction}</span>
          </div>
        )}

        {/* Row 4: Destination & Schedule + Payment Box */}
        <div className="bg-slate-50/90 rounded-xl p-2.5 border border-slate-100 space-y-2">
          <div className="flex items-start gap-2">
            <MapPin size={15} className="text-rose-500 shrink-0 mt-0.5" />
            <span className="text-[13px] font-bold text-slate-800 leading-snug line-clamp-2">
              {targetLocation}
            </span>
          </div>

          <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-200/60 flex-wrap">
            <div className="flex items-center gap-1.5 text-slate-600">
              <Clock size={13} className="text-indigo-500 shrink-0" />
              <span className="text-xs font-bold text-slate-700">{formattedTime}</span>
            </div>

            <div className="flex items-center gap-1.5">
              {needsCashCollection && (
                <span className="inline-flex items-center gap-1 text-[10px] font-extrabold py-0.5 px-2 rounded-md border bg-rose-50 text-rose-700 border-rose-200 whitespace-nowrap">
                  <Banknote size={11} className="text-rose-600" />
                  เก็บเงินสด{job.totalAmount ? ` ฿${Math.round(job.totalAmount).toLocaleString()}` : ""}
                </span>
              )}
              {!!job.totalAmount && job.totalAmount > 0 && (
                <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded-md border inline-flex items-center gap-1 whitespace-nowrap ${
                  isPaidEffective
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-amber-50 text-amber-800 border-amber-200'
                }`}>
                  <CreditCard size={10} className={isPaidEffective ? "text-emerald-600" : "text-amber-600"} />
                  <span>
                    {isPaidEffective ? 'PAID' : (isCash && legType === 'pickup' ? 'COD' : 'UNPAID')} ฿{Math.round(job.totalAmount).toLocaleString()}
                  </span>
                </span>
              )}
            </div>
          </div>
        </div>

        {cleanRemark && (
          <div className="flex items-start gap-2 bg-rose-50/80 px-2.5 py-1.5 rounded-xl border border-rose-100">
            <span className="text-xs font-semibold text-rose-700 line-clamp-2">{cleanRemark}</span>
          </div>
        )}
      </div>
    </div>
  );
}

export default function RiderPage() {
  const jobs = useJobs();
  const riders = useRiders();
  const customers = useCustomers();
  const shopLocations = useSyncExternalStore(shopStore.subscribe, shopStore.getSnapshot, shopStore.getSnapshot);
  const [activeTab, setActiveTab] = useState("myjobs");
  const [expandedMap, setExpandedMap] = useState<string | null>(null);
  const [capturedPhotos, setCapturedPhotos] = useState<Record<string, CapturedPhotoEntry[]>>({});
  const capturedPhotosRef = useRef<Record<string, CapturedPhotoEntry[]>>({});
  const photoSeqRef = useRef<Record<string, number>>({});
  const [isNativeApp, setIsNativeApp] = useState(false);
  const [nativeAppVersion, setNativeAppVersion] = useState<string | null>(null);
  const [showOnlinePopup, setShowOnlinePopup] = useState(false);
  const [isOnline, setIsOnline] = useState(true);
  const addCapturedPhotoRef = useRef<
    ((captureKey: string, rawInput: File | Blob, fileBaseName: string) => Promise<void>) | null
  >(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    setIsOnline(typeof navigator !== "undefined" ? navigator.onLine !== false : true);
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  useEffect(() => {
    capturedPhotosRef.current = capturedPhotos;
  }, [capturedPhotos]);

  useEffect(() => {
    import("@capacitor/core")
      .then(({ Capacitor }) => {
        setIsNativeApp(Capacitor.isNativePlatform());
      })
      .catch(() => {});
    return () => {
      Object.values(capturedPhotosRef.current).forEach(revokePhotoEntries);
    };
  }, []);
  const [gpsActive, setGpsActive] = useState(false);
  const { user, logout } = useAuth();
  // ✅ FIX: Track the status the rider intentionally set in this session.
  // refreshDb() can overwrite the in-memory status from DB (which may be stale).
  // This ref lets us restore the correct status after each refresh, scoped to the current Bangkok calendar day.
  const intendedStatusRef = useRef<string | null>(null);
  const intendedStatusDateRef = useRef<string | null>(null);
  const intendedStatusSetAtRef = useRef<number>(0);

  function getBangkokDateString(now: Date = new Date()): string {
    const bkk = new Date(now.getTime() + 7 * 60 * 60 * 1000);
    return bkk.toISOString().slice(0, 10);
  }
  
  const [selectedJob, setSelectedJob] = useState<RiderTask | null>(null);
  const [jobToComplete, setJobToComplete] = useState<RiderTask | null>(null);
  const [jobToLoadVehicle, setJobToLoadVehicle] = useState<RiderTask | null>(null);
  const [isUploadingVehicleLoad, setIsUploadingVehicleLoad] = useState(false);
  const [jobToCancel, setJobToCancel] = useState<RiderTask | null>(null);
  const [cancelReason, setCancelReason] = useState<string>("");
  const [isCancellingJob, setIsCancellingJob] = useState(false);
  const [historyDate, setHistoryDate] = useState<Date>(new Date());
  const [historyMode, setHistoryMode] = useState<"daily" | "monthly">("daily");
  const [riderSearchQuery, setRiderSearchQuery] = useState("");
  const riderSearchInputRef = useRef<HTMLInputElement>(null);
  const [riderNoteInput, setRiderNoteInput] = useState("");
  const [chatOpen, setChatOpen] = useState(false);
  const [previewChatImage, setPreviewChatImage] = useState<string | null>(null);
  const [riderExpenseOpen, setRiderExpenseOpen] = useState(false);
  const [riderExpenseContext, setRiderExpenseContext] = useState<RiderExpenseContextData | null>(null);

  const selectedJobRef = useRef<RiderTask | null>(null);
  const showOnlinePopupRef = useRef(false);
  const activeTabRef = useRef("myjobs");
  const lastBackPressRef = useRef(0);
  selectedJobRef.current = selectedJob;
  showOnlinePopupRef.current = showOnlinePopup;
  activeTabRef.current = activeTab;

  // Backward-compatible @capacitor/app listeners (only active when native APK includes App plugin)
  useEffect(() => {
    let isDisposed = false;
    const handles: Array<{ remove: () => Promise<void> }> = [];

    (async () => {
      try {
        const { Capacitor } = await import("@capacitor/core");
        if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable("App")) return;

        const { App } = await import("@capacitor/app");
        if (isDisposed) return;

        try {
          const info = await App.getInfo();
          if (!isDisposed && info?.version) {
            setNativeAppVersion(info.version);
          }
        } catch {}

        const stateHandle = await App.addListener("appStateChange", ({ isActive }) => {
          if (isActive) {
            api.reconcileDelta().catch(() => {});
          }
        });
        handles.push(stateHandle);

        const backHandle = await App.addListener("backButton", () => {
          if (selectedJobRef.current) {
            setSelectedJob(null);
            return;
          }
          if (showOnlinePopupRef.current) {
            setShowOnlinePopup(false);
            return;
          }
          if (activeTabRef.current !== "myjobs") {
            setActiveTab("myjobs");
            return;
          }
          const now = Date.now();
          if (now - lastBackPressRef.current < 2000) {
            App.minimizeApp().catch(() => {});
          } else {
            lastBackPressRef.current = now;
            toast("กดย้อนกลับอีกครั้งเพื่อพับแอป");
          }
        });
        handles.push(backHandle);

        const restoredHandle = await App.addListener("appRestoredResult", async (event: any) => {
          if (event?.pluginId !== "Camera" || !event?.success || !event?.data) return;
          let pendingTaskId: string | null = null;
          try {
            pendingTaskId = sessionStorage.getItem("rider_pending_camera_task_id");
            sessionStorage.removeItem("rider_pending_camera_task_id");
          } catch {}
          if (!pendingTaskId) return;

          const rawBlob = await readNativePhotoAsBlob(event.data);
          if (!rawBlob || !addCapturedPhotoRef.current) return;

          await addCapturedPhotoRef.current(pendingTaskId, rawBlob, `${pendingTaskId}-proof`);
          toast.success("กู้คืนรูปถ่ายเรียบร้อย ✅");
        });
        handles.push(restoredHandle);

        if (isDisposed) {
          handles.forEach((h) => h.remove().catch(() => {}));
        }
      } catch (err) {
        console.warn("[CapacitorApp] Optional native App listeners skipped:", err);
      }
    })();

    return () => {
      isDisposed = true;
      handles.forEach((h) => h.remove().catch(() => {}));
    };
  }, []);

  // Sync selectedJob with background database updates (real-time chat/notes sync)
  useEffect(() => {
    if (selectedJob) {
      const freshJob = jobs.find(j => j.id === selectedJob.job.id);
      if (freshJob) {
        const freshNotes = extractAdminNotes(freshJob.adminNotesJson).notes;
        const currentNotes = extractAdminNotes(selectedJob.job.adminNotesJson).notes;

        // Check if there is a pending local note that hasn't synced to server yet
        const hasPendingLocalNote = currentNotes.length > 0 &&
          currentNotes[currentNotes.length - 1].userId === user?.id &&
          !freshNotes.some(fn => fn.id === currentNotes[currentNotes.length - 1].id);

        if (!hasPendingLocalNote || freshNotes.length > currentNotes.length) {
          if (JSON.stringify(freshJob) !== JSON.stringify(selectedJob.job)) {
            setSelectedJob(prev => prev ? { ...prev, job: freshJob } : null);
          }
        }
      }
    }
  }, [jobs, selectedJob, user?.id]);

  const chatEndRef = useRef<HTMLDivElement>(null);

  // Scroll chat list to bottom when chat opens or messages change
  useEffect(() => {
    if (chatOpen) {
      const timer = setTimeout(() => {
        if (chatEndRef.current) {
          chatEndRef.current.scrollIntoView({ behavior: "smooth" });
        }
      }, 150); // Wait for Dialog sheet slide-in animation to settle
      return () => clearTimeout(timer);
    }
  }, [chatOpen, selectedJob?.job.adminNotesJson]);
  
  // Pull-to-refresh state and touch event handling
  const [pullDistance, setPullDistance] = useState(0);
  const [isPullRefreshing, setIsPullRefreshing] = useState(false);
  
  const pullDistanceRef = useRef(0);
  const isRefreshingRef = useRef(false);
  
  const touchStartY = useRef(0);
  const isPulling = useRef(false);

  // Synchronize state values with refs for touch event handlers
  useEffect(() => {
    pullDistanceRef.current = pullDistance;
  }, [pullDistance]);

  useEffect(() => {
    isRefreshingRef.current = isPullRefreshing;
  }, [isPullRefreshing]);

  useEffect(() => {
    const handleTouchStart = (e: TouchEvent) => {
      // Trigger pulling only if we are at the top of the window scroll
      // Using <= 5 to safely account for sub-pixel rendering on high-DPI mobile screens
      const isAtTop = window.scrollY <= 5;
      if (isAtTop && !isRefreshingRef.current) {
        touchStartY.current = e.touches[0].clientY;
        isPulling.current = true;
      }
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (!isPulling.current || isRefreshingRef.current) return;
      const currentY = e.touches[0].clientY;
      const diff = currentY - touchStartY.current;
      
      if (diff > 0) {
        // Resistance: logarithmic feel
        const distance = Math.min(100, Math.pow(diff, 0.85));
        pullDistanceRef.current = distance;
        setPullDistance(distance);
        
        // Prevent WebView's default overscroll reload gesture
        if (diff > 10) {
          if (e.cancelable) e.preventDefault();
        }
      } else {
        pullDistanceRef.current = 0;
        setPullDistance(0);
      }
    };

    const handleTouchEnd = () => {
      if (!isPulling.current) return;
      isPulling.current = false;

      const currentDistance = pullDistanceRef.current;

      if (currentDistance >= 60 && !isRefreshingRef.current) {
        setIsPullRefreshing(true);
        isRefreshingRef.current = true;
        setPullDistance(60); // Stay at active spin position
        pullDistanceRef.current = 60;

        toast.promise(
          import("@/lib/api").then(async (m) => {
            await m.refreshDb();
            // Aesthetic delay for smooth transition feel
            await new Promise((r) => setTimeout(r, 600));
          }),
          {
            loading: "Syncing latest tasks...",
            success: "Updated successfully ✅",
            error: "Sync failed ❌",
          }
        );

        setTimeout(() => {
          setIsPullRefreshing(false);
          isRefreshingRef.current = false;
          setPullDistance(0);
          pullDistanceRef.current = 0;
        }, 800);
      } else {
        setPullDistance(0);
        pullDistanceRef.current = 0;
      }
    };

    window.addEventListener("touchstart", handleTouchStart, { passive: true });
    window.addEventListener("touchmove", handleTouchMove, { passive: false });
    window.addEventListener("touchend", handleTouchEnd, { passive: true });

    return () => {
      window.removeEventListener("touchstart", handleTouchStart);
      window.removeEventListener("touchmove", handleTouchMove);
      window.removeEventListener("touchend", handleTouchEnd);
    };
  }, []);

  const handleAddRiderLog = async (jobId: string, text: string) => {
    if (!text.trim() || !user) return;
    const newLog: AdminNoteLog = {
      id: Math.random().toString(36).substring(7),
      userId: user.id,
      userName: activeRider?.name || (user as any).name || user.email || "Rider",
      text: text.trim(),
      timestamp: new Date().toISOString()
    };
    
    // Optimistic update locally
    setRiderNoteInput("");
    if (selectedJob && selectedJob.job.id === jobId) {
      const { notes: currentNotes, rawObject } = extractAdminNotes(selectedJob.job.adminNotesJson);
      const updatedNotes = [...currentNotes, newLog];
      const newJson = rawObject
        ? JSON.stringify({ ...rawObject, notes: updatedNotes })
        : JSON.stringify(updatedNotes);
      setSelectedJob({ ...selectedJob, job: { ...selectedJob.job, adminNotesJson: newJson } });
    }

    try {
      await addJobLogAction(jobId, newLog);
      // Update store so it persists when modal closes
      import("@/lib/api").then(m => m.refreshDb());
    } catch (err) {
      console.error("Failed to save rider log:", err);
      toast.error("Failed to send message");
    }
  };

  const [isUploadingChatImage, setIsUploadingChatImage] = useState(false);
  const chatFileInputRef = useRef<HTMLInputElement>(null);

  const handleUploadChatImage = async (e: React.ChangeEvent<HTMLInputElement>, jobId: string) => {
    const file = e.target.files?.[0];
    if (!file || !jobId) return;

    setIsUploadingChatImage(true);
    let tempPreviewUrl = "";
    try {
      const compressed = await compressRiderImage(file, {
        fileName: `${jobId}-chat-${Date.now()}`,
      });
      tempPreviewUrl = compressed.previewUrl;
      const { url: publicUrl } = await uploadRiderPhotoWithFallback({
        file: compressed.file,
        jobId,
        subType: `chat-${Date.now()}`,
      });

      const newLog: AdminNoteLog = {
        id: Math.random().toString(36).substring(7),
        userId: user?.id || activeRider?.id || "rider",
        userName: activeRider?.name || (user as any)?.name || user?.email || "Rider",
        text: riderNoteInput.trim() || "Uploaded photo",
        imageUrls: [publicUrl],
        timestamp: new Date().toISOString()
      };

      await addJobLogAction(jobId, newLog);

      // Optimistic update
      setRiderNoteInput("");
      if (selectedJob && selectedJob.job.id === jobId) {
        const { notes: currentNotes, rawObject } = extractAdminNotes(selectedJob.job.adminNotesJson);
        const updatedNotes = [...currentNotes, newLog];
        const newJson = rawObject
          ? JSON.stringify({ ...rawObject, notes: updatedNotes })
          : JSON.stringify(updatedNotes);
        setSelectedJob({ ...selectedJob, job: { ...selectedJob.job, adminNotesJson: newJson } });
      }

      toast.success("Photo sent to chat! 📸");
    } catch (err: any) {
      console.error(err);
      toast.error("Failed to send photo: " + (err.message || "Unknown error"));
    } finally {
      if (tempPreviewUrl && tempPreviewUrl.startsWith("blob:")) {
        try {
          URL.revokeObjectURL(tempPreviewUrl);
        } catch {}
      }
      setIsUploadingChatImage(false);
      if (e.target) e.target.value = "";
    }
  };

  const handleLogout = async () => {
    intendedStatusRef.current = null;
    intendedStatusDateRef.current = null;
    isRiderOfflineRef.current = true;
    activeRiderIdRef.current = undefined;
    sessionStorage.removeItem("riderWelcomedDate");
    sessionStorage.removeItem("riderWelcomed");
    await stopRiderBackgroundAlertService();
    if (activeRider && activeRider.status !== "offline") {
      try {
        await riderStore.updateRider(activeRider.id, { status: "offline" });
      } catch {}
    }
    await logout();
    window.location.href = "/login?redirect=/rider";
  };

  const [selectedPreviewRiderId, setSelectedPreviewRiderId] = useState<string>("");

  useEffect(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const qRider = params.get("riderId") || params.get("rider");
      if (qRider) {
        const matched = riders.find(r => r.id === qRider || r.name.toLowerCase().includes(qRider.toLowerCase()) || (r.nickname && r.nickname.toLowerCase().includes(qRider.toLowerCase())));
        if (matched) setSelectedPreviewRiderId(matched.id);
      }
    }
  }, [riders]);

  // Active Rider context
  const activeRider = (selectedPreviewRiderId && riders.find(r => r.id === selectedPreviewRiderId)) || riders.find(r => r.id === user?.id) || riders.find(r => r.id === "RIDER-01") || riders[0];
  const riderBranch = shopLocations.find(s => s.id === activeRider?.branchId);
  const showCommission = !riderBranch?.noCommission;

  useEffect(() => {
    if (!activeRider) return;
    const todayBkk = getBangkokDateString();
    const welcomedDate = sessionStorage.getItem("riderWelcomedDate");
    if (activeRider.status === "offline") {
      if (welcomedDate !== todayBkk) {
        setShowOnlinePopup(true);
      }
    } else {
      // Rider is already online/busy on the server for today
      intendedStatusDateRef.current = todayBkk;
    }
  }, [activeRider?.id]); // ✅ only fire on rider ID change, not on every status update

  const loadRiderExpenseContext = async (targetRiderId?: string) => {
    try {
      const res = await getRiderPettyCashContextAction(targetRiderId || activeRider?.id);
      if (res.success) {
        setRiderExpenseContext({
          enabled: res.enabled,
          area: res.area,
          managers: res.managers,
          categories: res.categories,
          vehiclePlates: res.vehiclePlates,
          riderVehiclePlate: res.riderVehiclePlate,
          myExpenses: res.myExpenses,
        });
      }
    } catch {}
  };

  useEffect(() => {
    if (!user?.id || !activeRider?.id) return;
    loadRiderExpenseContext(activeRider.id);
  }, [activeRider?.id, user?.id]);

  // ✅ FIX: After every refreshDb, if DB returned a stale status within 15s of manual toggle, restore intended status.
  // If a new Bangkok day has started (after 00:00) or server marked rider offline after idle timeout, respect offline.
  useEffect(() => {
    if (!activeRider) return;
    const todayBkk = getBangkokDateString();
    if (intendedStatusDateRef.current && intendedStatusDateRef.current !== todayBkk) {
      intendedStatusRef.current = null;
      intendedStatusDateRef.current = null;
      sessionStorage.removeItem("riderWelcomedDate");
      sessionStorage.removeItem("riderWelcomed");
      if (activeRider.status !== "offline") {
        riderStore.updateRider(activeRider.id, { status: "offline" });
      }
      setShowOnlinePopup(true);
      return;
    }
    if (!intendedStatusRef.current) return;
    if (activeRider.status === "offline" && Date.now() - intendedStatusSetAtRef.current > 3000) {
      // Server or admin marked rider offline (e.g., idle timeout) — accept offline state
      intendedStatusRef.current = null;
      return;
    }
    if (activeRider.status !== intendedStatusRef.current) {
      riderStore.updateRider(activeRider.id, { status: intendedStatusRef.current as any });
    }
  }, [activeRider?.status]);

  const realtimeState = useSyncExternalStore(
    realtimeStore.subscribe,
    realtimeStore.getSnapshot,
    realtimeStore.getSnapshot
  );

  // Local Notification tracking refs for newly assigned & cancelled/moved rider tasks
  type TrackedTaskSnapshot = {
    taskId: string;
    jobId: string;
    legType: "pickup" | "delivery";
    customerName: string;
    location: string;
    timeLabel: string;
  };
  const prevActiveTaskMapRef = useRef<Map<string, TrackedTaskSnapshot> | null>(null);
  const prevNotifRiderIdRef = useRef<string | null>(null);
  const selfActionTaskIdsRef = useRef<Set<string>>(new Set());
  const myJobsRef = useRef<RiderTask[]>([]);

  const markSelfTaskAction = (taskId: string) => {
    selfActionTaskIdsRef.current.add(taskId);
    markRiderBackgroundSelfAction(taskId);
    setTimeout(() => {
      selfActionTaskIdsRef.current.delete(taskId);
    }, 15000);
  };

  useEffect(() => {
    if (!activeRider?.id) return;
    let cleanup: (() => void) | undefined;
    let cancelled = false;
    initRiderLocalNotifications((jobId) => {
      setActiveTab("myjobs");
      const target = myJobsRef.current.find((t) => t.job.id === jobId);
      if (target) {
        setSelectedJob(target);
      }
    }).then((fn) => {
      if (cancelled) fn();
      else cleanup = fn;
    });
    return () => {
      cancelled = true;
      cleanup?.();
    };
  }, [activeRider?.id]);

  // User Activity Tracking Ref for Smart Reconciliation (Mobile Touch Detection)
  const lastActiveTime = useRef(Date.now());

  // Live updates are delivered via SSE (/api/events/stream) in <1s.
  // Keep a lightweight 30s delta check (GET /api/jobs/delta?since=...) as a safety net.
  useEffect(() => {
    const handleUserActivity = () => {
      lastActiveTime.current = Date.now();
      unlockRiderAlertAudio();
    };

    const sendPresenceHeartbeat = () => {
      const currentRiderId = activeRiderIdRef.current;
      if (!currentRiderId || isRiderOfflineRef.current) return;
      fetch('/api/rider-location', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...getClientAuthHeaders() },
        body: JSON.stringify({ riderId: currentRiderId, heartbeat: true }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data?.status === 'offline' || data?.forcedOffline) {
            intendedStatusRef.current = null;
            isRiderOfflineRef.current = true;
            activeRiderIdRef.current = undefined;
            riderStore.updateRiderLocal(currentRiderId, { status: 'offline' });
            return;
          }
          if (data?.status && !isRiderOfflineRef.current) {
            riderStore.updateRiderLocal(currentRiderId, {
              status: data.status,
              ...(data.gpsUpdatedAt ? { gpsUpdatedAt: data.gpsUpdatedAt } : {}),
            });
          }
        })
        .catch(() => {});
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        api.reconcileDelta().catch(() => {});
        sendPresenceHeartbeat();
      }
    };

    window.addEventListener("touchstart", handleUserActivity, { passive: true });
    window.addEventListener("scroll", handleUserActivity, { passive: true });
    window.addEventListener("click", handleUserActivity, { passive: true });
    document.addEventListener("visibilitychange", handleVisibilityChange);

    if (typeof window !== "undefined" && "caches" in window) {
      caches.delete("tls-cache").catch(() => {});
    }
    api.reconcileDelta(0).catch(() => {});

    const interval = setInterval(() => {
      if (document.visibilityState === "hidden") {
        return;
      }
      api.reconcileDelta().catch(() => {});
      // Keep server presence alive whenever rider is online with app open (even while parked waiting for 09:50)
      sendPresenceHeartbeat();
    }, 30000);

    return () => {
      window.removeEventListener("touchstart", handleUserActivity);
      window.removeEventListener("scroll", handleUserActivity);
      window.removeEventListener("click", handleUserActivity);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      clearInterval(interval);
    };
  }, []);

  // Fetch historical jobs for Rider History
  useEffect(() => {
    if (activeTab !== "history" || !activeRider?.id) return;

    let start: Date;
    let end: Date;

    if (historyMode === "daily") {
      start = startOfDay(historyDate);
      end = endOfDay(historyDate);
    } else {
      start = startOfMonth(historyDate);
      end = endOfMonth(historyDate);
    }

    jobStore.fetchHistoricalJobs(start, end, activeRider.id);
  }, [activeTab, historyMode, historyDate, activeRider?.id]);

  function handleGoOnline() {
    if (activeRider) {
      const todayBkk = getBangkokDateString();
      const setAt = Date.now();
      intendedStatusRef.current = "online"; // ✅ lock intended status briefly until server commit finishes
      intendedStatusDateRef.current = todayBkk;
      intendedStatusSetAtRef.current = setAt;
      isRiderOfflineRef.current = false;
      activeRiderIdRef.current = activeRider.id;
      riderStore
        .updateRider(activeRider.id, { status: "online" })
        .catch(() => {})
        .finally(() => {
          setTimeout(() => {
            if (intendedStatusSetAtRef.current === setAt) {
              intendedStatusRef.current = null;
            }
          }, 2500);
        });
      sessionStorage.setItem("riderWelcomed", "true");
      sessionStorage.setItem("riderWelcomedDate", todayBkk);
      setShowOnlinePopup(false);
      toast.success("You are now online!");
    }
  }

  // GPS Tracking Logic
  // ✅ Native Background Geolocation (Capacitor Android APK) with Web fallback
  // In native APK: runs an Android Foreground Service so GPS continues when using Google Maps or screen is locked.
  // In Web: uses navigator.geolocation.watchPosition + Screen WakeLock API.
  // Only tracks & pushes GPS while rider is online or busy (paused when offline so yesterday's last coordinate is preserved).
  const activeRiderIdRef = useRef<string | undefined>(undefined);
  const isRiderOffline = !activeRider?.id || activeRider?.status === "offline";
  const isRiderOfflineRef = useRef<boolean>(isRiderOffline);
  isRiderOfflineRef.current = isRiderOffline;
  activeRiderIdRef.current = !isRiderOffline && activeRider?.id ? activeRider.id : undefined;
  useEffect(() => {
    if (!activeRider?.id || isRiderOffline) {
      setGpsActive(false);
      return;
    }

    let lastPushedLat: number | null = null;
    let lastPushedLng: number | null = null;
    let lastPushTime = 0;
    let throttleTimer: ReturnType<typeof setTimeout> | null = null;
    let firstFix = true;
    let webWatcherId: number | null = null;
    let nativeWatcherId: string | null = null;
    let wakeLockSentinel: any = null;
    let isCancelled = false;

    const MIN_DISTANCE_METERS = 20;
    const THROTTLE_MS = 15000;
    const MAX_ACCURACY_M = 5000;

    function haversineDistance(lat1: number, lng1: number, lat2: number, lng2: number) {
      const R = 6371000;
      const toRad = (x: number) => (x * Math.PI) / 180;
      const dLat = toRad(lat2 - lat1);
      const dLng = toRad(lng2 - lng1);
      const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
      return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    }

    const pushLocation = async (lat: number, lng: number, isNative: boolean) => {
      const nowMs = Date.now();
      lastPushedLat = lat;
      lastPushedLng = lng;
      lastPushTime = nowMs;
      lastActiveTime.current = nowMs;
      // Moving on GPS counts as active riding so the 20-minute idle timer does not kick the rider out mid-ride
      try {
        localStorage.setItem('lastActivityAt', String(nowMs));
      } catch {}
      const riderId = activeRiderIdRef.current;
      if (!riderId) return;
      const nowIso = new Date(nowMs).toISOString();
      riderStore.updateRiderLocal(riderId, { currentLocation: { lat, lng }, gpsUpdatedAt: nowIso });

      const applyLocationPatchResponse = (data: any) => {
        if (!data) return;
        if (data.status === 'offline' || data.forcedOffline) {
          intendedStatusRef.current = null;
          isRiderOfflineRef.current = true;
          activeRiderIdRef.current = undefined;
          riderStore.updateRiderLocal(riderId, { status: 'offline' });
        }
      };

      if (isNative) {
        try {
          const { CapacitorHttp } = await import('@capacitor/core');
          const res = await CapacitorHttp.patch({
            url: `${window.location.origin}/api/rider-location`,
            headers: { 'Content-Type': 'application/json', ...getClientAuthHeaders() },
            data: { riderId, lat, lng },
          });
          if (res.status >= 400) {
            throw new Error(`HTTP ${res.status}`);
          }
          const parsedRes = typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
          applyLocationPatchResponse(parsedRes);
        } catch (err) {
          console.error('[BackgroundGPS] Native PATCH error, falling back to fetch:', err);
          fetch('/api/rider-location', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', ...getClientAuthHeaders() },
            body: JSON.stringify({ riderId, lat, lng }),
          })
            .then((r) => (r.ok ? r.json() : null))
            .then(applyLocationPatchResponse)
            .catch(e => console.error('[BackgroundGPS] Fetch fallback error:', e));
        }
      } else {
        fetch('/api/rider-location', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', ...getClientAuthHeaders() },
          body: JSON.stringify({ riderId, lat, lng }),
        })
          .then((r) => (r.ok ? r.json() : null))
          .then(applyLocationPatchResponse)
          .catch(err => console.error('[GPS] Failed to persist location:', err));
      }
    };

    const setupTracking = async () => {
      try {
        const { Capacitor, registerPlugin } = await import('@capacitor/core');
        if (Capacitor.isNativePlatform()) {
          type BackgroundGeolocationPluginType = import('@capacitor-community/background-geolocation').BackgroundGeolocationPlugin;
          const BackgroundGeolocation = registerPlugin<BackgroundGeolocationPluginType>('BackgroundGeolocation');

          try {
            const id = await BackgroundGeolocation.addWatcher(
              {
                backgroundTitle: 'TLS Rider Tracking',
                backgroundMessage: 'ระบบกำลังส่งพิกัดงานเดลิเวอรีในพื้นหลัง',
                requestPermissions: true,
                stale: false,
                distanceFilter: MIN_DISTANCE_METERS,
              },
              (pos, err) => {
                if (isCancelled) return;
                if (err) {
                  console.error('[BackgroundGPS] Native watcher error:', err);
                  setGpsActive(false);
                  return;
                }
                if (!pos) return;
                setGpsActive(true);
                const { latitude, longitude, accuracy } = pos;
                if (accuracy && accuracy > MAX_ACCURACY_M) return;

                const now = Date.now();
                const timeSinceLast = now - lastPushTime;
                const hasMoved =
                  lastPushedLat === null ||
                  haversineDistance(lastPushedLat, lastPushedLng!, latitude, longitude) >= MIN_DISTANCE_METERS;

                if (firstFix || (hasMoved && timeSinceLast >= THROTTLE_MS)) {
                  firstFix = false;
                  if (throttleTimer) { clearTimeout(throttleTimer); throttleTimer = null; }
                  pushLocation(latitude, longitude, true);
                } else if (hasMoved && !throttleTimer) {
                  const remaining = THROTTLE_MS - timeSinceLast;
                  throttleTimer = setTimeout(() => {
                    throttleTimer = null;
                    pushLocation(latitude, longitude, true);
                  }, remaining);
                }
              }
            );

            if (isCancelled) {
              BackgroundGeolocation.removeWatcher({ id }).catch(() => {});
            } else {
              nativeWatcherId = id;
            }
            return; // Successfully started native background geolocation
          } catch (nativeErr) {
            console.warn('[BackgroundGPS] Native watcher start failed, falling back to Web Geolocation:', nativeErr);
          }
        }
      } catch (err) {
        console.warn('[BackgroundGPS] Capacitor import failed, falling back to Web Geolocation:', err);
      }

      // Web Browser Fallback: Wake Lock (keep screen awake on motorbike mount) + watchPosition
      if (typeof navigator !== 'undefined' && 'wakeLock' in navigator) {
        try {
          (navigator as any).wakeLock?.request('screen').then((lock: any) => {
            wakeLockSentinel = lock;
          }).catch(() => {});
        } catch (_) {}
      }

      const startWebWatch = () => {
        if (webWatcherId !== null) navigator.geolocation.clearWatch(webWatcherId);
        webWatcherId = navigator.geolocation.watchPosition(
          (pos) => {
            if (isCancelled) return;
            setGpsActive(true);
            const { latitude, longitude, accuracy } = pos.coords;
            if (accuracy > MAX_ACCURACY_M) return;
            const now = Date.now();
            const timeSinceLast = now - lastPushTime;
            const hasMoved =
              lastPushedLat === null ||
              haversineDistance(lastPushedLat, lastPushedLng!, latitude, longitude) >= MIN_DISTANCE_METERS;
            if (firstFix || (hasMoved && timeSinceLast >= THROTTLE_MS)) {
              firstFix = false;
              if (throttleTimer) { clearTimeout(throttleTimer); throttleTimer = null; }
              pushLocation(latitude, longitude, false);
            } else if (hasMoved && !throttleTimer) {
              const remaining = THROTTLE_MS - timeSinceLast;
              throttleTimer = setTimeout(() => {
                throttleTimer = null;
                pushLocation(latitude, longitude, false);
              }, remaining);
            }
          },
          (err) => {
            if (isCancelled) return;
            console.error('[GPS] Web Error:', err.code, err.message);
            setGpsActive(false);
          },
          { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 }
        );
      };

      startWebWatch();
    };

    setupTracking();

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        firstFix = true;
        if (typeof navigator !== 'undefined' && 'wakeLock' in navigator && !wakeLockSentinel) {
          (navigator as any).wakeLock?.request('screen').then((lock: any) => {
            wakeLockSentinel = lock;
          }).catch(() => {});
        }
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      isCancelled = true;
      if (throttleTimer) clearTimeout(throttleTimer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (webWatcherId !== null) navigator.geolocation.clearWatch(webWatcherId);
      if (wakeLockSentinel) {
        wakeLockSentinel.release().catch(() => {});
        wakeLockSentinel = null;
      }
      if (nativeWatcherId) {
        import('@capacitor/core').then(({ registerPlugin }) => {
          type BackgroundGeolocationPluginType = import('@capacitor-community/background-geolocation').BackgroundGeolocationPlugin;
          const BackgroundGeolocation = registerPlugin<BackgroundGeolocationPluginType>('BackgroundGeolocation');
          BackgroundGeolocation.removeWatcher({ id: nativeWatcherId! }).catch(console.error);
        }).catch(() => {});
      }
    };
  }, [activeRider?.id, isRiderOffline]); // ✅ Start/stop GPS when rider goes online/offline

  const allTasks: RiderTask[] = useMemo(() => {
    const list: RiderTask[] = [];
    if (!activeRider) return list;
    jobs.forEach(j => {
      if (j.pickupRiderId === activeRider.id || (!j.pickupRiderId && j.riderId === activeRider.id)) {
        const isPickupCompleted = ["picked_up", "billing", "active", "ready_to_wash", "washed", "delivery", "completed", "cancel"].includes(j.status);
        list.push({
          taskId: `${j.id}-pickup`,
          job: j,
          legType: "pickup",
          isCompleted: isPickupCompleted,
          isActive: ["accepted", "pickup"].includes(j.status),
          scheduledAt: j.pickupScheduledAt ? new Date(j.pickupScheduledAt) : (j.scheduledAt ? new Date(j.scheduledAt) : new Date()),
          // For history: use actual pickupOutbound completion time, fallback to scheduled times
          completedAt: isPickupCompleted ? (
            j.legs?.pickupOutbound?.completedAt ? new Date(j.legs.pickupOutbound.completedAt) :
            (j.pickupScheduledAt ? new Date(j.pickupScheduledAt) : (j.scheduledAt ? new Date(j.scheduledAt) : new Date()))
          ) : undefined,
          targetLocation: j.pickupLocation,
          targetCoords: j.pickupCoords,
          distance: j.pickupDistance || j.distance || 0,
          commission: j.pickupCommission || 0,
        });
      }
      if (j.deliveryRiderId === activeRider.id) {
        let isDeliveredStage = false;
        let deliveredAtTime: Date | null = null;
        if (j.status === "delivery" && j.adminNotesJson) {
          try {
            const parsed = JSON.parse(j.adminNotesJson);
            if (parsed?.kanbanStage === "delivered") {
              isDeliveredStage = true;
              if (parsed?.deliveredAt) deliveredAtTime = new Date(parsed.deliveredAt);
            } else if (parsed?.kanbanStage === "delivery") {
              isDeliveredStage = false;
            }
          } catch {}
        }
        const isTerminal = ["delivered", "completed", "cancel"].includes(j.status) || isDeliveredStage || j.legs?.deliveryOutbound?.status === "completed";
        const isDeliveryActive =
          !["tba", "pending", "pickup", "cancel", "return", "topup"].includes(j.status);
        list.push({
          taskId: `${j.id}-delivery`,
          job: j,
          legType: "delivery",
          isCompleted: isTerminal,
          isActive: isDeliveryActive,
          scheduledAt: j.deliveryScheduledAt ? new Date(j.deliveryScheduledAt) : (j.scheduledAt ? new Date(j.scheduledAt) : new Date()),
          // For history: use actual deliveryOutbound completion time, fallback to job.completedAt, then scheduled times
          completedAt: isTerminal ? (
            j.legs?.deliveryOutbound?.completedAt ? new Date(j.legs.deliveryOutbound.completedAt) :
            (deliveredAtTime ? deliveredAtTime :
            (j.completedAt ? new Date(j.completedAt) :
            (j.deliveryScheduledAt ? new Date(j.deliveryScheduledAt) : (j.scheduledAt ? new Date(j.scheduledAt) : new Date()))))
          ) : undefined,
          targetLocation: j.dropoffLocation,
          targetCoords: j.dropoffCoords,
          distance: j.deliveryDistance || j.distance || 0,
          commission: j.deliveryCommission || 0,
        });
      }
    });
    return list;
  }, [jobs, activeRider?.id]);

  const [routeSortMode, setRouteSortMode] = useState<"time" | "optimized">("optimized");
  const [showRouteTimeline, setShowRouteTimeline] = useState<boolean>(false);
  const [isDemoPreviewMode, setIsDemoPreviewMode] = useState<boolean>(false);

  const myJobs = useMemo(() => {
    return allTasks
      .filter(t => {
        if (!t.isActive || t.isCompleted) return false;

        // Hide active delivery tasks if they are stuck
        if (t.legType === "delivery" && t.job.isStuck) {
          return false;
        }

        // Hide future tasks (both pickup and delivery) from the rider until the scheduled date arrives
        const scheduledDate = new Date(t.scheduledAt);
        const today = new Date();
        
        // Clear time to compare only the calendar dates
        today.setHours(0, 0, 0, 0);
        scheduledDate.setHours(0, 0, 0, 0);
        
        if (scheduledDate > today) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        const tierDiff = getTaskExpressPriorityTier(b) - getTaskExpressPriorityTier(a);
        if (tierDiff !== 0) return tierDiff;
        return a.scheduledAt.getTime() - b.scheduledAt.getTime();
      });
  }, [allTasks]);

  useEffect(() => {
    myJobsRef.current = myJobs;
  }, [myJobs]);

  // Detect newly assigned tasks (notify only >= 10:00 AM BKK post Auto-Assign) & cancelled/moved tasks (notify anytime)
  useEffect(() => {
    if (!activeRider?.id || isDemoPreviewMode || !realtimeState.lastSyncAt) {
      return;
    }

    if (prevNotifRiderIdRef.current !== activeRider.id) {
      prevNotifRiderIdRef.current = activeRider.id;
      prevActiveTaskMapRef.current = null;
    }

    const currMap = new Map<string, TrackedTaskSnapshot>();
    for (const t of myJobs) {
      currMap.set(t.taskId, {
        taskId: t.taskId,
        jobId: t.job.id,
        legType: t.legType,
        customerName: t.job.customerName || "ลูกค้า",
        location: t.targetLocation || "-",
        timeLabel: format(t.scheduledAt, "HH:mm"),
      });
    }

    const prevMap = prevActiveTaskMapRef.current;
    prevActiveTaskMapRef.current = currMap;

    if (!prevMap) {
      // Initial baseline snapshot after sync — do not spam on app open/reload
      return;
    }

    const addedTasks: TrackedTaskSnapshot[] = [];
    for (const [taskId, snap] of currMap.entries()) {
      if (!prevMap.has(taskId)) {
        addedTasks.push(snap);
      }
    }

    const removedTasks: Array<{ snap: TrackedTaskSnapshot; reasonType: "cancelled" | "moved" | "rescheduled" }> = [];
    for (const [taskId, snap] of prevMap.entries()) {
      if (currMap.has(taskId)) continue;
      if (selfActionTaskIdsRef.current.has(taskId)) continue;

      const latestJob = jobs.find((j) => j.id === snap.jobId);
      const taskNow = allTasks.find((t) => t.taskId === taskId);

      // Ignore tasks that transitioned to normal completion (unless cancelled)
      if (taskNow?.isCompleted && latestJob?.status !== "cancel") {
        continue;
      }

      if (latestJob?.status === "cancel") {
        removedTasks.push({ snap, reasonType: "cancelled" });
      } else if (!taskNow) {
        removedTasks.push({ snap, reasonType: "moved" });
      } else {
        removedTasks.push({ snap, reasonType: "rescheduled" });
      }
    }

    // 1. Notify newly assigned jobs ONLY at/after 10:00 AM Bangkok time (after 09:50 Auto-Assign batch)
    if (addedTasks.length > 0 && isAfter10AmBangkok()) {
      if (addedTasks.length <= 3) {
        for (const t of addedTasks) {
          const isPickup = t.legType === "pickup";
          const title = isPickup
            ? `📦 งานรับผ้าใหม่ #${t.jobId}`
            : `🚚 งานส่งผ้าใหม่ #${t.jobId}`;
          const body = `${t.customerName} (${t.timeLabel} น.) • ${t.location}`;
          toast.info(`${title} — ${t.customerName}`);
          void dispatchRiderJobNotification({
            title,
            body,
            kind: "assigned",
            jobId: t.jobId,
          });
        }
      } else {
        const title = `📦 มีงานใหม่เพิ่ม ${addedTasks.length} งาน`;
        const body = addedTasks
          .slice(0, 3)
          .map((t) => `#${t.jobId} ${t.customerName}`)
          .join(", ");
        toast.info(title);
        void dispatchRiderJobNotification({
          title,
          body,
          kind: "assigned",
          jobId: addedTasks[0].jobId,
        });
      }
    }

    // 2. Notify cancelled / reassigned / rescheduled tasks anytime
    if (removedTasks.length > 0) {
      if (removedTasks.length <= 3) {
        for (const { snap, reasonType } of removedTasks) {
          const legLabel = snap.legType === "pickup" ? "ขารับ" : "ขาส่ง";
          const title =
            reasonType === "cancelled"
              ? `❌ งานถูกยกเลิก #${snap.jobId}`
              : reasonType === "moved"
                ? `🔄 งานถูกย้ายออก (${legLabel}) #${snap.jobId}`
                : `⏸️ งานถูกเลื่อน/พัก (${legLabel}) #${snap.jobId}`;
          const body = `${snap.customerName} (${snap.timeLabel} น.) • ${snap.location}`;
          toast.warning(`${title} — ${snap.customerName}`);
          void dispatchRiderJobNotification({
            title,
            body,
            kind: "removed",
            jobId: snap.jobId,
          });
        }
      } else {
        const title = `🔄 มีการยกเลิก/ย้ายงานออก ${removedTasks.length} งาน`;
        const body = removedTasks
          .slice(0, 3)
          .map((r) => `#${r.snap.jobId} ${r.snap.customerName}`)
          .join(", ");
        toast.warning(title);
        void dispatchRiderJobNotification({
          title,
          body,
          kind: "removed",
          jobId: removedTasks[0].snap.jobId,
        });
      }
    }
  }, [myJobs, allTasks, jobs, activeRider?.id, isDemoPreviewMode, realtimeState.lastSyncAt]);

  // Start/stop native Android background alert polling (v1.3+) when rider is online/offline
  useEffect(() => {
    if (!activeRider?.id || isDemoPreviewMode || activeRider.status === "offline") {
      void stopRiderBackgroundAlertService();
      return;
    }
    if (typeof window === "undefined") return;
    const authUser = getClientAuthUser();
    void startRiderBackgroundAlertService({
      baseUrl: window.location.origin,
      riderId: activeRider.id,
      token: authUser?.sessionToken || "",
    });
  }, [activeRider?.id, activeRider?.status, isDemoPreviewMode]);

  const effectiveMyJobs: RiderTask[] = useMemo(() => {
    if (!isDemoPreviewMode) return myJobs;
    const baseDate = new Date();
    const mkTime = (h: number, m: number) => {
      const d = new Date(baseDate);
      d.setHours(h, m, 0, 0);
      return d;
    };
    const demoStops: RiderTask[] = [
      {
        taskId: "DEMO-1-delivery",
        legType: "delivery",
        isCompleted: false,
        isActive: true,
        scheduledAt: mkTime(10, 0),
        targetLocation: "Park Origin Thonglor (Room 4011 ตึก B)",
        targetCoords: { lat: 13.7317104, lng: 100.5848328 },
        distance: 3.8,
        commission: 12,
        job: {
          id: "DEMO-01",
          customerName: "ZAIF (DEMO)",
          customerPhone: "081-000-0001",
          pickupLocation: "That Laundry Shop (15 Sukhumvit)",
          dropoffLocation: "Park Origin Thonglor (Room 4011 ตึก B)",
          dropoffCoords: { lat: 13.7317104, lng: 100.5848328 },
          status: "delivery",
          subStatus: "ready",
          laundryTypes: ["kilo"],
          totalAmount: 543,
          isPaid: true,
          paymentMethod: "card",
          paymentChannel: "Beam Checkout",
          remark: "Delivery: Leave at Lobby",
          scheduledAt: mkTime(10, 0),
          createdAt: baseDate,
        } as any,
      },
      {
        taskId: "DEMO-2-delivery",
        legType: "delivery",
        isCompleted: false,
        isActive: true,
        scheduledAt: mkTime(11, 0),
        targetLocation: "15 Sukhumvit Residences (Room 1204)",
        targetCoords: { lat: 13.7418765, lng: 100.5580877 },
        distance: 0.4,
        commission: 6,
        job: {
          id: "DEMO-02",
          customerName: "RAJKUMAR.K (DEMO)",
          customerPhone: "081-000-0002",
          pickupLocation: "That Laundry Shop (15 Sukhumvit)",
          dropoffLocation: "15 Sukhumvit Residences (Room 1204)",
          dropoffCoords: { lat: 13.7418765, lng: 100.5580877 },
          status: "delivery",
          subStatus: "ready",
          laundryTypes: ["kilo", "dry"],
          totalAmount: 904,
          isPaid: true,
          paymentMethod: "card",
          paymentChannel: "Credit Card",
          remark: "Delivery: Meet up",
          scheduledAt: mkTime(11, 0),
          createdAt: baseDate,
        } as any,
      },
      {
        taskId: "DEMO-3-delivery",
        legType: "delivery",
        isCompleted: false,
        isActive: true,
        scheduledAt: mkTime(12, 0),
        targetLocation: "NIA by Sansiri Phra Khanong (Room 99)",
        targetCoords: { lat: 13.7149103, lng: 100.6000502 },
        distance: 6.8,
        commission: 18,
        job: {
          id: "DEMO-03",
          customerName: "RYU (DEMO)",
          customerPhone: "081-000-0003",
          pickupLocation: "That Laundry Shop (15 Sukhumvit)",
          dropoffLocation: "NIA by Sansiri Phra Khanong (Room 99)",
          dropoffCoords: { lat: 13.7149103, lng: 100.6000502 },
          status: "delivery",
          subStatus: "ready",
          laundryTypes: ["kilo", "others"],
          totalAmount: 836,
          isPaid: true,
          paymentMethod: "transfer",
          paymentChannel: "PromptPay",
          remark: "Delivery: Leave at Lobby",
          scheduledAt: mkTime(12, 0),
          createdAt: baseDate,
        } as any,
      },
      {
        taskId: "DEMO-4-delivery",
        legType: "delivery",
        isCompleted: false,
        isActive: true,
        scheduledAt: mkTime(13, 0),
        targetLocation: "Novotel Living Sukhumvit Legacy Soi 29 (Room 2102)",
        targetCoords: { lat: 13.7352048, lng: 100.5654247 },
        distance: 1.4,
        commission: 6,
        job: {
          id: "DEMO-04",
          customerName: "LEGACY SUIT (DEMO)",
          customerPhone: "081-000-0004",
          pickupLocation: "That Laundry Shop (15 Sukhumvit)",
          dropoffLocation: "Novotel Living Sukhumvit Legacy Soi 29 (Room 2102)",
          dropoffCoords: { lat: 13.7352048, lng: 100.5654247 },
          status: "delivery",
          subStatus: "ready",
          laundryTypes: ["linens"],
          totalAmount: 650,
          isPaid: true,
          paymentMethod: "transfer",
          paymentChannel: "PromptPay",
          remark: "Delivery: Leave at Lobby",
          scheduledAt: mkTime(13, 0),
          createdAt: baseDate,
        } as any,
      },
      {
        taskId: "DEMO-5-delivery",
        legType: "delivery",
        isCompleted: false,
        isActive: true,
        scheduledAt: mkTime(14, 0),
        targetLocation: "Raveevan Space Sukhumvit 39 (Room 6A)",
        targetCoords: { lat: 13.7399234, lng: 100.570521 },
        distance: 2.1,
        commission: 6,
        job: {
          id: "DEMO-05",
          customerName: "PETYA TZUMAN (DEMO)",
          customerPhone: "081-000-0005",
          pickupLocation: "That Laundry Shop (15 Sukhumvit)",
          dropoffLocation: "Raveevan Space Sukhumvit 39 (Room 6A)",
          dropoffCoords: { lat: 13.7399234, lng: 100.570521 },
          status: "delivery",
          subStatus: "ready",
          laundryTypes: ["linens"],
          totalAmount: 723,
          isPaid: true,
          paymentMethod: "credit",
          paymentChannel: "Deduct Member",
          remark: "Delivery: Leave at Lobby",
          scheduledAt: mkTime(14, 0),
          createdAt: baseDate,
        } as any,
      },
    ];
    return demoStops;
  }, [isDemoPreviewMode, myJobs]);

  // Optimize rider route from their live GPS coordinates (or assigned branch)
  // Snap GPS origin to ~50m increments so micro GPS jitter does not re-run TSP optimization on every render
  const rawRiderOrigin = activeRider?.currentLocation || (activeRider?.branchId ? shopLocations.find(s => s.id === activeRider.branchId)?.coords : null) || { lat: 13.736717, lng: 100.523186 };
  const snappedOriginLat = Math.round(rawRiderOrigin.lat * 2000) / 2000;
  const snappedOriginLng = Math.round(rawRiderOrigin.lng * 2000) / 2000;
  const riderOrigin = useMemo(
    () => ({ lat: snappedOriginLat, lng: snappedOriginLng }),
    [snappedOriginLat, snappedOriginLng]
  );

  // Strictly optimize only orders whose status is ready (not pending / billing / process)
  const readyOptimizableJobs = useMemo(() => {
    return effectiveMyJobs.filter((t) => {
      if (t.legType === "delivery") {
        return t.job.subStatus === "ready" && !t.job.isStuck;
      }
      return ["pickup", "accepted"].includes(t.job.status);
    });
  }, [effectiveMyJobs]);

  const nonReadyJobs = useMemo(() => {
    const readyIds = new Set(readyOptimizableJobs.map((t) => t.taskId));
    return effectiveMyJobs.filter((t) => !readyIds.has(t.taskId));
  }, [effectiveMyJobs, readyOptimizableJobs]);

  const optimizedRouteResult = useMemo(() => {
    return optimizeRiderRoute(riderOrigin, readyOptimizableJobs);
  }, [riderOrigin, readyOptimizableJobs]);

  const chronologicalRouteMeta = useMemo(() => {
    let totalKm = 0;
    let prev = riderOrigin;
    const items = readyOptimizableJobs.map((task, idx) => {
      const coords = task.targetCoords || prev;
      const dist = calculateEstimatedDistanceKm(prev, coords);
      totalKm = Math.round((totalKm + dist) * 10) / 10;
      prev = coords;
      return {
        ...task,
        stopNumber: idx + 1,
        distanceFromPrevKm: dist,
      };
    });
    return { items, totalDistanceKm: totalKm };
  }, [riderOrigin, readyOptimizableJobs]);

  const routeSavedKm = useMemo(() => {
    return Math.max(0, Math.round((chronologicalRouteMeta.totalDistanceKm - optimizedRouteResult.totalDistanceKm) * 10) / 10);
  }, [chronologicalRouteMeta.totalDistanceKm, optimizedRouteResult.totalDistanceKm]);

  const routeSavedPercent = useMemo(() => {
    if (chronologicalRouteMeta.totalDistanceKm <= 0 || routeSavedKm <= 0) return 0;
    return Math.round((routeSavedKm / chronologicalRouteMeta.totalDistanceKm) * 100);
  }, [chronologicalRouteMeta.totalDistanceKm, routeSavedKm]);

  const displayActiveJobs: (RiderTask & { stopNumber?: number; distanceFromPrevKm?: number })[] = useMemo(() => {
    const orderedReady =
      routeSortMode === "optimized" && optimizedRouteResult.orderedTasks.length > 0
        ? optimizedRouteResult.orderedTasks.map((item) => ({
            ...item.task,
            stopNumber: item.stopNumber,
            distanceFromPrevKm: item.distanceFromPrevKm,
          }))
        : chronologicalRouteMeta.items;
    return [...orderedReady, ...nonReadyJobs];
  }, [routeSortMode, optimizedRouteResult, chronologicalRouteMeta, nonReadyJobs]);

  const [riderTransactions, setRiderTransactions] = useState<any[]>([]);
  const [txHistoryJobs, setTxHistoryJobs] = useState<Job[]>([]);

  useEffect(() => {
    if (!activeRider?.id) {
      setRiderTransactions([]);
      return;
    }
    getRiderTransactionsAction(activeRider.id)
      .then((data) => {
        setRiderTransactions(Array.isArray(data) ? data : []);
      })
      .catch((err) => {
        console.error("Failed to load rider transactions:", err);
      });
  }, [activeRider?.id, activeTab, jobs.length]);

  useEffect(() => {
    if (riderTransactions.length === 0) return;
    const knownIds = new Set([
      ...jobs.map((j) => j.id),
      ...txHistoryJobs.map((j) => j.id),
    ]);
    const missingIds = Array.from(
      new Set(
        riderTransactions
          .map((t) => t.jobId)
          .filter((id): id is string => Boolean(id && !knownIds.has(id)))
      )
    );
    if (missingIds.length === 0) return;
    getJobsByIdsAction(missingIds)
      .then((data) => {
        if (Array.isArray(data) && data.length > 0) {
          const normalized = data.map((raw: any) => ({
            ...raw,
            laundryTypes:
              typeof raw.laundryTypes === "string"
                ? raw.laundryTypes.split(",").filter(Boolean)
                : Array.isArray(raw.laundryTypes)
                  ? raw.laundryTypes
                  : [],
            pickupCoords:
              raw.pickupCoords ||
              (raw.pickupLat && raw.pickupLng
                ? { lat: raw.pickupLat, lng: raw.pickupLng }
                : undefined),
            dropoffCoords:
              raw.dropoffCoords ||
              (raw.dropoffLat && raw.dropoffLng
                ? { lat: raw.dropoffLat, lng: raw.dropoffLng }
                : undefined),
          })) as Job[];
          setTxHistoryJobs((prev) => {
            const byId = new Map(prev.map((j) => [j.id, j]));
            normalized.forEach((j) => byId.set(j.id, j));
            return Array.from(byId.values());
          });
        }
      })
      .catch((err) => {
        console.error("Failed to fetch historical jobs for rider transactions:", err);
      });
  }, [riderTransactions, jobs, txHistoryJobs]);

  const historyJobs: RiderTask[] = useMemo(() => {
    if (showCommission && historyMode === "monthly") {
      const targetMonthYear = format(historyDate, "MMMM yyyy");
      const filteredTxs = riderTransactions
        .filter((t) => {
          if (!t?.createdAt) return false;
          const txDate = new Date(t.createdAt);
          if (isNaN(txDate.getTime())) return false;
          return format(txDate, "MMMM yyyy") === targetMonthYear;
        })
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

      const jobLookup = new Map<string, Job>();
      txHistoryJobs.forEach((j) => jobLookup.set(j.id, j));
      jobs.forEach((j) => jobLookup.set(j.id, j));

      return filteredTxs.map((t): RiderTask => {
        const matchedJob = t.jobId ? jobLookup.get(t.jobId) : undefined;
        const legType: "pickup" | "delivery" =
          typeof t.type === "string" && t.type.includes("pickup") ? "pickup" : "delivery";
        const txDate = new Date(t.createdAt);
        const fallbackJob: Job = matchedJob || ({
          id: t.jobId || t.id,
          customerName: t.detail || `Job #${t.jobId || "-"}`,
          customerPhone: "",
          pickupLocation: t.detail || "-",
          dropoffLocation: t.detail || "-",
          status: "completed",
          laundryTypes: [],
          totalAmount: 0,
          isPaid: true,
          scheduledAt: txDate,
          createdAt: txDate,
        } as any);

        return {
          taskId: `${t.jobId || t.id}-${legType}-${t.id}`,
          job: fallbackJob,
          legType,
          isCompleted: true,
          isActive: false,
          scheduledAt: txDate,
          completedAt: txDate,
          targetLocation:
            legType === "pickup"
              ? fallbackJob.pickupLocation || t.detail || "-"
              : fallbackJob.dropoffLocation || t.detail || "-",
          targetCoords:
            legType === "pickup" ? fallbackJob.pickupCoords : fallbackJob.dropoffCoords,
          distance:
            legType === "pickup"
              ? fallbackJob.pickupDistance || fallbackJob.distance || 0
              : fallbackJob.deliveryDistance || fallbackJob.distance || 0,
          commission: Number(t.amount) || 0,
        };
      });
    }

    return allTasks
      .filter((t) => {
        if (t.job.status === "cancel") return false;
        if (!t.isCompleted) return false;
        const jobDate = t.completedAt || t.scheduledAt;
        if (historyMode === "daily") {
          if (!isSameDay(jobDate, historyDate)) return false;
        } else {
          if (!isSameMonth(jobDate, historyDate) || jobDate.getFullYear() !== historyDate.getFullYear()) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const aTime = a.completedAt?.getTime() || a.scheduledAt.getTime();
        const bTime = b.completedAt?.getTime() || b.scheduledAt.getTime();
        return bTime - aTime;
      });
  }, [showCommission, riderTransactions, historyDate, historyMode, jobs, txHistoryJobs, allTasks]);

  const totalHistoryJobs = historyJobs.length;
  const totalCommission = Math.round(historyJobs.reduce((acc, t) => acc + t.commission, 0) * 100) / 100;

  // Super Search (multi-term across Active Jobs, Upcoming/Held Tasks, and Full Job History)
  const searchTerms = useMemo(
    () => riderSearchQuery.trim().toLowerCase().split(/\s+/).filter(Boolean),
    [riderSearchQuery]
  );
  const isSuperSearchActive = searchTerms.length > 0;

  const upcomingOrHeldTasks = useMemo(() => {
    const activeIds = new Set(displayActiveJobs.map((t) => t.taskId));
    return allTasks
      .filter((t) => t.isActive && !t.isCompleted && !activeIds.has(t.taskId))
      .sort((a, b) => a.scheduledAt.getTime() - b.scheduledAt.getTime());
  }, [allTasks, displayActiveJobs]);

  const allCompletedHistoryPool = useMemo(() => {
    const baseCompleted = allTasks
      .filter((t) => t.isCompleted && t.job.status !== "cancel")
      .sort((a, b) => {
        const aTime = a.completedAt?.getTime() || a.scheduledAt.getTime();
        const bTime = b.completedAt?.getTime() || b.scheduledAt.getTime();
        return bTime - aTime;
      });

    if (!showCommission || riderTransactions.length === 0) {
      return baseCompleted;
    }

    const seenKeys = new Set(baseCompleted.map((t) => `${t.job.id}-${t.legType}`));
    const jobLookup = new Map<string, Job>();
    txHistoryJobs.forEach((j) => jobLookup.set(j.id, j));
    jobs.forEach((j) => jobLookup.set(j.id, j));

    const extraTxTasks: RiderTask[] = [];
    for (const t of riderTransactions) {
      if (!t?.createdAt) continue;
      const legType: "pickup" | "delivery" =
        typeof t.type === "string" && t.type.includes("pickup") ? "pickup" : "delivery";
      const dedupKey = `${t.jobId || t.id}-${legType}`;
      if (t.jobId && seenKeys.has(dedupKey)) continue;
      seenKeys.add(dedupKey);

      const matchedJob = t.jobId ? jobLookup.get(t.jobId) : undefined;
      const txDate = new Date(t.createdAt);
      if (isNaN(txDate.getTime())) continue;

      const fallbackJob: Job = matchedJob || ({
        id: t.jobId || t.id,
        customerName: t.detail || `Job #${t.jobId || "-"}`,
        customerPhone: "",
        pickupLocation: t.detail || "-",
        dropoffLocation: t.detail || "-",
        status: "completed",
        laundryTypes: [],
        totalAmount: 0,
        isPaid: true,
        scheduledAt: txDate,
        createdAt: txDate,
      } as any);

      extraTxTasks.push({
        taskId: `${t.jobId || t.id}-${legType}-${t.id}`,
        job: fallbackJob,
        legType,
        isCompleted: true,
        isActive: false,
        scheduledAt: txDate,
        completedAt: txDate,
        targetLocation:
          legType === "pickup"
            ? fallbackJob.pickupLocation || t.detail || "-"
            : fallbackJob.dropoffLocation || t.detail || "-",
        targetCoords: legType === "pickup" ? fallbackJob.pickupCoords : fallbackJob.dropoffCoords,
        distance:
          legType === "pickup"
            ? fallbackJob.pickupDistance || fallbackJob.distance || 0
            : fallbackJob.deliveryDistance || fallbackJob.distance || 0,
        commission: Number(t.amount) || 0,
      });
    }

    return [...baseCompleted, ...extraTxTasks].sort((a, b) => {
      const aTime = a.completedAt?.getTime() || a.scheduledAt.getTime();
      const bTime = b.completedAt?.getTime() || b.scheduledAt.getTime();
      return bTime - aTime;
    });
  }, [allTasks, showCommission, riderTransactions, txHistoryJobs, jobs]);

  const matchesRiderTask = useMemo(() => {
    return (task: RiderTask): boolean => {
      if (searchTerms.length === 0) return true;
      const job = task.job;
      const customer = findMatchingCustomer(customers, {
        customerId: job.customerId,
        customerName: job.customerName,
        customerPhone: job.customerPhone,
      });
      const { notes, rawObject } = extractAdminNotes(job.adminNotesJson);
      const notesText = notes.map((n) => n.text).join(" ");
      const isLoadedOnVehicle = Boolean(
        rawObject?.deliveryLoadedOnVehicleAt ||
        (Array.isArray(rawObject?.deliveryLoadedImageUrls) && rawObject.deliveryLoadedImageUrls.length > 0)
      );
      const isWalkIn = job.source === "pos" || (job.type as string) === "in_store";
      const isPaidEffective = isJobFullyPaid(job) || (isWalkIn ? Boolean(job.isShopPaid) : Boolean(job.isPaid));
      const isCash = job.paymentChannel === "Cash / COD" || (job.paymentMethod || "").toLowerCase() === "cash";
      const remarkStr = job.remark || "";
      const isExpress50 = remarkStr.includes("Express 50%");
      const isExpress100 = remarkStr.includes("Express 100%");
      const branchName = shopLocations.find((s) => s.id === job.branchId)?.name || "";
      const procBranchId = getJobProcessingBranchId(job);
      const procBranchName = procBranchId ? shopLocations.find((s) => s.id === procBranchId)?.name || "" : "";

      const shortId = (job.id || "").split("-")[0];
      const scheduledLabel = (() => {
        try {
          return format(task.scheduledAt, "dd MMM yyyy HH:mm");
        } catch {
          return "";
        }
      })();

      const searchableBlob = [
        job.id || "",
        job.id ? `#${job.id}` : "",
        shortId,
        (job as any).billNo || "",
        (job as any).proformaNumber || "",
        job.customerName || "",
        customer?.name || "",
        customer?.nickName || "",
        customer?.memberId || "",
        customer?.defaultAddress || "",
        customer?.secondaryAddress || "",
        ...(customer?.addresses || []).map((a) => `${a.label || ""} ${a.placeName || ""} ${a.address || ""} ${a.roomNumber || ""}`),
        job.customerPhone || "",
        customer?.phone || "",
        customer?.secondaryPhone || "",
        task.targetLocation || "",
        job.pickupLocation || "",
        job.dropoffLocation || "",
        branchName,
        procBranchName,
        task.legType === "pickup" ? "pickup รับผ้า ขารับ" : "delivery ส่งผ้า ขาส่ง",
        job.status || "",
        job.subStatus || "",
        job.subStatus === "ready" ? "ready พร้อมส่ง" : "",
        task.isCompleted ? "completed เสร็จแล้ว ประวัติ" : "",
        job.status === "cancel" ? "cancel ยกเลิก" : "",
        job.isStuck ? "stuck ติดปัญหา พักไว้" : "",
        isLoadedOnVehicle ? "loaded ขึ้นรถแล้ว" : "",
        job.paymentChannel || "",
        job.paymentMethod || "",
        String(job.totalAmount ?? ""),
        isCash ? "cash cod เงินสด เก็บเงินปลายทาง" : "",
        isPaidEffective ? "paid จ่ายแล้ว ชำระแล้ว" : "unpaid ยังไม่จ่าย ค้างชำระ",
        isExpress50 || isExpress100 ? "express ด่วน" : "",
        customer?.isVIP ? "vip" : "",
        customer?.isMember ? "member สมาชิก" : "",
        remarkStr,
        notesText,
        scheduledLabel,
      ]
        .join(" ")
        .toLowerCase();

      const digitsBlob = [
        job.id || "",
        job.customerPhone || "",
        customer?.phone || "",
        customer?.secondaryPhone || "",
        (job as any).billNo || "",
        (job as any).proformaNumber || "",
      ]
        .join(" ")
        .replace(/[^0-9]/g, "");

      return searchTerms.every((term) => {
        if (searchableBlob.includes(term)) return true;
        const termDigits = term.replace(/[^0-9]/g, "");
        return termDigits.length >= 3 && digitsBlob.includes(termDigits);
      });
    };
  }, [searchTerms, customers, shopLocations]);

  const filteredActiveJobs = useMemo(
    () => (isSuperSearchActive ? displayActiveJobs.filter(matchesRiderTask) : displayActiveJobs),
    [isSuperSearchActive, displayActiveJobs, matchesRiderTask]
  );

  const filteredUpcomingTasks = useMemo(
    () => (isSuperSearchActive ? upcomingOrHeldTasks.filter(matchesRiderTask) : []),
    [isSuperSearchActive, upcomingOrHeldTasks, matchesRiderTask]
  );

  const filteredAllHistoryJobs = useMemo(
    () => (isSuperSearchActive ? allCompletedHistoryPool.filter(matchesRiderTask).slice(0, 30) : historyJobs),
    [isSuperSearchActive, allCompletedHistoryPool, historyJobs, matchesRiderTask]
  );

  const totalSuperSearchMatches =
    filteredActiveJobs.length + filteredUpcomingTasks.length + filteredAllHistoryJobs.length;

  function handleAccept(jobId: string) {
    if (!activeRider) return;
    jobStore.acceptJob(jobId, activeRider.id);
    toast.success("Job started! You are now busy.", {
      icon: <CheckCircle2 size={18} className="text-emerald-500" />,
    });
    setExpandedMap(null);
    if (activeRider && activeRider.status !== "offline") {
       riderStore.updateRider(activeRider.id, { status: "busy" });
    }
  }

  const [isUploadingProof, setIsUploadingProof] = useState(false);

  function resolveJobAndSubTypeForCapture(captureKey: string, seq: number): { jobId: string; subType: string } {
    const isLoadFlow = captureKey.endsWith("-load");
    const jobId = captureKey
      .replace(/-(pickup|delivery)-load$/, "")
      .replace(/-load$/, "")
      .replace(/-(pickup|delivery)$/, "");
    const subType = isLoadFlow ? `proofs-load-${Date.now()}-${seq}` : `proofs-${seq}`;
    return { jobId, subType };
  }

  function removeCapturedPhoto(captureKey: string, entryId: string) {
    setCapturedPhotos((prev) => {
      const existing = prev[captureKey] || [];
      const removed = existing.find((p) => p.id === entryId);
      if (removed) revokePhotoEntries([removed]);
      const nextList = existing.filter((p) => p.id !== entryId);
      const copy = { ...prev, [captureKey]: nextList };
      capturedPhotosRef.current = copy;
      return copy;
    });
  }

  function clearCapturedPhotosForKey(captureKey: string) {
    setCapturedPhotos((prev) => {
      const existing = prev[captureKey];
      if (existing) revokePhotoEntries(existing);
      const copy = { ...prev };
      delete copy[captureKey];
      capturedPhotosRef.current = copy;
      return copy;
    });
  }

  async function addCapturedPhotoAndPreUpload(captureKey: string, rawInput: File | Blob, fileBaseName: string) {
    const seq = photoSeqRef.current[captureKey] || 0;
    photoSeqRef.current[captureKey] = seq + 1;
    const { jobId, subType } = resolveJobAndSubTypeForCapture(captureKey, seq);

    const compressed = await compressRiderImage(rawInput, {
      fileName: `${fileBaseName}-${seq}`,
    });

    const entryId = `${captureKey}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const entry: CapturedPhotoEntry = {
      id: entryId,
      previewUrl: compressed.previewUrl,
      file: compressed.file,
      subType,
      jobId,
      originalBytes: compressed.originalBytes,
      compressedBytes: compressed.compressedBytes,
      compressMs: compressed.compressMs,
      status: "uploading",
    };

    const uploadPromise = uploadRiderPhotoWithFallback({
      file: compressed.file,
      jobId,
      subType,
    }).then(
      (res) => {
        setCapturedPhotos((prev) => {
          const currentList = prev[captureKey];
          if (!currentList || !currentList.some((item) => item.id === entryId)) {
            return prev;
          }
          const updated = {
            ...prev,
            [captureKey]: currentList.map((item) =>
              item.id === entryId
                ? {
                    ...item,
                    status: "uploaded" as const,
                    uploadedUrl: res.url,
                    uploadMs: res.uploadMs,
                    viaFallback: res.viaFallback,
                    uploadPromise: undefined,
                  }
                : item
            ),
          };
          capturedPhotosRef.current = updated;
          return updated;
        });
        return res.url;
      },
      (err) => {
        // Silent background failure (e.g. inside elevator without signal) — Confirm button will retry automatically
        console.warn("[RiderPreUpload] Background pre-upload deferred to Confirm:", err?.message || err);
        setCapturedPhotos((prev) => {
          const currentList = prev[captureKey];
          if (!currentList || !currentList.some((item) => item.id === entryId)) {
            return prev;
          }
          const updated = {
            ...prev,
            [captureKey]: currentList.map((item) =>
              item.id === entryId
                ? { ...item, status: "pending_retry" as const, uploadPromise: undefined }
                : item
            ),
          };
          capturedPhotosRef.current = updated;
          return updated;
        });
        throw err;
      }
    );

    // Prevent unhandled rejection noise when background pre-upload fails silently
    uploadPromise.catch(() => {});
    entry.uploadPromise = uploadPromise;

    setCapturedPhotos((prev) => {
      const nextList = [...(prev[captureKey] || []), entry];
      const updated = { ...prev, [captureKey]: nextList };
      capturedPhotosRef.current = updated;
      return updated;
    });
  }
  addCapturedPhotoRef.current = addCapturedPhotoAndPreUpload;

  async function finalizePhotoUploads(
    captureKey: string,
    flow: RiderUploadBatchMetrics["flow"]
  ): Promise<{ urls: string[]; metrics: RiderUploadBatchMetrics }> {
    const entries = capturedPhotosRef.current[captureKey] || capturedPhotos[captureKey] || [];
    const preUploadedCount = entries.filter((e) => e.status === "uploaded" && Boolean(e.uploadedUrl)).length;
    const waitStartedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
    let fallbackCount = entries.filter((e) => Boolean(e.viaFallback)).length;

    const urls = await Promise.all(
      entries.map(async (entry) => {
        if (entry.uploadedUrl) {
          return entry.uploadedUrl;
        }
        if (entry.uploadPromise) {
          try {
            return await entry.uploadPromise;
          } catch {
            // Retry immediately on explicit Confirm click
          }
        }
        const retryRes = await uploadRiderPhotoWithFallback({
          file: entry.file,
          jobId: entry.jobId,
          subType: entry.subType,
        });
        if (retryRes.viaFallback) fallbackCount += 1;
        return retryRes.url;
      })
    );

    const confirmUploadWaitMs = Math.round(
      (typeof performance !== "undefined" ? performance.now() : Date.now()) - waitStartedAt
    );
    const totalOriginalBytes = entries.reduce((sum, e) => sum + (e.originalBytes || 0), 0);
    const totalCompressedBytes = entries.reduce((sum, e) => sum + (e.compressedBytes || 0), 0);
    const totalCompressMs = entries.reduce((sum, e) => sum + (e.compressMs || 0), 0);

    return {
      urls,
      metrics: {
        flow,
        photoCount: entries.length,
        preUploadedCount,
        fallbackCount,
        originalKB: Math.round(totalOriginalBytes / 1024),
        compressedKB: Math.round(totalCompressedBytes / 1024),
        compressMs: totalCompressMs,
        confirmUploadWaitMs,
      },
    };
  }

  const isTransientDbTimeoutError = (err: unknown): boolean => {
    const msg = err instanceof Error ? err.message : String(err || "");
    return /Unable to start a transaction|Transaction API error|P2028|timed out|timeout|ECONNRESET|Connection terminated/i.test(msg);
  };

  async function retryTransientSave<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
    let lastErr: unknown;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        return await fn();
      } catch (err) {
        lastErr = err;
        if (!isTransientDbTimeoutError(err) || attempt === maxRetries) {
          throw err;
        }
        toast.info(`เซิร์ฟเวอร์กำลังหนาแน่น กำลังลองบันทึกซ้ำอัตโนมัติ (${attempt + 1}/${maxRetries})...`);
        await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      }
    }
    throw lastErr;
  }

  async function handleComplete(taskId: string): Promise<boolean> {
    const jobId = taskId.replace(/-pickup$|-delivery$/, "");
    const entries = capturedPhotosRef.current[taskId] || capturedPhotos[taskId];
    if (!entries || entries.length === 0) {
      toast.error("Please take at least one photo as proof of delivery!");
      return false;
    }

    const confirmStartedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
    setIsUploadingProof(true);
    let photosUploaded = false;

    try {
      const legType = taskId.endsWith("-pickup") ? "pickup" : "delivery";
      const { urls: finalProofUrls, metrics } = await finalizePhotoUploads(
        taskId,
        legType === "pickup" ? "complete_pickup" : "complete_delivery"
      );
      photosUploaded = true;

      const jsonProofUrls = JSON.stringify(finalProofUrls);
      markSelfTaskAction(taskId);
      await retryTransientSave(() =>
        jobStore.completeJob(jobId, jsonProofUrls, legType, {
          actorId: user?.id || activeRider?.id,
          actorName: activeRider?.name || user?.name || user?.email || "Rider",
          actorRole: user?.role || "rider",
          _riderMetrics: metrics,
        })
      );

      const totalConfirmMs = Math.round(
        (typeof performance !== "undefined" ? performance.now() : Date.now()) - confirmStartedAt
      );
      console.info("[RiderTiming]", { jobId, taskId, ...metrics, totalConfirmMs });

      // Free Object URLs & RAM immediately after completion
      clearCapturedPhotosForKey(taskId);

      toast.success("Job marked as completed! 🎉");
      // Return to online status if not already offline and no other active jobs
      if (activeRider && activeRider.status !== "offline" && myJobs.filter((t) => !t.isCompleted && t.taskId !== taskId).length === 0) {
        riderStore.updateRider(activeRider.id, { status: "online" });
      }
      return true;
    } catch (error) {
      console.error(error);
      if (photosUploaded && isTransientDbTimeoutError(error)) {
        toast.error("รูปอัปโหลดเรียบร้อยแล้ว แต่เซิร์ฟเวอร์กำลังหนาแน่น กรุณากด Confirm Completion อีกครั้ง (Server busy — please retry)");
      } else if (photosUploaded) {
        toast.error(`รูปอัปโหลดแล้ว แต่บันทึกปิดงานไม่สำเร็จ: ${error instanceof Error ? error.message : "Unknown error"}`);
      } else {
        toast.error(`Failed to upload proof: ${error instanceof Error ? error.message : "Unknown error"}`);
      }
      return false;
    } finally {
      setIsUploadingProof(false);
    }
  }

  async function handleConfirmVehicleLoad(task: RiderTask) {
    const captureKey = `${task.taskId}-load`;
    const jobId = task.job.id;
    const entries = capturedPhotosRef.current[captureKey] || capturedPhotos[captureKey];

    if (!entries || entries.length === 0) {
      toast.error("Please take at least 1 loading photo first (กรุณาถ่ายรูปขึ้นรถอย่างน้อย 1 รูป)");
      return;
    }

    const confirmStartedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
    setIsUploadingVehicleLoad(true);
    let photosUploaded = false;

    try {
      const { urls: finalLoadUrls, metrics } = await finalizePhotoUploads(captureKey, "vehicle_load");
      photosUploaded = true;

      const nowIso = new Date().toISOString();
      const riderIdVal = activeRider?.id || user?.id || "rider";
      const riderNameVal = activeRider?.nickname
        ? `${activeRider.nickname} (${activeRider.name})`
        : activeRider?.name || (user as any)?.name || user?.email || "Rider";

      const { notes: existingNotes, rawObject } = extractAdminNotes(task.job.adminNotesJson);
      const existingLoadedUrls = Array.isArray(rawObject?.deliveryLoadedImageUrls)
        ? rawObject.deliveryLoadedImageUrls
        : [];
      const mergedLoadedUrls = [...existingLoadedUrls, ...finalLoadUrls];

      const newLog: AdminNoteLog = {
        id: Math.random().toString(36).substring(7),
        userId: riderIdVal,
        userName: riderNameVal,
        text: "📦 Confirmed Loaded on Vehicle (ยืนยันเอาผ้าขึ้นรถแล้ว เตรียมจัดส่ง)",
        imageUrls: finalLoadUrls,
        timestamp: nowIso,
      };

      const updatedNotes = [...existingNotes, newLog];
      const nextAdminNotesObj: Record<string, any> = {
        ...(rawObject && typeof rawObject === "object" ? rawObject : {}),
        deliveryLoadedOnVehicleAt: nowIso,
        deliveryLoadedByRiderId: riderIdVal,
        deliveryLoadedByRiderName: riderNameVal,
        deliveryLoadedImageUrls: mergedLoadedUrls,
        notes: updatedNotes,
      };
      const nextAdminNotesJson = JSON.stringify(nextAdminNotesObj);

      const nextStatus = ["billing", "process", "active", "ready_to_wash", "washed"].includes(task.job.status as string)
        ? "delivery"
        : task.job.status;
      const nextSubStatus = task.job.subStatus !== "ready" ? "ready" : task.job.subStatus;
      const updatedLegs = task.job.legs
        ? {
            ...task.job.legs,
            deliveryOutbound: {
              ...task.job.legs.deliveryOutbound,
              status: "in_transit" as const,
            },
          }
        : undefined;

      await retryTransientSave(() =>
        jobStore.updateJobDetails(
          jobId,
          {
            status: nextStatus as any,
            ...(nextSubStatus !== task.job.subStatus ? { subStatus: nextSubStatus as any } : {}),
            adminNotesJson: nextAdminNotesJson,
            ...(updatedLegs ? { legs: updatedLegs } : {}),
          },
          {
            actorId: riderIdVal,
            actorName: riderNameVal,
            actorRole: user?.role || "rider",
            _riderMetrics: metrics,
          }
        )
      );

      const totalConfirmMs = Math.round(
        (typeof performance !== "undefined" ? performance.now() : Date.now()) - confirmStartedAt
      );
      console.info("[RiderTiming]", { jobId, captureKey, ...metrics, totalConfirmMs });

      // Clear temporary capture state & revoke Object URLs
      clearCapturedPhotosForKey(captureKey);

      if (selectedJob && selectedJob.job.id === jobId) {
        setSelectedJob({
          ...selectedJob,
          job: {
            ...selectedJob.job,
            status: nextStatus as any,
            subStatus: nextSubStatus as any,
            adminNotesJson: nextAdminNotesJson,
            ...(updatedLegs ? { legs: updatedLegs } : {}),
          },
        });
      }

      if (activeRider && activeRider.status !== "offline") {
        riderStore.updateRider(activeRider.id, { status: "busy" });
      }

      toast.success("Loaded on vehicle confirmed! Ready for delivery (ยืนยันเอาผ้าขึ้นรถแล้ว) 🚚");
      setJobToLoadVehicle(null);
    } catch (error) {
      console.error(error);
      if (photosUploaded && isTransientDbTimeoutError(error)) {
        toast.error("รูปอัปโหลดเรียบร้อยแล้ว แต่เซิร์ฟเวอร์กำลังหนาแน่น กรุณากดยืนยันอีกครั้ง (Server busy — please retry)");
      } else if (photosUploaded) {
        toast.error(`รูปอัปโหลดแล้ว แต่บันทึกสถานะไม่สำเร็จ: ${error instanceof Error ? error.message : "Unknown error"}`);
      } else {
        toast.error(`Upload failed (อัปโหลดไม่สำเร็จ): ${error instanceof Error ? error.message : "Unknown error"}`);
      }
    } finally {
      setIsUploadingVehicleLoad(false);
    }
  }

  async function handleConfirmCancelTask() {
    if (!jobToCancel) return;
    const trimmedReason = cancelReason.trim();
    if (!trimmedReason) {
      toast.error("Please enter a cancellation reason (กรุณาระบุเหตุผลยกเลิกงาน)");
      return;
    }

    setIsCancellingJob(true);
    try {
      const job = jobToCancel.job;
      const legType = jobToCancel.legType;
      const nowIso = new Date().toISOString();
      const riderIdVal = activeRider?.id || user?.id || "rider";
      const riderNameVal = activeRider?.nickname
        ? `${activeRider.nickname} (${activeRider.name})`
        : activeRider?.name || (user as any)?.name || user?.email || "Rider";

      const cancelAlertObj = {
        id: `cancel-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        jobId: job.id,
        customerName: job.customerName || "Customer Guest",
        customerPhone: job.customerPhone || "",
        targetLocation: jobToCancel.targetLocation || (legType === "pickup" ? job.pickupLocation : job.dropoffLocation) || "-",
        legType,
        riderId: riderIdVal,
        riderName: riderNameVal,
        reason: trimmedReason,
        cancelledAt: nowIso,
        acknowledged: false,
      };

      const { notes: existingNotes, rawObject } = extractAdminNotes(job.adminNotesJson);
      const cancelLog: AdminNoteLog = {
        id: Math.random().toString(36).substring(7),
        userId: riderIdVal,
        userName: riderNameVal,
        text: `🚨 Rider Cancelled Task (${legType === "pickup" ? "Pickup" : "Delivery"}) — Reason: ${trimmedReason}`,
        timestamp: nowIso,
      };

      const existingCancelHistory = Array.isArray(rawObject?.riderCancelHistory)
        ? rawObject.riderCancelHistory
        : [];

      const nextAdminNotesObj: Record<string, any> = {
        ...(rawObject && typeof rawObject === "object" ? rawObject : {}),
        riderCancelAlert: cancelAlertObj,
        riderCancelHistory: [...existingCancelHistory, cancelAlertObj],
        notes: [...existingNotes, cancelLog],
      };

      if (legType === "delivery") {
        // Clear vehicle loaded state when delivery rider cancels so the new rider loads fresh
        nextAdminNotesObj.deliveryLoadedOnVehicleAt = null;
        nextAdminNotesObj.deliveryLoadedByRiderId = null;
        nextAdminNotesObj.deliveryLoadedByRiderName = null;
        nextAdminNotesObj.deliveryLoadedImageUrls = [];
      }

      const nextAdminNotesJson = JSON.stringify(nextAdminNotesObj);

      const updatedLegs = job.legs ? { ...job.legs } : undefined;
      const updates: Partial<Job> = {
        adminNotesJson: nextAdminNotesJson,
      };

      if (legType === "pickup") {
        updates.pickupRiderId = "" as any;
        if (job.riderId === activeRider?.id) {
          updates.riderId = "" as any;
        }
        if (updatedLegs) {
          updatedLegs.pickupOutbound = { ...updatedLegs.pickupOutbound, riderId: "", status: "pending" };
          updatedLegs.pickupInbound = { ...updatedLegs.pickupInbound, riderId: "", status: "pending" };
          updates.legs = updatedLegs;
        }
      } else {
        updates.deliveryRiderId = "" as any;
        if (updatedLegs) {
          updatedLegs.deliveryOutbound = { ...updatedLegs.deliveryOutbound, riderId: "", status: "pending" };
          updatedLegs.deliveryInbound = { ...updatedLegs.deliveryInbound, riderId: "", status: "pending" };
          updates.legs = updatedLegs;
        }
      }

      markSelfTaskAction(jobToCancel.taskId);
      await jobStore.updateJobDetails(job.id, updates, {
        actorId: riderIdVal,
        actorName: riderNameVal,
        actorRole: user?.role || "rider",
      });

      toast.success("Task cancelled & Dispatcher notified (ยกเลิกงานและแจ้งจัดคิวแล้ว)");
      setJobToCancel(null);
      setCancelReason("");
      setSelectedJob(null);

      if (activeRider && activeRider.status !== "offline" && myJobs.filter((t) => !t.isCompleted && t.taskId !== jobToCancel.taskId).length === 0) {
        riderStore.updateRider(activeRider.id, { status: "online" });
      }
    } catch (err: any) {
      console.error(err);
      toast.error(`Failed to cancel task (ยกเลิกไม่สำเร็จ): ${err?.message || "Unknown error"}`);
    } finally {
      setIsCancellingJob(false);
    }
  }

  async function handleCapture(taskId: string, event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (event.target) event.target.value = "";
    if (!file) return;

    try {
      await addCapturedPhotoAndPreUpload(taskId, file, `${taskId}-proof`);
    } catch (err) {
      console.error("[Camera] Web capture processing failed:", err);
      toast.error("Could not process photo. Please try again.");
    }
  }

  /**
   * Decodes a Capacitor Camera photo result (`webPath` or `path`) into a Blob
   * for both direct camera returns and `appRestoredResult` recovery.
   */
  async function readNativePhotoAsBlob(photo: { webPath?: string; path?: string }): Promise<Blob | null> {
    if (!photo?.path && !photo?.webPath) return null;

    if (photo.webPath) {
      try {
        const webRes = await fetch(photo.webPath);
        if (webRes.ok) {
          return await webRes.blob();
        }
      } catch {
        // Fall back to Filesystem read below
      }
    }

    if (photo.path) {
      const { Filesystem } = await import('@capacitor/filesystem');
      const fileData = await Filesystem.readFile({ path: photo.path });
      const base64 = typeof fileData.data === 'string' ? fileData.data : '';
      if (base64) {
        const binaryStr = atob(base64);
        const bytes = new Uint8Array(binaryStr.length);
        for (let i = 0; i < binaryStr.length; i++) {
          bytes[i] = binaryStr.charCodeAt(i);
        }
        return new Blob([bytes], { type: 'image/jpeg' });
      }
    }

    return null;
  }

  async function takePhotoNative(taskId: string) {
    try {
      try {
        sessionStorage.setItem('rider_pending_camera_task_id', taskId);
      } catch {}

      // Dynamically import Capacitor plugins to avoid SSR issues
      const { Camera, CameraResultType, CameraSource } = await import('@capacitor/camera');

      // Use Uri resultType — this is the ONLY mode where saveToGallery actually works on Android
      const photo = await Camera.getPhoto({
        quality: 88,
        width: 1600,
        height: 1600,
        allowEditing: false,
        resultType: CameraResultType.Uri,
        source: CameraSource.Camera,
        saveToGallery: true,
        correctOrientation: true,
        presentationStyle: 'fullscreen',
      });

      const rawBlob = await readNativePhotoAsBlob(photo);
      if (!rawBlob) return;

      await addCapturedPhotoAndPreUpload(taskId, rawBlob, `${taskId}-proof`);
      toast.success('Photo saved to gallery ✅');
    } catch (err: any) {
      if (err?.message?.includes('cancelled') || err?.message?.includes('cancel') || err?.message?.includes('User cancelled')) return;
      console.error('[Camera] Native capture failed:', err);
      toast.error('Could not open camera. Please try again.');
    } finally {
      try {
        sessionStorage.removeItem('rider_pending_camera_task_id');
      } catch {}
    }
  }

  async function savePhotoToDevice(file: File, filename: string) {
    // 1. Try Web Share API (Android WebView & modern mobile browsers)
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({
          files: [new File([file], filename, { type: file.type || 'image/jpeg' })],
          title: 'Proof Photo',
        });
        return;
      } catch (err: any) {
        if (err?.name === 'AbortError') return;
        console.warn('[savePhoto] Web Share API failed:', err);
      }
    }

    // 2. Fallback: <a download> for desktop browsers
    try {
      const objectUrl = window.URL.createObjectURL(file);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => window.URL.revokeObjectURL(objectUrl), 2000);
    } catch (err) {
      console.error('[savePhoto] Fallback download failed:', err);
    }
  }


  function toggleMap(jobId: string) {
    setExpandedMap((prev) => (prev === jobId ? null : jobId));
  }

  function toggleRiderStatus() {
    if (!activeRider) return;
    if (activeRider.status === "busy") {
      toast.error("You cannot change status while working on an active job.");
      return;
    }
    const newStatus = activeRider.status === "online" ? "offline" : "online";
    const setAt = Date.now();
    intendedStatusRef.current = newStatus === "online" ? newStatus : null; // ✅ lock intended status briefly until server commit finishes
    intendedStatusSetAtRef.current = setAt;
    riderStore
      .updateRider(activeRider.id, { status: newStatus })
      .catch(() => {})
      .finally(() => {
        if (newStatus === "online") {
          setTimeout(() => {
            if (intendedStatusSetAtRef.current === setAt) {
              intendedStatusRef.current = null;
            }
          }, 2500);
        }
      });
    if (newStatus === "online") {
      const todayBkk = getBangkokDateString();
      intendedStatusDateRef.current = todayBkk;
      isRiderOfflineRef.current = false;
      activeRiderIdRef.current = activeRider.id;
      sessionStorage.setItem("riderWelcomedDate", todayBkk);
      toast.success("You are now online!");
    } else {
      intendedStatusRef.current = null; // ✅ allow DB to sync when going offline intentionally
      intendedStatusDateRef.current = null;
      isRiderOfflineRef.current = true;
      activeRiderIdRef.current = undefined;
      toast("You are now offline.", { icon: "💤" });
    }
  }

  return (
    <ProtectedRoute allowedRole={["rider", "admin"]}>
      <input 
        type="file" 
        accept="image/*" 
        ref={chatFileInputRef} 
        className="hidden" 
        onChange={(e) => {
          if (selectedJob) {
            handleUploadChatImage(e, selectedJob.job.id);
          }
        }} 
      />
      <AnimatePresence mode="wait">
        <motion.div
        className="min-h-screen bg-gray-50"
        variants={pageVariants}
        initial="initial"
        animate="animate"
        exit="exit"
        key="rider-page"
      >
        {/* Admin Rider Preview Bar */}
        {user?.role === "admin" && (
          <div className="bg-slate-900 text-white sticky top-0 z-[100] border-b border-slate-800 shadow-sm">
            <div className="max-w-md mx-auto px-3.5 py-2 flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-1.5 font-bold shrink-0 text-slate-300">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                <span>Rider View:</span>
              </div>
              <div className="flex items-center gap-2 min-w-0 flex-1 justify-end">
                <select
                  value={activeRider?.id || ""}
                  onChange={(e) => setSelectedPreviewRiderId(e.target.value)}
                  className="bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs px-2.5 py-1 rounded-lg border border-slate-700 focus:outline-none cursor-pointer truncate max-w-[220px] transition-colors"
                >
                  {riders.map((r) => {
                    const count = jobs.filter(j =>
                      (j.pickupRiderId === r.id && ["accepted", "pickup"].includes(j.status)) ||
                      ((j.deliveryRiderId === r.id || (!j.deliveryRiderId && j.riderId === r.id)) && ["washed", "delivery"].includes(j.status) && !j.isStuck)
                    ).length;
                    const label = r.nickname ? `${r.nickname} (${r.name})` : r.name;
                    return (
                      <option key={r.id} value={r.id}>
                        {count > 0 ? `🟢 ${label} — ${count} stops` : label}
                      </option>
                    );
                  })}
                </select>
                <button
                  type="button"
                  onClick={() => setIsDemoPreviewMode((v) => !v)}
                  className={`text-[10.5px] font-extrabold px-2 py-1 rounded-md border shrink-0 transition-colors cursor-pointer ${
                    isDemoPreviewMode
                      ? "bg-amber-500 text-slate-950 border-amber-400"
                      : "bg-slate-800 text-amber-300 border-slate-700 hover:bg-slate-700"
                  }`}
                  title="Preview 5 mock stops in browser memory without touching the database"
                >
                  {isDemoPreviewMode ? "🧪 Demo: ON" : "🧪 Demo"}
                </button>
                <Link href="/admin" className="text-[11px] font-bold text-indigo-300 hover:text-white px-2 py-1 rounded-md bg-slate-800/80 border border-slate-700 shrink-0 transition-colors">
                  Admin
                </Link>
              </div>
            </div>
          </div>
        )}

        {/* Mobile Container */}
        <div className="mx-auto max-w-md min-h-screen flex flex-col shadow-xl bg-slate-50/70">
          {/* Redesigned App Header */}
          <header className="sticky top-0 z-50 bg-white/95 backdrop-blur-md border-b border-slate-200/80 px-4 py-3">
            <div className="flex items-center justify-between gap-2">
              {/* Left: Rider Avatar & Identity */}
              <div className="flex items-center gap-2.5 min-w-0 flex-1 overflow-hidden">
                <button
                  onClick={toggleRiderStatus}
                  className="relative group transition-transform hover:scale-105 active:scale-95 shrink-0 cursor-pointer"
                  title="Tap to toggle Online / Offline"
                >
                  <motion.div
                    className={`h-11 w-11 rounded-full flex items-center justify-center text-white font-bold text-sm shadow-xs overflow-hidden border-2 bg-slate-100 ${
                      activeRider?.status === 'online' ? 'border-emerald-500 ring-2 ring-emerald-500/20' :
                      activeRider?.status === 'busy' ? 'border-amber-500 ring-2 ring-amber-500/20' : 'border-slate-300'
                    }`}
                  >
                    {activeRider?.avatarUrl ? (
                      <img src={activeRider.avatarUrl} alt="Avatar" className="h-full w-full object-cover" />
                    ) : (
                      <User size={20} className="text-slate-400" />
                    )}
                  </motion.div>
                  <span className={`absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full border-2 border-white ${
                    activeRider?.status === 'online' ? 'bg-emerald-500' :
                    activeRider?.status === 'busy' ? 'bg-amber-500' : 'bg-slate-400'
                  }`} />
                </button>

                <div className="min-w-0 flex-1">
                  <h3 className="font-black text-slate-900 text-[15px] leading-tight truncate">
                    {activeRider?.name || "Rider"}
                  </h3>
                  <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                    <span className="uppercase text-[10.5px] font-bold tracking-wide text-slate-600 bg-slate-100 border border-slate-200/80 px-1.5 py-0.2 rounded-md whitespace-nowrap max-w-full truncate">
                      {activeRider?.vehiclePlate || "1กข 1234"}
                    </span>
                    <span className="text-[11px] text-amber-500 font-extrabold whitespace-nowrap">
                      ★ {activeRider?.rating.toFixed(1) || "5.0"}
                    </span>
                    {gpsActive && activeRider?.status !== 'offline' && (
                      <span className="inline-flex items-center gap-0.5 text-[9.5px] uppercase font-extrabold text-blue-600 bg-blue-50 border border-blue-200/70 px-1.5 py-0.2 rounded-md whitespace-nowrap">
                        <MapPin size={9} className="animate-pulse" /> GPS
                      </span>
                    )}
                    {nativeAppVersion && (
                      <span className="text-[9.5px] font-bold text-slate-400 bg-slate-100/80 border border-slate-200/60 px-1.5 py-0.2 rounded-md whitespace-nowrap">
                        v{nativeAppVersion}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Right: Status Pill & Logout */}
              <div className="flex items-center gap-1.5 shrink-0">
                {riderExpenseContext?.enabled && (
                  <button
                    type="button"
                    onClick={() => {
                      loadRiderExpenseContext(activeRider?.id);
                      setRiderExpenseOpen(true);
                    }}
                    className="p-2 rounded-xl bg-amber-50 text-amber-700 border border-amber-200 hover:bg-amber-100 active:scale-95 transition-colors cursor-pointer shrink-0"
                    title="บันทึกรายจ่ายค่าน้ำมัน / ซ่อมบำรุง"
                    aria-label="บันทึกรายจ่ายค่าน้ำมัน / ซ่อมบำรุง"
                  >
                    <Fuel size={15} className="text-amber-600" />
                  </button>
                )}
                <FitScreenToggle variant="compact" showSettings={false} />
                <button
                  type="button"
                  onClick={toggleRiderStatus}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-black uppercase tracking-wider border transition-all cursor-pointer ${
                    activeRider?.status === 'online'
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                      : activeRider?.status === 'busy'
                        ? 'bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100'
                        : 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200'
                  }`}
                >
                  <span className={`h-2 w-2 rounded-full ${
                    activeRider?.status === 'online' ? 'bg-emerald-500 animate-pulse' :
                    activeRider?.status === 'busy' ? 'bg-amber-500 animate-pulse' : 'bg-slate-400'
                  }`} />
                  <span>{activeRider?.status || "Offline"}</span>
                </button>

                <button
                  onClick={handleLogout}
                  title="Logout"
                  className="p-2 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 border border-transparent hover:border-rose-100 transition-colors cursor-pointer"
                >
                  <LogOut size={16} />
                </button>
              </div>
            </div>
          </header>

          {!isOnline && (
            <div className="bg-rose-600 text-white text-xs font-bold px-4 py-2 text-center shadow-sm">
              ⚠️ ไม่มีสัญญาณอินเทอร์เน็ต — กรุณาหาจุดที่มีสัญญาณก่อนกดปิดงาน (Offline)
            </div>
          )}

          {/* ============ Pull to Refresh Indicator ============ */}
          <div 
            className="flex justify-center transition-all duration-150 overflow-hidden bg-white/50 backdrop-blur-sm border-b border-slate-100/50 sticky top-[65px] z-50"
            style={{ 
              height: pullDistance > 0 || isPullRefreshing ? `${pullDistance}px` : "0px",
              opacity: pullDistance > 0 || isPullRefreshing ? 1 : 0
            }}
          >
            <div className="flex items-center justify-center gap-2 py-2">
              {isPullRefreshing ? (
                <Loader2 className="animate-spin text-blue-600" size={16} />
              ) : (
                <RefreshCw 
                  style={{ transform: `rotate(${pullDistance * 4}deg)` }} 
                  className="text-blue-500 transition-transform" 
                  size={16} 
                />
              )}
              <span className="text-[10px] font-black tracking-widest text-slate-500 uppercase">
                {isPullRefreshing ? "Syncing..." : pullDistance >= 60 ? "Release to sync" : "Pull to sync"}
              </span>
            </div>
          </div>

          {/* Tabs */}
          <Tabs value={activeTab} onValueChange={setActiveTab} className="flex-1 flex flex-col">
            <div className="sticky top-[65px] z-40 bg-white/95 backdrop-blur-md border-b border-slate-200/80 px-4 py-2.5 space-y-2">
              <TabsList className="grid w-full grid-cols-2 h-10 bg-slate-100/90 rounded-xl p-1">
                <TabsTrigger
                  value="myjobs"
                  className="gap-1.5 text-xs font-extrabold data-[state=active]:bg-white data-[state=active]:shadow-xs data-[state=active]:text-slate-900 cursor-pointer rounded-lg transition-all"
                >
                  <Truck size={14} />
                  <span>My Jobs</span>
                  {(isSuperSearchActive ? filteredActiveJobs.length : effectiveMyJobs.length) > 0 && (
                    <span className="ml-0.5 rounded-full bg-indigo-600 px-1.5 py-0.2 text-[10px] font-black text-white">
                      {isSuperSearchActive ? filteredActiveJobs.length : effectiveMyJobs.length}
                    </span>
                  )}
                </TabsTrigger>
                <TabsTrigger
                  value="history"
                  className="gap-1.5 text-xs font-extrabold data-[state=active]:bg-white data-[state=active]:shadow-xs data-[state=active]:text-slate-900 cursor-pointer rounded-lg transition-all"
                >
                  <CheckCircle2 size={14} />
                  <span>Job History</span>
                  {(isSuperSearchActive ? filteredAllHistoryJobs.length : historyJobs.length) > 0 && (
                    <span className="ml-0.5 rounded-full bg-emerald-100 px-1.5 py-0.2 text-[10px] font-black text-emerald-700">
                      {isSuperSearchActive ? filteredAllHistoryJobs.length : historyJobs.length}
                    </span>
                  )}
                </TabsTrigger>
              </TabsList>

              {/* Super Search Bar */}
              <div className="relative">
                <Search
                  size={15}
                  className={`absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none transition-colors ${
                    isSuperSearchActive ? "text-indigo-600" : "text-slate-400"
                  }`}
                />
                <Input
                  ref={riderSearchInputRef}
                  type="text"
                  value={riderSearchQuery}
                  onChange={(e) => setRiderSearchQuery(e.target.value)}
                  placeholder="Super Search: เลขงาน, ชื่อ, เบอร์, คอนโด/ห้อง, COD..."
                  className={`h-9 pl-9 pr-8 text-xs rounded-xl transition-all ${
                    isSuperSearchActive
                      ? "bg-indigo-50/40 border-indigo-300 ring-2 ring-indigo-500/15 focus:bg-white"
                      : "bg-slate-50 border-slate-200 focus:bg-white"
                  } focus-visible:ring-indigo-500`}
                />
                {riderSearchQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setRiderSearchQuery("");
                      riderSearchInputRef.current?.focus();
                    }}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1 rounded-full hover:bg-slate-100 cursor-pointer"
                    title="Clear search"
                  >
                    <X size={13} />
                  </button>
                )}
              </div>

              {isSuperSearchActive && (
                <div className="px-2.5 py-1.5 bg-indigo-50/90 border border-indigo-200 rounded-xl flex items-center justify-between gap-2 text-[11px]">
                  <div className="flex items-center gap-1.5 text-indigo-900 font-medium truncate">
                    <Sparkles size={12} className="text-indigo-600 shrink-0" />
                    <span className="truncate">
                      Super Search: <span className="font-bold text-indigo-950">&quot;{riderSearchQuery.trim()}&quot;</span>
                    </span>
                    <span className="bg-indigo-100 text-indigo-800 font-extrabold px-1.5 py-0.2 rounded-full text-[10px] border border-indigo-200 shrink-0">
                      พบ {totalSuperSearchMatches} งาน
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setRiderSearchQuery("");
                      riderSearchInputRef.current?.focus();
                    }}
                    className="text-[11px] font-bold text-indigo-600 hover:text-indigo-800 hover:underline shrink-0 cursor-pointer"
                  >
                    ล้าง
                  </button>
                </div>
              )}
            </div>

            {/* My Jobs */}
            <TabsContent value="myjobs" className="flex-1 px-3.5 py-3.5 space-y-3 mt-0 relative">
              {activeRider?.status === 'offline' && (
                <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-white/60 backdrop-blur-sm rounded-xl">
                  <div className="bg-white p-6 rounded-2xl shadow-xl flex flex-col items-center max-w-[80%] text-center border border-slate-100">
                    <div className="w-16 h-16 bg-slate-100 rounded-full flex items-center justify-center mb-4">
                      <Truck size={32} className="text-slate-400" />
                    </div>
                    <h3 className="text-xl font-black text-slate-800 mb-2">You are Offline</h3>
                    <p className="text-sm font-medium text-slate-500 mb-6">
                      Go online to accept and manage your jobs.
                    </p>
                    <Button 
                      className="w-full bg-blue-600 hover:bg-blue-700 text-white font-bold h-12 rounded-xl text-lg shadow-sm"
                      onClick={handleGoOnline}
                    >
                      Go Online
                    </Button>
                  </div>
                </div>
              )}
              {effectiveMyJobs.length === 0 && !isSuperSearchActive ? (
                <motion.div
                  initial={{ opacity: 0, scale: 0.9 }}
                  animate={{ opacity: 1, scale: 1 }}
                  className="flex flex-col items-center justify-center py-16 text-slate-400"
                >
                  <Truck size={48} strokeWidth={1} />
                  <p className="mt-3 text-sm font-medium">No jobs yet</p>
                  <p className="text-xs text-slate-400 mt-1">Accept a job to get started!</p>
                </motion.div>
              ) : isSuperSearchActive && totalSuperSearchMatches === 0 ? (
                <motion.div
                  initial={{ opacity: 0, scale: 0.95 }}
                  animate={{ opacity: 1, scale: 1 }}
                  className="flex flex-col items-center justify-center py-14 text-slate-400 text-center px-4"
                >
                  <Search size={42} strokeWidth={1.2} className="text-slate-300" />
                  <p className="mt-3 text-sm font-bold text-slate-600">
                    ไม่พบงานที่ตรงกับ &quot;{riderSearchQuery.trim()}&quot;
                  </p>
                  <p className="text-xs text-slate-400 mt-1">
                    ลองค้นหาด้วยเลขงาน, ชื่อลูกค้า, เบอร์โทร, คอนโด หรือหมายเหตุ
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setRiderSearchQuery("")}
                    className="mt-3 rounded-xl text-xs font-bold"
                  >
                    ล้างคำค้นหา
                  </Button>
                </motion.div>
              ) : (
                <>
                  {/* Compact Route Optimizer Card (shown when 2+ active jobs and not searching) */}
                  {!isSuperSearchActive && readyOptimizableJobs.length >= 2 && (
                    <div className="bg-gradient-to-br from-slate-900 via-slate-900 to-indigo-950 text-white p-3.5 rounded-2xl shadow-md border border-slate-800/90 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <div className="w-8 h-8 rounded-xl bg-indigo-500/20 border border-indigo-400/30 flex items-center justify-center shrink-0">
                            <Route size={16} className="text-amber-400" />
                          </div>
                          <div className="min-w-0">
                            <div className="text-xs font-black tracking-wide flex items-center gap-1.5">
                              <span>Smart Route</span>
                              {routeSortMode === "optimized" ? (
                                <span className="bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-[9px] px-1.5 py-0.2 rounded-md font-extrabold">
                                  OPTIMIZED
                                </span>
                              ) : (
                                <span className="bg-slate-800 text-slate-300 border border-slate-700 text-[9px] px-1.5 py-0.2 rounded-md font-bold">
                                  BY TIME
                                </span>
                              )}
                            </div>
                            <p className="text-[10.5px] text-slate-300 truncate">
                              {readyOptimizableJobs.length} stops • ~{routeSortMode === "optimized" ? optimizedRouteResult.totalDistanceKm : chronologicalRouteMeta.totalDistanceKm} km total
                              {routeSavedKm > 0 && routeSortMode === "optimized" ? ` (saves ${routeSavedKm} km)` : ""}
                            </p>
                          </div>
                        </div>

                        {/* Toggle between Shortest and By Time */}
                        <div className="inline-flex bg-slate-800/90 p-0.5 rounded-xl border border-slate-700 shrink-0">
                          <button
                            type="button"
                            onClick={() => setRouteSortMode("optimized")}
                            className={`px-2.5 py-1 rounded-lg text-[10px] font-extrabold transition-all cursor-pointer whitespace-nowrap ${
                              routeSortMode === "optimized"
                                ? "bg-indigo-600 text-white shadow-2xs"
                                : "text-slate-400 hover:text-white"
                            }`}
                          >
                            ⚡ Shortest
                          </button>
                          <button
                            type="button"
                            onClick={() => setRouteSortMode("time")}
                            className={`px-2.5 py-1 rounded-lg text-[10px] font-extrabold transition-all cursor-pointer whitespace-nowrap ${
                              routeSortMode === "time"
                                ? "bg-indigo-600 text-white shadow-2xs"
                                : "text-slate-400 hover:text-white"
                            }`}
                          >
                            ⏰ By Time
                          </button>
                        </div>
                      </div>

                      {/* Compact 3-Metric Strip + Expandable Stop Preview */}
                      <div className="grid grid-cols-3 gap-1.5 bg-slate-950/60 p-1.5 rounded-xl border border-slate-800/80 text-center">
                        <div className="px-1.5 py-1 rounded-lg bg-indigo-950/50 border border-indigo-800/40">
                          <div className="text-[8.5px] text-indigo-300 font-bold uppercase">⚡ Shortest</div>
                          <div className="text-[11px] font-black text-white">~{optimizedRouteResult.totalDistanceKm} km</div>
                        </div>
                        <div className="px-1.5 py-1 rounded-lg bg-slate-900/70 border border-slate-800">
                          <div className="text-[8.5px] text-slate-400 font-bold uppercase">⏰ By Time</div>
                          <div className="text-[11px] font-bold text-slate-400 line-through">~{chronologicalRouteMeta.totalDistanceKm} km</div>
                        </div>
                        <div className="px-1.5 py-1 rounded-lg bg-emerald-950/60 border border-emerald-700/40">
                          <div className="text-[8.5px] text-emerald-300 font-bold uppercase">Distance Saved</div>
                          <div className="text-[11px] font-black text-emerald-400">
                            {routeSavedKm > 0 ? `-${routeSavedKm} km (${routeSavedPercent}%)` : "Optimal"}
                          </div>
                        </div>
                      </div>

                      {/* Collapsible Stop Timeline Drawer */}
                      <div className="bg-slate-950/40 rounded-xl border border-slate-800/70 overflow-hidden">
                        <button
                          type="button"
                          onClick={() => setShowRouteTimeline((v) => !v)}
                          className="w-full px-2.5 py-1.5 flex items-center justify-between text-[10.5px] font-bold text-slate-300 hover:text-white cursor-pointer transition-colors"
                        >
                          <div className="flex items-center gap-1.5 truncate">
                            <span className="text-indigo-400">📍</span>
                            <span className="truncate">
                              {displayActiveJobs.filter((it) => it.stopNumber !== undefined).map((it, idx) => `#${it.stopNumber || idx + 1} ${(it.targetLocation?.split("(")[0]?.replace("⭐ ", "") || it.job.customerName || "Stop").slice(0, 10)}`).join(" ➔ ")}
                            </span>
                          </div>
                          <span className="text-[10px] text-indigo-300 font-extrabold shrink-0 ml-2">
                            {showRouteTimeline ? "Hide ▴" : "Stops ▾"}
                          </span>
                        </button>

                        {showRouteTimeline && (
                          <div className="px-2 pb-2 pt-1 space-y-1 border-t border-slate-800/70">
                            {displayActiveJobs.filter((item) => item.stopNumber !== undefined).map((item, idx) => (
                              <div key={item.taskId} className="flex items-center justify-between gap-2 text-[11px] bg-slate-900/90 px-2 py-1 rounded-lg border border-slate-800">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span className={`w-4 h-4 rounded-full text-[9.5px] font-black flex items-center justify-center shrink-0 ${
                                    routeSortMode === "optimized" ? "bg-indigo-600 text-white" : "bg-slate-700 text-slate-200"
                                  }`}>
                                    {item.stopNumber || idx + 1}
                                  </span>
                                  <span className="font-bold text-slate-100 truncate">
                                    {item.targetLocation?.split("(")[0]?.replace("⭐ ", "") || item.job.customerName}
                                  </span>
                                </div>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <span className="text-[9.5px] text-slate-400 font-mono">
                                    {format(item.scheduledAt, "HH:mm")}
                                  </span>
                                  <span className="text-[9.5px] font-extrabold text-emerald-400 bg-emerald-950/80 px-1.5 py-0.2 rounded border border-emerald-800/50 whitespace-nowrap">
                                    +{item.distanceFromPrevKm ?? 0} km
                                  </span>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* One-click open full multi-stop navigation in Google Maps */}
                      {optimizedRouteResult.googleMapsUrl && (
                        <a
                          href={optimizedRouteResult.googleMapsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="w-full flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 text-white py-2.5 px-3 rounded-xl text-xs font-black transition-all shadow-sm shadow-emerald-950/40"
                        >
                          <Navigation size={14} className="fill-white" />
                          <span>Start Full Route in Google Maps ({readyOptimizableJobs.length} stops)</span>
                          <ExternalLink size={12} className="opacity-80" />
                        </a>
                      )}
                    </div>
                  )}

                  <AnimatePresence mode="popLayout">
                    {filteredActiveJobs.map((task, i) => {
                      const customer = findMatchingCustomer(customers, {
                        customerId: task.job.customerId,
                        customerName: task.job.customerName,
                        customerPhone: task.job.customerPhone,
                      });
                      return (
                        <motion.div
                          key={task.taskId}
                          custom={i}
                          variants={cardVariants}
                          initial="initial"
                          animate="animate"
                          exit="exit"
                          layout
                          whileHover={{ scale: 1.01 }}
                        >
                          <RiderJobCard 
                            task={task} 
                            customer={customer} 
                            showCommission={showCommission} 
                            onClick={() => setSelectedJob(task)} 
                            branchName={shopLocations.find(s => s.id === task.job.branchId)?.name}
                            processingBranchName={(() => {
                              const procId = getJobProcessingBranchId(task.job);
                              return procId && procId !== task.job.branchId ? shopLocations.find(s => s.id === procId)?.name : undefined;
                            })()}
                            stopNumber={task.stopNumber}
                            distanceFromPrevKm={task.distanceFromPrevKm}
                          />
                        </motion.div>
                      );
                    })}
                  </AnimatePresence>

                  {isSuperSearchActive && filteredUpcomingTasks.length > 0 && (
                    <div className="pt-2 space-y-2.5">
                      <div className="flex items-center justify-between px-1">
                        <span className="text-[11px] font-black uppercase tracking-wider text-amber-700 bg-amber-50 border border-amber-200 px-2.5 py-0.5 rounded-full">
                          งานล่วงหน้า / พักไว้ ({filteredUpcomingTasks.length})
                        </span>
                      </div>
                      {filteredUpcomingTasks.map((task) => {
                        const customer = findMatchingCustomer(customers, {
                          customerId: task.job.customerId,
                          customerName: task.job.customerName,
                          customerPhone: task.job.customerPhone,
                        });
                        return (
                          <RiderJobCard
                            key={`search-upcoming-${task.taskId}`}
                            task={task}
                            customer={customer}
                            showCommission={showCommission}
                            onClick={() => setSelectedJob(task)}
                            branchName={shopLocations.find(s => s.id === task.job.branchId)?.name}
                            processingBranchName={(() => {
                              const procId = getJobProcessingBranchId(task.job);
                              return procId && procId !== task.job.branchId ? shopLocations.find(s => s.id === procId)?.name : undefined;
                            })()}
                          />
                        );
                      })}
                    </div>
                  )}

                  {isSuperSearchActive && filteredAllHistoryJobs.length > 0 && (
                    <div className="pt-2 space-y-2.5">
                      <div className="flex items-center justify-between px-1">
                        <span className="text-[11px] font-black uppercase tracking-wider text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-full">
                          ประวัติงานที่เสร็จแล้ว ({filteredAllHistoryJobs.length})
                        </span>
                      </div>
                      {filteredAllHistoryJobs.map((task) => {
                        const customer = findMatchingCustomer(customers, {
                          customerId: task.job.customerId,
                          customerName: task.job.customerName,
                          customerPhone: task.job.customerPhone,
                        });
                        return (
                          <RiderJobCard
                            key={`search-history-${task.taskId}`}
                            task={task}
                            customer={customer}
                            showCommission={showCommission}
                            isHistory={true}
                            onClick={() => setSelectedJob(task)}
                            branchName={shopLocations.find(s => s.id === task.job.branchId)?.name}
                            processingBranchName={(() => {
                              const procId = getJobProcessingBranchId(task.job);
                              return procId && procId !== task.job.branchId ? shopLocations.find(s => s.id === procId)?.name : undefined;
                            })()}
                          />
                        );
                      })}
                    </div>
                  )}
                </>
              )}
            </TabsContent>

            {/* Job History */}
            <TabsContent value="history" className="flex-1 px-4 py-4 space-y-3 mt-0">
              {isSuperSearchActive ? (
                <div className="flex items-center justify-between bg-slate-100/90 border border-slate-200 rounded-xl px-3 py-2 text-xs">
                  <span className="font-bold text-slate-600">
                    กำลังค้นหาจากประวัติงานทั้งหมด ({filteredAllHistoryJobs.length} งาน)
                  </span>
                  {filteredActiveJobs.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setActiveTab("myjobs")}
                      className="font-extrabold text-indigo-600 hover:text-indigo-800 cursor-pointer shrink-0"
                    >
                      พบใน My Jobs ({filteredActiveJobs.length}) ➔
                    </button>
                  )}
                </div>
              ) : (
                <>
                  <div className="flex bg-slate-100 p-1 rounded-xl mb-3">
                <button
                  onClick={() => setHistoryMode("daily")}
                  className={`flex-1 py-1.5 text-xs font-bold rounded-lg transition-colors ${historyMode === "daily" ? "bg-white text-slate-800 shadow-sm" : "text-slate-500 hover:text-slate-700"}`}
                >
                  Daily
                </button>
                <button
                  onClick={() => setHistoryMode("monthly")}
                  className={`flex-1 py-1.5 text-xs font-bold rounded-lg transition-colors ${historyMode === "monthly" ? "bg-white text-slate-800 shadow-sm" : "text-slate-500 hover:text-slate-700"}`}
                >
                  Monthly
                </button>
              </div>

              <div className="flex items-center justify-between mb-4 bg-white p-1 rounded-xl border border-slate-200 shadow-sm">
                <Button variant="ghost" className="w-10 h-10 p-0 rounded-full" onClick={() => setHistoryDate(prev => historyMode === 'daily' ? addDays(prev, -1) : addMonths(prev, -1))}>
                  <ChevronLeft size={20} className="text-slate-500" />
                </Button>
                <div className="flex items-center gap-2 font-bold text-slate-700 relative overflow-hidden">
                  <CalendarIcon size={16} className="text-slate-400" />
                  {historyMode === 'daily' 
                    ? (isToday(historyDate) ? "Today" : format(historyDate, "dd MMM yyyy")) 
                    : format(historyDate, "MMMM yyyy")}
                  <input 
                    type={historyMode === 'daily' ? "date" : "month"}
                    className="absolute inset-0 opacity-0 w-full h-full cursor-pointer z-10"
                    value={historyMode === 'daily' ? format(historyDate, 'yyyy-MM-dd') : format(historyDate, 'yyyy-MM')}
                    onChange={(e) => {
                      if (e.target.value) {
                        const newDate = new Date(e.target.value);
                        if (!isNaN(newDate.getTime())) {
                          setHistoryDate(newDate);
                        }
                      }
                    }}
                  />
                </div>
                <Button 
                  variant="ghost" 
                  className={`w-10 h-10 p-0 rounded-full ${((historyMode === 'daily' && isToday(historyDate)) || (historyMode === 'monthly' && isSameMonth(historyDate, new Date()))) ? 'opacity-50' : ''}`}
                  onClick={() => {
                    if (historyMode === 'daily' && !isToday(historyDate)) setHistoryDate(prev => addDays(prev, 1));
                    if (historyMode === 'monthly' && !isSameMonth(historyDate, new Date())) setHistoryDate(prev => addMonths(prev, 1));
                  }}
                  disabled={(historyMode === 'daily' && isToday(historyDate)) || (historyMode === 'monthly' && isSameMonth(historyDate, new Date()))}
                >
                  <ChevronRight size={20} className="text-slate-500" />
                </Button>
              </div>

              {showCommission && (
                <div className="bg-gradient-to-r from-emerald-500 to-teal-500 rounded-xl p-4 text-white shadow-md mb-4 flex items-center justify-between">
                  <div>
                    <p className="text-emerald-50 text-xs font-medium uppercase tracking-wider mb-1">
                      {historyMode === 'daily' 
                        ? (isToday(historyDate) ? "Today's Earnings" : "Earnings")
                        : "Monthly Earnings"}
                    </p>
                    <p className="text-2xl font-black">฿{totalCommission}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-emerald-50 text-xs font-medium uppercase tracking-wider mb-1">Total Jobs</p>
                    <p className="text-xl font-bold">{totalHistoryJobs}</p>
                  </div>
                </div>
              )}
              
              {!showCommission && (
                <div className="bg-gradient-to-r from-indigo-500 to-blue-500 rounded-xl p-4 text-white shadow-md mb-4 flex items-center justify-between">
                  <div>
                    <p className="text-indigo-50 text-xs font-medium uppercase tracking-wider mb-1">
                      {historyMode === 'daily' 
                        ? (isToday(historyDate) ? "Today's Deliveries" : "Deliveries")
                        : "Monthly Deliveries"}
                    </p>
                    <p className="text-2xl font-black">{totalHistoryJobs} <span className="text-sm font-medium">Jobs</span></p>
                  </div>
                  <div className="text-right flex items-center justify-center">
                    <CheckCircle2 size={32} className="text-indigo-200/50" />
                  </div>
                </div>
              )}
                </>
              )}

              {filteredAllHistoryJobs.length === 0 ? (
                isSuperSearchActive ? (
                  <motion.div
                    initial={{ opacity: 0, scale: 0.95 }}
                    animate={{ opacity: 1, scale: 1 }}
                    className="flex flex-col items-center justify-center py-14 text-slate-400 text-center px-4"
                  >
                    <Search size={42} strokeWidth={1.2} className="text-slate-300" />
                    <p className="mt-3 text-sm font-bold text-slate-600">
                      ไม่พบประวัติงานที่ตรงกับ &quot;{riderSearchQuery.trim()}&quot;
                    </p>
                    {filteredActiveJobs.length > 0 && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setActiveTab("myjobs")}
                        className="mt-3 rounded-xl text-xs font-bold text-indigo-600 border-indigo-200"
                      >
                        ดูงานที่พบใน My Jobs ({filteredActiveJobs.length})
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setRiderSearchQuery("")}
                      className="mt-2 rounded-xl text-xs font-bold"
                    >
                      ล้างคำค้นหา
                    </Button>
                  </motion.div>
                ) : (
                  <motion.div
                    initial={{ opacity: 0, scale: 0.9 }}
                    animate={{ opacity: 1, scale: 1 }}
                    className="flex flex-col items-center justify-center py-16 text-slate-400"
                  >
                    <CheckCircle2 size={48} strokeWidth={1} />
                    <p className="mt-3 text-sm font-medium">
                      No completed jobs {historyMode === 'daily' ? (isToday(historyDate) ? 'today' : 'on this date') : 'this month'}
                    </p>
                    <p className="text-xs text-slate-400 mt-1">Completed jobs will appear here</p>
                  </motion.div>
                )
              ) : (
                <AnimatePresence mode="popLayout">
                  {filteredAllHistoryJobs.map((task, i) => {
                    const customer = findMatchingCustomer(customers, {
                      customerId: task.job.customerId,
                      customerName: task.job.customerName,
                      customerPhone: task.job.customerPhone,
                    });
                    return (
                      <motion.div
                        key={task.taskId}
                        custom={i}
                        variants={cardVariants}
                        initial="initial"
                        animate="animate"
                        exit="exit"
                        layout
                      >
                        <RiderJobCard 
                          task={task} 
                          customer={customer} 
                          showCommission={showCommission} 
                          isHistory={true}
                          branchName={shopLocations.find(s => s.id === task.job.branchId)?.name}
                          processingBranchName={(() => {
                            const procId = getJobProcessingBranchId(task.job);
                            return procId && procId !== task.job.branchId ? shopLocations.find(s => s.id === procId)?.name : undefined;
                          })()}
                          onClick={() => setSelectedJob(task)} 
                        />
                      </motion.div>
                    );
                  })}
                </AnimatePresence>
              )}
            </TabsContent>
          </Tabs>
          
          <div className="mt-8 text-center pb-8">
            <Link href="/privacy" className="inline-flex items-center justify-center gap-1.5 text-[11px] font-semibold text-slate-400 hover:text-slate-600 transition-colors uppercase tracking-wider">
              <ShieldCheck size={14} />
              Privacy Policy
            </Link>
          </div>
        </div>
      </motion.div>
    </AnimatePresence>

      <Dialog open={showOnlinePopup} onOpenChange={setShowOnlinePopup}>
        <DialogContent className="sm:max-w-md w-[90vw] rounded-2xl mx-auto p-6 bg-white border-none shadow-2xl">
          <DialogHeader className="space-y-4 text-center sm:text-center flex flex-col items-center">
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-100">
              <CheckCircle2 className="h-8 w-8 text-emerald-600" />
            </div>
            <DialogTitle className="text-xl font-bold text-slate-900">Go Online?</DialogTitle>
            <DialogDescription className="text-sm text-slate-500 font-medium px-4 leading-relaxed">
              You are currently offline. Would you like to go online now to start receiving and processing laundry jobs?
            </DialogDescription>
          </DialogHeader>
          <div className="mt-8 grid grid-cols-1 sm:grid-cols-2 gap-3 w-full">
            <Button
              variant="outline"
              onClick={() => {
                setShowOnlinePopup(false);
                sessionStorage.setItem("riderWelcomed", "true");
              }}
              className="w-full h-12 rounded-xl text-slate-600 border-slate-200 font-bold hover:bg-slate-50"
            >
              Stay Offline
            </Button>
            <Button
              onClick={handleGoOnline}
              className="w-full h-12 rounded-xl bg-emerald-600 text-white font-bold hover:bg-emerald-700 shadow-md shadow-emerald-600/20"
            >
              Go Online Now
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Job Detail Modal */}
      <Dialog open={!!selectedJob} onOpenChange={(open) => !open && setSelectedJob(null)}>
        <DialogContent showCloseButton={false} className="sm:max-w-md w-[95vw] rounded-2xl mx-auto p-0 bg-gray-50 border-none shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
          {selectedJob && (() => {
            const legType = selectedJob.legType;
            const targetLocation = selectedJob.targetLocation;
            
            const targetCoords = selectedJob.targetCoords;
            const distance = selectedJob.distance;
            
            const customer = findMatchingCustomer(customers, {
              customerId: selectedJob.job.customerId,
              customerName: selectedJob.job.customerName,
              customerPhone: selectedJob.job.customerPhone,
            });
            const customerIsVip = customer?.isVIP || false;
            const customerIsMember = customer?.isMember || false;
            const remarks = selectedJob.job.remark ? selectedJob.job.remark.split(" | ") : [];
            const isExpress50 = remarks.some(r => r.includes("Express 50%"));
            const isExpress100 = remarks.some(r => r.includes("Express 100%"));
            const displayDate = selectedJob.scheduledAt ? new Date(selectedJob.scheduledAt) : new Date();
            const formattedTime = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(displayDate);
            const legInstruction = remarks.find(r => 
              legType === 'pickup' 
                ? (r.startsWith('ไปรับ:') || r.startsWith('Pickup:')) 
                : (r.startsWith('ไปส่ง:') || r.startsWith('Delivery:'))
            );
            
            const branchName = shopLocations.find(s => s.id === selectedJob.job.branchId)?.name;
            const formattedBranch = (() => {
              if (!branchName) return null;
              const match = branchName.match(/\(([^)]+)\)/);
              const clean = match ? match[1].trim() : branchName.replace(/^That Laundry Shop\s*\(?/i, '').replace(/\)$/, '').trim();
              return clean.length > 10 ? clean.slice(0, 10) + '...' : clean;
            })();
            const procBranchId = getJobProcessingBranchId(selectedJob.job);
            const processingBranchName = procBranchId && procBranchId !== selectedJob.job.branchId ? shopLocations.find(s => s.id === procBranchId)?.name : undefined;
            const formattedProcessingBranch = (() => {
              if (!processingBranchName) return null;
              const match = processingBranchName.match(/\(([^)]+)\)/);
              const clean = match ? match[1].trim() : processingBranchName.replace(/^That Laundry Shop\s*\(?/i, '').replace(/\)$/, '').trim();
              return clean.length > 12 ? clean.slice(0, 12) + '...' : clean;
            })();

            const cleanRemark = remarks.filter(r => {
              const t = r.trim();
              if (!t) return false;
              if (t.startsWith("Proforma:")) return false;
              if (t.startsWith("Discount:")) return false;
              if (t.startsWith("VAT:")) return false;
              if (t.startsWith("Promo:")) return false;
              if (t.startsWith("Req Tax Inv")) return false;
              if (t.startsWith("Free Delivery")) return false;
              if (t.includes("Express 50%") || t.includes("Express 100%") || t.startsWith("Express")) return false;
              if (t.startsWith("ไปรับ:") || t.startsWith("Pickup:")) return false;
              if (t.startsWith("ไปส่ง:") || t.startsWith("Delivery:")) return false;
              if (t.startsWith("[Noname Web Booking]")) return false;
              if (t.startsWith("TimeSlot:")) return false;
              if (t.startsWith("Services:")) return false;
              if (t.includes("อนุญาตให้ฝากนิติบุคคลได้")) return false;
              return true;
            }).map(r => r.replace(/^Note:\s*/i, "").trim()).filter(Boolean).join(" | ");

            const notes = extractAdminNotes(selectedJob.job.adminNotesJson).notes;
            
            return (

              <>
                <DialogHeader className="p-3 bg-white border-b border-slate-100 sticky top-0 z-10 shrink-0">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 pr-1">
                      <DialogTitle className="text-lg font-black text-slate-900 leading-tight flex items-center gap-1.5 flex-wrap">
                        {selectedJob.job.customerName || "Customer Guest"}
                        {customerIsVip && <span className="bg-amber-100 text-amber-800 text-[10px] px-1.5 py-0.5 rounded-md font-bold flex items-center gap-1"><Crown size={12} className="fill-amber-500 text-amber-500"/> VIP</span>}
                        {!customerIsVip && customerIsMember && <span className="bg-indigo-100 text-indigo-800 text-[10px] px-1.5 py-0.5 rounded-md font-bold">MEMBER</span>}
                        {selectedJob.job.laundryTypes && selectedJob.job.laundryTypes.length > 0 && (
                          <span className="bg-cyan-50 text-cyan-700 text-[10px] px-1.5 py-0.5 rounded-md font-bold border border-cyan-200 flex items-center gap-1">
                            <Layers size={10} />
                            {selectedJob.job.laundryTypes.map(t => t.toUpperCase()).join(', ')}
                          </span>
                        )}
                        {selectedJob.job.subStatus === 'billing' && <span className="bg-violet-100 text-violet-700 text-[10px] px-1.5 py-0.5 rounded-md font-bold border border-violet-200 flex items-center gap-1"><Receipt size={10} /> BILL</span>}
                        {selectedJob.job.subStatus === 'wash' && <span className="bg-blue-100 text-blue-700 text-[10px] px-1.5 py-0.5 rounded-md font-bold border border-blue-200 flex items-center gap-1"><Droplets size={10} /> WASH</span>}
                        {selectedJob.job.subStatus === 'dry' && <span className="bg-orange-100 text-orange-700 text-[10px] px-1.5 py-0.5 rounded-md font-bold border border-orange-200 flex items-center gap-1"><Wind size={10} /> DRY</span>}
                        {selectedJob.job.subStatus === 'iron' && <span className="bg-indigo-100 text-indigo-700 text-[10px] px-1.5 py-0.5 rounded-md font-bold border border-indigo-200 flex items-center gap-1"><Shirt size={10} /> IRON</span>}
                        {selectedJob.job.subStatus === 'ready' && <span className="bg-emerald-100 text-emerald-700 text-[10px] px-1.5 py-0.5 rounded-md font-bold border border-emerald-200 flex items-center gap-1"><CheckCircle2 size={10} /> READY</span>}
                        {(() => {
                          const modalPacking = getJobPackingCounts(selectedJob.job);
                          if (modalPacking.hangerCount <= 0 && modalPacking.foldedCount <= 0) return null;
                          return (
                            <>
                              {modalPacking.hangerCount > 0 && (
                                <span className="bg-transparent text-indigo-600 text-[13px] leading-tight px-2 py-0.5 rounded-md font-black border border-indigo-300">
                                  {modalPacking.hangerCount}H
                                </span>
                              )}
                              {modalPacking.foldedCount > 0 && (
                                <span className="bg-transparent text-emerald-600 text-[13px] leading-tight px-2 py-0.5 rounded-md font-black border border-emerald-300">
                                  {modalPacking.foldedCount}F
                                </span>
                              )}
                            </>
                          );
                        })()}
                      </DialogTitle>
                      <div className="flex items-center gap-1.5 mt-0.5">
                        <span className="font-mono text-[10px] font-bold tracking-wider text-slate-500">
                          #{selectedJob.job.id.split('-')[0].toUpperCase()}
                        </span>
                        {formattedBranch && (
                          <>
                            <span className="text-slate-300 text-[10px]">•</span>
                            <span className="text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded text-[10px] font-bold tracking-wide" title={branchName}>
                              {formattedBranch}
                            </span>
                          </>
                        )}
                        {formattedProcessingBranch && (
                          <span className="text-white bg-indigo-600 px-1.5 py-0.5 rounded text-[10px] font-black tracking-wide" title={`สาขาที่รับผ้า/ซัก: ${processingBranchName}`}>
                            ➔ {formattedProcessingBranch}
                          </span>
                        )}
                      </div>
                      <div className="mt-1.5">
                        <a href={`tel:${selectedJob.job.customerPhone || '0812345678'}`} className="inline-flex items-center gap-1.5 bg-slate-100 text-slate-700 hover:bg-slate-200 px-2.5 py-1 rounded-lg transition-colors font-bold text-xs">
                          <Phone size={12} /> {selectedJob.job.customerPhone || 'No Phone Number'}
                        </a>
                      </div>
                    </div>
                    <div className="flex flex-col items-end gap-1.5 shrink-0 max-w-[46%]">
                      <Button variant="ghost" className="h-8 w-8 p-0 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 shrink-0" onClick={() => setSelectedJob(null)}>
                        <X size={18} />
                      </Button>
                      <div className="flex flex-col items-end gap-1 w-full">
                        <div className="flex flex-wrap items-center justify-end gap-1">
                          <Badge
                            variant="outline"
                            className={`gap-1 text-[11px] py-0.5 px-1.5 whitespace-nowrap ${legType === 'pickup' ? 'bg-amber-100 text-amber-700 border-amber-300' : 'bg-emerald-100 text-emerald-800 border-emerald-300'}`}
                          >
                            {legType === 'pickup' ? <Package size={12} /> : <Truck size={12} />}
                            {legType.toUpperCase()}
                          </Badge>
                          {(() => {
                            const isPaidEffective = isJobFullyPaid(selectedJob.job) || Boolean(selectedJob.job.isPaid);
                            const isCash = selectedJob.job.paymentChannel === "Cash / COD" || (selectedJob.job.paymentMethod || "").toLowerCase() === "cash";
                            if (isCash && !isPaidEffective && legType === "delivery") {
                              return (
                                <Badge
                                  variant="outline"
                                  className="gap-1 text-[11px] py-0.5 px-1.5 bg-red-50 text-red-600 border-red-200 whitespace-nowrap animate-in fade-in duration-200"
                                >
                                  <Banknote size={12} className="text-red-500 shrink-0" />
                                  เก็บเงินสด{selectedJob.job.totalAmount ? ` ฿${Math.round(selectedJob.job.totalAmount).toLocaleString()}` : ""}
                                </Badge>
                              );
                            }
                            return null;
                          })()}
                        </div>
                        {showCommission && (
                          <span className="text-xs font-black text-emerald-600 bg-emerald-50 px-1.5 py-0.5 rounded-md border border-emerald-100">
                            ฿{selectedJob.commission}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </DialogHeader>

                <div className="p-3 overflow-y-auto flex-1 space-y-2">
                  <div className="p-2.5 bg-white border border-slate-100 shadow-sm rounded-xl space-y-2">
                    <div className="flex items-start gap-3">
                      <MapPin size={18} className="text-red-500 shrink-0 mt-0.5" />
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-1">{legType === 'pickup' ? 'Pickup At' : 'Deliver To'}</p>
                        <p className="text-sm font-medium text-slate-800">{targetLocation}</p>
                      </div>
                    </div>
                    <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                      <div className="flex items-center gap-1.5 text-slate-600">
                        <Route size={16} />
                        <span className="text-sm font-bold">{distance} km</span>
                      </div>
                      <a 
                        href={(() => {
                          const hasValidCoords =
                            Boolean(targetCoords) &&
                            Math.abs(Number(targetCoords?.lat || 0)) > 0.1 &&
                            Math.abs(Number(targetCoords?.lng || 0)) > 0.1;
                          const dest = hasValidCoords
                            ? `${targetCoords!.lat},${targetCoords!.lng}`
                            : encodeURIComponent(
                                (targetLocation || "")
                                  .replace(/^⭐\s*/, "")
                                  .replace(/\s*\(Room[^)]*\)/gi, "")
                                  .trim()
                              );
                          return `https://www.google.com/maps/dir/?api=1&destination=${dest}&travelmode=driving`;
                        })()}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-1.5 bg-blue-50 text-blue-600 hover:bg-blue-100 px-3 py-1 rounded-lg transition-colors font-bold text-xs"
                      >
                        <Navigation size={14} /> Navigate
                      </a>
                    </div>
                    
                    {!!selectedJob.job.totalAmount && selectedJob.job.totalAmount > 0 && (() => {
                      const isWalkIn = selectedJob.job.source === 'pos' || (selectedJob.job.type as string) === 'in_store';
                      const isPaidEffective = isWalkIn ? Boolean(selectedJob.job.isShopPaid) : Boolean(selectedJob.job.isPaid);
                      const isCash = selectedJob.job.paymentChannel === "Cash / COD" || (selectedJob.job.paymentMethod || "").toLowerCase() === "cash";
                      return (
                        <div className="flex items-center justify-between pt-2 border-t border-slate-100 mt-2">
                          <span className={`text-[11px] font-bold px-2 py-1 rounded border flex items-center gap-1.5 ${
                            isPaidEffective ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-orange-50 text-orange-700 border-orange-200'
                          }`}>
                            <CreditCard size={12} className={isPaidEffective ? "text-emerald-500" : "text-orange-500"} />
                            {[selectedJob.job.paymentMethod?.toUpperCase(), selectedJob.job.paymentChannel ? `(${selectedJob.job.paymentChannel})` : ""].filter(Boolean).join(" ")}
                            {selectedJob.job.paymentMethod || selectedJob.job.paymentChannel ? " - " : ""}
                            {isPaidEffective ? 'PAID' : (isCash && legType === 'pickup' ? 'COD (ชำระปลายทาง)' : 'UNPAID')} ฿{selectedJob.job.totalAmount}
                          </span>
                        </div>
                      );
                    })()}
                  </div>

                  {legInstruction && (
                    <div className="p-2.5 bg-orange-50 border border-orange-100 rounded-xl flex items-start gap-2.5">
                      <Info size={16} className="text-orange-600 shrink-0 mt-0.5" />
                      <div>
                        <p className="text-xs font-bold text-orange-800 leading-tight">{legInstruction}</p>
                      </div>
                    </div>
                  )}

                  {cleanRemark && (
                    <div className="p-2.5 bg-rose-50 border border-rose-100 rounded-xl flex items-start gap-2.5">
                      <Info size={16} className="text-rose-600 shrink-0 mt-0.5" />
                      <div>
                        <p className="text-xs font-semibold text-rose-800 leading-tight">{cleanRemark}</p>
                      </div>
                    </div>
                  )}



                  <div className="p-2 bg-slate-50 border border-slate-200 shadow-sm rounded-xl flex flex-col h-32 relative">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1 flex-shrink-0">Job Chat / Logs</p>
                    
                    <div 
                      className="flex-1 overflow-y-auto space-y-1.5 mb-2 pr-1 cursor-pointer hover:bg-slate-100/50 rounded transition-colors"
                      onClick={() => setChatOpen(true)}
                      ref={(el) => {
                        if (el && notes.length > 0) {
                          el.scrollTop = el.scrollHeight;
                        }
                      }}
                    >
                      {notes.length > 0 ? notes.map((n: any, i: number) => {
                        const isMe = n.userId === user?.id;
                        return (
                          <div key={n.id || i} className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}>
                            <div className={`px-2 py-1.5 rounded-lg max-w-[90%] ${isMe ? 'bg-indigo-500 text-white rounded-br-none' : 'bg-white border border-slate-200 text-slate-700 rounded-bl-none shadow-sm'}`}>
                              <div className="flex justify-between items-end gap-3 mb-0.5">
                                <span className={`text-[9px] font-bold ${isMe ? 'text-indigo-100' : 'text-slate-500'}`}>{n.userName}</span>
                                <span className={`text-[8px] ${isMe ? 'text-indigo-200' : 'text-slate-400'}`}>
                                  {n.timestamp ? format(new Date(n.timestamp), "HH:mm") : ""}
                                </span>
                              </div>
                              <p className="text-xs leading-snug whitespace-pre-wrap line-clamp-2">{n.text}</p>
                              {n.imageUrls && n.imageUrls.length > 0 && (
                                <div className="flex gap-1 mt-1">
                                  {n.imageUrls.map((url: string, idx: number) => (
                                    <div key={idx} className="relative w-6 h-6 rounded border border-white/20 overflow-hidden bg-slate-100/10">
                                      <img src={url} alt={`Attachment ${idx}`} className="w-full h-full object-cover" />
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      }) : (
                        <div className="h-full flex flex-col items-center justify-center text-xs text-slate-400 italic">
                          <MessageCircle size={16} className="mb-1 opacity-50" />
                          <span>Tap to open chat</span>
                        </div>
                      )}
                    </div>

                    <div className="flex gap-1.5 flex-shrink-0 mt-auto pt-1 border-t border-slate-200 items-center">
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        className="h-8 w-8 rounded-lg shrink-0 border-slate-200 bg-white hover:bg-indigo-50 text-slate-600 hover:text-indigo-600"
                        onClick={() => chatFileInputRef.current?.click()}
                        disabled={isUploadingChatImage}
                        title="Send photo"
                      >
                        {isUploadingChatImage ? <Loader2 size={14} className="animate-spin text-indigo-600" /> : <Camera size={14} />}
                      </Button>
                      <Input
                        placeholder="Type a message..."
                        value={riderNoteInput}
                        onChange={(e) => setRiderNoteInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && riderNoteInput.trim()) {
                            e.preventDefault();
                            handleAddRiderLog(selectedJob.job.id, riderNoteInput);
                            setRiderNoteInput("");
                          }
                        }}
                        disabled={isUploadingChatImage}
                        className="h-8 text-xs bg-white flex-1"
                      />
                      <Button 
                        type="button" 
                        size="sm" 
                        className="h-8 px-3 bg-indigo-600 hover:bg-indigo-700 text-white font-bold"
                        onClick={() => {
                          if (riderNoteInput.trim()) {
                            handleAddRiderLog(selectedJob.job.id, riderNoteInput);
                            setRiderNoteInput("");
                          }
                        }}
                        disabled={!riderNoteInput.trim() || isUploadingChatImage}
                      >
                        Send
                      </Button>
                    </div>
                    
                    {/* Expand Icon Hint */}
                    <div className="absolute top-2 right-2 text-slate-400 pointer-events-none">
                      <ZoomIn size={14} />
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="p-2 bg-white border border-slate-100 shadow-sm rounded-xl">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-0.5">Laundry Bags (จากร้าน)</p>
                      <RiderJobImages jobId={selectedJob.job.id} imageType="bagImageUrl" initialValue={selectedJob.job.bagImageUrl} allowUpload={true} />
                    </div>
                    <div className="p-2 bg-emerald-50 border border-emerald-100 shadow-sm rounded-xl">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-600 mb-0.5">Pickup Proof (รูปตอนไปรับ)</p>
                      <RiderJobImages jobId={selectedJob.job.id} imageType="pickupProofImageUrl" initialValue={selectedJob.job.pickupProofImageUrl} allowUpload={true} />
                    </div>

                    {legType === "delivery" && (() => {
                      const rawObj = extractAdminNotes(selectedJob.job.adminNotesJson).rawObject;
                      const loadedUrls: string[] = Array.isArray(rawObj?.deliveryLoadedImageUrls) ? rawObj.deliveryLoadedImageUrls : [];
                      const loadedAt = rawObj?.deliveryLoadedOnVehicleAt ? new Date(rawObj.deliveryLoadedOnVehicleAt) : null;
                      const isLoaded = Boolean(loadedAt || loadedUrls.length > 0);
                      return (
                        <div className={`p-2.5 border shadow-sm rounded-xl ${isLoaded ? "bg-teal-50/90 border-teal-200" : "bg-amber-50/90 border-amber-200"}`}>
                          <div className="flex items-center justify-between gap-2 mb-1">
                            <p className={`text-[10px] font-black uppercase tracking-wider flex items-center gap-1 ${isLoaded ? "text-teal-700" : "text-amber-700"}`}>
                              <Truck size={12} />
                              <span>Vehicle Loading Proof (รูปเอาผ้าขึ้นรถ)</span>
                            </p>
                            {isLoaded ? (
                              <span className="inline-flex items-center gap-1 text-[9.5px] font-black bg-teal-600 text-white px-2 py-0.5 rounded-full">
                                <CheckCircle2 size={10} /> Loaded (ขึ้นรถแล้ว) {loadedAt && !isNaN(loadedAt.getTime()) ? format(loadedAt, "HH:mm") : ""}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[9.5px] font-black bg-amber-200/80 text-amber-900 px-2 py-0.5 rounded-full">
                                Wait Load (รอถ่ายรูปขึ้นรถ)
                              </span>
                            )}
                          </div>
                          {loadedUrls.length > 0 ? (
                            <div className="flex gap-2 overflow-x-auto pt-1 pb-0.5">
                              {loadedUrls.map((url, idx) => (
                                <div
                                  key={idx}
                                  onClick={() => setPreviewChatImage(url)}
                                  className="w-16 h-16 rounded-xl border border-teal-300 overflow-hidden bg-white shrink-0 cursor-pointer shadow-xs relative group"
                                >
                                  <img src={url} alt={`Loaded ${idx + 1}`} className="w-full h-full object-cover" />
                                </div>
                              ))}
                              {!selectedJob.isCompleted && (
                                <button
                                  type="button"
                                  onClick={() => setJobToLoadVehicle(selectedJob)}
                                  className="w-16 h-16 rounded-xl border-2 border-dashed border-teal-300 hover:border-teal-500 bg-white/80 flex flex-col items-center justify-center text-teal-600 shrink-0 cursor-pointer"
                                >
                                  <Camera size={15} />
                                  <span className="text-[8.5px] font-bold mt-0.5">+ Photo</span>
                                </button>
                              )}
                            </div>
                          ) : (
                            <p className="text-[11px] font-medium text-amber-800">
                              Please take a photo when loading laundry onto vehicle before delivery (ถ่ายรูปผ้าขึ้นรถก่อนออกจัดส่ง)
                            </p>
                          )}
                        </div>
                      );
                    })()}
                  </div>

                  {selectedJob.job.status === 'completed' && (
                    <div className="p-2 bg-emerald-50 border border-emerald-100 shadow-sm rounded-xl">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-600 mb-0.5">Delivery Proof (รูปตอนไปส่ง)</p>
                      <RiderJobImages jobId={selectedJob.job.id} imageType="deliveryProofImageUrl" initialValue={selectedJob.job.deliveryProofImageUrl} allowUpload={true} />
                    </div>
                  )}
                </div>

                <DialogFooter className="p-3 bg-white border-t border-slate-100 sticky bottom-0 z-10 shrink-0 flex-col sm:flex-col gap-2">
                  {!selectedJob.isCompleted && (
                    (() => {
                      const rawObj = extractAdminNotes(selectedJob.job.adminNotesJson).rawObject;
                      const isLoadedOnVehicle = Boolean(
                        rawObj?.deliveryLoadedOnVehicleAt ||
                        (Array.isArray(rawObj?.deliveryLoadedImageUrls) && rawObj.deliveryLoadedImageUrls.length > 0)
                      );

                      return (
                        <div className="w-full space-y-2">
                          {legType === "pickup" ? (
                            <Button
                              className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-bold shadow-sm h-12 rounded-xl text-base cursor-pointer"
                              onClick={() => {
                                setSelectedJob(null);
                                setJobToComplete(selectedJob);
                              }}
                            >
                              <CheckCircle2 size={20} className="mr-2" />
                              Mark as Picked Up (รับผ้าเรียบร้อย)
                            </Button>
                          ) : !isLoadedOnVehicle ? (
                            <Button
                              className="w-full bg-amber-500 hover:bg-amber-600 text-slate-950 font-black shadow-sm h-12 rounded-xl text-sm sm:text-base cursor-pointer"
                              onClick={() => {
                                setJobToLoadVehicle(selectedJob);
                              }}
                            >
                              <Camera size={19} className="mr-2 shrink-0" />
                              {selectedJob.job.subStatus !== "ready"
                                ? "Load on Vehicle & Ready (ถ่ายรูปขึ้นรถ + ปรับ Ready)"
                                : "Load on Vehicle (ถ่ายรูปขึ้นรถก่อนส่ง)"}
                            </Button>
                          ) : (
                            <Button
                              className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-bold shadow-sm h-12 rounded-xl text-base cursor-pointer"
                              onClick={() => {
                                setSelectedJob(null);
                                setJobToComplete(selectedJob);
                              }}
                            >
                              <CheckCircle2 size={20} className="mr-2" />
                              Mark as Delivered (ส่งผ้าถึงลูกค้าแล้ว)
                            </Button>
                          )}

                          <Button
                            type="button"
                            variant="outline"
                            className="w-full h-9 rounded-xl border-rose-200 text-rose-600 hover:bg-rose-50 hover:text-rose-700 font-bold text-xs cursor-pointer"
                            onClick={() => {
                              setCancelReason("");
                              setJobToCancel(selectedJob);
                            }}
                          >
                            <RotateCcw size={14} className="mr-1.5" />
                            Cancel Task (ยกเลิก / คืนงานจัดคิว)
                          </Button>
                        </div>
                      );
                    })()
                  )}
                </DialogFooter>
              </>
            );
          })()}
        </DialogContent>
      </Dialog>

      {/* Chat Dialog */}
      <Dialog open={chatOpen} onOpenChange={setChatOpen}>
        <DialogContent className="max-w-[100vw] h-[100dvh] sm:max-w-md sm:h-[80vh] p-0 flex flex-col bg-white border-none rounded-none sm:rounded-xl z-[70] overflow-hidden">
          <DialogHeader className="p-4 bg-indigo-600 border-b border-indigo-700 sticky top-0 shrink-0">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3 text-white">
                <Button variant="ghost" className="h-8 w-8 p-0 rounded-full hover:bg-indigo-500 text-white" onClick={() => setChatOpen(false)}>
                  <ChevronLeft size={20} />
                </Button>
                <div>
                  <DialogTitle className="text-base font-bold flex items-center gap-2">
                    Job Chat
                  </DialogTitle>
                  <p className="text-[10px] text-indigo-200 uppercase tracking-wider">{selectedJob?.job.id.split('-')[0]}</p>
                </div>
              </div>
            </div>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-slate-50 flex flex-col">
            {selectedJob && (() => {
              const notes = extractAdminNotes(selectedJob.job.adminNotesJson).notes;
              return notes.length > 0 ? notes.map((n: any, i: number) => {
                const isMe = n.userId === user?.id;
                return (
                  <div key={n.id || i} className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}>
                    <div className={`px-3 py-2 rounded-xl max-w-[85%] ${isMe ? 'bg-indigo-500 text-white rounded-br-none shadow-sm' : 'bg-white border border-slate-200 text-slate-700 rounded-bl-none shadow-sm'}`}>
                      <div className="flex justify-between items-end gap-3 mb-1">
                        <span className={`text-[10px] font-bold ${isMe ? 'text-indigo-100' : 'text-slate-500'}`}>{n.userName}</span>
                        <span className={`text-[9px] ${isMe ? 'text-indigo-200' : 'text-slate-400'}`}>
                          {n.timestamp ? format(new Date(n.timestamp), "HH:mm") : ""}
                        </span>
                      </div>
                      <p className="text-sm leading-snug whitespace-pre-wrap">{n.text}</p>
                      {n.imageUrls && n.imageUrls.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 mt-2">
                          {n.imageUrls.map((url: string, idx: number) => (
                            <div 
                              key={idx} 
                              className={`relative w-16 h-16 rounded-lg border overflow-hidden cursor-pointer bg-slate-100 shadow-sm ${isMe ? 'border-indigo-400' : 'border-slate-200'}`}
                              onClick={() => setPreviewChatImage(url)}
                              title="Click to view full image"
                            >
                              <img src={url} alt={`Attachment ${idx}`} className="w-full h-full object-cover hover:scale-105 transition-transform" />
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                );
              }) : (
                <div className="flex-1 flex flex-col items-center justify-center text-slate-400 space-y-2">
                  <MessageCircle size={32} className="text-slate-300" />
                  <p className="text-sm font-medium">No messages yet</p>
                  <p className="text-xs">Send a message to update job status or report issues</p>
                </div>
              );
            })()}
            <div ref={chatEndRef} />
          </div>

          {selectedJob && (
            <div className="p-3 bg-white border-t border-slate-200 shrink-0">
              <div className="flex gap-2 items-center">
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="h-10 w-10 rounded-full shrink-0 border-slate-200 bg-slate-50 hover:bg-indigo-50 text-slate-600 hover:text-indigo-600 shadow-xs"
                  onClick={() => chatFileInputRef.current?.click()}
                  disabled={isUploadingChatImage}
                  title="Send photo"
                >
                  {isUploadingChatImage ? <Loader2 size={16} className="animate-spin text-indigo-600" /> : <Camera size={18} />}
                </Button>
                <div className="flex-1 relative flex items-center">
                  <Input
                    placeholder="Type your message..."
                    value={riderNoteInput}
                    onChange={(e) => setRiderNoteInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && riderNoteInput.trim() && selectedJob) {
                        e.preventDefault();
                        handleAddRiderLog(selectedJob.job.id, riderNoteInput);
                        setRiderNoteInput("");
                      }
                    }}
                    disabled={isUploadingChatImage}
                    className="h-10 text-sm bg-slate-50 border-slate-200 pr-12 focus-visible:ring-indigo-500 rounded-full w-full"
                  />
                  <Button 
                    type="button" 
                    size="icon" 
                    className="absolute right-1 h-8 w-8 rounded-full bg-indigo-600 hover:bg-indigo-700 text-white"
                    onClick={() => {
                      if (riderNoteInput.trim() && selectedJob) {
                        handleAddRiderLog(selectedJob.job.id, riderNoteInput);
                        setRiderNoteInput("");
                      }
                    }}
                    disabled={!riderNoteInput.trim() || isUploadingChatImage}
                  >
                    <Navigation size={14} className="ml-0.5 rotate-45" />
                  </Button>
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Camera Proof Modal */}
      <Dialog open={!!jobToComplete} onOpenChange={(open) => {
        if (!open && !isUploadingProof) {
          setJobToComplete(null);
        }
      }}>
        <DialogContent className="sm:max-w-md w-[95vw] rounded-2xl mx-auto p-0 bg-white border-none shadow-2xl overflow-hidden flex flex-col">
          {jobToComplete && (() => {
            const currentEntries = capturedPhotos[jobToComplete.taskId] || [];
            const allPreUploaded = currentEntries.length > 0 && currentEntries.every((e) => e.status === "uploaded");
            return (
              <>
                <DialogHeader className="p-4 border-b border-slate-100">
                  <DialogTitle className="text-lg font-bold text-slate-900 text-center">
                    Proof of Completion
                  </DialogTitle>
                </DialogHeader>
                <div className="p-4">
                  <p className="text-sm font-medium text-slate-600 mb-3 text-center">
                    Take up to 3 photos ({currentEntries.length}/3)
                  </p>
                  <div className="grid grid-cols-2 gap-3">
                    {currentEntries.map((entry, index) => (
                      <div key={entry.id} className="relative aspect-square rounded-xl overflow-hidden border border-slate-200">
                        <img src={entry.previewUrl} className="w-full h-full object-cover" alt={`Proof ${index + 1}`} />
                        {entry.status === "uploading" && (
                          <div className="absolute bottom-2 left-2 px-2 py-0.5 rounded-full bg-slate-900/70 text-white text-[10px] font-semibold flex items-center gap-1 backdrop-blur-xs">
                            <Loader2 size={10} className="animate-spin" />
                            <span>Syncing</span>
                          </div>
                        )}
                        {entry.status === "uploaded" && (
                          <div className="absolute bottom-2 left-2 px-2 py-0.5 rounded-full bg-emerald-600/85 text-white text-[10px] font-semibold flex items-center gap-1 backdrop-blur-xs">
                            <CheckCircle2 size={10} />
                            <span>Ready</span>
                          </div>
                        )}
                        {!isNativeApp && (
                          <button
                            type="button"
                            disabled={isUploadingProof}
                            onClick={() => savePhotoToDevice(entry.file, `${jobToComplete.taskId}-proof-${index + 1}.jpg`)}
                            title="Save photo to phone"
                            className="absolute bottom-2 right-2 h-7 w-7 rounded-full bg-slate-900/65 hover:bg-slate-900/85 text-white flex items-center justify-center shadow backdrop-blur-xs"
                          >
                            <Download size={13} />
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isUploadingProof}
                          onClick={() => removeCapturedPhoto(jobToComplete.taskId, entry.id)}
                          className="absolute top-2 right-2 h-7 w-7 rounded-full bg-red-500/90 text-white flex items-center justify-center shadow-lg backdrop-blur"
                        >
                          <X size={14} />
                        </button>
                      </div>
                    ))}
                    
                    {currentEntries.length < 3 && (
                      <div
                        className="aspect-square rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 flex flex-col items-center justify-center cursor-pointer hover:bg-slate-100 transition-colors group"
                        onClick={async () => {
                          if (isUploadingProof) return;
                          const { Capacitor } = await import('@capacitor/core');
                          if (Capacitor.isNativePlatform()) {
                            await takePhotoNative(jobToComplete.taskId);
                          } else {
                            document.getElementById(`file-input-${jobToComplete.taskId}`)?.click();
                          }
                        }}
                      >
                        <div className="h-10 w-10 mb-2 rounded-full bg-white shadow-sm flex items-center justify-center text-slate-400 group-hover:text-indigo-500 group-hover:scale-110 transition-all border border-slate-100">
                          <ImageIcon size={20} />
                        </div>
                        <p className="text-xs font-bold text-slate-700">Add Photo</p>
                      </div>
                    )}
                  </div>
                  
                  {/* Hidden input — used on web only */}
                  <input
                    id={`file-input-${jobToComplete.taskId}`}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    onChange={(e) => handleCapture(jobToComplete.taskId, e)}
                  />
                </div>
                <DialogFooter className="p-4 pt-0">
                  <Button
                    className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-bold shadow-sm h-14 rounded-xl text-base disabled:opacity-50"
                    disabled={!currentEntries.length || isUploadingProof}
                    onClick={async () => {
                      const ok = await handleComplete(jobToComplete.taskId);
                      if (ok) {
                        setJobToComplete(null);
                      }
                    }}
                  >
                    {isUploadingProof ? <Loader2 size={20} className="mr-2 animate-spin" /> : <CheckCircle2 size={20} className="mr-2" />}
                    {isUploadingProof ? (allPreUploaded ? "Saving..." : "Uploading...") : "Confirm Completion"}
                  </Button>
                </DialogFooter>
              </>
            );
          })()}
        </DialogContent>
      </Dialog>

      {/* Vehicle Loading Photo & Confirmation Modal (สำหรับงานขาไปส่ง Delivery) */}
      <Dialog
        open={!!jobToLoadVehicle}
        onOpenChange={(open) => {
          if (!open && !isUploadingVehicleLoad) {
            setJobToLoadVehicle(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-md w-[95vw] rounded-2xl mx-auto p-0 bg-white border-none shadow-2xl overflow-hidden flex flex-col">
          {jobToLoadVehicle && (() => {
            const captureKey = `${jobToLoadVehicle.taskId}-load`;
            const currentPhotos = capturedPhotos[captureKey] || [];
            const allLoadPreUploaded = currentPhotos.length > 0 && currentPhotos.every((e) => e.status === "uploaded");
            return (
              <>
                <DialogHeader className="p-4 bg-amber-50 border-b border-amber-200">
                  <DialogTitle className="text-base font-black text-amber-950 flex items-center justify-center gap-2">
                    <Truck size={19} className="text-amber-600" />
                    <span>Load on Vehicle (ถ่ายรูปผ้าขึ้นรถ)</span>
                  </DialogTitle>
                  <DialogDescription className="text-xs text-amber-800 text-center font-medium">
                    Order #{jobToLoadVehicle.job.id.split("-")[0].toUpperCase()} • {jobToLoadVehicle.job.customerName || "Customer"}
                  </DialogDescription>
                </DialogHeader>

                <div className="p-4 space-y-3">
                  <p className="text-xs font-bold text-slate-600 text-center">
                    Take up to 3 photos of loaded laundry ({currentPhotos.length}/3) • ถ่ายรูปผ้าที่ขึ้นรถแล้ว
                  </p>
                  <div className="grid grid-cols-2 gap-3">
                    {currentPhotos.map((entry, index) => (
                      <div key={entry.id} className="relative aspect-square rounded-xl overflow-hidden border border-slate-200">
                        <img src={entry.previewUrl} className="w-full h-full object-cover" alt={`Vehicle Load ${index + 1}`} />
                        {entry.status === "uploading" && (
                          <div className="absolute bottom-2 left-2 px-2 py-0.5 rounded-full bg-slate-900/70 text-white text-[10px] font-semibold flex items-center gap-1 backdrop-blur-xs">
                            <Loader2 size={10} className="animate-spin" />
                            <span>Syncing</span>
                          </div>
                        )}
                        {entry.status === "uploaded" && (
                          <div className="absolute bottom-2 left-2 px-2 py-0.5 rounded-full bg-emerald-600/85 text-white text-[10px] font-semibold flex items-center gap-1 backdrop-blur-xs">
                            <CheckCircle2 size={10} />
                            <span>Ready</span>
                          </div>
                        )}
                        {!isNativeApp && (
                          <button
                            type="button"
                            disabled={isUploadingVehicleLoad}
                            onClick={() => savePhotoToDevice(entry.file, `${captureKey}-${index + 1}.jpg`)}
                            title="Save photo to phone"
                            className="absolute bottom-2 right-2 h-7 w-7 rounded-full bg-slate-900/65 hover:bg-slate-900/85 text-white flex items-center justify-center shadow backdrop-blur-xs cursor-pointer"
                          >
                            <Download size={13} />
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isUploadingVehicleLoad}
                          onClick={() => removeCapturedPhoto(captureKey, entry.id)}
                          className="absolute top-2 right-2 h-7 w-7 rounded-full bg-red-500/90 text-white flex items-center justify-center shadow-lg backdrop-blur cursor-pointer"
                        >
                          <X size={14} />
                        </button>
                      </div>
                    ))}

                    {currentPhotos.length < 3 && (
                      <div
                        className="aspect-square rounded-xl border-2 border-dashed border-amber-300 bg-amber-50/50 flex flex-col items-center justify-center cursor-pointer hover:bg-amber-100/60 transition-colors group"
                        onClick={async () => {
                          if (isUploadingVehicleLoad) return;
                          const { Capacitor } = await import("@capacitor/core");
                          if (Capacitor.isNativePlatform()) {
                            await takePhotoNative(captureKey);
                          } else {
                            document.getElementById(`file-input-${captureKey}`)?.click();
                          }
                        }}
                      >
                        <div className="h-11 w-11 mb-2 rounded-full bg-white shadow-sm flex items-center justify-center text-amber-600 group-hover:scale-110 transition-all border border-amber-200">
                          <Camera size={22} />
                        </div>
                        <p className="text-xs font-extrabold text-amber-900">Add Photo (ถ่ายรูป)</p>
                      </div>
                    )}
                  </div>

                  <input
                    id={`file-input-${captureKey}`}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    onChange={(e) => handleCapture(captureKey, e)}
                  />
                </div>

                <DialogFooter className="p-4 pt-0 flex-col sm:flex-col gap-2">
                  <Button
                    className="w-full bg-teal-600 hover:bg-teal-700 text-white font-black shadow-sm h-12 rounded-xl text-sm sm:text-base disabled:opacity-50 cursor-pointer"
                    disabled={currentPhotos.length === 0 || isUploadingVehicleLoad}
                    onClick={() => handleConfirmVehicleLoad(jobToLoadVehicle)}
                  >
                    {isUploadingVehicleLoad ? (
                      <Loader2 size={18} className="mr-2 animate-spin" />
                    ) : (
                      <CheckCircle2 size={18} className="mr-2" />
                    )}
                    {isUploadingVehicleLoad
                      ? allLoadPreUploaded
                        ? "Saving... (กำลังบันทึก...)"
                        : "Uploading... (กำลังบันทึก...)"
                      : "Confirm Loaded (ยืนยันขึ้นรถแล้ว)"}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={isUploadingVehicleLoad}
                    onClick={() => setJobToLoadVehicle(null)}
                    className="w-full h-10 rounded-xl text-xs font-bold text-slate-600 cursor-pointer"
                  >
                    Close (ปิด)
                  </Button>
                </DialogFooter>
              </>
            );
          })()}
        </DialogContent>
      </Dialog>

      {/* Rider Cancel Task Modal (ยกเลิกงานพร้อมระบุเหตุผล) */}
      <Dialog
        open={!!jobToCancel}
        onOpenChange={(open) => {
          if (!open && !isCancellingJob) {
            setJobToCancel(null);
            setCancelReason("");
          }
        }}
      >
        <DialogContent className="sm:max-w-md w-[95vw] rounded-2xl mx-auto p-0 bg-white border-none shadow-2xl overflow-hidden flex flex-col">
          {jobToCancel && (
            <>
              <DialogHeader className="p-4 bg-rose-50 border-b border-rose-200">
                <DialogTitle className="text-base font-black text-rose-950 flex items-center gap-2">
                  <AlertTriangle size={19} className="text-rose-600 shrink-0" />
                  <span>Cancel & Return Task (ยกเลิก / คืนงาน)</span>
                </DialogTitle>
                <DialogDescription className="text-xs text-rose-800 font-medium text-left">
                  Dispatcher will be notified immediately to assign a new rider (แจ้งคนจัดคิวทันทีเพื่อจัด Rider ใหม่)
                </DialogDescription>
              </DialogHeader>

              <div className="p-4 space-y-3">
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-black text-slate-900">
                      #{jobToCancel.job.id.split("-")[0].toUpperCase()} • {jobToCancel.job.customerName || "Customer"}
                    </span>
                    <span
                      className={`text-[10px] font-black px-2 py-0.5 rounded-md uppercase ${
                        jobToCancel.legType === "pickup"
                          ? "bg-amber-100 text-amber-800"
                          : "bg-indigo-100 text-indigo-800"
                      }`}
                    >
                      {jobToCancel.legType}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600 line-clamp-2">{jobToCancel.targetLocation}</p>
                </div>

                <div className="space-y-1.5">
                  <p className="text-xs font-extrabold text-slate-700">Quick Reason or Type Below (เลือกเหตุผลหรือพิมพ์ระบุ) *</p>
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      "Vehicle breakdown / Flat tire (รถเสีย/ยางรั่ว)",
                      "Urgent delay / Cannot make time (ไปไม่ทันเวลา)",
                      "Customer unreachable (ติดต่อลูกค้าไม่ได้)",
                      "Over vehicle capacity (ผ้าเต็ม/เกินความจุรถ)",
                      "Accident / Emergency (อุบัติเหตุ/ฉุกเฉิน)",
                    ].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setCancelReason(preset)}
                        className={`text-[11px] font-bold px-2.5 py-1 rounded-lg border transition-colors cursor-pointer ${
                          cancelReason === preset
                            ? "bg-rose-600 text-white border-rose-600"
                            : "bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200"
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-extrabold text-slate-700 block">
                    Cancellation Reason (เหตุผลที่ยกเลิก) *
                  </label>
                  <textarea
                    rows={3}
                    value={cancelReason}
                    onChange={(e) => setCancelReason(e.target.value)}
                    placeholder="Enter reason for dispatcher (ระบุเหตุผลแจ้งคนจัดคิว)..."
                    className="w-full rounded-xl border border-slate-300 bg-white p-2.5 text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-rose-500"
                  />
                </div>
              </div>

              <DialogFooter className="p-4 pt-0 flex-col sm:flex-col gap-2">
                <Button
                  type="button"
                  disabled={!cancelReason.trim() || isCancellingJob}
                  onClick={handleConfirmCancelTask}
                  className="w-full h-11 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-black text-sm shadow-sm cursor-pointer"
                >
                  {isCancellingJob ? (
                    <Loader2 size={18} className="mr-2 animate-spin" />
                  ) : (
                    <AlertTriangle size={18} className="mr-2" />
                  )}
                  {isCancellingJob ? "Notifying... (กำลังส่งแจ้งเตือน...)" : "Confirm Cancel & Notify (ยืนยันยกเลิกงาน)"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={isCancellingJob}
                  onClick={() => {
                    setJobToCancel(null);
                    setCancelReason("");
                  }}
                  className="w-full h-10 rounded-xl text-xs font-bold text-slate-600 cursor-pointer"
                >
                  Back (กลับ)
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Chat Image Lightbox/Preview Modal */}
      {previewChatImage && (
        <Dialog open={!!previewChatImage} onOpenChange={(open) => !open && setPreviewChatImage(null)}>
          <DialogContent className="sm:max-w-3xl w-[95vw] rounded-2xl mx-auto p-0 bg-black/95 border-none shadow-2xl overflow-hidden flex flex-col items-center justify-center h-[70vh] sm:h-[80vh] z-[99999]">
            <button 
              className="absolute top-4 right-4 sm:top-6 sm:right-6 text-white hover:text-red-400 bg-black/40 hover:bg-black/60 rounded-full p-2 transition-colors z-10"
              onClick={() => setPreviewChatImage(null)}
            >
              <X size={24} />
            </button>
            <img src={previewChatImage} className="max-w-full max-h-[80vh] object-contain rounded-xl" alt="Enlarged Chat Image" />
          </DialogContent>
        </Dialog>
      )}
      <RiderExpenseModal
        open={riderExpenseOpen}
        onOpenChange={setRiderExpenseOpen}
        riderId={activeRider?.id || user?.id || ""}
        riderName={activeRider?.name || user?.name || "Rider"}
        riderVehiclePlate={activeRider?.vehiclePlate || ""}
        context={riderExpenseContext}
        onSubmitted={() => loadRiderExpenseContext(activeRider?.id)}
      />
    </ProtectedRoute>
  );
}
