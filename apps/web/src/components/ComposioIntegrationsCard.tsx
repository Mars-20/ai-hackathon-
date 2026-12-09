"use client";

import { useCallback, useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import {
  ExternalLink,
  Search,
  CheckCircle2,
  Plug,
  RefreshCw,
  Loader2,
} from "lucide-react";

interface ToolkitStatus {
  slug: string;
  name: string;
  category: string;
  description: string;
  connected?: boolean;
  redirectUrl?: string;
}

const FEATURED_TOOLKITS: ToolkitStatus[] = [
  {
    slug: "github",
    name: "GitHub",
    category: "DevTools",
    description: "Create issues, review pull requests, and sync validation experiments with code repositories.",
  },
  {
    slug: "slack",
    name: "Slack",
    category: "Messaging",
    description: "Broadcast Decision Memos, validation signals, and urgent alerts directly to team channels.",
  },
  {
    slug: "gmail",
    name: "Gmail",
    category: "Outreach",
    description: "Send personalized validation interview invitations and follow-ups from your own email domain.",
  },
  {
    slug: "notion",
    name: "Notion",
    category: "Productivity",
    description: "Export structured startup profiles, customer evidence logs, and assumption maps into workspace docs.",
  },
  {
    slug: "linear",
    name: "Linear",
    category: "Productivity",
    description: "Turn validated experiments and critical assumptions into trackable engineering and product issues.",
  },
  {
    slug: "hubspot",
    name: "HubSpot",
    category: "CRM",
    description: "Sync Rung 4+ customer discovery contacts and early pilot leads straight into your CRM pipeline.",
  },
];

export function ComposioIntegrationsCard() {
  const cardLocale = useLocale();
  const t = useTranslations("composioIntegrations");
  const isAr = cardLocale === "ar";
  const [searchQuery, setSearchQuery] = useState("");
  const [connectingSlug, setConnectingSlug] = useState<string | null>(null);
  const [connectLinks, setConnectLinks] = useState<Record<string, string>>({});
  const [searchResults, setSearchResults] = useState<Array<{ slug: string; name: string }>>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [connectedToolkits, setConnectedToolkits] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  const refreshConnections = useCallback(async () => {
    try {
      const response = await fetch("/api/composio?action=connections", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load connected apps.");
      const active = Object.entries(data.connections || {})
        .filter(([, value]) => (value as { status?: string }).status?.toUpperCase() === "ACTIVE")
        .map(([slug]) => slug);
      setConnectedToolkits(new Set(active));
      setError(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load connected apps.");
    }
  }, []);

  useEffect(() => {
    // Defer the initial fetch so its async state updates do not run in the
    // effect body; focus/visibility events continue to refresh immediately.
    const initialRefresh = window.setTimeout(() => void refreshConnections(), 0);
    const onFocus = () => void refreshConnections();
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void refreshConnections();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.clearTimeout(initialRefresh);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [refreshConnections]);

  async function handleConnect(slug: string) {
    setConnectingSlug(slug);
    setError(null);
    try {
      const res = await fetch("/api/composio", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "connect", toolkit: slug }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not start app authorization.");
      const link = data.redirect_url;
      if (typeof link !== "string") throw new Error("Composio did not return an authorization link.");
      setConnectLinks((prev) => ({ ...prev, [slug]: link }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not start app authorization.");
    } finally {
      setConnectingSlug(null);
    }
  }

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    setIsSearching(true);
    setError(null);
    try {
      const res = await fetch(`/api/composio?action=toolkits&search=${encodeURIComponent(searchQuery)}&limit=6`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Search failed. Please try again.");
      setSearchResults(data.toolkits || []);
    } catch (reason) {
      setSearchResults([]);
      setError(reason instanceof Error ? reason.message : "Search failed. Please try again.");
    } finally {
      setIsSearching(false);
    }
  }

  return (
    <section className="glass rounded-xl p-5 border border-white/5 space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-brand-500/10 border border-brand-500/20 flex items-center justify-center text-brand-400">
            <Plug className="w-4 h-4" />
          </div>
          <div>
            <h3 className="font-semibold text-slate-100 text-sm">
              Universal Integrations (Powered by Composio)
            </h3>
            <p className="text-xs text-slate-400">
              Connect external apps to automate outreach, sync CRM leads, and create issue tickets.
            </p>
          </div>
        </div>
        <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
          1,000+ Tools Available
        </span>
      </div>

      <form onSubmit={handleSearch} className="flex gap-2">
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search 1,000+ toolkits (e.g. Jira, Discord, Calendly, Supabase)..."
            className="w-full text-xs pl-8 pr-3 py-2 rounded-lg bg-black/30 border border-white/10 text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-brand-500/50"
          />
        </div>
        <button
          type="submit"
          disabled={isSearching}
          className="text-xs px-3 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 flex items-center gap-1.5 transition-colors"
        >
          {isSearching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : "Search"}
        </button>
      </form>

      {searchResults.length > 0 && (
        <div className="p-3 rounded-lg bg-white/[0.02] border border-white/5">
          <p className="text-[11px] font-medium text-slate-400 mb-2">{t("searchResults")}</p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {searchResults.map((t) => (
              <div
                key={t.slug}
                className="flex items-center justify-between p-2 rounded bg-black/20 border border-white/5 text-xs"
              >
                <span className="font-medium text-slate-300 truncate">{t.name}</span>
                {connectedToolkits.has(t.slug) ? (
                  <span className="text-[11px] text-emerald-400 shrink-0">Connected</span>
                ) : connectLinks[t.slug] ? (
                  <a
                    href={connectLinks[t.slug]}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[11px] px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20 shrink-0"
                  >
                    Open link <ExternalLink className="inline w-2.5 h-2.5" />
                  </a>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleConnect(t.slug)}
                    disabled={connectingSlug === t.slug}
                    className="text-[11px] px-2 py-0.5 rounded bg-brand-500/20 text-brand-300 hover:bg-brand-500/30 transition-colors shrink-0"
                  >
                    {connectingSlug === t.slug ? "..." : "Connect"}
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {FEATURED_TOOLKITS.map((tk) => {
          const isConnecting = connectingSlug === tk.slug;
          const link = connectLinks[tk.slug];
          const isConnected = connectedToolkits.has(tk.slug);

          return (
            <div
              key={tk.slug}
              className="p-3 rounded-lg bg-white/[0.03] hover:bg-white/[0.05] border border-white/5 transition-all flex flex-col justify-between space-y-2.5"
            >
              <div>
                <div className="flex items-center justify-between mb-1">
                  <span className="font-semibold text-slate-200 text-xs">{tk.name}</span>
                  <span className="text-[10px] uppercase font-mono px-1.5 py-0.5 rounded bg-white/5 text-slate-400">
                    {tk.category}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 line-clamp-2 leading-relaxed">
                  {tk.description}
                </p>
              </div>

              <div className="pt-1 flex items-center justify-between">
                {isConnected ? (
                  <span className="inline-flex items-center gap-1 text-[11px] text-emerald-400">
                    <CheckCircle2 className="w-3 h-3" />
                    Connected
                  </span>
                ) : link ? (
                  <a
                    href={link}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] text-emerald-400 hover:underline"
                  >
                    <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                    Auth Link Ready <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleConnect(tk.slug)}
                    disabled={isConnecting}
                    className="inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded bg-white/10 hover:bg-white/15 text-slate-200 border border-white/10 transition-colors disabled:opacity-50"
                  >
                    {isConnecting ? (
                      <>
                        <Loader2 className="w-3 h-3 animate-spin" />
                        Generating Link...
                      </>
                    ) : (
                      <>
                        <RefreshCw className="w-3 h-3" />
                        Connect App
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
      {error && <p role="alert" className="text-xs text-red-400">{error}</p>}
    </section>
  );
}
