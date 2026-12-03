import { NextResponse, type NextRequest } from "next/server";

/** 접근 비밀번호 게이트는 사용하지 않는다. 요청은 그대로 통과. */
export async function proxy(_request: NextRequest) {
  return NextResponse.next();
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|brand/|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
