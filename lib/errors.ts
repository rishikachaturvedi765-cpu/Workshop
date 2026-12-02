export class FriendlyApiError extends Error {
  public readonly statusCode: number;

  constructor(statusCode: number, friendlyMessage: string, cause?: unknown) {
    super(friendlyMessage);
    this.name = "FriendlyApiError";
    this.statusCode = statusCode;
    if (cause !== undefined) {
      (this as Error & { cause?: unknown }).cause = cause;
    }
  }
}

export function toFriendlyErrorMessage(err: unknown): string {
  if (err instanceof FriendlyApiError) {
    return err.message;
  }

  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();

  if (lower.includes("401") || lower.includes("unauthorized") || lower.includes("api key")) {
    return "Your API key looks wrong";
  }
  if (lower.includes("429") || lower.includes("rate limit") || lower.includes("resource_exhausted")) {
    return "Too many requests, wait a minute";
  }
  if (lower.includes("402") || lower.includes("insufficient_credits") || lower.includes("free_allowance")) {
    return "Daily free limit reached";
  }
  if (
    lower.includes("fetch failed") ||
    lower.includes("enotfound") ||
    lower.includes("econnrefused") ||
    lower.includes("timeout") ||
    lower.includes("aborted")
  ) {
    return "Couldn't reach TinyFish";
  }

  return "Something went wrong while scanning opportunities. Please try again.";
}
