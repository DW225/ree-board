import type * as React from "react";
import {
  Children,
  isValidElement,
  useRef,
  useState,
  useTransition,
} from "react";
import type { TeamActionResult, TeamJoinResult } from "@/lib/types/team";
import { renderToStaticMarkup } from "react-dom/server";
import { useRouter } from "next/navigation";
import { joinTeamAction } from "@/lib/actions/team/link";
import JoinTeamForm from "./JoinTeamForm";

jest.mock("react", () => ({
  ...jest.requireActual<typeof React>("react"),
  useRef: jest.fn(),
  useState: jest.fn(),
  useTransition: jest.fn(),
}));
jest.mock("next/navigation", () => ({ useRouter: jest.fn() }));
jest.mock("next/link", () => ({
  __esModule: true,
  default: ({
    href,
    children,
  }: {
    href: string;
    children: React.ReactNode;
  }) => <a href={href}>{children}</a>,
}));
jest.mock("@/lib/actions/team/link", () => ({ joinTeamAction: jest.fn() }));
jest.mock("@/components/guest/UpgradeAccountDialog", () => ({
  UpgradeAccountDialog: () => null,
}));
const token = "p".repeat(24);
const preview = { teamId: "team", teamName: "Product" };
const push = jest.fn();
let state: unknown[];
let cursor: number;
let pending: boolean;
let flight: Promise<void>;
let refs: { current: unknown }[];
let refCursor: number;
function render(
  account: "signed-out" | "guest" | "ready" | "already-member" = "ready",
  invite = preview as typeof preview | null
) {
  cursor = 0;
  refCursor = 0;
  return JoinTeamForm({ token, preview: invite, account });
}
function click(tree: React.ReactNode, text: string): void {
  if (
    !isValidElement<{ children?: React.ReactNode; onClick?: () => void }>(tree)
  )
    return;
  if (tree.props.children === text && tree.props.onClick) {
    tree.props.onClick();
    return;
  }
  Children.toArray(tree.props.children).forEach((child) => click(child, text));
}
beforeEach(() => {
  jest.clearAllMocks();
  state = [];
  pending = false;
  refs = [];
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
  jest.mocked(useRef).mockImplementation((initial: unknown) => {
    const index = refCursor++;
    if (index >= refs.length) refs.push({ current: initial });
    return refs[index];
  });
  jest.mocked(useTransition).mockImplementation(() => [
    pending,
    (callback) => {
      pending = true;
      flight = Promise.resolve(callback())
        .then(() => undefined)
        .finally(() => {
          pending = false;
        });
    },
  ]);
  jest
    .mocked(useRouter)
    .mockReturnValue({ push } as unknown as ReturnType<typeof useRouter>);
  jest.mocked(joinTeamAction).mockResolvedValue({
    success: true,
    data: { teamId: "team", alreadyMember: false },
  });
});
it.each(["signed-out", "guest", "ready", "already-member"] as const)(
  "renders %s without joining automatically",
  (account) => {
    const markup = renderToStaticMarkup(render(account));
    expect(markup).toContain(
      account === "signed-out"
        ? "Sign in or create an account"
        : account === "guest"
          ? "Upgrade account"
          : account === "already-member"
            ? "Open team"
            : "Join team"
    );
    expect(joinTeamAction).not.toHaveBeenCalled();
  }
);
it("shows an invalid link without exposing a Join button", () => {
  const markup = renderToStaticMarkup(render("ready", null));
  expect(markup).toContain("invalid or expired");
  expect(markup).not.toContain(">Join team<");
  expect(joinTeamAction).not.toHaveBeenCalled();
});
it("joins only on submission, announces pending state, and prevents a repeated submission", async () => {
  let finish!: (value: TeamActionResult<TeamJoinResult>) => void;
  jest.mocked(joinTeamAction).mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    })
  );
  const tree = render();
  click(tree, "Join team");
  click(tree, "Join team");
  expect(joinTeamAction).toHaveBeenCalledTimes(1);
  expect(renderToStaticMarkup(render())).toContain("Joining team...");
  finish({ success: true, data: { teamId: "team", alreadyMember: false } });
  await flight;
  expect(push).toHaveBeenCalledWith("/team/team");
});
it("keeps a failed join visible and permits retry after link revocation", async () => {
  jest
    .mocked(joinTeamAction)
    .mockResolvedValueOnce({ success: false, error: "invalid_invitation" });
  click(render(), "Join team");
  await flight;
  expect(renderToStaticMarkup(render())).toContain("invalid or expired");
  expect(push).not.toHaveBeenCalled();
  click(render(), "Join team");
  await flight;
  expect(push).toHaveBeenCalledWith("/team/team");
});

it("restores focus to the invitation opener when the upgrade dialog closes", () => {
  interface FocusProps {
    children?: React.ReactNode;
    ref?: { current: unknown };
    onCloseAutoFocus?: (event: Event) => void;
  }
  const controls: React.ReactElement<FocusProps>[] = [];
  function visit(tree: React.ReactNode): void {
    if (!isValidElement<FocusProps>(tree)) return;
    controls.push(tree);
    Children.toArray(tree.props.children).forEach(visit);
  }
  visit(render("guest"));
  const opener = controls.find(
    (element) => element.props.children === "Upgrade account"
  );
  const close = controls.find((element) => element.props.onCloseAutoFocus)
    ?.props.onCloseAutoFocus;
  expect(opener?.props.ref).toBeDefined();
  expect(close).toBeDefined();
  const focus = jest.fn();
  if (opener?.props.ref) opener.props.ref.current = { focus };
  const event = new Event("closeAutoFocus", { cancelable: true });
  close?.(event);
  expect(event.defaultPrevented).toBe(true);
  expect(focus).toHaveBeenCalledTimes(1);
});
