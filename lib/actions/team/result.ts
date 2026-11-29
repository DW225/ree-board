import { TeamOperationError } from "@/lib/db/teamError";
import type { TeamActionResult } from "@/lib/types/team";
import { ZodError } from "zod";

export async function teamResult<T>(
  operation: () => Promise<T>
): Promise<TeamActionResult<T>> {
  try {
    return { success: true, data: await operation() };
  } catch (cause) {
    return {
      success: false,
      error:
        cause instanceof TeamOperationError
          ? cause.code
          : cause instanceof ZodError
            ? "invalid_input"
            : "internal",
    };
  }
}
