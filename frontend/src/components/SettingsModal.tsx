import { useEffect, useState } from "react";
import { Check, ChevronDown, Clock, Database, Eye, EyeOff, FolderSync, KeyRound, Loader2, RotateCcw, X } from "lucide-react";
import { useActionNotify } from "../hooks/useActionNotify";
import { MENTORION_COPY, MENTORION_LANGUAGES, type MentorionLang } from "../i18n";
import type { QuizQuestion } from "../types";
import { QUESTION_TYPE_META } from "../utils/questionMeta";
import {
  DEFAULT_EXPECTED_SECONDS_BY_TYPE,
  loadPaceTargets,
  resetPaceTargets,
  savePaceTargets,
} from "../utils/quizSelection";
import { AdaptiveMixSettings } from "./AdaptiveMixSettings";
import { CustomSelect } from "./CustomSelect";
import { ModalShell } from "./ModalShell";
import { OfflineSettings } from "./OfflineSettings";

interface SettingsModalProps {
  open: boolean;
  lang: MentorionLang;
  onChangeLang: (lang: MentorionLang) => void;
  onLlmStatusChanged?: () => void;
  calendarConnected: boolean;
  onOpenCalendar: () => void;
  onClose: () => void;
}

interface ProviderStatusItem {
  id: string;
  name: string;
  configured: boolean;
  model: string;
  base_url?: string | null;
}

interface VaultStatusInfo {
  vault_dir: string;
  is_custom_vault: boolean;
  note_count: number;
  question_count: number;
  resource_count: number;
  is_git_repo: boolean;
  git_dirty: boolean | null;
}

