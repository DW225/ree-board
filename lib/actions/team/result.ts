import { TeamOperationError } from "@/lib/db/teamError";
import type { TeamActionResult } from "@/lib/types/team";
import { ZodError } from "zod";

export async function teamResult<T>(
  operation: () => Promise<T>
): Promise<TeamActionResult<T>> {
  try {
    return { success: true, data: await operation() };
  } catch (cause) {
    if (cause instanceof TeamOperationError)
      return { success: false, error: cause.code };
    if (cause instanceof ZodError)
      return { success: false, error: "invalid_input" };
    return { success: false, error: "internal" };
  }
}
