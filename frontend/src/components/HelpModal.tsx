import { useEffect, useMemo, useState } from "react";
import {
  BookOpen,
  Check,
  ClipboardCopy,
  Cloud,
  Cpu,
  Info,
  Loader2,
  Lock,
  Send,
  Sparkles,
  X,
} from "lucide-react";
import { useActionNotify } from "../hooks/useActionNotify";
import type { MentorionLang } from "../i18n";
import { readApiError } from "../utils/apiError";
import { copyToClipboard } from "../utils/clipboard";
import { renderMentorionMarkdown } from "../utils/markdown";
import { ModalShell } from "./ModalShell";
import { PromptPreviewBox } from "./PromptPreviewBox";

type HelpTrack = "cloud" | "local" | "prompt";

interface ProviderInfo {
  id: string;
  name: string;
  configured: boolean;
  model?: string;
}

interface LlmStatusPayload {
  available: boolean;
  active_provider: string | null;
  providers: ProviderInfo[];
}

interface HelpDocPayload {
  title: string;
  path: string;
  content: string;
}

interface HelpModalProps {
  open: boolean;
  lang: MentorionLang;
  onClose: () => void;
}

const QUICK_QUESTIONS = {
  "zh-Hant": [
    "必修學分跟選修推進學分怎麼區分？",
    "Practice 要做幾題才算 Daily Mode？",
    "刪除筆記後，題庫裡的題目會不見嗎？",
  ],
  en: [
    "How do Core vs. Elective credits work?",
    "How many questions count for Daily Mode practice?",
    "Are questions kept if I delete a note?",
  ],
} as const;

