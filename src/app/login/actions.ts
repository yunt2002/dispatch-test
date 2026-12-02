"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import {
  ACCESS_COOKIE,
  createAccessToken,
  getAccessPassword,
  getSessionSecret,
  isAccessConfigured,
  isAccessGateEnabled,
  passwordsEqual,
} from "@/lib/access-auth";

function safeNextPath(raw: string | null | undefined): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) return "/";
  return raw;
}

export async function loginWithPassword(formData: FormData) {
  const next = safeNextPath(String(formData.get("next") ?? ""));
  if (!isAccessGateEnabled()) {
    redirect(next);
  }
  if (!isAccessConfigured()) {
    redirect("/login?error=config");
  }

  const password = String(formData.get("password") ?? "");
  const expected = getAccessPassword()!;
  const secret = getSessionSecret()!;
  if (!passwordsEqual(password, expected)) {
    redirect(`/login?error=password${next !== "/" ? `&next=${encodeURIComponent(next)}` : ""}`);
  }

  const token = await createAccessToken(expected, secret);
  const jar = await cookies();
  jar.set(ACCESS_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 14,
  });
  redirect(next);
}

export async function logoutAccess() {
  const jar = await cookies();
  jar.delete(ACCESS_COOKIE);
  if (isAccessGateEnabled()) redirect("/login");
  redirect("/");
}
