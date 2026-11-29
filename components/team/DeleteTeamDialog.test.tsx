import type * as React from "react";
import { Children, isValidElement } from "react";
import { useRouter } from "next/navigation";
import {
  previewTeamDeletionAction,
  deleteTeamAction,
} from "@/lib/actions/team/delete";
import { mockComponentHooks } from "@/tests/helpers/component-hooks";
import DeleteTeamDialog from "./DeleteTeamDialog";

jest.mock("react", () => ({
  ...jest.requireActual<typeof React>("react"),
  useRef: jest.fn(),
  useState: jest.fn(),
  useTransition: jest.fn(),
}));
jest.mock("@/lib/actions/team/delete", () => ({
  previewTeamDeletionAction: jest.fn(),
  deleteTeamAction: jest.fn(),
}));
jest.mock("next/navigation", () => ({ useRouter: jest.fn() }));
jest.mock("@/hooks/useSupabaseSession", () => ({
  useSupabaseSession: () => ({ user: { email: "actor@example.invalid" } }),
}));
const push = jest.fn();
const preview = {
  teamId: "team",
  teamName: "Product",
  boards: [{ id: "board", title: "Review", state: 0 }],
};
let hooks: ReturnType<typeof mockComponentHooks>;
function render() {
  return hooks.render(() => DeleteTeamDialog({ teamId: "team" }));
}
interface ControlProps {
  children?: React.ReactNode;
  onOpenChange?: (value: boolean) => void | Promise<void>;
  onChange?: (event: { target: { value: string } }) => void;
  onClick?: () => void | Promise<void>;
  onSubmit?: (event: { preventDefault: () => void }) => void;
  value?: string;
  checked?: boolean;
  role?: string;
  id?: string;
  "aria-invalid"?: boolean;
}
function controls(tree: React.ReactNode): React.ReactElement<ControlProps>[] {
  if (!isValidElement<ControlProps>(tree)) return [];
  return [tree, ...Children.toArray(tree.props.children).flatMap(controls)];
}
function find(predicate: (props: ControlProps) => boolean) {
  const element = controls(render()).find((element) =>
    predicate(element.props)
  );
  if (!element) throw new Error("Control not found");
  return element.props;
}
async function open() {
  await find((props) => !!props.onOpenChange).onOpenChange?.(true);
}
beforeEach(() => {
  jest.clearAllMocks();
  hooks = mockComponentHooks();
  jest
    .mocked(useRouter)
    .mockReturnValue({ push, refresh: jest.fn() } as unknown as ReturnType<
      typeof useRouter
    >);
  jest
    .mocked(previewTeamDeletionAction)
    .mockResolvedValue({ success: true, data: preview });
});
it("keeps preview and deletion behind the explicit dialog opener", () => {
  render();
  expect(previewTeamDeletionAction).not.toHaveBeenCalled();
  expect(deleteTeamAction).not.toHaveBeenCalled();
});
it("renders a returned stale failure, retains the choice and name, and refreshes only on request", async () => {
  jest
    .mocked(deleteTeamAction)
    .mockResolvedValue({ success: false, error: "stale_boards" });
  await open();
  find((props) => props.value === "delete").onChange?.({
    target: { value: "delete" },
  });
  find((props) => props.id === "delete-team-confirmation").onChange?.({
    target: { value: "Product" },
  });
  find((props) => !!props.onSubmit).onSubmit?.({ preventDefault: jest.fn() });
  await hooks.transition;
  expect(
    find(
      (props) =>
        props.role === "alert" &&
        String(props.children).includes("boards have changed")
    ).children
  ).toContain("Refresh the preview");
  expect(find((props) => props.value === "delete").checked).toBe(true);
  expect(
    find((props) => props.id === "delete-team-confirmation")
  ).toMatchObject({ value: "Product", "aria-invalid": false });
  expect(previewTeamDeletionAction).toHaveBeenCalledTimes(1);
  expect(push).not.toHaveBeenCalled();
  await find((props) => props.children === "Refresh preview").onClick?.();
  expect(previewTeamDeletionAction).toHaveBeenCalledTimes(2);
  expect(find((props) => props.id === "delete-team-confirmation").value).toBe(
    "Product"
  );
  expect(deleteTeamAction).toHaveBeenCalledTimes(1);
});
it("renders a safe returned preview denial", async () => {
  jest
    .mocked(previewTeamDeletionAction)
    .mockResolvedValue({ success: false, error: "owner_required" });
  await open();
  expect(
    find(
      (props) =>
        props.role === "alert" &&
        props.children === "Team owner access is required."
    )
  ).toBeDefined();
  expect(deleteTeamAction).not.toHaveBeenCalled();
});
it("clears an old name error on preview refresh and keeps the typed confirmation", async () => {
  await open();
  find((props) => props.value === "delete").onChange?.({
    target: { value: "delete" },
  });
  find((props) => props.id === "delete-team-confirmation").onChange?.({
    target: { value: "product" },
  });
  find((props) => !!props.onSubmit).onSubmit?.({ preventDefault: jest.fn() });
  expect(
    find((props) => props.id === "delete-team-confirmation")
  ).toMatchObject({
    value: "product",
    "aria-invalid": true,
  });
  await find((props) => props.children === "Refresh preview").onClick?.();
  expect(find((props) => props.id === "delete-team-name-error").children).toBe(
    ""
  );
  expect(
    find((props) => props.id === "delete-team-confirmation")
  ).toMatchObject({
    value: "product",
    "aria-invalid": false,
  });
  find((props) => !!props.onSubmit).onSubmit?.({ preventDefault: jest.fn() });
  expect(
    find((props) => props.id === "delete-team-confirmation")["aria-invalid"]
  ).toBe(true);
  expect(deleteTeamAction).not.toHaveBeenCalled();
});
it("keeps unexpected preview details private", async () => {
  jest
    .mocked(previewTeamDeletionAction)
    .mockRejectedValue(new Error("Unpublished database diagnostic details"));
  await open();
  expect(
    find(
      (props) =>
        props.role === "alert" &&
        props.children === "Could not complete the request. Please try again."
    )
  ).toBeDefined();
  expect(
    controls(render()).some((element) =>
      String(element.props.children).includes("Unpublished database")
    )
  ).toBe(false);
});
