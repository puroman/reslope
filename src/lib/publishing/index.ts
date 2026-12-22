/** `stale`: the site moved past the expected version. `gone`: the site no longer exists. */
export type VersionCommit = "applied" | "stale" | "gone";

export interface Publication<Revision> {
  /** Write the whole tree and describe the revision it holds. */
  stage(): Promise<Revision>;
  /** Record the revision and make it current in one transaction. */
  commit(revision: Revision, expectedVersionId?: string): Promise<VersionCommit>;
  /** The staged files. Omit when an upload session owns them, because a retry commits the same tree. */
  staged?: {
    /** Must wait for a commit that is still in flight. */
    isCommitted(): Promise<boolean>;
    remove(): Promise<void>;
  };
  /** Start indexing and other follow-up work. */
  afterCommit(): void;
}

export async function publish<Revision>(publication: Publication<Revision>, expectedVersionId?: string): Promise<VersionCommit> {
  const { staged } = publication;
  let committing = false;
  let outcome: VersionCommit;
  try {
    const revision = await publication.stage();
    committing = true;
    outcome = await publication.commit(revision, expectedVersionId);
  } catch (error) {
    // A commit can succeed and still report an error, for example when the connection drops.
    if (staged) await cleanUp(async () => {
      if (!committing || !await staged.isCommitted()) await staged.remove();
    });
    throw error;
  }
  if (outcome === "applied") publication.afterCommit();
  else if (staged) await cleanUp(() => staged.remove());
  return outcome;
}

/** The orphan sweep retries what fails here, so the caller still gets the publication's own outcome. */
async function cleanUp(work: () => Promise<void>): Promise<void> {
  try {
    await work();
  } catch (error) {
    console.error("[publishing] staged files were not removed", error);
  }
}
