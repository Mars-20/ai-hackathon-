import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import {
  REQUIRED_TLS_VERSION,
  WEBHOOK_MAX_RETRIES,
  WEBHOOK_RETRY_DELAYS_MS,
  computeHmacSignature,
  isTls13Endpoint,
  signaturesMatch,
} from "@/lib/integration/webhook-engine";
import {
  createSha256ApiKeyVerifier,
  hashRequestBody,
} from "@/lib/integration/api-auth-middleware";

/**
 * Phase 6 checkpoint (task 6.9).
 *
 * Static checks only: the server adapters live behind `import "server-only"`
 * and cannot be imported from a test, so the database and route guarantees are
 * asserted by reading the migration and route sources.
 */

const WEB_ROOT = resolve(process.cwd());
const REPO_ROOT = resolve(process.cwd(), "..", "..");

const readRepoFile = (relative: string): string =>
  readFileSync(join(REPO_ROOT, relative), "utf8");

describe("Phase 6 - public API surface", () => {
  const openapi = JSON.parse(
    readFileSync(
      join(WEB_ROOT, "src", "app", "api", "public", "openapi.json"),
      "utf8"
    )
  ) as {
    openapi: string;
    security: unknown[];
    paths: Record<string, Record<string, { responses: Record<string, unknown> }>>;
    components: {
      securitySchemes: Record<string, unknown>;
      schemas: Record<string, unknown>;
    };
  };

  it("declares an OpenAPI 3.0 document", () => {
    expect(openapi.openapi).toMatch(/^3\.0\./);
  });

  it("documents the four public endpoint groups", () => {
    expect(Object.keys(openapi.paths).sort()).toEqual([
      "/memory",
      "/packs",
      "/sessions",
      "/tasks/{taskId}",
    ]);
  });

  it("declares both supported authentication schemes", () => {
    expect(openapi.components.securitySchemes.apiKey).toBeDefined();
    expect(openapi.components.securitySchemes.oauth2).toBeDefined();
    expect(openapi.security.length).toBe(2);
  });

  it("requires authentication and documents the rate limit on every operation", () => {
    for (const [path, operations] of Object.entries(openapi.paths)) {
      for (const [method, operation] of Object.entries(operations)) {
        expect(operation.responses["401"], `${method} ${path} 401`).toBeDefined();
        expect(operation.responses["429"], `${method} ${path} 429`).toBeDefined();
      }
    }
  });

  it("documents that a credential must be bound to a workspace member", () => {
    const session = openapi.paths["/sessions"].post;
    expect(session.responses["403"]).toBeDefined();
  });

  it("resolves the owning workspace member for machine callers", () => {
    const adapter = readFileSync(
      join(WEB_ROOT, "src", "lib", "integration", "integration-server.ts"),
      "utf8"
    );
    expect(adapter).toContain("created_by");
    expect(adapter).toContain("createdBy");

    const middleware = readFileSync(
      join(WEB_ROOT, "src", "lib", "integration", "api-auth-middleware.ts"),
      "utf8"
    );
    expect(middleware).toContain("ownerUserId");
  });

  it("exposes the expected route handlers", () => {
    const routes: Array<{ file: string; methods: string[] }> = [
      { file: "src/app/api/public/sessions/route.ts", methods: ["POST"] },
      { file: "src/app/api/public/tasks/[taskId]/route.ts", methods: ["GET"] },
      { file: "src/app/api/public/packs/route.ts", methods: ["GET", "POST"] },
      { file: "src/app/api/public/memory/route.ts", methods: ["GET", "POST"] },
      { file: "src/app/api/public/openapi/route.ts", methods: ["GET"] },
    ];

    for (const route of routes) {
      const path = join(WEB_ROOT, ...route.file.split("/"));
      expect(existsSync(path), route.file).toBe(true);
      const source = readFileSync(path, "utf8");
      for (const method of route.methods) {
        expect(source, `${route.file} ${method}`).toContain(
          `export async function ${method}`
        );
      }
    }
  });

  it("routes every public request through the auth middleware", () => {
    const helper = readFileSync(
      join(WEB_ROOT, "src", "app", "api", "public", "_public-api.ts"),
      "utf8"
    );
    expect(helper).toContain("withApiAuth");
    expect(helper).toContain("createSha256ApiKeyVerifier");
  });
});

