import { useEffect, useState } from "react";
import { currentLibrary } from "@/connections";
import type { Library as Shown } from "@/data";
import { FirstRun } from "@/screens/first-run";
import { Library } from "@/screens/library";

/** The library of the person who is signed in, or the way to one. */
export default function Start() {
  const [shown, setShown] = useState<{ library: Shown | null; signedIn?: boolean }>();
  useEffect(() => { void currentLibrary().then(library => setShown({ library })); }, []);
  // For a moment, while the phone reads what it has kept.
  if (!shown) return null;
  if (!shown.library) return <FirstRun onSignedIn={library => setShown({ library, signedIn: true })} />;
  return <Library library={shown.library} signedIn={shown.signedIn} />;
}
