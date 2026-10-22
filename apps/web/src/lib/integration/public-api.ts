/**
 * Public API service.
 *
 * The REST surface required by Req 4.3: create a session, fetch a task result,
 * manage the enabled Skill Packs and manage the permanent memory. The module
 * is pure: every read and write goes through the injected
 * {@link PublicApiStore} port.
 */

/**
 * The scopes a Public API credential can carry.
 *
 * A credential may only perform an operation when it carries the scope of that
 * operation. `*` grants everything; an empty scope list grants nothing, so a
 * key that was never scoped can neither read nor write.
 */
export const PUBLIC_API_SCOPES = {
  sessionsCreate: "sessions:create",
  sessionsRead: "sessions:read",
  packsRead: "packs:read",
  packsWrite: "packs:write",
  memoryRead: "memory:read",
  memoryWrite: "memory:write",
} as const;

export type PublicApiScope = (typeof PUBLIC_API_SCOPES)[keyof typeof PUBLIC_API_SCOPES];

/** The wildcard scope: grants every operation. */
export const PUBLIC_API_SCOPE_ALL = "*";

/** True when the credential carries the scope the operation requires. */
export function hasPublicApiScope(
  scopes: readonly string[] | null | undefined,
  required: PublicApiScope,
): boolean {
  if (!scopes || scopes.length === 0) {
    return false;
  }
  return scopes.includes(PUBLIC_API_SCOPE_ALL) || scopes.includes(required);
}

/** Default number of memory entries a list call returns. */
export const MEMORY_LIST_DEFAULT_LIMIT = 20;

/** Hard ceiling for a memory list call. */
export const MEMORY_LIST_MAX_LIMIT = 100;

function clampMemoryLimit(limit: number | undefined): number {
  if (typeof limit !== "number" || !Number.isFinite(limit)) {
    return MEMORY_LIST_DEFAULT_LIMIT;
  }
  return Math.min(Math.max(Math.trunc(limit), 1), MEMORY_LIST_MAX_LIMIT);
}

export interface SessionRequest {
  title: string;
  description?: string;
  steps?: unknown[];
  startupId?: string;
  conversationId?: string;
}

export interface Session {
  id: string;
  workspaceId: string;
  title: string;
  status: "active" | "completed" | "cancelled" | "failed";
  progress: number;
  createdAt: Date;
  completedAt?: Date;
}

export interface TaskResult {
  id: string;
  workspaceId: string;
  status: Session["status"];
  progress: number;
  title: string;
  description?: string;
  steps: unknown[];
  result?: unknown;
  createdAt: Date;
  completedAt?: Date;
}

export type PackOperation =
  | { kind: "enable"; packId: string }
  | { kind: "disable"; packId: string }
  | { kind: "list" };

export interface WorkspacePack {
  packId: string;
  enabled: boolean;
  name?: string;
}

export interface MemoryEntry {
  id: string;
  content: string;
  type: string;
  tags: string[];
  createdAt: Date;
}

export interface PublicApiStore {
  insertTask(input: {
    workspaceId: string;
    userId: string;
    title: string;
    description?: string;
    steps?: unknown[];
    startupId?: string;
    conversationId?: string;
  }): Promise<Session>;
  getTask(taskId: string, workspaceId: string): Promise<TaskResult | null>;
  listWorkspacePacks(workspaceId: string): Promise<WorkspacePack[]>;
  setWorkspacePackEnabled(input: {
    workspaceId: string;
    packId: string;
    enabled: boolean;
  }): Promise<void>;
  listMemory(workspaceId: string, limit: number): Promise<MemoryEntry[]>;
  insertMemory(input: {
    workspaceId: string;
    content: string;
    type: string;
    tags: string[];
  }): Promise<MemoryEntry>;
}

export interface PublicApiOptions {
  store: PublicApiStore;
  now?: () => Date;
  idFactory?: () => string;
}

export class PublicApiService {
  private readonly _store: PublicApiStore;

  constructor(options: PublicApiOptions) {
    this._store = options.store;
  }

  async createSession(
    workspaceId: string,
    userId: string,
    request: SessionRequest
  ): Promise<Session> {
    if (!request || typeof request.title !== "string" || request.title.trim() === "") {
      throw new PublicApiError(400, "title is required");
    }
    return this._store.insertTask({
      workspaceId,
      userId,
      title: request.title.trim(),
      description: request.description,
      steps: request.steps,
      startupId: request.startupId,
      conversationId: request.conversationId,
    });
  }

  async getTaskResult(
    workspaceId: string,
    sessionId: string,
    taskId: string
  ): Promise<TaskResult | null> {
    if (sessionId && taskId && sessionId !== taskId) {
      // The session id is the task id; a mismatch means the caller mixed two
      // resources, which must not leak a result.
      return null;
    }
    return this._store.getTask(taskId, workspaceId);
  }

  async managePacks(
    workspaceId: string,
    operation: PackOperation
  ): Promise<WorkspacePack[]> {
    if (operation.kind === "list") {
      return this._store.listWorkspacePacks(workspaceId);
    }
    await this._store.setWorkspacePackEnabled({
      workspaceId,
      packId: operation.packId,
      enabled: operation.kind === "enable",
    });
    return this._store.listWorkspacePacks(workspaceId);
  }

  async manageMemory(
    workspaceId: string,
    operation:
      | { kind: "list"; limit?: number }
      | { kind: "add"; content: string; type?: string; tags?: string[] }
  ): Promise<MemoryEntry[]> {
    if (operation.kind === "list") {
      return this._store.listMemory(workspaceId, clampMemoryLimit(operation.limit));
    }
    if (typeof operation.content !== "string" || operation.content.trim() === "") {
      throw new PublicApiError(400, "content is required");
    }
    await this._store.insertMemory({
      workspaceId,
      content: operation.content,
      type: operation.type ?? "context",
      tags: operation.tags ?? [],
    });
    return this._store.listMemory(workspaceId, MEMORY_LIST_DEFAULT_LIMIT);
  }
}

export class PublicApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "PublicApiError";
    this.status = status;
  }
}
