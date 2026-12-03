"use client";

import React, { useState, useSyncExternalStore, useRef, useMemo } from "react";
import { priceListStore, serviceStore, type PriceList, type PriceListItem } from "@/lib/store";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import {
  Plus,
  Trash2,
  Edit3,
  Copy,
  Tag,
  CheckCircle2,
  Building,
  Search,
  RotateCcw,
  X,
  SlidersHorizontal,
  LayoutGrid,
  List,
} from "lucide-react";

type CatalogFilter = "all" | "corporate" | "custom" | "default";

export function AdminPriceLists({ embedded = false }: { embedded?: boolean }) {
  const priceLists = useSyncExternalStore(
    priceListStore.subscribe,
    priceListStore.getSnapshot,
    priceListStore.getSnapshot
  );
  const services = useSyncExternalStore(
    serviceStore.subscribe,
    serviceStore.getSnapshot,
    serviceStore.getSnapshot
  );

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingList, setEditingList] = useState<PriceList | null>(null);
  const [name, setName] = useState("");
  const [servicePrices, setServicePrices] = useState<Record<string, number>>({});
  const [isCorporateCatalog, setIsCorporateCatalog] = useState(true);
  const [customItems, setCustomItems] = useState<PriceListItem[]>([]);
  const [catalogSearch, setCatalogSearch] = useState("");

  // List filtering & layout controls
  const [listSearch, setListSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<CatalogFilter>("all");
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");

  const originalPriceListRef = useRef<{
    baseName: string;
    baseIsCorporate: boolean;
    baseServicePrices: Record<string, number>;
    baseCustomItems: PriceListItem[];
  } | null>(null);

  const counts = useMemo(() => {
    let corporate = 0;
    let custom = 0;
    let defaultCount = 0;
    for (const list of priceLists) {
      const isCorp = Boolean(list.isCorporate || (list.customItems && list.customItems.length > 0));
      if (list.isDefault) defaultCount++;
      else if (isCorp) corporate++;
      else custom++;
    }
    return { total: priceLists.length, corporate, custom, defaultCount };
  }, [priceLists]);

  const filteredPriceLists = useMemo(() => {
    const q = listSearch.trim().toLowerCase();
    return priceLists.filter((list) => {
      const isCorp = Boolean(list.isCorporate || (list.customItems && list.customItems.length > 0));
      if (typeFilter === "corporate" && !isCorp) return false;
      if (typeFilter === "default" && !list.isDefault) return false;
      if (typeFilter === "custom" && (list.isDefault || isCorp)) return false;
      if (q && !list.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [priceLists, listSearch, typeFilter]);

  const openCreateModal = () => {
    setName("");
    setServicePrices({});
    setIsCorporateCatalog(true);
    setCatalogSearch("");
    const initialItems: PriceListItem[] = services
      .filter((s) => s.isActive !== false && s.category !== "PACKAGE")
      .map((s) => ({
        id: s.id,
        serviceId: s.id,
        name: s.name,
        nameEn: s.nameEn || null,
        category: s.category || "GENERAL",
        unit: s.unit || "pcs",
        price: s.price || 0,
      }));
    setCustomItems(initialItems);
    setEditingList(null);
    setIsModalOpen(true);
  };

  const handleDuplicate = (baseList: PriceList) => {
    setName(`${baseList.name} (Copy)`);
    const isCorp = Boolean(baseList.isCorporate || (baseList.customItems && baseList.customItems.length > 0));
    setIsCorporateCatalog(isCorp);
    setCatalogSearch("");
    if (isCorp && baseList.customItems) {
      setCustomItems(
        baseList.customItems.map((it) => ({
          ...it,
          id: `ITEM-${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 6)}`,
        }))
      );
    } else {
      setCustomItems([]);
    }
    setServicePrices({ ...baseList.servicePrices });
    setEditingList(null);
    setIsModalOpen(true);
  };

  const applyPriceListToForm = (list: PriceList) => {
    setEditingList(list);
    setName(list.name);
    const isCorp = Boolean(list.isCorporate || (list.customItems && list.customItems.length > 0));
    setIsCorporateCatalog(isCorp);
    setCatalogSearch("");
    const clonedItems = isCorp && list.customItems ? list.customItems.map((it) => ({ ...it })) : [];
    const clonedPrices = { ...(list.servicePrices || {}) };
    setCustomItems(clonedItems);
    setServicePrices(clonedPrices);
    originalPriceListRef.current = {
      baseName: list.name,
      baseIsCorporate: isCorp,
      baseServicePrices: { ...clonedPrices },
      baseCustomItems: clonedItems.map((it) => ({ ...it })),
    };
  };

  const handleEdit = (list: PriceList) => {
    applyPriceListToForm(list);
    setIsModalOpen(true);
  };

  const handleDelete = (id: string, listName: string) => {
    if (confirm(`Are you sure you want to delete ${listName}? Customers using this will revert to Regular.`)) {
      priceListStore.deletePriceList(id);
      toast.success("Price list deleted");
    }
  };

  const handlePriceChange = (serviceId: string, val: string) => {
    const num = parseFloat(val);
    setServicePrices((prev) => ({ ...prev, [serviceId]: isNaN(num) ? 0 : num }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      toast.error("Please enter a name");
      return;
    }

    if (isCorporateCatalog) {
      const validItems = customItems.filter((it) => it.name.trim().length > 0);
      if (validItems.length === 0) {
        toast.error("Please add at least 1 valid item to this corporate contract");
        return;
      }

      if (editingList) {
        const baseSnap = originalPriceListRef.current;
        const res = await priceListStore.updatePriceList(editingList.id, {
          name: name.trim(),
          isCorporate: true,
          customItems: validItems,
          servicePrices: {},
          baseName: baseSnap?.baseName,
          baseServicePrices: baseSnap?.baseServicePrices,
          baseCustomItems: baseSnap?.baseCustomItems,
        });
        if (res?.isConflict && res?.latestPriceList) {
          applyPriceListToForm(res.latestPriceList);
          toast.warning("This corporate catalog was recently modified by another user. Latest data has been loaded—please review before saving again.");
          return;
        }
        toast.success("Corporate B2B catalog updated");
      } else {
        await priceListStore.addPriceList({
          name: name.trim(),
          isCorporate: true,
          customItems: validItems,
          servicePrices: {},
        });
        toast.success("Corporate B2B catalog created");
      }
    } else {
      const cleanedServicePrices: Record<string, number> = {};
      for (const [serviceId, price] of Object.entries(servicePrices)) {
        const baseService = services.find((s) => s.id === serviceId);
        if (!baseService || baseService.category === "PACKAGE") continue;
        if (baseService.price === price) continue;
        cleanedServicePrices[serviceId] = price;
      }

      if (editingList) {
        const baseSnap = originalPriceListRef.current;
        const res = await priceListStore.updatePriceList(editingList.id, {
          name: name.trim(),
          isCorporate: false,
          customItems: undefined,
          servicePrices: cleanedServicePrices,
          baseName: baseSnap?.baseName,
          baseServicePrices: baseSnap?.baseServicePrices,
          baseCustomItems: baseSnap?.baseCustomItems,
        });
        if (res?.isConflict && res?.latestPriceList) {
          applyPriceListToForm(res.latestPriceList);
          toast.warning("This price list was recently modified by another user. Latest data has been loaded—please review before saving again.");
          return;
        }
        toast.success("Price list updated");
      } else {
        await priceListStore.addPriceList({
          name: name.trim(),
          isCorporate: false,
          customItems: undefined,
          servicePrices: cleanedServicePrices,
        });
        toast.success("Price list created");
      }
    }
    setIsModalOpen(false);
  };

  return (
    <div className={embedded ? "space-y-5" : "p-4 sm:p-6 lg:p-8 max-w-6xl mx-auto w-full space-y-6 animate-in fade-in slide-in-from-bottom-3 duration-400"}>
      {/* Header Banner (standalone mode) */}
      {!embedded && (
        <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-slate-950 via-slate-900 to-indigo-950 text-white p-6 sm:p-8 shadow-xl shadow-slate-950/20 border border-slate-800/80">
          <div className="pointer-events-none absolute -right-16 -top-16 w-80 h-80 rounded-full bg-indigo-500/15 blur-3xl" />
          <div className="pointer-events-none absolute right-32 -bottom-20 w-72 h-72 rounded-full bg-amber-500/10 blur-2xl" />

          <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
            <div className="space-y-2">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-black tracking-wider uppercase bg-white/10 text-indigo-200 backdrop-blur-md border border-white/15">
                <SlidersHorizontal size={12} className="text-indigo-400" />
                Pricing &amp; Corporate Contracts
              </span>
              <h1 className="text-2xl sm:text-3xl lg:text-4xl font-black tracking-tight text-white">
                Dynamic Price Lists
              </h1>
              <p className="text-xs sm:text-sm text-slate-300 font-medium max-w-xl leading-relaxed">
                Manage custom customer tiers and corporate B2B contract catalogs separately from general system settings.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <div className="grid grid-cols-3 gap-2">
                <div className="px-3.5 py-2.5 rounded-2xl bg-white/5 border border-white/10 backdrop-blur-md">
                  <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Total</div>
                  <div className="text-lg font-black text-white mt-0.5">{counts.total}</div>
                </div>
                <div className="px-3.5 py-2.5 rounded-2xl bg-amber-500/10 border border-amber-400/20 backdrop-blur-md">
                  <div className="text-[10px] font-bold text-amber-300 uppercase tracking-wider">Corporate</div>
                  <div className="text-lg font-black text-white mt-0.5">{counts.corporate}</div>
                </div>
                <div className="px-3.5 py-2.5 rounded-2xl bg-indigo-500/10 border border-indigo-400/20 backdrop-blur-md">
                  <div className="text-[10px] font-bold text-indigo-300 uppercase tracking-wider">Custom</div>
                  <div className="text-lg font-black text-white mt-0.5">{counts.custom}</div>
                </div>
              </div>

              <Button
                onClick={openCreateModal}
                className="bg-indigo-500 hover:bg-indigo-400 text-white font-bold text-xs h-11 px-5 rounded-2xl shadow-lg shadow-indigo-500/30 cursor-pointer transition-all gap-1.5"
              >
                <Plus size={16} />
                <span>Add Price List</span>
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Filter & Search Toolbar */}
      <div className="bg-white rounded-3xl border border-slate-200/80 p-5 sm:p-6 shadow-xs space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-4 border-b border-slate-100">
          {/* Category Pills */}
          <div className="flex items-center gap-1.5 flex-wrap">
            {([
              { id: "all", label: "All Catalogs", count: counts.total },
              { id: "corporate", label: "Corporate B2B", count: counts.corporate },
              { id: "custom", label: "Custom Special", count: counts.custom },
              { id: "default", label: "Default Base", count: counts.defaultCount },
            ] as const).map((tab) => {
              const isActive = typeFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setTypeFilter(tab.id)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-extrabold transition-all cursor-pointer ${
                    isActive
                      ? "bg-slate-900 text-white shadow-xs"
                      : "bg-slate-100/80 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`px-1.5 py-0.2 rounded-full text-[10px] font-black ${
                      isActive ? "bg-white/20 text-white" : "bg-white text-slate-700"
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Search + View Toggle + Embedded Add Button */}
          <div className="flex items-center gap-2">
            <div className="relative flex-1 md:w-56">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <Input
                value={listSearch}
                onChange={(e) => setListSearch(e.target.value)}
                placeholder="Search price lists..."
                className="h-9 pl-8.5 pr-8 text-xs rounded-xl bg-slate-50/80 border-slate-200 focus:bg-white focus:border-indigo-400"
              />
              {listSearch && (
                <button
                  type="button"
                  onClick={() => setListSearch("")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X size={13} />
                </button>
              )}
            </div>

            <div className="flex items-center bg-slate-100 p-0.5 rounded-xl border border-slate-200/70 shrink-0">
              <button
                type="button"
                onClick={() => setViewMode("grid")}
                className={`p-1.5 rounded-lg transition-all cursor-pointer ${
                  viewMode === "grid" ? "bg-white text-indigo-600 shadow-2xs" : "text-slate-400 hover:text-slate-700"
                }`}
                title="Grid view"
              >
                <LayoutGrid size={14} />
              </button>
              <button
                type="button"
                onClick={() => setViewMode("list")}
                className={`p-1.5 rounded-lg transition-all cursor-pointer ${
                  viewMode === "list" ? "bg-white text-indigo-600 shadow-2xs" : "text-slate-400 hover:text-slate-700"
                }`}
                title="Compact list view"
              >
                <List size={14} />
              </button>
            </div>

            {embedded && (
              <Button
                onClick={openCreateModal}
                className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs h-9 px-3.5 rounded-xl shadow-xs cursor-pointer transition-all gap-1.5 shrink-0"
              >
                <Plus size={14} />
                <span>Add Price List</span>
              </Button>
            )}
          </div>
        </div>

        {/* Catalog Grid or Compact List */}
        {filteredPriceLists.length === 0 ? (
          <div className="text-center py-12 text-slate-400 text-sm font-medium">
            No price lists match your filter.
          </div>
        ) : viewMode === "grid" ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {filteredPriceLists.map((list) => {
              const isCorp = Boolean(list.isCorporate || (list.customItems && list.customItems.length > 0));
              const itemCount = isCorp
                ? list.customItems?.length || 0
                : Object.keys(list.servicePrices || {}).length;

              return (
                <div
                  key={list.id}
                  className="group rounded-2xl bg-slate-50/60 hover:bg-white border border-slate-200/80 hover:border-indigo-300 p-4 shadow-2xs hover:shadow-md transition-all duration-200 flex flex-col justify-between gap-3.5"
                >
                  <div className="space-y-2.5 min-w-0">
                    <div className="flex items-start justify-between gap-2">
                      <h4 className="font-extrabold text-slate-900 text-sm sm:text-[15px] leading-snug tracking-tight group-hover:text-indigo-900 transition-colors line-clamp-2">
                        {list.name}
                      </h4>
                      {!list.isDefault && (
                        <button
                          type="button"
                          onClick={() => handleDelete(list.id, list.name)}
                          className="h-7 w-7 shrink-0 inline-flex items-center justify-center text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                          title="Delete price list"
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 flex-wrap">
                      {list.isDefault && (
                        <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100 border-none font-black uppercase text-[9px] tracking-wider px-2 py-0.5 rounded-md flex items-center gap-1">
                          <CheckCircle2 size={10} className="text-emerald-700" /> Default Base
                        </Badge>
                      )}
                      {isCorp && (
                        <Badge className="bg-amber-100 text-amber-900 hover:bg-amber-100 border border-amber-300/80 font-extrabold uppercase text-[9px] tracking-wider px-2 py-0.5 rounded-md flex items-center gap-1">
                          <Building size={10} className="text-amber-800" /> Corporate
                        </Badge>
                      )}
                      {!list.isDefault && !isCorp && (
                        <Badge className="bg-slate-100 text-slate-700 hover:bg-slate-100 border-slate-200 font-bold uppercase text-[9px] tracking-wider px-2 py-0.5 rounded-md">
                          Custom Special
                        </Badge>
                      )}

                      <span
                        className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-md border ${
                          isCorp
                            ? "bg-amber-50/80 text-amber-900 border-amber-200/80"
                            : "bg-white text-slate-600 border-slate-200/80"
                        }`}
                      >
                        <Tag size={10} className={isCorp ? "text-amber-600" : "text-slate-400"} />
                        <strong className="font-black text-slate-900">{itemCount}</strong>{" "}
                        {isCorp ? "items" : "overrides"}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 pt-2.5 border-t border-slate-200/60">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => handleDuplicate(list)}
                      className="flex-1 h-8 px-2.5 gap-1 border-slate-200 hover:border-indigo-300 hover:text-indigo-700 hover:bg-indigo-50/70 text-[11px] font-bold rounded-xl transition-all cursor-pointer"
                    >
                      <Copy size={12} className="text-slate-400 group-hover:text-indigo-600" />
                      <span>Duplicate</span>
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => handleEdit(list)}
                      className="flex-1 h-8 px-2.5 gap-1 border-slate-200 hover:border-slate-300 hover:bg-slate-100 text-slate-800 text-[11px] font-bold rounded-xl transition-all cursor-pointer"
                    >
                      <Edit3 size={12} className="text-slate-500" />
                      <span>Edit</span>
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="divide-y divide-slate-100 border border-slate-200/80 rounded-2xl overflow-hidden">
            {filteredPriceLists.map((list) => {
              const isCorp = Boolean(list.isCorporate || (list.customItems && list.customItems.length > 0));
              const itemCount = isCorp
                ? list.customItems?.length || 0
                : Object.keys(list.servicePrices || {}).length;

              return (
                <div
                  key={list.id}
                  className="group bg-white hover:bg-slate-50/80 px-4 py-3 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                >
                  <div className="flex items-center gap-2.5 flex-wrap min-w-0">
                    <h4 className="font-extrabold text-slate-900 text-sm tracking-tight group-hover:text-indigo-900">
                      {list.name}
                    </h4>
                    {list.isDefault && (
                      <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100 border-none font-black uppercase text-[9px] px-1.5 py-0.5 rounded-md">
                        Default Base
                      </Badge>
                    )}
                    {isCorp && (
                      <Badge className="bg-amber-100 text-amber-900 hover:bg-amber-100 border border-amber-300/80 font-extrabold uppercase text-[9px] px-1.5 py-0.5 rounded-md">
                        Corporate
                      </Badge>
                    )}
                    {!list.isDefault && !isCorp && (
                      <Badge className="bg-slate-100 text-slate-700 hover:bg-slate-100 border-slate-200 font-bold uppercase text-[9px] px-1.5 py-0.5 rounded-md">
                        Custom Special
                      </Badge>
                    )}
                    <span className="text-[11px] font-semibold text-slate-500">
                      • <strong className="text-slate-800">{itemCount}</strong> {isCorp ? "contract items" : "overridden prices"}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => handleDuplicate(list)}
                      className="h-8 px-2.5 gap-1 border-slate-200 hover:border-indigo-300 hover:text-indigo-700 text-[11px] font-bold rounded-lg cursor-pointer"
                    >
                      <Copy size={12} />
                      <span>Duplicate</span>
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => handleEdit(list)}
                      className="h-8 px-2.5 gap-1 border-slate-200 hover:bg-slate-100 text-slate-800 text-[11px] font-bold rounded-lg cursor-pointer"
                    >
                      <Edit3 size={12} />
                      <span>Edit</span>
                    </Button>
                    {!list.isDefault && (
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => handleDelete(list.id, list.name)}
                        className="h-8 w-8 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"
                        title="Delete price list"
                      >
                        <Trash2 size={14} />
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Create / Edit Price List Modal */}
      <Dialog open={isModalOpen} onOpenChange={setIsModalOpen}>
        <DialogContent className="max-w-4xl max-h-[90vh] flex flex-col p-0 overflow-hidden rounded-2xl border-none shadow-2xl">
          <form onSubmit={handleSubmit} className="flex flex-col h-full max-h-[90vh]">
            <DialogHeader className="p-8 bg-slate-900 text-white shrink-0">
              <DialogTitle className="text-2xl font-black tracking-tight flex items-center gap-2.5">
                {isCorporateCatalog ? <Building className="text-amber-400" size={26} /> : <Tag className="text-indigo-400" size={26} />}
                {editingList
                  ? isCorporateCatalog
                    ? "Edit Corporate B2B Catalog"
                    : "Edit Price List"
                  : isCorporateCatalog
                  ? "Create Corporate B2B Catalog"
                  : "Create New Price List"}
              </DialogTitle>
              <DialogDescription className="text-slate-300 text-sm mt-1">
                {isCorporateCatalog
                  ? "Define independent contract items and pricing exclusively for this corporate client. Add, remove, or customize items freely."
                  : "Configure custom price overrides for specific services. Unmodified items will automatically inherit the standard store base price."}
              </DialogDescription>
            </DialogHeader>

            <div className="flex-1 overflow-y-auto p-8 bg-slate-50/50">
              <div className="space-y-8">
                {/* Catalog Type Switcher */}
                <div className="space-y-2">
                  <Label className="text-xs font-black text-slate-400 uppercase tracking-widest">Catalog Type</Label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        setIsCorporateCatalog(true);
                        if (customItems.length === 0) {
                          const initialItems: PriceListItem[] = services
                            .filter((s) => s.isActive !== false && s.category !== "PACKAGE")
                            .map((s) => ({
                              id: s.id,
                              serviceId: s.id,
                              name: s.name,
                              nameEn: s.nameEn || null,
                              category: s.category || "GENERAL",
                              unit: s.unit || "pcs",
                              price: servicePrices[s.id] ?? s.price ?? 0,
                            }));
                          setCustomItems(initialItems);
                        }
                      }}
                      className={`p-4 rounded-2xl border text-left transition-all cursor-pointer flex flex-col justify-between gap-2 ${
                        isCorporateCatalog
                          ? "border-amber-400 bg-amber-50/70 shadow-sm ring-2 ring-amber-400/20"
                          : "border-slate-200 bg-white hover:bg-slate-50 text-slate-600"
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-extrabold text-sm flex items-center gap-2 text-amber-950">
                          <Building size={16} className="text-amber-600" />
                          Corporate B2B Catalog
                        </span>
                        {isCorporateCatalog && (
                          <span className="text-[10px] font-black uppercase bg-amber-500 text-white px-2 py-0.5 rounded-full">
                            Active
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-amber-900/80 leading-relaxed font-medium">
                        Dedicated product catalog for this company. Freely add, remove, and set custom contract prices.
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setIsCorporateCatalog(false)}
                      className={`p-4 rounded-2xl border text-left transition-all cursor-pointer flex flex-col justify-between gap-2 ${
                        !isCorporateCatalog
                          ? "border-indigo-400 bg-indigo-50/70 shadow-sm ring-2 ring-indigo-400/20"
                          : "border-slate-200 bg-white hover:bg-slate-50 text-slate-600"
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-extrabold text-sm flex items-center gap-2 text-indigo-950">
                          <Tag size={16} className="text-indigo-600" />
                          Standard Price Override
                        </span>
                        {!isCorporateCatalog && (
                          <span className="text-[10px] font-black uppercase bg-indigo-600 text-white px-2 py-0.5 rounded-full">
                            Active
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-indigo-900/80 leading-relaxed font-medium">
                        Uses the store&apos;s main service catalog with custom discounted overrides on selected items.
                      </p>
                    </button>
                  </div>
                </div>

                <div className="space-y-3">
                  <Label className="text-xs font-black text-slate-400 uppercase tracking-widest">
                    {isCorporateCatalog ? "Company / Contract Identification" : "Price List Identification"}
                  </Label>
                  <Input
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={
                      isCorporateCatalog
                        ? "e.g. Corporate - Hotel Marriott, Corporate - Bangkok Hospital"
                        : "e.g. Wholesale Partners, VIP Members"
                    }
                    className="h-14 bg-white text-lg font-bold border-slate-200 focus-visible:ring-indigo-500 rounded-xl shadow-sm"
                  />
                </div>

                {isCorporateCatalog ? (
                  <div className="space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <Label className="text-xs font-black text-slate-400 uppercase tracking-widest block mb-1">
                          Contract Product Items
                        </Label>
                        <p className="text-xs text-slate-500 font-medium">
                          Remove unused items or add custom items exclusive to this corporate contract.
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <div className="relative">
                          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                          <Input
                            placeholder="Search items..."
                            value={catalogSearch}
                            onChange={(e) => setCatalogSearch(e.target.value)}
                            className="h-9 pl-8 w-44 text-xs bg-white rounded-xl"
                          />
                        </div>
                        <Button
                          type="button"
                          onClick={() => {
                            const newItem: PriceListItem = {
                              id: `ITEM-${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 6)}`,
                              name: "",
                              nameEn: "",
                              category: "B2B",
                              unit: "pcs",
                              price: 0,
                            };
                            setCustomItems((prev) => [newItem, ...prev]);
                            toast.success("New item row added. Please enter item name and price.");
                          }}
                          className="h-9 px-3 text-xs bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-xl gap-1.5 shadow-sm cursor-pointer shrink-0"
                        >
                          <Plus size={14} /> Add Contract Item
                        </Button>
                      </div>
                    </div>

                    <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
                      <div className="max-h-[420px] overflow-y-auto">
                        <table className="w-full text-sm text-left">
                          <thead className="bg-amber-50/70 border-b border-amber-200/60 text-[10px] uppercase font-black text-amber-950 tracking-wider sticky top-0 z-10">
                            <tr>
                              <th className="px-4 py-3 w-[45px]">#</th>
                              <th className="px-4 py-3">Item / Service Name</th>
                              <th className="px-4 py-3 w-[140px]">Category</th>
                              <th className="px-4 py-3 w-[110px]">Unit</th>
                              <th className="px-4 py-3 w-[150px]">Contract Price (฿)</th>
                              <th className="px-4 py-3 w-[60px] text-center">Delete</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {customItems.length === 0 ? (
                              <tr>
                                <td colSpan={6} className="text-center py-10 text-slate-400 text-xs">
                                  No contract items yet. Click &quot;+ Add Contract Item&quot; to get started.
                                </td>
                              </tr>
                            ) : (
                              customItems
                                .map((item, index) => ({ item, index }))
                                .filter(({ item }) => {
                                  if (!catalogSearch.trim()) return true;
                                  const q = catalogSearch.toLowerCase();
                                  return (
                                    item.name.toLowerCase().includes(q) ||
                                    (item.nameEn && item.nameEn.toLowerCase().includes(q)) ||
                                    (item.category && item.category.toLowerCase().includes(q))
                                  );
                                })
                                .map(({ item, index }) => (
                                  <tr key={item.id || index} className="hover:bg-amber-50/20 transition-colors">
                                    <td className="px-4 py-2.5 text-xs font-mono text-slate-400 font-bold">
                                      {index + 1}
                                    </td>
                                    <td className="px-4 py-2.5">
                                      <Input
                                        placeholder="Enter item/service name, e.g. Bed Sheet 350 TC"
                                        value={item.name}
                                        onChange={(e) => {
                                          const val = e.target.value;
                                          setCustomItems((prev) => {
                                            const next = [...prev];
                                            next[index] = { ...next[index], name: val };
                                            return next;
                                          });
                                        }}
                                        className="h-9 text-xs font-bold text-slate-900 bg-white border-slate-200 rounded-xl"
                                      />
                                    </td>
                                    <td className="px-4 py-2.5">
                                      <Input
                                        placeholder="Category"
                                        value={item.category || ""}
                                        onChange={(e) => {
                                          const val = e.target.value.toUpperCase();
                                          setCustomItems((prev) => {
                                            const next = [...prev];
                                            next[index] = { ...next[index], category: val };
                                            return next;
                                          });
                                        }}
                                        className="h-9 text-xs font-bold uppercase text-slate-700 bg-white border-slate-200 rounded-xl"
                                      />
                                    </td>
                                    <td className="px-4 py-2.5">
                                      <Input
                                        placeholder="e.g. pcs, kg"
                                        value={item.unit || ""}
                                        onChange={(e) => {
                                          const val = e.target.value;
                                          setCustomItems((prev) => {
                                            const next = [...prev];
                                            next[index] = { ...next[index], unit: val };
                                            return next;
                                          });
                                        }}
                                        className="h-9 text-xs text-slate-700 bg-white border-slate-200 rounded-xl"
                                      />
                                    </td>
                                    <td className="px-4 py-2.5">
                                      <div className="relative">
                                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs font-bold">฿</span>
                                        <Input
                                          type="number"
                                          step="0.01"
                                          value={item.price}
                                          onChange={(e) => {
                                            const val = parseFloat(e.target.value) || 0;
                                            setCustomItems((prev) => {
                                              const next = [...prev];
                                              next[index] = { ...next[index], price: val };
                                              return next;
                                            });
                                          }}
                                          className="h-9 text-xs font-bold font-mono pl-7 bg-white border-amber-300 focus-visible:ring-amber-500 rounded-xl text-amber-950"
                                        />
                                      </div>
                                    </td>
                                    <td className="px-4 py-2.5 text-center">
                                      <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon"
                                        onClick={() => {
                                          setCustomItems((prev) => prev.filter((_, i) => i !== index));
                                        }}
                                        className="h-8 w-8 text-rose-500 hover:text-rose-700 hover:bg-rose-50 rounded-lg cursor-pointer"
                                        title="Remove item from contract"
                                      >
                                        <Trash2 size={14} />
                                      </Button>
                                    </td>
                                  </tr>
                                ))
                            )}
                          </tbody>
                        </table>
                      </div>
                      <div className="p-3 bg-slate-50 border-t border-slate-200 text-xs font-bold text-slate-600 flex justify-between items-center">
                        <span>
                          Total items in this contract: <strong className="text-amber-800">{customItems.length}</strong> items
                        </span>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            const newItem: PriceListItem = {
                              id: `ITEM-${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 6)}`,
                              name: "",
                              nameEn: "",
                              category: "B2B",
                              unit: "pcs",
                              price: 0,
                            };
                            setCustomItems((prev) => [...prev, newItem]);
                          }}
                          className="h-7 text-xs border-dashed border-amber-400 text-amber-800 hover:bg-amber-100 rounded-lg cursor-pointer"
                        >
                          <Plus size={12} className="mr-1" /> Add 1 More Item
                        </Button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <Label className="text-xs font-black text-slate-400 uppercase tracking-widest">
                        Pricing Configuration (
                        {services.filter((s) => s.category !== "PACKAGE" && servicePrices[s.id] !== undefined && servicePrices[s.id] !== s.price).length}{" "}
                        Overrides)
                      </Label>
                      <div className="relative w-full sm:w-64">
                        <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                        <Input
                          placeholder="Search service name or category..."
                          value={catalogSearch}
                          onChange={(e) => setCatalogSearch(e.target.value)}
                          className="h-9 pl-8 text-xs rounded-xl bg-white border-slate-200"
                        />
                      </div>
                    </div>
                    <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
                      <table className="w-full text-sm text-left">
                        <thead className="bg-slate-100/50 border-b border-slate-200 text-[10px] uppercase font-black text-slate-500 tracking-wider">
                          <tr>
                            <th className="px-6 py-4">Service Name</th>
                            <th className="px-6 py-4 w-[140px]">Base Price</th>
                            <th className="px-6 py-4 w-[280px]">Custom Override (฿)</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {services
                            .filter((service) => service.category !== "PACKAGE")
                            .filter((service) => {
                              if (!catalogSearch.trim()) return true;
                              const q = catalogSearch.toLowerCase();
                              return (
                                service.name.toLowerCase().includes(q) ||
                                (service.nameEn || "").toLowerCase().includes(q) ||
                                (service.category || "").toLowerCase().includes(q) ||
                                service.id.toLowerCase().includes(q)
                              );
                            })
                            .map((service) => (
                              <tr key={service.id} className="hover:bg-slate-50 transition-colors group">
                                <td className="px-6 py-4">
                                  <div className="font-bold text-slate-900 text-base">{service.name}</div>
                                  <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mt-0.5">
                                    {service.category}
                                  </div>
                                </td>
                                <td className="px-6 py-4 font-semibold text-slate-500">
                                  ฿{service.price.toLocaleString()}
                                </td>
                                <td className="px-6 py-4">
                                  <div className="flex items-center gap-2">
                                    <div className="relative flex-1">
                                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 font-bold">฿</span>
                                      <Input
                                        type="number"
                                        step="0.01"
                                        className={`h-11 w-full pl-8 font-bold rounded-xl transition-all ${
                                          servicePrices[service.id] !== undefined && servicePrices[service.id] !== service.price
                                            ? "border-indigo-300 bg-indigo-50 text-indigo-900 focus-visible:ring-indigo-500"
                                            : "border-slate-200 bg-slate-50 focus-visible:ring-slate-400"
                                        }`}
                                        value={servicePrices[service.id] ?? service.price}
                                        onChange={(e) => handlePriceChange(service.id, e.target.value)}
                                      />
                                    </div>
                                    {servicePrices[service.id] !== undefined && servicePrices[service.id] !== service.price ? (
                                      <Button
                                        type="button"
                                        variant="ghost"
                                        size="sm"
                                        onClick={() => {
                                          setServicePrices((prev) => {
                                            const next = { ...prev };
                                            delete next[service.id];
                                            return next;
                                          });
                                        }}
                                        className="h-11 px-2.5 text-xs font-semibold text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-xl shrink-0 cursor-pointer"
                                        title="Revert to Base Price"
                                      >
                                        <RotateCcw size={12} className="mr-1" /> Revert
                                      </Button>
                                    ) : (
                                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-2 py-1 bg-slate-100 rounded-md shrink-0">
                                        Base
                                      </span>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            </div>

            <DialogFooter className="p-6 border-t border-slate-100 bg-white shrink-0">
              <Button
                type="button"
                variant="ghost"
                onClick={() => setIsModalOpen(false)}
                className="h-12 rounded-xl px-6 font-semibold cursor-pointer"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                className="h-12 rounded-xl px-8 bg-indigo-600 hover:bg-indigo-700 text-white font-bold shadow-lg shadow-indigo-200 cursor-pointer"
              >
                {editingList ? "Save Price List" : "Create Price List"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
