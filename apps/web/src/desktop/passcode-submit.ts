import type { SubmitEvent } from "react";
import { useNavigate } from "react-router";

const failures: Record<number, string> = { 403: "wrong", 429: "slow" };

/**
 * Takes the place of `../passcode-submit.ts`: the app's window never loads a page from the server, so the form is sent by script.
 * Then the same address loads its data again. `e` names the failure, as in the address the server sends a plain form back to.
 */
export function usePasscodeSubmit() {
  const navigate = useNavigate();
  return async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const { action } = event.currentTarget, fields = Object.fromEntries(new FormData(event.currentTarget));
    const response = await fetch(action, {
      method: "POST", credentials: "same-origin", redirect: "error",
      headers: { "content-type": "application/json" }, body: JSON.stringify(fields),
    }).catch(() => null);
    const query = new URLSearchParams(window.location.search);
    query.delete("e");
    const failure = String(fields.passcode).trim() ? failures[response?.status ?? 0] : "empty";
    if (failure) query.set("e", failure);
    await navigate({ search: query.toString(), hash: window.location.hash }, { replace: true });
  };
}
