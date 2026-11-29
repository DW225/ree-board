import {
  CreateTeamLinkSchema,
  JoinTeamLinkSchema,
  TeamDeletionInputSchema,
  TeamIdSchema,
  TeamLinkExpirySchema,
  TeamNameSchema,
  TeamRoleSchema,
} from "./team";

it("trims team names and enforces the 1 to 100 character limit", () => {
  expect(TeamNameSchema.parse("  Retrospective team  ")).toBe(
    "Retrospective team"
  );
  expect(TeamNameSchema.parse("a".repeat(100))).toHaveLength(100);
  for (const name of ["", "   ", "a".repeat(101), null, 5]) {
    expect(TeamNameSchema.safeParse(name).success).toBe(false);
  }
});

it("accepts only the supported team roles, IDs, and expiry options", () => {
  expect(TeamRoleSchema.parse("owner")).toBe("owner");
  expect(TeamRoleSchema.parse("member")).toBe("member");
  expect(TeamRoleSchema.safeParse("guest").success).toBe(false);
  expect(TeamIdSchema.parse("team-123")).toBe("team-123");
  for (const id of ["", "   ", null, 1]) {
    expect(TeamIdSchema.safeParse(id).success).toBe(false);
  }
  for (const hours of [0, 1, 24, 168, 720]) {
    expect(TeamLinkExpirySchema.parse(hours)).toBe(hours);
  }
  for (const hours of [-1, 2, 0.5, "24", Infinity, null]) {
    expect(TeamLinkExpirySchema.safeParse(hours).success).toBe(false);
  }
});

it("accepts strict link creation and join inputs without client-supplied roles", () => {
  expect(
    CreateTeamLinkSchema.parse({ teamId: "team-123", expirationHours: 0 })
  ).toEqual({ teamId: "team-123", expirationHours: 0 });
  expect(JoinTeamLinkSchema.parse({ token: "opaque-link-token" })).toEqual({
    token: "opaque-link-token",
  });
  for (const role of ["owner", "member", "guest"]) {
    expect(
      CreateTeamLinkSchema.safeParse({
        teamId: "team-123",
        expirationHours: 1,
        role,
      }).success
    ).toBe(false);
    expect(
      JoinTeamLinkSchema.safeParse({ token: "opaque-link-token", role }).success
    ).toBe(false);
  }
  for (const token of ["", "   ", null, 123]) {
    expect(JoinTeamLinkSchema.safeParse({ token }).success).toBe(false);
  }
  expect(
    CreateTeamLinkSchema.safeParse({ teamId: "team-123", expirationHours: 2 })
      .success
  ).toBe(false);
  expect(
    CreateTeamLinkSchema.safeParse({ teamId: "", expirationHours: 1 }).success
  ).toBe(false);
});

it("validates team deletion mode, board snapshot IDs, and delete confirmation", () => {
  const input = { teamId: "team-123", expectedBoardIds: ["board-123"] };
  expect(TeamDeletionInputSchema.parse({ ...input, mode: "personal" })).toEqual(
    { ...input, mode: "personal" }
  );
  expect(
    TeamDeletionInputSchema.parse({
      ...input,
      mode: "delete",
      confirmationName: "  Retrospective team  ",
    })
  ).toEqual({
    ...input,
    mode: "delete",
    confirmationName: "Retrospective team",
  });
  expect(
    TeamDeletionInputSchema.safeParse({ ...input, mode: "delete" }).success
  ).toBe(false);
  expect(
    TeamDeletionInputSchema.safeParse({
      ...input,
      mode: "delete",
      confirmationName: " ",
    }).success
  ).toBe(false);
  expect(
    TeamDeletionInputSchema.safeParse({ ...input, mode: "unknown" }).success
  ).toBe(false);
  expect(
    TeamDeletionInputSchema.safeParse({
      ...input,
      mode: "personal",
      expectedBoardIds: [""],
    }).success
  ).toBe(false);
  expect(
    TeamDeletionInputSchema.safeParse({
      ...input,
      mode: "personal",
      expectedBoardIds: ["board-123", "board-123"],
    }).success
  ).toBe(false);
  expect(
    TeamDeletionInputSchema.safeParse({
      ...input,
      mode: "personal",
      role: "owner",
    }).success
  ).toBe(false);
  expect(
    TeamDeletionInputSchema.safeParse({
      teamId: "team-123",
      mode: "personal",
      expectedBoardIds: [],
    }).success
  ).toBe(true);
  expect(
    TeamDeletionInputSchema.safeParse({
      teamId: "team-123",
      mode: "delete",
      expectedBoardIds: [],
    }).success
  ).toBe(true);
});
