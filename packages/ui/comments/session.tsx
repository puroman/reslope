import { createContext, useContext } from "react";

type Session = {
  auth: { user: { id: string } | null; oidcEnabled: boolean; loading: boolean };
  replaceBrowserUrl: (url: string | URL) => void;
};
export const CommentSession = createContext<Session | null>(null);
export function useCommentSession() {
  const session = useContext(CommentSession);
  if (!session) throw new Error("Missing comment session");
  return session;
}