export function HelpModal({ open, lang, onClose }: HelpModalProps) {
  const zh = lang === "zh-Hant";
  const { notifySuccess, notifyError } = useActionNotify();

  const [mobileTab, setMobileTab] = useState<"doc" | "ai">("doc");
  const [doc, setDoc] = useState<HelpDocPayload | null>(null);
  const [docLoading, setDocLoading] = useState(false);
  const [docError, setDocError] = useState<string | null>(null);

  const [llmStatus, setLlmStatus] = useState<LlmStatusPayload | null>(null);
  const [track, setTrack] = useState<HelpTrack>("prompt");
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [answer, setAnswer] = useState<{ text: string; provider: string; model: string } | null>(null);
  const [promptText, setPromptText] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [askError, setAskError] = useState<string | null>(null);

  const cloudProviders = useMemo(
    () => (llmStatus?.providers ?? []).filter((p) => p.id !== "local" && p.configured),
    [llmStatus],
  );
  const localProvider = useMemo(
    () => (llmStatus?.providers ?? []).find((p) => p.id === "local" && p.configured) ?? null,
    [llmStatus],
  );
  const hasCloud = cloudProviders.length > 0;
  const hasLocal = localProvider !== null;

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setDocLoading(true);
    setDocError(null);

    fetch("/api/help/doc")
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(readApiError(body, `Failed to load guide (${res.status})`).message);
        return body as HelpDocPayload;
      })
      .then((payload) => {
        if (!cancelled) setDoc(payload);
      })
      .catch((err) => {
        if (!cancelled) setDocError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setDocLoading(false);
      });

    fetch("/api/llm/status")
      .then((res) => (res.ok ? res.json() : null))
      .then((status: LlmStatusPayload | null) => {
        if (cancelled || !status) return;
        setLlmStatus(status);
        const active = status.active_provider;
        const providers = status.providers ?? [];
        const cloudReady = providers.some((p) => p.id !== "local" && p.configured);
        const localReady = providers.some((p) => p.id === "local" && p.configured);
        if (active === "local" && localReady) {
          setTrack("local");
        } else if (active && active !== "local" && cloudReady) {
          setTrack("cloud");
        } else if (cloudReady) {
          setTrack("cloud");
        } else if (localReady) {
          setTrack("local");
        } else {
          setTrack("prompt");
        }
      })
      .catch(() => {
        if (!cancelled) setTrack("prompt");
      });

    return () => {
      cancelled = true;
    };
  }, [open]);

  const renderedDocHtml = useMemo(
    () => (doc?.content ? renderMentorionMarkdown(doc.content) : ""),
    [doc],
  );

  const renderedAnswerHtml = useMemo(
    () => (answer?.text ? renderMentorionMarkdown(answer.text) : ""),
    [answer],
  );

  if (!open) return null;

  const copyPrompt = async (text: string) => {
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopied(true);
      notifySuccess(zh ? "已複製完整手冊 + 問題 Prompt" : "Copied full guide + question prompt");
      window.setTimeout(() => setCopied(false), 1800);
    } else {
      notifyError(zh ? "複製失敗，請手動選取文字" : "Copy failed; please select the prompt manually");
    }
  };

  const handleSubmit = async (overrideQuestion?: string) => {
    const q = (overrideQuestion ?? question).trim();
    if (!q || asking) return;
    setAsking(true);
    setAskError(null);

    try {
      if (track === "prompt") {
        const res = await fetch("/api/help/ask-prompt", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ question: q }),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(readApiError(body, `Failed to build prompt (${res.status})`).message);
        const built = String(body.prompt || "");
        setPromptText(built);
        setAnswer(null);
        await copyPrompt(built);
      } else {
        const targetProvider =
          track === "local"
            ? "local"
            : llmStatus?.active_provider && llmStatus.active_provider !== "local"
              ? llmStatus.active_provider
              : cloudProviders[0]?.id;
        const res = await fetch("/api/help/ask", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ question: q, provider: targetProvider }),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(readApiError(body, `LLM request failed (${res.status})`).message);
        setAnswer({
          text: String(body.answer || ""),
          provider: String(body.provider || targetProvider || ""),
          model: String(body.model || ""),
        });
        setPromptText(null);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setAskError(msg);
      notifyError(msg);
    } finally {
      setAsking(false);
    }
  };

  return (
    <ModalShell open tier="base" ariaLabelledBy="help-modal-title" onClose={onClose}>
      <div
        className="w-full max-w-6xl h-[86vh] rounded-2xl border border-zinc-200 bg-white shadow-2xl flex flex-col overflow-hidden"
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-zinc-200 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-zinc-950 text-white flex items-center justify-center shrink-0">
              <Info size={16} />
            </div>
            <div className="min-w-0">
              <h2 id="help-modal-title" className="text-base font-semibold text-zinc-950 font-display truncate">
                {zh ? "使用手冊與 AI 協助" : "User Guide & AI Help"}
              </h2>
              <p className="text-[11px] font-mono text-zinc-400 truncate">
                {doc?.path ?? "docs/guide/user-guide.md"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Mobile view switcher */}
            <div className="flex lg:hidden items-center rounded-xl bg-zinc-100 p-0.5 text-xs font-medium">
              <button
                type="button"
                onClick={() => setMobileTab("doc")}
                className={`px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${
                  mobileTab === "doc" ? "bg-white text-zinc-950 shadow-sm" : "text-zinc-500"
                }`}
              >
                {zh ? "說明文件" : "Guide"}
              </button>
              <button
                type="button"
                onClick={() => setMobileTab("ai")}
                className={`px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${
                  mobileTab === "ai" ? "bg-white text-zinc-950 shadow-sm" : "text-zinc-500"
                }`}
              >
                {zh ? "AI 協助" : "AI Help"}
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label={zh ? "關閉" : "Close"}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-950 hover:bg-zinc-100 transition-colors cursor-pointer"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Body: 2-pane on desktop, tabbed on mobile */}
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_340px] divide-y lg:divide-y-0 lg:divide-x divide-zinc-200">
          {/* Left: Rendered Markdown User Guide */}
          <div
            className={`min-w-0 overflow-y-auto px-6 py-5 bg-white ${
              mobileTab === "doc" ? "block" : "hidden lg:block"
            }`}
          >
            {docLoading ? (
              <div className="h-full flex items-center justify-center gap-2 text-xs text-zinc-400">
                <Loader2 size={15} className="animate-spin" />
                <span>{zh ? "載入使用手冊..." : "Loading user guide..."}</span>
              </div>
            ) : docError ? (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800">
                {docError}
              </div>
            ) : (
              <div
                className="editorial-prose text-sm select-text max-w-none"
                dangerouslySetInnerHTML={{ __html: renderedDocHtml }}
              />
            )}
          </div>

          {/* Right: Tri-Track Help LLM Assistant */}
          <div
            className={`min-w-0 flex flex-col min-h-0 bg-zinc-50/70 ${
              mobileTab === "ai" ? "flex" : "hidden lg:flex"
            }`}
          >
            <div className="p-3.5 space-y-2.5 overflow-y-auto flex-1">
              <div className="space-y-0.5">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-950">
                  <Sparkles size={13} />
                  <span>{zh ? "LLM 規則協助（Tri-Track）" : "LLM Help Assistant (Tri-Track)"}</span>
                </div>
                <p className="text-[11px] text-zinc-500 leading-snug">
                  {zh
                    ? "會將整份使用手冊連同你的問題一起送出；支援 Cloud API、Local LLM，或免金鑰複製 Prompt 給外部 LLM。"
                    : "Sends the entire user guide with your question via Cloud API, Local LLM, or zero-key Prompt Bridge."}
                </p>
              </div>

              {/* Track selector */}
              <div className="grid grid-cols-3 gap-1">
                <button
                  type="button"
                  disabled={!hasCloud}
                  onClick={() => setTrack("cloud")}
                  title={!hasCloud ? (zh ? "尚未設定雲端 API Key" : "No Cloud API key configured") : undefined}
                  className={`flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-medium border transition-colors ${
                    !hasCloud
                      ? "border-zinc-200 bg-zinc-100 text-zinc-400 cursor-not-allowed"
                      : track === "cloud"
                        ? "border-zinc-950 bg-zinc-950 text-white cursor-pointer"
                        : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-400 cursor-pointer"
                  }`}
                >
                  {hasCloud ? <Cloud size={11} /> : <Lock size={11} />}
                  <span>Cloud API</span>
                </button>

                <button
                  type="button"
                  disabled={!hasLocal}
                  onClick={() => setTrack("local")}
                  title={!hasLocal ? (zh ? "尚未設定 Local LLM 端點" : "No Local LLM configured") : undefined}
                  className={`flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-medium border transition-colors ${
                    !hasLocal
                      ? "border-zinc-200 bg-zinc-100 text-zinc-400 cursor-not-allowed"
                      : track === "local"
                        ? "border-zinc-950 bg-zinc-950 text-white cursor-pointer"
                        : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-400 cursor-pointer"
                  }`}
                >
                  {hasLocal ? <Cpu size={11} /> : <Lock size={11} />}
                  <span>Local LLM</span>
                </button>

                <button
                  type="button"
                  onClick={() => setTrack("prompt")}
                  className={`flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
                    track === "prompt"
                      ? "border-zinc-950 bg-zinc-950 text-white"
                      : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-400"
                  }`}
                >
                  <ClipboardCopy size={11} />
                  <span>Prompt</span>
                </button>
              </div>

              {/* Quick starter questions */}
              <div className="flex flex-wrap gap-1">
                {QUICK_QUESTIONS[lang].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setQuestion(preset)}
                    className="px-2 py-0.5 rounded-md border border-zinc-200 bg-white hover:border-zinc-400 text-[11px] leading-snug text-zinc-600 transition-colors cursor-pointer text-left"
                  >
                    {preset}
                  </button>
                ))}
              </div>

              {/* Question input */}
              <div className="space-y-1.5">
                <textarea
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                      e.preventDefault();
                      void handleSubmit();
                    }
                  }}
                  rows={2}
                  placeholder={
                    zh
                      ? "輸入你想問的操作或規則問題（Ctrl/⌘ + Enter 送出）..."
                      : "Ask anything about Mentorion rules or workflows (Ctrl/⌘ + Enter)..."
                  }
                  className="w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-2 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-900 focus:outline-none resize-none"
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] text-zinc-400 flex items-center gap-1 min-w-0 truncate">
                    <BookOpen size={10} className="shrink-0" />
                    <span className="truncate">
                      {track === "prompt"
                        ? zh
                          ? "將附帶整份手冊並自動複製"
                          : "Bundles full guide & copies"
                        : track === "local"
                          ? `Local · ${localProvider?.model ?? "default"}`
                          : `Cloud · ${
                              (llmStatus?.active_provider && llmStatus.active_provider !== "local"
                                ? cloudProviders.find((p) => p.id === llmStatus.active_provider)?.name
                                : cloudProviders[0]?.name) ?? "API"
                            }`}
                    </span>
                  </span>
                  <button
                    type="button"
                    disabled={!question.trim() || asking}
                    onClick={() => void handleSubmit()}
                    className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-zinc-950 hover:bg-zinc-800 text-white text-[11px] font-semibold transition-colors disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                  >
                    {asking ? (
                      <Loader2 size={12} className="animate-spin" />
                    ) : track === "prompt" ? (
                      copied ? <Check size={12} /> : <ClipboardCopy size={12} />
                    ) : (
                      <Send size={12} />
                    )}
                    <span>
                      {track === "prompt"
                        ? zh
                          ? "產生並複製 Prompt"
                          : "Build & Copy Prompt"
                        : zh
                          ? "詢問 AI"
                          : "Ask AI"}
                    </span>
                  </button>
                </div>
              </div>

              {askError && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-800">
                  {askError}
                </div>
              )}

              {promptText !== null && (
                <PromptPreviewBox
                  title={zh ? "完整手冊 + 問題 Prompt（可直接貼給外部 LLM）" : "Full Guide + Question Prompt"}
                  prompt={promptText}
                  copyLabel={zh ? "重新複製" : "Copy again"}
                  onCopy={() => void copyPrompt(promptText)}
                  maxHeightClass="max-h-60"
                />
              )}

              {answer !== null && (
                <div className="rounded-lg border border-zinc-200 bg-white p-3 space-y-2">
                  <div className="flex items-center justify-between text-[10px] font-mono text-zinc-400">
                    <span>{zh ? "AI 回答" : "AI Answer"}</span>
                    <span>
                      {answer.provider} · {answer.model}
                    </span>
                  </div>
                  <div
                    className="editorial-prose text-xs select-text max-w-none"
                    dangerouslySetInnerHTML={{ __html: renderedAnswerHtml }}
                  />
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </ModalShell>
  );
}
