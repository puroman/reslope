/** How many seconds a busy server asks to wait. A minute if it does not say it, as servers up to 0.3.9, or says no useful number. */
export function secondsToWait({ headers }: { headers: { get(name: string): string | null } }) {
  const seconds = Math.ceil(Number(headers.get("retry-after")));
  return seconds > 0 && seconds < Infinity ? seconds : 60;
}
