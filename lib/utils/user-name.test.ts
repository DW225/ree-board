import { resolveUserName } from "./user-name";
import type * as UserNameModule from "./user-name";

it.each([
  ["𠮷野 太郎", "𠮷太"],
  ["Jane Doe", "JD"],
  ["山田 太郎", "山太"],
  ["E\u0301lodie Martin", "ÉM"],
  ["Élodie Martin", "ÉM"],
  ["X\u0301avier Martin", "X\u0301M"],
  ["👩🏽‍💻 Developer", "👩🏽‍💻D"],
])("preserves Unicode characters in initials for %s", (name, initials) => {
  expect(resolveUserName({ user_metadata: { name } }).initials).toBe(initials);
});

it("loads without Intl.Segmenter and keeps code points and combining marks", () => {
  const originalSegmenter = Intl.Segmenter;
  Object.defineProperty(Intl, "Segmenter", { value: undefined });

  try {
    jest.isolateModules(() => {
      const { resolveUserName: resolveWithoutSegmenter } =
        jest.requireActual<typeof UserNameModule>("./user-name");
      const names = [
        "Jane Doe",
        "𠮷野 太郎",
        "E\u0301lodie Martin",
        "Élodie Martin",
        "X\u0301avier Martin",
        "👩🏽‍💻 Developer",
        "",
      ];

      expect(
        names.map(
          (name) =>
            resolveWithoutSegmenter({ user_metadata: { name } }).initials
        )
      ).toEqual(["JD", "𠮷太", "ÉM", "ÉM", "X\u0301M", "👩D", ""]);
    });
  } finally {
    Object.defineProperty(Intl, "Segmenter", { value: originalSegmenter });
  }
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
