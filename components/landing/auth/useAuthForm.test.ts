import type * as React from "react";
import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/utils/supabase/client";
import { useAuthForm } from "./useAuthForm";

jest.mock("react", () => ({
  ...jest.requireActual<typeof React>("react"),
  useMemo: jest.fn(),
  useRef: jest.fn(),
  useState: jest.fn(),
}));
jest.mock("next/navigation", () => ({ useRouter: jest.fn() }));
jest.mock("@/lib/utils/supabase/client", () => ({ createClient: jest.fn() }));
const signUp = jest.fn();
const signInWithPassword = jest.fn();
const signInWithOtp = jest.fn();
const verifyOtp = jest.fn();
const push = jest.fn();
const next = `/team/invite/${"p".repeat(24)}`;
let values: unknown[];
let cursor: number;
const controls = {
  resetOtp: jest.fn(),
  focusFirst: jest.fn(),
  otp: ["1", "2", "3", "4", "5", "6"],
};
const event = { preventDefault: jest.fn() } as unknown as React.SubmitEvent;
function AuthFormHarness(destination: string | null = next) {
  return useAuthForm(controls, destination);
}
function render(destination: string | null = next) {
  cursor = 0;
  return AuthFormHarness(destination);
}
const locationDescriptor = Object.getOwnPropertyDescriptor(
  globalThis,
  "location"
);
const originalSiteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
beforeEach(() => {
  jest.clearAllMocks();
  values = [];
  jest.mocked(useState).mockImplementation((initial?: unknown) => {
    const index = cursor++;
    if (index >= values.length) values.push(initial);
    return [
      values[index],
      (value: unknown) => {
        values[index] = value;
      },
    ];
  });
  jest.mocked(useMemo).mockImplementation((factory) => factory());
  jest.mocked(useRef).mockReturnValue({ current: null });
  jest
    .mocked(useRouter)
    .mockReturnValue({ push } as unknown as ReturnType<typeof useRouter>);
  jest.mocked(createClient).mockReturnValue({
    auth: { signUp, signInWithPassword, signInWithOtp, verifyOtp },
  } as unknown as ReturnType<typeof createClient>);
  signUp.mockResolvedValue({ data: { session: {} }, error: null });
  signInWithPassword.mockResolvedValue({ error: null });
  signInWithOtp.mockResolvedValue({ error: null });
  verifyOtp.mockResolvedValue({ error: null });
  Object.defineProperty(globalThis, "location", {
    configurable: true,
    value: { origin: "https://board.example.invalid" },
  });
  jest.spyOn(console, "warn").mockImplementation();
  delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
});
afterEach(() => {
  jest.restoreAllMocks();
  if (locationDescriptor)
    Object.defineProperty(globalThis, "location", locationDescriptor);
  else Reflect.deleteProperty(globalThis, "location");
  if (originalSiteKey === undefined)
    delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  else process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = originalSiteKey;
});

function fill(destination: string | null = next) {
  const form = render(destination);
  form.setName("Member");
  form.setEmail("member@example.invalid");
  form.setPassword("Valid-password-2026!");
  return render(destination);
}
it.each(["password", "otp", "signup"])(
  "returns to the invite after %s authentication",
  async (stage) => {
    const form = fill();
    if (stage === "password") await form.handleSignIn(event);
    else if (stage === "otp") await form.handleVerifyOtp(event);
    else await form.handleSignUp(event);
    expect(push.mock.calls[0]?.[0] === next).toBe(true);
  }
);
it("carries the invite through confirmation-required signup and OTP email options", async () => {
  signUp.mockResolvedValueOnce({ data: { session: null }, error: null });
  const form = fill();
  await form.handleSignUp(event);
  expect(render().checkEmail).toBe(true);
  expect(push).not.toHaveBeenCalled();
  const callback = new URL(signUp.mock.calls[0][0].options.emailRedirectTo);
  expect(callback.pathname).toBe("/api/auth/callback");
  expect(callback.searchParams.get("next") === next).toBe(true);
  await form.handleSendOtp(event);
  const otpCallback = new URL(
    signInWithOtp.mock.calls[0][0].options.emailRedirectTo
  );
  expect(otpCallback.searchParams.get("next") === next).toBe(true);
});
it.each([
  null,
  "https://external.invalid/path",
  "//external.invalid",
  "/\\external.invalid",
  "/\n/external.invalid",
])(
  "uses the board fallback for an absent or unsafe destination",
  async (destination) => {
    await fill(destination).handleSignIn(event);
    expect(push).toHaveBeenCalledWith("/board");
  }
);
