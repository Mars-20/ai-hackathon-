/**
 * MCP server.
 *
 * Exposes the platform tools as documented MCP tools (Req 4.6). Every tool
 * declares the workspace action it needs, and the server denies the call when
 * the caller lacks that action - deny by default.
 */

export type JsonSchema = Record<string, unknown>;

export interface MCPToolDefinition {
  name: string;
  description: string;
  inputSchema: JsonSchema;
  /** Workspace action required to run the tool. */
  requiredAction: string;
  handler: (args: Record<string, unknown>) => Promise<unknown>;
}

export interface MCPContext {
  workspaceId: string;
  userId: string;
  scopes?: string[];
}

export interface MCPPermissionChecker {
  /** Returns true when the caller may run the action. */
  can(context: MCPContext, action: string): Promise<boolean>;
}

export interface MCPToolListing {
  tools: Array<{
    name: string;
    description: string;
    inputSchema: JsonSchema;
  }>;
}

export interface MCPCallResult {
  content: Array<{ type: "text"; text: string }>;
  isError: boolean;
}

export interface MCPServerOptions {
  tools: MCPToolDefinition[];
  /**
   * The checker that decides whether a caller may run a tool.
   *
   * When it is missing the server denies every call: a tool server without a
   * permission source must not fall open.
   */
  permissions?: MCPPermissionChecker;
}

/** True when the scope list grants the action. */
function hasMcpScope(scopes: readonly string[], action: string): boolean {
  return scopes.includes("*") || scopes.includes(action);
}

export class MCPServer {
  private readonly _tools: Map<string, MCPToolDefinition>;
  private readonly _permissions: MCPPermissionChecker | undefined;

  constructor(options: MCPServerOptions) {
    this._tools = new Map(options.tools.map((tool) => [tool.name, tool]));
    this._permissions = options.permissions;
  }

  listTools(): MCPToolListing {
    return {
      tools: [...this._tools.values()].map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
      })),
    };
  }

  async callTool(
    name: string,
    args: Record<string, unknown>,
    context: MCPContext
  ): Promise<MCPCallResult> {
    const tool = this._tools.get(name);
    if (!tool) {
      return {
        content: [{ type: "text", text: `Unknown tool: ${name}` }],
        isError: true,
      };
    }

    if (!this._permissions) {
      // Deny by default: without a permission source nothing may run.
      return {
        content: [
          {
            type: "text",
            text: `Permission denied: ${tool.requiredAction} is required.`,
          },
        ],
        isError: true,
      };
    }

    if (context.scopes && !hasMcpScope(context.scopes, tool.requiredAction)) {
      return {
        content: [
          {
            type: "text",
            text: `Permission denied: ${tool.requiredAction} is required.`,
          },
        ],
        isError: true,
      };
    }

    const allowed = await this._permissions.can(context, tool.requiredAction);
    if (!allowed) {
      return {
        content: [
          {
            type: "text",
            text: `Permission denied: ${tool.requiredAction} is required.`,
          },
        ],
        isError: true,
      };
    }

    try {
      const result = await tool.handler(args);
      return {
        content: [{ type: "text", text: JSON.stringify(result ?? null) }],
        isError: false,
      };
    } catch (error) {
      // The caller must not learn why the tool failed: the message can carry
      // row details or provider responses.
      console.error("[mcp] tool execution failed", {
        tool: name,
        action: tool.requiredAction,
        error: error instanceof Error ? error.message : String(error),
      });
      return {
        content: [{ type: "text", text: "Tool execution failed" }],
        isError: true,
      };
    }
  }
}
