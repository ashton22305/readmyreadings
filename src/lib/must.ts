/** A value that has to be there. If it isn't, something is wrong with the file or the code, so stop and say what. */
export function must<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new Error(`Missing ${what}`);
  return value;
}
