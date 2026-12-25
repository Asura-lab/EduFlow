import "reflect-metadata";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { FastifyAdapter } from "@nestjs/platform-fastify";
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

async function bootstrap() {
  const app = await NestFactory.create(AppModule, new FastifyAdapter());
  app.setGlobalPrefix("api/v1");
  app.useGlobalFilters(new DomainExceptionFilter());
  await app.listen(process.env.APP_PORT ?? 3000, "0.0.0.0");
}

void bootstrap();
