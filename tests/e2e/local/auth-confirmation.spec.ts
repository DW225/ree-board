import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { expect, run, test } from "./fixtures";
import { confirmationLink, mailIds, waitForMail } from "./mail";

for (const mode of ["alternate-origin", "default"] as const) {
  test(`confirmation email targets the ${mode} callback`, async ({
    sessions,
  }) => {
    const origin = new URL(
      mode === "alternate-origin"
        ? "https://preview.ree-board.test"
        : run.appOrigin
    );
    const next =
      mode === "alternate-origin"
        ? `/team/invite/${"p".repeat(24)}`
        : undefined;
    const email = `confirmation-${randomUUID()}@ree-board.test`;
    const before = await mailIds(email);
    const auth = createClient(
      run.supabaseOrigin,
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
      { auth: { persistSession: false, autoRefreshToken: false } }
    );
    const { error } = await auth.auth.signUp({
      email,
      password: `Local!${randomUUID()}Aa1`,
      options: next
        ? {
            emailRedirectTo: `${origin.origin}/api/auth/callback?next=${encodeURIComponent(next)}`,
          }
        : undefined,
    });
    expect(error).toBeNull();
    const mail = await waitForMail(email, "Ree Board: confirm email", before);
    const link = confirmationLink(mail.HTML, "email", next, origin.origin);
    // The preview host is synthetic; only the real local callback is fetched.
    if (mode === "alternate-origin") return;
    const context = await sessions();
    const response = await context.request.get(link, { maxRedirects: 0 });
    expect(response.status()).toBe(307);
    expect(response.headers().location).toBe(
      new URL(next ?? "/board", origin).href
    );
    expect(Boolean(response.headers()["set-cookie"])).toBe(true);

    const profile = await context.request.get(
      new URL("/profile", origin).href,
      {
        maxRedirects: 0,
      }
    );
    expect(profile.status()).toBe(200);
    expect(await profile.text()).toContain(email);

    const replayContext = await sessions();
    const replay = await replayContext.request.get(link, { maxRedirects: 0 });
    expect(replay.status()).toBe(307);
    const failure = new URL(replay.headers().location);
    expect(failure.origin).toBe(origin.origin);
    expect(failure.searchParams.get("error")).toBe("auth_callback_error");
    const unauthenticated = await replayContext.request.get(
      new URL("/profile", origin).href,
      { maxRedirects: 0 }
    );
    expect(unauthenticated.status()).toBe(307);
  });
}
