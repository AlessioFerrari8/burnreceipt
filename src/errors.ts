/**
 * What: marks errors caused by the user's input or environment (exit code 1).
 * Why: the CLI must tell "bad flag / no data" (exit 1, short message) apart from
 * bugs (exit 2, stack trace) without introducing error classes.
 */

export function userError(message: string): Error {
  const err = new Error(message);
  err.name = 'UserError';
  return err;
}

export function isUserError(err: unknown): boolean {
  return err instanceof Error && err.name === 'UserError';
}
