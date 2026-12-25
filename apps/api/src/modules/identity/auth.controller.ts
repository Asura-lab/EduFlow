import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res, UseGuards } from "@nestjs/common";
import type { FastifyReply } from "fastify";
import { z } from "zod";
import { DomainError } from "@eduflow/shared";
import { AuthService } from "./auth.service.js";
import { JwtGuard, AuthenticatedRequest } from "./jwt.guard.js";

const loginSchema = z.object({
  email: z.string().email().max(255),
  password: z.string().min(8).max(128),
});

const refreshSchema = z.object({ refreshToken: z.string().min(32).max(256).optional() });

const acceptInviteSchema = z.object({
  token: z.string().min(32).max(256),
  password: z.string().min(8).max(128),
});

// Refresh token travels in an HttpOnly cookie; body fallback only for non-browser clients
function readRefreshCookie(req: AuthenticatedRequest): string | null {
  const cookies = (req.headers as Record<string, string | undefined>).cookie;
  if (!cookies) return null;
  const match = /(?:^|;\s*)refresh_token=([^;]+)/.exec(cookies);
  return match?.[1] ? decodeURIComponent(match[1]) : null;
}

const REFRESH_COOKIE = (token: string) =>
  `refresh_token=${encodeURIComponent(token)}; Path=/auth; HttpOnly; Secure; SameSite=Lax; Max-Age=${30 * 24 * 60 * 60}`;

const CLEAR_REFRESH_COOKIE = "refresh_token=; Path=/auth; HttpOnly; Secure; SameSite=Lax; Max-Age=0";

@Controller("auth")
export class AuthController {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  @Post("login")
  @HttpCode(200)
  async login(@Body() body: unknown, @Res() reply: FastifyReply) {
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      throw new DomainError("VALIDATION_ERROR", "Оролтын формат буруу.", {
        issues: parsed.error.issues.map((i) => ({ path: i.path, message: i.message })),
      });
    }
    const result = await this.auth.login(parsed.data.email, parsed.data.password);
    void reply.header("set-cookie", REFRESH_COOKIE(result.refreshToken));
    return reply.send({
      data: { accessToken: result.accessToken, user: result.user, membership: result.membership },
    });
  }

  @Post("refresh")
  @HttpCode(200)
  async refresh(@Req() req: AuthenticatedRequest, @Body() body: unknown, @Res() reply: FastifyReply) {
    const token = readRefreshCookie(req) ?? refreshSchema.parse(body ?? {}).refreshToken;
    if (!token) {
      throw new DomainError("UNAUTHORIZED", "Refresh token байхгүй.");
    }
    const result = await this.auth.refresh(token);
    void reply.header("set-cookie", REFRESH_COOKIE(result.refreshToken));
    return reply.send({
      data: { accessToken: result.accessToken, user: result.user, membership: result.membership },
    });
  }

  @Post("logout")
  @HttpCode(200)
  async logout(@Req() req: AuthenticatedRequest, @Body() body: unknown, @Res() reply: FastifyReply) {
    const token = readRefreshCookie(req) ?? refreshSchema.parse(body ?? {}).refreshToken;
    if (token) {
      await this.auth.logout(token);
    }
    void reply.header("set-cookie", CLEAR_REFRESH_COOKIE);
    return reply.send({ data: { success: true } });
  }

  @Post("accept-invite")
  @HttpCode(200)
  async acceptInvite(@Body() body: unknown) {
    const parsed = acceptInviteSchema.safeParse(body);
    if (!parsed.success) {
      throw new DomainError("VALIDATION_ERROR", "Оролтын формат буруу.", {
        issues: parsed.error.issues.map((i) => ({ path: i.path, message: i.message })),
      });
    }
    const result = await this.auth.acceptInvite(parsed.data.token, parsed.data.password);
    return { data: { success: true, userId: result.userId, tenantId: result.tenantId } };
  }

  @Get("me")
  @UseGuards(JwtGuard)
  async me(@Req() req: AuthenticatedRequest) {
    return { data: await this.auth.me(req.user) };
  }
}
