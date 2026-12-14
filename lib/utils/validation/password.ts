import { z } from "zod";

const passwordSymbol = /[!@#$%^&*(),.?":{}|<>\-_~/\\';=+[\]]/;

export function getPasswordStrengthScore(password: string): number {
  // The schema checks length on the full input, but its lookaheads stop at a line break.
  const firstLine = /^.*/.exec(password)?.[0] ?? "";
  let score = 0;
  if (password.length >= 8) score++;
  if (/[a-z]/.test(firstLine)) score++;
  if (/[A-Z]/.test(firstLine)) score++;
  if (/\d/.test(firstLine)) score++;
  if (passwordSymbol.test(firstLine)) score++;
  return score;
}

/**
 * Shared password validation schema
 *
 * Requirements:
 * - Minimum 8 characters
 * - At least one lowercase letter
 * - At least one uppercase letter
 * - At least one digit
 * - At least one special symbol
 */
export const PasswordSchema = z
  .string()
  .min(8, "Password must be at least 8 characters long")
  .regex(
    new RegExp(
      String.raw`^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*${passwordSymbol.source})`
    ),
    "Password must contain at least one lowercase letter, one uppercase letter, one digit, and one symbol"
  );
