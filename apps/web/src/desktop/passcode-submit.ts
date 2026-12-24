import { useState, type SubmitEvent } from "react";
import { useNavigate } from "react-router";
import type { PasscodeSubmit } from "../passcode-submit";

const failures: Record<number, string> = { 403: "wrong", 429: "slow" };

/**
 * Takes the place of `../passcode-submit.ts`: the app's window never loads a page from the server, so the form is sent by script.
 * Then the same address loads its data again. `e` names the failure, as in the address the server sends a plain form back to.
 */
export function usePasscodeSubmit(): PasscodeSubmit {
  const navigate = useNavigate();
  const [unavailable, setUnavailable] = useState(false);
  const onSubmit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const { action } = event.currentTarget, fields = Object.fromEntries(new FormData(event.currentTarget));
    const response = await fetch(action, {
      method: "POST", credentials: "same-origin", redirect: "error",
      headers: { "content-type": "application/json" }, body: JSON.stringify(fields),
    }).catch(() => null);
    const unanswered = !response || response.status >= 500;
    setUnavailable(unanswered);
    if (unanswered) return;
    const query = new URLSearchParams(window.location.search);
    query.delete("e");
    const failure = failures[response.status] ?? (String(fields.passcode).trim() ? undefined : "empty");
    if (failure) query.set("e", failure);
    await navigate({ search: query.toString(), hash: window.location.hash }, { replace: true });
  };
  return { onSubmit, unavailable };
}
