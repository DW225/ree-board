import type * as React from "react";
import { Children, isValidElement } from "react";
import type { TeamActionResult, TeamJoinResult } from "@/lib/types/team";
import { renderToStaticMarkup } from "react-dom/server";
import { useRouter } from "next/navigation";
import { joinTeamAction } from "@/lib/actions/team/link";
import { mockComponentHooks } from "@/tests/helpers/component-hooks";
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
let hooks: ReturnType<typeof mockComponentHooks>;
function render(
  account: "signed-out" | "guest" | "ready" | "already-member" = "ready",
  invite = preview as typeof preview | null
) {
  return hooks.render(() => JoinTeamForm({ token, preview: invite, account }));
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
  hooks = mockComponentHooks();
  jest
    .mocked(useRouter)
    .mockReturnValue({ push } as unknown as ReturnType<typeof useRouter>);
  jest.mocked(joinTeamAction).mockResolvedValue({
    success: true,
    data: { teamId: "team", alreadyMember: false },
  });
});
it.each([
  [
    "signed-out",
    "Sign in or create an account",
    "Sign in or create an account, then return here to join the team.",
  ],
  [
    "guest",
    "Upgrade account",
    "Upgrade your temporary account, then return here to join the team.",
  ],
  ["ready", "Join team", "Join as a Member to access this team&#x27;s boards."],
  [
    "already-member",
    "Open team",
    "You are already a member of this team. Your role will stay the same.",
  ],
] as const)(
  "renders the %s action and description without joining automatically",
  (account, action, description) => {
    const markup = renderToStaticMarkup(render(account));
    expect(markup).toContain(`>${action}<`);
    expect(markup).toContain(description);
    expect(joinTeamAction).not.toHaveBeenCalled();
  }
);
it.each(["signed-out", "guest", "ready", "already-member"] as const)(
  "offers only a return to boards for an invalid invitation when %s",
  (account) => {
    const markup = renderToStaticMarkup(render(account, null));
    expect(markup).toContain("invalid or expired");
    expect(markup).toContain('href="/board"');
    expect(markup).not.toContain("<button");
    expect(joinTeamAction).not.toHaveBeenCalled();
  }
);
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
  await hooks.transition;
  expect(push).toHaveBeenCalledWith("/team/team");
});
it("keeps a failed join visible and permits retry after link revocation", async () => {
  jest
    .mocked(joinTeamAction)
    .mockResolvedValueOnce({ success: false, error: "invalid_invitation" });
  click(render(), "Join team");
  await hooks.transition;
  expect(renderToStaticMarkup(render())).toContain("invalid or expired");
  expect(push).not.toHaveBeenCalled();
  click(render(), "Join team");
  await hooks.transition;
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
