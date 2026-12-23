import { useEffect, useState } from "react";

const readToken = () => new URLSearchParams(window.location.hash.slice(1)).get("token");

/** The one-time token from an emailed link, taken from the URL fragment and
 * removed from the address bar so it doesn't stay in history. */
export function useLinkToken(): string | null {
  const [token, setToken] = useState(readToken);
  useEffect(() => {
    const clean = () => window.history.replaceState(window.history.state, "", window.location.pathname);
    if (token) clean();
    // Opening the link in a tab already on this page only changes the fragment.
    const onHashChange = () => {
      const next = readToken();
      if (next) {
        setToken(next);
        clean();
      }
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, [token]);
  return token;
}
