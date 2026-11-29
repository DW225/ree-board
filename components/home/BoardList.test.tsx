import { renderToStaticMarkup } from "react-dom/server";
import BoardList from "./BoardList";
import {
  boardsSignal,
  boardFilterSignal,
  boardVisibilityFilterSignal,
  boardDateFilterSignal,
  boardStatusFilterSignal,
  resetAllFilters,
} from "@/lib/signal/boardSignals";
import { BoardState } from "@/lib/constants/board";
import { Role } from "@/lib/constants/role";
import type { BoardWithRole } from "@/lib/types/board";

jest.mock(
  "./BoardCard",
  () =>
    function MockBoard({ board }: { board: BoardWithRole }) {
      return <p>{board.title}</p>;
    }
);
jest.mock(
  "./BoardListItem",
  () =>
    function MockBoard({ board }: { board: BoardWithRole }) {
      return <p>{board.title}</p>;
    }
);
afterEach(() => {
  boardsSignal.value = [];
  resetAllFilters();
});
it("keeps team boards independent of dashboard filters and preserves those choices", () => {
  boardsSignal.value = [
    {
      id: "board",
      teamId: "team",
      visibility: "team",
      title: "Team retro",
      creator: "user",
      role: Role.owner,
      state: BoardState.active,
      createdAt: new Date("2020-01-01"),
      updatedAt: new Date("2020-01-01"),
      description: null,
    },
  ];
  boardFilterSignal.value = "Unrelated search";
  boardVisibilityFilterSignal.value = "private";
  boardDateFilterSignal.value = "thisWeek";
  boardStatusFilterSignal.value = [BoardState.archived];
  expect(renderToStaticMarkup(<BoardList teamId="team" />)).toContain(
    "Team retro"
  );
  const dashboard = renderToStaticMarkup(<BoardList />);
  expect(dashboard).not.toContain("Team retro");
  expect(dashboard).toContain("No boards match your filters.");
  expect(boardFilterSignal.value).toBe("Unrelated search");
  expect(boardVisibilityFilterSignal.value).toBe("private");
  expect(boardDateFilterSignal.value).toBe("thisWeek");
  expect(boardStatusFilterSignal.value).toEqual([BoardState.archived]);
});

it.each([true, false])(
  "shows the empty-team message for canCreate=%s",
  (canCreate) => {
    const html = renderToStaticMarkup(
      <BoardList teamId="team" canCreate={canCreate} />
    );
    if (canCreate) {
      expect(html).toContain("No boards yet. Create one to get started.");
      expect(html).toContain("Create new board");
    } else {
      expect(html).toContain("No boards yet.");
      expect(html).not.toContain("Create new board");
      expect(html).not.toContain("Create one to get started.");
    }
  }
);
