import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { FastifyAdapter, NestFastifyApplication } from "@nestjs/platform-fastify";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module.js";
import { DomainExceptionFilter } from "./platform/http/domain-exception.filter.js";

// tsx does not auto-load .env; walk up to repo root and load it once.
const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
try {
  for (const line of readFileSync(join(root, ".env"), "utf8").split("\n")) {
    const m = line.match(/^([A-Z_]+)=(.*)$/);
    if (m?.[1] && m[2] !== undefined && !process.env[m[1]]) process.env[m[1]] = m[2].trim();
  }
} catch {}

// SR-06 login brute-force lockout: 5 failures / 15 min per email+IP (in-memory, single node).
const loginFailures = new Map<string, { count: number; resetAt: number }>();
const LOGIN_MAX = 5;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;

function loginKey(ip: string | undefined, body: unknown): string {
  const email = typeof (body as { email?: unknown } | undefined)?.email === "string"
    ? (body as { email: string }).email.toLowerCase()
    : "";
  return `${ip ?? ""}:${email}`;
}

// SR-13: refuse to start with a weak or placeholder signing key in production.
const WEAK_JWT_SECRETS = new Set(["change-me-in-production", "ci-only-secret-not-used-in-prod"]);
function assertJwtSecret(): void {
  const secret = process.env.JWT_SECRET ?? "";
  if (process.env.NODE_ENV === "production" && (secret.length < 32 || WEAK_JWT_SECRETS.has(secret))) {
    throw new Error("JWT_SECRET must be a random value of at least 32 characters in production");
  }
}

async function bootstrap() {
  assertJwtSecret();
  const app = await NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter());
  app.setGlobalPrefix("api/v1");
  app.useGlobalFilters(new DomainExceptionFilter());

  const fastify = app.getHttpAdapter().getInstance();
  // Request id: an inbound x-request-id is honored only if it is a well-formed
  // UUID (audit_logs.request_id is UUID); otherwise mint one per request.
  fastify.addHook("onRequest", async (req) => {
    const inbound = req.headers["x-request-id"];
    const val = typeof inbound === "string" ? inbound : undefined;
    req.id =
      val && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val)
        ? val
        : randomUUID();
  });
  // SR-06: reject login attempts past 5 failures / 15 min per email+IP.
  fastify.addHook("preHandler", async (req, reply) => {
    const url = req.raw.url ?? "";
    if (req.method === "POST" && url.startsWith("/api/v1/auth/login")) {
      const key = loginKey(req.ip, req.body);
      const now = Date.now();
      const entry = loginFailures.get(key);
      if (entry && entry.resetAt > now && entry.count >= 5) {
        reply.status(429).send({
          error: { code: "RATE_LIMITED", message: "Хэт олон оролдлого. 15 минутын дараа дахин оролдоно уу.", details: {}, request_id: "" },
        });
        return reply;
      }
    }
  });
  fastify.addHook("onSend", async (req, reply) => {
    const url = req.raw.url ?? "";
    if (req.method === "POST" && url.startsWith("/api/v1/auth/login")) {
      const key = loginKey(req.ip, req.body);
      const now = Date.now();
      if (reply.statusCode === 401) {
        const entry = loginFailures.get(key);
        if (!entry || entry.resetAt <= now) {
          loginFailures.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
        } else {
          entry.count += 1;
        }
      } else if (reply.statusCode >= 200 && reply.statusCode < 300) {
        // Successful login clears the failure count so a legit user is never locked out.
        loginFailures.delete(key);
      }
      if (loginFailures.size > 10_000) {
        for (const [k, v] of loginFailures) {
          if (v.resetAt <= now) loginFailures.delete(k);
        }
      }
    }
  });

  // SR-13 security headers on every response.
  app.use((req: unknown, res: { setHeader(k: string, v: string): void }, next: () => void) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Strict-Transport-Security", "max-age=63072000; includeSubDomains");
    next();
  });

  await app.listen(process.env.APP_PORT ?? 3000, "0.0.0.0");
}

void bootstrap();
