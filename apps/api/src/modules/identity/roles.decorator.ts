import { SetMetadata } from "@nestjs/common";

export const PERMISSIONS_KEY = "eduflow:permissions";

// Empty string[] means "authenticated only" (no specific permission required)
export const RequirePermissions = (...permissions: string[]) =>
  SetMetadata(PERMISSIONS_KEY, permissions);
