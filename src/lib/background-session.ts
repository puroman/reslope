import type { Session } from "@/lib/types";

export interface PasscodeAdmission { shareId: string; binding: string; expiresAt: number }

// An explicitly anonymous job must stay anonymous even if it carries a cookie.
function binding<T>() {
  const byRequest = new WeakMap<Request, T>();
  return [(request: Request, value: T) => { byRequest.set(request, value); }, (request: Request) => byRequest.get(request)] as const;
}
const [bind, lookup] = binding<Session | null>();
export const bindBackgroundSession = bind;
export function backgroundSession(request: Request) {
  const session = lookup(request);
  return session === undefined ? undefined : { session };
}
export const [bindBackgroundPasscode, backgroundPasscode] = binding<PasscodeAdmission>();
export const [bindBackgroundShare, backgroundShare] = binding<string>();
