import { Loader2, Search, UserPlus, X } from "lucide-react";
import { useCallback, useId, useRef, useState } from "react";
import { Banner, Button, Input } from "../design";
import { useUi } from "../runtime";
import { addPerson, isEmailLike, MIN_SEARCH_CHARS, personKey, personLabel, removePerson, searchShouldRun, type PickedPerson } from "./share-model";
import { sharingRequest } from "./sharing-request";
import { useMemberSearch } from "./use-member-search";

type Account = { id: string; displayName: string | null; email: string | null };

/** Chooses the people one link is for. An address without an account is kept as an invitation. */
export default function PeoplePicker({ people, disabled, onChange }: {
  people: PickedPerson[]; disabled?: boolean; onChange: (people: PickedPerson[]) => void;
}) {
  const { t, request } = useUi(), inputId = useId(), input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [invited, setInvited] = useState<string | null>(null);
  const search = useCallback(async (term: string, signal: AbortSignal) =>
    (await sharingRequest<{ users: Account[] }>(request, `/api/users/search?q=${encodeURIComponent(term)}`, { signal })).users, [request]);
  const { hits, searching, failed } = useMemberSearch(query, search);
  const offered = hits.filter(({ id }) => !people.some(person => person.userId === id));
  const problem = invalid ? "Enter a full email address, or pick someone from the search results above" : failed ? "Request failed" : null;

  function add(person: PickedPerson) {
    onChange(addPerson(people, person));
    setQuery("");
    setInvalid(false);
    setInvited(person.userId ? null : personKey(person));
    // The clicked result disappears, and the dialog would take the focus while the next name is typed.
    input.current?.focus();
  }
  function addTyped() {
    const email = query.trim();
    if (isEmailLike(email)) add({ userId: null, email });
    else setInvalid(email !== "");
  }
  const mustMatch = (announce?: "polite") => <Banner tone="warning" announce={announce}>
    {t("This email has never signed in here. The person's sign-in email must match it exactly, or they will never get in — and neither of you will be told.")}
  </Banner>;
  return <div className="share-pick">
    <label className="share-pick-label" htmlFor={inputId}>{t("People")}</label>
    <div className="share-pick-input">
      <Search size={16} aria-hidden="true" />
      <Input ref={input} id={inputId} autoComplete="off" disabled={disabled} value={query} onChange={event => setQuery(event.target.value)}
        placeholder={t("Search by name or email (at least {n} characters), or type an email and press Enter", { n: MIN_SEARCH_CHARS })}
        onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); addTyped(); } }} />
      {searching && <Loader2 size={16} className="spin" aria-hidden="true" />}
      <Button size="sm" disabled={disabled || !query.trim()} onClick={addTyped}><UserPlus size={16} /> {t("Add")}</Button>
    </div>
    {offered.length > 0 && <ul className="share-pick-results">
      {offered.map(({ id, displayName, email }) => <li key={id}>
        <Button disabled={disabled} onClick={() => add({ userId: id, email, displayName })}>
          <b>{displayName || email || id}</b>{displayName && email && <span>{email}</span>}
        </Button>
      </li>)}
    </ul>}
    {searchShouldRun(query) && !searching && !failed && !offered.length &&
      <p className="share-hint">{t("No one who has signed in here matches. Type a full email and press Enter to reserve a spot for them.")}</p>}
    {problem && <p className="share-error" role="alert">{t(problem)}</p>}
    {people.length === 0 ? <p className="share-hint">{t("The list is still empty — nobody can open this link right now.")}</p>
      : <ul className="share-pick-list">{people.map(person => {
        const key = personKey(person), name = personLabel(person, t);
        return <li key={key}>
          <div className="share-pick-row">
            <span className="share-pick-name">{name}</span>
            {!person.userId && <span className="share-pick-pending">{t("Not registered")}</span>}
            <Button variant="ghost" size="sm" aria-label={t("Remove {name}", { name })} disabled={disabled}
              onClick={() => { onChange(removePerson(people, person)); if (key === invited) setInvited(null); }}><X size={16} /></Button>
          </div>
          {key === invited && mustMatch("polite")}
        </li>;
      })}</ul>}
    {!invited && people.some(person => !person.userId) && mustMatch()}
  </div>;
}
