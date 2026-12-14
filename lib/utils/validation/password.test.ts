import { getPasswordStrengthScore, PasswordSchema } from "./password";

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
