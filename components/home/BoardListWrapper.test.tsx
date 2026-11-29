import BoardListWrapper from "./BoardListWrapper";
import { fetchBoards } from "@/lib/db/board";
jest.mock("@/lib/db/board", () => ({ fetchBoards: jest.fn(async () => []) }));
jest.mock("./BoardList", () => () => null);
jest.mock("./HomeProvider", () => () => null);
it("passes authoritative session guest status to the board list query", async () => {
  await BoardListWrapper({ userId: "actor", sessionIsGuest: true });
  expect(fetchBoards).toHaveBeenCalledWith("actor", true);
});
