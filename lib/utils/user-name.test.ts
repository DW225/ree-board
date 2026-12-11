import { resolveUserName } from "./user-name";

it.each([
  ["𠮷野 太郎", "𠮷太"],
  ["Jane Doe", "JD"],
  ["山田 太郎", "山太"],
])("preserves Unicode characters in initials for %s", (name, initials) => {
  expect(resolveUserName({ user_metadata: { name } }).initials).toBe(initials);
});

it("prefers the full name and keeps a separate display name", () => {
  expect(
    resolveUserName(
      {
        user_metadata: {
          full_name: "  Jane\tDoe Smith  ",
          name: "Provider Name",
          display_name: "  JD  ",
        },
        email: "email@example.com",
      },
      "Stored Name"
    )
  ).toEqual({
    fullName: "Jane\tDoe Smith",
    displayName: "JD",
    initials: "JD",
  });
});

it.each([undefined, null, "", "  ", 42, {}, []])(
  "uses the provider name when full_name and display_name are %j",
  (invalidName) => {
    expect(
      resolveUserName(
        {
          user_metadata: {
            full_name: invalidName,
            name: "  Jane Doe  ",
            display_name: invalidName,
          },
          email: "email@example.com",
        },
        "Stored Name"
      )
    ).toEqual({
      fullName: "Jane Doe",
      displayName: "Jane Doe",
      initials: "JD",
    });
  }
);

it("keeps the stored name ahead of the email fallback", () => {
  expect(
    resolveUserName(
      {
        user_metadata: { full_name: 42, name: {} },
        email: "email@example.com",
      },
      "  Guest_Test  "
    )
  ).toEqual({
    fullName: "Guest_Test",
    displayName: "Guest_Test",
    initials: "G",
  });
});

it("uses the email prefix for the name and initials", () => {
  expect(
    resolveUserName(
      {
        user_metadata: { full_name: "", name: false },
        email: "jane@example.com",
      },
      "  "
    )
  ).toEqual({ fullName: "jane", displayName: "jane", initials: "J" });
});

it.each([undefined, null, {}, { user_metadata: null, email: "" }])(
  "leaves missing names empty for the caller's guest labels: %j",
  (user) => {
    expect(resolveUserName(user)).toEqual({
      fullName: "",
      displayName: "",
      initials: "",
    });
  }
);
