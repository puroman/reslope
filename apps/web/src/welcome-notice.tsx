import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import WelcomeAcknowledgement from "@reslope/ui/account/welcome-notice";

export function WelcomeNotice() {
  const { search, hash, state } = useLocation();
  const navigate = useNavigate();
  const [arrival] = useState(() => new URLSearchParams(search).get("welcome"));
  useEffect(() => {
    const query = new URLSearchParams(search);
    if (arrival === null || !query.has("welcome")) return;
    // Filters build their next URL from the router's copy of the query.
    query.delete("welcome");
    void navigate({ search: query.toString(), hash }, {
      replace: true, state, preventScrollReset: true, defaultShouldRevalidate: false,
    });
  }, [arrival, search, hash, state, navigate]);
  return <WelcomeAcknowledgement arrival={arrival} />;
}
