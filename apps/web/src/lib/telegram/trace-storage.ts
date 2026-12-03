// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Telegram Trace Storage
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// FIX F-036: Store last N traces per user for /trace command retrieval

export interface AgentTrace {
  userId: string;
  requestId: string;
  timestamp: string;
  skillName: string;
  eventCount: number;
  cost: number;
  grounded_search_calls: Array<{
    query: string;
    results_count: number;
    top_sources: string[];
  }>;
  verifier_decision?: {
    status: "passed" | "failed" | "warning";
    reason?: string;
    flags?: string[];
  };
  source_urls: string[];
  token_usage?: {
    prompt: number;
    completion: number;
    total: number;
  };
}

// TraceEvent shape from apps/web/src/lib/types.ts
interface TraceEventInput {
  actor?: string;
  event_type?: string;
  payload?: Record<string, unknown> | null;
  cost_usd?: number | null;
}

// In-memory storage (can be replaced with Redis later)
const traceStore = new Map<string, AgentTrace[]>();
const MAX_TRACES_PER_USER = 10;
const TRACE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

export function saveTrace(trace: AgentTrace): void {
  try {
    if (!trace.userId || typeof trace.userId !== "string") {
      console.warn("[Telegram Trace] Invalid userId, skipping save");
      return;
    }

    const userTraces = traceStore.get(trace.userId) || [];
    
    // Add new trace at beginning
    userTraces.unshift(trace);
    
    // Keep only last MAX_TRACES_PER_USER
    if (userTraces.length > MAX_TRACES_PER_USER) {
      userTraces.splice(MAX_TRACES_PER_USER);
    }
    
    traceStore.set(trace.userId, userTraces);
    
    // Cleanup old traces (best-effort, non-blocking)
    setImmediate(() => cleanupExpiredTraces());
  } catch (error) {
    console.error("[Telegram Trace] Error saving trace:", error);
  }
}

export function getLastTrace(userId: string): AgentTrace | null {
  try {
    if (!userId || typeof userId !== "string") {
      return null;
    }

    const traces = traceStore.get(userId);
    if (!traces || traces.length === 0) return null;
    
    // Check if trace is still fresh
    const lastTrace = traces[0];
    if (!lastTrace.timestamp) return null;

    const age = Date.now() - new Date(lastTrace.timestamp).getTime();
    
    if (isNaN(age) || age > TRACE_TTL_MS) {
      return null;
    }
    
    return lastTrace;
  } catch (error) {
    console.error("[Telegram Trace] Error getting last trace:", error);
    return null;
  }
}

export function getAllTraces(userId: string, limit = 5): AgentTrace[] {
  try {
    if (!userId || typeof userId !== "string") {
      return [];
    }

    const traces = traceStore.get(userId) || [];
    return traces.slice(0, limit).filter(trace => {
      if (!trace.timestamp) return false;
      const age = Date.now() - new Date(trace.timestamp).getTime();
      return !isNaN(age) && age <= TRACE_TTL_MS;
    });
  } catch (error) {
    console.error("[Telegram Trace] Error getting all traces:", error);
    return [];
  }
}

function cleanupExpiredTraces(): void {
  try {
    const now = Date.now();
    
    for (const [userId, traces] of traceStore.entries()) {
      const freshTraces = traces.filter(trace => {
        if (!trace.timestamp) return false;
        const age = now - new Date(trace.timestamp).getTime();
        return !isNaN(age) && age <= TRACE_TTL_MS;
      });
      
      if (freshTraces.length === 0) {
        traceStore.delete(userId);
      } else if (freshTraces.length !== traces.length) {
        traceStore.set(userId, freshTraces);
      }
    }
  } catch (error) {
    console.error("[Telegram Trace] Error cleaning up expired traces:", error);
  }
}

/**
 * Extract trace info from agent execution
 * @param userId - AI-OS user ID
 * @param skillName - Name of the skill executed
 * @param trace - Array of trace events from agent execution
 * @returns Structured AgentTrace object
 */
