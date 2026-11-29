"use server";

import { Role } from "@/lib/constants/role";
import { createBoard, deleteBoard, updateBoard } from "@/lib/db/board";
import type { Board, NewBoard } from "@/lib/types/board";
import type { User } from "@/lib/types/user";
import {
  boardDetailsSchema,
  boardAssignmentSchema,
  boardIdSchema,
  boardStateSchema,
  boardTitleSchema,
  emailListSchema,
} from "@/lib/utils/validation";
import { actionWithAuth, rbacWithAuth } from "../actionWithAuth";

export const createBoardAction = async (
  board: NewBoard,
  membersEmails: User["email"][]
) =>
  actionWithAuth(async (userId, session) => {
    // Validate client-supplied board ID format
    boardIdSchema.parse(board.id);

    // Server-side validation
    const validatedTitle = boardTitleSchema.parse(board.title);
    const assignment = boardAssignmentSchema.parse({
      visibility: board.visibility,
      teamId: board.teamId,
    });
    const validatedEmails = emailListSchema.parse(membersEmails);

    const boardID = await createBoard(
      {
        ...board,
        title: validatedTitle,
        state: boardStateSchema.parse(board.state),
        ...assignment,
        creator: userId,
      },
      userId,
      session.isGuest,
      validatedEmails
    );

    return boardID;
  });

export const deleteBoardAction = async (rawBoardId: Board["id"]) => {
  const boardId = boardIdSchema.parse(rawBoardId);
  return rbacWithAuth(
    boardId,
    async (userId, _role, session) => {
      return deleteBoard(boardId, userId, session.isGuest);
    },
    Role.owner
  );
};

export const updateBoardAction = async (
  boardId: Board["id"],
  details: Partial<
    Pick<Board, "title" | "description" | "visibility" | "teamId">
  >
) =>
  rbacWithAuth(
    boardIdSchema.parse(boardId),
    async (userId, _role, session) => {
      return updateBoard(
        boardId,
        boardDetailsSchema.parse(details),
        userId,
        session.isGuest
      );
    },
    Role.owner
  );
