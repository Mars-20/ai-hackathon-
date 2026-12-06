import { createServer } from "node:http";

const founder = {
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  aud: "authenticated",
  role: "authenticated",
  email: "founder@example.test",
  email_confirmed_at: "2026-01-01T00:00:00.000Z",
  app_metadata: { provider: "email", providers: ["email"] },
  user_metadata: { full_name: "Test Founder" },
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: "2026-01-01T00:00:00.000Z",
};
const platformAdmin = { ...founder, id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", email: "platform@example.test", user_metadata: { full_name: "Test Platform Admin" } };

const server = createServer(async (request, response) => {
  response.setHeader("Access-Control-Allow-Origin", "*");
  response.setHeader("Access-Control-Allow-Headers", "apikey, authorization, content-type, x-client-info, x-supabase-api-version, prefer, accept, accept-profile, content-profile");
  response.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
  response.setHeader("Access-Control-Expose-Headers", "content-range, x-total-count");
  if (request.method === "OPTIONS") return response.writeHead(204).end();

  const url = new URL(request.url ?? "/", "http://127.0.0.1:54321");
  const bearer = request.headers.authorization?.replace(/^Bearer\s+/i, "") ?? "";
  const json = (status, body) => {
    response.writeHead(status, { "Content-Type": "application/json" });
    response.end(JSON.stringify(body));
  };

  if (url.pathname === "/auth/v1/token" && request.method === "POST") {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const credentials = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    const isAdmin = credentials.email === platformAdmin.email;
    const sessionUser = isAdmin ? platformAdmin : founder;
    return json(200, {
      access_token: isAdmin ? "test-platform-access" : "test-founder-access",
      token_type: "bearer",
      expires_in: 3600,
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      refresh_token: isAdmin ? "test-platform-refresh" : "test-founder-refresh",
      user: sessionUser,
    });
  }
  if (url.pathname === "/auth/v1/user") {
    if (bearer.startsWith("test-platform-")) return json(200, platformAdmin);
    if (!bearer.startsWith("test-founder-")) return json(401, { message: "Invalid isolated test session", code: "UNAUTHORIZED" });
    return json(200, founder);
  }
  if (url.pathname === "/auth/v1/logout") return response.writeHead(204).end();
  if (url.pathname === "/rest/v1/profiles") {
    if (request.method === "GET") return json(200, { locale: "en" });
    return response.writeHead(204).end();
  }
  if (url.pathname === "/rest/v1/rpc/is_platform_admin") return json(200, bearer.startsWith("test-platform-"));
  if (url.pathname.startsWith("/rest/v1/")) {
    response.setHeader("Content-Range", "*/0");
    return json(200, []);
  }
  return json(404, { message: "Not found in isolated test auth service" });
});

await new Promise((resolve, reject) => {
  server.once("error", reject);
  server.listen(54321, "127.0.0.1", resolve);
});

export default async function globalSetup() {
  return async () => await new Promise((resolve) => server.close(resolve));
}