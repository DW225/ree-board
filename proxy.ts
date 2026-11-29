import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { getSafeRedirectPath } from "@/lib/utils/redirect";
import { updateSession } from "@/lib/utils/supabase/middleware";

/**
 * Next.js proxy (middleware) for authentication and session management
 *
 * Uses Supabase for authentication with support for:
 * - Regular authenticated users
 * - Anonymous guest users
 * - Public routes (landing page, invite links, sign-in)
 */
export async function proxy(request: NextRequest) {
  // Public routes that don't require authentication
  const publicPaths = [
    "/sign-in",
    "/reset-password",
    "/invite",
    "/api/auth/callback",
    "/api/auth/confirm",
  ];

  const { pathname } = request.nextUrl;

  if (
    publicPaths.includes(pathname) ||
    /^\/team\/invite\/[^/]+\/?$/.test(pathname) ||
    pathname.startsWith("/api/e2e/")
  ) {
    // Local E2E handlers reject production requests and check their own access.
    return NextResponse.next();
  }

  if (process.env.NODE_ENV === "development") {
    console.debug("Middleware: Checking authentication");
  }

  // Update session (refresh cookies) and get user for all requests
  const { response, user } = await updateSession(request);

  // For protected routes, check if user is authenticated
  if (!user && pathname !== "/") {
    // No user on protected route - redirect to sign-in
    const redirectUrl = new URL("/", request.url);
    redirectUrl.searchParams.set(
      "next",
      getSafeRedirectPath(pathname + request.nextUrl.search)
    );
    const redirectResponse = NextResponse.redirect(redirectUrl);
    response.cookies.getAll().forEach((cookie) => {
      redirectResponse.cookies.set(cookie.name, cookie.value, cookie);
    });
    return redirectResponse;
  }

  return response;
}

export const config = {
  matcher: [
    /*
     * Match all request paths except:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * - public files (images, etc.)
     * - api/auth/confirm (handled separately)
     * - invite, reset-password, sign-in (public routes)
     */
    "/((?!monitoring|invite|reset-password|sign-in|api/auth/confirm|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|js)$).*)",
  ],
};
