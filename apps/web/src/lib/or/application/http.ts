import { z } from "zod";
import {
  allowed,
  boundedJson,
  commands,
  OrError,
  type Command,
} from "./protocol";
import type { Scope } from "./service";
export { allowed };

type Session = (
  workspace: string,
) => Promise<{ actor: string; role: string | null } | null>;

export function createWorkspaceHandler<T>(
  session: Session,
  parseAndAuthorize: (role: string, input: unknown) => T,
  execute: (scope: Scope, command: T) => Promise<unknown>,
) {
  return async (request: Request, workspace: string) => {
    const json = (body: unknown, status: number) =>
      Response.json(body, {
        status,
        headers: { "Cache-Control": "private, no-store" },
      });
    try {
      if (!z.uuid().safeParse(workspace).success)
        throw new OrError(400, "INVALID_WORKSPACE");
      const caller = await session(workspace);
      if (!caller) throw new OrError(401, "UNAUTHENTICATED");
      if (!caller.role) throw new OrError(403, "NOT_AUTHORIZED");
      let input: unknown;
      try {
        input = await boundedJson(request.body);
      } catch (error) {
        throw error instanceof OrError
          ? error
          : new OrError(400, "INVALID_JSON");
      }
      const command = parseAndAuthorize(caller.role, input);
      return json(
        await execute(
          { workspace, actor: caller.actor, role: caller.role },
          command,
        ),
        200,
      );
    } catch (error) {
      return error instanceof OrError
        ? json({ error: error.code }, error.status)
        : json({ error: "SERVICE_UNAVAILABLE" }, 503);
    }
  };
}

export function createHandler(
  session: Session,
  execute: (scope: Scope, command: Command) => Promise<unknown>,
) {
  return createWorkspaceHandler(
    session,
    (role, input) => {
      const parsed = commands.safeParse(input);
      if (!parsed.success) throw new OrError(400, "INVALID_COMMAND");
      if (!allowed(role, parsed.data.action))
        throw new OrError(403, "NOT_AUTHORIZED");
      return parsed.data;
    },
    execute,
  );
}
