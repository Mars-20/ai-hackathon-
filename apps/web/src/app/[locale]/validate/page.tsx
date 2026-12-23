"use client";

import { useState, useRef, useEffect, useCallback, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import LanguageSwitcher from "@/components/LanguageSwitcher";
import { withLocale, type AppLocale } from "@/lib/i18n-path";
import {
  AlertTriangle,
  ArrowLeft,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Clock,
  ExternalLink,
  FileText,
  FlaskConical,
  Globe,
  History,
  Info,
  Layers,
  LineChart,
  Loader2,
  MessageCircle,
  Search,
  Shield,
  Target,
  TrendingUp,
  Upload,
  Users,
  XCircle,
  Zap,
  Share2,
  Copy,
  Check,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { createSseParser } from "@/lib/sse-client";
import { redactTracePayload } from "@/lib/skills-helpers";
import { isGroundedSourceType } from "@/lib/research-label";
import { computePhaseStatuses, type PhaseStatus, type PipelinePhase } from "@/lib/validate-phases";
import { mergeSkips } from "@/lib/validate-skips";
import { StageProgressSection } from "@/components/StageProgressSection";
import { ProductLinkChip } from "@/components/ProductLinkChip";
import { ShareMemoButton } from "../reports/ShareMemoButton";
import { MarketSizingNote } from "@/components/MarketSizingNote";
import { CompetitorTeardown } from "@/components/CompetitorTeardown";
import type {
  Startup,
  Assumption,
  Evidence,
  Experiment,
  Decision,
  IcpProfile,
  InvestorScorecard,
  TraceEvent,
  SessionPhase,
} from "@/lib/types";
import {
  cn,
  formatMs,
  getVerdictColor,
  getRiskColor,
  STRENGTH_COLOR,
  truncate,
} from "@/lib/utils";

import {
  PhaseIndicator,
  TracePanel,
  AssumptionCard,
  EvidenceCard,
  ExperimentPanel,
  LeadsPanel,
  IcpProfileCard,
  InvestorScorecardCard,
  DecisionMemoPanel,
} from "./components";

const MAX_IDEA_CHARS = 2000;
const MAX_EVIDENCE_CHARS = 8000;

// ── Main Dashboard ────────────────────────────────────────────────────────────

function ValidateDashboard() {
  const searchParams = useSearchParams();
  const locale = useLocale() as AppLocale;
  const t = useTranslations("nav");
  const tVal = useTranslations("validate");
  const tShared = useTranslations("shared");
  const tR = useTranslations("reports");
  // Stage keys from the API resolve to shared.stages labels by id (lib UNTOUCHED).
  const stageLabel = (key: string, fb: string) => {
    try {
      const v = tShared(`stages.${key}`);
      return v === `stages.${key}` ? fb : v;
    } catch {
      return fb;
    }
  };
  const initialIdea = searchParams.get("idea") ?? "";
  const startupIdParam = searchParams.get("startup_id") ?? "";

  const [idea, setIdea] = useState(initialIdea);
  const [uploadedData, setUploadedData] = useState("");
  const [phase, setPhase] = useState<SessionPhase>("idle");
  const [skippedPhases, setSkippedPhases] = useState<SessionPhase[]>([]);
  const [startup, setStartup] = useState<Startup | null>(null);
  // Task 7: intake clarifying_questions (<=3) streamed on the startup frame.
  const [questions, setQuestions] = useState<string[]>([]);
  const [clarificationQuestions, setClarificationQuestions] = useState<string[]>([]);
  const [clarificationAnswers, setClarificationAnswers] = useState<string[]>([]);
  const [assumptions, setAssumptions] = useState<Assumption[]>([]);
  const [evidence, setEvidence] = useState<Evidence[]>([]);
  const [experiment, setExperiment] = useState<Experiment | null>(null);
  const [leads, setLeads] = useState<import("@/lib/apollo").ApolloLead[]>([]);
  const [leadsMessage, setLeadsMessage] = useState<string | null>(null);
  const [decision, setDecision] = useState<Decision | null>(null);
  const [marketSizing, setMarketSizing] = useState<{
    tam?: { calculation_method?: string; value?: string };
    sam?: { calculation_method?: string; value?: string };
    som?: { calculation_method?: string; value?: string };
  } | null>(null);
  const [competitors, setCompetitors] = useState<
    Array<{
      name: string;
      positioning?: string;
      pricing_signal?: string;
      funding_signal?: string;
      feature_gap?: string;
      regional_fit?: string;
    }>
  >([]);
  const [icpProfile, setIcpProfile] = useState<IcpProfile | null>(null);
  const [scorecard, setScorecard] = useState<InvestorScorecard | null>(null);
  const [trace, setTrace] = useState<TraceEvent[]>([]);
  const [error, setError] = useState<string | null>(null);
  // Single persistence truth: the agent persists server-side before SSE
  // `done`; the client only CONFIRMS via GET /api/history?startup_id=.
  // persistNotice = null (confirmed) | "historyRetry" (confirm slow) |
  // "honestLocalOnly" (anon, no server save). savedId drives the History link.
  const [persistNotice, setPersistNotice] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  // Trial paywall (Task 7): locks the run composer when the loaded startup
  // is frozen or the account is consumed/paused. Reads stay untouched.
  const [paywallFrozen, setPaywallFrozen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<"results" | "trace">("results");
  const [stats, setStats] = useState<{
    tool_calls?: number;
    evidence_count?: number;
    verifier_approved?: boolean;
    unsupported_claims?: number;
  }>({});

  const ideaTooLong = idea.length > MAX_IDEA_CHARS;
  const evidenceTooLong = uploadedData.length > MAX_EVIDENCE_CHARS;
  const inputTooLong = ideaTooLong || evidenceTooLong;

  const abortRef = useRef<AbortController | null>(null);

  // Resume: load ?startup_id= via /api/history detail, fallback to localStorage.
  useEffect(() => {
    if (!startupIdParam) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/history?startup_id=${encodeURIComponent(startupIdParam)}`, { cache: "no-store" });
        if (!res.ok) throw new Error(`history ${res.status}`);
        const json = await res.json();
        const s = json.data;
        if (!s || cancelled) return;
        setStartup(s);
        setAssumptions(s.assumptions ?? []);
        setEvidence(s.evidence ?? []);
        setExperiment(s.experiments?.[0] ?? s.experiment ?? null);
        setLeads([]);
        setLeadsMessage(null);
        setDecision(s.decisions?.[0] ?? s.decision ?? null);
        setPhase("done");
      } catch {
        try {
          const raw = localStorage.getItem(`startup:${startupIdParam}`);
          if (!raw || cancelled) return;
          const saved = JSON.parse(raw);
          if (saved.startup) setStartup(saved.startup);
          if (saved.assumptions) setAssumptions(saved.assumptions);
          if (saved.evidence) setEvidence(saved.evidence);
          if (saved.experiment) setExperiment(saved.experiment);
          if (saved.decision) {
            setDecision(saved.decision);
            setPhase("done");
          }
        } catch {}
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [startupIdParam]);

  // Trial paywall (Task 7): entitlement is fetched FRESH on each navigation
  // (no cross-navigation caching). Consumed/paused accounts — or a loaded
  // startup whose id is frozen — lock the run composer. Fail-open for reads:
  // on fetch failure reset to unfrozen (banner hidden, run enabled); the
  // SERVER remains the enforcement authority on submit.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/entitlements/me", { cache: "no-store" });
        if (cancelled) return;
        if (!res.ok) {
          if (!cancelled) setPaywallFrozen(false);
          console.warn("[paywall] entitlement fetch failed:", res.status);
          return;
        }
        const ent = (await res.json()) as {
          status?: string;
          frozen_startup_ids?: string[];
        };
        if (cancelled) return;
        const loadedId = startup?.id ?? (startupIdParam || null);
        if (ent.status === "trial_consumed" || ent.status === "paused") {
          setPaywallFrozen(true);
        } else if (
          loadedId &&
          Array.isArray(ent.frozen_startup_ids) &&
          ent.frozen_startup_ids.includes(loadedId)
        ) {
          setPaywallFrozen(true);
        } else {
          setPaywallFrozen(false);
        }
      } catch (err) {
        // Fail-open for reads: clear any stale frozen lock; the SERVER still
        // enforces on submit.
        if (!cancelled) setPaywallFrozen(false);
        console.warn("[paywall] entitlement fetch error:", err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [startup?.id, startupIdParam]);

  const runAgent = useCallback(async (clarification?: { questions: string[]; answers: string[] }) => {
    if (!idea.trim() || isLoading) return;
    if (idea.length > MAX_IDEA_CHARS || uploadedData.length > MAX_EVIDENCE_CHARS) {
      setError(tVal("form.inputTooLong"));
      setPhase("error");
      return;
    }
    setIsLoading(true);
    setError(null);
    setPersistNotice(null);
    setSavedId(null);
    setStartup(null);
    setQuestions([]);
    setClarificationQuestions([]);
    setClarificationAnswers([]);
    setAssumptions([]);
    setEvidence([]);
    setExperiment(null);
    setLeads([]);
    setLeadsMessage(null);
    setDecision(null);
    // Reset skill cards: a skip path (verdict stop/test_more) emits no new
    // scorecard, so a previous run's card must not linger on screen.
    setIcpProfile(null);
    setMarketSizing(null);
    setCompetitors([]);
    setScorecard(null);
    setTrace([]);
    setSkippedPhases([]);
    setPhase("intake");
    setStats({});

    abortRef.current = new AbortController();

    // Identity from Supabase session (browser env uses NEXT_PUBLIC_ keys via
    // the shared client). Never invent or hardcode a user id.
    let workspace_id: string | undefined;
    let user_id: string | undefined;
    try {
      const supabase = createClient();
      const { data: { session } } = await supabase.auth.getSession();
      user_id = session?.user?.id;
      const stored = localStorage.getItem("active_workspace_id");
      if (stored) {
        workspace_id = stored;
      } else if (user_id) {
        const { data: memberships } = await supabase
          .from("workspace_members")
          .select("workspace_id")
          .eq("user_id", user_id)
          .limit(1);
        workspace_id = (memberships as Array<{ workspace_id: string }> | null)?.[0]?.workspace_id;
      }
    } catch {}

    try {
      const res = await fetch("/api/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          idea,
          uploaded_data: uploadedData,
          workspace_id,
          user_id,
          // Bilingual: drives every Planner prompt's output language
          locale,
          ...(clarification
            ? {
                clarification_questions: clarification.questions,
                clarification_answers: clarification.answers,
              }
            : {}),
        }),
        signal: abortRef.current.signal,
      });

      // Non-SSE pre-flight rejections (429 rate-limit, 402 budget): surface
      // the JSON error instead of hanging on an empty stream.
      if (!res.ok) {
        let message = tVal("serverErrors.statusPattern", { status: res.status });
        try {
          const errBody = (await res.json()) as { error?: unknown; retryAfter?: unknown };
          if (typeof errBody.error === "string" && errBody.error) message = errBody.error;
          if (typeof errBody.retryAfter === "number" && errBody.retryAfter > 0) {
            message += ` ${tVal("serverErrors.retryIn", { seconds: errBody.retryAfter })}`;
          }
        } catch {
          // keep default message
        }
        setError(message);
        setPhase("error");
        return;
      }

      const reader = res.body!.getReader();
      const decoder = new TextDecoder();
      // Buffered SSE parsing (lib/sse-client): a `done` event straddling
      // two TCP chunks used to die in JSON.parse and freeze the UI with no
      // verdict and no error. Frames are reassembled before parsing, and
      // the terminal guard below surfaces streams that die mid-run.
      const sse = createSseParser();

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        const events = sse.push(decoder.decode(value, { stream: true }));

        for (const event of events) {
          const data = event as unknown as {
            type: string;
            phase?: SessionPhase;
            trace?: TraceEvent[];
            startup?: Startup;
            questions?: unknown;
            assumptions?: Assumption[];
            evidence?: Evidence[];
            experiment?: Experiment;
            leads?: import("@/lib/apollo").ApolloLead[];
            decision?: Decision;
            icp_profile?: IcpProfile;
            investor_scorecard?: InvestorScorecard;
            market_sizing?: {
              tam?: { calculation_method?: string; value?: string };
              sam?: { calculation_method?: string; value?: string };
              som?: { calculation_method?: string; value?: string };
            } | null;
            competitors?: Array<{
              name: string;
              positioning?: string;
              pricing_signal?: string;
              funding_signal?: string;
              feature_gap?: string;
              regional_fit?: string;
            }>;
            stats?: {
              tool_calls?: number;
              evidence_count?: number;
              verifier_approved?: boolean;
              unsupported_claims?: number;
            };
            message?: unknown;
          };

          switch (data.type) {
              case "clarification_needed": {
                const incoming = Array.isArray(data.questions)
                  ? data.questions.filter((question): question is string => typeof question === "string" && question.trim().length > 0).slice(0, 5)
                  : [];
                if (incoming.length === 0) {
                  setError(tVal("serverErrors.clarificationUnavailable"));
                  setPhase("error");
                  break;
                }
                setClarificationQuestions(incoming);
                setClarificationAnswers(incoming.map(() => ""));
                setPhase("clarification_needed");
                if (data.trace) setTrace([...data.trace]);
                break;
              }
              case "phase":
                if (data.phase) setPhase(data.phase);
                if (data.trace) setTrace([...data.trace]);
                break;
              case "phase_skipped":
                setSkippedPhases((prev) => mergeSkips(prev, data.phase as SessionPhase));
                break;
              case "startup":
                setStartup(data.startup ?? null);
                if (Array.isArray(data.questions)) setQuestions(data.questions.slice(0, 3));
                if (data.trace) setTrace([...data.trace]);
                break;
              case "assumptions":
                if (data.assumptions) setAssumptions(data.assumptions);
                if (data.trace) setTrace([...data.trace]);
                break;
              case "evidence":
              case "primary_evidence":
                if (data.evidence) {
                  const incoming = data.evidence;
                  setEvidence((prev) => {
                    const newIds = new Set(incoming.map((e) => e.id));
                    const filtered = prev.filter((e) => !newIds.has(e.id));
                    return [...filtered, ...incoming];
                  });
                }
                if (data.trace) setTrace([...data.trace]);
                break;
              case "experiment":
                setExperiment(data.experiment ?? null);
                if (data.trace) setTrace([...data.trace]);
                break;
              case "leads":
                if (Array.isArray(data.leads)) setLeads(data.leads);
                if ((data as { disabled?: boolean }).disabled) {
                  // Task 11 (render-only): branch the disabled copy on the
                  // forwarded disabledReason ("discovery_unavailable" |
                  // legacy error text | "no_regional_match"). Unknown reasons
                  // keep the pre-existing generic body.
                  const reason = (data as { disabledReason?: string | null }).disabledReason;
                  if (reason === "discovery_unavailable") setLeadsMessage(tVal("leads.reasonDiscoveryUnavailable"));
                  else if (reason && /429|402|quota|credit|exhaust/i.test(reason)) setLeadsMessage(tVal("leads.reasonCreditsExhausted"));
                  else setLeadsMessage(tVal("leads.disabledBody"));
                }
                else if (typeof data.message === "string") setLeadsMessage(data.message);
                if (data.trace) setTrace([...data.trace]);
                break;
              case "icp_profile":
                if (data.icp_profile) setIcpProfile(data.icp_profile);
                if (data.trace) setTrace([...data.trace]);
                break;
              case "investor_scorecard":
                if (data.investor_scorecard) setScorecard(data.investor_scorecard);
                if (data.trace) setTrace([...data.trace]);
                break;
              case "done":
                setStartup(data.startup ?? null);
                if (data.assumptions) setAssumptions(data.assumptions);
                if (data.evidence) setEvidence(data.evidence);
                setExperiment(data.experiment ?? null);
                if (Array.isArray(data.leads)) setLeads(data.leads);
                if (typeof data.message === "string") setLeadsMessage(data.message);
                setDecision(data.decision ?? null);
                setMarketSizing(data.market_sizing ?? null);
                setCompetitors(Array.isArray(data.competitors) ? data.competitors : []);
                // Explicit hydration: a skip path sends no scorecard, so clear
                // any state rather than leaving a stale card from a prior run.
                setIcpProfile(data.icp_profile ?? null);
                setScorecard(data.investor_scorecard ?? null);
                if (data.trace) setTrace(data.trace);
                setStats(data.stats || {});
                setPhase("done");
                if (data.startup?.id) {
                  const sid = data.startup.id;
                  if (!user_id) {
                    // Anon: server persist is skipped — never show a fake
                    // History link; stay honest about browser-only.
                    setPersistNotice("honestLocalOnly");
                  } else {
                    (async () => {
                      for (let attempt = 0; attempt < 2; attempt++) {
                        try {
                          const h = await fetch(`/api/history?startup_id=${encodeURIComponent(sid)}`, { cache: "no-store" });
                          if (h.ok) { setPersistNotice(null); setSavedId(sid); return; }
                        } catch (err) {
                          console.warn("[validate] history confirm failed (attempt %d):", attempt + 1, err);
                        }
                        if (attempt < 1) await new Promise((r) => setTimeout(r, 800));
                      }
                      setPersistNotice("historyRetry");
                    })();
                  }
                }
                break;
              case "error":
                setError(typeof data.message === "string" ? data.message : tShared("errors.agentRunFailed"));
                setPhase("error");
                if (data.trace) setTrace([...data.trace]);
                break;
            }
          }
        }
        // Terminal guard: the stream ended with no `done`/`error` (platform
        // kill, dropped connection, lost frames). Never freeze silently —
        // surface it so the user can retry instead of staring at a dead UI.
        if (!sse.hasTerminalEvent()) {
          setError(tVal("serverErrors.streamEnded"));
          setPhase("error");
        }
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        setError(String(err));
        setPhase("error");
      }
    } finally {
      setIsLoading(false);
    }
  // NOTE (fix round 1): user_id is resolved fresh via getSession() on every
  // run INSIDE this callback, so anon classification (!user_id) can never go
  // stale from a closed-over value — it is intentionally NOT a dep. All
  // closed-over inputs (idea, uploadedData, isLoading, tVal, tShared, locale) are deps.
  }, [idea, uploadedData, isLoading, tVal, tShared, locale]);

  const handleStop = () => {
    abortRef.current?.abort();
    setIsLoading(false);
    if (phase !== "done") setPhase("idle");
  };

  const primaryEvidence = evidence.filter((e) => e.evidence_type === "primary");
  const secondaryEvidence = evidence.filter((e) => e.evidence_type === "secondary");

  return (
    <div className="min-h-dvh flex flex-col">
      {/* ── Top bar ── */}
      <header className="glass border-b border-white/5 sticky top-0 z-40 safe-top">
        <div className="container-app h-14 flex items-center gap-4">
          <Link href={withLocale("/dashboard", locale)} className="flex items-center gap-2 text-slate-400 hover:text-slate-200 transition-colors">
            <ArrowLeft className="w-4 h-4" />
            <Brain className="w-5 h-5 text-brand-400" />
            <span className="font-bold text-sm">
              Validation <span className="gradient-text">Copilot</span>
            </span>
          </Link>

          <div className="flex-1 overflow-x-auto">
            {isLoading || phase !== "idle" ? (
              <PhaseIndicator phase={phase} skippedPhases={skippedPhases} />
            ) : (
              <span className="text-xs text-slate-500">{tVal("header.readyTitle")}</span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Suspense>
              <LanguageSwitcher locale={locale} />
            </Suspense>
            <Link
              href={withLocale("/assistant", locale)}
              className="flex items-center gap-1.5 text-xs px-2 py-1 rounded-lg text-slate-400 hover:text-slate-200 glass transition-colors"
              id="validate-assistant-link"
              title={t("assistant")}
            >
              <MessageCircle className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{t("assistant")}</span>
            </Link>
            <Link
              href={withLocale("/history", locale)}
              className="flex items-center gap-1.5 text-xs px-2 py-1 rounded-lg text-slate-400 hover:text-slate-200 glass transition-colors"
              id="validate-history-link"
              title={t("history")}
            >
              <History className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{t("history")}</span>
            </Link>
            {stats.verifier_approved !== undefined && (
              <div className={cn(
                "flex items-center gap-1.5 text-xs px-2 py-1 rounded-lg",
                stats.verifier_approved ? "text-green-400 bg-green-500/10" : "text-yellow-400 bg-yellow-500/10"
              )}>
                <Shield className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{tVal("header.verifier")}</span> {stats.verifier_approved ? tVal("header.verifierOk") : tVal("header.verifierFlags", { count: stats.unsupported_claims ?? 0 })}
              </div>
            )}
            {stats.tool_calls !== undefined && (
              <div className="hidden sm:block text-xs text-slate-500 px-2 py-1 glass rounded-lg">
                {tVal("header.callsUsed", { used: stats.tool_calls, max: 20 })}
              </div>
            )}
          </div>
        </div>
      </header>

      <div className="flex-1 flex flex-col lg:flex-row">
        {/* ── Left sidebar — Input ── */}
        <aside className="w-full lg:w-80 lg:shrink-0 glass border-b lg:border-b-0 lg:border-e border-white/5 p-4 flex flex-col gap-4 lg:overflow-y-auto">
          <div>
            <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2 block">
              {tVal("form.ideaLabel")}
            </label>
            <textarea
              id="idea-textarea"
              value={idea}
              onChange={(e) => setIdea(e.target.value)}
              placeholder={tVal("form.ideaPlaceholder")}
              rows={6}
              className="w-full bg-white/5 border border-white/10 rounded-xl p-3 text-sm text-slate-200 placeholder:text-slate-500 outline-none focus:border-brand-500/50 resize-none transition-colors"
            />
            <p className={cn("text-xs mt-1", ideaTooLong ? "text-red-400" : "text-slate-500")}>
              {tVal("form.ideaCounter", { count: idea.length, max: MAX_IDEA_CHARS })}
              {ideaTooLong && ` · ${tVal("form.ideaTooLong")}`}
            </p>
          </div>

          <div>
            <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2 flex items-center gap-1.5">
              <Upload className="w-3.5 h-3.5" />
              {tVal("form.evidenceLabel")}
            </label>
            <textarea
              id="evidence-textarea"
              value={uploadedData}
              onChange={(e) => setUploadedData(e.target.value)}
              placeholder={tVal("form.evidencePlaceholder")}
              rows={5}
              className="w-full bg-white/5 border border-white/10 rounded-xl p-3 text-sm text-slate-200 placeholder:text-slate-500 outline-none focus:border-brand-500/50 resize-none transition-colors"
            />
            <p className="text-xs text-slate-500 mt-1">
              {tVal("form.evidenceHint")}
            </p>
            <p className={cn("text-xs mt-1", evidenceTooLong ? "text-red-400" : "text-slate-500")}>
              {tVal("form.evidenceCounter", { count: uploadedData.length, max: MAX_EVIDENCE_CHARS })}
              {evidenceTooLong && ` · ${tVal("form.evidenceTooLong")}`}
            </p>
          </div>

          {/* Trial paywall (Task 7): frozen banner — reads untouched, run locked. */}
          {paywallFrozen && (
            <div dir={locale === "ar" ? "rtl" : "ltr"} className="glass rounded-xl p-4 border border-brand-500/30">
              <p className="text-sm text-slate-200 mb-3">
                {tVal("paywall.title")}
              </p>
              <Link
                href={withLocale("/plans", locale)}
                id="paywall-cta"
                className="btn-glow text-white text-sm font-bold px-4 py-2 rounded-xl inline-flex items-center justify-center w-full"
              >
                {tVal("paywall.cta")}
              </Link>
            </div>
          )}

          <button
            onClick={isLoading ? handleStop : () => runAgent()}
            disabled={(!idea.trim() && !isLoading) || (inputTooLong && !isLoading) || (paywallFrozen && !isLoading)}
            id="run-agent-btn"
            className={cn(
              "w-full py-3 rounded-xl font-bold text-sm flex items-center justify-center gap-2 transition-all",
              isLoading
                ? "bg-red-500/20 border border-red-500/30 text-red-400 hover:bg-red-500/30"
                : "btn-glow text-white disabled:opacity-40 disabled:cursor-not-allowed"
            )}
          >
            {isLoading ? (
              <>
                <XCircle className="w-4 h-4" />
                {tVal("controls.stop")}
              </>
            ) : (
              <>
                <Brain className="w-4 h-4" />
                {tVal("controls.run")}
              </>
            )}
          </button>

          {clarificationQuestions.length > 0 && (
            <section
              dir={locale === "ar" ? "rtl" : "ltr"}
              aria-labelledby="clarification-title"
              className="glass rounded-xl p-4 border border-brand-500/25 space-y-3"
            >
              <div>
                <h2 id="clarification-title" className="text-sm font-semibold text-slate-100">
                  {tVal("clarification.title")}
                </h2>
                <p className="text-xs text-slate-400 mt-1">
                  {tVal("clarification.description")}
                </p>
              </div>
              {clarificationQuestions.map((question, index) => (
                <div key={`${index}-${question.slice(0, 24)}`}>
                  <label htmlFor={`clarification-answer-${index}`} className="text-xs text-slate-300 block mb-1.5">
                    {tVal("clarification.questionNumber", { number: index + 1 })}: {question}
                  </label>
                  <textarea
                    id={`clarification-answer-${index}`}
                    value={clarificationAnswers[index] ?? ""}
                    onChange={(event) => setClarificationAnswers((previous) => previous.map((answer, answerIndex) => answerIndex === index ? event.target.value : answer))}
                    maxLength={1000}
                    rows={2}
                    placeholder={tVal("clarification.answerPlaceholder")}
                    className="w-full bg-white/5 border border-white/10 rounded-lg p-2.5 text-sm text-slate-200 placeholder:text-slate-500 outline-none focus:border-brand-500/50 resize-y"
                  />
                </div>
              ))}
              <button
                type="button"
                onClick={() => runAgent({ questions: clarificationQuestions, answers: clarificationAnswers })}
                disabled={isLoading || inputTooLong || !clarificationAnswers.some((answer) => answer.trim().length > 0) || (paywallFrozen && !isLoading)}
                className="btn-glow text-white text-sm font-semibold px-4 py-2 rounded-lg w-full disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {tVal("clarification.continue")}
              </button>
            </section>
          )}

          {/* Example ideas */}
          <div>
            <div className="text-xs text-slate-500 mb-2">{tVal("controls.examplesTitle")}</div>
            <div className="space-y-1.5">
              {[0, 1, 2].map((i) => {
                const ex = tVal(`controls.examples.${i}`);
                return (
                <button
                  key={i}
                  onClick={() => setIdea(ex)}
                  className="w-full text-start text-xs text-slate-400 hover:text-brand-400 p-2 rounded-lg hover:bg-brand-500/10 transition-colors"
                >
                  {ex}
                </button>
                );
              })}
            </div>
          </div>

          {/* Stats */}
          {phase === "done" && (
            <div className="space-y-2 pt-2 border-t border-white/5">
              <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider">{tVal("stats.title")}</div>
              <div className="grid grid-cols-2 gap-2">
                <div className="glass rounded-lg p-2 text-center">
                  <div className="text-base font-bold text-brand-400">{evidence.length}</div>
                  <div className="text-xs text-slate-500">{tVal("stats.evidence")}</div>
                </div>
                <div className="glass rounded-lg p-2 text-center">
                  <div className="text-base font-bold text-slate-200">{assumptions.length}</div>
                  <div className="text-xs text-slate-500">{tVal("stats.assumptions")}</div>
                </div>
              </div>
            </div>
          )}
        </aside>

        {/* ── Main content ── */}
        <main className="flex-1 min-w-0 flex flex-col">
          {/* Tab bar */}
          <div className="flex items-center gap-1 px-4 pt-3 pb-0 border-b border-white/5">
            {(["results", "trace"] as const).map((tab) => (
              <button
                key={tab}
                onClick={() => setActiveTab(tab)}
                className={cn(
                  "px-4 py-2 rounded-t-lg text-sm font-medium transition-all border-b-2",
                  activeTab === tab
                    ? "text-brand-400 border-brand-500 bg-brand-500/10"
                    : "text-slate-500 border-transparent hover:text-slate-300"
                )}
              >
                {tab === "results" ? (
                  <span className="flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5" />
                    {tVal("tabs.results")}
                  </span>
                ) : (
                  <span className="flex items-center gap-1.5">
                    <Zap className="w-3.5 h-3.5" />
                    {tVal("tabs.trace")}
                    {trace.length > 0 && (
                      <span className="text-xs bg-brand-500/20 text-brand-400 px-1.5 py-0.5 rounded-full">
                        {trace.length}
                      </span>
                    )}
                  </span>
                )}
              </button>
            ))}
          </div>

          {activeTab === "trace" ? (
            <div className="flex-1 min-h-0">
              <TracePanel events={trace} />
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto p-4 space-y-6">
              {/* Idle state */}
              {phase === "idle" && !startup && (
                <div className="flex flex-col items-center justify-center h-full min-h-80 text-center">
                  <div className="w-16 h-16 rounded-2xl bg-brand-500/10 flex items-center justify-center mb-4">
                    <Brain className="w-8 h-8 text-brand-400" />
                  </div>
                  <h2 className="text-xl font-bold text-slate-200 mb-2">{tVal("idle.title")}</h2>
                  <p className="text-slate-400 text-sm max-w-sm">
                    {tVal("idle.descA")}{" "}
                    <strong className="text-brand-400">{tVal("controls.run")}</strong> {tVal("idle.descC")}
                  </p>
                  <div className="mt-6 flex flex-wrap gap-3 justify-center text-xs text-slate-500">
                    {[0, 1, 2, 3].map((i) => (
                      <span key={i} className="flex items-center gap-1.5 glass px-3 py-1.5 rounded-full">
                        <CheckCircle2 className="w-3 h-3 text-green-400" />
                        {tVal(`idle.bullets.${i}`)}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Error state */}
              {error && (
                <div className="glass rounded-xl p-4 border border-red-500/30 flex items-start gap-3">
                  <XCircle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="text-sm font-semibold text-red-400 mb-1">{tVal("results.agentError")}</div>
                    <div className="text-sm text-slate-300">{error}</div>
                    {/(provider|gemini|api key)/i.test(error) && (
                      <div className="text-xs text-slate-500 mt-2">
                        {tVal("results.apiKeyHint")}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Saved banner (history-confirmed) + honest retry/local-only notices */}
              {savedId && !persistNotice && (
                <div className="glass rounded-xl p-4 border border-green-500/30 flex items-start gap-3">
                  <CheckCircle2 className="w-5 h-5 text-green-400 shrink-0 mt-0.5" />
                  <div className="text-sm text-slate-200">
                    <Link
                      href={withLocale(`/history?startup_id=${savedId}`, locale)}
                      className="text-brand-400 hover:underline"
                    >
                      {tVal("results.savedOk")}
                    </Link>
                  </div>
                </div>
              )}
              {persistNotice && (
                // Generic fallback: any non-anon notice (incl. dead keys
                // offlineSnapshot/saveFailed, kept only for i18n parity) shows
                // the retry title and no body — the raw notice value is never rendered.
                <div className="glass rounded-xl p-4 border border-amber-500/30 flex items-start gap-3">
                  <XCircle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="text-sm font-semibold text-amber-400 mb-1">{persistNotice === "honestLocalOnly" ? tVal("results.browserOnly") : tVal("serverErrors.historyRetry")}</div>
                    {persistNotice === "honestLocalOnly" && (
                      <div className="text-sm text-slate-300">{tVal("serverErrors.honestLocalOnly")}</div>
                    )}
                  </div>
                </div>
              )}

              {/* Loading skeleton */}
              {isLoading && !startup && (
                <div className="space-y-4">
                  {[1, 2, 3].map((i) => (
                    <div key={i} className="glass rounded-xl p-5">
                      <div className="shimmer h-4 rounded-lg mb-3 w-1/3" style={{ background: "rgba(255,255,255,0.05)" }} />
                      <div className="shimmer h-3 rounded mb-2" style={{ background: "rgba(255,255,255,0.03)" }} />
                      <div className="shimmer h-3 rounded w-2/3" style={{ background: "rgba(255,255,255,0.03)" }} />
                    </div>
                  ))}
                </div>
              )}

              {/* Startup card */}
              {startup && (
                <section className="animate-fade-in">
                  <div className="glass rounded-2xl p-5 border border-white/5">
                    <div className="flex items-start gap-4">
                      <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-brand-500/30 to-accent-500/30 flex items-center justify-center shrink-0">
                        <Globe className="w-6 h-6 text-brand-400" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <h2 className="text-xl font-bold text-slate-100 mb-1">{startup.name}</h2>
                        <p className="text-slate-300 text-sm mb-3">{startup.one_liner}</p>
                        <ProductLinkChip text={startup.one_liner} className="inline-flex items-center gap-1 text-xs text-brand-400 hover:underline mb-3" />
                        <div className="flex flex-wrap gap-2">
                          <span className="text-xs glass px-2.5 py-1 rounded-full text-slate-300">
                            📍 {startup.domain}
                          </span>
                          {startup.target_customer && (
                            <span className="text-xs glass px-2.5 py-1 rounded-full text-slate-300">
                              👤 {startup.target_customer}
                            </span>
                          )}
                          <span className="text-xs glass px-2.5 py-1 rounded-full text-slate-300 capitalize">
                            🚦 {stageLabel(startup.stage, startup.stage)}
                          </span>
                          {startup.business_model && (
                            <span className="text-xs glass px-2.5 py-1 rounded-full text-slate-300">
                              💰 {startup.business_model}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                </section>
              )}

              {/* Project progress: stepper + hybrid suggestion + track picker */}
              {startup?.id && (
                <StageProgressSection
                  startupId={startup.id}
                  stage={startup.stage}
                  track={startup.stage_track ?? null}
                  customOrder={startup.stage_order ?? null}
                  onStageChange={(to) =>
                    setStartup((prev) => (prev ? { ...prev, stage: to } : prev))
                  }
                  onTrackChange={(t) =>
                    setStartup((prev) => (prev ? { ...prev, stage_track: t } : prev))
                  }
                />
              )}

              {/* Task 7: intake clarifying_questions frame (<=3, never guessed) */}
              {questions.length > 0 && (
                <section className="animate-fade-in">
                  <div className="glass rounded-2xl p-5 border border-white/5">
                    <div className="text-xs text-slate-500 uppercase tracking-wider mb-2">
                      {tVal("results.clarifying")}
                    </div>
                    <ul className="space-y-1.5">
                      {questions.map((q, i) => (
                        <li key={i} className="text-sm text-slate-200">• {q}</li>
                      ))}
                    </ul>
                  </div>
                </section>
              )}

              {/* Assumption map */}
              {assumptions.length > 0 && (
                <section>
                  <div className="flex items-center gap-2 mb-3">
                    <Target className="w-4 h-4 text-brand-400" />
                    <h3 className="font-bold text-slate-200 text-sm">
                      {tVal("results.assumptionMap", { count: assumptions.length })}
                    </h3>
                    {isLoading && phase === "mapping" && (
                      <Loader2 className="w-3.5 h-3.5 text-slate-500 animate-spin" />
                    )}
                  </div>
                  <div className="space-y-2">
                    {assumptions.map((a, i) => (
                      <AssumptionCard key={a.id} a={a} idx={i} />
                    ))}
                  </div>
                </section>
              )}

              {/* Secondary Evidence */}
              {secondaryEvidence.length > 0 && (
                <section>
                  <div className="flex items-center gap-2 mb-3">
                    <Search className="w-4 h-4 text-brand-400" />
                    <h3 className="font-bold text-slate-200 text-sm">
                      {secondaryEvidence.length === 0
                        ? tVal("assistant.errors.researchEmpty")
                        : (() => {
                            const grounded = secondaryEvidence.filter(
                              (e) => isGroundedSourceType(e.source_type) && !!e.source_url && e.grounding_status !== "unverified" && e.grounding_status !== "quarantined"
                            ).length;
                            const count = secondaryEvidence.length;
                            if (grounded === count)
                              return tVal("assistant.errors.researchGrounded", { count });
                            if (grounded === 0)
                              return tVal("assistant.errors.researchUnverified", { count });
                            return tVal("assistant.errors.researchPartial", { count, grounded });
                          })()}
                    </h3>
                    <div className="flex items-center gap-1 text-xs text-slate-500 ms-auto">
                      <Info className="w-3 h-3" />
                      {tVal("results.secondaryOnly")}
                    </div>
                  </div>
                  <div className="space-y-2">
                    {secondaryEvidence.slice(0, 8).map((e, i) => (
                      <EvidenceCard key={e.id} e={e} idx={i} />
                    ))}
                    {secondaryEvidence.length > 8 && (
                      <p className="text-xs text-slate-500 text-center py-2">
                        {tVal("results.moreItems", { count: secondaryEvidence.length - 8 })}
                      </p>
                    )}
                  </div>
                </section>
              )}

              <MarketSizingNote sizing={marketSizing} />

              <CompetitorTeardown
                competitors={competitors}
                title={tVal("results.competitors.title")}
                labels={{
                  positioning: tVal("results.competitors.positioning"),
                  pricing_signal: tVal("results.competitors.pricing"),
                  funding_signal: tVal("results.competitors.funding"),
                  feature_gap: tVal("results.competitors.gaps"),
                  regional_fit: tVal("results.competitors.regional"),
                }}
              />

              {/* ICP & Market */}
              {icpProfile && (
                <section>
                  <div className="flex items-center gap-2 mb-3">
                    <Globe className="w-4 h-4 text-brand-400" />
                    <h3 className="font-bold text-slate-200 text-sm">{tVal("results.icpTitle")}</h3>
                  </div>
                  <IcpProfileCard profile={icpProfile} />
                </section>
              )}

              {/* Experiment */}
              {experiment && (
                <section>
                  <div className="flex items-center gap-2 mb-3">
                    <FlaskConical className="w-4 h-4 text-brand-400" />
                    <h3 className="font-bold text-slate-200 text-sm">{tVal("results.experimentTitle")}</h3>
                  </div>
                  <ExperimentPanel exp={experiment} startupId={startup?.id} />
                </section>
              )}

              {/* Leads — Apollo shortlist for manual outreach */}
              {(leads.length > 0 || leadsMessage || phase === "leads") && (
                <section>
                  <div className="flex items-center gap-2 mb-3">
                    <Users className="w-4 h-4 text-green-400" />
                    <h3 className="font-bold text-slate-200 text-sm">
                      {tVal("results.leadsTitle")} {leads.length > 0 && tVal("results.leadsFound", { count: leads.length })}
                    </h3>
                    {phase === "leads" && leads.length === 0 && !leadsMessage && (
                      <Loader2 className="w-3.5 h-3.5 text-slate-500 animate-spin" />
                    )}
                  </div>
                  {leads.length > 0 ? (
                    <LeadsPanel leads={leads} message={leadsMessage} />
                  ) : leadsMessage ? (
                    <p className="text-xs text-slate-400 p-3 glass rounded-xl border-s-2 border-yellow-500/50">
                      {leadsMessage}
                    </p>
                  ) : (
                    <p className="text-xs text-slate-500 p-3 glass rounded-xl">
                      {tVal("results.leadsSearching")}
                    </p>
                  )}
                </section>
              )}

              {/* Primary Evidence */}
              {primaryEvidence.length > 0 && (
                <section>
                  <div className="flex items-center gap-2 mb-3">
                    <Users className="w-4 h-4 text-green-400" />
                    <h3 className="font-bold text-slate-200 text-sm">
                      {tVal("results.primaryTitle", { count: primaryEvidence.length })}
                    </h3>
                    <span className="text-xs text-green-400 bg-green-500/10 px-2 py-0.5 rounded-full">
                      {tVal("results.primarySub")}
                    </span>
                  </div>
                  <div className="space-y-2">
                    {primaryEvidence.map((e, i) => (
                      <EvidenceCard key={e.id} e={e} idx={i} />
                    ))}
                  </div>
                </section>
              )}

              {/* Decision Memo */}
              {decision && (
                <section>
                  <div className="flex items-center gap-2 mb-3">
                    <LineChart className="w-4 h-4 text-brand-400" />
                    <h3 className="font-bold text-slate-200 text-sm">{tVal("results.memoTitle")}</h3>
                    <div className="ms-auto flex items-center gap-2 flex-wrap">
                      {startup?.id && (
                        <ShareMemoButton
                          startupId={startup.id}
                        />
                      )}
                      {startup?.id && (
                        <Link
                          href={withLocale(`/reports/${startup.id}`, locale)}
                          className="flex items-center gap-1 text-xs text-brand-400 hover:underline"
                          title={tR("links.openReportTitle")}
                          aria-label={tR("links.openReportTitle")}
                        >
                          <FileText className="w-3.5 h-3.5" />
                          {tR("links.openReport")}
                        </Link>
                      )}
                    </div>
                  </div>
                  <DecisionMemoPanel decision={decision} market={icpProfile} />
                </section>
              )}

              {/* Investor Readiness */}
              {scorecard && (
                <section>
                  <div className="flex items-center gap-2 mb-3">
                    <TrendingUp className="w-4 h-4 text-brand-400" />
                    <h3 className="font-bold text-slate-200 text-sm">{tVal("results.scoreTitle")}</h3>
                  </div>
                  <InvestorScorecardCard scorecard={scorecard} />
                </section>
              )}

              {/* Stats footer */}
              {phase === "done" && stats.tool_calls !== undefined && (
                <div className="glass rounded-xl p-4 border border-white/5">
                  <div className="flex flex-wrap gap-4 text-xs">
                    <div className="flex items-center gap-1.5 text-slate-400">
                      <Clock className="w-3.5 h-3.5" />
                      {tVal("results.toolsUsed", { count: stats.tool_calls })}
                    </div>
                    <div className="flex items-center gap-1.5 text-slate-400">
                      <Shield className="w-3.5 h-3.5" />
                      {tVal("header.verifier")}: {stats.verifier_approved ? tVal("results.verifierApproved") : tVal("header.verifierFlags", { count: stats.unsupported_claims ?? 0 })}
                    </div>
                    <div className="flex items-center gap-1.5 text-slate-400">
                      <FileText className="w-3.5 h-3.5" />
                      {tVal("results.evidenceCount", { count: stats.evidence_count ?? 0 })}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

export default function ValidatePage() {
  return (
    <Suspense fallback={
      <div className="min-h-dvh flex items-center justify-center">
        <Loader2 className="w-8 h-8 text-brand-400 animate-spin" />
      </div>
    }>
      <ValidateDashboard />
    </Suspense>
  );
}
