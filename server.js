import Fastify, { LogController } from "fastify";
import rateLimit from "@fastify/rate-limit";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { Roster, check } from "./roster.js";

export async function createApp(file, token, logging = false) {
  if (!/^[a-zA-Z0-9_-]{32,128}$/.test(token))
    throw Error("Use a random URL-safe APP_TOKEN (32 to 128 characters).");
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const roster = new Roster(file);
  const app = Fastify({
    bodyLimit: 8192,
    logger: logging,
    logController: new LogController({ disableRequestLogging: true }),
  });
  app.addHook("onClose", async () => roster.db.close());
  app.addHook("onSend", async (req, reply, payload) => {
    reply.headers({
      "Content-Security-Policy":
        "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
      "X-Frame-Options": "DENY",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    });
    return payload;
  });
  app.addHook("onResponse", async (req, reply) => {
    req.log.info({ method: req.method, status: reply.statusCode }, "response");
  });
  app.setErrorHandler((error, req, reply) => {
    const code =
      error.statusCode >= 400 && error.statusCode < 500
        ? error.statusCode
        : 500;
    if (code === 500) req.log.error({ type: error.name }, "server error");
    const fallback = {
      429: "Wait a minute and retry.",
      413: "Shift exceeds 8 KiB.",
      500: "Storage unavailable. Check the local server.",
    };
    reply
      .code(code)
      .send({
        error:
          error.publicMessage ||
          fallback[code] ||
          "Check your request and try again.",
      });
  });
  app.setNotFoundHandler((req, reply) =>
    reply.code(404).send({ error: "Unknown route." }),
  );
  await app.register(rateLimit, { max: 180, timeWindow: 60000 });
  const expected = Buffer.from("Bearer " + token);
  app.addHook("onRequest", async (req) => {
    check(
      /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host || ""),
      "Use the local link.",
    );
    if (
      !["/", "/style.css", "/app.js", "/health"].includes(req.url.split("?")[0])
    ) {
      const actual = Buffer.from(req.headers.authorization || "");
      check(
        actual.length === expected.length && timingSafeEqual(actual, expected),
        "Reopen the private link from your terminal.",
        401,
      );
    }
  });
  for (const [path, file, type] of [
    ["/", "index.html", "text/html"],
    ["/style.css", "style.css", "text/css"],
    ["/app.js", "app.js", "text/javascript"],
  ]) {
    const bytes = readFileSync(new URL("./public/" + file, import.meta.url));
    app.get(path, async (req, reply) =>
      reply.type(type + "; charset=utf-8").send(bytes),
    );
  }
  app.get("/health", async () => {
    roster.db.prepare("SELECT id FROM shifts LIMIT 1").get();
    return { ok: true };
  });
  const shiftId = (req) => {
    const n = Number(req.params.id);
    check(Number.isSafeInteger(n) && n > 0, "Invalid shift ID.");
    return n;
  };
  app.get("/api/shifts", async (req) => roster.list(req.query.day));
  app.post("/api/shifts", async (req) => roster.save(req.body));
  app.put("/api/shifts/:id", async (req) =>
    roster.save(req.body, shiftId(req)),
  );
  app.delete("/api/shifts/:id", async (req) => roster.remove(shiftId(req)));
  app.post("/api/sample", async (req) => roster.sample(req.body?.day));
  return app;
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  process.umask(0o077);
  const token = process.env.APP_TOKEN || randomBytes(32).toString("base64url");
  const port = Number(process.env.PORT || 8712);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw Error("Invalid PORT");
  const app = await createApp(
    process.env.DB_PATH || "data/crew.sqlite",
    token,
    true,
  );
  await app.listen({ host: "127.0.0.1", port });
  console.log("Private link: http://127.0.0.1:" + port + "/#" + token);
  for (const signal of ["SIGINT", "SIGTERM"])
    process.once(signal, () => app.close());
}
