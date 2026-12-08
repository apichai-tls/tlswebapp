"use client";

import React, { useState, useMemo, useEffect, useRef } from "react";
import { useJobs } from "@/lib/use-jobs";
import { useRiders } from "@/lib/use-riders";
import { jobStore, shopStore, type Job, type LatLng, type Rider } from "@/lib/store";
import { useAuth } from "@/providers/auth-provider";
import { getUserAssignedBranchIds } from "@/components/branch-filter-dropdown";
import { useSyncExternalStore } from "react";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import {
  Truck,
  MapPin,
  User,
  Copy,
  Calendar as CalendarIcon,
  Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { AdminTaskTracker } from "@/components/admin-task-tracker";
import { AdminDispatchAutoSim } from "@/components/admin-dispatch-auto-sim";

import { Calendar, dateFnsLocalizer } from 'react-big-calendar';
import withDragAndDrop from 'react-big-calendar/lib/addons/dragAndDrop';
import { format, parse, startOfWeek, endOfWeek, startOfMonth, endOfMonth, startOfDay, endOfDay, getDay, addMinutes } from 'date-fns';
import { enUS } from 'date-fns/locale/en-US';
import 'react-big-calendar/lib/css/react-big-calendar.css';
import 'react-big-calendar/lib/addons/dragAndDrop/styles.css';

const locales = {
  'en-US': enUS,
};

const localizer = dateFnsLocalizer({
  format,
  parse,
  startOfWeek,
  getDay,
  locales,
});

const DnDCalendar = withDragAndDrop(Calendar as any);

interface CalendarEvent {
  id: string;
  jobId: string;
  type: 'pickup' | 'delivery';
  title: string;
  tooltip?: string;
  customerName?: string;
  location?: string;
  coords?: LatLng;
  start: Date;
  end: Date;
  riderId?: string;
  jobStatus: string;
}

function isValidLatLng(c?: LatLng | null): c is LatLng {
  return Boolean(c && typeof c.lat === "number" && typeof c.lng === "number" && c.lat !== 0 && c.lng !== 0);
}

export const AdminDispatch = React.memo(function AdminDispatch({ onEditJob }: { onEditJob?: (job: Job) => void }) {
  const allJobs = useJobs();
  const allRiders = useRiders();
  const { user } = useAuth();
  const shopLocations = useSyncExternalStore(shopStore.subscribe, shopStore.getSnapshot, shopStore.getSnapshot);
  
  const roleLower = (user?.role || "").toLowerCase();
  const isAdminUser = roleLower === "admin" || roleLower === "superadmin";
  const isAreaRestricted = Boolean(user && !isAdminUser && ((user.area && user.area !== 'ALL') || (user.branchId && user.branchId !== 'all' && user.branchId !== 'ALL')));
  const allowedBranchIds = useMemo(() => new Set(getUserAssignedBranchIds(user, shopLocations)), [user, shopLocations]);
  const userArea = (user?.area && user.area !== 'ALL') ? user.area : (user?.branchId && user.branchId !== 'all' ? user.branchId : null);

  const [filterArea, setFilterArea] = useState<string>(() => userArea || "ALL");

  useEffect(() => {
    if (userArea) {
      setFilterArea(userArea);
    }
  }, [userArea]);

  const effectiveArea = isAreaRestricted && userArea ? userArea : filterArea;
  const [selectedRiderIds, setSelectedRiderIds] = useState<Set<string>>(new Set());
  const [showCompleted, setShowCompleted] = useState(false);

  // Default to "auto_live" (Tab 1) when user has access, otherwise "calendar" (Tab 2)
  const userPermissions = useMemo<string[]>(() => {
    const raw = (user as any)?.permissions;
    if (!raw) return [];
    if (Array.isArray(raw)) return raw;
    try {
      const parsed = JSON.parse(String(raw));
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }, [(user as any)?.permissions]);
  const isArthidUser = Boolean(
    user && (/\barthid\b/i.test(user.name || "") || /\barthid\b/i.test(user.email || ""))
  );
  const canManageAutoAssign = Boolean(
    isAdminUser || isArthidUser || userPermissions.includes("auto-assign-manage")
  );
  const canViewAutoAssignLive = Boolean(
    canManageAutoAssign || userPermissions.includes("auto-assign-live")
  );
  const isAutoAssignOnlyUser = Boolean(
    user?.role === "rider" && canViewAutoAssignLive && !userPermissions.includes("dispatch")
  );
  const hasUserSelectedTabRef = useRef(false);
  const [dispatchTab, setDispatchTab] = useState<"auto_live" | "calendar">(() =>
    canViewAutoAssignLive ? "auto_live" : "calendar"
  );
  const handleSelectDispatchTab = (tab: "auto_live" | "calendar") => {
    hasUserSelectedTabRef.current = true;
    setDispatchTab(tab);
  };

  useEffect(() => {
    if (isAutoAssignOnlyUser && dispatchTab !== "auto_live") {
      setDispatchTab("auto_live");
      return;
    }
    if (!canViewAutoAssignLive && dispatchTab === "auto_live") {
      setDispatchTab("calendar");
      return;
    }
    if (canViewAutoAssignLive && !hasUserSelectedTabRef.current && dispatchTab !== "auto_live") {
      setDispatchTab("auto_live");
    }
  }, [isAutoAssignOnlyUser, canViewAutoAssignLive, dispatchTab]);

  const [editingEvent, setEditingEvent] = useState<CalendarEvent | null>(null);
  const [editRiderId, setEditRiderId] = useState<string>("");
  const [viewJobId, setViewJobId] = useState<string | null>(null);

  const [currentDate, setCurrentDate] = useState(new Date());
  const [currentView, setCurrentView] = useState<any>('day');

  useEffect(() => {
    let start: Date;
    let end: Date;

    if (currentView === 'month') {
      start = startOfMonth(currentDate);
      end = endOfMonth(currentDate);
    } else if (currentView === 'week') {
      start = startOfWeek(currentDate);
      end = endOfWeek(currentDate);
    } else {
      start = startOfDay(currentDate);
      end = endOfDay(currentDate);
    }

    jobStore.fetchHistoricalJobs(start, end);
  }, [currentDate, currentView]);

  // Filter riders by selected area (only active riders with branch assigned)
  const filteredRiders = useMemo(() => {
    const activeRiders = allRiders.filter(r => r.branchId && r.isActive !== false);
    if (effectiveArea === "ALL") return activeRiders;
    return activeRiders.filter(r => {
      const branch = shopLocations.find(s => s.id === r.branchId);
      if (isAreaRestricted && shopLocations.length > 0) {
        return Boolean(r.branchId && allowedBranchIds.has(r.branchId));
      }
      return (branch?.area || '').toUpperCase() === effectiveArea.toUpperCase() || r.branchId === effectiveArea;
    });
  }, [allRiders, effectiveArea, shopLocations, isAreaRestricted, allowedBranchIds]);

  // Selectable riders for reassigning (filtered active riders + currently assigned rider if resigned)
  const reassignOptions = useMemo(() => {
    if (editRiderId && !filteredRiders.some(r => r.id === editRiderId)) {
      const existing = allRiders.find(r => r.id === editRiderId);
      if (existing) return [...filteredRiders, existing];
    }
    return filteredRiders;
  }, [filteredRiders, editRiderId, allRiders]);

  // Toggle rider selection
  const toggleRider = (riderId: string) => {
    const next = new Set(selectedRiderIds);
    if (next.has(riderId)) {
      next.delete(riderId);
    } else {
      next.add(riderId);
    }
    setSelectedRiderIds(next);
  };

  const toggleAllRiders = () => {
    if (selectedRiderIds.size === filteredRiders.length) {
      setSelectedRiderIds(new Set());
    } else {
      setSelectedRiderIds(new Set(filteredRiders.map(r => r.id)));
    }
  };

  // Helper to resolve rider origin coordinates (Live GPS -> Branch -> Regional BKK/PTY default)
  const getRiderOriginCoords = React.useCallback(
    (rider: Rider): LatLng => {
      const branchObj = rider.branchId ? shopLocations.find(s => s.id === rider.branchId) : null;
      const hasValidBranchCoords = isValidLatLng(branchObj?.coords);
      const isPattayaRider =
        (branchObj?.area || "").toUpperCase() === "PTY" ||
        (branchObj?.name || "").toLowerCase().includes("pattaya") ||
        (rider.branchId || "").toLowerCase().includes("pty");
      const defaultRegionalCoords: LatLng = isPattayaRider
        ? { lat: 12.9236, lng: 100.8825 }
        : { lat: 13.736717, lng: 100.523186 };

      const hasValidLiveGps = isValidLatLng(rider.currentLocation);
      return hasValidLiveGps
        ? rider.currentLocation!
        : hasValidBranchCoords
          ? branchObj!.coords
          : defaultRegionalCoords;
    },
    [shopLocations]
  );

  // Filter & Map Jobs to Events (baseEvents keeps all area riders so rider filter pills retain counts)
  const baseEvents = useMemo(() => {
    let jobs = allJobs.filter(j => j.status !== "pending" && j.status !== "cancel" && j.status !== "tba");
    
    if (effectiveArea !== "ALL") {
      jobs = jobs.filter(j => {
        const branch = shopLocations.find(s => s.id === j.branchId);
        if (isAreaRestricted && shopLocations.length > 0) {
          return Boolean(j.branchId && allowedBranchIds.has(j.branchId));
        }
        return (branch?.area || '').toUpperCase() === effectiveArea.toUpperCase() || j.branchId === effectiveArea;
      });
    }
    
    if (!showCompleted) {
      jobs = jobs.filter(j => j.status !== "completed");
    }

    const calendarEvents: CalendarEvent[] = [];

    jobs.forEach(job => {
      const custName = job.customerName || (job as any).customer?.name || 'Guest';
      const pickupLoc = job.pickupLocation || (job as any).customer?.address || '-';
      const dropoffLoc = job.dropoffLocation || job.pickupLocation || (job as any).customer?.address || '-';

      const pLat = Number((job as any).pickupLat ?? job.pickupCoords?.lat ?? (job as any).customer?.lat ?? 0);
      const pLng = Number((job as any).pickupLng ?? job.pickupCoords?.lng ?? (job as any).customer?.lng ?? 0);
      const pCoords: LatLng | undefined = (pLat !== 0 && pLng !== 0) 
        ? { lat: pLat, lng: pLng } 
        : (job.pickupCoords && job.pickupCoords.lat !== 0 ? job.pickupCoords : undefined);

      const dLat = Number((job as any).dropoffLat ?? job.dropoffCoords?.lat ?? (job as any).customer?.lat ?? 0);
      const dLng = Number((job as any).dropoffLng ?? job.dropoffCoords?.lng ?? (job as any).customer?.lng ?? 0);
      const dCoords: LatLng | undefined = (dLat !== 0 && dLng !== 0) 
        ? { lat: dLat, lng: dLng } 
        : (job.dropoffCoords && job.dropoffCoords.lat !== 0 ? job.dropoffCoords : undefined);

      if (job.type === 'pickup' || job.type === 'full_service') {
        const pStart = new Date(job.pickupScheduledAt || job.scheduledAt || job.createdAt);
        const pEnd = job.pickupScheduledEndAt ? new Date(job.pickupScheduledEndAt) : addMinutes(pStart, 30);
        calendarEvents.push({
          id: `${job.id}-pickup`,
          jobId: job.id,
          type: 'pickup',
          title: `[รับผ้า] ${custName} (${pickupLoc})`,
          tooltip: `🚚 [รับผ้า Pickup] ${custName} - ${pickupLoc} (${format(pStart, 'HH:mm')} - ${format(pEnd, 'HH:mm')})`,
          customerName: custName,
          location: pickupLoc,
          coords: pCoords,
          start: pStart,
          end: pEnd,
          riderId: job.pickupRiderId,
          jobStatus: job.status,
        });
      }

      if (job.type === 'delivery' || job.type === 'full_service') {
        const isPickupDone = !['pending', 'pickup'].includes(job.status);
        if (isPickupDone || job.type === 'delivery') {
          const dStart = new Date(job.deliveryScheduledAt || new Date(job.createdAt).getTime() + 86400000);
          const dEnd = job.deliveryScheduledEndAt ? new Date(job.deliveryScheduledEndAt) : addMinutes(dStart, 30);
          calendarEvents.push({
            id: `${job.id}-delivery`,
            jobId: job.id,
            type: 'delivery',
            title: `[ส่งผ้า] ${custName} (${dropoffLoc})`,
            tooltip: `📦 [ส่งผ้า Delivery] ${custName} - ${dropoffLoc} (${format(dStart, 'HH:mm')} - ${format(dEnd, 'HH:mm')})`,
            customerName: custName,
            location: dropoffLoc,
            coords: dCoords,
            start: dStart,
            end: dEnd,
            riderId: job.deliveryRiderId,
            jobStatus: job.status,
          });
        }
      }
    });

    return calendarEvents;
  }, [allJobs, showCompleted, effectiveArea, shopLocations, user, isAreaRestricted, allowedBranchIds]);

  const events = useMemo(() => {
    if (selectedRiderIds.size === 0) return baseEvents;
    return baseEvents.filter(e => !e.riderId || selectedRiderIds.has(e.riderId));
  }, [baseEvents, selectedRiderIds]);

  const onEventDrop = async ({ event, start, end }: any) => {
    const e = event as CalendarEvent;
    try {
      const actorInfo = {
        actorId: user?.id,
        actorName: user?.name || user?.email,
        actorRole: user?.role
      };
      if (e.type === 'pickup') {
        await jobStore.updateJobDetails(e.jobId, { pickupScheduledAt: start, pickupScheduledEndAt: end, pickupRiderId: e.riderId || undefined, ...actorInfo });
      } else {
        await jobStore.updateJobDetails(e.jobId, { deliveryScheduledAt: start, deliveryScheduledEndAt: end, deliveryRiderId: e.riderId || undefined, ...actorInfo });
      }
      toast.success(`Updated ${e.type} time successfully`);
    } catch {
      toast.error("Failed to update time");
    }
  };

  const onEventResize = async ({ event, start, end }: any) => {
    const e = event as CalendarEvent;
    try {
      const actorInfo = {
        actorId: user?.id,
        actorName: user?.name || user?.email,
        actorRole: user?.role
      };
      if (e.type === 'pickup') {
        await jobStore.updateJobDetails(e.jobId, { pickupScheduledAt: start, pickupScheduledEndAt: end, ...actorInfo });
      } else {
        await jobStore.updateJobDetails(e.jobId, { deliveryScheduledAt: start, deliveryScheduledEndAt: end, ...actorInfo });
      }
      toast.success(`Updated ${e.type} duration successfully`);
    } catch {
      toast.error("Failed to update duration");
    }
  };

  const onSelectEvent = (event: any) => {
    setEditingEvent(event);
    setEditRiderId(event.riderId || "");
  };

  const handleSaveEdit = async () => {
    if (!editingEvent) return;
    try {
      if (editingEvent.type === 'pickup') {
        await jobStore.assignPickupRider(editingEvent.jobId, editRiderId, editingEvent.start);
      } else {
        await jobStore.assignDeliveryRider(editingEvent.jobId, editRiderId, editingEvent.start);
      }
      toast.success("Rider reassigned successfully");
      setEditingEvent(null);
    } catch {
      toast.error("Failed to reassign rider");
    }
  };

  const handleDuplicateJob = async () => {
    if (!editingEvent) return;
    const jobToDup = allJobs.find(j => j.id === editingEvent.jobId);
    if (!jobToDup) return;

    try {
      const newJobData = { ...jobToDup };
      delete (newJobData as any).id;
      delete (newJobData as any).createdAt;
      delete (newJobData as any).completedAt;
      delete (newJobData as any).customer;
      delete (newJobData as any).legs;
      delete (newJobData as any).adminNotesJson;
      delete (newJobData as any).pickupProofImageUrl;
      delete (newJobData as any).deliveryProofImageUrl;
      delete (newJobData as any).proofImageUrl;
      
      await jobStore.addJob({
        ...newJobData,
        status: "pending",
        pickupRiderId: undefined,
        deliveryRiderId: undefined,
        bagImageUrl: undefined,
        billImageUrl: undefined,
        createdBy: user?.name || user?.email || "Dispatcher",
        creatorRole: user?.role,
        actorId: user?.id,
        actorName: user?.name || user?.email,
      } as any);

      toast.success("Job duplicated and sent to Order Verify.");
      setEditingEvent(null);
    } catch (e: any) {
      toast.error(`Error duplicating job: ${e.message}`);
    }
  };

  const getRiderColor = (riderId?: string) => {
    if (!riderId) return '#94a3b8';
    const rider = allRiders.find(r => r.id === riderId);
    return rider?.color || '#3b82f6';
  };

  const eventStyleGetter = (event: any) => {
    let isEventCompleted = false;
    
    if (event.type === 'pickup') {
      isEventCompleted = !['pending', 'pickup'].includes(event.jobStatus);
    } else if (event.type === 'delivery') {
      isEventCompleted = event.jobStatus === 'completed';
    }

    let backgroundColor = getRiderColor(event.riderId);
    if (isEventCompleted) {
      backgroundColor = '#475569';
    }

    const opacity = isEventCompleted ? 0.7 : 0.95;
    
    return {
      style: {
        backgroundColor,
        borderRadius: '4px',
        opacity,
        color: 'white',
        border: '1px solid rgba(255,255,255,0.7)',
        display: 'block',
        fontSize: '10px',
        fontWeight: 500,
        boxShadow: 'none',
      }
    };
  };

  const openJobDetail = (job: Job) => {
    if (onEditJob) {
      onEditJob(job);
    } else {
      setViewJobId(job.id);
    }
  };

  return (
    <div className="h-[calc(100vh-4rem)] flex flex-col overflow-hidden bg-slate-50/50">
      <style dangerouslySetInnerHTML={{__html: `
        .rbc-toolbar button { font-family: inherit; font-weight: 500; border-radius: 6px; }
        .rbc-toolbar button.rbc-active { background-color: #312e81; color: white; border-color: #312e81; }
        .rbc-header { padding: 8px 0; font-weight: 600; text-transform: uppercase; font-size: 11px; color: #64748b; }
        .rbc-today { background-color: #f8fafc; }
        .rbc-event { overflow: hidden; }
        .rbc-event-label { display: none !important; }
        .rbc-event-content { padding: 1px 3px; white-space: normal; line-height: 1.2; word-break: break-word; text-overflow: ellipsis; }
      `}} />

      <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
        {/* Top Header Bar (Always Pinned/Sticky at Top) */}
        <div className="sticky top-0 px-4 py-2.5 border-b border-slate-200 bg-white flex flex-col gap-2 shrink-0 z-20 shadow-2xs">
          {/* Row 1: Tab Switcher on Left, Area & Show Completed on Right */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex bg-slate-100 p-1 rounded-xl border border-slate-200/80 shrink-0">
              {canViewAutoAssignLive && (
                <button
                  type="button"
                  onClick={() => handleSelectDispatchTab("auto_live")}
                  className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-extrabold transition-all cursor-pointer ${
                    dispatchTab === "auto_live"
                      ? "bg-emerald-600 text-white shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <Sparkles size={14} className={dispatchTab === "auto_live" ? "text-amber-300" : "text-emerald-600"} />
                  <span>Auto-Assign Live</span>
                  <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-black ${
                    dispatchTab === "auto_live" ? "bg-white text-emerald-700" : "bg-emerald-100 text-emerald-700"
                  }`}>
                    {canManageAutoAssign ? "Mgmt" : "Live"}
                  </span>
                </button>
              )}

              {!isAutoAssignOnlyUser && (
                <button
                  type="button"
                  onClick={() => handleSelectDispatchTab("calendar")}
                  className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-extrabold transition-all cursor-pointer ${
                    dispatchTab === "calendar"
                      ? "bg-slate-900 text-white shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <CalendarIcon size={14} className={dispatchTab === "calendar" ? "text-indigo-400" : "text-slate-400"} />
                  <span>Schedule Calendar</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-2.5">
              <select
                className="text-xs border border-slate-200 rounded-xl px-3 py-1.5 bg-slate-50 font-bold focus:outline-none focus:ring-2 focus:ring-indigo-500 cursor-pointer text-slate-700 disabled:opacity-75 shrink-0"
                value={effectiveArea}
                disabled={isAreaRestricted}
                onChange={(e) => {
                  if (isAreaRestricted) return;
                  setFilterArea(e.target.value);
                  setSelectedRiderIds(new Set());
                }}
              >
                {!isAreaRestricted && <option value="ALL">🏢 All Areas</option>}
                {(!isAreaRestricted || userArea === "BKK") && <option value="BKK">📍 Bangkok (BKK)</option>}
                {(!isAreaRestricted || userArea === "PTY") && <option value="PTY">📍 Pattaya (PTY)</option>}
                {isAreaRestricted && userArea && userArea !== "BKK" && userArea !== "PTY" && (
                  <option value={userArea}>
                    {shopLocations.filter(s => allowedBranchIds.has(s.id)).map(s => s.name).join(", ") || userArea}
                  </option>
                )}
              </select>

              {dispatchTab === "calendar" && (
                <Label className="flex items-center gap-2 cursor-pointer bg-slate-50 px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-slate-100 transition-colors shrink-0">
                  <input 
                    type="checkbox"
                    className="rounded border-slate-300 text-slate-900 focus:ring-slate-900 h-4 w-4 cursor-pointer"
                    checked={showCompleted} 
                    onChange={(e) => setShowCompleted(e.target.checked)}
                  />
                  <span className="text-xs font-bold text-slate-700">Show Completed</span>
                </Label>
              )}
            </div>
          </div>

          {/* Row 2: Rider Filter Strip (hidden in Auto-Assign Live tab) */}
          {dispatchTab === "calendar" && (
          <div className="flex items-center justify-between gap-3 flex-wrap pt-2 border-t border-slate-100">
            <div className="flex items-center gap-2 overflow-x-auto hide-scrollbar py-0.5 flex-1">
              <span className="text-xs font-black uppercase tracking-wider text-slate-500 shrink-0 mr-1 flex items-center gap-1.5">
                <Truck size={15} className="text-indigo-600" />
                Riders:
              </span>
              <Button 
                variant={selectedRiderIds.size === 0 ? "default" : "outline"} 
                size="sm" 
                onClick={toggleAllRiders} 
                className="h-8 text-xs font-black rounded-xl px-3.5 bg-indigo-600 hover:bg-indigo-700 text-white shrink-0 cursor-pointer shadow-2xs"
              >
                All Riders ({filteredRiders.length})
              </Button>

              {filteredRiders.map(rider => {
                const isSelected = selectedRiderIds.has(rider.id);
                const riderEventCount = baseEvents.filter((e) => e.riderId === rider.id).length;
                return (
                  <div 
                    key={rider.id}
                    onClick={() => toggleRider(rider.id)}
                    className={`inline-flex items-center gap-2 pl-2.5 pr-2.5 py-1 rounded-2xl border transition-all shrink-0 cursor-pointer shadow-2xs ${
                      isSelected 
                        ? 'bg-indigo-50 border-indigo-400 text-indigo-950 font-bold ring-2 ring-indigo-400/25' 
                        : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300 hover:bg-slate-50 font-medium'
                    }`}
                  >
                    <div className="w-2.5 h-2.5 rounded-full shrink-0 shadow-2xs" style={{ backgroundColor: getRiderColor(rider.id) }} />
                    <img
                      src={rider.avatarUrl || `https://ui-avatars.com/api/?name=${encodeURIComponent(rider.name)}&background=4f46e5&color=fff`}
                      alt=""
                      className="w-5 h-5 rounded-full object-cover shrink-0 bg-slate-100 border border-slate-200"
                    />
                    
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-black text-slate-900">{rider.nickname || rider.name.split(' ')[0]}</span>
                      <span className="text-[11px] px-1.5 py-0.2 rounded-md bg-slate-100 text-slate-700 font-mono font-black border border-slate-200/60">
                        {riderEventCount}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
          )}
        </div>

        {/* ===================================================================== */}
        {/* TAB 1 (DEFAULT): AUTO-ASSIGN LIVE QUEUE                               */}
        {/* ===================================================================== */}
        {canViewAutoAssignLive && dispatchTab === "auto_live" ? (
          <AdminDispatchAutoSim
            canManageAutoAssign={canManageAutoAssign}
            allJobs={allJobs}
            riders={filteredRiders}
            shopLocations={shopLocations}
            effectiveArea={effectiveArea}
            isAreaRestricted={isAreaRestricted}
            allowedBranchIds={allowedBranchIds}
            getRiderOriginCoords={getRiderOriginCoords}
            onOpenJobDetail={openJobDetail}
          />
        ) : (
          /* ===================================================================== */
          /* TAB 2: SCHEDULE CALENDAR                                              */
          /* ===================================================================== */
          <div className="flex-1 min-h-0 p-4 bg-white m-4 rounded-xl border border-slate-200 shadow-sm overflow-hidden flex flex-col">
            <DnDCalendar
              localizer={localizer}
              events={events}
              startAccessor="start"
              endAccessor="end"
              tooltipAccessor={(event: any) => event.tooltip || event.title}
              date={currentDate}
              onNavigate={(date: Date) => setCurrentDate(date)}
              view={currentView}
              onView={(view: any) => setCurrentView(view)}
              views={['day', 'week', 'month', 'agenda']}
              onEventDrop={onEventDrop}
              onEventResize={onEventResize}
              onSelectEvent={onSelectEvent}
              eventPropGetter={eventStyleGetter}
              dayLayoutAlgorithm="no-overlap"
              resizable={true}
              step={30}
              timeslots={2}
              min={new Date(new Date().setHours(8, 0, 0, 0))}
              max={new Date(new Date().setHours(21, 0, 0, 0))}
              formats={{
                timeGutterFormat: 'HH:mm',
                eventTimeRangeFormat: ({ start, end }: any, culture: any, local: any) =>
                  `${local.format(start, 'HH:mm', culture)} - ${local.format(end, 'HH:mm', culture)}`,
                agendaTimeRangeFormat: ({ start, end }: any, culture: any, local: any) =>
                  `${local.format(start, 'HH:mm', culture)} - ${local.format(end, 'HH:mm', culture)}`,
                dayHeaderFormat: 'EEEE, MMM d, yyyy',
              }}
              className="font-sans flex-1"
            />
          </div>
        )}
      </div>

      {/* Edit Modal */}
      <Dialog open={!!editingEvent} onOpenChange={(open) => !open && setEditingEvent(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {editingEvent?.type === 'pickup' ? <Truck size={18} className="text-amber-500" /> : <MapPin size={18} className="text-indigo-500" />}
              Reassign Rider (โยกงาน)
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="p-3 bg-slate-50 rounded-lg border border-slate-100 relative">
              <p className="text-sm font-medium text-slate-900 pr-24">{editingEvent?.title}</p>
              <Button 
                variant="outline" 
                size="sm"
                className="absolute top-2 right-2 text-[10px] h-6 px-2 border-indigo-200 text-indigo-600 hover:bg-indigo-50"
                onClick={() => {
                  if (onEditJob && editingEvent) {
                    const fullJob = allJobs.find(j => j.id === editingEvent.jobId);
                    if (fullJob) {
                      setEditingEvent(null);
                      onEditJob(fullJob);
                    }
                  } else {
                    setViewJobId(editingEvent?.jobId || null);
                  }
                }}
              >
                View Details
              </Button>
              <p className="text-xs text-slate-500 mt-1">Scheduled: {editingEvent?.start && format(editingEvent.start, 'MMM d, yyyy HH:mm')}</p>
              <p className="text-xs text-slate-400 mt-1 italic">Tip: You can drag and drop the event on the calendar to change its time.</p>
            </div>
            <div className="space-y-2">
              <Label className="flex items-center gap-1.5 text-sm font-medium">
                <User size={14} className="text-slate-500" />
                Assign to Rider
              </Label>
              <select
                className="flex h-10 w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-sm ring-offset-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600"
                value={editRiderId}
                onChange={(e) => setEditRiderId(e.target.value)}
              >
                <option value="">-- Unassigned --</option>
                {reassignOptions.map(r => (
                  <option key={r.id} value={r.id}>
                    {r.name} {r.isActive === false ? "(Resigned / ลาออกแล้ว)" : `(${r.status})`}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <DialogFooter className="sm:justify-between flex-row gap-2">
            <Button variant="outline" onClick={handleDuplicateJob} className="text-indigo-600 border-indigo-200 hover:bg-indigo-50">
              <Copy size={14} className="mr-2" /> Duplicate Job
            </Button>
            <div className="flex gap-2 justify-end w-full sm:w-auto">
              <Button variant="outline" onClick={() => setEditingEvent(null)} className="cursor-pointer">Cancel</Button>
              <Button onClick={handleSaveEdit} className="bg-indigo-600 hover:bg-indigo-700 text-white cursor-pointer">Save Changes</Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!viewJobId} onOpenChange={(v) => !v && setViewJobId(null)}>
        <DialogContent className="max-w-md p-4 max-h-[90vh] overflow-hidden flex flex-col pt-8 z-[60]">
          <DialogTitle className="sr-only">Task Tracker</DialogTitle>
          {viewJobId && allJobs.find((j) => j.id === viewJobId) && (
            <AdminTaskTracker job={allJobs.find((j) => j.id === viewJobId)!} readOnly />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
});
