import {
  api,
  registerOpenShiftsSyncCallback,
  subscribeRealtime,
  getRealtimeSnapshot,
  clearExternalJobUpdate,
  clearJobSaveState,
  startRealtimeConnection,
  type RealtimeStateSnapshot,
  type ConnectionStatus,
  type JobSaveStatus,
  type JobSaveState,
  type ExternalJobUpdateNotice,
} from './api';
import { isJobFullyPaid, getJobPaymentBreakdown, formatJobDisplayId } from './utils';

export type {
  RealtimeStateSnapshot,
  ConnectionStatus,
  JobSaveStatus,
  JobSaveState,
  ExternalJobUpdateNotice,
};

export type JobStatus = "tba" | "pending" | "pickup" | "billing" | "delivery" | "completed" | "cancel" | "return" | "topup";
export type JobType = "pickup" | "delivery" | "full_service" | "in_store";
export type ServiceType = "wash_fold" | "wash_iron_fold" | "wash_iron_hanger";
export type TripStatus = "pending" | "in_transit" | "completed";

export interface TripLeg {
  riderId?: string;
  scheduledAt: Date;
  status: TripStatus;
  completedAt?: Date;
}

export interface JobLegs {
  pickupOutbound: TripLeg;
  pickupInbound: TripLeg;
  deliveryOutbound: TripLeg;
  deliveryInbound: TripLeg;
}

export interface LatLng {
  lat: number;
  lng: number;
}

export type CustomerTier = "regular" | "bronze" | "silver" | "gold" | "platinum" | "standard" | "member" | "vip" | "corporate";

export interface ShopLocation {
  id: string;
  name: string;
  address: string;
  addressFull?: string | null;
  proformaQrUrl?: string | null;
  coords: LatLng;
  noCommission?: boolean;
  isPosEnabled?: boolean;
  area?: string;
  logoUrl?: string | null;
  phone?: string | null;
  taxId?: string | null;
  plan?: string | null;
}

export interface POI {
  id: string;
  name: string;
  address: string;
  coords: LatLng;
  placeId?: string;
  closestShopId?: string;
  distanceKm?: number;
}

export interface PriceListItem {
  id: string;
  serviceId?: string;
  name: string;
  nameEn?: string | null;
  category?: string;
  unit?: string;
  price: number;
}

export interface PriceList {
  id: string;
  name: string;
  isDefault?: boolean;
  isCorporate?: boolean;
  servicePrices: Record<string, number>; // maps serviceId -> price
  customItems?: PriceListItem[];
}

export interface CustomerAddress {
  id: string;
  customerId: string;
  label: string;
  placeId?: string | null;
  placeName?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  googleMapsUrl?: string | null;
  address: string;
  roomNumber?: string | null;
  subDistrict?: string | null;
  district: string;
  province?: string | null;
  postalCode?: string | null;
  contactName?: string | null;
  contactPhone?: string | null;
  leaveWithJuristic?: boolean;
  deliveryNote?: string | null;
  isPrimary?: boolean;
  createdAt?: Date | string;
  updatedAt?: Date | string;
}

export interface CustomerVoucher {
  id: string;
  customerId: string;
  customerName?: string | null;
  customerPhone?: string | null;
  code: string;
  name: string;
  description?: string | null;
  discountType: 'FIXED' | 'PERCENTAGE' | 'FREE_DELIVERY' | 'CASH_VOUCHER';
  discountValue: number;
  minOrderAmount?: number | null;
  maxDiscount?: number | null;
  status: 'ACTIVE' | 'USED' | 'EXPIRED' | 'VOID';
  issuedAt: string | Date;
  expiryDate?: string | Date | null;
  usedAt?: string | Date | null;
  usedJobId?: string | null;
  issuedById?: string | null;
  issuedByName?: string | null;
  issuedReason?: string | null;
  brand?: string;
  applicableCategory?: string | null;
  campaignId?: string | null;
  discountAmountUsed?: number | null;
  sourceJobId?: string | null;
  createdAt?: string | Date;
  updatedAt?: string | Date;
}

export type CustomerCoupon = CustomerVoucher;

export type { PromotionCampaign } from './promotions';

export interface CouponTemplate {
  id: string;
  label: string;
  codePrefix: string;
  name: string;
  description?: string | null;
  discountType: 'FIXED' | 'PERCENTAGE' | 'FREE_DELIVERY' | 'CASH_VOUCHER';
  discountValue: number;
  minOrderAmount?: number | null;
  maxDiscount?: number | null;
  applicableCategory?: string | null;
  days: number;
  reason?: string | null;
  brand?: string;
  createdAt?: string | Date;
  updatedAt?: string | Date;
}

export interface Customer {
  id: string;
  name: string;
  phone: string;
  brand?: string;
  gender?: string | null;
  nickName?: string | null;
  secondaryPhone?: string | null;
  isSecondaryWhatsapp?: boolean;
  isVerified?: boolean;
  verifiedVia?: string | null;
  sourceSystem?: string | null;
  addresses?: CustomerAddress[];
  defaultAddress: string;
  defaultCoords: LatLng;
  priceListId?: string;
  creditBalance?: number; // Credit Wallet
  creditBalanceDelta?: number; // Atomic adjustment
  tier?: CustomerTier; // Legacy
  isMember?: boolean; // Legacy
  memberId?: string | null;
  isVIP?: boolean;
  isCorporate?: boolean;
  isWhatsapp?: boolean;
  isNew?: boolean;
  email?: string | null;
  lineId?: string | null;
  whatsappId?: string | null;
  language?: string | null;
  remark?: string | null;
  secondaryAddress?: string | null;
  roomNo?: string | null;
  dob?: string | null;
  taxId?: string | null;
  companyName?: string | null;
  vatType?: "default" | "inclusive" | "exclusive" | "none" | null;
  isFreeDelivery?: boolean;
  corporateDeliveryFee?: number | null;
  corporateCommissionType?: "default" | "fixed" | "custom_km" | "none" | null;
  corporatePickupCommission?: number | null;
  corporateDeliveryCommission?: number | null;
  corporateCommissionRatePerKm?: number | null;
  passwordHash?: string | null;
  createdAt?: Date | string | null;
  updatedAt?: Date | string | null;
  memberStartDate?: Date | string | null;
  memberExpiryDate?: Date | string | null;
  branchId?: string | null;
}

