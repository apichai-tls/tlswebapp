'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Droplets,
  Package,
  Plus,
  Search,
  Filter,
  CheckCircle2,
  Clock,
  Truck,
  AlertCircle,
  Trash2,
  Printer,
  Building2,
  Sparkles,
  Calendar,
  X,
  ShieldCheck,
  RefreshCw,
  ShoppingBag,
  Send,
  Eye,
  Check,
  AlertTriangle,
  FileCheck,
  SlidersHorizontal,
  Edit2,
  RotateCcw,
  Boxes,
  Power,
  Star,
  CheckCircle,
  XCircle,
  Lock,
  Store,
  BarChart3,
  Download,
  TrendingUp,
  ArrowDownRight,
  ArrowUpRight,
  History,
  Copy,
  Wallet,
  Camera,
  Upload,
  Receipt,
  MessageSquare,
  Image as ImageIcon,
  ExternalLink,
  ClipboardCheck,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { toast } from 'sonner';
import {
  SupplyOrder,
  SupplyOrderItem,
  SupplyOrderStatus,
  SupplyOrderPriority,
  SupplyItemCategory,
  DEFAULT_SUPPLY_CATALOG,
  CatalogSupplyItem,
  SUPPLY_CATEGORY_LABELS,
  SupplyPermissionsMap,
  DEFAULT_SUPPLY_ROLE_PERMISSIONS,
  resolveSupplyPermissionsForUser,
  BranchSupplyStockEntry,
  BranchSupplyMovement,
  SupplyVendor,
  MonthlyBranchSupplyRecord,
  getSupplyItemPriceReviewStatus,
} from '@/types/supply-order';
import {
  getSupplyOrdersAction,
  createSupplyOrderAction,
  updateSupplyOrderStatusAction,
  deleteSupplyOrderAction,
  getSupplyCatalogAction,
  saveSupplyCatalogItemAction,
  toggleSupplyItemAvailabilityAction,
  deleteSupplyCatalogItemAction,
  resetSupplyCatalogAction,
  getSupplyPermissionsAction,
  getBranchSupplyStockAction,
  updateBranchSupplyStockAction,
  getBranchSupplyMovementsAction,
  getMonthlySupplyRecordsAction,
  saveMonthlyStorefrontStockAuditAction,
  getSupplyVendorsAction,
  reviewSupplyItemPriceAction,
  triggerSupplyPriceReviewReminderAction,
  sendSupplyOrderToTelegramAction,
  createPettyCashTransactionAction,
} from '@/actions/db';
import { getUsers } from '@/actions/users';

interface AdminSuppliesOrdersProps {
  currentUser?: any;
  shops?: any[];
  jobs?: any[];
}

