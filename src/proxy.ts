import { NextResponse } from "next/server";

/** Next 요청 훅. 별도 게이트 없이 통과만 한다. */
export function proxy() {
  return NextResponse.next();
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|brand/|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