describe("Phase 6 - webhook cryptography and transport", () => {
  it("signs deterministically and rejects a different signature", () => {
    const first = computeHmacSignature("s3cret", '{"a":1}', 1700000000);
    const second = computeHmacSignature("s3cret", '{"a":1}', 1700000000);
    expect(first).toBe(second);
    expect(first).toMatch(/^[0-9a-f]{64}$/);

    expect(signaturesMatch(first, second)).toBe(true);
    expect(signaturesMatch(first, computeHmacSignature("s3cret", '{"a":1}', 1700000001))).toBe(
      false
    );
    expect(signaturesMatch(first, "short")).toBe(false);
  });

  it("only accepts TLS 1.3 endpoints on the default port", () => {
    expect(REQUIRED_TLS_VERSION).toBe("TLSv1.3");
    expect(isTls13Endpoint("https://example.com/hooks")).toBe(true);
    expect(isTls13Endpoint("http://example.com/hooks")).toBe(false);
    expect(isTls13Endpoint("https://example.com:8443/hooks")).toBe(false);
    expect(isTls13Endpoint("not-a-url")).toBe(false);
  });

  it("keeps the documented retry ladder", () => {
    expect([...WEBHOOK_RETRY_DELAYS_MS]).toEqual([
      1000, 2000, 4000, 8000, 16000,
    ]);
    expect(WEBHOOK_MAX_RETRIES).toBe(5);
  });
});

describe("Phase 6 - API key verification", () => {
  it("verifies a key against its stored hash", async () => {
    const verifier = createSha256ApiKeyVerifier();
    const storedHash = hashRequestBody("ak_live_secret");

    await expect(verifier.verify("ak_live_secret", storedHash)).resolves.toBe(true);
    await expect(verifier.verify("ak_live_other", storedHash)).resolves.toBe(false);
    await expect(verifier.verify("ak_live_secret", "not-a-hash")).resolves.toBe(
      false
    );
  });

  it("compares the hashes in constant time", async () => {
    const verifier = createSha256ApiKeyVerifier();
    const storedHash = hashRequestBody("ak_live_secret");

    // A stored value of another length must not throw, it must simply fail.
    await expect(verifier.verify("ak_live_secret", "")).resolves.toBe(false);
    await expect(
      verifier.verify("ak_live_secret", `${storedHash}00`)
    ).resolves.toBe(false);

    const source = readFileSync(
      join(WEB_ROOT, "src", "lib", "integration", "api-auth-middleware.ts"),
      "utf8"
    );
    expect(source).toContain("timingSafeEqual");
  });
});

describe("Phase 6 - persistence guarantees", () => {
  const oauthMigration = readRepoFile(
    "supabase/migrations/20261019000000_public_api_oauth_clients.sql"
  );
  const integrationsMigration = readRepoFile(
    "supabase/migrations/20261015000001_integrations_improvement.sql"
  );

  it("stores OAuth clients with hashed tokens and row level security", () => {
    expect(oauthMigration).toContain("create table if not exists public.oauth_clients");
    expect(oauthMigration).toContain("access_token_hash text not null unique");
    expect(oauthMigration).toContain("client_secret_hash text not null");
    expect(oauthMigration).toContain(
      "alter table public.oauth_clients enable row level security"
    );
    expect(oauthMigration).toContain("public.workspace_members");
  });

  it("scopes every OAuth client policy to the caller's workspace", () => {
    const policies = oauthMigration.match(
      /create policy oauth_clients_\w+ on public\.oauth_clients/g
    );
    expect(policies ?? []).toHaveLength(4);
    for (const kind of ["select", "insert", "update", "delete"]) {
      expect(oauthMigration).toContain(`for ${kind} to authenticated`);
    }
  });

  it("keeps the webhook, api key and access log tables row level secured", () => {
    for (const table of [
      "webhook_subscriptions",
      "webhook_deliveries",
      "api_keys",
      "api_access_log",
    ]) {
      expect(integrationsMigration).toContain(
        `create table if not exists ${table}`
      );
      expect(integrationsMigration).toContain(
        `alter table ${table} enable row level security`
      );
    }
  });

  it("never stores a clear text request body in the access log", () => {
    expect(integrationsMigration).toContain("request_body_hash");
    expect(integrationsMigration).not.toContain("request_body jsonb");
  });

  it("stores the webhook signing secret hashed", () => {
    expect(integrationsMigration).toContain("secret_hash");
    expect(integrationsMigration).not.toContain("signing_secret text");
  });
});
