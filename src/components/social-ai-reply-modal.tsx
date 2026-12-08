'use client';

import React, { useEffect, useState } from 'react';
import {
  Bot,
  Clock,
  ShieldAlert,
  Sparkles,
  X,
  CheckCircle2,
  AlertTriangle,
  Save,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  SocialAiReplyConfig,
  SocialAiReplyMode,
  SocialChannel,
} from '@/types/social-inbox';

interface SocialAiReplyModalProps {
  open: boolean;
  onClose: () => void;
  config: SocialAiReplyConfig;
  geminiConfigured: boolean;
  isAfterHoursNow: boolean;
  onSave: (next: SocialAiReplyConfig) => Promise<boolean | void>;
}

const CHANNEL_LIST: Array<{ id: SocialChannel; label: string; color: string }> = [
  { id: 'whatsapp', label: 'WhatsApp', color: 'emerald' },
  { id: 'line', label: 'LINE OA', color: 'green' },
  { id: 'email', label: 'Gmail (Mail)', color: 'rose' },
  { id: 'facebook', label: 'Messenger', color: 'blue' },
  { id: 'instagram', label: 'Instagram', color: 'pink' },
  { id: 'telegram', label: 'Telegram', color: 'sky' },
];

const WEEKDAYS = [
  { day: 1, label: 'Mon' },
  { day: 2, label: 'Tue' },
  { day: 3, label: 'Wed' },
  { day: 4, label: 'Thu' },
  { day: 5, label: 'Fri' },
  { day: 6, label: 'Sat' },
  { day: 0, label: 'Sun' },
];

const HOURS_24 = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'));
const MINUTES_STEP = Array.from({ length: 12 }, (_, i) => String(i * 5).padStart(2, '0'));

function Time24Picker({
  value,
  onChange,
}: {
  value: string;
  onChange: (next: string) => void;
}) {
  const [rawH, rawM] = (value || '09:00').split(':');
  const hour = HOURS_24.includes(rawH) ? rawH : '09';
  const minute = /^\d{2}$/.test(rawM || '') ? rawM : '00';
  const minuteOptions = MINUTES_STEP.includes(minute)
    ? MINUTES_STEP
    : [...MINUTES_STEP, minute].sort();

  return (
    <div className="flex items-center gap-1.5 h-9 px-2.5 rounded-lg border border-slate-200 bg-white">
      <select
        aria-label="Hour (24h)"
        value={hour}
        onChange={(e) => onChange(`${e.target.value}:${minute}`)}
        className="flex-1 bg-transparent text-xs font-bold text-slate-800 focus:outline-none cursor-pointer"
      >
        {HOURS_24.map((h) => (
          <option key={h} value={h}>
            {h}
          </option>
        ))}
      </select>
      <span className="text-xs font-black text-slate-400">:</span>
      <select
        aria-label="Minute"
        value={minute}
        onChange={(e) => onChange(`${hour}:${e.target.value}`)}
        className="flex-1 bg-transparent text-xs font-bold text-slate-800 focus:outline-none cursor-pointer"
      >
        {minuteOptions.map((m) => (
          <option key={m} value={m}>
            {m}
          </option>
        ))}
      </select>
      <span className="text-[10px] font-bold text-slate-400 pl-1">24h</span>
    </div>
  );
}

