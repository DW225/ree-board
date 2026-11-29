/// <reference types="jest" />
import { AblyPostChannel as PostChannel } from "./PostChannelComponent";
import { addPostTask, updatePostState } from "@/lib/signal/postSignals";
import type * as React from "react";

interface IncomingMessage {
  name?: string;
  data: unknown;
  extras?: unknown;
}
let mockReceive: (message: IncomingMessage) => void;
const mockUseChannel = jest.fn();
const mockAuthorize = jest.fn().mockResolvedValue(undefined);
const mockRefreshAccess = jest.fn().mockResolvedValue(undefined);
const mockConnectionListener = jest.fn();
let mockRevision = 0;
let mockOutage = { current: false };
const mockToastError = jest.fn();
jest.mock("sonner", () => ({
  toast: { error: (...args: unknown[]) => mockToastError(...args) },
}));
jest.mock(
  "ably/react",
  () => ({
    useAbly: () => ({
      auth: { authorize: mockAuthorize },
    }),
    useConnectionStateListener: (...args: unknown[]) =>
      mockConnectionListener(...args),
    useChannel: (channel: string, callback: typeof mockReceive) => {
      mockUseChannel(channel);
      mockReceive = callback;
    },
  }),
  { virtual: true }
);
jest.mock("ably/modular", () => ({ BaseRest: jest.fn(), FetchRequest: {} }), {
  virtual: true,
});
jest.mock("./PostProvider", () => ({
  useVotedPosts: jest.fn(),
  useBoardAccessContext: () => ({
    refresh: mockRefreshAccess,
    revision: mockRevision,
  }),
}));
jest.mock("react", () => ({
  ...jest.requireActual<typeof React>("react"),
  useEffect: jest.fn(),
  useMemo: <T>(factory: () => T) => factory(),
  useRef: () => mockOutage,
}));
jest.mock("@/lib/signal/postSignals", () => ({
  addPostTask: jest.fn(),
  updatePostState: jest.fn(),
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockAuthorize.mockResolvedValue(undefined);
  mockRevision = 0;
  mockOutage = { current: false };
  PostChannel({ boardId: "board-a", userId: "actor" });
  expect(mockUseChannel).toHaveBeenCalledWith("board:board-a");
});

it("announces Ably authorization failure once per outage and resets after recovery", async () => {
  const { useEffect } = await import("react");
  mockAuthorize.mockRejectedValue(new Error("offline"));
  async function refresh() {
    mockRevision += 1;
    PostChannel({ boardId: "board-a", userId: "actor" });
    jest.mocked(useEffect).mock.calls.at(-1)?.[0]();
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  await refresh();
  await refresh();
  expect(mockToastError).toHaveBeenCalledTimes(1);
  mockAuthorize.mockResolvedValueOnce(undefined);
  await refresh();
  await refresh();
  expect(mockToastError).toHaveBeenCalledTimes(2);
});

it("processes task creation without actor headers through the real processor", () => {
  mockReceive({
    name: "ACTION_CREATE",
    data: JSON.stringify({
      id: "task-a",
      postId: "post-a",
      boardId: "board-a",
    }),
  });
  expect(addPostTask).toHaveBeenCalledWith({
    id: "task-a",
    postId: "post-a",
    boardId: "board-a",
  });
});

it.each([
  undefined,
  null,
  {},
  { headers: null },
  { headers: 12 },
  { headers: { user: {} } },
  "invalid",
])("processes task state with missing or malformed extras %j", (extras) => {
  mockReceive({
    name: "ACTION_STATE_UPDATE",
    data: { postId: "post-a", state: 0 },
    extras,
  });
  expect(updatePostState).toHaveBeenCalledWith("post-a", 0);
});

it("still rejects invalid task payloads through Zod", () => {
  const error = jest
    .spyOn(console, "error")
    .mockImplementation(() => undefined);
  try {
    mockReceive({
      name: "ACTION_STATE_UPDATE",
      data: { postId: "post-a", state: "forged" },
    });
    expect(updatePostState).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalled();
  } finally {
    error.mockRestore();
  }
});

it("refreshes access on reconnect and renews Ably after a successful access refresh", async () => {
  const connected = mockConnectionListener.mock.calls[0][1] as () => void;
  connected();
  expect(mockRefreshAccess).toHaveBeenCalledTimes(1);
  mockRevision = 1;
  PostChannel({ boardId: "board-a", userId: "actor" });
  const { useEffect } = await import("react");
  jest.mocked(useEffect).mock.calls.at(-1)?.[0]();
  expect(mockAuthorize).toHaveBeenCalledTimes(1);
});
