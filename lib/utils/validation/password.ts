import { z } from "zod";

const minPasswordLength = 8;

// Check character types on the first line and length on the full input.
const characterRequirements = [
  /^.*[a-z]/,
  /^.*[A-Z]/,
  /^.*\d/,
  /^.*[!@#$%^&*(),.?":{}|<>\-_~/\\';=+[\]]/,
];

export function getPasswordStrengthScore(password: string): number {
  let score = password.length >= minPasswordLength ? 1 : 0;
  for (const pattern of characterRequirements) {
    if (pattern.test(password)) score++;
  }
  return score;
}

// Stop at the first missing character type so the form gets one error for the group.
export const PasswordSchema = characterRequirements.reduce(
  (schema, pattern) =>
    schema.regex(pattern, {
      abort: true,
      error:
        "Password must contain at least one lowercase letter, one uppercase letter, one digit, and one symbol",
    }),
  z
    .string()
    .min(
      minPasswordLength,
      `Password must be at least ${minPasswordLength} characters long`
    )
);
