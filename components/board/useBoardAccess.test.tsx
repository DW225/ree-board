import type { Board } from "@/lib/types/board";
import type * as React from "react";
import type { EffectCallback } from "react";
import { getBoardAccessAction } from "@/lib/actions/member/action";
import { Role } from "@/lib/constants/role";
import { membersSignal } from "@/lib/signal/memberSignals";
import { postsSignal } from "@/lib/signal/postSignals";
import { useBoardAccess } from "./useBoardAccess";

const mockRouter = { refresh: jest.fn(), replace: jest.fn() };
const mockToast = jest.fn();
const mockInfo = jest.fn();
let mockEffects: EffectCallback[] = [];
let mockRefs: { current: unknown }[] = [];
let mockRefIndex = 0;
jest.mock("next/navigation", () => ({ useRouter: () => mockRouter }));
jest.mock("@/lib/actions/member/action", () => ({
  getBoardAccessAction: jest.fn(),
}));
jest.mock("sonner", () => ({
  toast: {
    error: (value: string) => mockToast(value),
    info: (...args: unknown[]) => mockInfo(...args),
  },
}));
jest.mock("react", () => ({
  ...jest.requireActual<typeof React>("react"),
  useEffect: (effect: EffectCallback) => mockEffects.push(effect),
  useRef: (current: unknown) => (mockRefs[mockRefIndex++] ??= { current }),
  useCallback: (value: unknown) => value,
  useState: (value: unknown) => [value, jest.fn()],
}));

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(getBoardAccessAction).mockReset();
  jest.useFakeTimers();
  mockEffects = [];
  mockRefs = [];
  mockRefIndex = 0;
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: new EventTarget(),
  });
  membersSignal.value = [];
  postsSignal.value = [
    { id: "draft", content: "Keep draft" },
  ] as typeof postsSignal.value;
});
afterEach(() => jest.useRealTimers());
function AccessHarness(boardId: Board["id"] = "board") {
  return useBoardAccess(boardId, Role.owner);
}
function mount(boardId: Board["id"] = "board") {
  mockRefIndex = 0;
  return AccessHarness(boardId);
}

it("coalesces refreshes and keeps drafts on roster updates and network failures", async () => {
  let resolve: (
    value: Awaited<ReturnType<typeof getBoardAccessAction>>
  ) => void = () => {};
  jest.mocked(getBoardAccessAction).mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      })
  );
  const access = mount();
  mockEffects[0]();
  const first = access.refresh();
  const second = access.refresh();
  expect(getBoardAccessAction).toHaveBeenCalledTimes(1);
  resolve({ role: Role.member, members: [] });
  await Promise.all([first, second]);
  expect(postsSignal.value[0].content).toBe("Keep draft");
  expect(mockRouter.refresh).toHaveBeenCalledTimes(1);
  jest.mocked(getBoardAccessAction).mockRejectedValueOnce(new Error("offline"));
  await access.refresh();
  expect(mockRouter.replace).not.toHaveBeenCalled();
  expect(postsSignal.value[0].content).toBe("Keep draft");
  expect(mockToast).toHaveBeenCalled();
});

it("clears protected data and leaves on confirmed denial", async () => {
  jest.mocked(getBoardAccessAction).mockResolvedValue(null);
  const access = mount();
  mockEffects[0]();
  await access.refresh();
  expect(postsSignal.value).toEqual([]);
  expect(membersSignal.value).toEqual([]);
  expect(mockRouter.replace).toHaveBeenCalledWith("/board");
  expect(mockInfo).toHaveBeenCalledWith("Your board access has ended.", {
    id: "board-access-ended",
  });
});

it("ignores an old response after board navigation or unmount", async () => {
  let resolve: (
    value: Awaited<ReturnType<typeof getBoardAccessAction>>
  ) => void = () => {};
  jest.mocked(getBoardAccessAction).mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      })
  );
  const access = mount();
  const cleanup = mockEffects[0]();
  const pending = access.refresh();
  if (typeof cleanup === "function") cleanup();
  resolve(null);
  await pending;
  expect(postsSignal.value[0].content).toBe("Keep draft");
  expect(mockRouter.replace).not.toHaveBeenCalled();
});

jest.mock("nanoid", () => ({ nanoid: () => "unused" }));

it("announces one error per outage and resets after recovery", async () => {
  const access = mount();
  mockEffects[0]();
  jest.mocked(getBoardAccessAction).mockRejectedValue(new Error("offline"));
  await access.refresh();
  await access.refresh();
  expect(mockToast).toHaveBeenCalledTimes(1);
  jest
    .mocked(getBoardAccessAction)
    .mockResolvedValueOnce({ role: Role.owner, members: [] });
  await access.refresh();
  await access.refresh();
  expect(mockToast).toHaveBeenCalledTimes(2);
});