export interface Job {
  id: string;
  type: JobType; // Legacy support and full_service
  customerId?: string; // Links to Customer.id
  customerName?: string;
  customerPhone?: string;
  pickupLocation: string; // Customer location
  pickupRoom?: string;
  dropoffLocation: string; // Shop location
  dropoffRoom?: string;
  deliveryAddress?: string;
  pickupCoords: LatLng;
  dropoffCoords: LatLng;
  distance: number; // 1-way km
  fee: number; // Total commission
  status: JobStatus;
  subStatus?: "billing" | "wash" | "dry" | "iron" | "ready";
  createdAt: Date;
  updatedAt?: Date;
  scheduledAt: Date;
  completedAt?: Date;
  actorId?: string;
  actorName?: string;
  actorRole?: string;
  proofImageUrl?: string;
  pickupProofImageUrl?: string;
  deliveryProofImageUrl?: string;
  billImageUrl?: string;
  billNo?: string | null;
  riderId?: string; // Legacy assigned rider
  bagImageUrl?: string;
  serviceType?: ServiceType;
  serviceSpeed?: string;
  laundryTypes?: string[];
  source?: "app" | "pos";
  brand?: string | null;
  totalAmount?: number; // Customer price
  weight?: number | null;
  paymentMethod?: "cash" | "transfer" | "credit" | "card";
  paymentChannel?: string;
  isPaid?: boolean;
  csoPaidAt?: Date | string | null;
  isShopPaid?: boolean;
  shopPaidAt?: Date | string | null;
  discount?: number; // Manual adjustment/discount
  discountPercent?: number; // Manual adjustment/discount percentage (0-100)
  pickupScheduledAt?: Date;
  pickupScheduledEndAt?: Date;
  deliveryScheduledAt?: Date;
  deliveryScheduledEndAt?: Date;
  pickupRiderId?: string;
  deliveryRiderId?: string;
  items?: { name: string; quantity: number; price: number; nameEn?: string | null; serviceId?: string; unit?: string }[];
  itemsJson?: string | null;
  walletBalanceAfter?: number | null;
  
  pickupDistance?: number;
  deliveryDistance?: number;
  pickupCommission?: number;
  deliveryCommission?: number;

  legs?: JobLegs;
  legsJson?: string | null;
  remark?: string;
  adminNotesJson?: string;
  adminNote?: string;
  adminLogs?: any[];
  branchId?: string;
  createdBy?: string | null;
  cashPlaced?: boolean;
  isStuck?: boolean;
  shiftId?: string | null;
  refundId?: string | null;
  refundedFromId?: string | null;
  proformaNumber?: string | null;
  proformaRevision?: number | null;
  proformaCartHash?: string | null;
}

export interface AdminNoteLog {
  id?: string;
  userId: string;
  userName: string;
  text: string;
  timestamp: string;
  imageUrls?: string[];
  isNew?: boolean;
}

export interface ServiceItem {
  id: string;
  name: string;
  nameEn?: string | null;
  price: number;
  memberPrice: number; // Legacy
  category: string;
  unit?: string;
  isActive?: boolean;
  icon?: string | null;
}

export function getServiceSKU(service: ServiceItem, allServices: ServiceItem[]): string {
  if (!service) return "";
  const serviceId = service.id || "";
  const parts = serviceId.split('-');
  if (parts.length === 3 && parts[0].length === 3 && parts[1].length === 3 && parts[2].length === 3) {
    return serviceId.toUpperCase();
  }

  const catServices = allServices
    .filter(s => s.category === service.category)
    .sort((a, b) => (a.nameEn || a.name || "").localeCompare(b.nameEn || b.name || ""));

  const index = catServices.findIndex(s => s.id === serviceId);
  const counter = index !== -1 ? index + 1 : 1;

  let catAbbr = (service.category || "").toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (catAbbr.length < 3) {
    catAbbr = (catAbbr + "XXX").substring(0, 3);
  } else {
    catAbbr = catAbbr.substring(0, 3);
  }

  let itemName = (service.nameEn || service.name || "").toUpperCase();
  let itemAbbr = itemName.replace(/[^A-Z0-9]/g, '');
  if (itemAbbr.length < 3) {
    itemAbbr = (itemAbbr + "XXX").substring(0, 3);
  } else {
    itemAbbr = itemAbbr.substring(0, 3);
  }

  return `${catAbbr}-${itemAbbr}-${String(counter).padStart(3, '0')}`;
}

export interface Rider {
  id: string;
  name: string;
  nickname?: string;
  phone: string;
  status: "online" | "offline" | "busy";
  currentLocation?: LatLng;
  gpsUpdatedAt?: string | null;
  avatarUrl?: string;
  rating: number;
  completedJobs: number;
  nationalId?: string;
  color?: string;
  vehicleType?: "motorcycle" | "car" | "truck";
  vehiclePlate?: string;
  commissionBalance?: number;
  branchId?: string;
  isActive?: boolean;
}

export interface RiderTransaction {
  id: string;
  riderId: string;
  jobId?: string;
  amount: number;
  type: string; // "commission_pickup" | "commission_delivery" | "payout"
  detail?: string;
  createdAt: Date;
}

type Listener = () => void;

export function emitAllChanges() {
  customerListeners.forEach(l => l());
  serviceListeners.forEach(l => l());
  riderListeners.forEach(l => l());
  jobListeners.forEach(l => l());
  priceListListeners.forEach(l => l());
  shopListeners.forEach(l => l());
  settingsListeners.forEach(l => l());
  poiListeners.forEach(l => l());
}

// --- CUSTOMER STORE ---
const customerListeners: Set<Listener> = new Set();
function emitCustomerChange() {
  customerListeners.forEach((l) => l());
}
export const customerStore = {
  notify: emitCustomerChange,
  subscribe(listener: Listener): () => void {
    customerListeners.add(listener);
    return () => customerListeners.delete(listener);
  },
  getSnapshot(): Customer[] {
    return api.sync.getCustomers();
  },
  async addCustomer(customer: Omit<Customer, "id"> & Record<string, any>) {
    const newCustomer = await api.addCustomer(customer);
    emitCustomerChange();
    return newCustomer;
  },
  async updateCustomer(id: string, updates: Partial<Customer> & Record<string, any>) {
    const updated = await api.updateCustomer(id, updates);
    emitCustomerChange();
    if (updates.creditBalanceDelta !== undefined || updates.creditBalance !== undefined) {
      walletApprovalStore.refreshPendingMap().catch(() => {});
    }
    return updated;
  },
  async topUpCustomer(data: Parameters<typeof api.topUpCustomer>[0]) {
    const result = await api.topUpCustomer(data);
    emitCustomerChange();
    walletApprovalStore.refreshPendingMap().catch(() => {});
    return result;
  },
  async deleteCustomer(id: string, actor?: { id?: string; name?: string }) {
    await api.deleteCustomer(id, actor);
    emitCustomerChange();
  },
  async mergeCustomer(primaryId: string, duplicateId: string, actor?: { id?: string; name?: string; role?: string }) {
    const result = await api.mergeCustomer(primaryId, duplicateId, actor);
    emitCustomerChange();
    emitJobChange();
    return result;
  },
  async batchMergeObviousDuplicates(actor?: { id?: string; name?: string; role?: string }) {
    const result = await api.batchMergeObviousDuplicates(actor);
    emitCustomerChange();
    emitJobChange();
    return result;
  }
};

// --- SERVICE STORE ---
const serviceListeners: Set<Listener> = new Set();
export function emitServiceChange() {
  serviceListeners.forEach(l => l());
}
export const serviceStore = {
  subscribe(listener: Listener): () => void {
    serviceListeners.add(listener);
    return () => serviceListeners.delete(listener);
  },
  getSnapshot(): ServiceItem[] {
    return api.sync.getServices();
  },
  async addService(service: Omit<ServiceItem, 'id'>) {
    const newService = await api.addService(service);
    emitServiceChange();
    return newService;
  },
  async updateService(id: string, updates: Partial<ServiceItem>) {
    await api.updateService(id, updates);
    emitServiceChange();
  },
  async deleteService(id: string) {
    await api.deleteService(id);
    emitServiceChange();
  }
};

