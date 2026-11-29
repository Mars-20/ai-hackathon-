"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  ArrowLeft,
  ShieldCheck,
  Activity,
  CheckCircle2,
  AlertTriangle,
  Clock,
  ListTodo,
  Users,
  Search,
  Filter,
  RefreshCw,
  Lock,
  Layers,
} from "lucide-react";
import { withLocale, type AppLocale } from "@/lib/i18n-path";
import WorkspaceErasurePanel from "@/components/compliance/WorkspaceErasurePanel";

interface AuditLogRow {
  id: string;
  user_id: string;
  action_type: string;
  tool_name: string | null;
  summary: string | null;
  success: boolean;
  error_code: string | null;
  duration_ms: number | null;
  created_at: string;
}

interface TaskStep {
  id: string;
  title: string;
  description?: string;
  status: "pending" | "in_progress" | "completed" | "failed" | "skipped";
  result?: string;
  created_at: string;
}

interface AssistantTask {
  id: string;
  user_id: string;
  title: string;
  description?: string | null;
  steps: TaskStep[];
  status: "active" | "completed" | "cancelled" | "failed";
  progress: number;
  created_at: string;
  updated_at: string;
}

interface TeamMember {
  user_id: string;
  email?: string | null;
  full_name?: string | null;
  tool_calls_total: number;
  errors_total: number;
  last_active_at?: string | null;
}

interface DashboardMetrics {
  total_operations: number;
  reliability_rate: number;
  active_tasks: number;
  members_count: number;
}

