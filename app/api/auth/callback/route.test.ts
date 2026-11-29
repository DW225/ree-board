/// <reference types="jest" />
import { GET } from "./route";

const mockExchange = jest.fn(async () => ({ error: null }));
const mockVerify = jest.fn(async (): Promise<{ error: Error | null }> => ({
  error: null,
}));

jest.mock("@/lib/utils/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      exchangeCodeForSession: mockExchange,
      verifyOtp: mockVerify,
    },
  }),
}));

afterEach(() => jest.restoreAllMocks());
beforeEach(() => jest.clearAllMocks());

it.each([
  "token_hash=prefix&token_hash=issued&type=email",
  "token_hash=issued&type=recovery&type=email",
  "code=prefix&token_hash=issued&type=email",
  "code=first&code=second",
  "code=test&next=%2Fboard&next=%2Fprofile",
  "token_hash=issued&type=email&return_to=first&return_to=second",
  "token_hash=issued&type=email&next=%2Fprofile&return_to=https%3A%2F%2Fboard.example%2Fapi%2Fauth%2Fcallback%3Fnext%3D%2Fboard",
])(
  "rejects ambiguous callback input without authenticating (%#)",
  async (query) => {
    const response = await GET(
      new Request(`https://board.example/api/auth/callback?${query}`)
    );
    expect(
      new URL(response.headers.get("location")!).searchParams.get("error")
    ).toBe("auth_callback_error");
    expect(mockExchange).not.toHaveBeenCalled();
    expect(mockVerify).not.toHaveBeenCalled();
  }
);

it("uses only the continuation from the local confirmation return URL", async () => {
  const next = `/team/invite/${"p".repeat(24)}`;
  const returnTo = `https://board.example/api/auth/callback?next=${encodeURIComponent(next)}`;
  const response = await GET(
    new Request(
      `https://board.example/api/auth/callback?token_hash=issued&type=email&return_to=${encodeURIComponent(returnTo)}`
    )
  );
  expect(new URL(response.headers.get("location")!).pathname === next).toBe(
    true
  );
  expect(mockVerify).toHaveBeenCalledWith({
    token_hash: "issued",
    type: "email",
  });
  expect(mockExchange).not.toHaveBeenCalled();
});

it("preserves the canonical invitation continuation when Auth verification fails", async () => {
  const next = `/team/invite/${"p".repeat(24)}`;
  const returnTo = `https://board.example/api/auth/callback?next=${encodeURIComponent(next)}`;
  mockVerify.mockResolvedValueOnce({ error: new Error("Expired test code") });
  const response = await GET(
    new Request(
      `https://board.example/api/auth/callback?token_hash=issued&type=email&return_to=${encodeURIComponent(returnTo)}`
    )
  );
  const destination = new URL(response.headers.get("location")!);
  expect(destination.searchParams.get("error")).toBe("auth_callback_error");
  expect(destination.searchParams.get("next") === next).toBe(true);
  expect(mockVerify).toHaveBeenCalledTimes(1);
  expect(mockExchange).not.toHaveBeenCalled();
});

it.each([
  "https://outside.invalid/api/auth/callback?next=/board",
  "https://board.example/another?next=/board",
  "https://user@board.example/api/auth/callback?next=/board",
  "https://board.example/api/auth/callback?next=/board#fragment",
  "https://board.example/api/auth/callback?next=/board&next=/profile",
  "https://board.example/api/auth/callback?token_hash=prefix&next=/board",
  "https://board.example/api/auth/callback?code=prefix&next=/board",
  "https://board.example/api/auth/callback?type=recovery&next=/board",
  "https://board.example/api/auth/callback?other=value&next=/board",
  "https://board.example/api/auth/callback?next=https://outside.invalid",
])(
  "rejects a non-canonical confirmation return URL without authenticating (%#)",
  async (returnTo) => {
    jest.spyOn(console, "warn").mockImplementation();
    const response = await GET(
      new Request(
        `https://board.example/api/auth/callback?token_hash=issued&type=email&return_to=${encodeURIComponent(returnTo)}`
      )
    );
    expect(
      new URL(response.headers.get("location")!).searchParams.get("error")
    ).toBe("auth_callback_error");
    expect(mockExchange).not.toHaveBeenCalled();
    expect(mockVerify).not.toHaveBeenCalled();
  }
);

it.each(["code=test", "token_hash=test&type=email"])(
  "keeps %s redirects on the application origin",
  async (auth) => {
    jest.spyOn(console, "warn").mockImplementation();
    for (const next of [
      "/\t/evil.example",
      "/\n/evil.example",
      "/\r/evil.example",
      "//evil.example",
      "/\\evil.example",
      "/\u0000/evil.example",
    ]) {
      const response = await GET(
        new Request(
          `https://board.example/api/auth/callback?${auth}&next=${encodeURIComponent(next)}`
        )
      );
      expect(response.headers.get("location")).toBe(
        "https://board.example/board"
      );
    }
  }
);

it("preserves a safe destination with query and fragment", async () => {
  const response = await GET(
    new Request(
      "https://board.example/api/auth/callback?code=test&next=%2Fboard%2Fone%3Fview%3Dall%23posts"
    )
  );
  expect(response.headers.get("location")).toBe(
    "https://board.example/board/one?view=all#posts"
  );
});

it.each(["code=test", "token_hash=test&type=email"])(
  "returns %s to the team invitation without joining",
  async (auth) => {
    const next = `/team/invite/${"p".repeat(24)}`;
    const response = await GET(
      new Request(
        `https://board.example/api/auth/callback?${auth}&next=${encodeURIComponent(next)}`
      )
    );
    expect(new URL(response.headers.get("location")!).pathname === next).toBe(
      true
    );
  }
);

it.each(["code=test&type=recovery", "token_hash=test&type=recovery"])(
  "keeps %s on password recovery even with an invite destination",
  async (auth) => {
    const response = await GET(
      new Request(
        `https://board.example/api/auth/callback?${auth}&next=${encodeURIComponent(`/team/invite/${"p".repeat(24)}`)}`
      )
    );
    expect(new URL(response.headers.get("location")!).pathname).toBe(
      "/reset-password"
    );
  }
);

it("preserves a safe invitation destination on an invalid callback for retry", async () => {
  const next = `/team/invite/${"p".repeat(24)}`;
  const response = await GET(
    new Request(
      `https://board.example/api/auth/callback?next=${encodeURIComponent(next)}`
    )
  );
  const location = new URL(response.headers.get("location")!);
  expect(location.searchParams.get("error")).toBe("auth_callback_error");
  expect(location.searchParams.get("next") === next).toBe(true);
});