// --- RIDER STORE ---
const riderListeners: Set<Listener> = new Set();
function emitRiderChange() {
  riderListeners.forEach((l) => l());
}
export const riderStore = {
  subscribe(listener: Listener): () => void {
    riderListeners.add(listener);
    return () => riderListeners.delete(listener);
  },
  getSnapshot(): Rider[] {
    return api.sync.getRiders();
  },
  async updateRider(id: string, updates: Partial<Rider>) {
    await api.updateRider(id, updates);
    emitRiderChange();
  },
  updateRiderLocal(id: string, updates: Partial<Rider>) {
    const changed = api.sync.updateRiderLocal(id, updates);
    if (changed) emitRiderChange();
  },
  async addRider(rider: Omit<Rider, 'id'> & { id?: string }) {
    const newRider = await api.addRider(rider);
    emitRiderChange();
    return newRider;
  },
  async deleteRider(id: string) {
    await api.deleteRider(id);
    emitRiderChange();
  }
};

// --- JOB STORE ---
// Fee formula: ระยะทางปัดเศษขึ้น คูณ 3 คูณ 10 บาท
export function calculateFee(distanceKm: number): number {
  if (!distanceKm || distanceKm <= 0) return 0;
  
  const distanceFare = Math.ceil(distanceKm * 3) * 10;
  
  // คิดราคาตามระยะทางจริง แต่มีขั้นต่ำที่ 30 บาท
  return Math.max(30, distanceFare);
}

export function randomDistance(): number {
  return Math.round((Math.random() * 15 + 5) * 10) / 10;
}