export function SocialAiReplyModal({
  open,
  onClose,
  config,
  geminiConfigured,
  isAfterHoursNow,
  onSave,
}: SocialAiReplyModalProps) {
  const [draft, setDraft] = useState<SocialAiReplyConfig>(config);
  const [keywordsText, setKeywordsText] = useState<string>(
    (config.handoffKeywords || []).join(', ')
  );
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setDraft(config);
      setKeywordsText((config.handoffKeywords || []).join(', '));
    }
  }, [open, config]);

  if (!open) return null;

  const handleModeChange = (mode: SocialAiReplyMode) => {
    setDraft((prev) => ({
      ...prev,
      mode,
      enabled: mode !== 'draft_only',
    }));
  };

  const toggleChannel = (ch: SocialChannel) => {
    setDraft((prev) => ({
      ...prev,
      channels: {
        ...prev.channels,
        [ch]: !prev.channels[ch],
      },
    }));
  };

  const toggleDay = (day: number) => {
    setDraft((prev) => {
      const exists = prev.afterHoursSchedule.activeDays.includes(day);
      const nextDays = exists
        ? prev.afterHoursSchedule.activeDays.filter((d) => d !== day)
        : [...prev.afterHoursSchedule.activeDays, day];
      return {
        ...prev,
        afterHoursSchedule: {
          ...prev.afterHoursSchedule,
          activeDays: nextDays,
        },
      };
    });
  };

  const handleSubmit = async () => {
    setSaving(true);
    try {
      const parsedKeywords = keywordsText
        .split(/[\n,]+/)
        .map((k) => k.trim())
        .filter(Boolean);
      const ok = await onSave({
        ...draft,
        enabled: draft.mode !== 'draft_only' ? draft.enabled : false,
        handoffKeywords: parsedKeywords,
      });
      if (ok !== false) {
        onClose();
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-3 sm:p-4">
      <div className="w-full max-w-2xl max-h-[90vh] bg-white rounded-2xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 bg-gradient-to-r from-violet-600 via-indigo-600 to-purple-600 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-white/15 border border-white/25 flex items-center justify-center shrink-0">
              <Sparkles size={18} />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-black tracking-tight truncate">
                AI Customer Responder (Omnichannel)
              </h2>
              <p className="text-[11px] text-violet-100 truncate">
                Powered by Gemini AI Brain + Customer CRM & Live Order Status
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

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5 custom-scrollbar">
          {!geminiConfigured && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-start gap-2.5">
              <AlertTriangle size={16} className="text-amber-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">Gemini API Key is not configured yet.</p>
                <p className="text-[11px] text-amber-800 mt-0.5">
                  Add your Gemini API key in <strong>AI Brain → Settings</strong> or in{' '}
                  <code>.env</code> (<code>GEMINI_API_KEY</code>) to activate AI Draft & Auto-Reply.
                </p>
              </div>
            </div>
          )}

          {/* Reply Mode Selector */}
          <div className="space-y-2">
            <label className="text-xs font-black text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
              <Bot size={14} className="text-violet-600" />
              <span>Global AI Reply Mode</span>
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {[
                {
                  id: 'draft_only' as const,
                  title: 'AI Draft Only',
                  desc: 'One-click AI Draft in chat composer. Staff reviews & clicks Send.',
                },
                {
                  id: 'after_hours_only' as const,
                  title: 'After-Hours Auto',
                  desc: 'Draft during shop hours; auto-reply automatically after hours.',
                },
                {
                  id: 'auto_reply' as const,
                  title: 'Full Auto-Reply',
                  desc: 'AI replies automatically 24/7 with Smart Handoff & staff cooldown.',
                },
              ].map((opt) => {
                const active = draft.mode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleModeChange(opt.id)}
                    className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                      active
                        ? 'bg-violet-50 border-violet-500 ring-2 ring-violet-500/20'
                        : 'bg-white border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-black text-slate-900">{opt.title}</span>
                      {active && <CheckCircle2 size={14} className="text-violet-600 shrink-0" />}
                    </div>
                    <p className="text-[11px] text-slate-500 mt-1 leading-snug">{opt.desc}</p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Channels */}
          {draft.mode !== 'draft_only' && (
            <div className="space-y-2 p-3.5 rounded-xl bg-slate-50 border border-slate-200/80">
              <div className="flex items-center justify-between">
                <label className="text-xs font-black text-slate-800">
                  Auto-Reply Enabled Channels
                </label>
                <span className="text-[10px] font-semibold text-slate-500">
                  AI Draft works on all channels regardless
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                {CHANNEL_LIST.map((ch) => {
                  const on = Boolean(draft.channels[ch.id]);
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => toggleChannel(ch.id)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-all cursor-pointer ${
                        on
                          ? 'bg-violet-600 text-white border-violet-600 shadow-2xs'
                          : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      {on ? '✓ ' : ''}
                      {ch.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* After-Hours Schedule */}
          {draft.mode === 'after_hours_only' && (
            <div className="space-y-3 p-3.5 rounded-xl bg-indigo-50/60 border border-indigo-200/80">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <label className="text-xs font-black text-indigo-950 flex items-center gap-1.5">
                  <Clock size={14} className="text-indigo-600" />
                  <span>Shop Business Hours (Asia/Bangkok)</span>
                </label>
                <span
                  className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                    isAfterHoursNow
                      ? 'bg-violet-600 text-white'
                      : 'bg-emerald-100 text-emerald-800'
                  }`}
                >
                  {isAfterHoursNow
                    ? 'Currently After-Hours (AI Auto-Reply ACTIVE)'
                    : 'Currently Open Hours (Staff Mode)'}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <span className="text-[11px] font-bold text-slate-600 block mb-1">
                    Shop Opens At (24h)
                  </span>
                  <Time24Picker
                    value={draft.afterHoursSchedule.openTime}
                    onChange={(nextTime) =>
                      setDraft((prev) => ({
                        ...prev,
                        afterHoursSchedule: {
                          ...prev.afterHoursSchedule,
                          openTime: nextTime,
                        },
                      }))
                    }
                  />
                </div>
                <div>
                  <span className="text-[11px] font-bold text-slate-600 block mb-1">
                    Shop Closes At (24h)
                  </span>
                  <Time24Picker
                    value={draft.afterHoursSchedule.closeTime}
                    onChange={(nextTime) =>
                      setDraft((prev) => ({
                        ...prev,
                        afterHoursSchedule: {
                          ...prev.afterHoursSchedule,
                          closeTime: nextTime,
                        },
                      }))
                    }
                  />
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {WEEKDAYS.map((w) => {
                  const active = draft.afterHoursSchedule.activeDays.includes(w.day);
                  return (
                    <button
                      key={w.day}
                      type="button"
                      onClick={() => toggleDay(w.day)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer ${
                        active
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-white text-slate-500 border-slate-200'
                      }`}
                    >
                      {w.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Smart Handoff & Safety Guardrails */}
          <div className="space-y-3 p-3.5 rounded-xl bg-amber-50/50 border border-amber-200/80">
            <label className="text-xs font-black text-amber-950 flex items-center gap-1.5">
              <ShieldAlert size={14} className="text-amber-600" />
              <span>Smart Handoff & Safety Guardrails</span>
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <span className="text-[11px] font-bold text-slate-700 block mb-1">
                  Pause AI after Staff Reply (minutes)
                </span>
                <input
                  type="number"
                  min={0}
                  max={1440}
                  value={draft.pauseOnStaffReplyMinutes}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      pauseOnStaffReplyMinutes: Number(e.target.value) || 0,
                    }))
                  }
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-bold text-slate-800"
                />
              </div>
              <div>
                <span className="text-[11px] font-bold text-slate-700 block mb-1">
                  AI Sender Display Name
                </span>
                <input
                  type="text"
                  value={draft.senderDisplayName}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      senderDisplayName: e.target.value,
                    }))
                  }
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-bold text-slate-800"
                  placeholder="AI Assistant"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-4 pt-1">
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.sendHandoffHoldingMessage}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      sendHandoffHoldingMessage: e.target.checked,
                    }))
                  }
                  className="rounded border-slate-300"
                />
                <span>Send polite holding message on Smart Handoff</span>
              </label>

              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.skipGroupChats}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      skipGroupChats: e.target.checked,
                    }))
                  }
                  className="rounded border-slate-300"
                />
                <span>Skip LINE Group Chats</span>
              </label>
            </div>

            <div>
              <span className="text-[11px] font-bold text-slate-700 block mb-1">
                Instant Handoff Keywords (comma-separated — AI pauses & alerts staff)
              </span>
              <textarea
                rows={2}
                value={keywordsText}
                onChange={(e) => setKeywordsText(e.target.value)}
                className="w-full p-2.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-violet-500/20"
                placeholder="refund, complaint, damaged, คืนเงิน, เสียหาย..."
              />
            </div>
          </div>

          {/* Brand Tone & Instructions */}
          <div className="space-y-1.5">
            <label className="text-xs font-black text-slate-800 block">
              AI Persona & Tone Instructions
            </label>
            <textarea
              rows={3}
              value={draft.brandPersona}
              onChange={(e) =>
                setDraft((prev) => ({ ...prev, brandPersona: e.target.value }))
              }
              className="w-full p-2.5 rounded-xl border border-slate-200 bg-white text-xs text-slate-800 leading-relaxed focus:outline-none focus:ring-2 focus:ring-violet-500/20"
            />
            <p className="text-[11px] text-slate-500">
              AI automatically pulls your active <strong>AI Brain</strong> memories (pricing, hours,
              policies), customer CRM profile, and recent laundry order statuses.
            </p>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2 shrink-0">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onClose}
            className="h-9 px-4 rounded-xl text-xs font-bold cursor-pointer"
          >
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={saving}
            onClick={handleSubmit}
            className="h-9 px-4 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold gap-1.5 cursor-pointer"
          >
            <Save size={13} />
            <span>{saving ? 'Saving...' : 'Save AI Settings'}</span>
          </Button>
        </div>
      </div>
    </div>
  );
}
