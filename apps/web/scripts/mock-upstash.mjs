import { createServer } from "node:http";

const port = Number(process.env.MOCK_UPSTASH_PORT ?? 8787);
const token = process.env.UPSTASH_REDIS_REST_TOKEN;

if (!token) {
  throw new Error("UPSTASH_REDIS_REST_TOKEN is required for the CI mock.");
}

const server = createServer(async (request, response) => {
  if (request.method === "GET" && request.url === "/health") {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ status: "ok" }));
    return;
  }

  if (request.method !== "POST" || request.url !== "/") {
    response.writeHead(404);
    response.end();
    return;
  }

  if (request.headers.authorization !== `Bearer ${token}`) {
    response.writeHead(401);
    response.end();
    return;
  }

  let body = "";
  for await (const chunk of request) body += chunk;

  let command;
  try {
    command = JSON.parse(body);
  } catch {
    response.writeHead(400);
    response.end();
    return;
  }

  if (!Array.isArray(command) || command[0] !== "EVAL") {
    response.writeHead(400);
    response.end(JSON.stringify({ error: "CI mock accepts only the rate-limit EVAL command." }));
    return;
  }

  // CI verifies route behavior with every rate-limit check admitted.
  // The atomic limiter itself is exercised by the dedicated Vitest suite.
  response.writeHead(200, { "content-type": "application/json" });
  response.end(JSON.stringify({ result: [0, 0] }));
});

server.listen(port, "127.0.0.1");