export default function TeamAssistantDashboard() {
  const params = useParams();
  const locale = (params?.locale as AppLocale) || "ar";
  const isAr = locale === "ar";
  const t = useTranslations("assistant.team");

  const [loading, setLoading] = useState(true);
  const [metrics, setMetrics] = useState<DashboardMetrics>({
    total_operations: 0,
    reliability_rate: 100,
    active_tasks: 0,
    members_count: 1,
  });
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [tasks, setTasks] = useState<AssistantTask[]>([]);
  const [teamMembers, setTeamMembers] = useState<TeamMember[]>([]);
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  const [workspaceRole, setWorkspaceRole] = useState<string | null>(null);

  // Filtering
  const [activeTab, setActiveTab] = useState<"tasks" | "audit" | "team">("tasks");
  const [actionFilter, setActionFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");

  const fetchData = async () => {
    try {
      const res = await fetch("/api/assistant/team");
      if (res.ok) {
        const data = await res.json();
        setWorkspaceId(typeof data.workspace_id === "string" ? data.workspace_id : null);
        setWorkspaceRole(typeof data.workspace_role === "string" ? data.workspace_role : null);
        if (data.metrics) setMetrics(data.metrics);
        setAuditLogs(data.audit_logs || []);
        setTasks(data.tasks || []);
        setTeamMembers(data.team_members || []);
      }
    } catch {
      // Best-effort load
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    void fetch("/api/assistant/team", { signal: controller.signal })
      .then(async (res) => {
        if (!active || !res.ok) return null;
        return res.json();
      })
      .then((data) => {
        if (!active || !data) return;
        setWorkspaceId(typeof data.workspace_id === "string" ? data.workspace_id : null);
        setWorkspaceRole(typeof data.workspace_role === "string" ? data.workspace_role : null);
        if (data.metrics) setMetrics(data.metrics);
        setAuditLogs(data.audit_logs || []);
        setTasks(data.tasks || []);
        setTeamMembers(data.team_members || []);
      })
      .catch(() => {
        // Best-effort load; an unmounted page has no state to update.
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, []);

  const filteredLogs = auditLogs.filter((log) => {
    if (actionFilter !== "all" && log.action_type !== actionFilter) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const matchSummary = log.summary?.toLowerCase().includes(q);
      const matchTool = log.tool_name?.toLowerCase().includes(q);
      const matchAction = log.action_type.toLowerCase().includes(q);
      if (!matchSummary && !matchTool && !matchAction) return false;
    }
    return true;
  });

  const getActionBadgeColor = (action: string) => {
    switch (action) {
      case "tool_call":
        return "bg-cyan-500/10 text-cyan-400 border-cyan-500/30";
      case "decision_saved":
        return "bg-emerald-500/10 text-emerald-400 border-emerald-500/30";
      case "task_created":
      case "task_updated":
        return "bg-purple-500/10 text-purple-400 border-purple-500/30";
      case "quota_denied":
      case "rate_limited":
        return "bg-amber-500/10 text-amber-400 border-amber-500/30";
      case "tool_error":
        return "bg-rose-500/10 text-rose-400 border-rose-500/30";
      default:
        return "bg-slate-500/10 text-slate-400 border-slate-500/30";
    }
  };

  const getStepStatusBadge = (status: TaskStep["status"]) => {
    switch (status) {
      case "completed":
        return (
          <span className="flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
            <CheckCircle2 className="w-3 h-3" />
            {t("stepCompleted")}
          </span>
        );
      case "in_progress":
        return (
          <span className="flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-400 border border-sky-500/30 animate-pulse">
            <Clock className="w-3 h-3" />
            {t("stepInProgress")}
          </span>
        );
      case "failed":
        return (
          <span className="flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-400 border border-rose-500/30">
            <AlertTriangle className="w-3 h-3" />
            {t("stepFailed")}
          </span>
        );
      default:
        return (
          <span className="flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-slate-500/15 text-slate-400 border border-slate-500/30">
            <Clock className="w-3 h-3" />
            {t("stepPending")}
          </span>
        );
    }
  };

  return (
    <div dir={isAr ? "rtl" : "ltr"} className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      {/* Top Header */}
      <header className="border-b border-white/5 bg-slate-900/60 backdrop-blur-xl sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Link
              href={withLocale("/assistant", locale)}
              className="p-2 rounded-lg bg-white/5 hover:bg-white/10 text-slate-400 hover:text-white transition-all flex items-center gap-1.5 text-sm"
            >
              <ArrowLeft className="w-4 h-4 rtl:rotate-180" />
              <span>{t("backToChat")}</span>
            </Link>
            <div className="h-5 w-px bg-white/10 mx-1 hidden sm:block" />
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-emerald-400" />
              <h1 className="font-bold text-base sm:text-lg text-slate-100">
                {t("headerTitle")}
              </h1>
              <span className="hidden sm:inline-flex px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                {t("badge")}
              </span>
            </div>
          </div>

          <button
            onClick={() => void fetchData()}
            disabled={loading}
            className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-xs font-medium text-slate-300 hover:text-white transition-all border border-white/5 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>{t("refresh")}</span>
          </button>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 flex-1 w-full space-y-8">
        {/* Compliance & PDPL Privacy Banner */}
        <div className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-emerald-950/40 via-slate-900/60 to-cyan-950/40 border border-emerald-500/20 p-5 sm:p-6 shadow-2xl backdrop-blur-xl">
          <div className="absolute top-0 end-0 p-8 opacity-10 pointer-events-none">
            <Lock className="w-48 h-48 text-emerald-400" />
          </div>
          <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                  {t("complianceBadge")}
                </span>
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-cyan-500/20 text-cyan-300 border border-cyan-500/30">
                  {t("piiBadge")}
                </span>
              </div>
              <h2 className="text-lg font-bold text-white">
                {t("bannerTitle")}
              </h2>
              <p className="text-xs sm:text-sm text-slate-400 max-w-2xl">
                {t("bannerDesc")}
              </p>
            </div>
          </div>
        </div>

        <WorkspaceErasurePanel
          workspaceId={workspaceId}
          workspaceRole={workspaceRole}
          locale={locale}
        />

        {/* KPI Metrics Grid */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="p-5 rounded-2xl bg-slate-900/60 border border-white/5 shadow-lg backdrop-blur-md">
            <div className="flex items-center justify-between text-slate-400 mb-2">
              <span className="text-xs font-medium">{t("kpiTotalOps")}</span>
              <Activity className="w-4 h-4 text-cyan-400" />
            </div>
            <div className="text-2xl sm:text-3xl font-extrabold text-white">
              {metrics.total_operations}
            </div>
            <p className="text-[11px] text-slate-500 mt-1">
              {t("kpiTotalOpsSub")}
            </p>
          </div>

          <div className="p-5 rounded-2xl bg-slate-900/60 border border-white/5 shadow-lg backdrop-blur-md">
            <div className="flex items-center justify-between text-slate-400 mb-2">
              <span className="text-xs font-medium">{t("kpiReliability")}</span>
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
            </div>
            <div className="text-2xl sm:text-3xl font-extrabold text-emerald-400">
              {metrics.reliability_rate}%
            </div>
            <p className="text-[11px] text-slate-500 mt-1">
              {t("kpiReliabilitySub")}
            </p>
          </div>

          <div className="p-5 rounded-2xl bg-slate-900/60 border border-white/5 shadow-lg backdrop-blur-md">
            <div className="flex items-center justify-between text-slate-400 mb-2">
              <span className="text-xs font-medium">{t("kpiActiveTasks")}</span>
              <ListTodo className="w-4 h-4 text-purple-400" />
            </div>
            <div className="text-2xl sm:text-3xl font-extrabold text-purple-400">
              {metrics.active_tasks}
            </div>
            <p className="text-[11px] text-slate-500 mt-1">
              {t("kpiActiveTasksSub")}
            </p>
          </div>

          <div className="p-5 rounded-2xl bg-slate-900/60 border border-white/5 shadow-lg backdrop-blur-md">
            <div className="flex items-center justify-between text-slate-400 mb-2">
              <span className="text-xs font-medium">{t("kpiActiveMembers")}</span>
              <Users className="w-4 h-4 text-indigo-400" />
            </div>
            <div className="text-2xl sm:text-3xl font-extrabold text-indigo-400">
              {metrics.members_count}
            </div>
            <p className="text-[11px] text-slate-500 mt-1">
              {t("kpiActiveMembersSub")}
            </p>
          </div>
        </div>

        {/* Tab Navigation */}
        <div className="flex border-b border-white/10 gap-2 overflow-x-auto pb-px">
          <button
            onClick={() => setActiveTab("tasks")}
            className={`flex items-center gap-2 px-4 py-3 border-b-2 font-semibold text-sm transition-all whitespace-nowrap ${
              activeTab === "tasks"
                ? "border-purple-500 text-purple-400 bg-purple-500/5"
                : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
          >
            <ListTodo className="w-4 h-4" />
            <span>{t("tabTasks")}</span>
            <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-purple-500/20 text-purple-300">
              {tasks.length}
            </span>
          </button>

          <button
            onClick={() => setActiveTab("audit")}
            className={`flex items-center gap-2 px-4 py-3 border-b-2 font-semibold text-sm transition-all whitespace-nowrap ${
              activeTab === "audit"
                ? "border-cyan-500 text-cyan-400 bg-cyan-500/5"
                : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
          >
            <Layers className="w-4 h-4" />
            <span>{t("tabAudit")}</span>
            <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-cyan-500/20 text-cyan-300">
              {auditLogs.length}
            </span>
          </button>

          <button
            onClick={() => setActiveTab("team")}
            className={`flex items-center gap-2 px-4 py-3 border-b-2 font-semibold text-sm transition-all whitespace-nowrap ${
              activeTab === "team"
                ? "border-emerald-500 text-emerald-400 bg-emerald-500/5"
                : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
          >
            <Users className="w-4 h-4" />
            <span>{t("tabTeam")}</span>
            <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-emerald-500/20 text-emerald-300">
              {teamMembers.length}
            </span>
          </button>
        </div>

        {/* Tab 1: Tasks View */}
        {activeTab === "tasks" && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-white">
                  {t("tasksTitle")}
                </h3>
                <p className="text-xs text-slate-400">
                  {t("tasksDesc")}
                </p>
              </div>
            </div>

            {tasks.length === 0 ? (
              <div className="p-12 text-center rounded-2xl bg-slate-900/40 border border-white/5 space-y-3">
                <ListTodo className="w-12 h-12 text-slate-600 mx-auto" />
                <h4 className="text-base font-semibold text-slate-300">
                  {t("tasksEmptyTitle")}
                </h4>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  {t("tasksEmptyDesc")}
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {tasks.map((task) => (
                  <div
                    key={task.id}
                    className="p-5 rounded-2xl bg-slate-900/60 border border-white/10 hover:border-purple-500/30 transition-all shadow-xl space-y-4 backdrop-blur-md"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                              task.status === "completed"
                                ? "bg-emerald-500/20 text-emerald-400"
                                : task.status === "failed"
                                ? "bg-rose-500/20 text-rose-400"
                                : "bg-purple-500/20 text-purple-400"
                            }`}
                          >
                            {task.status}
                          </span>
                          <span className="text-xs text-slate-500">
                            {new Date(task.created_at).toLocaleDateString(isAr ? "ar-SA" : "en-US")}
                          </span>
                        </div>
                        <h4 className="text-base font-bold text-white">{task.title}</h4>
                        {task.description && (
                          <p className="text-xs text-slate-400 line-clamp-2">{task.description}</p>
                        )}
                      </div>
                      <div className="text-end">
                        <span className="text-lg font-extrabold text-purple-400">{task.progress}%</span>
                      </div>
                    </div>

                    {/* Progress Bar */}
                    <div className="w-full bg-slate-800 rounded-full h-2 overflow-hidden">
                      <div
                        className="bg-gradient-to-r from-purple-500 to-indigo-500 h-2 rounded-full transition-all duration-500"
                        style={{ width: `${task.progress}%` }}
                      />
                    </div>

                    {/* Steps Checklist */}
                    <div className="space-y-2 pt-2 border-t border-white/5">
                      <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                        {t("executionSteps")} ({task.steps?.length || 0})
                      </div>
                      <div className="space-y-1.5 max-h-48 overflow-y-auto pe-1">
                        {task.steps?.map((step, idx) => (
                          <div
                            key={step.id || idx}
                            className="flex items-center justify-between gap-2 p-2 rounded-lg bg-black/20 text-xs border border-white/5"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="text-[10px] font-mono text-slate-500">#{idx + 1}</span>
                              <span className="text-slate-200 truncate">{step.title}</span>
                            </div>
                            {getStepStatusBadge(step.status)}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Tab 2: Audit Log View */}
        {activeTab === "audit" && (
          <div className="space-y-4">
            {/* Search & Action Filters */}
            <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
              <div className="relative flex-1 max-w-md">
                <Search className="w-4 h-4 absolute start-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t("searchPlaceholder")}
                  className="w-full ps-9 pe-4 py-2 rounded-xl bg-slate-900 border border-white/10 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500 transition-colors"
                />
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
                <Filter className="w-3.5 h-3.5 text-slate-400 ms-1" />
                {[
                  { key: "all", label: t("filterAll") },
                  { key: "tool_call", label: t("filterTools") },
                  { key: "decision_saved", label: t("filterDecisions") },
                  { key: "task_created", label: t("filterTasks") },
                  { key: "quota_denied", label: t("filterQuota") },
                ].map((item) => (
                  <button
                    key={item.key}
                    onClick={() => setActionFilter(item.key)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-medium whitespace-nowrap transition-all ${
                      actionFilter === item.key
                        ? "bg-cyan-500/20 text-cyan-300 border border-cyan-500/40"
                        : "bg-white/5 text-slate-400 hover:text-white border border-transparent"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Audit Log Table */}
            <div className="rounded-2xl border border-white/10 bg-slate-900/60 overflow-hidden shadow-2xl backdrop-blur-md">
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-start">
                  <thead>
                    <tr className="border-b border-white/10 text-slate-400 bg-white/[0.02]">
                      <th className="px-4 py-3 text-start font-semibold">{t("colActionType")}</th>
                      <th className="px-4 py-3 text-start font-semibold">{t("colTool")}</th>
                      <th className="px-4 py-3 text-start font-semibold">{t("colSummary")}</th>
                      <th className="px-4 py-3 text-start font-semibold">{t("colStatus")}</th>
                      <th className="px-4 py-3 text-start font-semibold">{t("colTimestamp")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {filteredLogs.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-8 text-center text-slate-500">
                          {t("emptyLogs")}
                        </td>
                      </tr>
                    ) : (
                      filteredLogs.map((log) => (
                        <tr key={log.id} className="hover:bg-white/[0.02] transition-colors">
                          <td className="px-4 py-3">
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-mono border ${getActionBadgeColor(
                                log.action_type
                              )}`}
                            >
                              {log.action_type}
                            </span>
                          </td>
                          <td className="px-4 py-3 font-mono font-medium text-slate-300">
                            {log.tool_name || "—"}
                          </td>
                          <td className="px-4 py-3 max-w-md truncate text-slate-300">
                            {log.summary || (log.error_code ? `Error: ${log.error_code}` : "—")}
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            {log.success ? (
                              <span className="flex items-center gap-1 text-emerald-400">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>{t("statusSuccess")}</span>
                              </span>
                            ) : (
                              <span className="flex items-center gap-1 text-rose-400">
                                <AlertTriangle className="w-3.5 h-3.5" />
                                <span>{t("statusBlocked")}</span>
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-slate-500 whitespace-nowrap font-mono text-[11px]">
                            {new Date(log.created_at).toLocaleTimeString(isAr ? "ar-SA" : "en-US", {
                              hour: "2-digit",
                              minute: "2-digit",
                              second: "2-digit",
                            })}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* Tab 3: Team Activity View */}
        {activeTab === "team" && (
          <div className="space-y-4">
            <div>
              <h3 className="text-base font-bold text-white">
                {t("teamTitle")}
              </h3>
              <p className="text-xs text-slate-400">
                {t("teamDesc")}
              </p>
            </div>

            <div className="rounded-2xl border border-white/10 bg-slate-900/60 overflow-hidden shadow-2xl backdrop-blur-md">
              <table className="w-full text-xs text-start">
                <thead>
                  <tr className="border-b border-white/10 text-slate-400 bg-white/[0.02]">
                    <th className="px-4 py-3 text-start font-semibold">{t("colMember")}</th>
                    <th className="px-4 py-3 text-start font-semibold">{t("colToolsRun")}</th>
                    <th className="px-4 py-3 text-start font-semibold">{t("colErrors")}</th>
                    <th className="px-4 py-3 text-start font-semibold">{t("colLastActive")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {teamMembers.map((member) => (
                    <tr key={member.user_id} className="hover:bg-white/[0.02] transition-colors">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-200">
                          {member.full_name || member.email || "Team Member"}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono">{member.email}</div>
                      </td>
                      <td className="px-4 py-3 font-semibold text-cyan-400">
                        {member.tool_calls_total}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`font-semibold ${
                            member.errors_total > 0 ? "text-amber-400" : "text-emerald-400"
                          }`}
                        >
                          {member.errors_total}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-slate-400 text-[11px] font-mono">
                        {member.last_active_at
                          ? new Date(member.last_active_at).toLocaleString(isAr ? "ar-SA" : "en-US")
                          : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