export function getDirectDistance(coord1: LatLng, coord2: LatLng): number {
  const R = 6371; // km
  const dLat = (coord2.lat - coord1.lat) * Math.PI / 180;
  const dLng = (coord2.lng - coord1.lng) * Math.PI / 180;
  const a = Math.sin(dLat/2) * Math.sin(dLat/2) +
            Math.cos(coord1.lat * Math.PI / 180) * Math.cos(coord2.lat * Math.PI / 180) *
            Math.sin(dLng/2) * Math.sin(dLng/2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
  return R * c;
}

export function getClosestShopIndex(coords: LatLng, shops: ShopLocation[]): number {
  if (!shops || shops.length === 0) return 0;
  let minDistance = Infinity;
  let minIndex = 0;
  shops.forEach((shop, index) => {
    const dist = getDirectDistance(coords, shop.coords);
    if (dist < minDistance) {
      minDistance = dist;
      minIndex = index;
    }
  });
  return minIndex;
}

export function getClosestShopId(coords: LatLng, shops: ShopLocation[]): string {
  if (!shops || shops.length === 0) return "";
  const index = getClosestShopIndex(coords, shops);
  return shops[index]?.id || "";
}

const jobListeners: Set<Listener> = new Set();
function emitJobChange() {
  jobListeners.forEach((l) => l());
}

export const jobStore = {
  notify: emitJobChange,
  subscribe(listener: Listener): () => void {
    jobListeners.add(listener);
    return () => jobListeners.delete(listener);
  },
  getSnapshot(): Job[] {
    return api.sync.getJobs();
  },

  async addJob(details: Parameters<typeof api.addJob>[0]) {
    const prevCustomerCount = api.sync.getCustomers().length;
    const newJob = await api.addJob(details);
    emitJobChange();
    if (api.sync.getCustomers().length !== prevCustomerCount) {
      emitCustomerChange();
    }
    return newJob;
  },

  async updateJobLeg(id: string, legKey: keyof JobLegs, updates: Partial<TripLeg>) {
    const jobs = api.sync.getJobs();
    const job = jobs.find(j => j.id === id);
    if (!job || !job.legs) return;

    const updatedLegs = {
      ...job.legs,
      [legKey]: { ...job.legs[legKey], ...updates }
    };

    let overallStatus = job.status;
    if (job.status === "completed") {
      overallStatus = "completed";
    } else if (updatedLegs.deliveryInbound.status === "completed") {
      overallStatus = "completed";
    } else if (updatedLegs.deliveryOutbound.status === "in_transit" || updatedLegs.deliveryInbound.status === "in_transit") {
      overallStatus = "delivery";
    } else if (updatedLegs.pickupInbound.status === "completed") {
      overallStatus = "billing"; // Cleaning phase
    } else if (updatedLegs.pickupOutbound.status === "in_transit" || updatedLegs.pickupInbound.status === "in_transit") {
      overallStatus = "pickup";
    }

    await api.updateJob(id, { 
      legs: updatedLegs, 
      status: overallStatus, 
      completedAt: overallStatus === "completed" ? (job.completedAt || new Date()) : undefined 
    });
    emitJobChange();
  },

  async acceptJob(id: string, riderId: string) {
    await api.updateJob(id, { status: "pickup", riderId, pickupRiderId: riderId });
    emitJobChange();
  },

  async updateJob(id: string, updates: Partial<Job>, actorDetails?: { actorId?: string, actorName?: string, actorRole?: string }) {
    return this.updateJobDetails(id, updates, actorDetails);
  },

  async updateJobDetails(id: string, updates: Partial<Job>, actorDetails?: { actorId?: string, actorName?: string, actorRole?: string, _riderMetrics?: Record<string, any> }) {
    const jobs = api.sync.getJobs();
    const job = jobs.find(j => j.id === id);

    // Auto-hydrate actor details from updates or localStorage on client side if not provided
    let finalActorDetails: Record<string, any> = {
      actorId: actorDetails?.actorId || (updates as any).actorId,
      actorName: actorDetails?.actorName || (updates as any).actorName,
      actorRole: actorDetails?.actorRole || (updates as any).actorRole,
    };
    if (actorDetails?._riderMetrics) {
      finalActorDetails._riderMetrics = actorDetails._riderMetrics;
    }
    if (!finalActorDetails.actorId && !finalActorDetails.actorName && typeof window !== 'undefined') {
      try {
        const saved = localStorage.getItem('authUser');
        if (saved) {
          const parsed = JSON.parse(saved);
          if (parsed?.id) finalActorDetails.actorId = parsed.id;
          if (parsed?.name || parsed?.email) finalActorDetails.actorName = parsed.name || parsed.email;
          if (parsed?.role) finalActorDetails.actorRole = parsed.role;
        }
      } catch (e) {}
    }

    if (job && job.status === "completed") {
      if (updates.status) {
        updates.completedAt = null as any;
      }
    }

    if (job && job.legs) {
      let legsModified = false;
      const updatedLegs = { ...job.legs };
      
      if (updates.pickupRiderId !== undefined && updates.pickupRiderId !== job.pickupRiderId) {
        updatedLegs.pickupOutbound = { ...updatedLegs.pickupOutbound, riderId: updates.pickupRiderId || "" };
        updatedLegs.pickupInbound = { ...updatedLegs.pickupInbound, riderId: updates.pickupRiderId || "" };
        legsModified = true;
      }
      
      if (updates.deliveryRiderId !== undefined && updates.deliveryRiderId !== job.deliveryRiderId) {
        updatedLegs.deliveryOutbound = { ...updatedLegs.deliveryOutbound, riderId: updates.deliveryRiderId || "" };
        updatedLegs.deliveryInbound = { ...updatedLegs.deliveryInbound, riderId: updates.deliveryRiderId || "" };
        legsModified = true;
      }

      if (updates.pickupScheduledAt !== undefined && updates.pickupScheduledAt !== job.pickupScheduledAt) {
        if (updates.pickupScheduledAt) {
          updatedLegs.pickupOutbound = { ...updatedLegs.pickupOutbound, scheduledAt: updates.pickupScheduledAt };
          updatedLegs.pickupInbound = { ...updatedLegs.pickupInbound, scheduledAt: updates.pickupScheduledAt };
          legsModified = true;
        }
      }

      if (updates.deliveryScheduledAt !== undefined && updates.deliveryScheduledAt !== job.deliveryScheduledAt) {
        if (updates.deliveryScheduledAt) {
          updatedLegs.deliveryOutbound = { ...updatedLegs.deliveryOutbound, scheduledAt: updates.deliveryScheduledAt };
          updatedLegs.deliveryInbound = { ...updatedLegs.deliveryInbound, scheduledAt: updates.deliveryScheduledAt };
          legsModified = true;
        }
      }
      
      if (legsModified) {
        updates.legs = updatedLegs;
      }
    }

    // ─── Unconfirmed Local Preview (Saving...) ───────────────────────────────
    // Update memory store immediately (marked _saveStatus='saving') while awaiting server confirmation.
    // If the server rejects or detects a 409 Conflict, api.updateJob automatically rolls back to the
    // last confirmed server state and transitions jobSaveStates[id] to 'failed' or 'conflict'.
    if (!(updates as any)?.isAutoReceiptWorker) {
      api.optimisticUpdate(id, updates);
      emitJobChange();
    }

    try {
      const confirmed = await api.updateJob(id, { ...updates, ...finalActorDetails });
      emitJobChange();
      return confirmed;
    } catch (err: any) {
      console.error('[store] Server save failed for job', id, err);
      emitJobChange();
      const isSilentUpdate = Boolean(
        (updates as any)?.__silentBackground ||
        (updates as any)?.isAutoReceiptWorker ||
        (updates as any)?.suppressThrow
      );
      if (typeof window !== 'undefined' && !isSilentUpdate) {
        const isConflict =
          String(err?.message || '').includes('409') ||
          String(err?.message || '').toLowerCase().includes('conflict');
        window.dispatchEvent(
          new CustomEvent('tls:job-save-error', {
            detail: {
              jobId: id,
              error: err?.message || 'บันทึกข้อมูลไม่สำเร็จ (Save failed)',
              isConflict,
            },
          })
        );
      }
      if ((updates as any)?.suppressThrow) {
        return undefined;
      }
      throw err;
    }
  },

  async fetchHistoricalJobs(startDate: Date, endDate: Date, riderId?: string) {
    return await api.fetchHistoricalJobs(startDate, endDate, riderId);
  },

  pruneHistoricalJobs() {
    api.pruneHistoricalJobs();
  },

  async assignPickupRider(id: string, riderId: string, scheduledAt?: Date, actorDetails?: { actorId?: string, actorName?: string, actorRole?: string }) {
    const jobs = api.sync.getJobs();
    const job = jobs.find(j => j.id === id);
    if (!job || !job.legs) return;

    const sched = scheduledAt || job.pickupScheduledAt || job.scheduledAt;

    const updatedLegs = {
      ...job.legs,
      pickupOutbound: { ...job.legs.pickupOutbound, riderId, scheduledAt: sched },
      pickupInbound: { ...job.legs.pickupInbound, riderId, scheduledAt: sched }
    };

    let nextAdminNotesJson = job.adminNotesJson;
    if (riderId && job.adminNotesJson) {
      try {
        const parsed = JSON.parse(job.adminNotesJson);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && parsed.riderCancelAlert?.legType === "pickup") {
          parsed.riderCancelAlert = { ...parsed.riderCancelAlert, acknowledged: true, reassignedRiderId: riderId, reassignedAt: new Date().toISOString() };
          nextAdminNotesJson = JSON.stringify(parsed);
        }
      } catch {}
    }

    await this.updateJobDetails(id, {
      legs: updatedLegs,
      pickupRiderId: riderId,
      pickupScheduledAt: sched,
      ...(nextAdminNotesJson !== job.adminNotesJson ? { adminNotesJson: nextAdminNotesJson } : {}),
    }, actorDetails);
  },

  async assignDeliveryRider(id: string, riderId: string, scheduledAt: Date, actorDetails?: { actorId?: string, actorName?: string, actorRole?: string }) {
    const jobs = api.sync.getJobs();
    const job = jobs.find(j => j.id === id);
    if (!job || !job.legs) return;

    const updatedLegs = {
      ...job.legs,
      deliveryOutbound: { ...job.legs.deliveryOutbound, riderId, scheduledAt },
      deliveryInbound: { ...job.legs.deliveryInbound, riderId, scheduledAt }
    };

    let nextAdminNotesJson = job.adminNotesJson;
    if (riderId && job.adminNotesJson) {
      try {
        const parsed = JSON.parse(job.adminNotesJson);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && parsed.riderCancelAlert?.legType === "delivery") {
          parsed.riderCancelAlert = { ...parsed.riderCancelAlert, acknowledged: true, reassignedRiderId: riderId, reassignedAt: new Date().toISOString() };
          nextAdminNotesJson = JSON.stringify(parsed);
        }
      } catch {}
    }

    await this.updateJobDetails(id, {
      legs: updatedLegs,
      deliveryRiderId: riderId,
      deliveryScheduledAt: scheduledAt,
      ...(nextAdminNotesJson !== job.adminNotesJson ? { adminNotesJson: nextAdminNotesJson } : {}),
    }, actorDetails);
  },

  async completeJob(id: string, proofImageUrl?: string, legType?: "pickup" | "delivery", actorDetails?: { actorId?: string, actorName?: string, actorRole?: string, _riderMetrics?: Record<string, any> }) {
    const jobs = api.sync.getJobs();
    const job = jobs.find(j => j.id === id);
    if (!job) return;

    // proofImageUrl may already be a JSON array string (e.g. '["url1","url2"]')
    // or a single URL string. Merge with any existing proof URLs on that leg so photos uploaded earlier via RiderJobImages are preserved.
    const parseUrlArray = (val?: string | null): string[] => {
      if (!val) return [];
      try {
        const parsed = JSON.parse(val);
        if (Array.isArray(parsed)) return parsed.filter((u): u is string => typeof u === "string" && Boolean(u.trim()));
        if (typeof parsed === "string" && parsed.trim()) return [parsed.trim()];
      } catch {
        if (typeof val === "string" && val.trim()) return [val.trim()];
      }
      return [];
    };

    const mergeProofJson = (existingRaw?: string | null, incomingRaw?: string): string | undefined => {
      const existingList = parseUrlArray(existingRaw);
      const incomingList = parseUrlArray(incomingRaw);
      const combined = Array.from(new Set([...existingList, ...incomingList]));
      return combined.length > 0 ? JSON.stringify(combined) : undefined;
    };

    // Determine completion leg
    const isPickupLeg = legType 
      ? legType === "pickup"
      : ["pending", "pickup", "billing"].includes(job.status);

    // Add leg validation - legs might not exist for old jobs
    if (isPickupLeg) {
      const proofJson = mergeProofJson(job.pickupProofImageUrl, proofImageUrl);
      const updatedLegs = job.legs ? {
        ...job.legs,
        pickupOutbound: { ...job.legs.pickupOutbound, status: "completed" as const, completedAt: new Date() },
        pickupInbound: { ...job.legs.pickupInbound, status: "completed" as const, completedAt: new Date() }
      } : undefined;

      await api.updateJob(id, {
        status: "billing",
        pickupProofImageUrl: proofJson,
        legs: updatedLegs,
        ...actorDetails
      });
    } else {
      const proofJson = mergeProofJson(job.deliveryProofImageUrl || job.proofImageUrl, proofImageUrl);
      const isWalkIn = (job.type as string) === 'in_store' || (job.source === 'pos' && (job.type as string) !== 'delivery' && (job.type as string) !== 'full_service');
      if (isWalkIn && !isJobFullyPaid(job)) {
        const breakdown = getJobPaymentBreakdown(job);
        const remainingStr = breakdown.isPartial ? ` (คงเหลือ ฿${breakdown.remaining.toLocaleString()})` : '';
        throw new Error(`Order #${formatJobDisplayId(job.id)} ยังไม่ได้ชำระเงิน${remainingStr} กรุณาชำระเงินก่อนส่งมอบผ้า`);
      }

      const nowDate = new Date();
      const baseLegs = job.legs || {
        pickupOutbound: { riderId: job.pickupRiderId || job.riderId || "", scheduledAt: job.pickupScheduledAt ? new Date(job.pickupScheduledAt) : nowDate, status: "completed" as const },
        pickupInbound: { riderId: job.pickupRiderId || job.riderId || "", scheduledAt: job.pickupScheduledAt ? new Date(job.pickupScheduledAt) : nowDate, status: "completed" as const },
        deliveryOutbound: { riderId: job.deliveryRiderId || job.riderId || "", scheduledAt: job.deliveryScheduledAt ? new Date(job.deliveryScheduledAt) : nowDate, status: "completed" as const, completedAt: nowDate },
        deliveryInbound: { riderId: job.deliveryRiderId || job.riderId || "", scheduledAt: job.deliveryScheduledAt ? new Date(job.deliveryScheduledAt) : nowDate, status: "completed" as const, completedAt: nowDate },
      };
      const updatedLegs = {
        ...baseLegs,
        deliveryOutbound: { ...baseLegs.deliveryOutbound, status: "completed" as const, completedAt: nowDate },
        deliveryInbound: { ...baseLegs.deliveryInbound, status: "completed" as const, completedAt: nowDate }
      };

      let baseNotesObj: Record<string, any> = {};
      if (isWalkIn) {
        await api.updateJob(id, {
          status: (isWalkIn || baseNotesObj.isDeliveryPhotoSent ? "completed" : "delivery") as any,
          completedAt: (isWalkIn || baseNotesObj.isDeliveryPhotoSent) ? (job.completedAt || nowDate) : undefined,

          deliveryProofImageUrl: proofJson,
          proofImageUrl: proofJson,
          legs: updatedLegs,
          ...actorDetails
        });
      } else {
        baseNotesObj = {};
        let existingNotesArr: any[] = [];
        let existingPaymentsArr: any[] = [];
        if (job.adminNotesJson) {
          try {
            const parsed = JSON.parse(job.adminNotesJson);
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
              baseNotesObj = { ...parsed };
              existingNotesArr = Array.isArray(parsed.notes) ? [...parsed.notes] : [];
              existingPaymentsArr = Array.isArray(parsed.payments) ? [...parsed.payments] : [];
            } else if (Array.isArray(parsed)) {
              existingNotesArr = [...parsed];
            }
          } catch {}
        }
        const nextAdminNotesObj: Record<string, any> = {
          ...baseNotesObj,
          kanbanStage: "delivered",
          isRiderDelivered: true,
          isDeliveryPhotoSent: Boolean(baseNotesObj.isDeliveryPhotoSent),
          deliveredAt: nowDate.toISOString(),
          notes: existingNotesArr,
        };
        if (existingPaymentsArr.length > 0 || Array.isArray(baseNotesObj.payments)) {
          nextAdminNotesObj.payments = existingPaymentsArr;
        }

        await api.updateJob(id, {
          status: (isWalkIn || baseNotesObj.isDeliveryPhotoSent ? "completed" : "delivery") as any,
          completedAt: (isWalkIn || baseNotesObj.isDeliveryPhotoSent) ? (job.completedAt || nowDate) : undefined,

          deliveryProofImageUrl: proofJson,
          proofImageUrl: proofJson,
          legs: updatedLegs,
          adminNotesJson: JSON.stringify(nextAdminNotesObj),


          ...actorDetails
        });
      }
    }
    emitJobChange();
  },
};