export function SettingsModal({
  open,
  lang,
  onChangeLang,
  onLlmStatusChanged,
  calendarConnected,
  onOpenCalendar,
  onClose,
}: SettingsModalProps) {
  const zh = lang === "zh-Hant";
  const { notifySuccess, notifyError } = useActionNotify();
  const [provider, setProvider] = useState<string>("gemini");
  const [model, setModel] = useState<string>("");
  const [apiKey, setApiKey] = useState<string>("");
  const [localBaseUrl, setLocalBaseUrl] = useState<string>("");
  const [showKey, setShowKey] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [providers, setProviders] = useState<ProviderStatusItem[]>([]);
  const [activeProvider, setActiveProvider] = useState<string | null>(null);
  const [vaultStatus, setVaultStatus] = useState<VaultStatusInfo | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [paceExpanded, setPaceExpanded] = useState<boolean>(false);
  const [paceDraft, setPaceDraft] = useState<Record<QuizQuestion["type"], string>>(() => {
    const initial = loadPaceTargets();
    return Object.fromEntries(
      QUESTION_TYPE_META.map((t) => [t.id, String(initial[t.id])]),
    ) as Record<QuizQuestion["type"], string>;
  });
  const [paceNotice, setPaceNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setNotice(null);
    setError(null);
    setPaceNotice(null);
    const currentPace = loadPaceTargets();
    setPaceDraft(
      Object.fromEntries(
        QUESTION_TYPE_META.map((t) => [t.id, String(currentPace[t.id])]),
      ) as Record<QuizQuestion["type"], string>,
    );
    setApiKey("");
    setShowKey(false);
    fetch("/api/llm/status")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data) return;
        const list = (data.providers || []) as ProviderStatusItem[];
        setProviders(list);
        setActiveProvider(data.active_provider || null);
        setLocalBaseUrl(list.find((p) => p.id === "local")?.base_url || "");
        if (data.active_provider) {
          setProvider(data.active_provider);
          setModel(list.find((p) => p.id === data.active_provider)?.model || "");
        } else {
          setModel(list.find((p) => p.id === "gemini")?.model || "");
        }
      })
      .catch(() => {});
    fetch("/api/vault/status")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data) setVaultStatus(data as VaultStatusInfo);
      })
      .catch(() => {});
  }, [open]);

  if (!open) return null;
  const t = MENTORION_COPY[lang];

  const providerOptions = [
    {
      value: "gemini",
      label: "Google Gemini",
      description: providers.find((p) => p.id === "gemini")?.configured
        ? zh
          ? "已設定 · 支援探索外部資源"
          : "Configured · Web Search"
        : zh
          ? "支援出題與 Google Search 探索"
          : "Quiz + Google Search",
    },
    {
      value: "openai",
      label: "OpenAI (GPT / Codex)",
      description: providers.find((p) => p.id === "openai")?.configured
        ? zh
          ? "已設定"
          : "Configured"
        : "GPT-4o / Codex",
    },
    {
      value: "anthropic",
      label: "Anthropic Claude",
      description: providers.find((p) => p.id === "anthropic")?.configured
        ? zh
          ? "已設定"
          : "Configured"
        : "Claude 3.5 / 3.7",
    },
    {
      value: "local",
      label: "Local LLM (Ollama / LM Studio / vLLM)",
      description: providers.find((p) => p.id === "local")?.configured
        ? zh
          ? "已設定 · 本地免 Key"
          : "Configured · Local"
        : zh
          ? "本地 OpenAI-compatible 端點（免 Key）"
          : "Local OpenAI-compatible URL",
    },
  ];

  const selectedMeta = providers.find((p) => p.id === provider);
  const isLocalProvider = provider === "local";

  const handleSaveLocal = async () => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const cleanedUrl = localBaseUrl.trim();
      const res = await fetch("/api/llm/local", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          base_url: cleanedUrl,
          model: model.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || (zh ? "儲存失敗" : "Failed to save Local LLM config"));
      const list = (data.providers || []) as ProviderStatusItem[];
      setProviders(list);
      setActiveProvider(data.active_provider || null);
      setLocalBaseUrl(list.find((p) => p.id === "local")?.base_url || "");
      const msg = cleanedUrl
        ? zh
          ? "已儲存並啟用 Local LLM"
          : "Saved and activated Local LLM"
        : zh
          ? "已清除 Local LLM 設定"
          : "Local LLM configuration cleared";
      setNotice(msg);
      notifySuccess(msg);
      onLlmStatusChanged?.();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      notifyError(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleActivateProvider = async () => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/llm/provider", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || (zh ? "切換失敗" : "Failed to switch provider"));
      setProviders(data.providers || []);
      setActiveProvider(data.active_provider || null);
      const msg = zh
        ? `已切換至 ${providerOptions.find((o) => o.value === provider)?.label || provider}`
        : `Switched to ${providerOptions.find((o) => o.value === provider)?.label || provider}`;
      setNotice(msg);
      notifySuccess(msg);
      onLlmStatusChanged?.();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      notifyError(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveKey = async () => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/llm/key", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider, api_key: apiKey.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || (zh ? "儲存失敗" : "Failed to save API key"));
      setProviders(data.providers || []);
      setActiveProvider(data.active_provider || null);
      setApiKey("");
      setShowKey(false);
      const msg = apiKey.trim()
        ? zh
          ? `已儲存並啟用 ${providerOptions.find((o) => o.value === provider)?.label}`
          : `Saved and activated ${providerOptions.find((o) => o.value === provider)?.label}`
        : zh
          ? "已清除該 API Key"
          : "API key cleared";
      setNotice(msg);
      notifySuccess(msg);
      onLlmStatusChanged?.();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      notifyError(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveModel = async () => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/llm/model", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider, model: model.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Failed to save model");
      setProviders(data.providers || []);
      setActiveProvider(data.active_provider || null);
      const msg = zh ? "已儲存模型名稱" : "Model saved";
      setNotice(msg);
      notifySuccess(msg);
      onLlmStatusChanged?.();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      notifyError(msg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell open={open} tier="base" dismissDisabled={saving} onClose={onClose}>
      <div
        className="w-full max-w-lg rounded-2xl border border-zinc-200 bg-white shadow-2xl overflow-visible"
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-6 py-5 border-b border-zinc-200">
          <h2 className="text-lg font-semibold text-zinc-950 font-display">
            {t.settings}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-950 hover:bg-zinc-100 transition-colors cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        <div className="p-6 space-y-6 max-h-[82dvh] overflow-y-auto">
          {/* Language */}
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-[15px] font-medium text-zinc-950">{t.language}</div>
              <div className="text-xs text-zinc-500 mt-0.5">{t.languageHint}</div>
            </div>
            <div className="w-44 shrink-0">
              <CustomSelect
                value={lang}
                onChange={(val) => onChangeLang(val as MentorionLang)}
                options={MENTORION_LANGUAGES}
              />
            </div>
          </div>

          <div className="border-t border-zinc-200" />

          <OfflineSettings lang={lang} />

          <div className="border-t border-zinc-200" />

          {/* LLM Provider & Local LLM Configuration */}
          <div className="space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <KeyRound size={16} className="text-zinc-900" />
                <div className="text-[15px] font-medium text-zinc-950">
                  {zh ? "LLM 引擎與 API 設定" : "LLM Provider & API"}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {selectedMeta?.configured && activeProvider !== provider && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleActivateProvider()}
                    className="text-[11px] font-medium px-2 py-0.5 rounded-md border border-zinc-300 bg-white hover:border-zinc-900 text-zinc-800 cursor-pointer disabled:opacity-40 transition-colors"
                  >
                    {zh ? "切換使用此引擎" : "Activate"}
                  </button>
                )}
                {activeProvider && (
                  <span className="text-[11px] font-mono px-2 py-0.5 rounded-md bg-zinc-100 border border-zinc-200 text-zinc-700">
                    {zh ? "啟用中" : "Active"}: {activeProvider}
                  </span>
                )}
              </div>
            </div>
            <p className="text-xs text-zinc-500 leading-relaxed">
              {isLocalProvider
                ? zh
                  ? "輸入本機 Ollama / LM Studio / vLLM 的 OpenAI-compatible URL 與模型名稱，免 API Key 即可使用 AI 整理、出題、評比與深度解析（儲存於本機 .env.local）。"
                  : "Enter your local Ollama / LM Studio / vLLM OpenAI-compatible base URL and model ID. Stored in gitignored .env.local without needing a cloud API key."
                : zh
                  ? "選擇模型供應商並輸入 API Key，將僅儲存於本機 .env.local（不會提交至 Git），儲存後立即解鎖 AI 導師、出題與評比。"
                  : "Select a provider and enter your API key. Saved locally to gitignored .env.local and applied immediately."}
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center">
              <div className="sm:col-span-5">
                <CustomSelect
                  value={provider}
                  onChange={(val) => {
                    setProvider(val);
                    const meta = providers.find((p) => p.id === val);
                    setModel(meta?.model || "");
                    if (val === "local") {
                      setLocalBaseUrl(meta?.base_url || "");
                    }
                    setNotice(null);
                    setError(null);
                  }}
                  options={providerOptions}
                />
              </div>

              {isLocalProvider ? (
                <div className="sm:col-span-7">
                  <input
                    type="url"
                    aria-label={zh ? "Local LLM Base URL" : "Local LLM Base URL"}
                    value={localBaseUrl}
                    onChange={(e) => setLocalBaseUrl(e.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="http://localhost:11434/v1"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 bg-zinc-50 focus:bg-white focus:border-zinc-900 focus:outline-none text-sm font-mono text-zinc-900"
                  />
                </div>
              ) : (
                <div className="sm:col-span-7 relative">
                  <input
                    type={showKey ? "text" : "password"}
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder={
                      selectedMeta?.configured
                        ? zh
                          ? "已設定（輸入新 Key 覆蓋，留空儲存可清除）"
                          : "Configured (enter new key to replace)"
                        : zh
                          ? "輸入 API Key..."
                          : "Enter API key..."
                    }
                    className="w-full pl-3.5 pr-10 py-2.5 rounded-xl border border-zinc-200 bg-zinc-50 focus:bg-white focus:border-zinc-900 focus:outline-none text-sm font-mono text-zinc-900"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((v) => !v)}
                    title={showKey ? (zh ? "隱藏 API Key" : "Hide API Key") : zh ? "顯示 API Key" : "Show API Key"}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-lg text-zinc-400 hover:text-zinc-900 hover:bg-zinc-200/60 transition-colors cursor-pointer"
                  >
                    {showKey ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              )}
            </div>

            {isLocalProvider && (
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="text-zinc-400">{zh ? "快速帶入：" : "Presets:"}</span>
                {[
                  { label: "Ollama :11434", url: "http://localhost:11434/v1", defaultModel: "qwen2.5:7b" },
                  { label: "LM Studio :1234", url: "http://localhost:1234/v1", defaultModel: "" },
                  { label: "vLLM :8000", url: "http://localhost:8000/v1", defaultModel: "" },
                ].map((preset) => (
                  <button
                    key={preset.url}
                    type="button"
                    onClick={() => {
                      setLocalBaseUrl(preset.url);
                      if (!model.trim() && preset.defaultModel) {
                        setModel(preset.defaultModel);
                      }
                    }}
                    className={`px-2 py-0.5 rounded-md border font-mono cursor-pointer transition-colors ${
                      localBaseUrl.trim() === preset.url
                        ? "border-zinc-900 bg-zinc-950 text-white"
                        : "border-zinc-200 bg-zinc-50 hover:border-zinc-400 text-zinc-700"
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            )}

            <div className="flex gap-2 items-center">
              <input
                aria-label={zh ? "模型名稱" : "Model ID"}
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder={isLocalProvider ? "qwen2.5:7b" : zh ? "輸入模型名稱" : "Enter model ID"}
                className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 bg-zinc-50 focus:bg-white focus:border-zinc-900 focus:outline-none text-sm font-mono text-zinc-900"
              />
              <button type="button" disabled={saving || !model.trim()} onClick={() => void handleSaveModel()}
                className="shrink-0 px-4 py-2 rounded-xl bg-zinc-950 text-white text-xs disabled:opacity-40 cursor-pointer">
                {zh ? "儲存模型" : "Save model"}
              </button>
            </div>

            {error && (
              <div className="px-3.5 py-2 rounded-xl border border-zinc-300 bg-zinc-100 text-xs text-zinc-800">
                {error}
              </div>
            )}
            {notice && (
              <div className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-zinc-900 bg-zinc-50 text-xs font-medium text-zinc-900">
                <Check size={13} />
                <span>{notice}</span>
              </div>
            )}

            <div className="flex justify-end">
              {isLocalProvider ? (
                <button
                  type="button"
                  disabled={saving || (!localBaseUrl.trim() && !selectedMeta?.configured)}
                  onClick={() => void handleSaveLocal()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-medium cursor-pointer transition-colors"
                >
                  {saving ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
                  <span>
                    {!localBaseUrl.trim() && selectedMeta?.configured
                      ? zh
                        ? "清除設定"
                        : "Clear Local LLM"
                      : zh
                        ? "儲存並啟用"
                        : "Save & Activate"}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={saving || (!apiKey.trim() && !selectedMeta?.configured)}
                  onClick={() => void handleSaveKey()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-medium cursor-pointer transition-colors"
                >
                  {saving ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
                  <span>{zh ? "儲存" : "Save"}</span>
                </button>
              )}
            </div>
          </div>

          <div className="border-t border-zinc-200" />

          <AdaptiveMixSettings lang={lang} />

          <div className="border-t border-zinc-200" />

          {/* Configurable Per-Question-Type Pace Targets */}
          <div className="space-y-3">
            <button
              type="button"
              onClick={() => setPaceExpanded((prev) => !prev)}
              aria-expanded={paceExpanded}
              className="w-full flex items-center justify-between gap-2 text-left cursor-pointer group"
            >
              <div className="flex items-center gap-2">
                <Clock size={16} className="text-zinc-900" />
                <div>
                  <div className="text-[15px] font-medium text-zinc-950">
                    {zh ? "題型參考作答時間（秒）" : "Target Pace per Question Type (sec)"}
                  </div>
                  <div className="text-xs text-zinc-500">
                    {zh
                      ? "用於估算測驗建議時長與建議評分的作答節奏，可依領域與個人習慣自訂。"
                      : "Used for quiz time estimates and the pace part of the suggested grade; customize to fit your pace."}
                  </div>
                </div>
              </div>
              <ChevronDown
                size={16}
                className={`shrink-0 text-zinc-400 group-hover:text-zinc-900 transition-transform ${
                  paceExpanded ? "rotate-180" : ""
                }`}
              />
            </button>

            {paceExpanded && (
              <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-4 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {QUESTION_TYPE_META.map((qt) => {
                    const defSec = DEFAULT_EXPECTED_SECONDS_BY_TYPE[qt.id];
                    return (
                      <label
                        key={qt.id}
                        className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-zinc-200 bg-white text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-zinc-900">
                            {zh ? qt.zh : qt.en}
                          </div>
                          <div className="text-[10.5px] font-mono text-zinc-400">
                            {zh ? `預設 ${defSec}s` : `Default ${defSec}s`}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <input
                            type="number"
                            min={5}
                            max={1800}
                            value={paceDraft[qt.id] ?? String(defSec)}
                            onChange={(e) => {
                              setPaceNotice(null);
                              setPaceDraft((prev) => ({
                                ...prev,
                                [qt.id]: e.target.value,
                              }));
                            }}
                            className="w-16 px-2 py-1 rounded-md border border-zinc-200 bg-zinc-50 focus:bg-white focus:border-zinc-900 focus:outline-none text-right font-mono text-xs text-zinc-900"
                          />
                          <span className="font-mono text-[11px] text-zinc-400">s</span>
                        </div>
                      </label>
                    );
                  })}
                </div>

                {paceNotice && (
                  <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-900 bg-white text-xs font-medium text-zinc-900">
                    <Check size={13} />
                    <span>{paceNotice}</span>
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      const defaults = resetPaceTargets();
                      setPaceDraft(
                        Object.fromEntries(
                          QUESTION_TYPE_META.map((t) => [t.id, String(defaults[t.id])]),
                        ) as Record<QuizQuestion["type"], string>,
                      );
                      const msg = zh ? "已恢復各題型預設時間" : "Restored default pace targets";
                      setPaceNotice(msg);
                      notifySuccess(msg);
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-zinc-200 bg-white hover:border-zinc-900 text-zinc-700 text-xs font-medium cursor-pointer transition-colors"
                  >
                    <RotateCcw size={12} />
                    <span>{zh ? "恢復預設" : "Reset"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const overrides: Partial<Record<QuizQuestion["type"], number>> = {};
                      for (const qt of QUESTION_TYPE_META) {
                        const parsed = Number.parseInt(paceDraft[qt.id] || "", 10);
                        if (Number.isFinite(parsed) && parsed > 0) {
                          overrides[qt.id] = parsed;
                        }
                      }
                      const saved = savePaceTargets(overrides);
                      setPaceDraft(
                        Object.fromEntries(
                          QUESTION_TYPE_META.map((t) => [t.id, String(saved[t.id])]),
                        ) as Record<QuizQuestion["type"], string>,
                      );
                      const msg = zh ? "已儲存題型參考時間" : "Pace targets saved";
                      setPaceNotice(msg);
                      notifySuccess(msg);
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-medium cursor-pointer transition-colors"
                  >
                    <Check size={12} />
                    <span>{zh ? "儲存時間設定" : "Save Pace"}</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="border-t border-zinc-200" />
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <FolderSync size={16} className="text-zinc-900 shrink-0" />
              <div>
                <div className="text-[15px] font-medium text-zinc-950">Google Calendar</div>
                <div className="text-xs text-zinc-500">
                  {calendarConnected ? MENTORION_COPY[lang].gcalConnected : MENTORION_COPY[lang].gcalOff}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenCalendar}
              className="shrink-0 px-3.5 py-2 rounded-xl border border-zinc-200 bg-white hover:border-zinc-900 text-xs font-medium text-zinc-900 cursor-pointer transition-colors"
            >
              {calendarConnected ? MENTORION_COPY[lang].syncConsole : MENTORION_COPY[lang].connectCalendar}
            </button>
          </div>

          {vaultStatus && (
            <>
              <div className="border-t border-zinc-200" />
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Database size={16} className="text-zinc-900" />
                    <div className="text-[15px] font-medium text-zinc-950">
                      {zh ? "資料倉狀態（Vault）" : "Data Vault Status"}
                    </div>
                  </div>
                  <span className="text-[11px] font-mono px-2 py-0.5 rounded-md bg-zinc-100 border border-zinc-200 text-zinc-700">
                    {vaultStatus.is_custom_vault
                      ? zh
                        ? "獨立私有 Vault"
                        : "Private Vault"
                      : zh
                        ? "預設 data/"
                        : "Default data/"}
                  </span>
                </div>

                <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3.5 space-y-2 text-xs">
                  <div className="font-mono text-[11px] text-zinc-700 break-all">
                    {vaultStatus.vault_dir}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <span className="px-2 py-0.5 rounded-md bg-white border border-zinc-200 text-zinc-700">
                      {zh ? "筆記" : "Notes"}: <strong>{vaultStatus.note_count}</strong>
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-white border border-zinc-200 text-zinc-700">
                      {zh ? "題庫" : "Questions"}: <strong>{vaultStatus.question_count}</strong>
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-white border border-zinc-200 text-zinc-700">
                      {zh ? "收藏資源" : "Resources"}: <strong>{vaultStatus.resource_count}</strong>
                    </span>
                    {vaultStatus.is_git_repo && vaultStatus.git_dirty !== null && (
                      <span
                        className={`px-2 py-0.5 rounded-md border font-medium ${
                          vaultStatus.git_dirty
                            ? "bg-zinc-950 text-white border-zinc-950"
                            : "bg-white text-zinc-600 border-zinc-200"
                        }`}
                      >
                        {vaultStatus.git_dirty
                          ? zh
                            ? "Git 有未備份變更"
                            : "Uncommitted changes"
                          : zh
                            ? "Git 已同步乾淨"
                            : "Git clean"}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </ModalShell>
  );
}
