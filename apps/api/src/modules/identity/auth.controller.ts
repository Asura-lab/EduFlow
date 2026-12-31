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
  tempPassword: z.string().min(8).max(128),
  password: z.string().min(8).max(128),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(8).max(128),
  newPassword: z.string().min(8).max(128),
});

// Refresh token travels in an HttpOnly cookie; body fallback only for non-browser clients
function readRefreshCookie(req: AuthenticatedRequest): string | null {
  const cookies = (req.headers as Record<string, string | undefined>).cookie;
  if (!cookies) return null;
  const match = /(?:^|;\s*)refresh_token=([^;]+)/.exec(cookies);
  return match?.[1] ? decodeURIComponent(match[1]) : null;
}

// Path=/api/v1/auth: the web client calls /api/v1/auth/refresh; a Path=/auth cookie never matches it.
// Secure dropped on HTTP dev (localhost): browsers refuse Secure cookies over plain HTTP, so refresh
// never round-trips there. Set COOKIE_SECURE=true in production behind HTTPS.
const secureCookies = process.env.COOKIE_SECURE === "true";
const REFRESH_COOKIE = (token: string) =>
  `refresh_token=${encodeURIComponent(token)}; Path=/api/v1/auth; HttpOnly; SameSite=Lax;${secureCookies ? " Secure;" : ""} Max-Age=${30 * 24 * 60 * 60}`;

const CLEAR_REFRESH_COOKIE = `refresh_token=; Path=/api/v1/auth; HttpOnly; SameSite=Lax;${secureCookies ? " Secure;" : ""} Max-Age=0`;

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
    const result = await this.auth.acceptInvite(parsed.data.token, parsed.data.tempPassword, parsed.data.password);
    return { data: { success: true, userId: result.userId, tenantId: result.tenantId } };
  }

  @Post("change-password")
  @HttpCode(200)
  @UseGuards(JwtGuard)
  async changePassword(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    const parsed = changePasswordSchema.safeParse(body);
    if (!parsed.success) {
      throw new DomainError("VALIDATION_ERROR", "Оролтын формат буруу.", {
        issues: parsed.error.issues.map((i) => ({ path: i.path, message: i.message })),
      });
    }
    await this.auth.changePassword(req.user.sub, parsed.data.currentPassword, parsed.data.newPassword);
    return { data: { success: true } };
  }

  @Get("me")
  @UseGuards(JwtGuard)
  async me(@Req() req: AuthenticatedRequest) {
    return { data: await this.auth.me(req.user) };
  }
}
