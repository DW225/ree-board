import { getSafeRedirectPath } from "@/lib/utils/redirect";
import { createClient } from "@/lib/utils/supabase/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

function callbackNext(requestUrl: URL): string | null {
  const params = requestUrl.searchParams;
  if (
    ["code", "token_hash", "type", "next", "return_to"].some(
      (key) => params.getAll(key).length > 1
    ) ||
    (params.has("code") && params.has("token_hash")) ||
    (params.has("next") && params.has("return_to"))
  )
    return null;
  const returnTo = params.get("return_to");
  if (returnTo === null) return getSafeRedirectPath(params.get("next"));
  try {
    const target = new URL(returnTo);
    const next = target.searchParams.get("next");
    if (
      target.origin !== requestUrl.origin ||
      target.pathname !== "/api/auth/callback" ||
      target.username ||
      target.password ||
      target.hash ||
      target.searchParams.size !== 1 ||
      next === null ||
      getSafeRedirectPath(next) !== next
    )
      return null;
    return next;
  } catch {
    return null;
  }
}

function callbackFailure(requestUrl: URL, next: string) {
  const failure = new URL("/?error=auth_callback_error", requestUrl.origin);
  if (next !== "/board") failure.searchParams.set("next", next);
  return NextResponse.redirect(failure);
}

export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  const code = requestUrl.searchParams.get("code");
  const token_hash = requestUrl.searchParams.get("token_hash");
  const type = requestUrl.searchParams.get("type") as EmailOtpType | null;
  const next = callbackNext(requestUrl);
  if (next === null) return callbackFailure(requestUrl, "/board");

  const supabase = await createClient();

  // Handle PKCE flow (code parameter)
  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);

    if (!error) {
      // If this is a password recovery, redirect to reset-password page
      if (type === "recovery") {
        return NextResponse.redirect(
          new URL("/reset-password", requestUrl.origin)
        );
      }
      // Otherwise redirect to the next URL or board
      return NextResponse.redirect(new URL(next, requestUrl.origin));
    }
  }

  // Handle token_hash flow (for email links without PKCE)
  if (token_hash && type) {
    const { error } = await supabase.auth.verifyOtp({
      token_hash,
      type,
    });

    if (!error) {
      // If this is a password recovery, redirect to reset-password page
      if (type === "recovery") {
        return NextResponse.redirect(
          new URL("/reset-password", requestUrl.origin)
        );
      }
      // Otherwise redirect to the next URL or board
      return NextResponse.redirect(new URL(next, requestUrl.origin));
    }
  }

  // If there's an error or no valid params, redirect to landing with error
  return callbackFailure(requestUrl, next);
}
