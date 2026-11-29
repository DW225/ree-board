import type { TeamErrorCode } from "@/lib/constants/team";
import { TEAM_ERROR_MESSAGES } from "@/lib/constants/team";

export class TeamOperationError extends Error {
  constructor(readonly code: TeamErrorCode) {
    super(TEAM_ERROR_MESSAGES[code]);
    this.name = "TeamOperationError";
  }
}