// --- REALTIME CONNECTION & SAVE STATE STORE ---
export const realtimeStore = {
  subscribe: subscribeRealtime,
  getSnapshot: getRealtimeSnapshot,
  clearExternalJobUpdate,
  clearJobSaveState,
  reconnect: () => startRealtimeConnection(true),
  reconcileNow: (sinceMs?: number) => api.reconcileDelta(sinceMs),
};

// --- PRICE LIST STORE ---
const priceListListeners: Set<Listener> = new Set();
function emitPriceListChange() {
  priceListListeners.forEach((l) => l());
}

export const priceListStore = {
  subscribe(listener: Listener): () => void {
    priceListListeners.add(listener);
    return () => priceListListeners.delete(listener);
  },
  getSnapshot(): PriceList[] {
    return api.sync.getPriceLists();
  },
  async addPriceList(list: Omit<PriceList, "id">) {
    const newList = await api.addPriceList(list);
    emitPriceListChange();
    return newList;
  },
  async updatePriceList(
    id: string,
    updates: Partial<PriceList> & {
      baseName?: string;
      baseServicePrices?: Record<string, number>;
      baseCustomItems?: PriceListItem[];
    }
  ) {
    const res = await api.updatePriceList(id, updates);
    emitPriceListChange();
    return res;
  },
  async deletePriceList(id: string) {
    await api.deletePriceList(id);
    emitPriceListChange();
  }
};

// --- SHOP STORE ---
const shopListeners: Set<Listener> = new Set();
function emitShopChange() {
  shopListeners.forEach((l) => l());
}

export const shopStore = {
  subscribe(listener: Listener): () => void {
    shopListeners.add(listener);
    return () => shopListeners.delete(listener);
  },
  getSnapshot(): ShopLocation[] {
    return api.sync.getShopLocations();
  },
  async addShopLocation(shop: Omit<ShopLocation, "id">) {
    const newShop = await api.addShopLocation(shop);
    emitShopChange();
    return newShop;
  },
  async updateShopLocation(id: string, updates: Partial<ShopLocation>) {
    await api.updateShopLocation(id, updates);
    emitShopChange();
  },
  async deleteShopLocation(id: string) {
    await api.deleteShopLocation(id);
    emitShopChange();
  }
};

// --- SETTINGS STORE ---
const settingsListeners: Set<Listener> = new Set();
function emitSettingsChange() {
  settingsListeners.forEach((l) => l());
}

export const settingsStore = {
  subscribe(listener: Listener): () => void {
    settingsListeners.add(listener);
    return () => settingsListeners.delete(listener);
  },
  getSnapshot(): Record<string, string> {
    return api.sync.getSettings();
  },
  async updateSetting(key: string, value: string, options?: { baseValue?: string }) {
    try {
      await api.updateSetting(key, value, options);
    } finally {
      emitSettingsChange();
    }
  },
  hydrateSettingLocal(key: string, value: string) {
    api.hydrateSettingLocal(key, value);
    emitSettingsChange();
  },
  async updateSettingsBatch(entries: Record<string, string>) {
    await api.updateSettingsBatch(entries);
    emitSettingsChange();
  }
};

