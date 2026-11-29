import BoardContentWrapper from "./BoardContentWrapper";
import { getBoardAccessAction } from "@/lib/actions/member/action";
import { fetchPostsByBoardID } from "@/lib/db/post";
import { fetchTasks } from "@/lib/db/task";

jest.mock("next/dynamic", () => () => () => null);
jest.mock("next/navigation", () => ({
  redirect: () => {
    throw new Error("Redirected");
  },
}));
jest.mock("@/lib/dal", () => ({
  verifySession: async () => ({ userId: "actor", isGuest: false }),
}));
jest.mock("@/lib/actions/member/action", () => ({
  getBoardAccessAction: jest.fn(),
}));
jest.mock("@/lib/db/post", () => ({
  fetchPostsByBoardID: jest.fn(async () => []),
}));
jest.mock("@/lib/db/task", () => ({ fetchTasks: jest.fn(async () => []) }));
jest.mock("@/lib/db/vote", () => ({
  fetchUserVotedPost: jest.fn(async () => []),
}));
it("denies access before loading any protected board contents", async () => {
  jest.mocked(getBoardAccessAction).mockResolvedValue(null);
  await expect(BoardContentWrapper({ boardId: "board" })).rejects.toThrow(
    "Redirected"
  );
  expect(fetchPostsByBoardID).not.toHaveBeenCalled();
  expect(fetchTasks).not.toHaveBeenCalled();
});
