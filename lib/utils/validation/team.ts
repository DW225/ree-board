import { TEAM_LINK_EXPIRATION_HOURS, TEAM_ROLES } from "@/lib/constants/team";
import { z } from "zod";

export const TeamNameSchema = z.string().trim().min(1).max(100);
export const TeamRoleSchema = z.enum(TEAM_ROLES);
export const TeamIdSchema = z.string().trim().min(1);
export const TeamLinkExpirySchema = z.union(
  TEAM_LINK_EXPIRATION_HOURS.map((hours) => z.literal(hours))
);

export const CreateTeamLinkSchema = z.strictObject({
  teamId: TeamIdSchema,
  expirationHours: TeamLinkExpirySchema,
});

export const JoinTeamLinkSchema = z.strictObject({
  token: z.string().trim().min(1),
});

export const TeamDeletionInputSchema = z
  .strictObject({
    teamId: TeamIdSchema,
    mode: z.enum(["personal", "delete"]),
    expectedBoardIds: z
      .array(TeamIdSchema)
      .refine(
        (ids) => new Set(ids).size === ids.length,
        "Board IDs must be unique."
      ),
    confirmationName: TeamNameSchema.optional(),
  })
  .refine(
    (input) =>
      input.mode !== "delete" ||
      input.expectedBoardIds.length === 0 ||
      input.confirmationName !== undefined,
    {
      message: "Enter the team name to confirm deletion.",
      path: ["confirmationName"],
    }
  );
