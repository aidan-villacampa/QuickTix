import { readFile } from "node:fs/promises";
import { createServer } from "node:http";

import { createQuickTixMemoryAdapter } from "quicktix/adapters/memory";
import {
  createQuickTixNodeHttpHandler,
  createQuickTixServer,
} from "quicktix/server";

const HOST = "127.0.0.1";
const PORT = Number(process.env.PORT ?? 4180);
const SESSION_COOKIE = "demo_user";

// Stands in for the user table and login of a real app. Not secure.
const DEMO_USERS = new Map([
  ["alice", { userId: "alice", role: "user" }],
  ["sam", { userId: "sam", role: "support" }],
]);

const PAGE_FILE = new URL("./index.html", import.meta.url);
const LIBRARY_DIRECTORY = new URL("../../dist/", import.meta.url);
const LIBRARY_FILE_PATTERN = /^\/quicktix\/([\w-]+\.js)$/;

const quickTixServer = createQuickTixServer({
  storage: createQuickTixMemoryAdapter(),
  resolveCaller: (request) => findUser(request.headers.get("cookie")),
});
const handleQuickTixRequest = createQuickTixNodeHttpHandler(quickTixServer);

quickTixServer.quickTixOn("ticketCreated", ({ ticket }) => {
  console.log(`Ticket created: ${ticket.title}`);
});
quickTixServer.quickTixOn("ticketRecurred", ({ ticket }) => {
  console.log(`Seen ${ticket.occurrenceCount} times: ${ticket.title}`);
});

createServer((request, response) => {
  route(request, response).catch(async (error) => {
    const user = findUser(request.headers.cookie);
    await quickTixServer.quickTixCaptureServerError(error, {
      userId: user?.userId,
      environment: { route: request.url ?? "" },
    });
    send(response, 500, "text/plain", "Something went wrong");
  });
}).listen(PORT, HOST, () => {
  console.log(`QuickTix example: http://${HOST}:${PORT}`);
});

async function route(request, response) {
  const { pathname } = new URL(request.url ?? "/", `http://${HOST}`);
  if (pathname.startsWith("/api/quicktix/")) {
    return handleQuickTixRequest(request, response);
  }
  if (pathname === "/") {
    return send(response, 200, "text/html", await readFile(PAGE_FILE));
  }
  if (pathname.startsWith("/demo/")) {
    return routeDemoAction(request, response, pathname);
  }
  const libraryFile = LIBRARY_FILE_PATTERN.exec(pathname)?.[1];
  if (libraryFile) {
    const source = await readFile(new URL(libraryFile, LIBRARY_DIRECTORY));
    return send(response, 200, "text/javascript", source);
  }
  return send(response, 404, "text/plain", "Not found");
}

function routeDemoAction(request, response, pathname) {
  if (pathname === "/demo/server-error") {
    throw new Error("The demo route failed on purpose");
  }
  if (pathname === "/demo/session") {
    const userId = findUser(request.headers.cookie)?.userId ?? null;
    return sendJson(response, { userId });
  }
  if (request.method !== "POST") {
    return send(response, 405, "text/plain", "Use POST");
  }
  if (pathname === "/demo/logout") {
    return setSession(response, "", "; Max-Age=0");
  }
  return logIn(response, pathname.replace("/demo/login/", ""));
}

function logIn(response, userId) {
  if (DEMO_USERS.has(userId)) return setSession(response, userId);
  return send(response, 404, "text/plain", "Unknown demo user");
}

function setSession(response, userId, suffix = "") {
  response.setHeader(
    "set-cookie",
    `${SESSION_COOKIE}=${userId}; Path=/; HttpOnly; SameSite=Lax${suffix}`,
  );
  return sendJson(response, { userId });
}

function findUser(cookieHeader) {
  const cookies = (cookieHeader ?? "").split(";").map((item) => item.trim());
  const session = cookies.find((item) => item.startsWith(`${SESSION_COOKIE}=`));
  return DEMO_USERS.get(session?.slice(SESSION_COOKIE.length + 1)) ?? null;
}

function sendJson(response, payload) {
  return send(response, 200, "application/json", JSON.stringify(payload));
}

function send(response, status, contentType, body) {
  response.writeHead(status, {
    "content-type": `${contentType}; charset=utf-8`,
  });
  response.end(body);
}
