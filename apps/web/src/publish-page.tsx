import { RouterLink } from "./router-link";
import { Button, ButtonLink, Field, FocusCard, Input, Select, Textarea } from "@reslope/ui/design";
import { useRef, useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { SignInLinks } from "./browser-pages";
import { cn } from "@reslope/ui/cn";
import { focusActions, focusFeedback, focusStack } from "./focus-classes";
import type { translator } from "./i18n";
import { mountedPath } from "./paths";

type Translator = ReturnType<typeof translator>;
type Submission = { key: string; body: string };
type SavedPublication = { slug: string; issues: string[] };

const issueMessages = {
  visibilityError: "Could not set access.",
  descriptionError: "Could not save the description.",
  tagsError: "Could not save the tags.",
  previewError: "Could not prepare the preview.",
};

export function PublishPage({ signedIn, signInEnabled, guestSignInEnabled, basename, t }: {
  signedIn: boolean;
  signInEnabled: boolean;
  guestSignInEnabled?: boolean;
  basename: string;
  t: Translator;
}) {
  const navigate = useNavigate();
  const submission = useRef<Submission>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState<SavedPublication>();

  async function submit(attempt: Submission) {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    const retryError = saved
      ? t("Could not retry these settings. Try again.")
      : t("Could not confirm publication. Retry with the same inputs.");
    try {
      const response = await fetch(mountedPath(basename, "/api/v1/publications"), {
        method: "POST",
        credentials: "same-origin",
        redirect: "error",
        referrerPolicy: "same-origin",
        headers: { "Content-Type": "application/json", "Idempotency-Key": attempt.key },
        body: attempt.body,
      });
      if (response.status !== 200) {
        const messages: Partial<Record<number, string>> = {
          400: t("Check the title, HTML and description before trying again."),
          401: t("Sign in again to publish this artifact."),
          403: t("Your account cannot publish this artifact."),
          413: t("The HTML exceeds the upload limit for this site."),
          429: t("Too many requests. Wait a moment before trying again."),
        };
        setError(messages[response.status] ?? retryError);
        return;
      }
      const result = await response.json();
      const { slug, versionId } = result ?? {};
      if (typeof slug !== "string" || !/^[A-Za-z0-9_-]+$/.test(slug) || typeof versionId !== "string" || !versionId) {
        setError(retryError);
        return;
      }
      const issues = Object.entries(issueMessages)
        .filter(([key]) => typeof result[key] === "string" && result[key])
        .map(([, message]) => message);
      if (issues.length) {
        setSaved({ slug, issues });
        return;
      }
      await navigate(`/s/${slug}`, { replace: true });
    } catch {
      setError(retryError);
    } finally {
      setBusy(false);
    }
  }

  function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || saved) return;
    const form = new FormData(event.currentTarget);
    const title = String(form.get("title") ?? "").trim();
    const html = String(form.get("html") ?? "");
    const description = String(form.get("description") ?? "").trim();
    const visibility = String(form.get("visibility") ?? "private");
    if (!title || !html.trim()) {
      setError(t("Enter a title and HTML."));
      return;
    }
    if ([...description].length > 200) {
      setError(t("Use 200 characters or fewer for the description."));
      return;
    }
    const body = JSON.stringify({ html, title, ...(description && { description }), visibility });
    if (submission.current?.body !== body) {
      const key = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
      submission.current = { body, key };
    }
    void submit(submission.current);
  }

  return (
    <FocusCard title={t("Publish HTML")} size={signedIn ? "form" : "compact"}>
      {!signedIn ? (
        <>
          <p className="m-0">{t(signInEnabled ? "Sign in to publish an artifact." : "Sign-in is not configured")}</p>
          {signInEnabled && <div className={focusStack}>
            <SignInLinks returnTo="/publish" guest={guestSignInEnabled} t={t} />
          </div>}
        </>
      ) : (
        <>
          {saved ? (
            <div data-publication-saved>
              <div role="status">
                <p className="m-0">{t("The HTML was published.")}</p>
                <ul className="mt-2 mb-4 grid gap-1 ps-5 text-start text-(--color-text-secondary)">{saved.issues.map(issue => <li key={issue}>{t(issue)}</li>)}</ul>
              </div>
              <div className={focusActions}>
                <ButtonLink variant="primary" component={RouterLink} href={`/s/${saved.slug}`}>{t("Open artifact")}</ButtonLink>
                <Button type="button" disabled={busy} onClick={() => {
                  if (submission.current) void submit(submission.current);
                }}>{t(busy ? "Retrying…" : "Retry settings")}</Button>
              </div>
            </div>
          ) : (
            <form method="post" className="publish-html-form box-border w-full rounded-xl border border-border bg-card p-4 text-start shadow-(--shadow-xs)" onSubmit={publish}>
              <fieldset className="m-0 grid min-w-0 gap-4 border-0 p-0" disabled={busy}>
                <Field label={t("Title")}>
                  <Input name="title" required maxLength={500} />
                </Field>
                <Field label={t("HTML source")}>
                  <Textarea code name="html" required spellCheck={false} rows={12} />
                </Field>
                <Field label={t("Description (optional)")}>
                  <Textarea name="description" rows={2} />
                </Field>
                <Field label={t("Access")}>
                  <Select name="visibility" defaultValue="private">
                    <option value="private">{t("Private")}</option>
                    <option value="team">{t("Team")}</option>
                    <option value="unlisted">{t("Anyone with the link")}</option>
                    <option value="public">{t("Public")}</option>
                  </Select>
                </Field>
                <div className={cn(focusActions, "justify-end [&>*]:flex-none")}>
                  <Button type="submit" variant="primary">{t(busy ? "Publishing…" : "Publish")}</Button>
                </div>
              </fieldset>
            </form>
          )}
          <div className={focusFeedback}>{error && <span role="alert">{error}</span>}</div>
        </>
      )}
    </FocusCard>
  );
}
