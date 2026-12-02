import { NextResponse, type NextRequest } from "next/server";
import {
  ACCESS_COOKIE,
  getAccessPassword,
  getSessionSecret,
  isAccessConfigured,
  isAccessGateEnabled,
  verifyAccessToken,
} from "@/lib/access-auth";

export async function proxy(request: NextRequest) {
  if (!isAccessGateEnabled()) {
    return NextResponse.next();
  }

  const { pathname } = request.nextUrl;
  if (pathname === "/login") {
    return NextResponse.next();
  }

  if (!isAccessConfigured()) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("error", "config");
    return NextResponse.redirect(url);
  }

  const password = getAccessPassword()!;
  const secret = getSessionSecret()!;
  const token = request.cookies.get(ACCESS_COOKIE)?.value;
  if (await verifyAccessToken(token, password, secret)) {
    return NextResponse.next();
  }

  const url = request.nextUrl.clone();
  url.pathname = "/login";
  url.search = "";
  const next = `${pathname}${request.nextUrl.search}`;
  if (next && next !== "/") url.searchParams.set("next", next);
  return NextResponse.redirect(url);
}

export const config = {
  matcher: [
    /*
     * 정적·이미지·파비콘·브랜드 로고는 제외.
     * API·서버 액션·페이지는 비밀번호 게이트 대상.
     */
    "/((?!_next/static|_next/image|favicon.ico|brand/|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
