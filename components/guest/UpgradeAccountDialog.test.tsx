import type * as React from "react";
import { Children, isValidElement, useState } from "react";
import {
  upgradeGuestAccount,
  verifyGuestUpgradeOTP,
} from "@/lib/actions/guest/action";
import { toast } from "sonner";
import { UpgradeAccountDialog } from "./UpgradeAccountDialog";

jest.mock("react", () => ({
  ...jest.requireActual<typeof React>("react"),
  useState: jest.fn(),
}));
jest.mock("@/lib/actions/guest/action", () => ({
  upgradeGuestAccount: jest.fn(),
  verifyGuestUpgradeOTP: jest.fn(),
}));
jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn() },
}));
const assign = jest.fn();
const reload = jest.fn();
const onOpenChange = jest.fn();
const next = `/team/invite/${"p".repeat(24)}`;
let state: unknown[];
let cursor: number;
const descriptor = Object.getOwnPropertyDescriptor(globalThis, "location");
function render(nextPath?: string, onCloseAutoFocus?: (event: Event) => void) {
  cursor = 0;
  const props = { open: true, onOpenChange, nextPath, onCloseAutoFocus };
  return UpgradeAccountDialog(props);
}
interface ControlProps {
  children?: React.ReactNode;
  id?: string;
  onCloseAutoFocus?: (event: Event) => void;
  onChange?: (event: { target: { value: string } }) => void;
  onSubmit?: (event: { preventDefault: () => void }) => void;
}
function visit(
  tree: React.ReactNode,
  match: (element: React.ReactElement<ControlProps>) => boolean
): React.ReactElement<ControlProps> | undefined {
  if (!isValidElement<ControlProps>(tree)) return;
  if (match(tree)) return tree;
  for (const child of Children.toArray(tree.props.children)) {
    const found = visit(child, match);
    if (found) return found;
  }
}
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
beforeEach(() => {
  jest.clearAllMocks();
  state = [];
  jest.mocked(useState).mockImplementation((initial?: unknown) => {
    const index = cursor++;
    if (index >= state.length) state.push(initial);
    return [
      state[index],
      (value: unknown) => {
        state[index] = value;
      },
    ];
  });
  jest
    .mocked(upgradeGuestAccount)
    .mockResolvedValue({ success: true, needsOtp: true, emailVerified: true });
  jest.mocked(verifyGuestUpgradeOTP).mockResolvedValue({ success: true });
  Object.defineProperty(globalThis, "location", {
    configurable: true,
    value: { assign, reload },
  });
  jest.spyOn(console, "warn").mockImplementation();
  jest.spyOn(console, "error").mockImplementation();
});
afterEach(() => {
  jest.restoreAllMocks();
  if (descriptor) Object.defineProperty(globalThis, "location", descriptor);
  else Reflect.deleteProperty(globalThis, "location");
});

it.each(["invite", "external", "default", "navigation-failure"])(
  "returns safely after the %s guest upgrade without joining a team",
  async (destination) => {
    const nextPath =
      destination === "invite" || destination === "navigation-failure"
        ? next
        : destination === "external"
          ? "https://external.invalid/path"
          : undefined;
    if (destination === "navigation-failure")
      assign.mockImplementationOnce(() => {
        throw new Error(next);
      });
    visit(
      render(nextPath),
      (element) => element.props.id === "email"
    )?.props.onChange?.({ target: { value: "member@example.invalid" } });
    visit(
      render(nextPath),
      (element) => element.type === "form"
    )?.props.onSubmit?.({ preventDefault() {} });
    await flush();
    expect(upgradeGuestAccount).toHaveBeenCalledWith("member@example.invalid");
    expect(toast.success).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    visit(
      render(nextPath),
      (element) => element.props.id === "name"
    )?.props.onChange?.({ target: { value: "Member" } });
    visit(
      render(nextPath),
      (element) => element.type === "form"
    )?.props.onSubmit?.({ preventDefault() {} });
    await flush();
    expect(verifyGuestUpgradeOTP).toHaveBeenCalledWith(
      "member@example.invalid",
      "",
      "Member"
    );
    if (destination === "default") expect(reload).toHaveBeenCalledTimes(1);
    else
      expect(assign.mock.calls[0]?.[0]).toBe(
        destination === "external" ? "/board" : next
      );
    if (destination === "navigation-failure") {
      const logged = jest
        .mocked(console.error)
        .mock.calls.flat()
        .map((value: unknown) =>
          value instanceof Error ? value.message : String(value)
        )
        .join(" ");
      expect(logged.includes(next)).toBe(false);
    }
  }
);

it.each([true, false])(
  "announces both upgrade steps when emailVerified is %s",
  async (emailVerified) => {
    jest
      .mocked(upgradeGuestAccount)
      .mockResolvedValue({ success: true, needsOtp: true, emailVerified });
    const status = () =>
      visit(render(), (element) => element.type === "output")?.props.children;
    visit(
      render(),
      (element) => element.props.id === "email"
    )?.props.onChange?.({
      target: { value: "member@example.invalid" },
    });
    visit(render(), (element) => element.type === "form")?.props.onSubmit?.({
      preventDefault() {},
    });
    expect(status()).toBe("Sending verification code...");
    await flush();
    expect(status()).toBe(
      emailVerified
        ? "Email verified. Enter your display name."
        : "Verification code sent. Enter the code and your display name."
    );
    visit(render(), (element) => element.props.id === "name")?.props.onChange?.(
      {
        target: { value: "Member" },
      }
    );
    visit(render(), (element) => element.type === "form")?.props.onSubmit?.({
      preventDefault() {},
    });
    expect(status()).toBe("Verifying account...");
    await flush();
  }
);

it("forwards the optional caller close-focus handler through both steps", async () => {
  const onCloseAutoFocus = jest.fn();
  const content = (tree: React.ReactNode) =>
    visit(
      tree,
      (element) => element.props.onCloseAutoFocus === onCloseAutoFocus
    );
  expect(content(render(undefined, onCloseAutoFocus))).toBeDefined();
  visit(
    render(undefined, onCloseAutoFocus),
    (element) => element.props.id === "email"
  )?.props.onChange?.({ target: { value: "member@example.invalid" } });
  visit(
    render(undefined, onCloseAutoFocus),
    (element) => element.type === "form"
  )?.props.onSubmit?.({ preventDefault() {} });
  await flush();
  expect(content(render(undefined, onCloseAutoFocus))).toBeDefined();
});
