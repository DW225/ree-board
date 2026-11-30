export const TEAM_ROLES = ["owner", "member"] as const;

export type TeamRole = (typeof TEAM_ROLES)[number];

export const TEAM_MEMBER_BATCH_LIMIT = 50;
export const TEAM_USER_SEARCH_LIMIT = 20;

export const TEAM_LINK_EXPIRATION_HOURS = [0, 1, 24, 168, 720] as const;

export const TEAM_DELETION_ERROR_MESSAGES = {
  owner_required: "Team owner access is required.",
  registered_required: "A registered account is required for teams.",
  not_found: "Team not found. Refresh the preview.",
  stale_boards:
    "The team's boards have changed. Refresh the preview before trying again.",
  stale_name:
    "The team name does not match. Refresh the preview and enter the current team name.",
  invalid_input:
    "The deletion request is not valid. Refresh the preview and try again.",
  internal: "Could not complete the request. Please try again.",
} as const;
export type TeamDeletionErrorCode = keyof typeof TEAM_DELETION_ERROR_MESSAGES;

export const TEAM_ERROR_MESSAGES = {
  registered_required: "A registered account is required for teams.",
  owner_required: "Team owner access is required.",
  last_owner: "The team must have at least one owner.",
  already_member: "The user is already a team member.",
  member_not_found: "Team member not found.",
  link_not_found: "Team link not found.",
  invalid_invitation:
    "The invitation link is invalid or expired. Ask a Team Owner for a new link.",
  invalid_input: "The request is not valid. Check the values and try again.",
  internal: "Could not complete the request. Please try again.",
} as const;
export type TeamErrorCode = keyof typeof TEAM_ERROR_MESSAGES;
