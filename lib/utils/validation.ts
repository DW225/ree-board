import {
  BOARD_DESCRIPTION_MAX_LENGTH,
  BOARD_VISIBILITIES,
  BoardState,
} from "@/lib/constants/board";
import { z } from "zod";
import { TeamIdSchema } from "./validation/team";
import type { Board } from "@/lib/types/board";

/**
 * Shared validation schemas for the application
 */

// Board ID validation (NanoID format: 21 chars, alphanumeric + _ and -)
export const boardIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{21}$/, "Invalid board ID format");

// Board validation
export const boardTitleSchema = z
  .string()
  .min(3, "Title must be at least 3 characters")
  .max(100, "Title must be less than 100 characters")
  .trim();

export const boardVisibilitySchema = z.enum(BOARD_VISIBILITIES);
export const boardStateSchema = z.union([
  z.literal(BoardState.active),
  z.literal(BoardState.archived),
]);
const hasValidAssignment = (
  input: Partial<Pick<Board, "visibility" | "teamId">>
) =>
  (input.visibility === undefined && input.teamId === undefined) ||
  (input.visibility === "private" && input.teamId === null) ||
  (input.visibility === "team" && typeof input.teamId === "string");

export const boardAssignmentSchema = z
  .object({
    visibility: boardVisibilitySchema.default("private"),
    teamId: TeamIdSchema.nullable().default(null),
  })
  .refine(
    hasValidAssignment,
    "Choose a team for Team access, or no team for Private access."
  );

export const boardDetailsSchema = z
  .object({
    title: z.string().trim().pipe(boardTitleSchema),
    description: z
      .string()
      .max(
        BOARD_DESCRIPTION_MAX_LENGTH,
        `Description must be at most ${BOARD_DESCRIPTION_MAX_LENGTH} characters`
      )
      .trim()
      .nullable()
      .transform((value) => value || null),
    visibility: boardVisibilitySchema,
    teamId: TeamIdSchema.nullable(),
  })
  .partial()
  .refine(
    (details) => Object.values(details).some((value) => value !== undefined),
    {
      message: "At least one board setting is required",
    }
  )
  .refine(
    hasValidAssignment,
    "Submit visibility and team ID together with a valid assignment."
  );

// Email validation
export const emailSchema = z
  .string("Please enter a valid email address")
  .trim()
  .toLowerCase()
  .pipe(z.email("Please enter a valid email address"));

// Multiple emails validation
export const emailListSchema = z.array(emailSchema);

// Validation helper functions
export function validateBoardTitle(title: string) {
  return boardTitleSchema.safeParse(title);
}

export function validateEmail(email: string) {
  return emailSchema.safeParse(email);
}

export function validateEmailList(emails: string[]) {
  return emailListSchema.safeParse(emails);
}
