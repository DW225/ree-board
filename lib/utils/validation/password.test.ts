import { getPasswordStrengthScore, PasswordSchema } from "./password";

it.each(["Abcde1!", "abcdef1!", "ABCDEF1!", "Abcdefg!", "Abcdefg1"])(
  "withholds one point when %j misses one requirement",
  (input) => {
    expect(PasswordSchema.safeParse(input).success).toBe(false);
    expect(getPasswordStrengthScore(input)).toBe(4);
  }
);

it("reports a single character error when multiple types are missing", () => {
  const result = PasswordSchema.safeParse("abcdefgh");
  expect(result.error?.issues).toHaveLength(1);
  expect(getPasswordStrengthScore("abcdefgh")).toBe(2);
});

it.each(["€", "©", " ", "`", "\u2028!"])(
  "does not count %j as the required password symbol",
  (symbol) => {
    const input = `Example1${symbol}`;
    expect(PasswordSchema.safeParse(input).success).toBe(false);
    expect(getPasswordStrengthScore(input)).toBe(4);
  }
);

it.each(["!", "-", "[", "]", "\\", "€!"])(
  "counts an allowed password symbol in %j",
  (symbols) => {
    const input = `Example1${symbols}`;
    expect(PasswordSchema.safeParse(input).success).toBe(true);
    expect(getPasswordStrengthScore(input)).toBe(5);
  }
);