// --- POI STORE ---
const poiListeners: Set<Listener> = new Set();
function emitPoiChange() {
  poiListeners.forEach((l) => l());
}

export const poiStore = {
  subscribe(listener: Listener): () => void {
    poiListeners.add(listener);
    return () => poiListeners.delete(listener);
  },
  getSnapshot(): POI[] {
    return api.sync.getPOIs();
  },
  async addPOI(poi: Omit<POI, "id">) {
    const newPoi = await api.addPOI(poi);
    emitPoiChange();
    return newPoi;
  },
  async updatePOI(id: string, updates: Partial<POI>) {
    await api.updatePOI(id, updates);
    emitPoiChange();
  },
  async deletePOI(id: string) {
    await api.deletePOI(id);
    emitPoiChange();
  },
  async deletePOIs(ids: string[]) {
    await api.deletePOIs(ids);
    emitPoiChange();
  }
};

// Subscribe to scoped API changes so single-job updates only re-render jobStore subscribers
const registerStoreApiSubscription = (cb: (scope?: string) => void) => {
  try {
    api.subscribe(cb);
  } catch {
    Promise.resolve().then(() => api.subscribe(cb));
  }
};
registerStoreApiSubscription((scope) => {
  switch (scope) {
    case 'jobs':
      emitJobChange();
      break;
    case 'customers':
      emitCustomerChange();
      break;
    case 'riders':
      emitRiderChange();
      break;
    case 'services':
      emitServiceChange();
      break;
    case 'priceLists':
      emitPriceListChange();
      break;
    case 'shops':
      emitShopChange();
      break;
    case 'settings':
      emitSettingsChange();
      break;
    case 'pois':
      emitPoiChange();
      break;
    default:
      emitAllChanges();
      break;
  }
});

// --- CASHIER SHIFT INTERFACE & STORE ---
export interface CashierShift {
  id: string;
  branchId: string;
  userId: string;
  userName: string;
  openedAt: Date | string;
  closedAt?: Date | string | null;
  startingCash: number;
  expectedCash: number;
  actualCash?: number | null;
  cashSales: number;
  transferSales: number;
  cardSales: number;
  creditSales: number;
  shortageOverage?: number | null;
  status: string;
  notes?: string | null;
  totalOrders?: number;
  cashOrders?: number;
  transferOrders?: number;
  cardOrders?: number;
  creditOrders?: number;
}

export function computeLiveShiftStats(shift: CashierShift | null, jobs: Job[]) {
  if (!shift) {
    return {
      cashSales: 0,
      transferSales: 0,
      cardSales: 0,
      creditSales: 0,
      expectedCash: 0,
      totalOrders: 0,
      cashOrders: 0,
      transferOrders: 0,
      cardOrders: 0,
      creditOrders: 0,
      walkInOrders: 0,
      deliveryOrders: 0,
      totalRevenue: 0,
      shiftJobIds: new Set<string>(),
    };
  }

  let cashSales = 0;
  let transferSales = 0;
  let cardSales = 0;
  let creditSales = 0;
  let totalOrders = 0;
  let cashOrders = 0;
  let transferOrders = 0;
  let cardOrders = 0;
  let creditOrders = 0;
  let walkInOrders = 0;
  let deliveryOrders = 0;
  const shiftJobIds = new Set<string>();

  const shiftOpenTime = new Date(shift.openedAt).getTime();
  const shiftCloseTime = shift.closedAt ? new Date(shift.closedAt).getTime() : Infinity;

  for (const job of jobs) {
    if (job.branchId !== shift.branchId) continue;
    if (job.status === 'cancel' || (job.status as string) === 'cancelled') continue;
    if (!(job.isShopPaid || (job.source === 'pos' && job.isPaid))) continue;

    let hasPaymentLog = false;
    let usedCash = false;
    let usedTransfer = false;
    let usedCard = false;
    let usedCredit = false;

    if (job.adminNotesJson) {
      try {
        const parsed = JSON.parse(job.adminNotesJson);
        if (parsed && Array.isArray(parsed.payments) && parsed.payments.length > 0) {
          hasPaymentLog = true;
          for (const pay of parsed.payments) {
            const payTime = pay.timestamp ? new Date(pay.timestamp).getTime() : 0;
            const belongsToShift =
              (pay.shiftId && pay.shiftId === shift.id) ||
              (!pay.shiftId && job.shiftId === shift.id) ||
              (!pay.shiftId && !job.shiftId && payTime >= shiftOpenTime && payTime <= shiftCloseTime);
            if (belongsToShift) {
              const method = (pay.method || '').toLowerCase();
              const ch = (pay.channel || '').toLowerCase();
              const amount = Number(pay.amount) || 0;
              if (method === 'cash' || ch.includes('cash')) {
                cashSales += amount;
                usedCash = true;
              } else if (method === 'transfer' || ch.includes('transfer') || ch.includes('promptpay') || ch.includes('qr')) {
                transferSales += amount;
                usedTransfer = true;
              } else if (method === 'card' || ch.includes('card')) {
                cardSales += amount;
                usedCard = true;
              } else if (method === 'credit' || ch.includes('member') || ch.includes('wallet') || ch.includes('deduct') || ch.includes('credit')) {
                creditSales += amount;
                usedCredit = true;
              }
            }
          }
        }
      } catch {}
    }

    if (!hasPaymentLog) {
      const jobTime = job.createdAt ? new Date(job.createdAt).getTime() : 0;
      const belongsByShiftOrTime =
        job.shiftId === shift.id ||
        (!job.shiftId && jobTime >= shiftOpenTime && jobTime <= shiftCloseTime);
      if (belongsByShiftOrTime) {
        const method = (job.paymentMethod || '').toLowerCase();
        const ch = (job.paymentChannel || '').toLowerCase();
        const amount = Number(job.totalAmount) || 0;
        if (method === 'cash' || ch.includes('cash')) {
          cashSales += amount;
          usedCash = true;
        } else if (method === 'transfer' || ch.includes('transfer') || ch.includes('promptpay') || ch.includes('qr')) {
          transferSales += amount;
          usedTransfer = true;
        } else if (method === 'card' || ch.includes('card')) {
          cardSales += amount;
          usedCard = true;
        } else if (method === 'credit' || ch.includes('member') || ch.includes('wallet') || ch.includes('deduct') || ch.includes('credit')) {
          creditSales += amount;
          usedCredit = true;
        }
      }
    }

    if (usedCash || usedTransfer || usedCard || usedCredit) {
      shiftJobIds.add(job.id);
      totalOrders += 1;
      if (usedCash) cashOrders += 1;
      if (usedTransfer) transferOrders += 1;
      if (usedCard) cardOrders += 1;
      if (usedCredit) creditOrders += 1;
      const isWalkIn = job.source === 'pos' || (job.type as string) === 'in_store';
      if (isWalkIn) walkInOrders += 1;
      else deliveryOrders += 1;
    }
  }

  const expectedCash = (shift.startingCash || 0) + cashSales;
  const totalRevenue = cashSales + transferSales + cardSales + creditSales;

  return {
    cashSales,
    transferSales,
    cardSales,
    creditSales,
    expectedCash,
    totalOrders,
    cashOrders,
    transferOrders,
    cardOrders,
    creditOrders,
    walkInOrders,
    deliveryOrders,
    totalRevenue,
    shiftJobIds,
  };
}

