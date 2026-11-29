"use client";

import {
  boardSignalInitial,
  boardsSignal,
  sortedBoardsSignal,
} from "@/lib/signal/boardSignals";
import BoardListSkeleton from "./BoardListSkeleton";
import type { BoardWithRole } from "@/lib/types/board";
import type { Team } from "@/lib/types/team";
import type { FC, ReactNode } from "react";
import { useEffect } from "react";
import { batch, useSignal } from "@preact/signals-react";
import { useSignals } from "@preact/signals-react/runtime";

interface HomeProviderProps {
  children: ReactNode;
  initialBoards: BoardWithRole[];
  teamId?: Team["id"];
}

const HomeProvider: FC<HomeProviderProps> = ({
  children,
  initialBoards,
  teamId,
}) => {
  useSignals();
  const initializedScope = useSignal<Team["id"] | undefined | null>(null);
  useEffect(() => {
    batch(() => {
      boardSignalInitial(initialBoards);
      initializedScope.value = teamId;
    });
  }, [initialBoards, teamId, initializedScope]);

  const ready = initializedScope.value === teamId;
  const count = teamId
    ? boardsSignal.value.filter(
        (board) => board.visibility === "team" && board.teamId === teamId
      ).length
    : sortedBoardsSignal.value.length;
  const loadedMessage = `${count} ${count === 1 ? "board" : "boards"} loaded.`;

  return (
    <>
      <output aria-label="Board list status" className="sr-only">
        {ready ? loadedMessage : "Loading boards..."}
      </output>
      {ready ? (
        children
      ) : (
        <div aria-hidden="true">
          <BoardListSkeleton />
        </div>
      )}
    </>
  );
};

export default HomeProvider;
