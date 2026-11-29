import { TEAM_ERROR_MESSAGES } from "@/lib/constants/team";
import type { TeamActionResult } from "@/lib/types/team";

export class TeamFeedbackError extends Error {}

export function teamData<T>(result: TeamActionResult<T>): T {
  if (!result.success)
    throw new TeamFeedbackError(TEAM_ERROR_MESSAGES[result.error]);
  return result.data;
}
