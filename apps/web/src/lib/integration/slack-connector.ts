/**
 * Slack connector.
 *
 * Two responsibilities (Req 4.5):
 *  - push HERMAS notifications into a Slack channel;
 *  - accept simple slash commands coming from a Slack workspace.
 *
 * The module is pure: every network call goes through the injected
 * {@link SlackTransport} port so it can be unit tested without a network.
 */

export type SlackCommandName =
  | "help"
  | "status"
  | "skills"
  | "ask"
  | "unknown";

export interface SlackMessage {
  channel: string;
  text: string;
  blocks?: unknown[];
  threadTs?: string;
}

export interface SlackTransport {
  postMessage(message: SlackMessage): Promise<{ ok: boolean; ts?: string }>;
}

export interface SlashCommand {
  /** Raw command text, e.g. "/ask what is our runway". */
  text: string;
  channel: string;
  userId: string;
  workspaceId: string;
}

export interface SlashCommandResult {
  command: SlackCommandName;
  response: string;
  /** True when the command must be forwarded to HERMAS. */
  delegates: boolean;
}

export interface SlackNotifier {
  notify(input: {
    workspaceId: string;
    channel: string;
    title: string;
    body: string;
    severity?: "info" | "warning" | "critical";
  }): Promise<void>;
}

export interface SlackConnectorOptions {
  transport: SlackTransport;
  /** Resolves the Slack channel configured for a workspace. */
  resolveChannel?: (workspaceId: string) => Promise<string | null>;
  /** Hook that runs the assistant for `/ask` commands. */
  ask?: (input: {
    workspaceId: string;
    userId: string;
    question: string;
  }) => Promise<string>;
  /** Lists the packs enabled for a workspace. */
  listSkills?: (workspaceId: string) => Promise<string[]>;
  /** Reports the platform status for a workspace. */
  status?: (workspaceId: string) => Promise<{ healthy: boolean; detail: string }>;
}

export const SLACK_SEVERITY_ORDER = ["info", "warning", "critical"] as const;

/** Parses "/ask what is our runway" into the command name and its argument. */
export function parseSlashCommand(text: string): {
  command: SlackCommandName;
  argument: string;
} {
  const trimmed = text.trim();
  const withoutSlash = trimmed.startsWith("/") ? trimmed.slice(1) : trimmed;
  const [head, ...rest] = withoutSlash.split(/\s+/);
  const name = (head ?? "").toLowerCase();
  const argument = rest.join(" ").trim();

  if (name === "help" || name === "status" || name === "skills" || name === "ask") {
    return { command: name, argument };
  }
  return { command: "unknown", argument: trimmed };
}

export class SlackConnector implements SlackNotifier {
  private readonly _options: SlackConnectorOptions;

  constructor(options: SlackConnectorOptions) {
    this._options = options;
  }

  async notify(input: {
    workspaceId: string;
    channel: string;
    title: string;
    body: string;
    severity?: "info" | "warning" | "critical";
  }): Promise<void> {
    const severity = input.severity ?? "info";
    const channel =
      input.channel ||
      (this._options.resolveChannel
        ? ((await this._options.resolveChannel(input.workspaceId)) ?? "")
        : "");

    if (!channel) {
      return;
    }

    await this._options.transport.postMessage({
      channel,
      text: `${input.title}\n${input.body}`,
      blocks: [
        { type: "section", text: { type: "mrkdwn", text: `*${input.title}*` } },
        {
          type: "section",
          text: { type: "mrkdwn", text: input.body },
        },
      ],
    });

    void severity;
  }

  async handleCommand(command: SlashCommand): Promise<SlashCommandResult> {
    const parsed = parseSlashCommand(command.text);

    switch (parsed.command) {
      case "help":
        return {
          command: "help",
          delegates: false,
          response: [
            "/help - list the available commands",
            "/status - show the platform status",
            "/skills - list the enabled Skill Packs",
            "/ask <question> - ask HERMAS a question",
          ].join("\n"),
        };
      case "status": {
        const status = this._options.status
          ? await this._options.status(command.workspaceId)
          : null;
        return {
          command: "status",
          delegates: false,
          response: status
            ? `Status: ${status.healthy ? "healthy" : "degraded"} - ${status.detail}`
            : "Status: unknown",
        };
      }
      case "skills": {
        const skills = this._options.listSkills
          ? await this._options.listSkills(command.workspaceId)
          : [];
        return {
          command: "skills",
          delegates: false,
          response:
            skills.length > 0
              ? `Enabled packs: ${skills.join(", ")}`
              : "No Skill Pack is enabled for this workspace.",
        };
      }
      case "ask": {
        if (!parsed.argument) {
          return {
            command: "ask",
            delegates: false,
            response: "Usage: /ask <question>",
          };
        }
        const answer = this._options.ask
          ? await this._options.ask({
              workspaceId: command.workspaceId,
              userId: command.userId,
              question: parsed.argument,
            })
          : "HERMAS is not available.";
        return { command: "ask", delegates: true, response: answer };
      }
      default:
        return {
          command: "unknown",
          delegates: false,
          response: "Unknown command. Try /help.",
        };
    }
  }
}
