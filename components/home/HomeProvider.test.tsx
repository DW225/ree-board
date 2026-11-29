import { renderToStaticMarkup } from "react-dom/server";
import { useEffect } from "react";
import type * as React from "react";
import type * as Signals from "@preact/signals-react";
import { signal, useSignal } from "@preact/signals-react";
import type { EffectCallback } from "react";
import type { Team } from "@/lib/types/team";
import type { BoardWithRole } from "@/lib/types/board";
import { Role } from "@/lib/constants/role";
import { BoardState } from "@/lib/constants/board";
import {
  addBoard,
  boardsSignal,
  resetAllFilters,
} from "@/lib/signal/boardSignals";
import HomeProvider from "./HomeProvider";

jest.mock("react", () => ({
  ...jest.requireActual<typeof React>("react"),
  useEffect: jest.fn(),
}));
jest.mock("@preact/signals-react", () => ({
  ...jest.requireActual<typeof Signals>("@preact/signals-react"),
  useSignal: jest.fn(),
}));
jest.mock("@preact/signals-react/runtime", () => ({ useSignals: jest.fn() }));
let effects: EffectCallback[];
let initialized: ReturnType<typeof signal<Team["id"] | null | undefined>>;
const board: BoardWithRole = {
  id: "board",
  teamId: "team",
  visibility: "team",
  title: "Retro",
  creator: "user",
  role: Role.owner,
  state: BoardState.active,
  createdAt: new Date(),
  updatedAt: new Date(),
  description: null,
};
beforeEach(() => {
  effects = [];
  initialized = signal<Team["id"] | null | undefined>(null);
  jest.mocked(useSignal).mockReturnValue(initialized);
  jest.mocked(useEffect).mockImplementation((effect) => {
    effects.push(effect);
  });
});
afterEach(() => {
  boardsSignal.value = [];
  resetAllFilters();
  jest.clearAllMocks();
});
function render(initialBoards: BoardWithRole[], teamId?: Team["id"]) {
  return renderToStaticMarkup(
    <HomeProvider initialBoards={initialBoards} teamId={teamId}>
      <p>Surviving board controls</p>
    </HomeProvider>
  );
}
it("keeps one native output while loading and gates a changed scope before old rows can appear", () => {
  expect(render([board], "team")).toContain("Loading boards...");
  expect(render([board], "team")).not.toContain("Surviving board controls");
  effects.at(-1)?.();
  expect(render([board], "team")).toContain("Surviving board controls");
  expect(render([board], "team")).toContain("1 board loaded.");
  const next = render([], "other");
  expect(next).toContain("<output");
  expect(next).toContain("Loading boards...");
  expect(next).not.toContain("Surviving board controls");
  effects.at(-1)?.();
  expect(render([], "other")).toContain("0 boards loaded.");
});
it("keeps same-scope controls mounted while a replacement array is installed", () => {
  const original = [board];
  render(original, "team");
  effects.at(-1)?.();
  const replacement = [{ ...board, title: "Updated retro" }];
  expect(render(replacement, "team")).toContain("Surviving board controls");
  effects.at(-1)?.();
  expect(boardsSignal.value[0].title).toBe("Updated retro");
  expect(render(replacement, "team")).toContain("Surviving board controls");
});

it("announces only the selected team's boards after other boards are added", () => {
  const initialBoards = [board];
  render(initialBoards, "team");
  effects.at(-1)?.();
  addBoard({ ...board, id: "personal", visibility: "private", teamId: null });
  addBoard({ ...board, id: "other-team", teamId: "other" });

  expect(render(initialBoards, "team")).toContain("1 board loaded.");
});