export function AdminSuppliesOrders({ currentUser, shops = [], jobs = [] }: AdminSuppliesOrdersProps) {
  const isAdmin = currentUser?.role === 'admin' || currentUser?.role === 'superadmin';
  const [supplyPermissions, setSupplyPermissions] = useState<SupplyPermissionsMap>(DEFAULT_SUPPLY_ROLE_PERMISSIONS);

  const perms = useMemo(
    () => resolveSupplyPermissionsForUser(currentUser, supplyPermissions),
    [currentUser, supplyPermissions]
  );

  const canProcessOrder = isAdmin || perms.canProcessOrder;
  const canCreateItem = isAdmin || perms.canCreateItem;
  const canMakeOrder = isAdmin || perms.canMakeOrder;
  const canRequestOrder = isAdmin || perms.canRequestOrder;
  const canOpenOrderModal = canMakeOrder || canRequestOrder;
  const canReviewPrice = isAdmin || canProcessOrder || canCreateItem || String(currentUser?.role || '').toLowerCase() === 'cso';

  // Navigation sub-tab: 'orders' | 'stock' | 'report' | 'catalog'
  const [viewTab, setViewTab] = useState<'orders' | 'stock' | 'report' | 'catalog'>('orders');

  // Orders data state
  const [orders, setOrders] = useState<SupplyOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Dynamic Catalog state (Configured by Admin)
  const [catalog, setCatalog] = useState<CatalogSupplyItem[]>(DEFAULT_SUPPLY_CATALOG);
  const [loadingCatalog, setLoadingCatalog] = useState(false);

  // Vendors & Branch Stock state
  const [vendors, setVendors] = useState<SupplyVendor[]>([]);
  const [branchStock, setBranchStock] = useState<BranchSupplyStockEntry[]>([]);
  const [allBranchesStock, setAllBranchesStock] = useState<BranchSupplyStockEntry[]>([]);
  const [stockMovements, setStockMovements] = useState<BranchSupplyMovement[]>([]);
  const [loadingStock, setLoadingStock] = useState(false);
  const [stockBranchId, setStockBranchId] = useState<string>(
    currentUser?.branchId || (shops[0]?.id || 'ONLINE')
  );
  const [stockCategoryFilter, setStockCategoryFilter] = useState<string>('all');
  const [stockSearchQuery, setStockSearchQuery] = useState<string>('');
  const [stockStatusFilter, setStockStatusFilter] = useState<'all' | 'low' | 'out'>('all');

  // Report Filter States
  const [reportPeriod, setReportPeriod] = useState<'this_month' | '30days' | '7days' | 'all' | 'specific_month'>('this_month');
  const [selectedReportMonthKey, setSelectedReportMonthKey] = useState<string>(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });
  const [reportBranchFilter, setReportBranchFilter] = useState<string>('all');
  const [reportCategoryFilter, setReportCategoryFilter] = useState<string>('all');

  // Monthly Storefront Stock Records Archive & Bulk Stock Sheet Modal State
  const [monthlyRecords, setMonthlyRecords] = useState<MonthlyBranchSupplyRecord[]>([]);
  const [viewingMonthlyRecord, setViewingMonthlyRecord] = useState<MonthlyBranchSupplyRecord | null>(null);
  const [isMonthlyStockSheetOpen, setIsMonthlyStockSheetOpen] = useState(false);
  const [stockSheetMonthKey, setStockSheetMonthKey] = useState<string>(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });
  const [stockSheetCategory, setStockSheetCategory] = useState<string>('all');
  const [stockSheetSearch, setStockSheetSearch] = useState<string>('');
  const [stockSheetEntries, setStockSheetEntries] = useState<
    Record<string, { closingStockQty: number; minStock: number; topUpQty: number }>
  >({});
  const [stockSheetCreateOrder, setStockSheetCreateOrder] = useState<boolean>(true);
  const [stockSheetPriority, setStockSheetPriority] = useState<SupplyOrderPriority>('normal');
  const [stockSheetNeededBy, setStockSheetNeededBy] = useState<string>('');
  const [stockSheetNotes, setStockSheetNotes] = useState<string>('');
  const [savingStockSheet, setSavingStockSheet] = useState<boolean>(false);

  // Stock Adjust Modal state
  const [adjustingStockItem, setAdjustingStockItem] = useState<{
    catalogItem: CatalogSupplyItem;
    quantity: number;
    minStock: number;
    note: string;
  } | null>(null);
  const [savingStock, setSavingStock] = useState(false);

  // 6-Month Price Review Modal state
  const [isPriceReviewModalOpen, setIsPriceReviewModalOpen] = useState(false);
  const [priceDraftMap, setPriceDraftMap] = useState<Record<string, number>>({});
  const [reviewingItemId, setReviewingItemId] = useState<string | null>(null);
  const [sendingReminderTask, setSendingReminderTask] = useState(false);

  // Catalog Management filters & edit states
  const [catalogFilterCategory, setCatalogFilterCategory] = useState<string>('all');
  const [catalogFilterSearch, setCatalogFilterSearch] = useState<string>('');
  const [catalogFilterAvailability, setCatalogFilterAvailability] = useState<'all' | 'available' | 'disabled'>('all');
  const [isEditItemModalOpen, setIsEditItemModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<Partial<CatalogSupplyItem> | null>(null);
  const [savingItem, setSavingItem] = useState(false);

  // Order List Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [branchFilter, setBranchFilter] = useState<string>('all');
  const [priorityFilter, setPriorityFilter] = useState<string>('all');

  // Modals for Orders
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [selectedOrderForView, setSelectedOrderForView] = useState<SupplyOrder | null>(null);
  const [selectedOrderForPrint, setSelectedOrderForPrint] = useState<SupplyOrder | null>(null);

  // Create Order Form State
  const [orderBranchId, setOrderBranchId] = useState<string>(currentUser?.branchId || (shops[0]?.id || 'ONLINE'));
  const [orderPriority, setOrderPriority] = useState<SupplyOrderPriority>('normal');
  const [neededByDate, setNeededByDate] = useState<string>('');
  const [orderNotes, setOrderNotes] = useState('');
  const [selectedItems, setSelectedItems] = useState<SupplyOrderItem[]>([]);
  const [submittingOrder, setSubmittingOrder] = useState(false);

  // Catalog Picker State inside Order Form Modal
  const [catalogCategory, setCatalogCategory] = useState<string>('all');
  const [catalogSearch, setCatalogSearch] = useState('');

  // Custom Item Inputs inside Order Form
  const [isAddingCustom, setIsAddingCustom] = useState(false);
  const [customName, setCustomName] = useState('');
  const [customQty, setCustomQty] = useState(1);
  const [customUnit, setCustomUnit] = useState('Bottle');
  const [customPrice, setCustomPrice] = useState<number>(0);
  const [customCategory, setCustomCategory] = useState<SupplyItemCategory>('chemical');
  const [customNotes, setCustomNotes] = useState('');
  const [customImageUrl, setCustomImageUrl] = useState('');
  const [uploadingCustomImg, setUploadingCustomImg] = useState(false);

  // Admin Processing Edit State in View Modal
  const [editStatus, setEditStatus] = useState<SupplyOrderStatus>('pending');
  const [editAdminNotes, setEditAdminNotes] = useState('');
  const [editVendorName, setEditVendorName] = useState('');
  const [editVendorPoNumber, setEditVendorPoNumber] = useState('');
  const [editTrackingNumber, setEditTrackingNumber] = useState('');
  const [editEstDeliveryDate, setEditEstDeliveryDate] = useState('');
  const [savingAdminProcessing, setSavingAdminProcessing] = useState(false);

  // 1. Receive & Verify Delivery Modal State
  const [receivingOrder, setReceivingOrder] = useState<SupplyOrder | null>(null);
  const [receiveDraftItems, setReceiveDraftItems] = useState<
    Record<string, { receivedQuantity: number; actualUnitPrice: number; receiveNote: string }>
  >({});
  const [receiveDeliveryNoteNo, setReceiveDeliveryNoteNo] = useState('');
  const [receiveNotes, setReceiveNotes] = useState('');
  const [receiveReceiptUrls, setReceiveReceiptUrls] = useState<string[]>([]);
  const [uploadingReceiveReceipt, setUploadingReceiveReceipt] = useState(false);
  const [savingReceiveOrder, setSavingReceiveOrder] = useState(false);

  // 2. Telegram PO Sending State
  const [sendingTelegramOrderId, setSendingTelegramOrderId] = useState<string | null>(null);

  // 3. Record to Petty Cash Modal State
  const [pettyCashOrder, setPettyCashOrder] = useState<SupplyOrder | null>(null);
  const [pcAmount, setPcAmount] = useState('');
  const [pcHolderId, setPcHolderId] = useState('');
  const [pcHolderName, setPcHolderName] = useState('');
  const [pcCategory, setPcCategory] = useState('Laundry Chemicals & Supplies (น้ำยาซักรีดและอุปกรณ์สาขา)');
  const [pcVendorName, setPcVendorName] = useState('');
  const [pcInvoiceNo, setPcInvoiceNo] = useState('');
  const [pcPaymentMethod, setPcPaymentMethod] = useState('Cash');
  const [pcDescription, setPcDescription] = useState('');
  const [pcReceiptUrls, setPcReceiptUrls] = useState<string[]>([]);
  const [uploadingPcReceipt, setUploadingPcReceipt] = useState(false);
  const [savingPettyCash, setSavingPettyCash] = useState(false);
  const [staffHolders, setStaffHolders] = useState<any[]>([]);

  // Enlarged Image Lightbox State
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);

  // 1. Load Orders
  const loadOrders = async (silent = false) => {
    try {
      if (!silent) setLoading(true);
      else setRefreshing(true);
      const effectiveBranch = canProcessOrder ? branchFilter : (currentUser?.branchId || undefined);
      const res = await getSupplyOrdersAction(effectiveBranch);
      if (res.success && res.orders) {
        setOrders(res.orders);
      } else {
        if (!silent) toast.error(res.error || 'Failed to load supply orders');
      }
    } catch (e: any) {
      if (!silent) toast.error('Error loading supply orders: ' + e.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  // Open Create Order Modal with Outlet & Permission Check
  const handleOpenCreateModal = (defaultCustomMode = false) => {
    if (!canOpenOrderModal) {
      toast.error('Your role does not have permission to Make Order or Request Order.');
      return;
    }
    if (!isAdmin && !canProcessOrder && !currentUser?.branchId) {
      toast.error('Your staff account is not assigned to an outlet. You can only place orders for your assigned outlet.');
      return;
    }
    if (!isAdmin && !canProcessOrder && currentUser?.branchId) {
      setOrderBranchId(currentUser.branchId);
    }
    if (defaultCustomMode || (!canMakeOrder && canRequestOrder)) {
      setIsAddingCustom(true);
    } else {
      setIsAddingCustom(false);
    }
    setIsCreateOpen(true);
  };

  // 2. Load Catalog, Permissions, Vendors & Stock
  const loadCatalog = async () => {
    try {
      setLoadingCatalog(true);
      const [catRes, permRes, vndRes] = await Promise.all([
        getSupplyCatalogAction(),
        getSupplyPermissionsAction(),
        getSupplyVendorsAction(),
      ]);
      if (catRes.success && catRes.items) {
        setCatalog(catRes.items);
      }
      if (vndRes.success && vndRes.vendors) {
        setVendors(vndRes.vendors);
      }
      if (permRes.success && permRes.permissions) {
        setSupplyPermissions(permRes.permissions);
        const resolved = resolveSupplyPermissionsForUser(currentUser, permRes.permissions);
        if (!isAdmin && resolved.canCreateItem && !resolved.canProcessOrder && !resolved.canMakeOrder && !resolved.canRequestOrder) {
          setViewTab('catalog');
        }
      }
    } catch (e: any) {
      console.error('Error loading catalog:', e);
    } finally {
      setLoadingCatalog(false);
    }
  };

  const loadBranchStock = async (targetBranch?: string) => {
    try {
      setLoadingStock(true);
      const bId = !isAdmin && !canProcessOrder && currentUser?.branchId
        ? currentUser.branchId
        : (targetBranch || stockBranchId || 'ONLINE');
      const [res, allRes, movRes, monRes] = await Promise.all([
        getBranchSupplyStockAction(bId),
        getBranchSupplyStockAction('all'),
        getBranchSupplyMovementsAction('all'),
        getMonthlySupplyRecordsAction('all'),
      ]);
      if (res.success && res.stock) {
        setBranchStock(res.stock);
      }
      if (allRes.success && allRes.stock) {
        setAllBranchesStock(allRes.stock);
      }
      if (movRes.success && movRes.movements) {
        setStockMovements(movRes.movements);
      }
      if (monRes?.success && Array.isArray(monRes.records)) {
        setMonthlyRecords(monRes.records);
      }
    } catch (e: any) {
      console.error('Error loading branch stock:', e);
    } finally {
      setLoadingStock(false);
    }
  };

  useEffect(() => {
    loadOrders();
    loadCatalog();
    getUsers()
      .then((res: any) => {
        if (Array.isArray(res)) setStaffHolders(res);
        else if (res?.success && Array.isArray(res.data)) setStaffHolders(res.data);
      })
      .catch(() => {});
  }, [branchFilter]);

  useEffect(() => {
    loadBranchStock(stockBranchId);
  }, [stockBranchId, currentUser?.branchId]);

  // Sync Branch ID when shops or user change
  useEffect(() => {
    if (currentUser?.branchId) {
      setOrderBranchId(currentUser.branchId);
      setStockBranchId(currentUser.branchId);
    } else if (shops.length > 0 && !orderBranchId) {
      setOrderBranchId(shops[0].id);
      setStockBranchId(shops[0].id);
    }
  }, [currentUser, shops]);

  // Sync Admin processing inputs when viewing an order
  useEffect(() => {
    if (selectedOrderForView) {
      setEditStatus(selectedOrderForView.status);
      setEditAdminNotes(selectedOrderForView.adminNotes || '');
      setEditVendorName(selectedOrderForView.vendorName || '');
      setEditVendorPoNumber(selectedOrderForView.vendorPoNumber || '');
      setEditTrackingNumber(selectedOrderForView.trackingNumber || '');
      setEditEstDeliveryDate(selectedOrderForView.estimatedDeliveryDate || '');
    }
  }, [selectedOrderForView]);

  // Filtered Catalog for Order Creation Form (ONLY items marked as AVAILABLE)
  const filteredOrderFormCatalog = useMemo(() => {
    return catalog.filter((item) => {
      // Must be available for branch ordering
      if (item.available === false) return false;

      const matchCat = catalogCategory === 'all' || item.category === catalogCategory;
      const matchSearch =
        !catalogSearch.trim() ||
        item.name.toLowerCase().includes(catalogSearch.toLowerCase()) ||
        item.nameTh?.toLowerCase().includes(catalogSearch.toLowerCase());
      return matchCat && matchSearch;
    });
  }, [catalog, catalogCategory, catalogSearch]);

  // Filtered Catalog for Admin Management View
  const filteredCatalogAdmin = useMemo(() => {
    return catalog.filter((item) => {
      const matchCat = catalogFilterCategory === 'all' || item.category === catalogFilterCategory;
      const matchSearch =
        !catalogFilterSearch.trim() ||
        item.name.toLowerCase().includes(catalogFilterSearch.toLowerCase()) ||
        item.nameTh?.toLowerCase().includes(catalogFilterSearch.toLowerCase()) ||
        item.vendor?.toLowerCase().includes(catalogFilterSearch.toLowerCase());

      const matchAvail =
        catalogFilterAvailability === 'all' ||
        (catalogFilterAvailability === 'available' && item.available !== false) ||
        (catalogFilterAvailability === 'disabled' && item.available === false);

      return matchCat && matchSearch && matchAvail;
    });
  }, [catalog, catalogFilterCategory, catalogFilterSearch, catalogFilterAvailability]);

  // Filtered Orders List
  const filteredOrders = useMemo(() => {
    return orders.filter((o) => {
      const matchQuery =
        !searchQuery.trim() ||
        o.orderNumber.toLowerCase().includes(searchQuery.toLowerCase()) ||
        o.requesterName.toLowerCase().includes(searchQuery.toLowerCase()) ||
        o.branchName.toLowerCase().includes(searchQuery.toLowerCase()) ||
        o.items.some((it) => it.name.toLowerCase().includes(searchQuery.toLowerCase()));

      const matchStatus = statusFilter === 'all' || o.status === statusFilter;
      const matchPriority = priorityFilter === 'all' || o.priority === priorityFilter;

      return matchQuery && matchStatus && matchPriority;
    });
  }, [orders, searchQuery, statusFilter, priorityFilter]);

  // Orders KPI Stats
  const stats = useMemo(() => {
    const total = orders.length;
    const pending = orders.filter((o) => o.status === 'pending').length;
    const processing = orders.filter((o) => o.status === 'processing' || o.status === 'approved').length;
    const dispatched = orders.filter((o) => o.status === 'dispatched').length;
    const completed = orders.filter((o) => o.status === 'completed').length;
    const totalEstimatedCost = orders
      .filter((o) => o.status !== 'cancelled')
      .reduce((sum, o) => sum + (o.totalEstimatedCost || 0), 0);

    return { total, pending, processing, dispatched, completed, totalEstimatedCost };
  }, [orders]);

  // Catalog KPI Stats
  const catalogStats = useMemo(() => {
    const total = catalog.length;
    const available = catalog.filter((i) => i.available !== false).length;
    const disabled = catalog.filter((i) => i.available === false).length;
    const popular = catalog.filter((i) => i.popular).length;
    return { total, available, disabled, popular };
  }, [catalog]);

  // 6-Month Price Review Summary
  const priceReviewSummary = useMemo(() => {
    const itemsWithStatus = catalog.map((item) => ({
      item,
      review: getSupplyItemPriceReviewStatus(item),
    }));
    const overdueItems = itemsWithStatus.filter((x) => x.review.isDue);
    const dueSoonItems = itemsWithStatus.filter((x) => x.review.isDueSoon);
    return {
      all: itemsWithStatus,
      overdueItems,
      dueSoonItems,
      actionRequiredItems: [...overdueItems, ...dueSoonItems],
    };
  }, [catalog]);

  // Branch Stock Merged with Catalog
  const effectiveStockBranchId = !isAdmin && !canProcessOrder && currentUser?.branchId
    ? currentUser.branchId
    : stockBranchId;

  const branchStockViewList = useMemo(() => {
    const availableItems = catalog.filter((i) => i.available !== false);
    return availableItems
      .map((item, idx) => {
        const found = branchStock.find(
          (s) => s.branchId === effectiveStockBranchId && s.catalogItemId === item.id
        );
        // Realistic initial stock fallback if branch hasn't set stock yet
        const defaultInitialQty = item.popular ? (idx % 3 === 0 ? 1 : 5) : 3;
        const quantity = found ? Number(found.quantity) : defaultInitialQty;
        const minStock = found ? Number(found.minStock ?? 2) : 2;
        const isOut = quantity <= 0;
        const isLow = !isOut && quantity <= minStock;
        return {
          catalogItem: item,
          quantity,
          minStock,
          isOut,
          isLow,
          updatedAt: found?.updatedAt,
          updatedBy: found?.updatedBy,
          lastNote: found?.lastNote,
        };
      })
      .filter((row) => {
        const matchCat =
          stockCategoryFilter === 'all' || row.catalogItem.category === stockCategoryFilter;
        const q = stockSearchQuery.trim().toLowerCase();
        const matchSearch =
          !q ||
          row.catalogItem.name.toLowerCase().includes(q) ||
          row.catalogItem.nameTh?.toLowerCase().includes(q);
        const matchStatus =
          stockStatusFilter === 'all' ||
          (stockStatusFilter === 'low' && (row.isLow || row.isOut)) ||
          (stockStatusFilter === 'out' && row.isOut);
        return matchCat && matchSearch && matchStatus;
      });
  }, [
    catalog,
    branchStock,
    effectiveStockBranchId,
    stockCategoryFilter,
    stockSearchQuery,
    stockStatusFilter,
  ]);

  const stockStats = useMemo(() => {
    const availableItems = catalog.filter((i) => i.available !== false);
    let normal = 0;
    let low = 0;
    let out = 0;
    availableItems.forEach((item, idx) => {
      const found = branchStock.find(
        (s) => s.branchId === effectiveStockBranchId && s.catalogItemId === item.id
      );
      const defaultInitialQty = item.popular ? (idx % 3 === 0 ? 1 : 5) : 3;
      const qty = found ? Number(found.quantity) : defaultInitialQty;
      const min = found ? Number(found.minStock ?? 2) : 2;
      if (qty <= 0) out++;
      else if (qty <= min) low++;
      else normal++;
    });
    return { total: availableItems.length, normal, low, out };
  }, [catalog, branchStock, effectiveStockBranchId]);

  // --- BRANCH ORDER & USAGE REPORT ANALYTICS (WITH MONTHLY CHEMICAL SPEND & HISTORICAL ARCHIVE) ---
  const reportAnalytics = useMemo(() => {
    const now = new Date();
    const CHEMICAL_CATS = new Set(['chemical', 'spotting', 'dry_clean', 'cleaning']);

    let startMs = 0;
    let endMs = Number.MAX_SAFE_INTEGER;
    if (reportPeriod === '7days') {
      startMs = now.getTime() - 7 * 24 * 60 * 60 * 1000;
    } else if (reportPeriod === '30days') {
      startMs = now.getTime() - 30 * 24 * 60 * 60 * 1000;
    } else if (reportPeriod === 'this_month') {
      startMs = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0).getTime();
    } else if (reportPeriod === 'specific_month' && selectedReportMonthKey) {
      const [yStr, mStr] = selectedReportMonthKey.split('-');
      const y = Number(yStr) || now.getFullYear();
      const m = Number(mStr) || now.getMonth() + 1;
      startMs = new Date(y, m - 1, 1, 0, 0, 0, 0).getTime();
      endMs = new Date(y, m, 0, 23, 59, 59, 999).getTime();
    }

    const effectiveReportBranch =
      !isAdmin && !canProcessOrder && currentUser?.branchId
        ? currentUser.branchId
        : reportBranchFilter;

    // Build list of branches to evaluate
    const branchList: { id: string; name: string }[] = [
      ...shops.map((s) => ({ id: s.id, name: s.name })),
      { id: 'ONLINE', name: 'Online Central Dispatch' },
    ];
    orders.forEach((o) => {
      if (o.branchId && !branchList.some((b) => b.id === o.branchId)) {
        branchList.push({ id: o.branchId, name: o.branchName || o.branchId });
      }
    });

    const targetBranches =
      effectiveReportBranch === 'all'
        ? branchList
        : branchList.filter((b) => b.id === effectiveReportBranch);

    // Filter Orders in Period
    const periodOrders = orders.filter((o) => {
      if (o.status === 'cancelled') return false;
      if (effectiveReportBranch !== 'all' && o.branchId !== effectiveReportBranch) return false;
      const t = new Date(o.createdAt).getTime();
      return t >= startMs && t <= endMs;
    });

    // Filter Movements in Period
    const periodMovements = stockMovements.filter((m) => {
      if (effectiveReportBranch !== 'all' && m.branchId !== effectiveReportBranch) return false;
      if (reportCategoryFilter !== 'all' && m.category !== reportCategoryFilter) return false;
      const t = new Date(m.createdAt).getTime();
      return t >= startMs && t <= endMs;
    });

    // 1. Branch-by-Branch Comparison Rows
    const branchRows = targetBranches.map((b) => {
      const bOrders = periodOrders.filter((o) => o.branchId === b.id);
      let orderedQty = 0;
      let orderedCost = 0;
      let receivedQty = 0;
      let receivedCost = 0;
      let orderedChemicalCost = 0;

      bOrders.forEach((o) => {
        (o.items || []).forEach((it) => {
          if (reportCategoryFilter !== 'all' && it.category !== reportCategoryFilter) return;
          const q = Number(it.quantity) || 0;
          const p = Number(it.actualUnitPrice ?? it.estimatedPrice) || 0;
          orderedQty += q;
          orderedCost += q * p;
          if (CHEMICAL_CATS.has(it.category || 'chemical')) {
            orderedChemicalCost += q * p;
          }
          if (o.status === 'completed') {
            const rq = it.receivedQuantity !== undefined ? Number(it.receivedQuantity) : q;
            const rp = it.actualUnitPrice !== undefined ? Number(it.actualUnitPrice) : p;
            receivedQty += rq;
            receivedCost += rq * rp;
          }
        });
      });

      const bMovements = periodMovements.filter((m) => m.branchId === b.id);
      let usedQty = 0;
      let usedCost = 0;
      let usedChemicalCost = 0;
      let manualAddedQty = 0;

      bMovements.forEach((m) => {
        if (m.deltaQty < 0) {
          const absQ = Math.abs(m.deltaQty);
          const costImpact = m.estimatedCostImpact || absQ * (m.unitPrice || 0);
          usedQty += absQ;
          usedCost += costImpact;
          if (CHEMICAL_CATS.has(m.category || 'chemical')) {
            usedChemicalCost += costImpact;
          }
        } else if (m.type === 'manual_add' && m.deltaQty > 0) {
          manualAddedQty += m.deltaQty;
        }
      });

      // Current Stock for this branch
      const availItems = catalog.filter(
        (i) =>
          i.available !== false &&
          (reportCategoryFilter === 'all' || i.category === reportCategoryFilter)
      );
      let currentStockQty = 0;
      let currentStockValue = 0;
      let lowStockCount = 0;

      availItems.forEach((item, idx) => {
        const st = allBranchesStock.find(
          (s) => s.branchId === b.id && s.catalogItemId === item.id
        );
        const defaultInitialQty = item.popular ? (idx % 3 === 0 ? 1 : 5) : 3;
        const qty = st ? Number(st.quantity) : defaultInitialQty;
        const min = st ? Number(st.minStock ?? 2) : 2;
        currentStockQty += qty;
        currentStockValue += qty * (item.estimatedPrice || 0);
        if (qty <= min) lowStockCount++;
      });

      // Laundry Jobs volume in period for this branch (to compute Chemical Cost per Job)
      const branchJobs = (jobs || []).filter((j: any) => {
        if (j.status === 'cancelled') return false;
        const jbId = j.branchId || 'ONLINE';
        if (jbId !== b.id) return false;
        const jt = new Date(j.createdAt || j.scheduledAt || Date.now()).getTime();
        return jt >= startMs && jt <= endMs;
      });
      const laundryJobsCount = branchJobs.length;
      const effectiveSupplySpend = usedCost > 0 ? usedCost : orderedCost;
      const effectiveChemicalSpend = usedChemicalCost > 0 ? usedChemicalCost : orderedChemicalCost;
      const costPerLaundryJob =
        laundryJobsCount > 0 ? Math.round((effectiveSupplySpend / laundryJobsCount) * 10) / 10 : 0;

      return {
        branchId: b.id,
        branchName: b.name,
        ordersCount: bOrders.length,
        orderedQty,
        orderedCost,
        receivedQty: receivedQty + manualAddedQty,
        receivedCost,
        usedQty,
        usedCost,
        effectiveSupplySpend,
        effectiveChemicalSpend,
        currentStockQty,
        currentStockValue,
        lowStockCount,
        laundryJobsCount,
        costPerLaundryJob,
      };
    });

    // 2. Item-by-Item Consumption Breakdown
    const availCatalog = catalog.filter(
      (i) =>
        reportCategoryFilter === 'all' || i.category === reportCategoryFilter
    );

    const itemRows = availCatalog
      .map((item) => {
        let orderedQty = 0;
        let orderedCost = 0;
        let receivedQty = 0;

        periodOrders.forEach((o) => {
          (o.items || []).forEach((it) => {
            if (it.catalogItemId === item.id || it.name === item.name) {
              const q = Number(it.quantity) || 0;
              const p = Number(it.actualUnitPrice ?? it.estimatedPrice ?? item.estimatedPrice) || 0;
              orderedQty += q;
              orderedCost += q * p;
              if (o.status === 'completed') {
                receivedQty += it.receivedQuantity !== undefined ? Number(it.receivedQuantity) : q;
              }
            }
          });
        });

        let usedQty = 0;
        let usedCost = 0;
        periodMovements.forEach((m) => {
          if (
            (m.catalogItemId === item.id || m.itemName === item.name) &&
            m.deltaQty < 0
          ) {
            const absQ = Math.abs(m.deltaQty);
            usedQty += absQ;
            usedCost += m.estimatedCostImpact || absQ * (item.estimatedPrice || 0);
          }
        });

        return {
          item,
          orderedQty,
          orderedCost,
          receivedQty,
          usedQty,
          usedCost,
        };
      })
      .filter((r) => r.orderedQty > 0 || r.usedQty > 0 || r.item.popular)
      .sort((a, b) => b.usedCost + b.orderedCost - (a.usedCost + a.orderedCost));

    // 3. Month-by-Month Historical Consumption & Chemical Spending Trend (for all branch-filtered history)
    const monthKeySet = new Set<string>();
    for (let i = 0; i < 6; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      monthKeySet.add(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
    }
    orders.forEach((o) => {
      if (o.status === 'cancelled') return;
      if (effectiveReportBranch !== 'all' && o.branchId !== effectiveReportBranch) return;
      const d = new Date(o.createdAt);
      if (!isNaN(d.getTime())) {
        monthKeySet.add(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
      }
    });
    stockMovements.forEach((m) => {
      if (effectiveReportBranch !== 'all' && m.branchId !== effectiveReportBranch) return;
      const d = new Date(m.createdAt);
      if (!isNaN(d.getTime())) {
        monthKeySet.add(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
      }
    });
    monthlyRecords.forEach((r) => {
      if (effectiveReportBranch !== 'all' && r.branchId !== effectiveReportBranch) return;
      if (r.monthKey) monthKeySet.add(r.monthKey);
    });

    const sortedMonthKeys = Array.from(monthKeySet).sort((a, b) => b.localeCompare(a));

    const monthlyTrendRows = sortedMonthKeys.map((mKey) => {
      const [yStr, mStr] = mKey.split('-');
      const y = Number(yStr);
      const m = Number(mStr);
      const mStart = new Date(y, m - 1, 1, 0, 0, 0, 0).getTime();
      const mEnd = new Date(y, m, 0, 23, 59, 59, 999).getTime();
      const monthLabel = new Date(y, m - 1, 1).toLocaleDateString('en-US', {
        month: 'short',
        year: 'numeric',
      });

      const mOrders = orders.filter((o) => {
        if (o.status === 'cancelled') return false;
        if (effectiveReportBranch !== 'all' && o.branchId !== effectiveReportBranch) return false;
        const t = new Date(o.createdAt).getTime();
        return t >= mStart && t <= mEnd;
      });

      const mMovs = stockMovements.filter((mov) => {
        if (effectiveReportBranch !== 'all' && mov.branchId !== effectiveReportBranch) return false;
        const t = new Date(mov.createdAt).getTime();
        return t >= mStart && t <= mEnd;
      });

      let orderedChemCost = 0;
      let orderedNonChemCost = 0;
      let orderedChemUnits = 0;
      let orderedNonChemUnits = 0;

      mOrders.forEach((o) => {
        (o.items || []).forEach((it) => {
          const q = Number(it.receivedQuantity ?? it.quantity) || 0;
          const p = Number(it.actualUnitPrice ?? it.estimatedPrice) || 0;
          const cost = q * p;
          if (CHEMICAL_CATS.has(it.category || 'chemical')) {
            orderedChemCost += cost;
            orderedChemUnits += q;
          } else {
            orderedNonChemCost += cost;
            orderedNonChemUnits += q;
          }
        });
      });

      let usedChemCost = 0;
      let usedNonChemCost = 0;
      let usedChemUnits = 0;
      let usedNonChemUnits = 0;

      mMovs.forEach((mov) => {
        if (mov.deltaQty < 0) {
          const absQ = Math.abs(mov.deltaQty);
          const cost = mov.estimatedCostImpact || absQ * (mov.unitPrice || 0);
          if (CHEMICAL_CATS.has(mov.category || 'chemical')) {
            usedChemCost += cost;
            usedChemUnits += absQ;
          } else {
            usedNonChemCost += cost;
            usedNonChemUnits += absQ;
          }
        }
      });

      // Use actual stock usage when recorded, falling back to top-up ordered spend for that month
      const chemicalSpend = usedChemCost > 0 ? usedChemCost : orderedChemCost;
      const nonChemicalSpend = usedNonChemCost > 0 ? usedNonChemCost : orderedNonChemCost;
      const totalSpend = chemicalSpend + nonChemicalSpend;
      const chemicalUnits = usedChemUnits > 0 ? usedChemUnits : orderedChemUnits;
      const nonChemicalUnits = usedNonChemUnits > 0 ? usedNonChemUnits : orderedNonChemUnits;

      const mJobs = (jobs || []).filter((j: any) => {
        if (j.status === 'cancelled') return false;
        if (effectiveReportBranch !== 'all' && (j.branchId || 'ONLINE') !== effectiveReportBranch) {
          return false;
        }
        const jt = new Date(j.createdAt || j.scheduledAt || 0).getTime();
        return jt >= mStart && jt <= mEnd;
      });

      const storedSnapshots = monthlyRecords.filter(
        (r) =>
          r.monthKey === mKey &&
          (effectiveReportBranch === 'all' || r.branchId === effectiveReportBranch)
      );

      return {
        monthKey: mKey,
        monthLabel,
        ordersCount: mOrders.length,
        chemicalSpend,
        nonChemicalSpend,
        totalSpend,
        chemicalUnits,
        nonChemicalUnits,
        orderedChemCost,
        orderedNonChemCost,
        usedChemCost,
        usedNonChemCost,
        laundryJobsCount: mJobs.length,
        chemicalCostPerJob:
          mJobs.length > 0 ? Math.round((chemicalSpend / mJobs.length) * 10) / 10 : 0,
        storedSnapshotsCount: storedSnapshots.length,
        hasActivity: totalSpend > 0 || mOrders.length > 0 || storedSnapshots.length > 0,
      };
    });

    const activeMonths = monthlyTrendRows.filter((m) => m.totalSpend > 0 || m.ordersCount > 0);
    const activeMonthsCount = Math.max(1, activeMonths.length);
    const sumMonthlyChem = activeMonths.reduce((s, m) => s + m.chemicalSpend, 0);
    const sumMonthlyNonChem = activeMonths.reduce((s, m) => s + m.nonChemicalSpend, 0);
    const sumMonthlyTotal = sumMonthlyChem + sumMonthlyNonChem;

    const avgMonthlyChemicalSpend = Math.round(sumMonthlyChem / activeMonthsCount);
    const avgMonthlyNonChemicalSpend = Math.round(sumMonthlyNonChem / activeMonthsCount);
    const avgMonthlyTotalSpend = Math.round(sumMonthlyTotal / activeMonthsCount);
    const chemicalSharePct =
      sumMonthlyTotal > 0 ? Math.round((sumMonthlyChem / sumMonthlyTotal) * 1000) / 10 : 0;

    // 4. Category-by-Category Consumption & Monthly Average Spend Breakdown
    const categoryBreakdownRows = (Object.keys(SUPPLY_CATEGORY_LABELS) as SupplyItemCategory[]).map(
      (catKey) => {
        const cfg = SUPPLY_CATEGORY_LABELS[catKey];
        const isChemicalGroup = CHEMICAL_CATS.has(catKey);
        let orderedQty = 0;
        let orderedCost = 0;
        let usedQty = 0;
        let usedCost = 0;

        periodOrders.forEach((o) => {
          (o.items || []).forEach((it) => {
            if ((it.category || 'chemical') === catKey) {
              const q = Number(it.receivedQuantity ?? it.quantity) || 0;
              const p = Number(it.actualUnitPrice ?? it.estimatedPrice) || 0;
              orderedQty += q;
              orderedCost += q * p;
            }
          });
        });

        periodMovements.forEach((mov) => {
          if ((mov.category || 'chemical') === catKey && mov.deltaQty < 0) {
            const absQ = Math.abs(mov.deltaQty);
            usedQty += absQ;
            usedCost += mov.estimatedCostImpact || absQ * (mov.unitPrice || 0);
          }
        });

        const effectiveSpend = usedCost > 0 ? usedCost : orderedCost;
        const effectiveUnits = usedQty > 0 ? usedQty : orderedQty;

        return {
          category: catKey,
          labelEn: cfg.en,
          labelTh: cfg.th,
          icon: cfg.icon,
          isChemicalGroup,
          orderedQty,
          orderedCost,
          usedQty,
          usedCost,
          effectiveSpend,
          effectiveUnits,
          avgMonthlySpend: Math.round(effectiveSpend / activeMonthsCount),
        };
      }
    );

    const totalCategorySpend = categoryBreakdownRows.reduce((s, r) => s + r.effectiveSpend, 0);
    const periodChemicalSpend = categoryBreakdownRows
      .filter((r) => r.isChemicalGroup)
      .reduce((s, r) => s + r.effectiveSpend, 0);
    const periodNonChemicalSpend = categoryBreakdownRows
      .filter((r) => !r.isChemicalGroup)
      .reduce((s, r) => s + r.effectiveSpend, 0);

    const totals = branchRows.reduce(
      (acc, r) => ({
        ordersCount: acc.ordersCount + r.ordersCount,
        orderedQty: acc.orderedQty + r.orderedQty,
        orderedCost: acc.orderedCost + r.orderedCost,
        receivedQty: acc.receivedQty + r.receivedQty,
        usedQty: acc.usedQty + r.usedQty,
        usedCost: acc.usedCost + r.usedCost,
        currentStockQty: acc.currentStockQty + r.currentStockQty,
        currentStockValue: acc.currentStockValue + r.currentStockValue,
        laundryJobsCount: acc.laundryJobsCount + (r.laundryJobsCount || 0),
      }),
      {
        ordersCount: 0,
        orderedQty: 0,
        orderedCost: 0,
        receivedQty: 0,
        usedQty: 0,
        usedCost: 0,
        currentStockQty: 0,
        currentStockValue: 0,
        laundryJobsCount: 0,
      }
    );

    const filteredMonthlyRecords = monthlyRecords.filter((r) => {
      if (effectiveReportBranch !== 'all' && r.branchId !== effectiveReportBranch) return false;
      if (reportPeriod === 'specific_month' && selectedReportMonthKey) {
        return r.monthKey === selectedReportMonthKey;
      }
      return true;
    });

    return {
      branchRows,
      itemRows,
      periodMovements,
      totals,
      monthlyTrendRows,
      sortedMonthKeys,
      activeMonthsCount,
      avgMonthlyChemicalSpend,
      avgMonthlyNonChemicalSpend,
      avgMonthlyTotalSpend,
      chemicalSharePct,
      categoryBreakdownRows,
      totalCategorySpend,
      periodChemicalSpend,
      periodNonChemicalSpend,
      filteredMonthlyRecords,
    };
  }, [
    orders,
    stockMovements,
    allBranchesStock,
    monthlyRecords,
    catalog,
    shops,
    jobs,
    reportPeriod,
    selectedReportMonthKey,
    reportBranchFilter,
    reportCategoryFilter,
    isAdmin,
    canProcessOrder,
    currentUser?.branchId,
  ]);

  const handleExportReportCsv = () => {
    const headers = [
      'Branch Name',
      'Orders Count',
      'Ordered Qty (Units)',
      'Ordered Cost (THB)',
      'Received Qty (Units)',
      'Actual Used Qty (Units)',
      'Actual Used Cost (THB)',
      'Current Stock Qty (Units)',
      'Current Stock Value (THB)',
      'Low Stock Items Count',
    ];
    const rows = reportAnalytics.branchRows.map((r) => [
      `"${r.branchName.replace(/"/g, '""')}"`,
      r.ordersCount,
      r.orderedQty,
      r.orderedCost,
      r.receivedQty,
      r.usedQty,
      r.usedCost,
      r.currentStockQty,
      r.currentStockValue,
      r.lowStockCount,
    ]);
    const csvContent =
      '\uFEFF' + [headers.join(','), ...rows.map((row) => row.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `branch_supplies_usage_report_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success('ดาวน์โหลดไฟล์ CSV รายงานการเบิกและใช้น้ำยาแยกตามสาขาเรียบร้อยแล้ว');
  };

  // --- BRANCH STOCK HANDLERS ---
  const handleQuickAdjustStock = async (
    item: CatalogSupplyItem,
    currentQty: number,
    minStock: number,
    delta: number
  ) => {
    const nextQty = Math.max(0, currentQty + delta);
    // Optimistic update
    setBranchStock((prev) => {
      const idx = prev.findIndex(
        (s) => s.branchId === effectiveStockBranchId && s.catalogItemId === item.id
      );
      const entry: BranchSupplyStockEntry = {
        branchId: effectiveStockBranchId,
        catalogItemId: item.id,
        quantity: nextQty,
        minStock,
        updatedAt: new Date().toISOString(),
        updatedBy: currentUser?.name || currentUser?.email || 'Staff',
        lastNote: delta > 0 ? `Quick +${delta}` : `Used ${delta}`,
      };
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = entry;
        return copy;
      }
      return [...prev, entry];
    });

    const branchObj = shops.find((s) => s.id === effectiveStockBranchId);
    const branchName = branchObj
      ? branchObj.name
      : effectiveStockBranchId === 'ONLINE'
      ? 'Online Central'
      : effectiveStockBranchId;

    try {
      const res = await updateBranchSupplyStockAction({
        branchId: effectiveStockBranchId,
        branchName,
        catalogItemId: item.id,
        quantity: nextQty,
        previousQty: currentQty,
        minStock,
        movementType: delta > 0 ? 'manual_add' : 'usage',
        note: delta > 0 ? `รับเข้าสต็อกเพิ่ม (+${delta})` : `ตัดสต็อกใช้งานประจำวัน (${delta})`,
      });
      if (res.success && res.stock) {
        setBranchStock(res.stock);
        setAllBranchesStock(res.stock);
        if ((res as any).movements) setStockMovements((res as any).movements);
        toast.success(
          `${item.nameTh || item.name}: คงเหลือ ${nextQty} ${item.defaultUnit}`
        );
      } else {
        toast.error(res.error || 'Failed to update stock');
        loadBranchStock(effectiveStockBranchId);
      }
    } catch (e: any) {
      toast.error('Error: ' + e.message);
      loadBranchStock(effectiveStockBranchId);
    }
  };

  const handleSaveStockModal = async () => {
    if (!adjustingStockItem) return;
    const branchObj = shops.find((s) => s.id === effectiveStockBranchId);
    const branchName = branchObj
      ? branchObj.name
      : effectiveStockBranchId === 'ONLINE'
      ? 'Online Central'
      : effectiveStockBranchId;
    const foundCurrent = branchStockViewList.find(
      (r) => r.catalogItem.id === adjustingStockItem.catalogItem.id
    );
    const prevQty = foundCurrent ? foundCurrent.quantity : 0;

    try {
      setSavingStock(true);
      const res = await updateBranchSupplyStockAction({
        branchId: effectiveStockBranchId,
        branchName,
        catalogItemId: adjustingStockItem.catalogItem.id,
        quantity: Math.max(0, Number(adjustingStockItem.quantity) || 0),
        previousQty: prevQty,
        minStock: Math.max(0, Number(adjustingStockItem.minStock) || 0),
        movementType: 'audit_adjust',
        note: adjustingStockItem.note || 'ปรับยอดจากการนับสต็อกสาขา',
      });
      if (res.success && res.stock) {
        setBranchStock(res.stock);
        setAllBranchesStock(res.stock);
        if ((res as any).movements) setStockMovements((res as any).movements);
        toast.success('บันทึกยอดสต็อกสาขาเรียบร้อยแล้ว');
        setAdjustingStockItem(null);
      } else {
        toast.error(res.error || 'Failed to save stock');
      }
    } catch (e: any) {
      toast.error('Error: ' + e.message);
    } finally {
      setSavingStock(false);
    }
  };

  const handleOrderAllLowStock = () => {
    if (!canOpenOrderModal) {
      toast.error('บทบาทของคุณไม่มีสิทธิ์สร้างใบสั่งซื้อ');
      return;
    }
    const lowRows = branchStockViewList.filter((r) => r.isLow || r.isOut);
    if (lowRows.length === 0) {
      toast.info('ไม่มีรายการสินค้าที่ใกล้หมดหรือสต็อกต่ำกว่าเกณฑ์ในขณะนี้');
      return;
    }
    const itemsToOrder: SupplyOrderItem[] = lowRows.map((r) => {
      const suggestedQty = Math.max(1, r.minStock - r.quantity + 2);
      return {
        id: `item_${Date.now()}_${r.catalogItem.id}`,
        catalogItemId: r.catalogItem.id,
        name: r.catalogItem.name,
        nameTh: r.catalogItem.nameTh,
        category: r.catalogItem.category,
        quantity: suggestedQty,
        currentStockOnHand: r.quantity,
        unit: r.catalogItem.defaultUnit,
        estimatedPrice: r.catalogItem.estimatedPrice,
      };
    });
    setOrderBranchId(effectiveStockBranchId);
    setSelectedItems(itemsToOrder);
    setOrderPriority(lowRows.some((r) => r.isOut) ? 'critical' : 'urgent');
    setOrderNotes('สั่งซื้อเติมสต็อกอัตโนมัติจากรายการที่ใกล้หมด (Low Stock Auto-Reorder)');
    setIsAddingCustom(false);
    setIsCreateOpen(true);
    toast.success(`เพิ่มรายการใกล้หมดจำนวน ${itemsToOrder.length} รายการเข้าตะกร้าสั่งซื้อแล้ว`);
  };

  // --- MONTHLY STOREFRONT STOCK COUNT & TOP-UP SHEET HANDLERS ---
  const handleOpenMonthlyStockSheet = () => {
    const availItems = catalog.filter((i) => i.available !== false);
    const initialMap: Record<
      string,
      { closingStockQty: number; minStock: number; topUpQty: number }
    > = {};
    availItems.forEach((item, idx) => {
      const found = branchStock.find(
        (s) => s.branchId === effectiveStockBranchId && s.catalogItemId === item.id
      );
      const defaultInitialQty = item.popular ? (idx % 3 === 0 ? 1 : 5) : 3;
      const qty = found ? Number(found.quantity) : defaultInitialQty;
      const min = found ? Number(found.minStock ?? 2) : 2;
      const suggestedTopUp = qty <= min ? Math.max(1, min - qty + 2) : 0;
      initialMap[item.id] = {
        closingStockQty: qty,
        minStock: min,
        topUpQty: suggestedTopUp,
      };
    });
    setStockSheetEntries(initialMap);
    const d = new Date();
    setStockSheetMonthKey(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
    setStockSheetCategory('all');
    setStockSheetSearch('');
    setStockSheetCreateOrder(true);
    setStockSheetNotes('');
    setIsMonthlyStockSheetOpen(true);
  };

  const handleAutoFillSuggestedTopUp = () => {
    setStockSheetEntries((prev) => {
      const next = { ...prev };
      Object.keys(next).forEach((itemId) => {
        const row = next[itemId];
        if (row.closingStockQty <= row.minStock) {
          next[itemId] = {
            ...row,
            topUpQty: Math.max(1, row.minStock - row.closingStockQty + 2),
          };
        }
      });
      return next;
    });
    toast.success('คำนวณจำนวนสั่งเติม (Top-Up Qty) สำหรับรายการที่สต็อกต่ำกว่าเกณฑ์ให้อัตโนมัติแล้ว');
  };

  const handleSaveMonthlyStockSheet = async () => {
    const branchObj = shops.find((s) => s.id === effectiveStockBranchId);
    const branchName = branchObj
      ? branchObj.name
      : effectiveStockBranchId === 'ONLINE'
      ? 'Online Central'
      : effectiveStockBranchId;

    const entriesArray = Object.entries(stockSheetEntries).map(([catalogItemId, val]) => ({
      catalogItemId,
      closingStockQty: Math.max(0, Number(val.closingStockQty) || 0),
      minStock: Math.max(0, Number(val.minStock) || 0),
      topUpQty: Math.max(0, Number(val.topUpQty) || 0),
    }));

    try {
      setSavingStockSheet(true);
      const res = await saveMonthlyStorefrontStockAuditAction({
        monthKey: stockSheetMonthKey,
        branchId: effectiveStockBranchId,
        branchName,
        notes: stockSheetNotes.trim() || undefined,
        createTopUpOrder: stockSheetCreateOrder,
        priority: stockSheetPriority,
        neededByDate: stockSheetNeededBy || undefined,
        entries: entriesArray,
      });

      if (res.success) {
        if (res.stock) {
          setBranchStock(res.stock);
          setAllBranchesStock(res.stock);
        }
        if (res.movements) setStockMovements(res.movements);
        if (res.records) setMonthlyRecords(res.records);
        loadOrders(true);
        setIsMonthlyStockSheetOpen(false);
        if (res.createdOrder) {
          toast.success(
            `อัปเดตยอดสต็อกหน้าร้านประจำเดือน ${stockSheetMonthKey} และส่งใบสั่งเติม #${res.createdOrder.orderNumber} ให้สำนักงานใหญ่เรียบร้อยแล้ว!`
          );
        } else {
          toast.success(
            `บันทึกยอดสต็อกหน้าร้านประจำเดือน ${stockSheetMonthKey} ส่งให้สำนักงานใหญ่เรียบร้อยแล้ว!`
          );
        }
      } else {
        toast.error(res.error || 'Failed to save monthly storefront stock balance');
      }
    } catch (e: any) {
      toast.error('Error: ' + e.message);
    } finally {
      setSavingStockSheet(false);
    }
  };

  // --- 6-MONTH PRICE REVIEW HANDLERS ---
  const handleOpenPriceReviewModal = () => {
    const drafts: Record<string, number> = {};
    catalog.forEach((it) => {
      drafts[it.id] = it.estimatedPrice || 0;
    });
    setPriceDraftMap(drafts);
    setIsPriceReviewModalOpen(true);
  };

  const handleConfirmOrUpdateItemPrice = async (item: CatalogSupplyItem) => {
    const draftPrice =
      priceDraftMap[item.id] !== undefined ? priceDraftMap[item.id] : item.estimatedPrice;
    try {
      setReviewingItemId(item.id);
      const res = await reviewSupplyItemPriceAction({
        itemId: item.id,
        newPrice: Number(draftPrice) || 0,
      });
      if (res.success && res.items) {
        setCatalog(res.items);
        toast.success(
          `ยืนยัน/อัปเดตราคา "${item.nameTh || item.name}" (฿${Number(draftPrice).toLocaleString()}) สำหรับรอบ 6 เดือนถัดไปเรียบร้อยแล้ว!`
        );
      } else {
        toast.error(res.error || 'Failed to update price review');
      }
    } catch (e: any) {
      toast.error('Error: ' + e.message);
    } finally {
      setReviewingItemId(null);
    }
  };

  const handleSendCsoReminderTask = async () => {
    try {
      setSendingReminderTask(true);
      const res = await triggerSupplyPriceReviewReminderAction();
      if (res.success) {
        toast.success(res.message || 'ส่งแจ้งเตือนและสร้าง Task ให้ CSO เรียบร้อยแล้ว');
      } else {
        toast.error(res.error || 'Failed to send reminder');
      }
    } catch (e: any) {
      toast.error('Error: ' + e.message);
    } finally {
      setSendingReminderTask(false);
    }
  };

  // --- CATALOG MANAGEMENT HANDLERS ---
  const handleToggleItemAvailability = async (item: CatalogSupplyItem) => {
    const nextVal = item.available === false ? true : false;
    // Optimistic local update
    setCatalog((prev) =>
      prev.map((i) => (i.id === item.id ? { ...i, available: nextVal } : i))
    );
    try {
      const res = await toggleSupplyItemAvailabilityAction(item.id, nextVal);
      if (res.success) {
        toast.success(
          nextVal
            ? `"${item.name}" is now AVAILABLE for branch orders`
            : `"${item.name}" is now DISABLED (Out of Stock)`
        );
        if (res.items) setCatalog(res.items);
      } else {
        toast.error(res.error || 'Failed to update item availability');
        loadCatalog();
      }
    } catch (e: any) {
      toast.error('Error updating availability: ' + e.message);
      loadCatalog();
    }
  };

  const handleOpenCreateItemModal = () => {
    setEditingItem({
      id: '',
      name: '',
      nameTh: '',
      category: 'chemical',
      categoryLabel: 'Detergents & Softeners',
      defaultUnit: 'Gallon (20L)',
      estimatedPrice: 0,
      popular: false,
      description: '',
      available: true,
      vendor: '',
    });
    setIsEditItemModalOpen(true);
  };

  const handleOpenEditItemModal = (item: CatalogSupplyItem) => {
    setEditingItem({ ...item });
    setIsEditItemModalOpen(true);
  };

  const handleSaveCatalogItem = async () => {
    if (!editingItem || !editingItem.name?.trim()) {
      toast.error('Please enter the item name');
      return;
    }
    try {
      setSavingItem(true);
      const catKey = (editingItem.category || 'chemical') as SupplyItemCategory;
      const catLabel = SUPPLY_CATEGORY_LABELS[catKey]?.en || 'Supplies';

      const res = await saveSupplyCatalogItemAction({
        id: editingItem.id || undefined,
        name: editingItem.name,
        nameTh: editingItem.nameTh || editingItem.name,
        category: catKey,
        categoryLabel: catLabel,
        defaultUnit: editingItem.defaultUnit || 'Unit',
        estimatedPrice: Number(editingItem.estimatedPrice) || 0,
        popular: Boolean(editingItem.popular),
        description: editingItem.description || '',
        available: editingItem.available !== false,
        vendor: editingItem.vendor || '',
        vendorId: editingItem.vendorId || '',
      });

      if (res.success) {
        toast.success(editingItem.id ? 'Supply item updated' : 'New supply item added to catalog');
        setIsEditItemModalOpen(false);
        setEditingItem(null);
        if (res.items) setCatalog(res.items);
        else loadCatalog();
      } else {
        toast.error(res.error || 'Failed to save supply item');
      }
    } catch (e: any) {
      toast.error('Error saving item: ' + e.message);
    } finally {
      setSavingItem(false);
    }
  };

  const handleDeleteCatalogItem = async (itemId: string, name: string) => {
    if (!confirm(`Are you sure you want to remove "${name}" from the supplies catalog?`)) {
      return;
    }
    try {
      const res = await deleteSupplyCatalogItemAction(itemId);
      if (res.success) {
        toast.success(`"${name}" removed from catalog`);
        if (res.items) setCatalog(res.items);
        else loadCatalog();
      } else {
        toast.error(res.error || 'Failed to delete item');
      }
    } catch (e: any) {
      toast.error('Error: ' + e.message);
    }
  };

  const handleResetCatalog = async () => {
    if (
      !confirm(
        'Are you sure you want to restore the supplies catalog to the standard factory defaults? Any custom added items will be reset.'
      )
    ) {
      return;
    }
    try {
      const res = await resetSupplyCatalogAction();
      if (res.success) {
        toast.success('Supplies catalog reset to standard defaults');
        if (res.items) setCatalog(res.items);
        else loadCatalog();
      } else {
        toast.error(res.error || 'Failed to reset catalog');
      }
    } catch (e: any) {
      toast.error('Error: ' + e.message);
    }
  };

  // --- ORDER CART HANDLERS ---
  const getCurrentBranchStockForCatalogItem = (catalogItemId: string): number => {
    const activeBId =
      !isAdmin && !canProcessOrder && currentUser?.branchId
        ? currentUser.branchId
        : orderBranchId || effectiveStockBranchId;
    const found = allBranchesStock.find(
      (s) => s.branchId === activeBId && s.catalogItemId === catalogItemId
    ) || branchStock.find(
      (s) => s.branchId === activeBId && s.catalogItemId === catalogItemId
    );
    if (found) return Number(found.quantity) || 0;
    const catIdx = catalog.findIndex((c) => c.id === catalogItemId);
    const catItem = catIdx >= 0 ? catalog[catIdx] : null;
    return catItem?.popular ? (catIdx % 3 === 0 ? 1 : 5) : 3;
  };

  const handleAddCatalogItem = (catalogItem: CatalogSupplyItem) => {
    const currentOnHand = getCurrentBranchStockForCatalogItem(catalogItem.id);
    setSelectedItems((prev) => {
      const existing = prev.find((it) => it.catalogItemId === catalogItem.id);
      if (existing) {
        return prev.map((it) =>
          it.catalogItemId === catalogItem.id ? { ...it, quantity: it.quantity + 1 } : it
        );
      }
      return [
        ...prev,
        {
          id: `item_${Date.now()}_${Math.random().toString(36).substring(2, 5)}`,
          catalogItemId: catalogItem.id,
          name: catalogItem.name,
          nameTh: catalogItem.nameTh,
          category: catalogItem.category,
          quantity: 1,
          currentStockOnHand: currentOnHand,
          unit: catalogItem.defaultUnit,
          estimatedPrice: catalogItem.estimatedPrice,
        },
      ];
    });
  };

  const handleUpdateItemCurrentStockOnHand = (itemId: string, nextOnHand: number) => {
    const cleanVal = Math.max(0, Number.isFinite(nextOnHand) ? nextOnHand : 0);
    setSelectedItems((prev) =>
      prev.map((it) => (it.id === itemId ? { ...it, currentStockOnHand: cleanVal } : it))
    );
  };

  const handleUpdateItemQty = (itemId: string, delta: number) => {
    setSelectedItems((prev) =>
      prev
        .map((it) => {
          if (it.id === itemId) {
            const nextQty = it.quantity + delta;
            return nextQty > 0 ? { ...it, quantity: nextQty } : null;
          }
          return it;
        })
        .filter(Boolean) as SupplyOrderItem[]
    );
  };

  const handleRemoveItem = (itemId: string) => {
    setSelectedItems((prev) => prev.filter((it) => it.id !== itemId));
  };

  const readFileAsCompressedDataUrl = async (file: File): Promise<string> => {
    const compressedDataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (ev) => {
        const result = String(ev.target?.result || '');
        if (!file.type.startsWith('image/')) {
          resolve(result);
          return;
        }
        const img = new window.Image();
        img.onload = () => {
          const canvas = document.createElement('canvas');
          const maxDim = 1200;
          let w = img.width;
          let h = img.height;
          if (w > maxDim || h > maxDim) {
            if (w > h) {
              h = Math.round((h * maxDim) / w);
              w = maxDim;
            } else {
              w = Math.round((w * maxDim) / h);
              h = maxDim;
            }
          }
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(img, 0, 0, w, h);
            resolve(canvas.toDataURL('image/jpeg', 0.82));
          } else {
            resolve(result);
          }
        };
        img.onerror = () => resolve(result);
        img.src = result;
      };
      reader.onerror = (err) => reject(err);
      reader.readAsDataURL(file);
    });

    // Prefer uploading to Google Cloud Storage via /api/upload-local so DB Setting rows stay small & fast
    try {
      let uploadBlob: Blob = file;
      let fileName = file.name || `supply-${Date.now()}.jpg`;
      if (compressedDataUrl.startsWith('data:image/')) {
        const resBlob = await fetch(compressedDataUrl);
        uploadBlob = await resBlob.blob();
        const base = fileName.replace(/\.[^.]+$/, '') || `supply-${Date.now()}`;
        fileName = `${base}.jpg`;
      }
      const fd = new FormData();
      fd.append('file', new File([uploadBlob], fileName, { type: uploadBlob.type || 'image/jpeg' }));
      fd.append('entityType', 'system');
      fd.append('entityId', `supply-${Date.now()}`);
      fd.append('subType', 'receipts_supply');
      const uploadRes = await fetch('/api/upload-local', { method: 'POST', body: fd });
      if (uploadRes.ok) {
        const uploadJson = await uploadRes.json();
        if (uploadJson?.publicUrl) {
          return uploadJson.publicUrl;
        }
      }
    } catch (e) {
      console.warn('[SupplyOrderUpload] Fallback to compressed DataURL:', e);
    }

    return compressedDataUrl;
  };

  // Helper to extract image files from ClipboardEvent (Ctrl+V)
  const extractImageFilesFromClipboard = (
    clipboardData: DataTransfer | null | undefined
  ): File[] => {
    if (!clipboardData) return [];
    const files: File[] = [];
    if (clipboardData.items && clipboardData.items.length > 0) {
      for (let i = 0; i < clipboardData.items.length; i++) {
        const item = clipboardData.items[i];
        if (item.type && item.type.startsWith('image/')) {
          const f = item.getAsFile();
          if (f) files.push(f);
        }
      }
    }
    if (files.length === 0 && clipboardData.files && clipboardData.files.length > 0) {
      for (let i = 0; i < clipboardData.files.length; i++) {
        const f = clipboardData.files[i];
        if (f.type && f.type.startsWith('image/')) {
          files.push(f);
        }
      }
    }
    return files;
  };

  // Attach or remove receipt photos directly inside Order Details Modal
  const handleAppendReceiptsToOrderView = async (files: File[]) => {
    if (!selectedOrderForView || files.length === 0) return;
    try {
      const newUrls: string[] = [];
      for (const file of files) {
        const dataUrl = await readFileAsCompressedDataUrl(file);
        if (dataUrl) newUrls.push(dataUrl);
      }
      if (newUrls.length === 0) return;
      const updatedReceipts = [...(selectedOrderForView.receiptImageUrls || []), ...newUrls];
      const res = await updateSupplyOrderStatusAction(
        selectedOrderForView.id,
        selectedOrderForView.status,
        { receiptImageUrls: updatedReceipts }
      );
      if (res.success && res.order) {
        setSelectedOrderForView(res.order);
        if (res.orders) setOrders(res.orders);
        else loadOrders(true);
        toast.success(
          `Attached ${newUrls.length} photo(s) to Order #${selectedOrderForView.orderNumber} (แนบรูปใบเสร็จ/หลักฐานเรียบร้อย)`
        );
      }
    } catch (err: any) {
      console.error(err);
      toast.error('Failed to attach photo');
    }
  };

  const handleRemoveReceiptFromOrderView = async (removeIdx: number) => {
    if (!selectedOrderForView) return;
    const updatedReceipts = (selectedOrderForView.receiptImageUrls || []).filter(
      (_, i) => i !== removeIdx
    );
    const res = await updateSupplyOrderStatusAction(
      selectedOrderForView.id,
      selectedOrderForView.status,
      { receiptImageUrls: updatedReceipts }
    );
    if (res.success && res.order) {
      setSelectedOrderForView(res.order);
      if (res.orders) setOrders(res.orders);
      else loadOrders(true);
      toast.success('Removed attached photo (ลบรูปแนบแล้ว)');
    }
  };

  // Global Ctrl+V Paste Image Listener for all active Supply Order modals
  useEffect(() => {
    const handleWindowPaste = async (e: ClipboardEvent) => {
      const imageFiles = extractImageFilesFromClipboard(e.clipboardData);
      if (imageFiles.length === 0) return;

      // 1. If Receive & Verify Delivery Modal is open
      if (receivingOrder) {
        e.preventDefault();
        const urls: string[] = [];
        for (const file of imageFiles) {
          try {
            const u = await readFileAsCompressedDataUrl(file);
            if (u) urls.push(u);
          } catch (err) {
            console.error(err);
          }
        }
        if (urls.length > 0) {
          setReceiveReceiptUrls((prev) => [...prev, ...urls]);
          toast.success(
            `Pasted ${urls.length} photo(s) via Ctrl+V into Delivery Receipt! (วางรูปใบส่งของด้วย Ctrl+V เรียบร้อย)`
          );
        }
        return;
      }

      // 2. If Record to Petty Cash Modal is open
      if (pettyCashOrder) {
        e.preventDefault();
        const urls: string[] = [];
        for (const file of imageFiles) {
          try {
            const u = await readFileAsCompressedDataUrl(file);
            if (u) urls.push(u);
          } catch (err) {
            console.error(err);
          }
        }
        if (urls.length > 0) {
          setPcReceiptUrls((prev) => [...prev, ...urls]);
          toast.success(
            `Pasted ${urls.length} receipt photo(s) via Ctrl+V into Petty Cash! (วางรูปใบเสร็จเงินสดย่อยด้วย Ctrl+V เรียบร้อย)`
          );
        }
        return;
      }

      // 3. If Create Supply Order Modal is open (Custom Item Reference Photo)
      if (isCreateOpen && canRequestOrder) {
        e.preventDefault();
        try {
          const dataUrl = await readFileAsCompressedDataUrl(imageFiles[0]);
          if (dataUrl) {
            if (!isAddingCustom) setIsAddingCustom(true);
            setCustomImageUrl(dataUrl);
            toast.success(
              'Pasted reference photo via Ctrl+V for Custom Item! (วางรูปตัวอย่างสินค้าด้วย Ctrl+V เรียบร้อย)'
            );
          }
        } catch (err) {
          console.error(err);
        }
        return;
      }

      // 4. If Order Details Modal is open
      if (selectedOrderForView) {
        e.preventDefault();
        await handleAppendReceiptsToOrderView(imageFiles);
        return;
      }
    };

    window.addEventListener('paste', handleWindowPaste);
    return () => window.removeEventListener('paste', handleWindowPaste);
  }, [
    receivingOrder,
    pettyCashOrder,
    isCreateOpen,
    canRequestOrder,
    isAddingCustom,
    selectedOrderForView,
  ]);

  const handleAddCustomItem = () => {
    if (!customName.trim()) {
      toast.error('Please enter the custom item name (กรุณาระบุชื่อรายการที่ต้องการสั่ง)');
      return;
    }
    const newItem: SupplyOrderItem = {
      id: `custom_${Date.now()}`,
      name: customName.trim(),
      category: customCategory,
      quantity: Number(customQty) || 1,
      unit: customUnit.trim() || 'Unit',
      estimatedPrice: Number(customPrice) || 0,
      notes: customNotes.trim() || undefined,
      imageUrl: customImageUrl || undefined,
    };
    setSelectedItems((prev) => [...prev, newItem]);
    setCustomName('');
    setCustomQty(1);
    setCustomPrice(0);
    setCustomNotes('');
    setCustomImageUrl('');
    setIsAddingCustom(false);
    toast.success('Custom item added to order (เพิ่มรายการนอก Catalog เข้าตะกร้าแล้ว)');
  };

  // Improvement #4: Repeat / Duplicate Past Order in 1 Click
  const handleRepeatOrder = (order: SupplyOrder) => {
    if (!canOpenOrderModal) {
      toast.error('Your role does not have permission to create supply orders.');
      return;
    }
    const clonedItems: SupplyOrderItem[] = (order.items || []).map((it, idx) => ({
      id: `repeat_${Date.now()}_${idx}`,
      catalogItemId: it.catalogItemId,
      name: it.name,
      nameTh: it.nameTh,
      category: it.category || 'chemical',
      quantity: Number(it.quantity) || 1,
      unit: it.unit || 'Unit',
      estimatedPrice: Number(it.actualUnitPrice ?? it.estimatedPrice) || 0,
      notes: it.notes,
      imageUrl: it.imageUrl,
    }));
    const targetBranch =
      !isAdmin && !canProcessOrder && currentUser?.branchId
        ? currentUser.branchId
        : order.branchId;
    setOrderBranchId(targetBranch);
    setSelectedItems(clonedItems);
    setOrderPriority(order.priority || 'normal');
    setOrderNotes(`Repeat Order from #${order.orderNumber}${order.notes ? ` — ${order.notes}` : ''}`);
    setIsAddingCustom(false);
    setSelectedOrderForView(null);
    setIsCreateOpen(true);
    toast.success(
      `Loaded ${clonedItems.length} items from ${order.orderNumber} into cart (ดึงรายการสั่งซ้ำเรียบร้อย)`
    );
  };

  // Improvement #1: Open Receive & Verify Delivery Modal
  const handleOpenReceiveModal = (order: SupplyOrder) => {
    const drafts: Record<
      string,
      { receivedQuantity: number; actualUnitPrice: number; receiveNote: string }
    > = {};
    (order.items || []).forEach((it) => {
      drafts[it.id] = {
        receivedQuantity:
          it.receivedQuantity !== undefined ? Number(it.receivedQuantity) : Number(it.quantity) || 0,
        actualUnitPrice:
          it.actualUnitPrice !== undefined
            ? Number(it.actualUnitPrice)
            : Number(it.estimatedPrice) || 0,
        receiveNote: it.receiveNote || '',
      };
    });
    setReceiveDraftItems(drafts);
    setReceiveDeliveryNoteNo(order.deliveryNoteNumber || order.vendorPoNumber || '');
    setReceiveNotes(order.receivedNotes || '');
    setReceiveReceiptUrls(Array.isArray(order.receiptImageUrls) ? order.receiptImageUrls : []);
    setReceivingOrder(order);
  };

  const handleConfirmReceiveDelivery = async () => {
    if (!receivingOrder) return;
    try {
      setSavingReceiveOrder(true);
      const receivedItemsPayload = (receivingOrder.items || []).map((it) => {
        const d = receiveDraftItems[it.id];
        return {
          id: it.id,
          receivedQuantity: d ? Math.max(0, Number(d.receivedQuantity) || 0) : Number(it.quantity) || 0,
          actualUnitPrice:
            d && d.actualUnitPrice !== undefined
              ? Math.max(0, Number(d.actualUnitPrice) || 0)
              : Number(it.estimatedPrice) || 0,
          receiveNote: d?.receiveNote?.trim() || undefined,
        };
      });

      const res = await updateSupplyOrderStatusAction(receivingOrder.id, 'completed', {
        receivedItems: receivedItemsPayload,
        deliveryNoteNumber: receiveDeliveryNoteNo.trim() || undefined,
        receiptImageUrls: receiveReceiptUrls,
        receivedNotes: receiveNotes.trim() || undefined,
      });

      if (res.success && res.order) {
        const totalRecv = receivedItemsPayload.reduce((s, r) => s + r.receivedQuantity, 0);
        toast.success(
          `Verified & received ${totalRecv} units from ${receivingOrder.orderNumber} into ${receivingOrder.branchName} stock! (ตรวจรับของเข้าสต็อกสาขาเรียบร้อย)`
        );
        setReceivingOrder(null);
        if (selectedOrderForView?.id === res.order.id) {
          setSelectedOrderForView(res.order);
        }
        if (res.orders) setOrders(res.orders);
        else loadOrders(true);
        loadBranchStock(res.order.branchId);
      } else {
        toast.error(res.error || 'Failed to confirm delivery receipt');
      }
    } catch (e: any) {
      toast.error('Error: ' + e.message);
    } finally {
      setSavingReceiveOrder(false);
    }
  };

  // Improvement #2: Send PO to Telegram ("Purchase Document" Group) & Copy PO for Vendor LINE
  const handleSendOrderToTelegram = async (order: SupplyOrder) => {
    try {
      setSendingTelegramOrderId(order.id);
      const res = await sendSupplyOrderToTelegramAction(order.id);
      if (res.success) {
        toast.success(
          `Sent PO ${order.orderNumber} to Telegram Group "${res.groupName || 'Purchase Document'}" (ส่งใบสั่งซื้อเข้ากลุ่ม Telegram เรียบร้อย)`
        );
        if (res.orders) setOrders(res.orders);
        else loadOrders(true);
        if (selectedOrderForView?.id === order.id && res.order) {
          setSelectedOrderForView(res.order);
        }
      } else {
        toast.error(res.error || 'Failed to send PO to Telegram');
      }
    } catch (e: any) {
      toast.error('Error: ' + e.message);
    } finally {
      setSendingTelegramOrderId(null);
    }
  };

  const handleCopyPoForVendorLine = (order: SupplyOrder) => {
    const matchedVendor = vendors.find(
      (v) =>
        order.vendorName &&
        v.name.toLowerCase().includes(order.vendorName.toLowerCase())
    );
    const lines = [
      `📋 ใบสั่งซื้อวัสดุและน้ำยาซักรีด (Purchase Order)`,
      `เลขที่ใบสั่งซื้อ (Order #): ${order.orderNumber}`,
      `สาขาปลายทาง (Branch): ${order.branchName}`,
      order.vendorName ? `ร้านค้า (Supplier): ${order.vendorName}` : null,
      matchedVendor?.lineId ? `LINE ร้านค้า: ${matchedVendor.lineId}` : null,
      order.neededByDate ? `ต้องการรับของภายใน: ${order.neededByDate}` : null,
      `--------------------------------`,
      ...(order.items || []).map(
        (it, i) =>
          `${i + 1}. ${it.name}${it.nameTh ? ` (${it.nameTh})` : ''} x ${it.quantity} ${it.unit}${
            it.estimatedPrice ? ` (~฿${(it.estimatedPrice * it.quantity).toLocaleString()})` : ''
          }`
      ),
      `--------------------------------`,
      `รวมทั้งหมด: ${order.totalItemsCount} หน่วย (ประมาณการ ฿${(order.totalEstimatedCost || 0).toLocaleString()})`,
      order.notes ? `หมายเหตุ: ${order.notes}` : null,
    ].filter(Boolean);

    navigator.clipboard.writeText(lines.join('\n'));
    toast.success(
      `Copied PO ${order.orderNumber} text! Ready to paste in Vendor LINE / Chat (คัดลอกข้อความใบสั่งซื้อสำหรับส่งร้านค้าแล้ว)`
    );
  };

  // Improvement #3: 1-Click Record Supply Order to Petty Cash
  const handleOpenPettyCashModal = (order: SupplyOrder) => {
    const defaultAmt =
      order.actualTotalCost !== undefined && order.actualTotalCost > 0
        ? order.actualTotalCost
        : order.totalEstimatedCost || 0;
    setPcAmount(defaultAmt > 0 ? String(defaultAmt) : '');
    const defaultHolderId = currentUser?.id || staffHolders[0]?.id || 'admin-1';
    const defaultHolderName =
      currentUser?.name ||
      currentUser?.email?.split('@')[0] ||
      staffHolders[0]?.name ||
      'Branch Custodian';
    setPcHolderId(defaultHolderId);
    setPcHolderName(defaultHolderName);
    setPcCategory('Laundry Chemicals & Supplies (น้ำยาซักรีดและอุปกรณ์สาขา)');

    // Infer vendor name from order or catalog items
    let inferredVendor = order.vendorName || '';
    if (!inferredVendor && order.items?.length > 0) {
      const firstCat = catalog.find((c) => c.id === order.items[0].catalogItemId);
      if (firstCat?.vendor) inferredVendor = firstCat.vendor;
    }
    setPcVendorName(inferredVendor);
    setPcInvoiceNo(order.deliveryNoteNumber || order.vendorPoNumber || order.orderNumber);
    setPcPaymentMethod('Cash');
    const itemsSummary = (order.items || [])
      .map((it) => `${it.nameTh || it.name} x${it.receivedQuantity ?? it.quantity}`)
      .join(', ');
    setPcDescription(
      `[${order.orderNumber}] ค่าซื้อน้ำยาและอุปกรณ์สาขา (${order.branchName}): ${itemsSummary}`
    );
    setPcReceiptUrls(Array.isArray(order.receiptImageUrls) ? order.receiptImageUrls : []);
    setPettyCashOrder(order);
  };

  const handleConfirmRecordPettyCash = async () => {
    if (!pettyCashOrder) return;
    const amt = parseFloat(pcAmount);
    if (isNaN(amt) || amt <= 0) {
      toast.error('Please enter a valid expense amount > 0 (กรุณาระบุยอดเงินที่มากกว่า 0)');
      return;
    }
    try {
      setSavingPettyCash(true);
      const res = await createPettyCashTransactionAction({
        type: 'EXPENSE',
        amount: amt,
        holderId: pcHolderId || currentUser?.id || 'admin',
        holderName: pcHolderName || currentUser?.name || 'Staff',
        branchId: pettyCashOrder.branchId === 'ONLINE' ? 'HQ' : pettyCashOrder.branchId,
        category: pcCategory,
        description: pcDescription,
        vendorName: pcVendorName || null,
        invoiceNo: pcInvoiceNo || pettyCashOrder.orderNumber,
        paymentMethod: pcPaymentMethod,
        receiptUrls: pcReceiptUrls,
      });

      if (res.success && res.id) {
        await updateSupplyOrderStatusAction(pettyCashOrder.id, pettyCashOrder.status, {
          pettyCashTxId: res.id,
          receiptImageUrls:
            pcReceiptUrls.length > 0 ? pcReceiptUrls : pettyCashOrder.receiptImageUrls,
        });
        toast.success(
          `Recorded ฿${amt.toLocaleString()} to Petty Cash for ${pettyCashOrder.orderNumber}! (บันทึกตัดจ่ายเงินสดย่อยเรียบร้อยแล้ว)`
        );
        setPettyCashOrder(null);
        loadOrders(true);
      } else {
        toast.error(res.error || 'Failed to record to Petty Cash');
      }
    } catch (e: any) {
      toast.error('Error: ' + e.message);
    } finally {
      setSavingPettyCash(false);
    }
  };

  // Submit Order to Admin
  const handleSubmitOrder = async () => {
    if (selectedItems.length === 0) {
      toast.error('Please select at least one chemical or supply item to order');
      return;
    }

    if (!isAdmin && !canProcessOrder && !currentUser?.branchId) {
      toast.error('Your staff account is not assigned to an outlet. You can only place orders for your assigned outlet.');
      return;
    }

    const effectiveBranchId = !isAdmin && !canProcessOrder && currentUser?.branchId ? currentUser.branchId : orderBranchId;
    const branchObj = shops.find((s) => s.id === effectiveBranchId);
    const branchName = branchObj ? branchObj.name : effectiveBranchId === 'ONLINE' ? 'Online Central' : effectiveBranchId;

    try {
      setSubmittingOrder(true);
      const res = await createSupplyOrderAction({
        branchId: effectiveBranchId,
        branchName,
        priority: orderPriority,
        neededByDate,
        items: selectedItems,
        notes: orderNotes,
      });

      if (res.success && res.order) {
        toast.success(
          `Supply order ${res.order.orderNumber} submitted & storefront stock balance updated!`
        );
        setIsCreateOpen(false);
        setSelectedItems([]);
        setOrderNotes('');
        setNeededByDate('');
        setOrderPriority('normal');
        loadOrders(true);
        loadBranchStock(effectiveBranchId);
      } else {
        toast.error(res.error || 'Failed to submit supply order');
      }
    } catch (e: any) {
      toast.error('Error submitting order: ' + e.message);
    } finally {
      setSubmittingOrder(false);
    }
  };

  // Admin Update Status
  const handleSaveAdminProcessing = async () => {
    if (!selectedOrderForView) return;

    try {
      setSavingAdminProcessing(true);
      const res = await updateSupplyOrderStatusAction(selectedOrderForView.id, editStatus, {
        adminNotes: editAdminNotes,
        vendorName: editVendorName,
        vendorPoNumber: editVendorPoNumber,
        trackingNumber: editTrackingNumber,
        estimatedDeliveryDate: editEstDeliveryDate,
      });

      if (res.success && res.order) {
        toast.success(`Order ${res.order.orderNumber} updated to ${editStatus.toUpperCase()}`);
        setSelectedOrderForView(res.order);
        if (res.orders) setOrders(res.orders);
        else loadOrders(true);
        if (editStatus === 'completed') {
          loadBranchStock(res.order.branchId);
          toast.info(`เพิ่มจำนวนสินค้าจากใบสั่งซื้อ ${res.order.orderNumber} เข้าสต็อกสาขา ${res.order.branchName} อัตโนมัติแล้ว`);
        }
      } else {
        toast.error(res.error || 'Failed to update order');
      }
    } catch (e: any) {
      toast.error('Error updating status: ' + e.message);
    } finally {
      setSavingAdminProcessing(false);
    }
  };

  // Quick Action from list row
  const handleQuickStatusChange = async (order: SupplyOrder, newStatus: SupplyOrderStatus) => {
    try {
      const res = await updateSupplyOrderStatusAction(order.id, newStatus);
      if (res.success) {
        toast.success(`Order ${order.orderNumber} marked as ${newStatus}`);
        loadOrders(true);
        if (newStatus === 'completed') {
          loadBranchStock(order.branchId);
          toast.info(`เพิ่มจำนวนสินค้าจากใบสั่งซื้อ ${order.orderNumber} เข้าสต็อกสาขา ${order.branchName} อัตโนมัติแล้ว`);
        }
      } else {
        toast.error(res.error || 'Failed to update status');
      }
    } catch (e: any) {
      toast.error('Error: ' + e.message);
    }
  };

  const handleDeleteOrder = async (orderId: string, orderNumber: string) => {
    if (!confirm(`Are you sure you want to delete order ${orderNumber}? This action cannot be undone.`)) {
      return;
    }
    try {
      const res = await deleteSupplyOrderAction(orderId);
      if (res.success) {
        toast.success(`Order ${orderNumber} deleted`);
        if (res.orders) setOrders(res.orders);
        else loadOrders(true);
        if (selectedOrderForView?.id === orderId) {
          setSelectedOrderForView(null);
        }
      } else {
        toast.error(res.error || 'Failed to delete order');
      }
    } catch (e: any) {
      toast.error('Error: ' + e.message);
    }
  };

  // Status Badge
  const getStatusBadge = (status: SupplyOrderStatus) => {
    switch (status) {
      case 'pending':
        return (
          <Badge className="bg-amber-100 text-amber-800 border-amber-300 font-bold gap-1 text-[11px] px-2.5 py-0.5">
            <Clock size={12} className="animate-pulse" />
            <span>Pending Review</span>
          </Badge>
        );
      case 'approved':
        return (
          <Badge className="bg-sky-100 text-sky-800 border-sky-300 font-bold gap-1 text-[11px] px-2.5 py-0.5">
            <CheckCircle2 size={12} />
            <span>Approved</span>
          </Badge>
        );
      case 'processing':
        return (
          <Badge className="bg-purple-100 text-purple-800 border-purple-300 font-bold gap-1 text-[11px] px-2.5 py-0.5">
            <RefreshCw size={12} className="animate-spin" />
            <span>Vendor Processing</span>
          </Badge>
        );
      case 'dispatched':
        return (
          <Badge className="bg-blue-100 text-blue-800 border-blue-300 font-bold gap-1 text-[11px] px-2.5 py-0.5">
            <Truck size={12} />
            <span>Dispatched / In Transit</span>
          </Badge>
        );
      case 'completed':
        return (
          <Badge className="bg-emerald-100 text-emerald-800 border-emerald-300 font-bold gap-1 text-[11px] px-2.5 py-0.5">
            <Check size={12} />
            <span>Received & Completed</span>
          </Badge>
        );
      case 'cancelled':
        return (
          <Badge className="bg-slate-100 text-slate-600 border-slate-300 font-bold gap-1 text-[11px] px-2.5 py-0.5">
            <X size={12} />
            <span>Cancelled</span>
          </Badge>
        );
    }
  };

  const getPriorityBadge = (priority: SupplyOrderPriority) => {
    switch (priority) {
      case 'critical':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-rose-100 text-rose-700 border border-rose-300 animate-pulse">
            <AlertTriangle size={10} /> Critical Out of Stock
          </span>
        );
      case 'urgent':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider bg-amber-100 text-amber-700 border border-amber-300">
            <AlertCircle size={10} /> Urgent
          </span>
        );
      case 'normal':
      default:
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold text-slate-500 bg-slate-100 border border-slate-200">
            Standard Restock
          </span>
        );
    }
  };

  return (
    <div className="flex-1 overflow-auto p-4 sm:p-6 lg:p-8 space-y-6 w-full">
      {/* 1. Header & Primary Action Banner */}
      <div className="bg-gradient-to-r from-sky-900 via-indigo-950 to-slate-900 text-white p-5 sm:p-6 rounded-2xl shadow-xl relative overflow-hidden space-y-4">
        <div className="absolute right-0 top-0 bottom-0 w-96 bg-radial from-sky-500/20 via-transparent to-transparent pointer-events-none" />

        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 relative z-10">
          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="p-2 rounded-xl bg-sky-500/20 text-sky-300 border border-sky-400/30">
                <Droplets size={22} className="text-sky-300" />
              </span>
              <h1 className="text-xl sm:text-2xl font-black tracking-tight text-white flex items-center gap-2 flex-wrap">
                Order Supplies
                <span className="text-xs font-semibold px-2 py-0.5 rounded-md bg-white/10 text-sky-200 border border-white/15">
                  สั่งซื้อน้ำยาและอุปกรณ์สาขา
                </span>
              </h1>
            </div>
            <p className="text-xs sm:text-sm text-sky-100/80 max-w-2xl leading-relaxed">
              Order detergents, fabric softeners, packaging, and store supplies. Authorized roles can create catalog items, make orders, request custom supplies, and process branch orders.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {viewTab === 'orders' ? (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => loadOrders(true)}
                  disabled={refreshing}
                  className="h-10 px-3 bg-white/10 hover:bg-white/20 border-white/20 text-white font-bold text-xs rounded-xl backdrop-blur-sm transition-all cursor-pointer"
                  title="Refresh order list"
                >
                  <RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} />
                  <span className="hidden sm:inline ml-1.5">Refresh</span>
                </Button>

                <Button
                  size="sm"
                  onClick={handleOpenMonthlyStockSheet}
                  className="h-10 px-4 bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-600 hover:to-teal-700 text-white font-extrabold text-xs rounded-xl shadow-lg shadow-emerald-600/30 gap-2 cursor-pointer transition-all hover:scale-[1.02] active:scale-[0.98]"
                >
                  <ClipboardCheck size={16} />
                  <span>Update Storefront Stock & Top-Up (อัปเดตสต็อกหน้าร้าน & สั่งเติม)</span>
                </Button>

                {canMakeOrder && (
                  <Button
                    size="sm"
                    onClick={() => handleOpenCreateModal(false)}
                    className="h-10 px-4 bg-gradient-to-r from-sky-500 to-indigo-600 hover:from-sky-600 hover:to-indigo-700 text-white font-extrabold text-xs rounded-xl shadow-lg shadow-sky-600/30 gap-2 cursor-pointer transition-all hover:scale-[1.02] active:scale-[0.98]"
                  >
                    <Plus size={16} />
                    <span>+ Make Supply Order (สั่งเบิกอุปกรณ์)</span>
                  </Button>
                )}

                {canRequestOrder && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => handleOpenCreateModal(true)}
                    className="h-10 px-3.5 bg-amber-500/20 hover:bg-amber-500/30 border-amber-400/40 text-amber-200 font-extrabold text-xs rounded-xl backdrop-blur-sm gap-1.5 cursor-pointer transition-all"
                  >
                    <Sparkles size={15} />
                    <span>+ Request Custom Item (ขอสั่งนอกรายการ)</span>
                  </Button>
                )}
              </>
            ) : viewTab === 'stock' ? (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => loadBranchStock(effectiveStockBranchId)}
                  disabled={loadingStock}
                  className="h-10 px-3 bg-white/10 hover:bg-white/20 border-white/20 text-white font-bold text-xs rounded-xl backdrop-blur-sm transition-all cursor-pointer"
                >
                  <RefreshCw size={15} className={loadingStock ? 'animate-spin' : ''} />
                  <span className="hidden sm:inline ml-1.5">Refresh Stock</span>
                </Button>

                <Button
                  size="sm"
                  onClick={handleOpenMonthlyStockSheet}
                  className="h-10 px-4 bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-600 hover:to-teal-700 text-white font-extrabold text-xs rounded-xl shadow-lg shadow-emerald-600/30 gap-2 cursor-pointer"
                >
                  <ClipboardCheck size={15} />
                  <span>Monthly Storefront Stock Count & Top-Up (นับสต็อกหน้าร้านประจำเดือน)</span>
                </Button>

                {canOpenOrderModal && (
                  <Button
                    size="sm"
                    onClick={handleOrderAllLowStock}
                    className="h-10 px-4 bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-600 hover:to-orange-700 text-white font-extrabold text-xs rounded-xl shadow-lg shadow-amber-600/30 gap-2 cursor-pointer"
                  >
                    <ShoppingBag size={15} />
                    <span>
                      Order Low Stock ({stockStats.low + stockStats.out} รายการใกล้หมด)
                    </span>
                  </Button>
                )}
              </>
            ) : viewTab === 'report' ? (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    loadOrders(true);
                    loadBranchStock(effectiveStockBranchId);
                  }}
                  disabled={refreshing || loadingStock}
                  className="h-10 px-3 bg-white/10 hover:bg-white/20 border-white/20 text-white font-bold text-xs rounded-xl backdrop-blur-sm transition-all cursor-pointer"
                >
                  <RefreshCw size={15} className={refreshing || loadingStock ? 'animate-spin' : ''} />
                  <span className="hidden sm:inline ml-1.5">Refresh Report</span>
                </Button>

                <Button
                  size="sm"
                  onClick={handleExportReportCsv}
                  className="h-10 px-4 bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-600 hover:to-teal-700 text-white font-extrabold text-xs rounded-xl shadow-lg shadow-emerald-600/30 gap-2 cursor-pointer"
                >
                  <Download size={15} />
                  <span>Export CSV Report</span>
                </Button>
              </>
            ) : (
              <>
                {canReviewPrice && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={handleOpenPriceReviewModal}
                    className="h-10 px-3.5 bg-amber-500/20 hover:bg-amber-500/30 border-amber-400/40 text-amber-200 font-extrabold text-xs rounded-xl gap-1.5 cursor-pointer"
                  >
                    <Clock size={14} />
                    <span>6-Month Price Review ({priceReviewSummary.actionRequiredItems.length})</span>
                  </Button>
                )}

                <Button
                  size="sm"
                  onClick={handleOpenCreateItemModal}
                  className="h-10 px-4 bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-600 hover:to-teal-700 text-white font-extrabold text-xs rounded-xl shadow-lg shadow-emerald-600/30 gap-2 cursor-pointer transition-all hover:scale-[1.02] active:scale-[0.98]"
                >
                  <Plus size={16} />
                  <span>+ Add New Supply Item (เพิ่มสินค้าใหม่)</span>
                </Button>

                <Button
                  size="sm"
                  variant="outline"
                  onClick={handleResetCatalog}
                  className="h-10 px-3 bg-white/10 hover:bg-white/20 border-white/20 text-white font-bold text-xs rounded-xl backdrop-blur-sm transition-all gap-1.5 cursor-pointer"
                  title="Restore factory default catalog items"
                >
                  <RotateCcw size={14} />
                  <span className="hidden sm:inline">Reset Defaults</span>
                </Button>
              </>
            )}
          </div>
        </div>

        {/* Sub-tab Navigation: Orders vs Branch Stock vs Catalog Manager */}
        <div className="flex items-center gap-1.5 p-1 bg-white/10 backdrop-blur-md rounded-xl border border-white/15 w-fit max-w-full overflow-x-auto relative z-10 custom-scrollbar">
          <button
            type="button"
            onClick={() => setViewTab('orders')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-2 cursor-pointer shrink-0 ${
              viewTab === 'orders'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-white/80 hover:text-white hover:bg-white/10'
            }`}
          >
            <ShoppingBag size={14} />
            <span>Branch Orders (คำสั่งซื้อของสาขา)</span>
            <span
              className={`px-1.5 py-0.2 rounded-full text-[10px] font-black ${
                viewTab === 'orders' ? 'bg-indigo-100 text-indigo-800' : 'bg-white/20 text-white'
              }`}
            >
              {stats.total}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setViewTab('stock')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-2 cursor-pointer shrink-0 ${
              viewTab === 'stock'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-white/80 hover:text-white hover:bg-white/10'
            }`}
          >
            <Store size={14} />
            <span>Branch Stock (สต็อกประจำสาขา)</span>
            <span
              className={`px-1.5 py-0.2 rounded-full text-[10px] font-black ${
                stockStats.low + stockStats.out > 0
                  ? 'bg-amber-500 text-white'
                  : viewTab === 'stock'
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-white/20 text-white'
              }`}
            >
              {stockStats.low + stockStats.out > 0
                ? `${stockStats.low + stockStats.out} Low`
                : stockStats.total}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setViewTab('report')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-2 cursor-pointer shrink-0 ${
              viewTab === 'report'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-white/80 hover:text-white hover:bg-white/10'
            }`}
          >
            <BarChart3 size={14} />
            <span>Usage & Cost Report (รายงานการเบิกและใช้รายสาขา)</span>
          </button>

          {(canCreateItem || canReviewPrice) && (
            <button
              type="button"
              onClick={() => setViewTab('catalog')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-2 cursor-pointer shrink-0 ${
                viewTab === 'catalog'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-white/80 hover:text-white hover:bg-white/10'
              }`}
            >
              <Boxes size={14} />
              <span>Available Items & Catalog (ตั้งค่ารายการสินค้า/ราคา)</span>
              <span
                className={`px-1.5 py-0.2 rounded-full text-[10px] font-black ${
                  viewTab === 'catalog' ? 'bg-sky-100 text-sky-800' : 'bg-white/20 text-white'
                }`}
              >
                {catalog.length}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* 6-MONTH PRICE REVIEW REMINDER BANNER FOR CSO / ADMIN */}
      {canReviewPrice && priceReviewSummary.actionRequiredItems.length > 0 && (
        <div className="bg-gradient-to-r from-amber-50 via-orange-50/90 to-amber-50 border border-amber-300/90 rounded-2xl p-4 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="p-2.5 rounded-xl bg-amber-500 text-white shrink-0 shadow-xs">
              <Clock size={20} className="animate-pulse" />
            </div>
            <div className="space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs sm:text-sm font-black text-amber-950">
                  ⏰ 6-Month Supply Price Review Reminder (แจ้งเตือนทบทวนราคาทุก 6 เดือน)
                </span>
                {priceReviewSummary.overdueItems.length > 0 && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-rose-600 text-white">
                    Overdue &gt; 6M: {priceReviewSummary.overdueItems.length} items (ครบกำหนด)
                  </span>
                )}
                {priceReviewSummary.dueSoonItems.length > 0 && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-200 text-amber-900">
                    Due Soon (≤15d): {priceReviewSummary.dueSoonItems.length} items (ใกล้ครบ)
                  </span>
                )}
              </div>
              <p className="text-xs text-amber-900/80">
                Items due for supplier cost review (รายการถึงรอบเช็คราคา):{' '}
                <strong className="font-bold text-amber-950">
                  {priceReviewSummary.actionRequiredItems
                    .slice(0, 4)
                    .map((x) => x.item.name)
                    .join(', ')}
                  {priceReviewSummary.actionRequiredItems.length > 4
                    ? ` +${priceReviewSummary.actionRequiredItems.length - 4} more`
                    : ''}
                </strong>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              size="sm"
              variant="outline"
              onClick={handleSendCsoReminderTask}
              disabled={sendingReminderTask}
              className="h-9 px-3 bg-white hover:bg-amber-100/60 border-amber-300 text-amber-900 text-xs font-bold rounded-xl gap-1.5 cursor-pointer"
            >
              <Send size={13} />
              <span>
                {sendingReminderTask ? 'Creating Task...' : 'Create CSO Reminder Task (สร้าง Task แจ้งเตือน)'}
              </span>
            </Button>

            <Button
              size="sm"
              onClick={handleOpenPriceReviewModal}
              className="h-9 px-4 bg-amber-600 hover:bg-amber-700 text-white text-xs font-extrabold rounded-xl shadow-xs gap-1.5 cursor-pointer"
            >
              <CheckCircle2 size={14} />
              <span>Review & Update Prices (อัปเดตราคา)</span>
            </Button>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* VIEW TAB 1: BRANCH ORDERS (คำสั่งซื้อของสาขา) */}
      {/* ======================================================== */}
      {viewTab === 'orders' && (
        <>
          {/* Executive KPI Summary Strip */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
            {/* KPI 1: Pending Review */}
            <div
              onClick={() => setStatusFilter(statusFilter === 'pending' ? 'all' : 'pending')}
              className={`bg-white rounded-2xl border p-4 shadow-2xs cursor-pointer transition-all hover:shadow-md ${
                statusFilter === 'pending'
                  ? 'border-amber-500 ring-2 ring-amber-500/20 bg-amber-50/20'
                  : 'border-slate-200/80 border-t-4 border-t-amber-500'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                  Pending Review (รอตรวจสอบ)
                </span>
                <span className="p-1.5 rounded-lg bg-amber-50 text-amber-600">
                  <Clock size={14} />
                </span>
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-2xl font-black text-amber-600">{stats.pending}</span>
                <span className="text-xs text-amber-700 font-semibold">orders</span>
              </div>
              <p className="text-[11px] text-slate-500 mt-1 font-medium">Awaiting admin / CSO approval (รออนุมัติจัดซื้อ)</p>
            </div>

            {/* KPI 2: In Processing */}
            <div
              onClick={() => setStatusFilter(statusFilter === 'processing' ? 'all' : 'processing')}
              className={`bg-white rounded-2xl border p-4 shadow-2xs cursor-pointer transition-all hover:shadow-md ${
                statusFilter === 'processing'
                  ? 'border-purple-500 ring-2 ring-purple-500/20 bg-purple-50/20'
                  : 'border-slate-200/80 border-t-4 border-t-purple-500'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                  Vendor Processing (กำลังสั่งร้านค้า)
                </span>
                <span className="p-1.5 rounded-lg bg-purple-50 text-purple-600">
                  <Package size={14} />
                </span>
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-2xl font-black text-purple-700">{stats.processing}</span>
                <span className="text-xs text-purple-600 font-semibold">orders</span>
              </div>
              <p className="text-[11px] text-slate-500 mt-1 font-medium">PO placed with supplier (ออกใบสั่งซื้อแล้ว)</p>
            </div>

            {/* KPI 3: In Transit */}
            <div
              onClick={() => setStatusFilter(statusFilter === 'dispatched' ? 'all' : 'dispatched')}
              className={`bg-white rounded-2xl border p-4 shadow-2xs cursor-pointer transition-all hover:shadow-md ${
                statusFilter === 'dispatched'
                  ? 'border-blue-500 ring-2 ring-blue-500/20 bg-blue-50/20'
                  : 'border-slate-200/80 border-t-4 border-t-blue-500'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                  In Transit (กำลังจัดส่ง)
                </span>
                <span className="p-1.5 rounded-lg bg-blue-50 text-blue-600">
                  <Truck size={14} />
                </span>
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-2xl font-black text-blue-600">{stats.dispatched}</span>
                <span className="text-xs text-blue-600 font-semibold">shipments</span>
              </div>
              <p className="text-[11px] text-slate-500 mt-1 font-medium">Out for branch delivery (อยู่ระหว่างขนส่งเข้าสาขา)</p>
            </div>

            {/* KPI 4: Fulfilled / Completed */}
            <div
              onClick={() => setStatusFilter(statusFilter === 'completed' ? 'all' : 'completed')}
              className={`bg-white rounded-2xl border p-4 shadow-2xs cursor-pointer transition-all hover:shadow-md ${
                statusFilter === 'completed'
                  ? 'border-emerald-500 ring-2 ring-emerald-500/20 bg-emerald-50/20'
                  : 'border-slate-200/80 border-t-4 border-t-emerald-500'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                  Received & Verified (ตรวจรับเข้าสต็อกแล้ว)
                </span>
                <span className="p-1.5 rounded-lg bg-emerald-50 text-emerald-600">
                  <CheckCircle2 size={14} />
                </span>
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-2xl font-black text-emerald-600">{stats.completed}</span>
                <span className="text-xs text-emerald-700 font-semibold">fulfilled</span>
              </div>
              <p className="text-[11px] text-slate-500 mt-1 font-medium">Verified & added to branch stock (บวกเข้าสต็อกสาขาแล้ว)</p>
            </div>
          </div>

          {/* Search & Filter Bar */}
          <div className="bg-white rounded-2xl border border-slate-200 p-3 sm:p-4 shadow-2xs space-y-3">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              {/* Search Box */}
              <div className="relative flex-1">
                <Search
                  size={15}
                  className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
                />
                <Input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search by Order # (e.g. SUP-202611-0001), requester, branch, or item name (ค้นหาเลขใบสั่งซื้อ/สาขา/ชื่อสินค้า)..."
                  className="pl-9 h-10 text-xs bg-slate-50 border-slate-200 rounded-xl focus:bg-white transition-colors"
                />
                {searchQuery && (
                  <button
                    onClick={() => setSearchQuery('')}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>

              {/* Quick Filters */}
              <div className="flex flex-wrap items-center gap-2">
                {canProcessOrder ? (
                  <select
                    value={branchFilter}
                    onChange={(e) => setBranchFilter(e.target.value)}
                    className="h-10 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-bold text-slate-700 focus:bg-white focus:outline-none"
                  >
                    <option value="all">All Branches (ทุกสาขา)</option>
                    <option value="ONLINE">Online Dispatch (ส่วนกลาง)</option>
                    {shops.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="h-10 rounded-xl border border-slate-200 bg-slate-50 px-3 flex items-center gap-1.5 text-xs font-bold text-slate-700">
                    <Store size={14} className="text-sky-600 shrink-0" />
                    <span className="truncate max-w-[140px] sm:max-w-none">
                      {shops.find((s) => s.id === currentUser?.branchId)?.name || 'My Outlet'}
                    </span>
                    <span className="text-[10px] text-amber-700 font-bold bg-amber-100/80 px-1.5 py-0.5 rounded-md ml-1 flex items-center gap-1 shrink-0">
                      <Lock size={9} /> My Outlet
                    </span>
                  </div>
                )}

                <select
                  value={priorityFilter}
                  onChange={(e) => setPriorityFilter(e.target.value)}
                  className="h-10 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-bold text-slate-700 focus:bg-white focus:outline-none"
                >
                  <option value="all">All Priorities (ทุกระดับความด่วน)</option>
                  <option value="urgent">Urgent (ด่วน)</option>
                  <option value="critical">Critical (ของหมดสต็อก)</option>
                  <option value="normal">Normal (ปกติ)</option>
                </select>
              </div>
            </div>

            {/* Status Filter Chips */}
            <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-100 text-xs">
              <span className="text-[11px] font-bold text-slate-400 mr-1 flex items-center gap-1">
                <Filter size={11} /> Filter Status:
              </span>
              {[
                { id: 'all', label: 'All Orders (ทั้งหมด)', count: stats.total },
                { id: 'pending', label: 'Pending Review (รอตรวจ)', count: stats.pending, color: 'text-amber-700' },
                { id: 'processing', label: 'Processing (กำลังสั่งซื้อ)', count: stats.processing, color: 'text-purple-700' },
                { id: 'dispatched', label: 'In Transit (กำลังส่ง)', count: stats.dispatched, color: 'text-blue-700' },
                { id: 'completed', label: 'Completed (รับของแล้ว)', count: stats.completed, color: 'text-emerald-700' },
                {
                  id: 'cancelled',
                  label: 'Cancelled (ยกเลิก)',
                  count: orders.filter((o) => o.status === 'cancelled').length,
                },
              ].map((tab) => {
                const isSelected = statusFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    onClick={() => setStatusFilter(tab.id)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-extrabold transition-all cursor-pointer flex items-center gap-1.5 ${
                      isSelected
                        ? 'bg-slate-900 text-white shadow-xs'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200/80'
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span
                      className={`text-[10px] px-1.5 py-0.2 rounded-full font-black ${
                        isSelected ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {tab.count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Orders List Table / Cards */}
          {loading ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center shadow-2xs">
              <RefreshCw size={28} className="animate-spin mx-auto text-sky-600 mb-3" />
              <p className="text-sm font-bold text-slate-700">Loading chemical & supply orders...</p>
              <p className="text-xs text-slate-400 mt-1">Retrieving branch purchase requests (กำลังโหลดรายการเบิกอุปกรณ์)</p>
            </div>
          ) : filteredOrders.length === 0 ? (
            <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-12 text-center shadow-2xs space-y-3">
              <div className="w-14 h-14 rounded-2xl bg-sky-50 text-sky-600 mx-auto flex items-center justify-center">
                <ShoppingBag size={28} />
              </div>
              <div>
                <h3 className="text-base font-extrabold text-slate-800">No supply orders found (ไม่พบรายการสั่งเบิก)</h3>
                <p className="text-xs text-slate-500 max-w-md mx-auto mt-1">
                  {searchQuery || statusFilter !== 'all'
                    ? 'Try adjusting your search filters or status selection.'
                    : 'No chemicals or supplies have been ordered yet. Click below to submit an order to the admin.'}
                </p>
              </div>
              {canOpenOrderModal && (
                <Button
                  size="sm"
                  onClick={() => handleOpenCreateModal(false)}
                  className="h-9 px-4 bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs rounded-xl gap-1.5"
                >
                  <Plus size={15} />
                  <span>Create First Supply Order (สร้างใบเบิกรายการแรก)</span>
                </Button>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              <AnimatePresence>
                {filteredOrders.map((order) => {
                  const isUrgent = order.priority === 'urgent' || order.priority === 'critical';
                  const hasPartialReceive =
                    order.status === 'completed' &&
                    (order.items || []).some(
                      (it) =>
                        it.receivedQuantity !== undefined &&
                        Number(it.receivedQuantity) < Number(it.quantity)
                    );
                  const displayCost =
                    order.actualTotalCost !== undefined && order.actualTotalCost > 0
                      ? order.actualTotalCost
                      : order.totalEstimatedCost;

                  return (
                    <motion.div
                      key={order.id}
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0 }}
                      className={`bg-white rounded-2xl border transition-all hover:shadow-md p-4 sm:p-5 shadow-2xs ${
                        isUrgent ? 'border-amber-300 bg-amber-50/10' : 'border-slate-200'
                      }`}
                    >
                      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                        {/* Left: Order Info & Metadata */}
                        <div className="space-y-2 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-sm font-black text-indigo-950 bg-indigo-50 px-2.5 py-0.5 rounded-lg border border-indigo-200/80">
                              {order.orderNumber}
                            </span>

                            {getStatusBadge(order.status)}
                            {getPriorityBadge(order.priority)}

                            {hasPartialReceive && (
                              <Badge className="bg-amber-100 text-amber-900 border-amber-300 text-[10px] font-black gap-1">
                                <AlertTriangle size={11} />
                                <span>Partial Delivery (ส่งไม่ครบบางรายการ)</span>
                              </Badge>
                            )}

                            {order.pettyCashTxId && (
                              <Badge className="bg-emerald-100 text-emerald-800 border-emerald-300 text-[10px] font-black gap-1">
                                <Wallet size={11} />
                                <span>Recorded in Petty Cash (ตัดเงินสดย่อยแล้ว)</span>
                              </Badge>
                            )}

                            {order.telegramSentAt && (
                              <Badge className="bg-sky-100 text-sky-800 border-sky-300 text-[10px] font-bold gap-1">
                                <Send size={10} />
                                <span>Sent to Telegram</span>
                              </Badge>
                            )}

                            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-600 bg-slate-100 px-2 py-0.5 rounded-md">
                              <Building2 size={12} className="text-slate-400" />
                              <span>{order.branchName}</span>
                            </span>

                            <span className="text-[11px] text-slate-400">
                              {new Date(order.createdAt).toLocaleDateString('en-GB', {
                                day: 'numeric',
                                month: 'short',
                                year: 'numeric',
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                          </div>

                          {/* Requester & Notes */}
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                            <span className="font-semibold">
                              Requested by:{' '}
                              <span className="font-extrabold text-slate-900">{order.requesterName}</span>{' '}
                              {order.requesterRole && (
                                <span className="text-[10px] uppercase text-slate-400">
                                  ({order.requesterRole})
                                </span>
                              )}
                            </span>
                            {order.neededByDate && (
                              <span className="flex items-center gap-1 text-amber-700 font-semibold bg-amber-50 px-2 py-0.5 rounded">
                                <Calendar size={11} />
                                <span>Needed by: {order.neededByDate}</span>
                              </span>
                            )}
                            {order.vendorName && (
                              <span className="text-indigo-700 font-bold bg-indigo-50 px-2 py-0.5 rounded">
                                Supplier: {order.vendorName}
                              </span>
                            )}
                            {order.vendorPoNumber && (
                              <span className="text-purple-700 font-bold bg-purple-50 px-2 py-0.5 rounded">
                                PO #{order.vendorPoNumber}
                              </span>
                            )}
                            {order.deliveryNoteNumber && (
                              <span className="text-emerald-700 font-bold bg-emerald-50 px-2 py-0.5 rounded">
                                Invoice/DO #{order.deliveryNoteNumber}
                              </span>
                            )}
                          </div>

                          {/* Item Pills Summary */}
                          <div className="flex flex-wrap items-center gap-1.5 pt-1">
                            {order.items.map((it, idx) => {
                              const isShort =
                                it.receivedQuantity !== undefined &&
                                Number(it.receivedQuantity) < Number(it.quantity);
                              return (
                                <span
                                  key={idx}
                                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold border ${
                                    isShort
                                      ? 'bg-amber-50 border-amber-300 text-amber-900'
                                      : 'bg-slate-50 border-slate-200 text-slate-800'
                                  }`}
                                >
                                  {it.imageUrl && (
                                    <img
                                      src={it.imageUrl}
                                      alt={it.name}
                                      onClick={() => setPreviewImageUrl(it.imageUrl || null)}
                                      className="w-5 h-5 rounded object-cover border border-slate-300 cursor-pointer hover:scale-110 transition-transform"
                                      title="Click to enlarge item photo"
                                    />
                                  )}
                                  <span className="text-sky-600 font-black">
                                    {it.receivedQuantity !== undefined
                                      ? `${it.receivedQuantity}/${it.quantity}x`
                                      : `${it.quantity}x`}
                                  </span>
                                  <span className="truncate max-w-[200px]">{it.name}</span>
                                  <span className="text-[10px] text-slate-400">({it.unit})</span>
                                  {it.currentStockOnHand !== undefined && (
                                    <span
                                      className="text-[10px] font-extrabold px-1.5 py-0.2 rounded bg-emerald-50 text-emerald-800 border border-emerald-200"
                                      title="Storefront stock balance reported at the time of ordering"
                                    >
                                      Stock left: {it.currentStockOnHand}
                                    </span>
                                  )}
                                  {!it.catalogItemId && (
                                    <span className="text-[9px] font-black uppercase px-1 py-0.2 rounded bg-amber-100 text-amber-800">
                                      Custom
                                    </span>
                                  )}
                                </span>
                              );
                            })}
                          </div>

                          {/* Attached Delivery Receipts / Invoices Preview */}
                          {Array.isArray(order.receiptImageUrls) && order.receiptImageUrls.length > 0 && (
                            <div className="flex items-center gap-2 pt-1">
                              <span className="text-[11px] font-bold text-emerald-700 flex items-center gap-1">
                                <Receipt size={12} />
                                <span>Delivery Receipts / Invoices ({order.receiptImageUrls.length}):</span>
                              </span>
                              <div className="flex items-center gap-1.5">
                                {order.receiptImageUrls.map((url, rIdx) => (
                                  <img
                                    key={rIdx}
                                    src={url}
                                    alt={`Receipt ${rIdx + 1}`}
                                    onClick={() => setPreviewImageUrl(url)}
                                    className="w-8 h-8 rounded-lg object-cover border border-emerald-300 cursor-pointer hover:opacity-80 shadow-2xs"
                                    title="Click to view delivery receipt / invoice"
                                  />
                                ))}
                              </div>
                            </div>
                          )}

                          {order.notes && (
                            <p className="text-xs text-slate-500 italic bg-slate-50 p-2 rounded-lg border border-slate-100">
                              "{order.notes}"
                            </p>
                          )}

                          {order.adminNotes && (
                            <div className="flex items-start gap-1.5 text-xs text-indigo-900 bg-indigo-50/70 p-2 rounded-lg border border-indigo-100">
                              <ShieldCheck size={14} className="text-indigo-600 shrink-0 mt-0.5" />
                              <div>
                                <span className="font-bold">Admin Processing Note:</span> {order.adminNotes}
                              </div>
                            </div>
                          )}
                        </div>

                        {/* Right: Estimated Cost & Actions */}
                        <div className="flex sm:flex-col items-center sm:items-end justify-between gap-3 shrink-0 pt-3 lg:pt-0 border-t sm:border-t-0 border-slate-100">
                          <div className="text-left sm:text-right">
                            <div className="text-xs text-slate-400 font-semibold">Total Items</div>
                            <div className="text-base font-black text-slate-900">
                              {order.totalItemsCount}{' '}
                              <span className="text-xs font-semibold text-slate-500">items</span>
                            </div>
                            {displayCost > 0 && (
                              <div className="text-xs font-bold text-sky-700">
                                {order.actualTotalCost !== undefined && order.actualTotalCost > 0
                                  ? `Actual ฿${order.actualTotalCost.toLocaleString()}`
                                  : `Est. ฿${order.totalEstimatedCost.toLocaleString()}`}
                              </div>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5 flex-wrap justify-end">
                            {/* Quick Processing Actions (Admin / CSO) */}
                            {canProcessOrder && order.status === 'pending' && (
                              <Button
                                size="sm"
                                onClick={() => handleQuickStatusChange(order, 'approved')}
                                className="h-8 px-2.5 bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs rounded-xl shadow-xs gap-1 cursor-pointer"
                                title="Approve Order (อนุมัติคำสั่งซื้อ)"
                              >
                                <CheckCircle2 size={13} />
                                <span>Approve (อนุมัติ)</span>
                              </Button>
                            )}

                            {canProcessOrder && order.status === 'approved' && (
                              <Button
                                size="sm"
                                onClick={() => handleQuickStatusChange(order, 'processing')}
                                className="h-8 px-2.5 bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs rounded-xl shadow-xs gap-1 cursor-pointer"
                                title="Mark Processing with Vendor (กำลังสั่งร้านค้า)"
                              >
                                <RefreshCw size={13} />
                                <span>Mark Processing</span>
                              </Button>
                            )}

                            {canProcessOrder && order.status === 'processing' && (
                              <Button
                                size="sm"
                                onClick={() => handleQuickStatusChange(order, 'dispatched')}
                                className="h-8 px-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-xl shadow-xs gap-1 cursor-pointer"
                                title="Mark Dispatched / In Transit (จัดส่งแล้ว)"
                              >
                                <Truck size={13} />
                                <span>Mark Dispatched</span>
                              </Button>
                            )}

                            {(order.status === 'dispatched' ||
                              (canProcessOrder &&
                                (order.status === 'approved' || order.status === 'processing'))) && (
                              <Button
                                size="sm"
                                onClick={() => handleOpenReceiveModal(order)}
                                className="h-8 px-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl shadow-xs gap-1 cursor-pointer"
                                title="Verify & Confirm Received at Branch (ตรวจรับของจริง & แนบบิล)"
                              >
                                <Check size={13} />
                                <span>Verify & Receive (ตรวจรับของ)</span>
                              </Button>
                            )}

                            {/* 1-Click Send PO to Telegram (Purchase Document) */}
                            {canProcessOrder && order.status !== 'cancelled' && (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => handleSendOrderToTelegram(order)}
                                disabled={sendingTelegramOrderId === order.id}
                                className="h-8 px-2.5 text-xs font-bold rounded-xl border-sky-200 bg-sky-50/70 text-sky-700 hover:bg-sky-100 gap-1 cursor-pointer"
                                title="Send PO to Telegram Group (Purchase Document)"
                              >
                                <Send size={12} />
                                <span>
                                  {sendingTelegramOrderId === order.id ? 'Sending...' : 'Telegram PO'}
                                </span>
                              </Button>
                            )}

                            {/* 1-Click Copy PO Text for Vendor LINE */}
                            {canProcessOrder && order.status !== 'cancelled' && (
                              <button
                                type="button"
                                onClick={() => handleCopyPoForVendorLine(order)}
                                className="h-8 px-2 flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-xl transition-colors cursor-pointer"
                                title="Copy formatted PO text for Vendor LINE OA (คัดลอกข้อความใบสั่งซื้อส่ง LINE ร้านค้า)"
                              >
                                <MessageSquare size={12} />
                                <span className="hidden sm:inline">Copy LINE PO</span>
                              </button>
                            )}

                            {/* 1-Click Record to Petty Cash */}
                            {!order.pettyCashTxId && order.status !== 'cancelled' && (
                              <button
                                type="button"
                                onClick={() => handleOpenPettyCashModal(order)}
                                className="h-8 px-2.5 flex items-center gap-1 text-[11px] font-bold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-xl transition-colors cursor-pointer"
                                title="Record expense to Petty Cash (บันทึกตัดจ่ายเงินสดย่อย)"
                              >
                                <Wallet size={12} />
                                <span>Petty Cash (เบิกเงินสดย่อย)</span>
                              </button>
                            )}

                            {/* Repeat / Duplicate Order Button */}
                            {canOpenOrderModal && (
                              <button
                                type="button"
                                onClick={() => handleRepeatOrder(order)}
                                className="h-8 px-2.5 flex items-center gap-1 text-[11px] font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-xl transition-colors cursor-pointer"
                                title="Repeat / Reorder these items (สั่งซ้ำรายการชุดนี้)"
                              >
                                <Copy size={12} />
                                <span>Repeat (สั่งซ้ำ)</span>
                              </button>
                            )}

                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => setSelectedOrderForView(order)}
                              className="h-8 px-2.5 text-xs font-bold rounded-xl border-slate-200 text-slate-700 hover:bg-slate-50 gap-1 cursor-pointer"
                            >
                              <Eye size={13} />
                              <span>Details</span>
                            </Button>

                            <button
                              type="button"
                              onClick={() => setSelectedOrderForPrint(order)}
                              className="w-8 h-8 flex items-center justify-center text-slate-400 hover:text-slate-800 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
                              title="Print Order Slip"
                            >
                              <Printer size={14} />
                            </button>

                            {isAdmin && (
                              <button
                                type="button"
                                onClick={() => handleDeleteOrder(order.id, order.orderNumber)}
                                className="w-8 h-8 flex items-center justify-center text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-xl transition-colors cursor-pointer"
                                title="Delete Order"
                              >
                                <Trash2 size={14} />
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    </motion.div>
                  );
                })}
              </AnimatePresence>
            </div>
          )}
        </>
      )}

      {/* ======================================================== */}
      {/* VIEW TAB 1.5: BRANCH STOCK (สต็อกประจำสาขา)              */}
      {/* ======================================================== */}
      {viewTab === 'stock' && (
        <div className="space-y-4">
          {/* Stock KPI Cards */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
            <div
              onClick={() => setStockStatusFilter('all')}
              className={`bg-white rounded-2xl border p-4 shadow-2xs cursor-pointer transition-all hover:shadow-md ${
                stockStatusFilter === 'all'
                  ? 'border-sky-500 ring-2 ring-sky-500/20 bg-sky-50/10'
                  : 'border-slate-200/80 border-t-4 border-t-sky-500'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                  Tracked Branch Supplies
                </span>
                <span className="p-1.5 rounded-lg bg-sky-50 text-sky-600">
                  <Boxes size={14} />
                </span>
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-2xl font-black text-slate-900">{stockStats.total}</span>
                <span className="text-xs text-slate-500 font-semibold">items</span>
              </div>
              <p className="text-[11px] text-slate-500 mt-1 font-medium">
                {shops.find((s) => s.id === effectiveStockBranchId)?.name || 'Selected Branch'}
              </p>
            </div>

            <div
              onClick={() => setStockStatusFilter('all')}
              className="bg-white rounded-2xl border border-slate-200/80 border-t-4 border-t-emerald-500 p-4 shadow-2xs cursor-pointer"
            >
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                  Healthy Stock (ปกติ)
                </span>
                <span className="p-1.5 rounded-lg bg-emerald-50 text-emerald-600">
                  <CheckCircle2 size={14} />
                </span>
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-2xl font-black text-emerald-600">{stockStats.normal}</span>
                <span className="text-xs text-emerald-700 font-semibold">items</span>
              </div>
              <p className="text-[11px] text-slate-500 mt-1 font-medium">Above minimum threshold</p>
            </div>

            <div
              onClick={() => setStockStatusFilter(stockStatusFilter === 'low' ? 'all' : 'low')}
              className={`bg-white rounded-2xl border p-4 shadow-2xs cursor-pointer transition-all hover:shadow-md ${
                stockStatusFilter === 'low'
                  ? 'border-amber-500 ring-2 ring-amber-500/20 bg-amber-50/20'
                  : 'border-slate-200/80 border-t-4 border-t-amber-500'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                  Low Stock Alert (ใกล้หมด)
                </span>
                <span className="p-1.5 rounded-lg bg-amber-50 text-amber-600">
                  <AlertTriangle size={14} />
                </span>
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-2xl font-black text-amber-600">{stockStats.low}</span>
                <span className="text-xs text-amber-700 font-semibold">low</span>
              </div>
              <p className="text-[11px] text-slate-500 mt-1 font-medium">Should reorder soon</p>
            </div>

            <div
              onClick={() => setStockStatusFilter(stockStatusFilter === 'out' ? 'all' : 'out')}
              className={`bg-white rounded-2xl border p-4 shadow-2xs cursor-pointer transition-all hover:shadow-md ${
                stockStatusFilter === 'out'
                  ? 'border-rose-500 ring-2 ring-rose-500/20 bg-rose-50/20'
                  : 'border-slate-200/80 border-t-4 border-t-rose-500'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                  Out of Stock (หมดสต็อก)
                </span>
                <span className="p-1.5 rounded-lg bg-rose-50 text-rose-600">
                  <AlertCircle size={14} />
                </span>
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-2xl font-black text-rose-600">{stockStats.out}</span>
                <span className="text-xs text-rose-700 font-semibold">depleted</span>
              </div>
              <p className="text-[11px] text-slate-500 mt-1 font-medium">Immediate restock needed</p>
            </div>
          </div>

          {/* Stock Filter & Branch Selector Bar */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs space-y-3">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="relative flex-1">
                <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <Input
                  value={stockSearchQuery}
                  onChange={(e) => setStockSearchQuery(e.target.value)}
                  placeholder="Search branch stock items by English or Thai name (ค้นหาสินค้าในสต็อกสาขา)..."
                  className="pl-9 h-10 text-xs bg-slate-50 border-slate-200 rounded-xl focus:bg-white"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {isAdmin || canProcessOrder ? (
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-bold text-slate-500">Branch (สาขา):</span>
                    <select
                      value={stockBranchId}
                      onChange={(e) => setStockBranchId(e.target.value)}
                      className="h-10 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-bold text-slate-800"
                    >
                      <option value="ONLINE">Online Central Dispatch</option>
                      {shops.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div className="h-10 rounded-xl border border-slate-200 bg-slate-50 px-3 flex items-center gap-1.5 text-xs font-bold text-slate-700">
                    <Store size={14} className="text-sky-600" />
                    <span>
                      {shops.find((s) => s.id === effectiveStockBranchId)?.name || 'My Branch'}
                    </span>
                    <span className="text-[10px] text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded font-black">
                      My Outlet
                    </span>
                  </div>
                )}

                {canOpenOrderModal && (stockStats.low > 0 || stockStats.out > 0) && (
                  <Button
                    size="sm"
                    onClick={handleOrderAllLowStock}
                    className="h-10 px-4 bg-amber-600 hover:bg-amber-700 text-white font-extrabold text-xs rounded-xl gap-1.5 cursor-pointer"
                  >
                    <ShoppingBag size={14} />
                    <span>Order Low Stock ({stockStats.low + stockStats.out} รายการใกล้หมด)</span>
                  </Button>
                )}
              </div>
            </div>

            {/* Category Filter Pills */}
            <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setStockCategoryFilter('all')}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  stockCategoryFilter === 'all'
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                All Categories
              </button>
              {Object.entries(SUPPLY_CATEGORY_LABELS).map(([catKey, label]) => (
                <button
                  key={catKey}
                  type="button"
                  onClick={() => setStockCategoryFilter(catKey)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                    stockCategoryFilter === catKey
                      ? 'bg-sky-700 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  <span>{label.icon}</span>
                  <span>{label.en}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Stock Items Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {branchStockViewList.map((row) => {
              const { catalogItem: item, quantity, minStock, isLow, isOut } = row;
              const catCfg = SUPPLY_CATEGORY_LABELS[item.category] || SUPPLY_CATEGORY_LABELS.other;

              return (
                <div
                  key={item.id}
                  className={`bg-white rounded-2xl border p-4 shadow-2xs transition-all flex flex-col justify-between gap-3 ${
                    isOut
                      ? 'border-rose-300 bg-rose-50/20'
                      : isLow
                      ? 'border-amber-300 bg-amber-50/15'
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md bg-slate-100 text-slate-700">
                        <span>{catCfg.icon}</span>
                        <span>{catCfg.en}</span>
                      </span>

                      {isOut ? (
                        <Badge className="bg-rose-600 text-white font-black text-[10px] gap-1 animate-pulse">
                          <AlertTriangle size={11} /> Out of Stock (หมดสต็อก)
                        </Badge>
                      ) : isLow ? (
                        <Badge className="bg-amber-100 text-amber-800 border-amber-300 font-black text-[10px] gap-1">
                          <AlertCircle size={11} /> Low Stock ≤ {minStock} (ใกล้หมด)
                        </Badge>
                      ) : (
                        <Badge className="bg-emerald-50 text-emerald-700 border-emerald-200 font-bold text-[10px] gap-1">
                          <CheckCircle2 size={11} /> In Stock (ปกติ)
                        </Badge>
                      )}
                    </div>

                    <div>
                      <h4 className="text-sm font-black text-slate-900 leading-snug">{item.name}</h4>
                      <p className="text-xs text-slate-500 mt-0.5">{item.nameTh}</p>
                    </div>

                    {/* Stock Counter Box */}
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center justify-between">
                      <div>
                        <span className="text-[10px] font-bold uppercase text-slate-400 block">
                          Current Stock (คงเหลือในสาขา)
                        </span>
                        <div className="flex items-baseline gap-1.5 mt-0.5">
                          <span
                            className={`text-2xl font-black ${
                              isOut
                                ? 'text-rose-600'
                                : isLow
                                ? 'text-amber-600'
                                : 'text-slate-900'
                            }`}
                          >
                            {quantity}
                          </span>
                          <span className="text-xs font-bold text-slate-500">
                            {item.defaultUnit}
                          </span>
                        </div>
                        <span className="text-[10px] text-slate-400">
                          Min Alert (จุดเตือนขั้นต่ำ): <strong>{minStock}</strong>
                        </span>
                      </div>

                      {/* Quick -1 / +1 Buttons */}
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleQuickAdjustStock(item, quantity, minStock, -1)}
                          disabled={quantity <= 0}
                          className="h-9 px-2.5 rounded-xl bg-white border border-slate-200 hover:bg-rose-50 hover:border-rose-200 hover:text-rose-700 font-extrabold text-xs text-slate-700 shadow-2xs transition-colors cursor-pointer disabled:opacity-40"
                          title="Deduct 1 unit used (-1 ใช้ไป)"
                        >
                          -1 Use (ใช้)
                        </button>
                        <button
                          type="button"
                          onClick={() => handleQuickAdjustStock(item, quantity, minStock, 1)}
                          className="h-9 px-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-extrabold text-xs shadow-2xs transition-colors cursor-pointer"
                          title="Add 1 unit received (+1 รับเข้า)"
                        >
                          +1 Add (รับ)
                        </button>
                      </div>
                    </div>

                    {row.updatedAt && (
                      <div className="text-[10px] text-slate-400 flex items-center justify-between">
                        <span>
                          Updated: {new Date(row.updatedAt).toLocaleDateString('en-GB')}{' '}
                          {row.updatedBy ? `by ${row.updatedBy}` : ''}
                        </span>
                        {row.lastNote && <span className="italic truncate max-w-[140px]">{row.lastNote}</span>}
                      </div>
                    )}
                  </div>

                  <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        setAdjustingStockItem({
                          catalogItem: item,
                          quantity,
                          minStock,
                          note: '',
                        })
                      }
                      className="h-7 px-2.5 text-[11px] font-bold rounded-lg border-slate-200 text-slate-700 hover:bg-slate-100 gap-1 cursor-pointer"
                    >
                      <SlidersHorizontal size={11} />
                      <span>Adjust / Min Alert (นับสต็อก)</span>
                    </Button>

                    {canOpenOrderModal && (
                      <Button
                        size="sm"
                        onClick={() => {
                          setOrderBranchId(effectiveStockBranchId);
                          handleAddCatalogItem(item);
                          setIsCreateOpen(true);
                        }}
                        className="h-7 px-2.5 text-[11px] font-bold rounded-lg bg-indigo-50 hover:bg-indigo-600 text-indigo-700 hover:text-white transition-colors cursor-pointer"
                      >
                        + Reorder (สั่งเพิ่ม)
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* VIEW TAB 1.8: BRANCH ORDER & USAGE REPORT (รายงานการเบิก/ใช้) */}
      {/* ======================================================== */}
      {viewTab === 'report' && (
        <div className="space-y-5">
          {/* Filter & Controls Bar */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-extrabold text-slate-700 flex items-center gap-1.5 mr-1">
                <Calendar size={14} className="text-indigo-600" />
                <span>Period (ช่วงเวลา):</span>
              </span>
              {[
                { id: 'this_month', label: 'This Month (เดือนนี้)' },
                { id: '30days', label: 'Last 30 Days (30 วัน)' },
                { id: '7days', label: 'Last 7 Days (7 วัน)' },
                { id: 'all', label: 'All Time (ทั้งหมด)' },
              ].map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setReportPeriod(p.id as any)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    reportPeriod === p.id
                      ? 'bg-indigo-600 text-white shadow-2xs'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {p.label}
                </button>
              ))}

              {/* Specific Month Picker (YYYY-MM) */}
              <div className="flex items-center gap-1.5 pl-1 border-l border-slate-200">
                <span className="text-[11px] font-bold text-slate-500">Select Month:</span>
                <select
                  value={reportPeriod === 'specific_month' ? selectedReportMonthKey : ''}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val) {
                      setSelectedReportMonthKey(val);
                      setReportPeriod('specific_month');
                    } else {
                      setReportPeriod('this_month');
                    }
                  }}
                  className={`h-8 rounded-xl border px-2.5 text-xs font-bold cursor-pointer ${
                    reportPeriod === 'specific_month'
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-slate-50 text-slate-700 border-slate-200'
                  }`}
                >
                  <option value="">-- Pick Month (เลือกเดือน) --</option>
                  {reportAnalytics.sortedMonthKeys.map((mk) => (
                    <option key={mk} value={mk} className="bg-white text-slate-900">
                      📅 {mk}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {isAdmin || canProcessOrder ? (
                <select
                  value={reportBranchFilter}
                  onChange={(e) => setReportBranchFilter(e.target.value)}
                  className="h-9 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-bold text-slate-800"
                >
                  <option value="all">All Branches (เปรียบเทียบทุกสาขา)</option>
                  <option value="ONLINE">Online Central Dispatch</option>
                  {shops.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              ) : (
                <div className="h-9 rounded-xl border border-slate-200 bg-slate-50 px-3 flex items-center gap-1.5 text-xs font-bold text-slate-700">
                  <Store size={13} className="text-sky-600" />
                  <span>
                    {shops.find((s) => s.id === currentUser?.branchId)?.name || 'My Branch'}
                  </span>
                </div>
              )}

              <select
                value={reportCategoryFilter}
                onChange={(e) => setReportCategoryFilter(e.target.value)}
                className="h-9 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-bold text-slate-800"
              >
                <option value="all">All Categories (ทุกหมวดหมู่)</option>
                {Object.entries(SUPPLY_CATEGORY_LABELS).map(([k, cfg]) => (
                  <option key={k} value={k}>
                    {cfg.icon} {cfg.en} ({cfg.th})
                  </option>
                ))}
              </select>

              <Button
                size="sm"
                variant="outline"
                onClick={handleExportReportCsv}
                className="h-9 px-3 rounded-xl border-emerald-300 bg-emerald-50/70 text-emerald-800 hover:bg-emerald-100 text-xs font-bold gap-1.5 cursor-pointer"
              >
                <Download size={13} />
                <span>Export CSV</span>
              </Button>
            </div>
          </div>

          {/* Executive KPI Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="bg-white rounded-2xl border border-slate-200/80 border-t-4 border-t-indigo-500 p-4 shadow-2xs">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                  Total Ordered (ยอดสั่งเบิกรวม)
                </span>
                <span className="p-1.5 rounded-lg bg-indigo-50 text-indigo-600">
                  <ShoppingBag size={14} />
                </span>
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-2xl font-black text-slate-900">
                  {reportAnalytics.totals.orderedQty.toLocaleString()}
                </span>
                <span className="text-xs font-semibold text-slate-500">
                  units ({reportAnalytics.totals.ordersCount} orders)
                </span>
              </div>
              <p className="text-xs text-indigo-700 font-bold mt-1">
                Ordered Cost (มูลค่าเบิก): ฿{reportAnalytics.totals.orderedCost.toLocaleString()}
              </p>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200/80 border-t-4 border-t-emerald-500 p-4 shadow-2xs">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                  Total Received (รับเข้าสต็อกแล้ว)
                </span>
                <span className="p-1.5 rounded-lg bg-emerald-50 text-emerald-600">
                  <ArrowDownRight size={14} />
                </span>
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-2xl font-black text-emerald-600">
                  {reportAnalytics.totals.receivedQty.toLocaleString()}
                </span>
                <span className="text-xs font-semibold text-emerald-700">units received</span>
              </div>
              <p className="text-[11px] text-slate-500 mt-1">
                From completed POs & manual restocks (รับเข้าจริง)
              </p>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200/80 border-t-4 border-t-rose-500 p-4 shadow-2xs">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                  Actual Used (ยอดตัดใช้จริง)
                </span>
                <span className="p-1.5 rounded-lg bg-rose-50 text-rose-600">
                  <ArrowUpRight size={14} />
                </span>
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-2xl font-black text-rose-600">
                  {reportAnalytics.totals.usedQty.toLocaleString()}
                </span>
                <span className="text-xs font-semibold text-rose-700">units consumed</span>
              </div>
              <p className="text-xs text-rose-700 font-bold mt-1">
                Used Cost (ต้นทุนใช้จริง): ฿{reportAnalytics.totals.usedCost.toLocaleString()}
              </p>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200/80 border-t-4 border-t-sky-500 p-4 shadow-2xs">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                  Remaining Stock (คงเหลือปัจจุบัน)
                </span>
                <span className="p-1.5 rounded-lg bg-sky-50 text-sky-600">
                  <Store size={14} />
                </span>
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-2xl font-black text-sky-700">
                  {reportAnalytics.totals.currentStockQty.toLocaleString()}
                </span>
                <span className="text-xs font-semibold text-slate-500">units on hand</span>
              </div>
              <p className="text-xs text-sky-700 font-bold mt-1">
                Stock Value (มูลค่าคงเหลือ): ~฿{reportAnalytics.totals.currentStockValue.toLocaleString()}
              </p>
            </div>
          </div>

          {/* ================================================================= */}
          {/* MONTHLY AVERAGE CHEMICAL SPENDING vs OTHER SUPPLIES DASHBOARD     */}
          {/* ================================================================= */}
          <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-sky-950 text-white rounded-2xl p-5 shadow-lg space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="p-1.5 rounded-lg bg-sky-500/20 text-sky-300 border border-sky-400/30">
                    <Droplets size={16} />
                  </span>
                  <h3 className="text-sm sm:text-base font-black text-white">
                    Monthly Chemical & Supply Consumption Intelligence (วิเคราะห์ค่าใช้จ่ายน้ำยาซักรีดและอุปกรณ์เฉลี่ยต่อเดือน)
                  </h3>
                </div>
                <p className="text-xs text-sky-200/80 mt-0.5">
                  Understand average monthly spending on laundry chemicals (detergents, softeners, stain removers, dry clean solvents) vs packaging & store supplies across {reportAnalytics.activeMonthsCount} active month(s).
                </p>
              </div>
              <Button
                size="sm"
                onClick={handleOpenMonthlyStockSheet}
                className="h-9 px-3.5 bg-emerald-500 hover:bg-emerald-600 text-white font-extrabold text-xs rounded-xl gap-1.5 shrink-0 cursor-pointer shadow-md"
              >
                <ClipboardCheck size={14} />
                <span>Update Storefront Stock & Save Monthly Record</span>
              </Button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {/* Card 1: Avg Monthly Chemical Spend */}
              <div className="rounded-xl bg-white/10 backdrop-blur-xs border border-sky-400/30 p-3.5 space-y-1">
                <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-wider text-sky-300">
                  <span>Avg. Monthly Chemical Spend</span>
                  <span>💧 Chemicals Only</span>
                </div>
                <div className="text-2xl font-black text-white">
                  ฿{reportAnalytics.avgMonthlyChemicalSpend.toLocaleString()}
                  <span className="text-xs font-semibold text-sky-200 ml-1">/ month</span>
                </div>
                <div className="text-[11px] text-sky-200/90 flex items-center justify-between pt-0.5">
                  <span>ค่าเฉลี่ยเฉพาะน้ำยาซักรีดต่อเดือน</span>
                  <span className="px-1.5 py-0.2 rounded bg-sky-500/30 text-sky-200 font-black text-[10px]">
                    {reportAnalytics.chemicalSharePct}% of total
                  </span>
                </div>
              </div>

              {/* Card 2: Selected Period Chemical Spend */}
              <div className="rounded-xl bg-white/10 backdrop-blur-xs border border-white/15 p-3.5 space-y-1">
                <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-wider text-emerald-300">
                  <span>Chemical Spend (Selected Period)</span>
                  <span>✨ Active Filter</span>
                </div>
                <div className="text-2xl font-black text-emerald-300">
                  ฿{reportAnalytics.periodChemicalSpend.toLocaleString()}
                </div>
                <div className="text-[11px] text-slate-300">
                  ยอดใช้น้ำยาซัก/ปรับผ้านุ่ม/ขจัดคราบในช่วงเวลาที่เลือก
                </div>
              </div>

              {/* Card 3: Avg Monthly Packaging & Store Supplies */}
              <div className="rounded-xl bg-white/10 backdrop-blur-xs border border-white/15 p-3.5 space-y-1">
                <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-wider text-amber-300">
                  <span>Avg. Monthly Packaging & Store</span>
                  <span>🛍️ Bags / Hangers</span>
                </div>
                <div className="text-2xl font-black text-amber-300">
                  ฿{reportAnalytics.avgMonthlyNonChemicalSpend.toLocaleString()}
                  <span className="text-xs font-semibold text-amber-200 ml-1">/ month</span>
                </div>
                <div className="text-[11px] text-slate-300">
                  ค่าเฉลี่ยถุง ไม้แขวน แท็ก และอุปกรณ์หน้าร้านต่อเดือน
                </div>
              </div>

              {/* Card 4: Avg Monthly Total Supply Spend */}
              <div className="rounded-xl bg-white/10 backdrop-blur-xs border border-indigo-400/30 p-3.5 space-y-1">
                <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-wider text-indigo-200">
                  <span>Total Avg. Monthly Spend</span>
                  <span>📊 {reportAnalytics.activeMonthsCount} Month(s) Avg</span>
                </div>
                <div className="text-2xl font-black text-white">
                  ฿{reportAnalytics.avgMonthlyTotalSpend.toLocaleString()}
                  <span className="text-xs font-semibold text-indigo-200 ml-1">/ month</span>
                </div>
                <div className="text-[11px] text-indigo-200/90">
                  ค่าใช้จ่ายวัสดุสิ้นเปลืองเฉลี่ยรวมทุกหมวดต่อเดือน
                </div>
              </div>
            </div>
          </div>

          {/* ================================================================= */}
          {/* 0A. MONTH-BY-MONTH CONSUMPTION & CHEMICAL SPENDING TREND TABLE    */}
          {/* ================================================================= */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
              <div className="p-4 border-b border-slate-100 bg-slate-50/60 flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
                    <Calendar size={16} className="text-sky-600" />
                    <span>
                      Monthly Consumption & Chemical Spending History (สรุปยอดใช้น้ำยาและอุปกรณ์รายเดือน)
                    </span>
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Click any month row to filter the entire report to that month (คลิกเลือกเดือนเพื่อดูรายละเอียดเฉพาะเดือนนั้น)
                  </p>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 text-left">
                      <th className="py-2.5 px-4 font-extrabold uppercase text-[10px]">Month (เดือน)</th>
                      <th className="py-2.5 px-3 font-extrabold uppercase text-[10px] text-center">Top-Up Orders</th>
                      <th className="py-2.5 px-3 font-extrabold uppercase text-[10px] text-right">
                        💧 Chemical Spend (ค่าน้ำยา)
                      </th>
                      <th className="py-2.5 px-3 font-extrabold uppercase text-[10px] text-right">
                        🛍️ Packaging & Other
                      </th>
                      <th className="py-2.5 px-3 font-extrabold uppercase text-[10px] text-right">
                        Total Spend (รวม)
                      </th>
                      <th className="py-2.5 px-4 font-extrabold uppercase text-[10px] text-right">
                        Chem / Job
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {reportAnalytics.monthlyTrendRows.map((mRow) => {
                      const isSelectedMonth =
                        reportPeriod === 'specific_month' && selectedReportMonthKey === mRow.monthKey;
                      return (
                        <tr
                          key={mRow.monthKey}
                          onClick={() => {
                            setSelectedReportMonthKey(mRow.monthKey);
                            setReportPeriod('specific_month');
                          }}
                          className={`cursor-pointer transition-colors ${
                            isSelectedMonth
                              ? 'bg-indigo-50/90 font-bold'
                              : 'hover:bg-slate-50/80'
                          }`}
                        >
                          <td className="py-2.5 px-4 font-black text-slate-900 flex items-center gap-2">
                            <span className="font-mono text-xs">{mRow.monthKey}</span>
                            <span className="text-[11px] font-semibold text-slate-500">
                              ({mRow.monthLabel})
                            </span>
                            {mRow.storedSnapshotsCount > 0 && (
                              <span
                                className="px-1.5 py-0.2 rounded bg-emerald-100 text-emerald-800 text-[9px] font-black"
                                title="Stored storefront stock snapshot available"
                              >
                                ✓ Stored
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-center font-bold text-slate-700">
                            {mRow.ordersCount}
                          </td>
                          <td className="py-2.5 px-3 text-right font-black text-sky-700">
                            ฿{mRow.chemicalSpend.toLocaleString()}
                            <span className="block text-[10px] font-normal text-slate-400">
                              {mRow.chemicalUnits} units
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right font-bold text-slate-700">
                            ฿{mRow.nonChemicalSpend.toLocaleString()}
                            <span className="block text-[10px] font-normal text-slate-400">
                              {mRow.nonChemicalUnits} units
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right font-black text-slate-900">
                            ฿{mRow.totalSpend.toLocaleString()}
                          </td>
                          <td className="py-2.5 px-4 text-right font-bold text-emerald-700">
                            {mRow.laundryJobsCount > 0
                              ? `~฿${mRow.chemicalCostPerJob}/job`
                              : '-'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="bg-slate-900 text-white font-black text-xs">
                      <td className="py-2.5 px-4">
                        Monthly Average (ค่าเฉลี่ยต่อเดือน)
                      </td>
                      <td className="py-2.5 px-3 text-center text-slate-300">
                        {reportAnalytics.activeMonthsCount} mo.
                      </td>
                      <td className="py-2.5 px-3 text-right text-sky-300">
                        ฿{reportAnalytics.avgMonthlyChemicalSpend.toLocaleString()}/mo
                      </td>
                      <td className="py-2.5 px-3 text-right text-amber-300">
                        ฿{reportAnalytics.avgMonthlyNonChemicalSpend.toLocaleString()}/mo
                      </td>
                      <td className="py-2.5 px-3 text-right text-emerald-300">
                        ฿{reportAnalytics.avgMonthlyTotalSpend.toLocaleString()}/mo
                      </td>
                      <td className="py-2.5 px-4 text-right text-slate-300">
                        {reportAnalytics.chemicalSharePct}% Chem
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>

            {/* 0B. Category-by-Category Monthly Average Breakdown */}
            <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden flex flex-col">
              <div className="p-4 border-b border-slate-100 bg-slate-50/60">
                <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
                  <Droplets size={16} className="text-indigo-600" />
                  <span>
                    Category Spending & Monthly Average (แยกตามหมวดหมู่น้ำยา vs อุปกรณ์)
                  </span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Breakdown of chemical categories vs packaging & store supplies
                </p>
              </div>

              <div className="divide-y divide-slate-100 flex-1 overflow-y-auto">
                {reportAnalytics.categoryBreakdownRows.map((catRow) => {
                  const pct =
                    reportAnalytics.totalCategorySpend > 0
                      ? Math.round((catRow.effectiveSpend / reportAnalytics.totalCategorySpend) * 1000) / 10
                      : 0;
                  return (
                    <div
                      key={catRow.category}
                      onClick={() =>
                        setReportCategoryFilter(
                          reportCategoryFilter === catRow.category ? 'all' : catRow.category
                        )
                      }
                      className={`px-4 py-2.5 flex items-center justify-between gap-3 text-xs cursor-pointer transition-colors ${
                        reportCategoryFilter === catRow.category
                          ? 'bg-indigo-50/80'
                          : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span>{catRow.icon}</span>
                          <span className="font-black text-slate-900 truncate">
                            {catRow.labelEn}
                          </span>
                          <span
                            className={`text-[9px] font-black px-1.5 py-0.2 rounded uppercase ${
                              catRow.isChemicalGroup
                                ? 'bg-sky-100 text-sky-800 border border-sky-200'
                                : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {catRow.isChemicalGroup ? 'Chemical' : 'Store Supply'}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {catRow.labelTh} • {catRow.effectiveUnits.toLocaleString()} units ({pct}%)
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <div className="font-black text-slate-900">
                          ฿{catRow.effectiveSpend.toLocaleString()}
                        </div>
                        <div className="text-[10px] font-bold text-indigo-700">
                          Avg ~฿{catRow.avgMonthlySpend.toLocaleString()}/mo
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* ================================================================= */}
          {/* STORED MONTHLY STOREFRONT STOCK & CONSUMPTION RECORDS ARCHIVE     */}
          {/* ================================================================= */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
            <div className="p-4 border-b border-slate-100 bg-emerald-50/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
                  <ClipboardCheck size={16} className="text-emerald-600" />
                  <span>
                    Stored Monthly Storefront Stock & Top-Up Records Archive (คลังบันทึกยอดสต็อกหน้าร้านและสั่งเติมรายเดือนย้อนหลัง)
                  </span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Permanent monthly records submitted by storefront employees when updating stock balances and ordering top-up supplies ({reportAnalytics.filteredMonthlyRecords.length} stored record(s))
                </p>
              </div>
              <Button
                size="sm"
                onClick={handleOpenMonthlyStockSheet}
                className="h-8 px-3 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl gap-1.5 shrink-0 cursor-pointer"
              >
                <ClipboardCheck size={13} />
                <span>+ Submit / Update Monthly Stock Record</span>
              </Button>
            </div>

            {reportAnalytics.filteredMonthlyRecords.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 space-y-2.5">
                <ClipboardCheck size={28} className="mx-auto text-emerald-500/70" />
                <div className="font-bold text-slate-700">
                  No monthly storefront stock records stored for this filter yet (ยังไม่มีบันทึกปิดงวดสต็อกรายเดือนในตัวกรองนี้)
                </div>
                <p className="text-[11px] text-slate-400 max-w-lg mx-auto">
                  Whenever storefront employees update their current stock balance in <strong>Make Supply Order</strong> or submit a <strong>Monthly Storefront Stock Count</strong>, the monthly snapshot is automatically archived here for future reference.
                </p>
                <Button
                  size="sm"
                  onClick={handleOpenMonthlyStockSheet}
                  className="h-8 px-3.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl gap-1.5 cursor-pointer"
                >
                  <ClipboardCheck size={13} />
                  <span>Create This Month&apos;s Storefront Stock Record Now</span>
                </Button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 text-left">
                      <th className="py-2.5 px-4 font-extrabold uppercase text-[10px]">Month</th>
                      <th className="py-2.5 px-3 font-extrabold uppercase text-[10px]">Storefront Branch</th>
                      <th className="py-2.5 px-3 font-extrabold uppercase text-[10px]">Updated By</th>
                      <th className="py-2.5 px-3 font-extrabold uppercase text-[10px] text-right">
                        💧 Chemical Spend
                      </th>
                      <th className="py-2.5 px-3 font-extrabold uppercase text-[10px] text-right">
                        Total Consumed
                      </th>
                      <th className="py-2.5 px-3 font-extrabold uppercase text-[10px] text-right">
                        Top-Up Ordered
                      </th>
                      <th className="py-2.5 px-4 font-extrabold uppercase text-[10px] text-right">
                        Action
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {reportAnalytics.filteredMonthlyRecords.map((rec) => (
                      <tr key={rec.id} className="hover:bg-slate-50/80">
                        <td className="py-3 px-4 font-mono font-black text-slate-900">
                          {rec.monthKey}
                        </td>
                        <td className="py-3 px-3 font-bold text-slate-800">
                          {rec.branchName}
                        </td>
                        <td className="py-3 px-3 text-slate-600">
                          <span className="font-bold text-slate-800">{rec.submittedByName}</span>
                          <span className="block text-[10px] text-slate-400">
                            {new Date(rec.updatedAt).toLocaleString('en-GB', {
                              day: 'numeric',
                              month: 'short',
                              year: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-right font-black text-sky-700">
                          ฿{(rec.chemicalConsumedCost || rec.chemicalTopUpOrderedCost || 0).toLocaleString()}
                        </td>
                        <td className="py-3 px-3 text-right font-bold text-rose-700">
                          {rec.totalConsumedUnits} units (฿{(rec.totalConsumedCost || 0).toLocaleString()})
                        </td>
                        <td className="py-3 px-3 text-right font-bold text-indigo-700">
                          +{rec.totalTopUpOrderedUnits} units (฿{(rec.totalTopUpOrderedCost || 0).toLocaleString()})
                          {rec.linkedOrderNumber && (
                            <span className="block text-[10px] font-mono text-slate-400">
                              #{rec.linkedOrderNumber}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setViewingMonthlyRecord(rec)}
                            className="h-7 px-2.5 text-[11px] font-bold rounded-lg gap-1 cursor-pointer"
                          >
                            <Eye size={12} />
                            <span>View Record</span>
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* 1. Branch-by-Branch Comparison Table */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
            <div className="p-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-slate-50/60">
              <div>
                <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
                  <Building2 size={16} className="text-indigo-600" />
                  <span>
                    1. Branch Order vs Usage Summary (ตารางสรุปยอดเบิกและใช้รายสาขา)
                  </span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Compare ordered quantities, received stock, actual usage, and current on-hand balance by branch (เปรียบเทียบยอดเบิก-รับ-ใช้จริงรายสาขา)
                </p>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 text-left">
                    <th className="py-3 px-4 font-extrabold uppercase text-[10px]">Branch (สาขา)</th>
                    <th className="py-3 px-3 font-extrabold uppercase text-[10px] text-center">
                      Orders (ใบเบิก)
                    </th>
                    <th className="py-3 px-3 font-extrabold uppercase text-[10px] text-right">
                      Ordered Qty (เบิก)
                    </th>
                    <th className="py-3 px-3 font-extrabold uppercase text-[10px] text-right">
                      Ordered Cost (มูลค่าเบิก)
                    </th>
                    <th className="py-3 px-3 font-extrabold uppercase text-[10px] text-right">
                      Received (รับเข้า)
                    </th>
                    <th className="py-3 px-3 font-extrabold uppercase text-[10px] text-right">
                      Actual Used (ใช้จริง)
                    </th>
                    <th className="py-3 px-3 font-extrabold uppercase text-[10px] text-right">
                      Used Cost (ต้นทุนใช้)
                    </th>
                    <th className="py-3 px-3 font-extrabold uppercase text-[10px] text-right">
                      Cost / Laundry Job (ต้นทุนต่อบิลซัก)
                    </th>
                    <th className="py-3 px-3 font-extrabold uppercase text-[10px] text-right">
                      Current Stock (คงเหลือ)
                    </th>
                    <th className="py-3 px-4 font-extrabold uppercase text-[10px] text-center">
                      Status (สถานะ)
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {reportAnalytics.branchRows.map((row) => (
                    <tr key={row.branchId} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3 px-4 font-black text-slate-900 flex items-center gap-2">
                        <Store size={14} className="text-sky-600 shrink-0" />
                        <span>{row.branchName}</span>
                      </td>
                      <td className="py-3 px-3 text-center font-bold text-slate-700">
                        {row.ordersCount}
                      </td>
                      <td className="py-3 px-3 text-right font-extrabold text-indigo-700">
                        {row.orderedQty.toLocaleString()} units
                      </td>
                      <td className="py-3 px-3 text-right font-bold text-slate-800">
                        ฿{row.orderedCost.toLocaleString()}
                      </td>
                      <td className="py-3 px-3 text-right font-bold text-emerald-700">
                        +{row.receivedQty.toLocaleString()} units
                      </td>
                      <td className="py-3 px-3 text-right font-extrabold text-rose-600">
                        -{row.usedQty.toLocaleString()} units
                      </td>
                      <td className="py-3 px-3 text-right font-black text-rose-700">
                        ฿{row.usedCost.toLocaleString()}
                      </td>
                      <td className="py-3 px-3 text-right">
                        {row.laundryJobsCount > 0 ? (
                          <div>
                            <span
                              className={`font-black ${
                                row.costPerLaundryJob > 45
                                  ? 'text-rose-600'
                                  : row.costPerLaundryJob > 25
                                  ? 'text-amber-600'
                                  : 'text-emerald-700'
                              }`}
                            >
                              ~฿{row.costPerLaundryJob.toLocaleString()}/job
                            </span>
                            <span className="block text-[10px] text-slate-400">
                              ({row.laundryJobsCount.toLocaleString()} laundry jobs)
                            </span>
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-400 font-medium">
                            0 laundry jobs
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right font-black text-sky-700">
                        {row.currentStockQty.toLocaleString()} units
                        <span className="block text-[10px] font-medium text-slate-400">
                          (~฿{row.currentStockValue.toLocaleString()})
                        </span>
                      </td>
                      <td className="py-3 px-4 text-center">
                        {row.lowStockCount > 0 ? (
                          <button
                            type="button"
                            onClick={() => {
                              setStockBranchId(row.branchId);
                              setStockStatusFilter('low');
                              setViewTab('stock');
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-black bg-amber-100 text-amber-800 border border-amber-300 hover:bg-amber-200 cursor-pointer"
                          >
                            <AlertTriangle size={11} />
                            <span>{row.lowStockCount} Low (ใกล้หมด)</span>
                          </button>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            <CheckCircle2 size={11} /> Healthy (ปกติ)
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-slate-900 text-white font-black text-xs">
                    <td className="py-3 px-4">Total Summary (รวมทั้งหมด)</td>
                    <td className="py-3 px-3 text-center">{reportAnalytics.totals.ordersCount}</td>
                    <td className="py-3 px-3 text-right">
                      {reportAnalytics.totals.orderedQty.toLocaleString()} units
                    </td>
                    <td className="py-3 px-3 text-right text-sky-300">
                      ฿{reportAnalytics.totals.orderedCost.toLocaleString()}
                    </td>
                    <td className="py-3 px-3 text-right text-emerald-300">
                      +{reportAnalytics.totals.receivedQty.toLocaleString()} units
                    </td>
                    <td className="py-3 px-3 text-right text-rose-300">
                      -{reportAnalytics.totals.usedQty.toLocaleString()} units
                    </td>
                    <td className="py-3 px-3 text-right text-rose-300">
                      ฿{reportAnalytics.totals.usedCost.toLocaleString()}
                    </td>
                    <td className="py-3 px-3 text-right text-amber-300">
                      {reportAnalytics.totals.laundryJobsCount > 0
                        ? `~฿${(
                            Math.round(
                              ((reportAnalytics.totals.usedCost || reportAnalytics.totals.orderedCost) /
                                reportAnalytics.totals.laundryJobsCount) *
                                10
                            ) / 10
                          ).toLocaleString()}/job (${reportAnalytics.totals.laundryJobsCount} jobs)`
                        : '-'}
                    </td>
                    <td className="py-3 px-3 text-right text-sky-200">
                      {reportAnalytics.totals.currentStockQty.toLocaleString()} units
                    </td>
                    <td className="py-3 px-4 text-center text-[11px] text-slate-300">
                      ~฿{reportAnalytics.totals.currentStockValue.toLocaleString()}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          {/* 2. Item Breakdown & 3. Recent Stock Usage Log */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Section 2: Item Consumption Breakdown */}
            <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden flex flex-col">
              <div className="p-4 border-b border-slate-100 bg-slate-50/60">
                <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
                  <TrendingUp size={16} className="text-sky-600" />
                  <span>2. Consumption Breakdown by Item (สรุปยอดเบิกและใช้แยกตามสินค้า)</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Sorted by highest ordered & consumed value (เรียงตามมูลค่าการเบิกและใช้งานสูงสุด)
                </p>
              </div>

              <div className="divide-y divide-slate-100 max-h-96 overflow-y-auto custom-scrollbar">
                {reportAnalytics.itemRows.map(({ item, orderedQty, orderedCost, usedQty, usedCost }) => {
                  const catCfg = SUPPLY_CATEGORY_LABELS[item.category] || SUPPLY_CATEGORY_LABELS.other;
                  return (
                    <div
                      key={item.id}
                      className="p-3.5 flex items-center justify-between gap-3 hover:bg-slate-50 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span>{catCfg.icon}</span>
                          <span className="font-black text-slate-900 truncate">{item.name}</span>
                        </div>
                        <div className="text-[11px] text-slate-500 truncate mt-0.5">
                          {item.nameTh} • ฿{item.estimatedPrice} / {item.defaultUnit}
                        </div>
                      </div>

                      <div className="flex items-center gap-4 shrink-0 text-right">
                        <div>
                          <span className="text-[10px] font-bold text-slate-400 block uppercase">
                            Ordered (เบิก)
                          </span>
                          <span className="font-extrabold text-indigo-700">
                            {orderedQty} <span className="text-[10px] font-normal">({item.defaultUnit})</span>
                          </span>
                          <span className="block text-[10px] text-slate-500">
                            ฿{orderedCost.toLocaleString()}
                          </span>
                        </div>

                        <div className="pl-3 border-l border-slate-100">
                          <span className="text-[10px] font-bold text-slate-400 block uppercase">
                            Used (ใช้จริง)
                          </span>
                          <span className="font-extrabold text-rose-600">
                            {usedQty} <span className="text-[10px] font-normal">units</span>
                          </span>
                          <span className="block text-[10px] font-bold text-rose-700">
                            ฿{usedCost.toLocaleString()}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Section 3: Stock Usage & Movement Log */}
            <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden flex flex-col">
              <div className="p-4 border-b border-slate-100 bg-slate-50/60">
                <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
                  <History size={16} className="text-rose-600" />
                  <span>
                    3. Stock Usage & Movement Log (ประวัติการตัดสต็อกและรับเข้าล่าสุด)
                  </span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Audit log of "-1 Use", "+1 Add", stock counts, and completed PO receipts (บันทึกทุกครั้งที่มีการตัด/เพิ่มสต็อก)
                </p>
              </div>

              {reportAnalytics.periodMovements.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-400 space-y-2">
                  <History size={28} className="mx-auto text-slate-300" />
                  <div className="font-bold text-slate-600">
                    No stock movements recorded in this period (ยังไม่มีประวัติการเคลื่อนไหวสต็อก)
                  </div>
                  <p>
                    When branches click <strong>"-1 Use"</strong> or <strong>"Adjust Stock"</strong> in{' '}
                    <strong>Branch Stock</strong>, or when a Supply Order is marked Completed, logs will appear here.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-slate-100 max-h-96 overflow-y-auto custom-scrollbar">
                  {reportAnalytics.periodMovements.slice(0, 50).map((mov) => {
                    const isUsage = mov.deltaQty < 0;
                    const branchLabel =
                      shops.find((s) => s.id === mov.branchId)?.name ||
                      mov.branchName ||
                      mov.branchId;
                    return (
                      <div
                        key={mov.id}
                        className="p-3 flex items-center justify-between gap-3 hover:bg-slate-50 text-xs"
                      >
                        <div className="space-y-0.5 min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-800 font-bold text-[10px]">
                              {branchLabel}
                            </span>
                            <span className="font-extrabold text-slate-900 truncate">
                              {mov.itemName}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500 flex items-center gap-2 flex-wrap">
                            <span>
                              {new Date(mov.createdAt).toLocaleDateString('en-GB', {
                                day: 'numeric',
                                month: 'short',
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                            <span>• by {mov.userName}</span>
                            {mov.note && <span className="italic text-slate-400">({mov.note})</span>}
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-lg font-black text-xs ${
                              isUsage
                                ? 'bg-rose-50 text-rose-700 border border-rose-200'
                                : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            }`}
                          >
                            {mov.deltaQty > 0 ? `+${mov.deltaQty}` : mov.deltaQty} {mov.unit}
                          </span>
                          <div className="text-[10px] text-slate-400 mt-0.5">
                            Stock: {mov.previousQty} ➡️ <strong>{mov.newQty}</strong> (฿
                            {(mov.estimatedCostImpact || 0).toLocaleString()})
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* VIEW TAB 2: AVAILABLE ITEMS & CATALOG (CREATE ITEM PERM) */}
      {/* ======================================================== */}
      {viewTab === 'catalog' && (canCreateItem || canReviewPrice) && (
        <div className="space-y-4">
          {/* Catalog KPI Analytics Strip */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
            <div className="bg-white rounded-2xl border border-slate-200/80 border-t-4 border-t-sky-500 p-4 shadow-2xs">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                  Total Items in Catalog
                </span>
                <span className="p-1.5 rounded-lg bg-sky-50 text-sky-600">
                  <Boxes size={14} />
                </span>
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-2xl font-black text-slate-900">{catalogStats.total}</span>
                <span className="text-xs text-slate-400 font-semibold">supplies</span>
              </div>
              <p className="text-[11px] text-slate-500 mt-1 font-medium">All laundry chemicals & goods</p>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200/80 border-t-4 border-t-emerald-500 p-4 shadow-2xs">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                  Available for Order
                </span>
                <span className="p-1.5 rounded-lg bg-emerald-50 text-emerald-600">
                  <CheckCircle size={14} />
                </span>
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-2xl font-black text-emerald-600">{catalogStats.available}</span>
                <span className="text-xs text-emerald-700 font-semibold">active</span>
              </div>
              <p className="text-[11px] text-slate-500 mt-1 font-medium">Branches can place orders</p>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200/80 border-t-4 border-t-amber-500 p-4 shadow-2xs">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                  Disabled / Out of Stock
                </span>
                <span className="p-1.5 rounded-lg bg-amber-50 text-amber-600">
                  <XCircle size={14} />
                </span>
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-2xl font-black text-amber-600">{catalogStats.disabled}</span>
                <span className="text-xs text-amber-700 font-semibold">hidden</span>
              </div>
              <p className="text-[11px] text-slate-500 mt-1 font-medium">Closed for ordering</p>
            </div>

            <div
              onClick={handleOpenPriceReviewModal}
              className="bg-white rounded-2xl border border-slate-200/80 border-t-4 border-t-rose-500 p-4 shadow-2xs cursor-pointer hover:shadow-md transition-all"
            >
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                  6-Month Price Review Due
                </span>
                <span className="p-1.5 rounded-lg bg-rose-50 text-rose-600">
                  <Clock size={14} />
                </span>
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-2xl font-black text-rose-600">
                  {priceReviewSummary.actionRequiredItems.length}
                </span>
                <span className="text-xs text-rose-700 font-semibold">items due</span>
              </div>
              <p className="text-[11px] text-slate-500 mt-1 font-medium">Click to confirm/update prices</p>
            </div>
          </div>

          {/* Catalog Search & Category Filters */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="relative flex-1">
                <Search
                  size={15}
                  className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
                />
                <Input
                  value={catalogFilterSearch}
                  onChange={(e) => setCatalogFilterSearch(e.target.value)}
                  placeholder="Search supply items by English name, Thai name, or vendor..."
                  className="pl-9 h-10 text-xs bg-slate-50 border-slate-200 rounded-xl focus:bg-white"
                />
                {catalogFilterSearch && (
                  <button
                    onClick={() => setCatalogFilterSearch('')}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <select
                  value={catalogFilterAvailability}
                  onChange={(e) => setCatalogFilterAvailability(e.target.value as any)}
                  className="h-10 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-bold text-slate-700 focus:bg-white focus:outline-none"
                >
                  <option value="all">All Availability</option>
                  <option value="available">Available for Order Only</option>
                  <option value="disabled">Disabled / Out of Stock Only</option>
                </select>

                {canCreateItem && (
                  <Button
                    size="sm"
                    onClick={handleOpenCreateItemModal}
                    className="h-10 px-4 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs rounded-xl shadow-xs gap-1.5 cursor-pointer"
                  >
                    <Plus size={15} />
                    <span>+ Add Item</span>
                  </Button>
                )}
              </div>
            </div>

            {/* Category Filter Pills */}
            <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setCatalogFilterCategory('all')}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  catalogFilterCategory === 'all'
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                All Categories ({catalog.length})
              </button>
              {Object.entries(SUPPLY_CATEGORY_LABELS).map(([catKey, label]) => {
                const count = catalog.filter((i) => i.category === catKey).length;
                const isSelected = catalogFilterCategory === catKey;
                return (
                  <button
                    key={catKey}
                    type="button"
                    onClick={() => setCatalogFilterCategory(catKey)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                      isSelected
                        ? 'bg-sky-700 text-white shadow-xs'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    <span>{label.icon}</span>
                    <span>{label.en}</span>
                    <span
                      className={`text-[10px] px-1.5 py-0.2 rounded-full font-black ${
                        isSelected ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Catalog Items Management Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {filteredCatalogAdmin.map((item) => {
              const isAvailable = item.available !== false;
              const catCfg = SUPPLY_CATEGORY_LABELS[item.category] || SUPPLY_CATEGORY_LABELS.other;
              const reviewStatus = getSupplyItemPriceReviewStatus(item);

              return (
                <div
                  key={item.id}
                  className={`bg-white rounded-2xl border p-4 shadow-2xs transition-all flex flex-col justify-between gap-3 ${
                    reviewStatus.isDue
                      ? 'border-rose-300 ring-1 ring-rose-200'
                      : isAvailable
                      ? 'border-slate-200 hover:border-slate-300 hover:shadow-md'
                      : 'border-amber-300/80 bg-amber-50/20 opacity-85'
                  }`}
                >
                  <div className="space-y-2">
                    {/* Top Row: Category Badge & Availability Switch */}
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200">
                        <span>{catCfg.icon}</span>
                        <span>{catCfg.en}</span>
                      </span>

                      {/* 1-Click Available Toggle Switch */}
                      <button
                        type="button"
                        onClick={() => handleToggleItemAvailability(item)}
                        className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10.5px] font-extrabold transition-all cursor-pointer shadow-2xs ${
                          isAvailable
                            ? 'bg-emerald-500 text-white hover:bg-emerald-600'
                            : 'bg-slate-200 text-slate-600 hover:bg-slate-300'
                        }`}
                        title={
                          isAvailable
                            ? 'Item is available for branch order (Click to disable / out of stock)'
                            : 'Item is disabled / out of stock (Click to enable)'
                        }
                      >
                        <Power size={11} className={isAvailable ? 'animate-pulse' : ''} />
                        <span>{isAvailable ? 'Available (สั่งได้)' : 'Disabled (ปิดรับ)'}</span>
                      </button>
                    </div>

                    {/* Item Titles */}
                    <div>
                      <div className="flex items-start justify-between gap-1">
                        <h4 className="text-sm font-black text-slate-900 leading-snug">{item.name}</h4>
                        {item.popular && (
                          <span className="text-[9px] font-extrabold uppercase px-1.5 py-0.2 rounded bg-amber-100 text-amber-800 shrink-0 flex items-center gap-0.5">
                            <Star size={10} className="fill-amber-500 text-amber-500" />
                            <span>Popular</span>
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">{item.nameTh}</p>
                    </div>

                    {item.description && (
                      <p className="text-[11px] text-slate-400 line-clamp-2 leading-relaxed">
                        {item.description}
                      </p>
                    )}

                    {/* Metadata & Unit Price */}
                    <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs">
                      <div>
                        <span className="text-[10px] text-slate-400 font-bold block uppercase">
                          Default Unit
                        </span>
                        <span className="font-extrabold text-slate-700">{item.defaultUnit}</span>
                      </div>

                      <div className="text-right">
                        <span className="text-[10px] text-slate-400 font-bold block uppercase">
                          Estimated Cost
                        </span>
                        <span className="font-black text-sky-700">
                          {item.estimatedPrice > 0 ? `฿${item.estimatedPrice.toLocaleString()}` : 'Free / N/A'}
                        </span>
                      </div>
                    </div>

                    {/* 6-Month Price Review Status Strip */}
                    <div className="flex items-center justify-between text-[10px] pt-1">
                      <span className="text-slate-400">
                        Last price update: {reviewStatus.daysSinceUpdate}d ago (อัปเดตล่าสุด)
                      </span>
                      {reviewStatus.isDue ? (
                        <span className="font-black text-rose-600 bg-rose-50 border border-rose-200 px-1.5 py-0.5 rounded">
                          ⏰ Price Review Due (ครบ 6 เดือน)
                        </span>
                      ) : reviewStatus.isDueSoon ? (
                        <span className="font-bold text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded">
                          ⏳ Due in {reviewStatus.daysUntilDue}d (ใกล้ครบ)
                        </span>
                      ) : (
                        <span className="font-semibold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded">
                          ✓ Up to date ({reviewStatus.daysUntilDue}d left)
                        </span>
                      )}
                    </div>

                    {item.vendor && (
                      <div className="text-[10px] text-slate-400 font-medium">
                        Supplier: <span className="font-bold text-slate-600">{item.vendor}</span>
                      </div>
                    )}
                  </div>

                  {/* Actions Row */}
                  <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => handleToggleItemAvailability(item)}
                      className="text-xs font-bold text-slate-500 hover:text-slate-800 flex items-center gap-1 cursor-pointer"
                    >
                      {isAvailable ? 'Click to Disable' : 'Click to Enable'}
                    </button>

                    <div className="flex items-center gap-1">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleOpenEditItemModal(item)}
                        className="h-7 px-2.5 text-xs font-bold rounded-lg gap-1 border-slate-200 hover:bg-slate-100"
                        title="Edit Item Details / Update Price"
                      >
                        <Edit2 size={12} />
                        <span>Edit / Price</span>
                      </Button>

                      {canCreateItem && (
                        <button
                          type="button"
                          onClick={() => handleDeleteCatalogItem(item.id, item.name)}
                          className="w-7 h-7 flex items-center justify-center text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                          title="Delete Item"
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* 3. DIALOG: CREATE SUPPLY ORDER (FOR BRANCH USERS)        */}
      {/* ======================================================== */}
      <Dialog open={isCreateOpen} onOpenChange={setIsCreateOpen}>
        <DialogContent className="max-w-3xl p-0 overflow-hidden bg-white rounded-2xl border border-slate-200 shadow-2xl">
          <DialogHeader className="p-5 bg-gradient-to-r from-sky-900 to-indigo-950 text-white">
            <div className="flex items-center gap-2.5">
              <span className="p-2 rounded-xl bg-white/10 text-sky-300">
                <Droplets size={20} />
              </span>
              <div>
                <DialogTitle className="text-base sm:text-lg font-black text-white">
                  Chemicals & Laundry Supplies Order Form
                </DialogTitle>
                <p className="text-xs text-sky-200/80 mt-0.5">
                  ใบสั่งซื้อน้ำยาและอุปกรณ์ซักรีดสำหรับสาขา — ส่งตรงถึงแอดมินเพื่อจัดซื้อ
                </p>
              </div>
            </div>
          </DialogHeader>

          <div className="p-5 space-y-5 max-h-[75vh] overflow-y-auto custom-scrollbar">
            {/* Requester & Branch Strip */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 bg-slate-50 rounded-xl border border-slate-200/80">
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-600 flex items-center justify-between">
                  <span>Branch (สาขา) *</span>
                  {!isAdmin && !canProcessOrder && (
                    <span className="text-[10px] font-bold text-amber-600 flex items-center gap-0.5">
                      <Lock size={10} /> Locked to Outlet
                    </span>
                  )}
                </label>
                {isAdmin || canProcessOrder ? (
                  <select
                    value={orderBranchId}
                    onChange={(e) => setOrderBranchId(e.target.value)}
                    className="w-full h-9 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-bold text-slate-800 focus:outline-none"
                  >
                    <option value="ONLINE">Online Central Dispatch</option>
                    {shops.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="w-full h-9 rounded-xl border border-slate-200 bg-slate-100/90 px-3 flex items-center justify-between text-xs font-bold text-slate-800 shadow-2xs">
                    <span className="flex items-center gap-1.5 truncate">
                      <Store size={14} className="text-sky-600 shrink-0" />
                      <span className="truncate">
                        {shops.find((s) => s.id === (currentUser?.branchId || orderBranchId))?.name || 'Assigned Outlet'}
                      </span>
                    </span>
                    <span className="inline-flex items-center gap-1 text-[10px] font-black text-amber-700 bg-amber-100/80 px-2 py-0.5 rounded-full shrink-0">
                      <Lock size={10} /> My Outlet
                    </span>
                  </div>
                )}
                {!isAdmin && !canProcessOrder && (
                  <p className="text-[10px] text-slate-400 font-medium">
                    Orders can only be submitted for your assigned outlet.
                  </p>
                )}
              </div>

              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-600">Priority (ระดับความด่วน)</label>
                <select
                  value={orderPriority}
                  onChange={(e) => setOrderPriority(e.target.value as SupplyOrderPriority)}
                  className="w-full h-9 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-bold text-slate-800 focus:outline-none"
                >
                  <option value="normal">Normal Restock (3-5 days)</option>
                  <option value="urgent">Urgent (Low stock 1-2 days)</option>
                  <option value="critical">🚨 Critical / Out of Stock</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-600">Needed By Date (วันที่ต้องการ)</label>
                <Input
                  type="date"
                  value={neededByDate}
                  onChange={(e) => setNeededByDate(e.target.value)}
                  className="h-9 text-xs bg-white border-slate-200 rounded-xl"
                />
              </div>
            </div>

            {/* Catalog Selector & Custom Request */}
            <div className="space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                    <Sparkles size={14} className="text-sky-600" />
                    <span>
                      {canMakeOrder
                        ? 'Select Supplies from Catalog (Make Order / เลือกเบิกจากรายการมาตรฐาน)'
                        : 'Request Custom Supply Order (ขอสั่งซื้อรายการพิเศษนอก Catalog)'}
                    </span>
                  </h4>
                  <p className="text-[11px] text-slate-400">
                    {canMakeOrder
                      ? 'Showing items currently available for branch order'
                      : 'Specify custom items to request procurement approval'}
                  </p>
                </div>

                {canRequestOrder && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setIsAddingCustom(!isAddingCustom)}
                    className="h-8 px-2.5 text-xs font-bold rounded-xl border-dashed border-sky-400 text-sky-700 bg-sky-50/50 hover:bg-sky-100/60"
                  >
                    <Plus size={13} />
                    <span>{isAddingCustom ? 'Close Request Form' : '+ Request Custom Item (ขอสั่งนอกรายการ)'}</span>
                  </Button>
                )}
              </div>

              {/* Custom Item Form (Request Order) */}
              {canRequestOrder && isAddingCustom && (
                <div className="p-3 bg-sky-50/70 border border-sky-200 rounded-xl space-y-2.5 animate-fadeIn">
                  <div className="text-xs font-bold text-sky-900 flex items-center justify-between">
                    <span>Request Custom / Out-of-Catalog Supply Item (ขอสั่งซื้อของนอกรายการ + แนบรูปตัวอย่าง)</span>
                    <span className="text-[10px] font-semibold text-sky-700 bg-sky-100 px-2 py-0.5 rounded">
                      Custom Request
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                    <div className="sm:col-span-2">
                      <Input
                        value={customName}
                        onChange={(e) => setCustomName(e.target.value)}
                        placeholder="Item name (e.g. Special Stain Brush, Ironing Board Pad)..."
                        className="h-8 text-xs bg-white"
                      />
                    </div>
                    <div>
                      <Input
                        type="number"
                        min="1"
                        value={customQty}
                        onChange={(e) => setCustomQty(Math.max(1, parseInt(e.target.value) || 1))}
                        placeholder="Qty"
                        className="h-8 text-xs bg-white"
                      />
                    </div>
                    <div>
                      <Input
                        value={customUnit}
                        onChange={(e) => setCustomUnit(e.target.value)}
                        placeholder="Unit (e.g. Pcs, Box, Set)"
                        className="h-8 text-xs bg-white"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                    <div>
                      <Input
                        type="number"
                        min="0"
                        value={customPrice || ''}
                        onChange={(e) => setCustomPrice(Math.max(0, parseFloat(e.target.value) || 0))}
                        placeholder="Est. Price/Unit (฿)"
                        className="h-8 text-xs bg-white"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <Input
                        value={customNotes}
                        onChange={(e) => setCustomNotes(e.target.value)}
                        placeholder="Brand / Spec / Reason (ยี่ห้อ/รุ่น/เหตุผลที่ต้องการ)..."
                        className="h-8 text-xs bg-white"
                      />
                    </div>
                    <div className="flex items-center gap-1.5">
                      <label
                        title="Click to choose file or press Ctrl+V anywhere in this modal to paste image from clipboard"
                        className="flex-1 h-8 px-2.5 rounded-lg border border-dashed border-sky-400 bg-white hover:bg-sky-50 text-sky-700 text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer truncate"
                      >
                        <Camera size={12} className="shrink-0" />
                        <span className="truncate">
                          {customImageUrl ? 'Change Photo (Ctrl+V)' : '+ Photo / Ctrl+V'}
                        </span>
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={async (e) => {
                            const file = e.target.files?.[0];
                            if (!file) return;
                            try {
                              const dataUrl = await readFileAsCompressedDataUrl(file);
                              setCustomImageUrl(dataUrl);
                            } catch (err) {
                              console.error(err);
                            }
                          }}
                        />
                      </label>
                      {customImageUrl && (
                        <div className="relative shrink-0">
                          <img
                            src={customImageUrl}
                            alt="Custom item preview"
                            onClick={() => setPreviewImageUrl(customImageUrl)}
                            className="w-8 h-8 rounded-lg object-cover border border-sky-300 cursor-pointer"
                          />
                          <button
                            type="button"
                            onClick={() => setCustomImageUrl('')}
                            className="absolute -top-1 -right-1 w-3.5 h-3.5 rounded-full bg-rose-600 text-white text-[9px] flex items-center justify-center"
                          >
                            ×
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="flex justify-end gap-2 pt-1">
                    <Button
                      size="sm"
                      onClick={handleAddCustomItem}
                      className="h-7 px-3 bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold rounded-lg"
                    >
                      Add Request Item to Order (เพิ่มลงรายการขอสั่ง)
                    </Button>
                  </div>
                </div>
              )}

              {canMakeOrder && (
                <>
              {/* Category Pills Filter */}
              <div className="flex flex-wrap items-center gap-1.5 pb-1">
                <button
                  type="button"
                  onClick={() => setCatalogCategory('all')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                    catalogCategory === 'all'
                      ? 'bg-sky-600 text-white shadow-xs'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  All Available ({filteredOrderFormCatalog.length})
                </button>
                {Object.entries(SUPPLY_CATEGORY_LABELS).map(([catKey, label]) => {
                  const isSelected = catalogCategory === catKey;
                  return (
                    <button
                      key={catKey}
                      type="button"
                      onClick={() => setCatalogCategory(catKey)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer flex items-center gap-1 ${
                        isSelected
                          ? 'bg-sky-600 text-white shadow-xs'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      <span>{label.icon}</span>
                      <span>{label.en}</span>
                    </button>
                  );
                })}
              </div>

              {/* Catalog Items Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5 max-h-56 overflow-y-auto custom-scrollbar p-1">
                {filteredOrderFormCatalog.map((item) => {
                  const existingItem = selectedItems.find((it) => it.catalogItemId === item.id);
                  const isAdded = Boolean(existingItem);
                  return (
                    <div
                      key={item.id}
                      className={`p-2.5 rounded-xl border transition-all flex flex-col justify-between gap-2 ${
                        isAdded
                          ? 'border-sky-500 bg-sky-50/50 shadow-2xs'
                          : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/50'
                      }`}
                    >
                      <div>
                        <div className="flex items-start justify-between gap-1">
                          <h5 className="text-xs font-bold text-slate-800 leading-tight">
                            {item.name}
                          </h5>
                          {item.popular && (
                            <span className="text-[9px] font-extrabold uppercase px-1.5 py-0.2 rounded bg-amber-100 text-amber-800 shrink-0">
                              Popular
                            </span>
                          )}
                        </div>
                        <p className="text-[10px] text-slate-400 mt-0.5">{item.nameTh}</p>
                        <div className="flex items-center justify-between gap-2 mt-1 text-[11px] text-slate-500">
                          <span className="font-semibold">{item.defaultUnit}</span>
                          <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-emerald-50 text-emerald-800 border border-emerald-200">
                            On-hand: {getCurrentBranchStockForCatalogItem(item.id)}
                          </span>
                          {item.estimatedPrice > 0 && (
                            <span className="font-bold text-sky-700">~฿{item.estimatedPrice}</span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center justify-between pt-1 border-t border-slate-100">
                        {isAdded ? (
                          <div className="flex items-center justify-between w-full">
                            <span className="text-xs font-black text-sky-800">
                              Qty: {existingItem?.quantity}
                            </span>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleUpdateItemQty(existingItem!.id, -1)}
                                className="w-6 h-6 rounded-lg bg-sky-100 hover:bg-sky-200 text-sky-800 font-black text-xs flex items-center justify-center cursor-pointer"
                              >
                                -
                              </button>
                              <button
                                type="button"
                                onClick={() => handleUpdateItemQty(existingItem!.id, 1)}
                                className="w-6 h-6 rounded-lg bg-sky-600 hover:bg-sky-700 text-white font-black text-xs flex items-center justify-center cursor-pointer"
                              >
                                +
                              </button>
                            </div>
                          </div>
                        ) : (
                          <Button
                            size="sm"
                            type="button"
                            onClick={() => handleAddCatalogItem(item)}
                            className="w-full h-7 text-[11px] font-bold bg-slate-100 hover:bg-sky-600 hover:text-white text-slate-700 rounded-lg cursor-pointer transition-colors"
                          >
                            + Add to Order
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
                </>
              )}
            </div>

            {/* Selected Items Cart Strip */}
            <div className="space-y-2 pt-2 border-t border-slate-200">
              <div className="flex items-center justify-between">
                <label className="text-xs font-extrabold text-slate-800 flex items-center gap-2">
                  <ShoppingBag size={14} className="text-sky-600" />
                  <span>Your Order Cart ({selectedItems.length} unique items)</span>
                </label>
                {selectedItems.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedItems([])}
                    className="text-[11px] text-rose-600 hover:underline font-bold"
                  >
                    Clear All
                  </button>
                )}
              </div>

              {selectedItems.length === 0 ? (
                <div className="p-4 bg-slate-50 rounded-xl border border-dashed border-slate-200 text-center text-xs text-slate-400">
                  No items selected yet. Click '+ Add' on the catalog items above.
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="px-3 py-2 rounded-xl bg-emerald-50/80 border border-emerald-200 text-[11px] text-emerald-900 flex items-center justify-between gap-2">
                    <span>
                      📌 <strong>Storefront Stock Update Required:</strong> Please enter/verify your <strong>Current Storefront Stock (คงเหลือหน้าร้านตอนนี้)</strong> for each item before submitting your top-up order to Head Office.
                    </span>
                  </div>
                  <div className="space-y-1.5 max-h-56 overflow-y-auto custom-scrollbar p-1">
                    {selectedItems.map((item) => (
                      <div
                        key={item.id}
                        className="p-2.5 bg-slate-50 rounded-xl border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs"
                      >
                        <div className="min-w-0 flex-1 flex items-center gap-2.5">
                          {item.imageUrl && (
                            <button
                              type="button"
                              onClick={() => setPreviewImageUrl(item.imageUrl || null)}
                              className="shrink-0 w-9 h-9 rounded-lg overflow-hidden border border-slate-300 cursor-pointer"
                            >
                              <img src={item.imageUrl} alt={item.name} className="w-full h-full object-cover" />
                            </button>
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="font-extrabold text-slate-800 truncate">{item.name}</div>
                            <div className="text-[11px] text-slate-400 flex items-center gap-2 flex-wrap">
                              <span>Unit: {item.unit}</span>
                              {item.estimatedPrice ? (
                                <span className="text-sky-700 font-bold">~฿{item.estimatedPrice * item.quantity}</span>
                              ) : null}
                              {item.notes ? (
                                <span className="text-indigo-600 truncate">• {item.notes}</span>
                              ) : null}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-3 shrink-0 justify-end">
                          {/* 1. Storefront Current Stock Balance Input */}
                          {item.catalogItemId && (
                            <div className="flex flex-col items-end">
                              <span className="text-[9.5px] font-black uppercase text-emerald-700">
                                1. Current Stock (คงเหลือหน้าร้าน)
                              </span>
                              <div className="flex items-center gap-1 mt-0.5">
                                <input
                                  type="number"
                                  min="0"
                                  value={
                                    item.currentStockOnHand !== undefined
                                      ? item.currentStockOnHand
                                      : getCurrentBranchStockForCatalogItem(item.catalogItemId)
                                  }
                                  onChange={(e) =>
                                    handleUpdateItemCurrentStockOnHand(
                                      item.id,
                                      Math.max(0, parseInt(e.target.value) || 0)
                                    )
                                  }
                                  className="w-16 h-7 rounded-lg border border-emerald-300 bg-white px-2 text-center font-black text-emerald-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
                                  title="Enter current stock balance available at your storefront"
                                />
                                <span className="text-[10px] text-slate-400">{item.unit}</span>
                              </div>
                            </div>
                          )}

                          {/* 2. Top-Up Order Quantity */}
                          <div className="flex flex-col items-end">
                            <span className="text-[9.5px] font-black uppercase text-sky-700">
                              2. Top-Up Order (สั่งเติม)
                            </span>
                            <div className="flex items-center border border-slate-200 rounded-lg bg-white overflow-hidden mt-0.5">
                              <button
                                type="button"
                                onClick={() => handleUpdateItemQty(item.id, -1)}
                                className="w-7 h-7 flex items-center justify-center text-slate-600 hover:bg-slate-100 font-bold cursor-pointer"
                              >
                                -
                              </button>
                              <span className="w-8 text-center font-black text-slate-900">
                                {item.quantity}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleUpdateItemQty(item.id, 1)}
                                className="w-7 h-7 flex items-center justify-center text-slate-600 hover:bg-slate-100 font-bold cursor-pointer"
                              >
                                +
                              </button>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => handleRemoveItem(item.id)}
                            className="w-7 h-7 flex items-center justify-center text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 mt-3 cursor-pointer"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Special Instructions & Notes */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700">
                Special Delivery Notes / Remarks for Admin
              </label>
              <textarea
                value={orderNotes}
                onChange={(e) => setOrderNotes(e.target.value)}
                placeholder="e.g. Please deliver before Friday 10 AM, need lavender scent if available, deliver to back storage door..."
                rows={2}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs font-medium text-slate-800 focus:bg-white focus:outline-none custom-scrollbar"
              />
            </div>
          </div>

          <DialogFooter className="p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsCreateOpen(false)}
              className="h-9 text-xs font-bold rounded-xl"
            >
              Cancel
            </Button>

            <div className="flex items-center gap-3">
              <div className="text-right hidden sm:block">
                <div className="text-[11px] text-slate-400 font-medium">
                  {selectedItems.reduce((acc, it) => acc + it.quantity, 0)} total units
                </div>
              </div>
              <Button
                size="sm"
                onClick={handleSubmitOrder}
                disabled={submittingOrder || selectedItems.length === 0}
                className="h-9 px-5 bg-gradient-to-r from-sky-600 to-indigo-600 hover:from-sky-700 hover:to-indigo-700 text-white text-xs font-extrabold rounded-xl shadow-md gap-2"
              >
                <Send size={14} className={submittingOrder ? 'animate-bounce' : ''} />
                <span>{submittingOrder ? 'Submitting...' : 'Submit Order to Admin (ส่งใบสั่งซื้อ)'}</span>
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ======================================================== */}
      {/* 4. DIALOG: ADMIN ADD / EDIT SUPPLY ITEM (CATALOG CONFIG) */}
      {/* ======================================================== */}
      <Dialog open={isEditItemModalOpen} onOpenChange={setIsEditItemModalOpen}>
        <DialogContent className="max-w-xl p-0 overflow-hidden bg-white rounded-2xl border border-slate-200 shadow-2xl">
          <DialogHeader className="p-5 bg-gradient-to-r from-slate-900 to-indigo-950 text-white">
            <div className="flex items-center gap-2.5">
              <span className="p-2 rounded-xl bg-white/10 text-emerald-300">
                <Boxes size={20} />
              </span>
              <div>
                <DialogTitle className="text-base font-black text-white">
                  {editingItem?.id ? 'Edit Supply Item' : 'Add New Supply Item to Catalog'}
                </DialogTitle>
                <p className="text-xs text-slate-300 mt-0.5">
                  Set up items and chemicals that will be available for branch managers to order
                </p>
              </div>
            </div>
          </DialogHeader>

          {editingItem && (
            <div className="p-5 space-y-4 max-h-[72vh] overflow-y-auto custom-scrollbar text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1 sm:col-span-2">
                  <label className="font-bold text-slate-700">Item Name (English) *</label>
                  <Input
                    value={editingItem.name || ''}
                    onChange={(e) => setEditingItem({ ...editingItem, name: e.target.value })}
                    placeholder="e.g. Liquid Laundry Detergent (Commercial 20L)"
                    className="h-9 text-xs"
                  />
                </div>

                <div className="space-y-1 sm:col-span-2">
                  <label className="font-bold text-slate-700">Item Name (Thai / ภาษาไทย)</label>
                  <Input
                    value={editingItem.nameTh || ''}
                    onChange={(e) => setEditingItem({ ...editingItem, nameTh: e.target.value })}
                    placeholder="e.g. น้ำยาซักผ้าสูตรเข้มข้น แกลลอน 20 ลิตร"
                    className="h-9 text-xs"
                  />
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-700">Category (หมวดหมู่) *</label>
                  <select
                    value={editingItem.category || 'chemical'}
                    onChange={(e) => setEditingItem({ ...editingItem, category: e.target.value as any })}
                    className="w-full h-9 rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs font-bold text-slate-800 focus:bg-white focus:outline-none"
                  >
                    {Object.entries(SUPPLY_CATEGORY_LABELS).map(([k, cfg]) => (
                      <option key={k} value={k}>
                        {cfg.icon} {cfg.en} ({cfg.th})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-700">Default Packaging Unit *</label>
                  <Input
                    value={editingItem.defaultUnit || ''}
                    onChange={(e) => setEditingItem({ ...editingItem, defaultUnit: e.target.value })}
                    placeholder="e.g. Gallon (20L), Box (500 pcs), Bottle (1L), Roll"
                    className="h-9 text-xs"
                  />
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-700">Estimated Price (฿)</label>
                  <Input
                    type="number"
                    min="0"
                    value={editingItem.estimatedPrice ?? 0}
                    onChange={(e) =>
                      setEditingItem({ ...editingItem, estimatedPrice: parseFloat(e.target.value) || 0 })
                    }
                    placeholder="0"
                    className="h-9 text-xs"
                  />
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-700">Preferred Supplier / Vendor (ซัพพลายเออร์)</label>
                  <select
                    value={
                      vendors.find(
                        (v) => v.id === editingItem.vendorId || v.name === editingItem.vendor
                      )?.id || ''
                    }
                    onChange={(e) => {
                      const picked = vendors.find((v) => v.id === e.target.value);
                      if (picked) {
                        setEditingItem({
                          ...editingItem,
                          vendorId: picked.id,
                          vendor: picked.name,
                        });
                      } else {
                        setEditingItem({ ...editingItem, vendorId: '' });
                      }
                    }}
                    className="w-full h-9 rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs font-bold text-slate-800 mb-1.5"
                  >
                    <option value="">-- Select from Vendor CRM or type below (เลือกจาก CRM) --</option>
                    {vendors.map((v) => (
                      <option key={v.id} value={v.id}>
                        [{v.code}] {v.name} {v.lineId ? `(LINE: ${v.lineId})` : ''}
                      </option>
                    ))}
                  </select>
                  <Input
                    value={editingItem.vendor || ''}
                    onChange={(e) => setEditingItem({ ...editingItem, vendor: e.target.value })}
                    placeholder="e.g. Ecolab / Siam Poly Pack"
                    className="h-9 text-xs"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700">Description / Specifications</label>
                <textarea
                  value={editingItem.description || ''}
                  onChange={(e) => setEditingItem({ ...editingItem, description: e.target.value })}
                  placeholder="Usage instructions, dilution ratio, specific machine compatibility..."
                  rows={2}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-800 focus:bg-white focus:outline-none custom-scrollbar"
                />
              </div>

              {/* Toggles */}
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200/90 space-y-2.5">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editingItem.available !== false}
                    onChange={(e) => setEditingItem({ ...editingItem, available: e.target.checked })}
                    className="w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500"
                  />
                  <div>
                    <span className="font-extrabold text-slate-800 text-xs">
                      Available for Branch Orders (เปิดให้สาขาสั่งซื้อได้)
                    </span>
                    <span className="text-[11px] text-slate-400 block">
                      Uncheck to temporarily hide or mark this chemical / supply as Out of Stock
                    </span>
                  </div>
                </label>

                <label className="flex items-center gap-2 cursor-pointer border-t border-slate-200/60 pt-2">
                  <input
                    type="checkbox"
                    checked={Boolean(editingItem.popular)}
                    onChange={(e) => setEditingItem({ ...editingItem, popular: e.target.checked })}
                    className="w-4 h-4 rounded text-amber-500 focus:ring-amber-400"
                  />
                  <div>
                    <span className="font-extrabold text-slate-800 text-xs flex items-center gap-1">
                      <Star size={12} className="text-amber-500 fill-amber-500" />
                      <span>Highlight as Popular / Essential (สินค้าใช้บ่อย)</span>
                    </span>
                    <span className="text-[11px] text-slate-400 block">
                      Shown at top of catalog with a 'Popular' badge for quick one-click re-ordering
                    </span>
                  </div>
                </label>
              </div>
            </div>
          )}

          <DialogFooter className="p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsEditItemModalOpen(false)}
              className="h-8.5 text-xs font-bold rounded-xl"
            >
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={handleSaveCatalogItem}
              disabled={savingItem}
              className="h-8.5 px-4 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl gap-1.5"
            >
              {savingItem ? 'Saving...' : editingItem?.id ? 'Update Item' : 'Add Item to Catalog'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ======================================================== */}
      {/* 5. DIALOG: ORDER DETAILS & ADMIN PROCESSING MODAL        */}
      {/* ======================================================== */}
      <Dialog
        open={Boolean(selectedOrderForView)}
        onOpenChange={(open) => !open && setSelectedOrderForView(null)}
      >
        <DialogContent className="max-w-2xl p-0 overflow-hidden bg-white rounded-2xl border border-slate-200 shadow-2xl">
          {selectedOrderForView && (
            <>
              <DialogHeader className="p-5 bg-slate-900 text-white">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="p-2 rounded-xl bg-white/10 text-sky-300">
                      <FileCheck size={18} />
                    </span>
                    <div>
                      <DialogTitle className="text-base font-extrabold text-white flex items-center gap-2">
                        <span>Order #{selectedOrderForView.orderNumber}</span>
                        {getStatusBadge(selectedOrderForView.status)}
                      </DialogTitle>
                      <p className="text-xs text-slate-300 mt-0.5">
                        Branch: {selectedOrderForView.branchName} • Requested by{' '}
                        {selectedOrderForView.requesterName}
                      </p>
                    </div>
                  </div>

                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setSelectedOrderForPrint(selectedOrderForView)}
                    className="h-8 px-2.5 bg-white/10 hover:bg-white/20 border-white/20 text-white text-xs font-bold rounded-xl gap-1"
                  >
                    <Printer size={13} />
                    <span>Print Slip</span>
                  </Button>
                </div>
              </DialogHeader>

              <div className="p-5 space-y-4 max-h-[70vh] overflow-y-auto custom-scrollbar">
                {/* Meta details */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <div className="p-2.5 bg-slate-50 rounded-xl border border-slate-200">
                    <div className="text-[10px] text-slate-400 font-bold uppercase">Priority</div>
                    <div className="font-extrabold text-slate-800 capitalize mt-0.5">
                      {selectedOrderForView.priority}
                    </div>
                  </div>
                  <div className="p-2.5 bg-slate-50 rounded-xl border border-slate-200">
                    <div className="text-[10px] text-slate-400 font-bold uppercase">Needed By</div>
                    <div className="font-extrabold text-slate-800 mt-0.5">
                      {selectedOrderForView.neededByDate || 'Standard'}
                    </div>
                  </div>
                  <div className="p-2.5 bg-slate-50 rounded-xl border border-slate-200">
                    <div className="text-[10px] text-slate-400 font-bold uppercase">Total Units</div>
                    <div className="font-extrabold text-slate-800 mt-0.5">
                      {selectedOrderForView.totalItemsCount} units
                    </div>
                  </div>
                  <div className="p-2.5 bg-slate-50 rounded-xl border border-slate-200">
                    <div className="text-[10px] text-slate-400 font-bold uppercase">Submitted At</div>
                    <div className="font-bold text-slate-700 mt-0.5">
                      {new Date(selectedOrderForView.createdAt).toLocaleDateString()}
                    </div>
                  </div>
                </div>

                {/* Quick Action Strip inside Order Detail Modal */}
                <div className="flex flex-wrap items-center gap-2 p-2.5 bg-slate-50 rounded-xl border border-slate-200/80">
                  {selectedOrderForView.status !== 'completed' && selectedOrderForView.status !== 'cancelled' && (
                    <Button
                      size="sm"
                      onClick={() => {
                        const target = selectedOrderForView;
                        setSelectedOrderForView(null);
                        handleOpenReceiveModal(target);
                      }}
                      className="h-8 px-3 text-xs font-extrabold rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white gap-1.5 cursor-pointer"
                    >
                      <ClipboardCheck size={13} />
                      <span>Verify & Receive Delivery (ตรวจรับของจริง)</span>
                    </Button>
                  )}

                  {canProcessOrder && (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={sendingTelegramOrderId === selectedOrderForView.id}
                        onClick={() => handleSendOrderToTelegram(selectedOrderForView)}
                        className="h-8 px-2.5 text-xs font-bold rounded-xl border-sky-200 bg-white text-sky-800 hover:bg-sky-50 gap-1 cursor-pointer"
                      >
                        <Send size={12} />
                        <span>
                          {sendingTelegramOrderId === selectedOrderForView.id
                            ? 'Sending...'
                            : selectedOrderForView.telegramSentAt
                              ? 'Resend PO to Telegram'
                              : 'Send PO to Telegram'}
                        </span>
                      </Button>

                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleCopyPoForVendorLine(selectedOrderForView)}
                        className="h-8 px-2.5 text-xs font-bold rounded-xl border-indigo-200 bg-white text-indigo-800 hover:bg-indigo-50 gap-1 cursor-pointer"
                      >
                        <Copy size={12} />
                        <span>Copy LINE PO</span>
                      </Button>

                      {!selectedOrderForView.pettyCashTxId && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            const target = selectedOrderForView;
                            setSelectedOrderForView(null);
                            handleOpenPettyCashModal(target);
                          }}
                          className="h-8 px-2.5 text-xs font-bold rounded-xl border-violet-200 bg-white text-violet-800 hover:bg-violet-50 gap-1 cursor-pointer"
                        >
                          <Wallet size={12} />
                          <span>Record to Petty Cash (ตัดเงินสดย่อย)</span>
                        </Button>
                      )}
                    </>
                  )}

                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => handleRepeatOrder(selectedOrderForView)}
                    className="h-8 px-2.5 text-xs font-bold rounded-xl border-slate-200 bg-white text-slate-700 hover:bg-slate-100 gap-1 cursor-pointer ml-auto"
                  >
                    <RotateCcw size={12} />
                    <span>Repeat Order (สั่งซ้ำ)</span>
                  </Button>
                </div>

                {/* Items Breakdown Table */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs font-extrabold text-slate-700">
                    <span>Ordered Items ({selectedOrderForView.items.length} items):</span>
                    {selectedOrderForView.actualTotalCost !== undefined && (
                      <span className="text-emerald-700">
                        Verified Total Cost: ฿{selectedOrderForView.actualTotalCost.toLocaleString()}
                      </span>
                    )}
                  </div>
                  <div className="border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-100">
                    {selectedOrderForView.items.map((it, idx) => {
                      const hasShortage =
                        it.receivedQuantity !== undefined && it.receivedQuantity < it.quantity;
                      return (
                        <div
                          key={idx}
                          className="p-2.5 flex items-center justify-between gap-3 text-xs hover:bg-slate-50"
                        >
                          <div className="flex items-center gap-2.5 min-w-0 flex-1">
                            {it.imageUrl && (
                              <button
                                type="button"
                                onClick={() => setPreviewImageUrl(it.imageUrl || null)}
                                className="shrink-0 w-10 h-10 rounded-lg overflow-hidden border border-slate-300 cursor-pointer"
                              >
                                <img src={it.imageUrl} alt={it.name} className="w-full h-full object-cover" />
                              </button>
                            )}
                            <div className="min-w-0">
                              <div className="font-bold text-slate-800">{it.name}</div>
                              {it.nameTh && <div className="text-[10px] text-slate-400">{it.nameTh}</div>}
                              {it.notes && <div className="text-[10px] text-indigo-600">Note: {it.notes}</div>}
                              {it.receiveNote && (
                                <div className="text-[10px] text-amber-700 font-semibold">
                                  Receive Note: {it.receiveNote}
                                </div>
                              )}
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <span className="font-black text-sky-700 text-sm">
                              {it.quantity} {it.unit}
                            </span>
                            {it.receivedQuantity !== undefined && (
                              <div
                                className={`text-[10px] font-extrabold ${
                                  hasShortage ? 'text-amber-700' : 'text-emerald-700'
                                }`}
                              >
                                Received: {it.receivedQuantity} {it.unit}
                              </div>
                            )}
                            {(it.actualUnitPrice ?? it.estimatedPrice) ? (
                              <div className="text-[10px] text-slate-400 font-medium">
                                ~฿
                                {(
                                  (it.actualUnitPrice ?? it.estimatedPrice ?? 0) *
                                  (it.receivedQuantity ?? it.quantity)
                                ).toLocaleString()}
                              </div>
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Delivery Verification & Attached Receipts (Always visible in Order Details for quick Upload / Ctrl+V) */}
                <div className="p-3 bg-emerald-50/70 rounded-xl border border-emerald-200 text-xs space-y-2">
                  <div className="font-extrabold text-emerald-900 flex flex-wrap items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5">
                      <ClipboardCheck size={14} className="text-emerald-600" />
                      <span>
                        Delivery Verification & Attached Receipts (หลักฐานการตรวจรับและใบเสร็จ)
                      </span>
                    </span>
                    <div className="flex items-center gap-2">
                      {selectedOrderForView.receivedByName && (
                        <span className="text-[10px] font-bold text-emerald-700">
                          Verified by {selectedOrderForView.receivedByName}
                        </span>
                      )}
                      <label className="px-2.5 py-1 rounded-lg border border-dashed border-emerald-500 bg-white hover:bg-emerald-50 text-emerald-800 text-[11px] font-bold flex items-center gap-1 cursor-pointer shadow-2xs">
                        <Camera size={12} />
                        <span>+ Attach Photo / Ctrl+V (แนบรูป/วางรูป)</span>
                        <input
                          type="file"
                          accept="image/*"
                          multiple
                          className="hidden"
                          onChange={async (e) => {
                            const files = Array.from(e.target.files || []);
                            await handleAppendReceiptsToOrderView(files);
                          }}
                        />
                      </label>
                    </div>
                  </div>
                  {selectedOrderForView.deliveryNoteNumber && (
                    <div className="text-emerald-800">
                      <span className="font-bold">Invoice / Delivery Note #:</span>{' '}
                      {selectedOrderForView.deliveryNoteNumber}
                    </div>
                  )}
                  {selectedOrderForView.receivedNotes && (
                    <div className="text-emerald-800">
                      <span className="font-bold">Receive Remarks:</span>{' '}
                      {selectedOrderForView.receivedNotes}
                    </div>
                  )}
                  {selectedOrderForView.receiptImageUrls &&
                  selectedOrderForView.receiptImageUrls.length > 0 ? (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {selectedOrderForView.receiptImageUrls.map((url, idx) => (
                        <div key={idx} className="relative group">
                          <button
                            type="button"
                            onClick={() => setPreviewImageUrl(url)}
                            className="w-16 h-16 rounded-lg overflow-hidden border border-emerald-300 shadow-xs hover:ring-2 hover:ring-emerald-500 cursor-pointer block"
                          >
                            <img
                              src={url}
                              alt={`Receipt ${idx + 1}`}
                              className="w-full h-full object-cover"
                            />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemoveReceiptFromOrderView(idx)}
                            className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-rose-600 text-white text-[10px] flex items-center justify-center shadow"
                            title="Remove photo"
                          >
                            ×
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="text-[11px] text-emerald-700/80 italic">
                      No receipt/delivery photos attached yet — click &quot;+ Attach Photo&quot; or press{' '}
                      <kbd className="px-1.5 py-0.5 bg-white border border-emerald-300 rounded text-[10px] font-extrabold not-italic">
                        Ctrl+V
                      </kbd>{' '}
                      to paste a screenshot/photo directly.
                    </div>
                  )}
                </div>

                {selectedOrderForView.notes && (
                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-xs">
                    <span className="font-bold text-slate-700">Requester Remarks:</span>{' '}
                    <span className="text-slate-600">{selectedOrderForView.notes}</span>
                  </div>
                )}

                {/* Admin / CSO Processing & Procurement Controls */}
                {canProcessOrder ? (
                  <div className="p-4 bg-indigo-50/60 rounded-xl border border-indigo-200/80 space-y-3">
                    <div className="flex items-center gap-1.5 text-xs font-black text-indigo-950 uppercase tracking-wider">
                      <ShieldCheck size={16} className="text-indigo-600" />
                      <span>Order Procurement & Processing Controls (ดำเนินการจัดซื้อ/จัดส่ง)</span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <div className="space-y-1">
                        <label className="font-bold text-slate-700">Order Status</label>
                        <select
                          value={editStatus}
                          onChange={(e) => setEditStatus(e.target.value as SupplyOrderStatus)}
                          className="w-full h-9 rounded-xl border border-slate-200 bg-white px-2.5 font-bold text-slate-800 focus:outline-none"
                        >
                          <option value="pending">Pending Review</option>
                          <option value="approved">Approved (Queue for purchase)</option>
                          <option value="processing">Vendor Processing (PO Placed)</option>
                          <option value="dispatched">Dispatched / In Transit</option>
                          <option value="completed">Completed & Received at Branch</option>
                          <option value="cancelled">Cancelled / Rejected</option>
                        </select>
                      </div>

                      <div className="space-y-1">
                        <label className="font-bold text-slate-700">Vendor / Supplier (เลือกจาก Vendor CRM)</label>
                        <select
                          value={
                            vendors.find((v) => v.name === editVendorName)?.name || ''
                          }
                          onChange={(e) => {
                            if (e.target.value) setEditVendorName(e.target.value);
                          }}
                          className="w-full h-9 rounded-xl border border-slate-200 bg-white px-2.5 font-bold text-slate-800 focus:outline-none mb-1.5"
                        >
                          <option value="">-- Select Supplier from Vendor CRM (เลือกซัพพลายเออร์) --</option>
                          {vendors.map((v) => (
                            <option key={v.id} value={v.name}>
                              [{v.code}] {v.name} ({v.orderChannel || 'LINE'})
                            </option>
                          ))}
                        </select>
                        <Input
                          value={editVendorName}
                          onChange={(e) => setEditVendorName(e.target.value)}
                          placeholder="e.g. Ecolab / Siam Poly Pack"
                          className="h-9 text-xs bg-white"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="font-bold text-slate-700">PO / Invoice Number</label>
                        <Input
                          value={editVendorPoNumber}
                          onChange={(e) => setEditVendorPoNumber(e.target.value)}
                          placeholder="e.g. PO-2026-8891"
                          className="h-9 text-xs bg-white"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="font-bold text-slate-700">Tracking / Delivery No.</label>
                        <Input
                          value={editTrackingNumber}
                          onChange={(e) => setEditTrackingNumber(e.target.value)}
                          placeholder="e.g. TH012938120"
                          className="h-9 text-xs bg-white"
                        />
                      </div>
                    </div>

                    {(() => {
                      const matchedVendor = vendors.find(
                        (v) =>
                          editVendorName &&
                          (v.name.toLowerCase() === editVendorName.toLowerCase() ||
                            v.name.toLowerCase().includes(editVendorName.toLowerCase()))
                      );
                      if (!matchedVendor) return null;
                      return (
                        <div className="p-3 bg-white rounded-xl border border-indigo-200 text-xs space-y-1">
                          <div className="font-extrabold text-indigo-900 flex items-center justify-between">
                            <span>
                              📇 Supplier Contact Details ({matchedVendor.code}: {matchedVendor.name})
                            </span>
                            <span className="text-[10px] bg-indigo-100 text-indigo-800 px-2 py-0.5 rounded font-bold">
                              {matchedVendor.paymentTerms || 'Credit 30 Days'}
                            </span>
                          </div>
                          <div className="flex flex-wrap gap-x-4 gap-y-1 text-slate-600 text-[11px]">
                            {matchedVendor.contactPerson && (
                              <span>Contact (ผู้ติดต่อ): <strong>{matchedVendor.contactPerson}</strong></span>
                            )}
                            {matchedVendor.phone && (
                              <span>Tel (โทร): <strong>{matchedVendor.phone}</strong></span>
                            )}
                            {matchedVendor.lineId && (
                              <span className="text-emerald-700 font-bold">
                                LINE: {matchedVendor.lineId}
                              </span>
                            )}
                            {matchedVendor.orderChannel && (
                              <span>Channel (ช่องทางสั่ง): <strong>{matchedVendor.orderChannel}</strong></span>
                            )}
                          </div>
                        </div>
                      );
                    })()}

                    <div className="space-y-1 text-xs">
                      <label className="font-bold text-slate-700">Admin Processing Notes (Visible to Branch)</label>
                      <textarea
                        value={editAdminNotes}
                        onChange={(e) => setEditAdminNotes(e.target.value)}
                        placeholder="e.g. Approved. Detergent 20L ordered with supplier. Expected delivery Thursday morning."
                        rows={2}
                        className="w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-800 focus:outline-none"
                      />
                    </div>

                    <div className="flex justify-end pt-1">
                      <Button
                        size="sm"
                        onClick={handleSaveAdminProcessing}
                        disabled={savingAdminProcessing}
                        className="h-8 px-4 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl shadow-xs"
                      >
                        {savingAdminProcessing ? 'Saving Changes...' : 'Update Processing Details'}
                      </Button>
                    </div>
                  </div>
                ) : (
                  selectedOrderForView.adminNotes && (
                    <div className="p-3 bg-indigo-50 rounded-xl border border-indigo-100 text-xs">
                      <div className="font-bold text-indigo-900 flex items-center gap-1 mb-1">
                        <ShieldCheck size={14} className="text-indigo-600" />
                        <span>Admin Processing Status</span>
                      </div>
                      <p className="text-indigo-800">{selectedOrderForView.adminNotes}</p>
                      {selectedOrderForView.vendorPoNumber && (
                        <p className="text-indigo-600 mt-1">PO #: {selectedOrderForView.vendorPoNumber}</p>
                      )}
                    </div>
                  )
                )}
              </div>

              <DialogFooter className="p-4 bg-slate-50 border-t border-slate-200">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setSelectedOrderForView(null)}
                  className="h-8 text-xs font-bold rounded-xl"
                >
                  Close
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* ======================================================== */}
      {/* 6. DIALOG: PRINTABLE ORDER SLIP                          */}
      {/* ======================================================== */}
      <Dialog
        open={Boolean(selectedOrderForPrint)}
        onOpenChange={(open) => !open && setSelectedOrderForPrint(null)}
      >
        <DialogContent className="max-w-xl p-6 bg-white rounded-2xl border border-slate-300 shadow-2xl">
          {selectedOrderForPrint && (
            <div className="space-y-4 text-slate-900" id="supply-print-slip">
              <div className="border-b-2 border-slate-900 pb-3 flex justify-between items-start">
                <div>
                  <h2 className="text-lg font-black tracking-tight uppercase">That Laundry Shop</h2>
                  <p className="text-xs text-slate-500 font-medium">Chemicals & Supplies Purchase Order Slip</p>
                </div>
                <div className="text-right">
                  <div className="font-mono text-sm font-black">{selectedOrderForPrint.orderNumber}</div>
                  <div className="text-[11px] text-slate-400">
                    {new Date(selectedOrderForPrint.createdAt).toLocaleDateString()}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs bg-slate-50 p-3 rounded-lg border border-slate-200">
                <div>
                  <span className="text-slate-400 font-bold block text-[10px] uppercase">Destination Branch</span>
                  <span className="font-extrabold text-slate-800">{selectedOrderForPrint.branchName}</span>
                </div>
                <div>
                  <span className="text-slate-400 font-bold block text-[10px] uppercase">Requester</span>
                  <span className="font-bold text-slate-800">{selectedOrderForPrint.requesterName}</span>
                </div>
                <div>
                  <span className="text-slate-400 font-bold block text-[10px] uppercase">Priority</span>
                  <span className="font-bold capitalize">{selectedOrderForPrint.priority}</span>
                </div>
                <div>
                  <span className="text-slate-400 font-bold block text-[10px] uppercase">Current Status</span>
                  <span className="font-extrabold uppercase text-sky-700">{selectedOrderForPrint.status}</span>
                </div>
              </div>

              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-300 text-slate-500 text-left">
                    <th className="py-1.5 font-bold">#</th>
                    <th className="py-1.5 font-bold">Item Description</th>
                    <th className="py-1.5 font-bold text-right">Quantity</th>
                    <th className="py-1.5 font-bold text-right">Unit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {selectedOrderForPrint.items.map((it, idx) => (
                    <tr key={idx} className="py-1">
                      <td className="py-2 text-slate-400">{idx + 1}</td>
                      <td className="py-2 font-bold text-slate-800">
                        {it.name}
                        {it.nameTh && <div className="text-[10px] font-normal text-slate-400">{it.nameTh}</div>}
                      </td>
                      <td className="py-2 text-right font-black text-slate-900">{it.quantity}</td>
                      <td className="py-2 text-right text-slate-500">{it.unit}</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              {selectedOrderForPrint.notes && (
                <div className="text-xs text-slate-600 bg-slate-50 p-2.5 rounded border border-slate-200">
                  <span className="font-bold">Notes:</span> {selectedOrderForPrint.notes}
                </div>
              )}

              <div className="pt-4 border-t border-slate-200 flex justify-between items-center text-xs">
                <div>
                  <div className="font-semibold text-slate-500">Authorized by Admin</div>
                  <div className="text-[11px] text-slate-400">
                    {selectedOrderForPrint.processedByName || 'Central Operations'}
                  </div>
                </div>
                <div className="flex gap-2 print:hidden">
                  <Button
                    size="sm"
                    onClick={() => window.print()}
                    className="h-8 px-4 bg-slate-900 text-white font-bold text-xs rounded-lg gap-1.5"
                  >
                    <Printer size={13} />
                    <span>Print Slip</span>
                  </Button>
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* ======================================================== */}
      {/* 7. DIALOG: 6-MONTH PRICE REVIEW MODAL (CSO / ADMIN)      */}
      {/* ======================================================== */}
      <Dialog open={isPriceReviewModalOpen} onOpenChange={setIsPriceReviewModalOpen}>
        <DialogContent className="max-w-3xl p-0 overflow-hidden bg-white rounded-2xl border border-slate-200 shadow-2xl">
          <DialogHeader className="p-5 bg-gradient-to-r from-amber-600 via-orange-600 to-amber-700 text-white">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="p-2 rounded-xl bg-white/15 text-white">
                  <Clock size={20} />
                </span>
                <div>
                  <DialogTitle className="text-base sm:text-lg font-black text-white">
                    ⏰ 6-Month Supply Price Review (ทบทวนและอัปเดตราคารอบ 6 เดือน)
                  </DialogTitle>
                  <p className="text-xs text-amber-100 mt-0.5">
                    Verify current supplier costs and confirm or update unit prices to reset the next 6-month cycle (ยืนยันหรือแก้ไขราคาทุนเพื่อรีเซ็ตรอบ 6 เดือน)
                  </p>
                </div>
              </div>

              <Button
                size="sm"
                variant="outline"
                onClick={handleSendCsoReminderTask}
                disabled={sendingReminderTask}
                className="h-8 px-3 bg-white/15 hover:bg-white/25 border-white/30 text-white text-xs font-bold rounded-xl gap-1.5 shrink-0 cursor-pointer"
              >
                <Send size={12} />
                <span>{sendingReminderTask ? 'Sending...' : 'Send CSO Reminder Task (ส่ง Task)'}</span>
              </Button>
            </div>
          </DialogHeader>

          <div className="p-5 space-y-4 max-h-[70vh] overflow-y-auto custom-scrollbar text-xs">
            {priceReviewSummary.actionRequiredItems.length > 0 && (
              <div className="space-y-2.5">
                <h4 className="font-black text-rose-700 uppercase tracking-wider flex items-center gap-1.5">
                  <AlertTriangle size={14} />
                  <span>
                    Items Due / Due Soon for 6-Month Review ({priceReviewSummary.actionRequiredItems.length} รายการครบกำหนด)
                  </span>
                </h4>

                <div className="border border-amber-200 rounded-xl divide-y divide-amber-100 overflow-hidden bg-amber-50/20">
                  {priceReviewSummary.actionRequiredItems.map(({ item, review }) => (
                    <div
                      key={item.id}
                      className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-amber-50/50"
                    >
                      <div className="space-y-0.5 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-black text-slate-900 text-sm">{item.name}</span>
                          {review.isDue ? (
                            <Badge className="bg-rose-600 text-white text-[10px] font-black">
                              Overdue ({review.daysSinceUpdate}d ago / เกินกำหนด)
                            </Badge>
                          ) : (
                            <Badge className="bg-amber-100 text-amber-900 border-amber-300 text-[10px] font-bold">
                              Due in {review.daysUntilDue}d (ใกล้ครบกำหนด)
                            </Badge>
                          )}
                        </div>
                        <div className="text-slate-600">{item.nameTh}</div>
                        <div className="text-[11px] text-slate-400">
                          Unit: <strong>{item.defaultUnit}</strong>
                          {item.vendor ? ` • Supplier: ${item.vendor}` : ''}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <div className="w-28">
                          <label className="text-[10px] font-bold text-slate-500 block">
                            Unit Price (ราคา ฿)
                          </label>
                          <Input
                            type="number"
                            min="0"
                            value={
                              priceDraftMap[item.id] !== undefined
                                ? priceDraftMap[item.id]
                                : item.estimatedPrice
                            }
                            onChange={(e) =>
                              setPriceDraftMap({
                                ...priceDraftMap,
                                [item.id]: parseFloat(e.target.value) || 0,
                              })
                            }
                            className="h-8 text-xs font-black bg-white"
                          />
                        </div>

                        <Button
                          size="sm"
                          onClick={() => handleConfirmOrUpdateItemPrice(item)}
                          disabled={reviewingItemId === item.id}
                          className="h-8 px-3 mt-4 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl gap-1 cursor-pointer"
                        >
                          <Check size={13} />
                          <span>
                            {reviewingItemId === item.id
                              ? 'Saving...'
                              : 'Confirm Price (+6M / ยืนยัน)'}
                          </span>
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* All Catalog Items Price Table */}
            <div className="space-y-2 pt-2">
              <h4 className="font-extrabold text-slate-700 uppercase tracking-wider">
                All Catalog Supply Items ({catalog.length} รายการทั้งหมด)
              </h4>
              <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 overflow-hidden">
                {priceReviewSummary.all.map(({ item, review }) => (
                  <div
                    key={item.id}
                    className="p-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-slate-50"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-slate-800 truncate">{item.name}</div>
                      <div className="text-[11px] text-slate-500">
                        {item.nameTh} • Updated {review.daysSinceUpdate}d ago (Next review in{' '}
                        {Math.max(0, review.daysUntilDue)}d)
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <Input
                        type="number"
                        min="0"
                        value={
                          priceDraftMap[item.id] !== undefined
                            ? priceDraftMap[item.id]
                            : item.estimatedPrice
                        }
                        onChange={(e) =>
                          setPriceDraftMap({
                            ...priceDraftMap,
                            [item.id]: parseFloat(e.target.value) || 0,
                          })
                        }
                        className="w-24 h-8 text-xs font-bold bg-white"
                      />
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleConfirmOrUpdateItemPrice(item)}
                        disabled={reviewingItemId === item.id}
                        className="h-8 px-2.5 text-xs font-bold rounded-lg border-slate-200 hover:bg-emerald-50 hover:text-emerald-700 hover:border-emerald-200 cursor-pointer"
                      >
                        Update (+6M)
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <DialogFooter className="p-4 bg-slate-50 border-t border-slate-200">
            <Button
              size="sm"
              variant="outline"
              onClick={() => setIsPriceReviewModalOpen(false)}
              className="h-8.5 text-xs font-bold rounded-xl"
            >
              Close (ปิด)
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ======================================================== */}
      {/* 8. DIALOG: ADJUST BRANCH STOCK & MIN ALERT MODAL         */}
      {/* ======================================================== */}
      <Dialog
        open={Boolean(adjustingStockItem)}
        onOpenChange={(open) => !open && setAdjustingStockItem(null)}
      >
        <DialogContent className="max-w-md p-0 overflow-hidden bg-white rounded-2xl border border-slate-200 shadow-2xl">
          {adjustingStockItem && (
            <>
              <DialogHeader className="p-5 bg-slate-900 text-white">
                <DialogTitle className="text-base font-black text-white flex items-center gap-2">
                  <Store size={18} className="text-sky-400" />
                  <span>Adjust Branch Stock (ปรับปรุงยอดสต็อกสาขา)</span>
                </DialogTitle>
                <p className="text-xs text-slate-300 mt-0.5">
                  {adjustingStockItem.catalogItem.name} ({adjustingStockItem.catalogItem.nameTh})
                </p>
              </DialogHeader>

              <div className="p-5 space-y-4 text-xs">
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="font-bold text-slate-700">
                      Actual Stock Qty (คงเหลือจริง: {adjustingStockItem.catalogItem.defaultUnit})
                    </label>
                    <Input
                      type="number"
                      min="0"
                      value={adjustingStockItem.quantity}
                      onChange={(e) =>
                        setAdjustingStockItem({
                          ...adjustingStockItem,
                          quantity: Math.max(0, parseInt(e.target.value) || 0),
                        })
                      }
                      className="h-10 text-base font-black"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="font-bold text-slate-700">
                      Min Alert Threshold (จุดเตือนใกล้หมด)
                    </label>
                    <Input
                      type="number"
                      min="0"
                      value={adjustingStockItem.minStock}
                      onChange={(e) =>
                        setAdjustingStockItem({
                          ...adjustingStockItem,
                          minStock: Math.max(0, parseInt(e.target.value) || 0),
                        })
                      }
                      className="h-10 text-base font-bold"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-700">Stock Count Note (หมายเหตุการนับสต็อก)</label>
                  <Input
                    value={adjustingStockItem.note}
                    onChange={(e) =>
                      setAdjustingStockItem({
                        ...adjustingStockItem,
                        note: e.target.value,
                      })
                    }
                    placeholder="e.g. Weekly stock count, used for duvet batch (นับสต็อกประจำสัปดาห์)..."
                    className="h-9 text-xs"
                  />
                </div>
              </div>

              <DialogFooter className="p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setAdjustingStockItem(null)}
                  className="h-8.5 text-xs font-bold rounded-xl"
                >
                  Cancel (ยกเลิก)
                </Button>
                <Button
                  size="sm"
                  onClick={handleSaveStockModal}
                  disabled={savingStock}
                  className="h-8.5 px-4 bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold rounded-xl"
                >
                  {savingStock ? 'Saving...' : 'Save Stock (บันทึกยอดสต็อก)'}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* ======================================================== */}
      {/* 9. DIALOG: RECEIVE & VERIFY DELIVERY MODAL               */}
      {/* ======================================================== */}
      <Dialog
        open={Boolean(receivingOrder)}
        onOpenChange={(open) => !open && setReceivingOrder(null)}
      >
        <DialogContent className="max-w-2xl p-0 overflow-hidden bg-white rounded-2xl border border-slate-200 shadow-2xl">
          {receivingOrder && (
            <>
              <DialogHeader className="p-5 bg-gradient-to-r from-emerald-700 to-teal-800 text-white">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <span className="p-2 rounded-xl bg-white/15 text-emerald-100">
                      <ClipboardCheck size={20} />
                    </span>
                    <div>
                      <DialogTitle className="text-base sm:text-lg font-black text-white">
                        Verify & Receive Delivery (ตรวจรับของจริงเข้าสต็อกสาขา)
                      </DialogTitle>
                      <p className="text-xs text-emerald-100 mt-0.5">
                        Order #{receivingOrder.orderNumber} • {receivingOrder.branchName}
                      </p>
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-[10px] uppercase font-bold text-emerald-200">Verified Cost</div>
                    <div className="text-sm sm:text-base font-black text-white">
                      ฿
                      {(receivingOrder.items || [])
                        .reduce((sum, it) => {
                          const d = receiveDraftItems[it.id];
                          const qty = d ? d.receivedQuantity : it.quantity;
                          const price = d ? d.actualUnitPrice : (it.estimatedPrice || 0);
                          return sum + qty * price;
                        }, 0)
                        .toLocaleString()}
                    </div>
                  </div>
                </div>
              </DialogHeader>

              <div className="p-5 space-y-4 max-h-[72vh] overflow-y-auto custom-scrollbar text-xs">
                <div className="p-3 bg-emerald-50/70 rounded-xl border border-emerald-200 text-emerald-900 text-[11px] flex items-start gap-2">
                  <CheckCircle2 size={15} className="text-emerald-600 shrink-0 mt-0.5" />
                  <div>
                    <strong>Verify actual quantities received & unit prices (ตรวจสอบจำนวนรับจริงและราคาต่อหน่วย):</strong>{' '}
                    Upon confirmation, the branch stock for <strong>{receivingOrder.branchName}</strong> will be automatically incremented by the <strong>Received Qty</strong>.
                  </div>
                </div>

                {/* Items Verification Table */}
                <div className="space-y-2">
                  <div className="font-extrabold text-slate-800 flex items-center justify-between">
                    <span>Items to Verify ({(receivingOrder.items || []).length} รายการ)</span>
                    <button
                      type="button"
                      onClick={() => {
                        const next: Record<
                          string,
                          { receivedQuantity: number; actualUnitPrice: number; receiveNote: string }
                        > = { ...receiveDraftItems };
                        (receivingOrder.items || []).forEach((it) => {
                          next[it.id] = {
                            receivedQuantity: Number(it.quantity) || 0,
                            actualUnitPrice:
                              next[it.id]?.actualUnitPrice ?? (Number(it.estimatedPrice) || 0),
                            receiveNote: next[it.id]?.receiveNote || '',
                          };
                        });
                        setReceiveDraftItems(next);
                      }}
                      className="text-[11px] font-bold text-emerald-700 hover:underline cursor-pointer"
                    >
                      Set All = Ordered Qty (รับครบทุกรายการ)
                    </button>
                  </div>

                  <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 overflow-hidden">
                    {(receivingOrder.items || []).map((item, idx) => {
                      const draft = receiveDraftItems[item.id] || {
                        receivedQuantity: Number(item.quantity) || 0,
                        actualUnitPrice: Number(item.estimatedPrice) || 0,
                        receiveNote: '',
                      };
                      const isShort = draft.receivedQuantity < item.quantity;
                      return (
                        <div key={item.id || idx} className="p-3 space-y-2 hover:bg-slate-50/80">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="font-extrabold text-slate-900 flex items-center gap-1.5 flex-wrap">
                                <span>{item.name}</span>
                                <span className="text-[10px] font-bold text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded">
                                  Ordered: {item.quantity} {item.unit}
                                </span>
                                {isShort && (
                                  <span className="text-[10px] font-extrabold text-amber-800 bg-amber-100 px-1.5 py-0.5 rounded">
                                    Shortage: -{item.quantity - draft.receivedQuantity} {item.unit} (ของขาด)
                                  </span>
                                )}
                              </div>
                              {item.nameTh && <div className="text-[11px] text-slate-500">{item.nameTh}</div>}
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              <div className="w-24">
                                <label className="text-[10px] font-bold text-slate-500 block">
                                  Received Qty ({item.unit})
                                </label>
                                <Input
                                  type="number"
                                  min="0"
                                  value={draft.receivedQuantity}
                                  onChange={(e) => {
                                    const val = Math.max(0, parseInt(e.target.value) || 0);
                                    setReceiveDraftItems((prev) => ({
                                      ...prev,
                                      [item.id]: { ...draft, receivedQuantity: val },
                                    }));
                                  }}
                                  className="h-8 text-xs font-black bg-white"
                                />
                              </div>

                              <div className="w-28">
                                <label className="text-[10px] font-bold text-slate-500 block">
                                  Actual Price/Unit (฿)
                                </label>
                                <Input
                                  type="number"
                                  min="0"
                                  value={draft.actualUnitPrice}
                                  onChange={(e) => {
                                    const val = Math.max(0, parseFloat(e.target.value) || 0);
                                    setReceiveDraftItems((prev) => ({
                                      ...prev,
                                      [item.id]: { ...draft, actualUnitPrice: val },
                                    }));
                                  }}
                                  className="h-8 text-xs font-bold bg-white"
                                />
                              </div>
                            </div>
                          </div>

                          <Input
                            value={draft.receiveNote}
                            onChange={(e) => {
                              const val = e.target.value;
                              setReceiveDraftItems((prev) => ({
                                ...prev,
                                [item.id]: { ...draft, receiveNote: val },
                              }));
                            }}
                            placeholder="Item remark (e.g. 1 gallon dented, backordered 2 boxes / หมายเหตุของขาดหรือชำรุด)..."
                            className="h-7 text-[11px] bg-slate-50"
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Delivery Note & Receipt Photos */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div className="space-y-1">
                    <label className="font-bold text-slate-700">
                      Tax Invoice / Delivery Note No. (เลขที่ใบส่งของ/ใบเสร็จ)
                    </label>
                    <Input
                      value={receiveDeliveryNoteNo}
                      onChange={(e) => setReceiveDeliveryNoteNo(e.target.value)}
                      placeholder="e.g. INV-2026-0942"
                      className="h-9 text-xs"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 flex items-center justify-between">
                      <span>Attach Receipt / Delivery Photos (แนบรูปใบส่งของ/ของที่รับจริง)</span>
                      <span className="text-[10px] font-extrabold text-emerald-700 bg-emerald-100 px-1.5 py-0.5 rounded">
                        Ctrl+V Supported
                      </span>
                    </label>
                    <label className="h-9 px-3 rounded-xl border border-dashed border-emerald-400 bg-emerald-50/50 hover:bg-emerald-100/60 text-emerald-800 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer">
                      <Camera size={14} />
                      <span>
                        + Upload or Press Ctrl+V to Paste Photo ({receiveReceiptUrls.length})
                      </span>
                      <input
                        type="file"
                        accept="image/*"
                        multiple
                        className="hidden"
                        onChange={async (e) => {
                          const files = Array.from(e.target.files || []);
                          for (const file of files) {
                            try {
                              const url = await readFileAsCompressedDataUrl(file);
                              setReceiveReceiptUrls((prev) => [...prev, url]);
                            } catch (err) {
                              console.error(err);
                            }
                          }
                        }}
                      />
                    </label>
                  </div>
                </div>

                {receiveReceiptUrls.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {receiveReceiptUrls.map((url, idx) => (
                      <div key={idx} className="relative group">
                        <img
                          src={url}
                          alt={`Receipt ${idx + 1}`}
                          onClick={() => setPreviewImageUrl(url)}
                          className="w-16 h-16 rounded-lg object-cover border border-emerald-300 cursor-pointer"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setReceiveReceiptUrls((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-rose-600 text-white text-[10px] flex items-center justify-center"
                        >
                          ×
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="space-y-1">
                  <label className="font-bold text-slate-700">
                    Overall Delivery Remarks (หมายเหตุการรับของเข้าสาขา)
                  </label>
                  <Input
                    value={receiveNotes}
                    onChange={(e) => setReceiveNotes(e.target.value)}
                    placeholder="e.g. Received in good condition by branch staff..."
                    className="h-9 text-xs"
                  />
                </div>
              </div>

              <DialogFooter className="p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setReceivingOrder(null)}
                  className="h-9 text-xs font-bold rounded-xl"
                >
                  Cancel (ยกเลิก)
                </Button>
                <Button
                  size="sm"
                  onClick={handleConfirmReceiveDelivery}
                  disabled={savingReceiveOrder}
                  className="h-9 px-5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold rounded-xl gap-1.5 shadow-sm cursor-pointer"
                >
                  <ClipboardCheck size={14} />
                  <span>
                    {savingReceiveOrder
                      ? 'Confirming & Adding Stock...'
                      : 'Confirm Receipt & Add to Stock (ยืนยันรับของเข้าสต็อก)'}
                  </span>
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* ======================================================== */}
      {/* 10. DIALOG: RECORD SUPPLY ORDER TO PETTY CASH MODAL      */}
      {/* ======================================================== */}
      <Dialog
        open={Boolean(pettyCashOrder)}
        onOpenChange={(open) => !open && setPettyCashOrder(null)}
      >
        <DialogContent className="max-w-lg p-0 overflow-hidden bg-white rounded-2xl border border-slate-200 shadow-2xl">
          {pettyCashOrder && (
            <>
              <DialogHeader className="p-5 bg-gradient-to-r from-violet-800 to-indigo-900 text-white">
                <div className="flex items-center gap-2.5">
                  <span className="p-2 rounded-xl bg-white/15 text-violet-200">
                    <Wallet size={20} />
                  </span>
                  <div>
                    <DialogTitle className="text-base font-black text-white">
                      Record Supply Expense to Petty Cash (ตัดจ่ายเงินสดย่อย)
                    </DialogTitle>
                    <p className="text-xs text-violet-200 mt-0.5">
                      Order #{pettyCashOrder.orderNumber} • {pettyCashOrder.branchName}
                    </p>
                  </div>
                </div>
              </DialogHeader>

              <div className="p-5 space-y-3.5 text-xs max-h-[72vh] overflow-y-auto custom-scrollbar">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="font-bold text-slate-700">
                      Petty Cash Custodian (ผู้ถือเงินสดย่อย) *
                    </label>
                    <select
                      value={pcHolderId}
                      onChange={(e) => {
                        const val = e.target.value;
                        setPcHolderId(val);
                        const found = staffHolders.find((u: any) => u.id === val);
                        if (found) setPcHolderName(found.name);
                      }}
                      className="w-full h-9 rounded-xl border border-slate-200 bg-slate-50 px-2.5 font-bold text-slate-800"
                    >
                      {staffHolders.map((u: any) => (
                        <option key={u.id} value={u.id}>
                          {u.name} ({u.role})
                        </option>
                      ))}
                      {staffHolders.length === 0 && currentUser && (
                        <option value={currentUser.id}>{currentUser.name}</option>
                      )}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="font-bold text-slate-700">
                      Expense Amount (ยอดเงินที่จ่ายจริง ฿) *
                    </label>
                    <Input
                      type="number"
                      min="1"
                      value={pcAmount}
                      onChange={(e) => setPcAmount(e.target.value)}
                      className="h-9 text-sm font-black text-violet-800"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="font-bold text-slate-700">
                      Expense Category (หมวดหมู่ค่าใช้จ่าย)
                    </label>
                    <select
                      value={pcCategory}
                      onChange={(e) => setPcCategory(e.target.value)}
                      className="w-full h-9 rounded-xl border border-slate-200 bg-slate-50 px-2.5 font-bold text-slate-800"
                    >
                      <option value="Laundry Chemicals & Supplies (น้ำยาซักรีดและอุปกรณ์สาขา)">
                        Laundry Chemicals & Supplies (น้ำยาซักรีดและอุปกรณ์สาขา)
                      </option>
                      <option value="Supplies & Packaging (น้ำยา/ถุงแพ็กผ้า/อุปกรณ์)">
                        Supplies & Packaging (น้ำยา/ถุงแพ็กผ้า/อุปกรณ์)
                      </option>
                      <option value="Branch Maintenance (ซ่อมบำรุงร้าน/เครื่องจักร)">
                        Branch Maintenance (ซ่อมบำรุงร้าน/เครื่องจักร)
                      </option>
                      <option value="Miscellaneous (เบ็ดเตล็ด)">Miscellaneous (เบ็ดเตล็ด)</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="font-bold text-slate-700">Payment Method (ช่องทางชำระ)</label>
                    <select
                      value={pcPaymentMethod}
                      onChange={(e) => setPcPaymentMethod(e.target.value)}
                      className="w-full h-9 rounded-xl border border-slate-200 bg-slate-50 px-2.5 font-bold text-slate-800"
                    >
                      <option value="Cash">Cash (เงินสด)</option>
                      <option value="PromptPay / Transfer">PromptPay / Transfer (โอนเงิน)</option>
                      <option value="Company Card">Company Card (บัตรบริษัท)</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="font-bold text-slate-700">Vendor / Store Name (ร้านค้า/ซัพพลายเออร์)</label>
                    <Input
                      value={pcVendorName}
                      onChange={(e) => setPcVendorName(e.target.value)}
                      placeholder="e.g. Makro / Ecolab / Shopee"
                      className="h-9 text-xs"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="font-bold text-slate-700">Invoice / Receipt No. (เลขที่ใบเสร็จ)</label>
                    <Input
                      value={pcInvoiceNo}
                      onChange={(e) => setPcInvoiceNo(e.target.value)}
                      placeholder="e.g. INV-2026-001"
                      className="h-9 text-xs"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-700 flex items-center justify-between">
                    <span>Attach Receipt Photo (แนบรูปใบเสร็จเบิกเงินสดย่อย)</span>
                    <span className="text-[10px] font-extrabold text-violet-700 bg-violet-100 px-1.5 py-0.5 rounded">
                      Ctrl+V Supported
                    </span>
                  </label>
                  <div className="flex items-center gap-2">
                    <label className="flex-1 h-9 px-3 rounded-xl border border-dashed border-violet-400 bg-violet-50/50 hover:bg-violet-100/60 text-violet-800 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer">
                      <Receipt size={14} />
                      <span>
                        + Upload or Press Ctrl+V to Paste Receipt ({pcReceiptUrls.length})
                      </span>
                      <input
                        type="file"
                        accept="image/*"
                        multiple
                        className="hidden"
                        onChange={async (e) => {
                          const files = Array.from(e.target.files || []);
                          for (const file of files) {
                            try {
                              const url = await readFileAsCompressedDataUrl(file);
                              setPcReceiptUrls((prev) => [...prev, url]);
                            } catch (err) {
                              console.error(err);
                            }
                          }
                        }}
                      />
                    </label>
                  </div>
                  {pcReceiptUrls.length > 0 && (
                    <div className="flex flex-wrap gap-2 pt-1.5">
                      {pcReceiptUrls.map((url, idx) => (
                        <div key={idx} className="relative">
                          <img
                            src={url}
                            alt={`Receipt ${idx + 1}`}
                            onClick={() => setPreviewImageUrl(url)}
                            className="w-14 h-14 rounded-lg object-cover border border-violet-300 cursor-pointer"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setPcReceiptUrls((prev) => prev.filter((_, i) => i !== idx))
                            }
                            className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-rose-600 text-white text-[10px] flex items-center justify-center"
                          >
                            ×
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <DialogFooter className="p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setPettyCashOrder(null)}
                  className="h-9 text-xs font-bold rounded-xl"
                >
                  Cancel (ยกเลิก)
                </Button>
                <Button
                  size="sm"
                  onClick={handleConfirmRecordPettyCash}
                  disabled={savingPettyCash || (parseFloat(pcAmount) || 0) <= 0}
                  className="h-9 px-5 bg-violet-700 hover:bg-violet-800 text-white text-xs font-extrabold rounded-xl gap-1.5 cursor-pointer"
                >
                  <Wallet size={14} />
                  <span>
                    {savingPettyCash
                      ? 'Recording...'
                      : `Record ฿${(parseFloat(pcAmount) || 0).toLocaleString()} to Petty Cash`}
                  </span>
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* ======================================================== */}
      {/* 11. DIALOG: ENLARGED IMAGE PREVIEW LIGHTBOX              */}
      {/* ======================================================== */}
      <Dialog
        open={Boolean(previewImageUrl)}
        onOpenChange={(open) => !open && setPreviewImageUrl(null)}
      >
        <DialogContent className="max-w-xl p-3 bg-slate-950/95 border border-slate-800 rounded-2xl shadow-2xl">
          <DialogHeader className="sr-only">
            <DialogTitle>Image Preview</DialogTitle>
          </DialogHeader>
          {previewImageUrl && (
            <div className="space-y-2">
              <div className="max-h-[75vh] overflow-auto flex items-center justify-center rounded-xl bg-black/50 p-2">
                <img
                  src={previewImageUrl}
                  alt="Preview"
                  className="max-h-[70vh] w-auto object-contain rounded-lg"
                />
              </div>
              <div className="flex justify-end">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setPreviewImageUrl(null)}
                  className="h-8 text-xs font-bold bg-white/10 text-white border-white/20 hover:bg-white/20 rounded-xl"
                >
                  Close Preview
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* ======================================================== */}
      {/* 12. DIALOG: MONTHLY STOREFRONT STOCK COUNT & TOP-UP SHEET */}
      {/* ======================================================== */}
      <Dialog open={isMonthlyStockSheetOpen} onOpenChange={setIsMonthlyStockSheetOpen}>
        <DialogContent className="max-w-4xl p-0 overflow-hidden bg-white rounded-2xl border border-slate-200 shadow-2xl">
          <DialogHeader className="p-5 bg-gradient-to-r from-emerald-900 via-teal-900 to-slate-900 text-white">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2.5">
                <span className="p-2 rounded-xl bg-white/15 text-emerald-300">
                  <ClipboardCheck size={20} />
                </span>
                <div>
                  <DialogTitle className="text-base sm:text-lg font-black text-white">
                    Monthly Storefront Stock Balance Update & Top-Up Order Sheet
                  </DialogTitle>
                  <p className="text-xs text-emerald-100/85 mt-0.5">
                    อัปเดตยอดสต็อกคงเหลือหน้าร้านส่งสำนักงานใหญ่ • บันทึกข้อมูลรายเดือนย้อนหลัง • สั่งเติมรายการที่ใกล้หมดในคลิกเดียว
                  </p>
                </div>
              </div>
              <Button
                type="button"
                size="sm"
                onClick={handleAutoFillSuggestedTopUp}
                className="h-8 px-3 bg-amber-500 hover:bg-amber-600 text-slate-950 font-black text-xs rounded-xl gap-1.5 cursor-pointer"
              >
                <Sparkles size={13} />
                <span>Auto-Fill Top-Up for Low Stock</span>
              </Button>
            </div>
          </DialogHeader>

          <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto custom-scrollbar text-xs">
            {/* Top Config Row: Month, Branch, Search & Category Filter */}
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200/90">
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-600 block">
                  Reporting Month (งวดเดือนที่บันทึก) *
                </label>
                <Input
                  type="month"
                  value={stockSheetMonthKey}
                  onChange={(e) => setStockSheetMonthKey(e.target.value)}
                  className="h-9 text-xs bg-white font-mono font-bold rounded-xl"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-600 block">
                  Storefront Branch (สาขาหน้าร้าน) *
                </label>
                {isAdmin || canProcessOrder ? (
                  <select
                    value={stockBranchId}
                    onChange={(e) => setStockBranchId(e.target.value)}
                    className="w-full h-9 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-bold text-slate-800"
                  >
                    <option value="ONLINE">Online Central Dispatch</option>
                    {shops.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="h-9 rounded-xl border border-slate-200 bg-slate-100 px-3 flex items-center gap-1.5 font-bold text-slate-800">
                    <Store size={13} className="text-emerald-600 shrink-0" />
                    <span className="truncate">
                      {shops.find((s) => s.id === effectiveStockBranchId)?.name || 'My Storefront'}
                    </span>
                  </div>
                )}
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-600 block">
                  Category Filter (หมวดหมู่)
                </label>
                <select
                  value={stockSheetCategory}
                  onChange={(e) => setStockSheetCategory(e.target.value)}
                  className="w-full h-9 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-bold text-slate-800"
                >
                  <option value="all">All Categories (ทุกหมวด)</option>
                  {Object.entries(SUPPLY_CATEGORY_LABELS).map(([k, cfg]) => (
                    <option key={k} value={k}>
                      {cfg.icon} {cfg.en}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-600 block">
                  Search Item (ค้นหาสินค้า)
                </label>
                <Input
                  value={stockSheetSearch}
                  onChange={(e) => setStockSheetSearch(e.target.value)}
                  placeholder="Search detergent, bag, hanger..."
                  className="h-9 text-xs bg-white rounded-xl"
                />
              </div>
            </div>

            {/* Storefront Stock Count Table */}
            <div className="rounded-xl border border-slate-200 overflow-hidden">
              <div className="max-h-80 overflow-y-auto custom-scrollbar">
                <table className="w-full text-xs border-collapse">
                  <thead className="sticky top-0 z-10 bg-slate-100 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="py-2.5 px-3 text-left font-extrabold uppercase text-[10px]">
                        Supply / Chemical Item
                      </th>
                      <th className="py-2.5 px-2 text-center font-extrabold uppercase text-[10px]">
                        Prev Recorded
                      </th>
                      <th className="py-2.5 px-2 text-center font-extrabold uppercase text-[10px] bg-emerald-50 text-emerald-900">
                        1. Current Storefront Stock (คงเหลือหน้าร้าน)
                      </th>
                      <th className="py-2.5 px-2 text-center font-extrabold uppercase text-[10px]">
                        Est. Used
                      </th>
                      <th className="py-2.5 px-3 text-center font-extrabold uppercase text-[10px] bg-sky-50 text-sky-900">
                        2. Top-Up Order Qty (สั่งเติม)
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {catalog
                      .filter((i) => i.available !== false)
                      .filter((i) => stockSheetCategory === 'all' || i.category === stockSheetCategory)
                      .filter((i) => {
                        const q = stockSheetSearch.trim().toLowerCase();
                        if (!q) return true;
                        return (
                          i.name.toLowerCase().includes(q) ||
                          (i.nameTh || '').toLowerCase().includes(q)
                        );
                      })
                      .map((item, idx) => {
                        const found = branchStock.find(
                          (s) => s.branchId === effectiveStockBranchId && s.catalogItemId === item.id
                        );
                        const defaultInitialQty = item.popular ? (idx % 3 === 0 ? 1 : 5) : 3;
                        const prevQty = found ? Number(found.quantity) : defaultInitialQty;
                        const minStock = found ? Number(found.minStock ?? 2) : 2;
                        const entry = stockSheetEntries[item.id] || {
                          closingStockQty: prevQty,
                          minStock,
                          topUpQty: 0,
                        };
                        const usedDiff = Math.max(0, prevQty - entry.closingStockQty);
                        const catCfg =
                          SUPPLY_CATEGORY_LABELS[item.category] || SUPPLY_CATEGORY_LABELS.other;

                        return (
                          <tr key={item.id} className="hover:bg-slate-50/80">
                            <td className="py-2 px-3">
                              <div className="font-black text-slate-900 flex items-center gap-1.5">
                                <span>{catCfg.icon}</span>
                                <span>{item.name}</span>
                              </div>
                              <div className="text-[11px] text-slate-500">
                                {item.nameTh} • ฿{item.estimatedPrice}/{item.defaultUnit} (Min: {minStock})
                              </div>
                            </td>
                            <td className="py-2 px-2 text-center font-bold text-slate-500">
                              {prevQty} {item.defaultUnit}
                            </td>
                            <td className="py-2 px-2 text-center bg-emerald-50/40">
                              <input
                                type="number"
                                min="0"
                                value={entry.closingStockQty}
                                onChange={(e) => {
                                  const nextVal = Math.max(0, parseInt(e.target.value) || 0);
                                  setStockSheetEntries((prev) => ({
                                    ...prev,
                                    [item.id]: {
                                      ...entry,
                                      closingStockQty: nextVal,
                                    },
                                  }));
                                }}
                                className="w-20 h-8 rounded-lg border border-emerald-300 bg-white px-2 text-center font-black text-emerald-950 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
                              />
                            </td>
                            <td className="py-2 px-2 text-center">
                              {usedDiff > 0 ? (
                                <span className="font-black text-rose-600">
                                  -{usedDiff} (~฿{(usedDiff * (item.estimatedPrice || 0)).toLocaleString()})
                                </span>
                              ) : (
                                <span className="text-slate-400">-</span>
                              )}
                            </td>
                            <td className="py-2 px-3 text-center bg-sky-50/40">
                              <input
                                type="number"
                                min="0"
                                value={entry.topUpQty}
                                onChange={(e) => {
                                  const nextTopUp = Math.max(0, parseInt(e.target.value) || 0);
                                  setStockSheetEntries((prev) => ({
                                    ...prev,
                                    [item.id]: {
                                      ...entry,
                                      topUpQty: nextTopUp,
                                    },
                                  }));
                                }}
                                className="w-20 h-8 rounded-lg border border-sky-300 bg-white px-2 text-center font-black text-sky-900 focus:outline-none focus:ring-2 focus:ring-sky-500/30"
                              />
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Bottom Options: Auto-create Top-Up Order & Remarks */}
            <div className="p-3.5 rounded-xl bg-sky-50/70 border border-sky-200 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex items-center gap-2 font-extrabold text-slate-900 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={stockSheetCreateOrder}
                    onChange={(e) => setStockSheetCreateOrder(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  <span>
                    Automatically submit a Top-Up Supply Order to Head Office for items with Top-Up Qty &gt; 0 (สร้างใบสั่งเติมส่งสำนักงานใหญ่อัตโนมัติ)
                  </span>
                </label>
                <span className="text-xs font-black text-sky-800">
                  Top-Up Items:{' '}
                  {Object.values(stockSheetEntries).filter((x) => Number(x.topUpQty) > 0).length} items
                </span>
              </div>

              <Input
                value={stockSheetNotes}
                onChange={(e) => setStockSheetNotes(e.target.value)}
                placeholder="Optional monthly storefront stock remarks for Head Office (หมายเหตุการนับสต็อกประจำเดือน)..."
                className="h-8.5 text-xs bg-white rounded-xl"
              />
            </div>
          </div>

          <DialogFooter className="p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between">
            <Button
              size="sm"
              variant="outline"
              onClick={() => setIsMonthlyStockSheetOpen(false)}
              className="h-9 text-xs font-bold rounded-xl"
            >
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={handleSaveMonthlyStockSheet}
              disabled={savingStockSheet}
              className="h-9 px-5 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white font-extrabold text-xs rounded-xl gap-2 cursor-pointer shadow-md"
            >
              <ClipboardCheck size={14} />
              <span>
                {savingStockSheet
                  ? 'Saving Monthly Record...'
                  : 'Save Storefront Stock Balance & Monthly Record (บันทึกยอดสต็อกรายเดือน)'}
              </span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ======================================================== */}
      {/* 13. DIALOG: VIEW STORED MONTHLY RECORD ARCHIVE           */}
      {/* ======================================================== */}
      <Dialog
        open={Boolean(viewingMonthlyRecord)}
        onOpenChange={(open) => !open && setViewingMonthlyRecord(null)}
      >
        <DialogContent className="max-w-3xl p-0 overflow-hidden bg-white rounded-2xl border border-slate-200 shadow-2xl">
          {viewingMonthlyRecord && (
            <>
              <DialogHeader className="p-5 bg-slate-900 text-white">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <DialogTitle className="text-base font-black text-white">
                      Monthly Storefront Stock & Consumption Record — {viewingMonthlyRecord.monthKey}
                    </DialogTitle>
                    <p className="text-xs text-slate-300 mt-0.5">
                      Branch: {viewingMonthlyRecord.branchName} • Updated by{' '}
                      {viewingMonthlyRecord.submittedByName} on{' '}
                      {new Date(viewingMonthlyRecord.updatedAt).toLocaleString('en-GB')}
                    </p>
                  </div>
                </div>
              </DialogHeader>

              <div className="p-5 space-y-4 max-h-[72vh] overflow-y-auto custom-scrollbar text-xs">
                <div className="grid grid-cols-3 gap-3">
                  <div className="p-3 rounded-xl bg-sky-50 border border-sky-200">
                    <div className="text-[10px] font-black uppercase text-sky-700">
                      💧 Chemical Spend ({viewingMonthlyRecord.monthKey})
                    </div>
                    <div className="text-lg font-black text-sky-900 mt-0.5">
                      ฿
                      {(
                        viewingMonthlyRecord.chemicalConsumedCost ||
                        viewingMonthlyRecord.chemicalTopUpOrderedCost ||
                        0
                      ).toLocaleString()}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-200">
                    <div className="text-[10px] font-black uppercase text-rose-700">
                      Total Consumed Cost
                    </div>
                    <div className="text-lg font-black text-rose-900 mt-0.5">
                      ฿{(viewingMonthlyRecord.totalConsumedCost || 0).toLocaleString()} (
                      {viewingMonthlyRecord.totalConsumedUnits} units)
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-200">
                    <div className="text-[10px] font-black uppercase text-indigo-700">
                      Top-Up Ordered
                    </div>
                    <div className="text-lg font-black text-indigo-900 mt-0.5">
                      ฿{(viewingMonthlyRecord.totalTopUpOrderedCost || 0).toLocaleString()} (+
                      {viewingMonthlyRecord.totalTopUpOrderedUnits} units)
                    </div>
                  </div>
                </div>

                {viewingMonthlyRecord.notes && (
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-slate-700">
                    <strong>Notes:</strong> {viewingMonthlyRecord.notes}
                  </div>
                )}

                <div className="rounded-xl border border-slate-200 overflow-hidden">
                  <table className="w-full text-xs border-collapse">
                    <thead className="bg-slate-100 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="py-2 px-3 text-left font-extrabold uppercase text-[10px]">
                          Item
                        </th>
                        <th className="py-2 px-2 text-right font-extrabold uppercase text-[10px]">
                          Storefront Closing Stock
                        </th>
                        <th className="py-2 px-2 text-right font-extrabold uppercase text-[10px]">
                          Consumed
                        </th>
                        <th className="py-2 px-3 text-right font-extrabold uppercase text-[10px]">
                          Top-Up Ordered
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(viewingMonthlyRecord.items || []).map((it) => (
                        <tr key={it.catalogItemId} className="hover:bg-slate-50">
                          <td className="py-2 px-3">
                            <div className="font-bold text-slate-900">{it.name}</div>
                            <div className="text-[10px] text-slate-500">
                              {it.nameTh} • ฿{it.unitPrice}/{it.unit}
                            </div>
                          </td>
                          <td className="py-2 px-2 text-right font-black text-emerald-700">
                            {it.closingStockQty} {it.unit}
                          </td>
                          <td className="py-2 px-2 text-right font-bold text-rose-700">
                            {it.consumedQty} (฿{(it.consumedCost || 0).toLocaleString()})
                          </td>
                          <td className="py-2 px-3 text-right font-bold text-indigo-700">
                            +{it.topUpOrderedQty} (฿{(it.topUpOrderedCost || 0).toLocaleString()})
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <DialogFooter className="p-4 bg-slate-50 border-t border-slate-200 flex justify-end">
                <Button
                  size="sm"
                  onClick={() => setViewingMonthlyRecord(null)}
                  className="h-8 px-4 text-xs font-bold rounded-xl"
                >
                  Close
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
