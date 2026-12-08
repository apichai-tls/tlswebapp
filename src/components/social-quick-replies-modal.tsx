'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Plus,
  Search,
  Trash2,
  Pencil,
  Save,
  X,
  Zap,
  RotateCcw,
  ArrowUp,
  ArrowDown,
  Copy,
  Send,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DEFAULT_QUICK_TEMPLATES,
  QuickReplyCategory,
  QuickReplyTemplate,
} from '@/types/social-inbox';

interface SocialQuickRepliesModalProps {
  open: boolean;
  onClose: () => void;
  templates: QuickReplyTemplate[];
  onSaveTemplates: (next: QuickReplyTemplate[]) => Promise<boolean>;
  onInsertTemplate?: (tpl: QuickReplyTemplate) => void;
}

const CATEGORY_OPTIONS: Array<{ id: QuickReplyCategory; label: string }> = [
  { id: 'greeting', label: 'Greeting' },
  { id: 'pickup', label: 'Pickup' },
  { id: 'ready', label: 'Ready' },
  { id: 'delivery', label: 'Delivery' },
  { id: 'payment', label: 'Payment / Bill' },
  { id: 'followup', label: 'Follow-up' },
  { id: 'custom', label: 'Custom' },
];

function emptyDraft(): QuickReplyTemplate {
  return {
    id: `tpl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    shortcut: '',
    title: '',
    titleTh: '',
    category: 'custom',
    textEn: '',
    textTh: '',
  };
}

export function SocialQuickRepliesModal({
  open,
  onClose,
  templates,
  onSaveTemplates,
  onInsertTemplate,
}: SocialQuickRepliesModalProps) {
  const [list, setList] = useState<QuickReplyTemplate[]>(templates);
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<QuickReplyTemplate | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setList(templates);
  }, [templates]);

  useEffect(() => {
    if (open) {
      setSearch('');
      setEditing(null);
      setIsNew(false);
    }
  }, [open]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        (t.titleTh || '').toLowerCase().includes(q) ||
        (t.shortcut || '').toLowerCase().includes(q) ||
        t.textEn.toLowerCase().includes(q) ||
        t.textTh.toLowerCase().includes(q)
    );
  }, [list, search]);

  if (!open) return null;

  const persistList = async (nextList: QuickReplyTemplate[]) => {
    setSaving(true);
    try {
      const ok = await onSaveTemplates(nextList);
      if (ok) {
        setList(nextList);
      }
      return ok;
    } finally {
      setSaving(false);
    }
  };

  const handleStartNew = () => {
    setEditing(emptyDraft());
    setIsNew(true);
  };

  const handleStartEdit = (tpl: QuickReplyTemplate) => {
    setEditing({ ...tpl });
    setIsNew(false);
  };

  const handleSaveForm = async () => {
    if (!editing) return;
    const cleanTitle = editing.title.trim();
    const cleanEn = editing.textEn.trim();
    const cleanTh = editing.textTh.trim();
    if (!cleanTitle || (!cleanEn && !cleanTh)) return;

    const cleanShortcut = (editing.shortcut || '')
      .trim()
      .replace(/^\/+/, '')
      .toLowerCase()
      .replace(/[^a-z0-9_\-\u0E00-\u0E7F]/g, '')
      .slice(0, 28);

    const prepared: QuickReplyTemplate = {
      ...editing,
      shortcut: cleanShortcut || undefined,
      title: cleanTitle,
      titleTh: editing.titleTh.trim() || cleanTitle,
      textEn: cleanEn || cleanTh,
      textTh: cleanTh || cleanEn,
      updatedAt: new Date().toISOString(),
    };

    const nextList = isNew
      ? [prepared, ...list]
      : list.map((t) => (t.id === prepared.id ? prepared : t));

    const ok = await persistList(nextList);
    if (ok) {
      setEditing(null);
      setIsNew(false);
    }
  };

  const handleDelete = async (id: string) => {
    const nextList = list.filter((t) => t.id !== id);
    await persistList(nextList);
    if (editing?.id === id) {
      setEditing(null);
      setIsNew(false);
    }
  };

  const handleDuplicate = async (tpl: QuickReplyTemplate) => {
    const copy: QuickReplyTemplate = {
      ...tpl,
      id: `tpl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      shortcut: tpl.shortcut ? `${tpl.shortcut}2` : undefined,
      title: `${tpl.title} (Copy)`,
      updatedAt: new Date().toISOString(),
    };
    const idx = list.findIndex((t) => t.id === tpl.id);
    const nextList = [...list];
    nextList.splice(idx >= 0 ? idx + 1 : 0, 0, copy);
    await persistList(nextList);
  };

  const handleMove = async (id: string, dir: -1 | 1) => {
    const idx = list.findIndex((t) => t.id === id);
    if (idx < 0) return;
    const target = idx + dir;
    if (target < 0 || target >= list.length) return;
    const nextList = [...list];
    const [item] = nextList.splice(idx, 1);
    nextList.splice(target, 0, item);
    await persistList(nextList);
  };

  const handleRestoreDefaults = async () => {
    const existingIds = new Set(list.map((t) => t.id));
    const missing = DEFAULT_QUICK_TEMPLATES.filter((d) => !existingIds.has(d.id));
    if (missing.length === 0) return;
    await persistList([...list, ...missing]);
  };

  const insertNamePlaceholder = (field: 'textEn' | 'textTh') => {
    if (!editing) return;
    setEditing((prev) =>
      prev
        ? {
            ...prev,
            [field]: prev[field] ? `${prev[field]} {name}` : '{name}',
          }
        : prev
    );
  };

  return (
    <div className="fixed inset-0 z-[95] flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-3 sm:p-4">
      <div className="w-full max-w-4xl max-h-[88vh] bg-white rounded-2xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 bg-gradient-to-r from-emerald-600 to-teal-600 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-white/15 border border-white/25 flex items-center justify-center shrink-0">
              <Zap size={18} />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-black tracking-tight truncate">
                Quick Replies & Default Templates
              </h2>
              <p className="text-[11px] text-emerald-100 truncate">
                Saved in the system for all staff • Type <code className="bg-white/20 px-1 rounded">/shortcut</code> in any chat just like WhatsApp Business
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer transition-colors"
          >
            <X size={16} />
          </button>
        </div>

        {/* Content Split */}
        <div className="flex-1 overflow-hidden grid grid-cols-1 md:grid-cols-12 min-h-[420px]">
          {/* Left: Saved Templates List */}
          <div
            className={`${
              editing ? 'hidden md:flex md:col-span-6' : 'flex md:col-span-12'
            } flex-col border-r border-slate-200/80 overflow-hidden`}
          >
            <div className="p-3 bg-slate-50/80 border-b border-slate-200/80 flex flex-wrap items-center gap-2 shrink-0">
              <div className="relative flex-1 min-w-[160px]">
                <Search
                  size={13}
                  className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400"
                />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search /shortcut, title, or text..."
                  className="w-full h-8.5 pl-8 pr-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                />
              </div>

              <Button
                type="button"
                size="sm"
                onClick={handleStartNew}
                className="h-8.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold gap-1.5 cursor-pointer shrink-0"
              >
                <Plus size={14} />
                <span>New Quick Reply</span>
              </Button>
            </div>

            <div className="flex-1 overflow-y-auto p-3 space-y-2 custom-scrollbar">
              {filtered.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-400 space-y-2">
                  <p className="font-bold text-slate-600">No quick replies found</p>
                  <p>Create your first WhatsApp-style quick reply template above.</p>
                </div>
              ) : (
                filtered.map((tpl, idx) => {
                  const isSelected = editing?.id === tpl.id;
                  return (
                    <div
                      key={tpl.id}
                      className={`p-3 rounded-xl border transition-all ${
                        isSelected
                          ? 'bg-emerald-50/70 border-emerald-400 ring-2 ring-emerald-500/15'
                          : 'bg-white border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {tpl.shortcut && (
                              <span className="font-mono text-[11px] font-black px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 border border-emerald-200">
                                /{tpl.shortcut}
                              </span>
                            )}
                            <span className="text-xs font-black text-slate-900 truncate">
                              {tpl.title}
                            </span>
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 uppercase">
                              {tpl.category}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-600 mt-1.5 line-clamp-2 whitespace-pre-wrap">
                            {tpl.textEn}
                          </p>
                          {tpl.textTh && tpl.textTh !== tpl.textEn && (
                            <p className="text-[11px] text-slate-400 mt-0.5 line-clamp-1">
                              TH: {tpl.textTh}
                            </p>
                          )}
                        </div>

                        <div className="flex items-center gap-0.5 shrink-0">
                          {onInsertTemplate && (
                            <button
                              type="button"
                              onClick={() => {
                                onInsertTemplate(tpl);
                                onClose();
                              }}
                              className="h-7 px-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer mr-1"
                              title="Insert into active chat"
                            >
                              <Send size={10} />
                              <span>Use</span>
                            </button>
                          )}
                          {!search.trim() && (
                            <>
                              <button
                                type="button"
                                disabled={saving || idx === 0}
                                onClick={() => handleMove(tpl.id, -1)}
                                className="w-7 h-7 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-700 disabled:opacity-30 flex items-center justify-center cursor-pointer"
                                title="Move Up"
                              >
                                <ArrowUp size={12} />
                              </button>
                              <button
                                type="button"
                                disabled={saving || idx === filtered.length - 1}
                                onClick={() => handleMove(tpl.id, 1)}
                                className="w-7 h-7 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-700 disabled:opacity-30 flex items-center justify-center cursor-pointer"
                                title="Move Down"
                              >
                                <ArrowDown size={12} />
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => handleStartEdit(tpl)}
                            className="w-7 h-7 rounded-lg hover:bg-sky-50 text-slate-500 hover:text-sky-700 flex items-center justify-center cursor-pointer"
                            title="Edit Quick Reply"
                          >
                            <Pencil size={12} />
                          </button>
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => handleDuplicate(tpl)}
                            className="w-7 h-7 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-slate-800 flex items-center justify-center cursor-pointer"
                            title="Duplicate"
                          >
                            <Copy size={12} />
                          </button>
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => handleDelete(tpl.id)}
                            className="w-7 h-7 rounded-lg hover:bg-rose-50 text-slate-400 hover:text-rose-600 flex items-center justify-center cursor-pointer"
                            title="Delete"
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="px-3.5 py-2 bg-slate-50 border-t border-slate-200/80 flex items-center justify-between text-[11px] text-slate-500 shrink-0">
              <span>{list.length} saved quick replies</span>
              <button
                type="button"
                disabled={saving}
                onClick={handleRestoreDefaults}
                className="inline-flex items-center gap-1 text-slate-600 hover:text-emerald-700 font-bold cursor-pointer"
                title="Re-add any missing built-in default templates without removing your custom ones"
              >
                <RotateCcw size={11} />
                <span>Restore Missing Defaults</span>
              </button>
            </div>
          </div>

          {/* Right: Create / Edit Form */}
          {editing && (
            <div className="flex md:col-span-6 flex-col bg-slate-50/40 overflow-hidden">
              <div className="px-4 py-3 bg-white border-b border-slate-200/80 flex items-center justify-between shrink-0">
                <h3 className="text-xs font-black text-slate-900 uppercase tracking-wider">
                  {isNew ? 'Create New Quick Reply' : 'Edit Quick Reply'}
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    setEditing(null);
                    setIsNew(false);
                  }}
                  className="text-xs font-bold text-slate-500 hover:text-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-3.5 custom-scrollbar">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] font-bold text-slate-700 block mb-1">
                      Shortcut (WhatsApp style)
                    </label>
                    <div className="flex items-center h-9 rounded-lg border border-slate-200 bg-white overflow-hidden focus-within:ring-2 focus-within:ring-emerald-500/20">
                      <span className="px-2.5 text-xs font-black text-emerald-700 bg-emerald-50 h-full flex items-center border-r border-slate-200">
                        /
                      </span>
                      <input
                        type="text"
                        value={editing.shortcut || ''}
                        onChange={(e) =>
                          setEditing((prev) =>
                            prev ? { ...prev, shortcut: e.target.value } : prev
                          )
                        }
                        placeholder="e.g. price, hours, pickup"
                        className="flex-1 px-2.5 text-xs font-mono font-bold text-slate-800 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="text-[11px] font-bold text-slate-700 block mb-1">
                      Category
                    </label>
                    <select
                      value={editing.category}
                      onChange={(e) =>
                        setEditing((prev) =>
                          prev
                            ? { ...prev, category: e.target.value as QuickReplyCategory }
                            : prev
                        )
                      }
                      className="w-full h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-bold text-slate-800 focus:outline-none"
                    >
                      {CATEGORY_OPTIONS.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="text-[11px] font-bold text-slate-700 block mb-1">
                    Template Title *
                  </label>
                  <input
                    type="text"
                    value={editing.title}
                    onChange={(e) =>
                      setEditing((prev) => (prev ? { ...prev, title: e.target.value } : prev))
                    }
                    placeholder="e.g. Price List & Minimum Order"
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 bg-white text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] font-bold text-slate-700">
                      English Message *
                    </label>
                    <button
                      type="button"
                      onClick={() => insertNamePlaceholder('textEn')}
                      className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 cursor-pointer"
                    >
                      + Insert {'{name}'}
                    </button>
                  </div>
                  <textarea
                    rows={4}
                    value={editing.textEn}
                    onChange={(e) =>
                      setEditing((prev) => (prev ? { ...prev, textEn: e.target.value } : prev))
                    }
                    placeholder="Hello {name}! Here is our price list..."
                    className="w-full p-2.5 rounded-xl border border-slate-200 bg-white text-xs text-slate-800 leading-relaxed focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] font-bold text-slate-700">
                      Thai Message (Optional — falls back to English if blank)
                    </label>
                    <button
                      type="button"
                      onClick={() => insertNamePlaceholder('textTh')}
                      className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 cursor-pointer"
                    >
                      + Insert {'{name}'}
                    </button>
                  </div>
                  <textarea
                    rows={4}
                    value={editing.textTh}
                    onChange={(e) =>
                      setEditing((prev) => (prev ? { ...prev, textTh: e.target.value } : prev))
                    }
                    placeholder="สวัสดีค่ะคุณ {name} ราคาค่าบริการของทางร้าน..."
                    className="w-full p-2.5 rounded-xl border border-slate-200 bg-white text-xs text-slate-800 leading-relaxed focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                  />
                </div>
              </div>

              <div className="px-4 py-3 bg-white border-t border-slate-200/80 flex items-center justify-end gap-2 shrink-0">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setEditing(null);
                    setIsNew(false);
                  }}
                  className="h-8.5 px-3 rounded-xl text-xs font-bold cursor-pointer"
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={
                    saving ||
                    !editing.title.trim() ||
                    (!editing.textEn.trim() && !editing.textTh.trim())
                  }
                  onClick={handleSaveForm}
                  className="h-8.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold gap-1.5 cursor-pointer"
                >
                  <Save size={13} />
                  <span>{saving ? 'Saving...' : isNew ? 'Save Quick Reply' : 'Update Quick Reply'}</span>
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
