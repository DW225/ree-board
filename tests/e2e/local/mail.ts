import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { run } from "./fixtures";

const summary = z.object({
  ID: z.string().regex(/^[a-zA-Z0-9-]+$/),
  Subject: z.string(),
  To: z.array(z.object({ Address: z.string() })),
});
const mailList = z.object({ messages: z.array(summary) });

async function list(recipient: string) {
  if (!recipient.endsWith("@ree-board.test"))
    throw new Error("Use a synthetic local recipient");
  const query = encodeURIComponent(`to:${recipient}`);
  const response = await fetch(
    `${run.mailOrigin}/api/v1/search?query=${query}`,
    {
      redirect: "error",
      signal: AbortSignal.timeout(3000),
    }
  );
  if (!response.ok) throw new Error("Local inbox is unavailable");
  return mailList
    .parse(await response.json())
    .messages.filter((message) =>
      message.To.some((address) => address.Address === recipient)
    );
}

export async function mailIds(recipient: string) {
  return new Set((await list(recipient)).map((message) => message.ID));
}

export async function waitForMail(
  recipient: string,
  subject: string,
  before: Set<string>
) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const message = (await list(recipient)).find(
      (item) => item.Subject === subject && !before.has(item.ID)
    );
    if (message) {
      const response = await fetch(
        `${run.mailOrigin}/api/v1/message/${message.ID}`,
        {
          redirect: "error",
          signal: AbortSignal.timeout(3000),
        }
      );
      if (!response.ok) throw new Error("Cannot read the matching local email");
      return z
        .object({ HTML: z.string(), Text: z.string() })
        .parse(await response.json());
    }
    await delay(250);
  }
  throw new Error("Timed out waiting for a new matching local email");
}

export function confirmationLink(
  html: string,
  type: "email" | "recovery" = "email",
  expectedNext?: string,
  expectedOrigin = run.appOrigin
) {
  if (
    expectedNext !== undefined &&
    !/^\/team\/invite\/[a-zA-Z0-9_-]{24}$/.test(expectedNext)
  )
    throw new Error("Local confirmation continuation is not a team invitation");
  const match = /href="([^"]+)"/.exec(html);
  if (!match) throw new Error("Local confirmation email has no link");
  const url = new URL(match[1].replaceAll("&amp;", "&"));
  let continuation = url;
  const returnTo = url.searchParams.get("return_to");
  if (returnTo !== null) {
    try {
      continuation = new URL(returnTo);
    } catch {
      throw new Error("Local confirmation return URL is not valid");
    }
    if (
      continuation.origin !== expectedOrigin ||
      continuation.pathname !== "/api/auth/callback" ||
      continuation.username ||
      continuation.password ||
      continuation.hash ||
      continuation.searchParams.size !== 1 ||
      !continuation.searchParams.has("next") ||
      url.searchParams.has("next")
    )
      throw new Error(
        "Local confirmation return URL has an unexpected destination"
      );
  }
  if (
    url.origin !== expectedOrigin ||
    url.pathname !== "/api/auth/callback" ||
    url.username ||
    url.password ||
    ["token_hash", "type", "next", "return_to"].some(
      (key) => url.searchParams.getAll(key).length > 1
    ) ||
    url.searchParams.has("code") ||
    (continuation.searchParams.get("next") ?? "/board") !==
      (expectedNext ?? "/board") ||
    url.searchParams.has("redirect_to") ||
    url.searchParams.get("type") !== type ||
    !url.searchParams.get("token_hash")
  ) {
    throw new Error("Local confirmation link has an unexpected destination");
  }
  return url.href;
}

export function emailCode(html: string) {
  const match = /data-otp[^>]*>\s*(\d{6})\s*</.exec(html);
  if (!match) throw new Error("Local email does not contain a six-digit code");
  return match[1];
}