const shiftListeners: Set<Listener> = new Set();
let activeShift: CashierShift | null = null;
let branchActiveShift: CashierShift | null = null;
let allOpenShifts: CashierShift[] = [];
let hasLoadedActiveShift = false;
let isFetchingShift = false;       // guard against concurrent fetches
let lastShiftFetchTime = 0;        // TTL: timestamp of last successful fetch
let currentUserId: string | null = null;   // stored so poll callback can filter
let currentBranchId: string | undefined;   // stored so poll callback can filter
let recentlyClosedShiftId: string | null = null; // guard against in-flight poll resurrection
let recentlyClosedAt = 0;
const SHIFT_FETCH_TTL_MS = 30_000; // Re-fetch at most once per 30 seconds
const SHIFT_CACHE_KEY = 'pos_shift_cache';

// ⚡ Pre-warm: Load last known shift from localStorage immediately (before any network call)
// This makes hasLoaded=true instantly so the POS renders without the "Checking shift status..." spinner.
// The value is validated against the DB in the background via fetchActiveShift.
if (typeof window !== 'undefined') {
  try {
    const cached = localStorage.getItem(SHIFT_CACHE_KEY);
    if (cached) {
      const parsed = JSON.parse(cached, (key, value) => {
        if (key.includes('At') && value) return new Date(value);
        return value;
      });
      activeShift = parsed.activeShift ?? null;
      branchActiveShift = parsed.branchActiveShift ?? null;
      allOpenShifts = Array.isArray(parsed.allOpenShifts) ? parsed.allOpenShifts : [];
      hasLoadedActiveShift = true; // skip spinner — we have a cached value
      lastShiftFetchTime = parsed.cachedAt ?? 0;
      currentUserId = parsed.userId ?? null;
    }
  } catch (e) {
    // ignore — corrupted cache is fine, will re-fetch
  }
}

let shiftSnapshot: { activeShift: CashierShift | null; branchActiveShift: CashierShift | null; allOpenShifts: CashierShift[]; hasLoaded: boolean } = { activeShift, branchActiveShift, allOpenShifts, hasLoaded: hasLoadedActiveShift };

function emitShiftChange() {
  shiftSnapshot = { activeShift, branchActiveShift, allOpenShifts, hasLoaded: hasLoadedActiveShift };
  shiftListeners.forEach((l) => l());
}

export const shiftStore = {
  subscribe(listener: Listener): () => void {
    shiftListeners.add(listener);
    return () => shiftListeners.delete(listener);
  },
  getSnapshot() {
    return shiftSnapshot;
  },
  async fetchActiveShift(userId: string, branchId?: string, force = false) {
    const prevUserId = currentUserId;
    const prevBranchId = currentBranchId;
    currentUserId = userId;     // store for poll sync
    currentBranchId = branchId; // store for poll sync

    // Invalidate stale in-memory cache if user switched
    if (prevUserId && prevUserId !== userId && activeShift?.userId !== userId) {
      activeShift = null;
      hasLoadedActiveShift = false;
    }

    // Skip if already fetching the SAME userId+branchId combination — prevents duplicate DB hits
    // But allow through if branchId changed (second useEffect call with real branchId)
    if (isFetchingShift && prevUserId === userId && prevBranchId === branchId) return activeShift;

    // Skip if result is fresh enough (TTL) — prevents repeated useEffect triggers hitting DB
    // Only skip if both userId and branchId match
    if (!force && hasLoadedActiveShift && prevUserId === userId && prevBranchId === branchId && (Date.now() - lastShiftFetchTime) < SHIFT_FETCH_TTL_MS) {
      return activeShift;
    }
    isFetchingShift = true;
    // Only show loading state on first-ever load with no cache (not on silent refreshes)
    if (!hasLoadedActiveShift) {
      emitShiftChange();
    }
    try {
      // Use lightweight combined check — single DB round-trip, no job aggregation
      const { userShift, branchShift } = await api.getShiftStatus(userId, branchId);

      activeShift = userShift ? (JSON.parse(JSON.stringify(userShift), (key, value) => {
        if (key.includes('At') && value) return new Date(value);
        return value;
      }) as CashierShift) : null;

      branchActiveShift = branchShift ? (JSON.parse(JSON.stringify(branchShift), (key, value) => {
        if (key.includes('At') && value) return new Date(value);
        return value;
      }) as CashierShift) : null;

      if (activeShift && !branchActiveShift) {
        branchActiveShift = activeShift;
      }

      hasLoadedActiveShift = true;
      lastShiftFetchTime = Date.now();

      // ⚡ Persist to localStorage so next POS open is instant (no spinner)
      try {
        if (typeof window !== 'undefined') {
          localStorage.setItem(SHIFT_CACHE_KEY, JSON.stringify({
            userId,
            activeShift,
            branchActiveShift,
            cachedAt: lastShiftFetchTime,
          }));
        }
      } catch (e) {
        // ignore localStorage quota errors
      }

      emitShiftChange();
      return activeShift;
    } catch (e) {
      console.error("Failed to fetch active cashier shift:", e);
      hasLoadedActiveShift = true;
      emitShiftChange();
      return null;
    } finally {
      isFetchingShift = false;
    }
  },
  async openShift(userId: string, userName: string, branchId: string, startingCash: number, notes?: string) {
    try {
      const res = await api.openCashierShift(userId, userName, branchId, startingCash, notes);
      activeShift = res ? (JSON.parse(JSON.stringify(res), (key, value) => {
        if (key.includes('At') && value) return new Date(value);
        return value;
      }) as CashierShift) : null;
      branchActiveShift = activeShift;
      if (activeShift) {
        allOpenShifts = [activeShift, ...allOpenShifts.filter(s => s.id !== activeShift!.id && s.branchId !== activeShift!.branchId)];
      }
      hasLoadedActiveShift = true;
      lastShiftFetchTime = Date.now(); // mark fresh
      // Save opened shift to cache immediately
      try { if (typeof window !== 'undefined') localStorage.setItem(SHIFT_CACHE_KEY, JSON.stringify({ activeShift, branchActiveShift, allOpenShifts, cachedAt: lastShiftFetchTime })); } catch (e) {}
      emitShiftChange();
      return activeShift;
    } catch (e) {
      console.error("Failed to open cashier shift:", e);
      throw e;
    }
  },
  async closeShift(id: string, actualCash: number, notes?: string) {
    try {
      const res = await api.closeCashierShift(id, actualCash, notes);
      recentlyClosedShiftId = id;
      recentlyClosedAt = Date.now();
      if (activeShift?.id === id) activeShift = null;
      if (branchActiveShift?.id === id) branchActiveShift = null;
      allOpenShifts = allOpenShifts.filter(s => s.id !== id);
      hasLoadedActiveShift = true;
      lastShiftFetchTime = 0; // expire TTL so next open will re-fetch
      // Clear localStorage cache so next open shows no stale shift
      try { if (typeof window !== 'undefined') localStorage.removeItem(SHIFT_CACHE_KEY); } catch (e) {}
      emitShiftChange();
      return res;
    } catch (e) {
      console.error("Failed to close cashier shift:", e);
      throw e;
    }
  },
  clearActiveShiftLocal() {
    activeShift = null;
    branchActiveShift = null;
    allOpenShifts = [];
    hasLoadedActiveShift = false;
    // Also clear localStorage cache so next open starts fresh
    try { if (typeof window !== 'undefined') localStorage.removeItem(SHIFT_CACHE_KEY); } catch (e) {}
    emitShiftChange();
  },
  /**
   * Called by api.ts after every /api/db poll — updates shift state from memory instantly.
   * No DB call needed — openShifts is already included in the poll response.
   */
  syncFromPoll(openShifts: Array<{ id: string; userId: string; branchId: string; userName: string; openedAt: string; startingCash: number; status: string }>) {
    // Filter out recently closed shift within the last 15 seconds to prevent resurrection from in-flight polls
    const validOpenShifts = (recentlyClosedShiftId && (Date.now() - recentlyClosedAt < 15_000))
      ? openShifts.filter(s => s.id !== recentlyClosedShiftId)
      : openShifts;

    const newAllOpenShifts = validOpenShifts.map(s => JSON.parse(JSON.stringify(s), (key, value) => {
      if (key.includes('At') && value) return new Date(value);
      return value;
    }) as CashierShift);

    const userShift = currentUserId ? (validOpenShifts.find(s => s.userId === currentUserId) || null) : null;
    const bShift = currentBranchId ? (validOpenShifts.find(s => s.branchId === currentBranchId) || null) : null;

    const newActiveShift = userShift ? (JSON.parse(JSON.stringify(userShift), (key, value) => {
      if (key.includes('At') && value) return new Date(value);
      return value;
    }) as CashierShift) : activeShift;
    const newBranchShift = bShift ? (JSON.parse(JSON.stringify(bShift), (key, value) => {
      if (key.includes('At') && value) return new Date(value);
      return value;
    }) as CashierShift) : null;

    // Only emit if state actually changed
    const changed =
      JSON.stringify(activeShift) !== JSON.stringify(newActiveShift) ||
      JSON.stringify(branchActiveShift) !== JSON.stringify(newBranchShift || newActiveShift) ||
      JSON.stringify(allOpenShifts) !== JSON.stringify(newAllOpenShifts);

    if (currentUserId) {
      activeShift = userShift ? newActiveShift : null;
      branchActiveShift = newBranchShift || activeShift;
    }
    allOpenShifts = newAllOpenShifts;
    hasLoadedActiveShift = true;
    lastShiftFetchTime = Date.now();
    if (changed) emitShiftChange();
  },
  async getClosedShifts(branchId?: string) {
    try {
      const res = await api.getClosedCashierShifts(branchId);
      return JSON.parse(JSON.stringify(res), (key, value) => {
        if (key.includes('At') && value) return new Date(value);
        return value;
      }) as (CashierShift & {
        totalOrders?: number;
        cashOrders?: number;
        transferOrders?: number;
        cardOrders?: number;
        creditOrders?: number;
      })[];
    } catch (e) {
      console.error("Failed to get closed shifts:", e);
      return [];
    }
  },
  async getOpenShifts() {
    try {
      const res = await api.getOpenCashierShifts();
      const parsed = JSON.parse(JSON.stringify(res), (key, value) => {
        if (key.includes('At') && value) return new Date(value);
        return value;
      }) as CashierShift[];
      allOpenShifts = parsed;
      emitShiftChange();
      return parsed;
    } catch (e) {
      console.error("Failed to get open shifts:", e);
      return [];
    }
  }
};

