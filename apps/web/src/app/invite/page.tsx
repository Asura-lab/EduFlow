"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Eye, EyeOff } from "lucide-react";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

function InviteForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [token] = useState(params.get("token") ?? "");
  const [tempPassword, setTempPassword] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (password !== confirm) {
      setError("Нууц үг таарахгүй байна.");
      return;
    }
    setError(null);
    setLoading(true);
    try {
      // accept-invite does not return a session; user logs in with the new password.
      await api("/auth/accept-invite", {
        method: "POST",
        body: { token, tempPassword, password },
      });
      router.push("/login");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Идэвхжүүлэхэд алдаа гарлаа");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle className="text-center text-xl">Урилга идэвхжүүлэх</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={onSubmit} className="space-y-4">
            {!token && (
              <p className="text-sm text-destructive">
                Урилгын token байхгүй. Имэйл дэх холбоосоор дахин орно уу.
              </p>
            )}
            <div className="space-y-2">
              <Label htmlFor="tempPassword">Имэйл ирсэн түр нууц үг</Label>
              <Input
                id="tempPassword"
                type={showPassword ? "text" : "password"}
                required
                minLength={8}
                autoComplete="off"
                value={tempPassword}
                onChange={(e) => setTempPassword(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">Шинэ нууц үг</Label>
              <div className="relative">
                <Input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="pr-10"
                />
                <button
                  type="button"
                  aria-label={showPassword ? "Нууц үг нуух" : "Нууц үг харах"}
                  className="absolute inset-y-0 right-0 flex items-center px-3 text-muted-foreground hover:text-foreground"
                  onClick={() => setShowPassword((v) => !v)}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="confirm">Нууц үг давтах</Label>
              <Input
                id="confirm"
                type={showPassword ? "text" : "password"}
                required
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
              />
            </div>
            {error && <p className="text-sm text-destructive">{error}</p>}
            <Button type="submit" disabled={loading || !token} className="w-full">
              {loading ? "Идэвхжүүлж байна..." : "Идэвхжүүлэх"}
            </Button>
          </form>
        </CardContent>
      </Card>
    </main>
  );
}

export default function InvitePage() {
  return (
    <Suspense>
      <InviteForm />
    </Suspense>
  );
}
