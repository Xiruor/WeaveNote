import { NextRequest, NextResponse } from "next/server";

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Public assets must never enter auth redirects. A redirected media request
  // returns HTML, which makes the browser report the MP4/MP3 as unplayable.
  if (/\.[a-z0-9]+$/i.test(pathname)) {
    return NextResponse.next();
  }

  // Public routes
  const publicPaths = ["/", "/login", "/register"];
  const isPublicPath =
    publicPaths.some((p) => pathname === p) ||
    pathname.startsWith("/api/auth/") ||
    // 只读分享页：/s/[token]，凭 token 访问，无需登录
    pathname.startsWith("/s/");

  if (isPublicPath) {
    return NextResponse.next();
  }

  // Check for session cookie.
  // HTTPS 部署时 better-auth 会给 cookie 加 __Secure- 前缀，漏掉它会导致
  // 代理层认为未登录 → 跳 /login，而 /login 的服务端组件又读到有效 session
  // → 跳回 /notes，形成无限重定向（页面不停闪烁）。
  const sessionCookie =
    request.cookies.get("__Secure-better-auth.session_token")?.value ||
    request.cookies.get("better-auth.session_token")?.value ||
    request.cookies.get("session_token")?.value;

  if (!sessionCookie) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("redirect", pathname);
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|sitemap.xml|robots.txt|.*\\..*|uploads).*)",
  ],
};