// Register poll sync callback — after every /api/db refresh, shift state is updated from memory (no extra DB call)
registerOpenShiftsSyncCallback((openShifts) => shiftStore.syncFromPoll(openShifts));

// ─── WALLET APPROVAL STORE ──────────────────────────────────────────────────
export interface WalletTransactionItem {
  id: string;
  customerId: string;
  customerName: string;
  customerMemberId?: string | null;
  customerPhone?: string | null;
  type: string;
  amount: number;
  direction: string;
  balanceBefore: number;
  balanceAfter: number;
  referenceId?: string | null;
  referenceType?: string | null;
  reason?: string | null;
  slipImageUrl?: string | null;
  packageName?: string | null;
  bonusAmount?: number | null;
  paymentChannel?: string | null;
  originalTxId?: string | null;
  createdById?: string | null;
  createdByName?: string | null;
  branchId?: string | null;
  approvalStatus: string;
  approvedById?: string | null;
  approvedByName?: string | null;
  approvedAt?: Date | string | null;
  rejectReason?: string | null;
  createdAt: Date | string;
  updatedAt: Date | string;
}

export interface PendingWalletMap {
  total: number;
  byCustomer: Record<string, number>;
}

const walletApprovalListeners: Set<Listener> = new Set();
function emitWalletApprovalChange() {
  walletApprovalListeners.forEach((l) => l());
}

let pendingWalletState: PendingWalletMap = { total: 0, byCustomer: {} };
let inFlightPendingWallet: Promise<PendingWalletMap> | null = null;
let lastPendingWalletFetchAt = 0;

export const walletApprovalStore = {
  subscribe(listener: Listener): () => void {
    walletApprovalListeners.add(listener);
    return () => walletApprovalListeners.delete(listener);
  },
  getSnapshot(): PendingWalletMap {
    return pendingWalletState;
  },
  async refresh(force = false) {
    return this.refreshPendingMap(force);
  },
  async refreshPendingMap(force = false) {
    if (!force && Date.now() - lastPendingWalletFetchAt < 10000) {
      return pendingWalletState;
    }
    if (inFlightPendingWallet) return inFlightPendingWallet;
    inFlightPendingWallet = (async () => {
      try {
        const res = await api.getPendingWalletMap();
        pendingWalletState = res;
        lastPendingWalletFetchAt = Date.now();
        emitWalletApprovalChange();
        return res;
      } catch (e) {
        console.error("Failed to load pending wallet approvals:", e);
        return pendingWalletState;
      } finally {
        inFlightPendingWallet = null;
      }
    })();
    return inFlightPendingWallet;
  },
  async getTransactions(filters?: Parameters<typeof api.getWalletTransactions>[0]) {
    return api.getWalletTransactions(filters);
  },
  async approve(id: string, userId: string, userName: string) {
    const res = await api.approveWalletTransaction({ id, approvedById: userId, approvedByName: userName });
    await this.refreshPendingMap(true);
    return res;
  },
  async reject(id: string, userId: string, userName: string, rejectReason: string, deductFromWallet?: boolean) {
    const res = await api.rejectWalletTransaction({ id, approvedById: userId, approvedByName: userName, rejectReason, deductFromWallet });
    await this.refreshPendingMap(true);
    if ((res as any)?.updatedCustomer) {
      emitCustomerChange();
    }
    return res;
  },
  async bulkApprove(ids: string[], userId: string, userName: string) {
    const res = await api.bulkApproveWallet({ ids, approvedById: userId, approvedByName: userName });
    await this.refreshPendingMap(true);
    return res;
  },
  async createTransaction(data: Parameters<typeof api.createWalletTransaction>[0]) {
    const res = await api.createWalletTransaction(data);
    await this.refreshPendingMap(true);
    return res;
  }
};