export function extractTraceFromAgentRun(
  userId: string,
  skillName: string,
  trace: TraceEventInput[]
): AgentTrace {
  try {
    // Extract grounded search calls
    const groundedSearchCalls = trace
      .filter(t => {
        const tool = t.payload?.tool;
        return tool === "grounded_search" || t.event_type === "tool_call";
      })
      .map(t => {
        const payload = t.payload || {};
        const results = Array.isArray(payload.results) ? payload.results : [];
        
        return {
          query: String(payload.query || ""),
          results_count: results.length,
          top_sources: results
            .slice(0, 3)
            .map((r: any) => (r && typeof r === "object" && r.url) ? String(r.url) : "")
            .filter(Boolean),
        };
      })
      .filter(c => c.query); // Only include if query exists

    // Extract verifier decision
    const verifierStep = trace.find(t => t.actor === "verifier" || t.payload?.verifier);
    const verifier_decision = verifierStep?.payload
      ? {
          status: (verifierStep.payload.approved ? "passed" : "failed") as "passed" | "failed" | "warning",
          reason: verifierStep.payload.reason ? String(verifierStep.payload.reason) : undefined,
          flags: Array.isArray(verifierStep.payload.flags) 
            ? verifierStep.payload.flags.map(String) 
            : undefined,
        }
      : undefined;

    // Collect all URLs from trace
    const source_urls = new Set<string>();
    for (const step of trace) {
      const payload = step.payload;
      if (!payload) continue;

      // Extract from results array
      if (Array.isArray(payload.results)) {
        for (const result of payload.results) {
          if (result && typeof result === "object" && result.url) {
            source_urls.add(String(result.url));
          }
        }
      }

      // Extract from source_url field
      if (payload.source_url && typeof payload.source_url === "string") {
        source_urls.add(payload.source_url);
      }
    }

    // Calculate total cost from trace events
    const totalCost = trace.reduce((sum, t) => {
      const cost = t.cost_usd;
      return sum + (typeof cost === "number" && !isNaN(cost) ? cost : 0);
    }, 0);

    return {
      userId,
      requestId: `req_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
      timestamp: new Date().toISOString(),
      skillName,
      eventCount: trace.length,
      cost: totalCost,
      grounded_search_calls: groundedSearchCalls,
      verifier_decision,
      source_urls: Array.from(source_urls).slice(0, 10), // Limit to 10 URLs
    };
  } catch (error) {
    console.error("[Telegram Trace] Error extracting trace from agent run:", error);
    // Return minimal valid trace on error
    return {
      userId,
      requestId: `req_error_${Date.now()}`,
      timestamp: new Date().toISOString(),
      skillName,
      eventCount: 0,
      cost: 0,
      grounded_search_calls: [],
      source_urls: [],
    };
  }
}

/**
 * Format trace for Telegram message with HTML markup
 * @param trace - AgentTrace object to format
 * @returns HTML-formatted string for Telegram sendMessage
 */
export function formatTraceMessage(trace: AgentTrace): string {
  const MAX_MESSAGE_LENGTH = 4000; // Telegram limit: 4096, leave buffer
  
  try {
    let message = `🔍 <b>Agent Trace / تتبع الوكيل</b>\n\n`;
    message += `📅 <b>Time / الوقت:</b> ${new Date(trace.timestamp).toLocaleString("en-US", { timeZone: "UTC" })} UTC\n`;
    message += `🎯 <b>Skill / المهارة:</b> ${escapeHtml(trace.skillName)}\n`;
    message += `📊 <b>Events / الأحداث:</b> ${trace.eventCount}\n`;
    message += `💰 <b>Cost / التكلفة:</b> $${trace.cost.toFixed(4)}\n\n`;
    
    if (trace.grounded_search_calls.length > 0) {
      message += `🔎 <b>Searches / عمليات البحث:</b> ${trace.grounded_search_calls.length}\n`;
      trace.grounded_search_calls.slice(0, 3).forEach((call, i) => {
        const truncatedQuery = call.query.slice(0, 60);
        message += `  ${i + 1}. ${escapeHtml(truncatedQuery)}${call.query.length > 60 ? '...' : ''}\n`;
        message += `     Found: ${call.results_count} results\n`;
      });
      message += `\n`;
    }
    
    if (trace.verifier_decision) {
      const statusEmoji = trace.verifier_decision.status === "passed" ? "✅" : 
                         trace.verifier_decision.status === "failed" ? "❌" : "⚠️";
      message += `${statusEmoji} <b>Verifier / التحقق:</b> ${trace.verifier_decision.status}\n`;
      if (trace.verifier_decision.reason) {
        const truncatedReason = trace.verifier_decision.reason.slice(0, 100);
        message += `   ${escapeHtml(truncatedReason)}${trace.verifier_decision.reason.length > 100 ? '...' : ''}\n`;
      }
      message += `\n`;
    }
    
    if (trace.source_urls.length > 0) {
      message += `📚 <b>Sources / المصادر:</b> ${trace.source_urls.length} URLs\n`;
      trace.source_urls.slice(0, 5).forEach((url, i) => {
        const displayUrl = url.length > 50 ? url.slice(0, 47) + '...' : url;
        message += `  ${i + 1}. ${escapeHtml(displayUrl)}\n`;
      });
    }
    
    // Truncate if too long
    if (message.length > MAX_MESSAGE_LENGTH) {
      message = message.slice(0, MAX_MESSAGE_LENGTH - 50) + '\n\n... (truncated)';
    }
    
    return message;
  } catch (error) {
    console.error("[Telegram Trace] Error formatting trace message:", error);
    return `❌ Error formatting trace. Please try again later.`;
  }
}

/**
 * Escape HTML special characters for Telegram HTML parse mode
 */
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

/**
 * Get trace history for a user
 * @param userId - AI-OS user ID
 * @param limit - Maximum number of traces to return (default: 5)
 * @returns Array of AgentTrace objects
 */
export function getTraceHistory(userId: string, limit = 5): AgentTrace[] {
  return getAllTraces(userId, limit);
}