it("refreshes on focus and every 60 seconds and removes both triggers on cleanup", async () => {
  jest
    .mocked(getBoardAccessAction)
    .mockResolvedValue({ role: Role.owner, members: [] });
  const access = mount();
  const cleanup = mockEffects[0]();
  window.dispatchEvent(new Event("focus"));
  await access.refresh();
  jest.advanceTimersByTime(60_000);
  await access.refresh();
  expect(getBoardAccessAction).toHaveBeenCalledTimes(2);
  if (typeof cleanup === "function") cleanup();
  window.dispatchEvent(new Event("focus"));
  jest.advanceTimersByTime(60_000);
  expect(getBoardAccessAction).toHaveBeenCalledTimes(2);
});

it("does not apply the previous board's response after navigation", async () => {
  let resolve: (
    value: Awaited<ReturnType<typeof getBoardAccessAction>>
  ) => void = () => {};
  jest.mocked(getBoardAccessAction).mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      })
  );
  const old = mount("old-board");
  const cleanup = mockEffects[0]();
  const pending = old.refresh();
  if (typeof cleanup === "function") cleanup();
  const current = mount("new-board");
  mockEffects.at(-1)?.();
  jest
    .mocked(getBoardAccessAction)
    .mockResolvedValueOnce({ role: Role.owner, members: [] });
  await current.refresh();
  resolve(null);
  await pending;
  expect(mockRouter.replace).not.toHaveBeenCalled();
  expect(postsSignal.value[0].content).toBe("Keep draft");
});

it("reads current access after returning to a board with an old request pending", async () => {
  let resolveOld: (
    value: Awaited<ReturnType<typeof getBoardAccessAction>>
  ) => void = () => {};
  const member = {
    id: "new-direct",
    userId: "new-user",
    username: "New user",
    role: Role.member,
    directRole: Role.member,
    teamRole: null,
    teamId: null,
    teamName: null,
  } as const;
  jest
    .mocked(getBoardAccessAction)
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOld = resolve;
        })
    )
    .mockResolvedValueOnce({ role: Role.owner, members: [member] });

  const firstVisit = mount("board-a");
  const leaveFirstVisit = mockEffects.at(-1)?.();
  const oldRequest = firstVisit.refresh();
  if (typeof leaveFirstVisit === "function") leaveFirstVisit();
  mount("board-b");
  const leaveOtherBoard = mockEffects.at(-1)?.();
  if (typeof leaveOtherBoard === "function") leaveOtherBoard();
  const currentVisit = mount("board-a");
  mockEffects.at(-1)?.();

  const reconciliation = currentVisit.refreshAfterMutation();
  resolveOld(null);
  await Promise.all([oldRequest, reconciliation]);

  expect(membersSignal.value).toEqual([member]);
  expect(postsSignal.value[0].content).toBe("Keep draft");
  expect(mockRouter.replace).not.toHaveBeenCalled();
});

it.each(["response", "failure"])(
  "reconciles completed mutations after a pending old %s",
  async (outcome) => {
    type Snapshot = Awaited<ReturnType<typeof getBoardAccessAction>>;
    let resolveOld: (value: Snapshot) => void = () => {};
    let rejectOld: (reason: Error) => void = () => {};
    let resolveNew: (value: Snapshot) => void = () => {};
    jest
      .mocked(getBoardAccessAction)
      .mockImplementationOnce(
        () =>
          new Promise((resolve, reject) => {
            resolveOld = resolve;
            rejectOld = reject;
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveNew = resolve;
          })
      );
    const member = {
      id: "new-direct",
      userId: "new-user",
      username: "New user",
      role: Role.member,
      directRole: Role.member,
      teamRole: null,
      teamId: null,
      teamName: null,
    } as const;
    const access = mount();
    mockEffects[0]();
    const background = access.refresh();
    // The server write has now committed, while the older read is still pending.
    const reconciliation = access.refreshAfterMutation();
    const secondMutation = access.refreshAfterMutation();
    let reconciled = false;
    void reconciliation.then(() => {
      reconciled = true;
    });
    if (outcome === "response") resolveOld({ role: Role.guest, members: [] });
    else rejectOld(new Error("old request failed"));
    await Promise.resolve();
    await Promise.resolve();
    expect(getBoardAccessAction).toHaveBeenCalledTimes(2);
    expect(reconciled).toBe(false);
    expect(mockRouter.refresh).not.toHaveBeenCalled();
    expect(mockToast).not.toHaveBeenCalled();
    resolveNew({ role: Role.owner, members: [member] });
    await Promise.all([background, reconciliation, secondMutation]);
    expect(membersSignal.value).toEqual([member]);
    expect(postsSignal.value[0].content).toBe("Keep draft");
  }
);

it("starts a fresh read after a mutation when no request is pending", async () => {
  jest
    .mocked(getBoardAccessAction)
    .mockResolvedValue({ role: Role.owner, members: [] });
  const access = mount();
  mockEffects[0]();
  await access.refresh();
  await access.refreshAfterMutation();
  expect(getBoardAccessAction).toHaveBeenCalledTimes(2);
  expect(postsSignal.value[0].content).toBe("Keep draft");
});
