/**
 * Pure mapping from a failed /api/teardown call to what the user sees (PRD F5, X1-X9).
 * Never shows a status code, error code, upstream body, path or stack: only plain language plus a next step.
 */
export type FailureKind = "bad_ticker" | "not_found" | "unsupported" | "rate_limited" | "upstream" | "offline" | "network" | "bad_response";

export type Failure = {
  kind: FailureKind;
  /** What happened, plain language. */
  message: string;
  /** What to do next (single profile). */
  next: string;
  /** What to do next inside a compare column list. */
  nextCompare: string;
  /** Show a "Try again" button (retrying can help). */
  retry: boolean;
  /** Show the AAPL/KO/MSFT example chips. */
  suggest: boolean;
  /** Offer an EDGAR company-search link for this ticker. */
  edgar: boolean;
};

/** What the browser observed. `status` is the HTTP status; `json` is false when the body was not JSON (e.g. a CDN error page). */
export type Observed =
  | { type: "http"; status: number; json: boolean; retryAfter?: string | null }
  | { type: "network"; online: boolean };

export const BAD_TICKER_TEXT = "That doesn't look like a ticker. Use 1–10 letters, digits or '-'.";

const UPSTREAM_TEXT = "The SEC or FRED data service isn't responding. Nothing is wrong with your ticker.";

export function describeFailure(ticker: string, o: Observed): Failure {
  const t = ticker || "that ticker";
  const base = { retry: false, suggest: false, edgar: false };
  if (o.type === "network") {
    return o.online
      ? { ...base, kind: "network", message: "We couldn't reach the server.", next: "Check your connection, then try again.", nextCompare: "Check your connection, then try again.", retry: true }
      : { ...base, kind: "offline", message: "You look offline. Check your connection.", next: "Reconnect, then try again.", nextCompare: "Reconnect, then try again.", retry: true };
  }
  const { status } = o;
  if (status === 429 || (status === 502 && o.retryAfter)) {
    const next = "Wait about 5 minutes, then try again. Retrying sooner usually fails.";
    return { ...base, kind: "rate_limited", message: "Too many requests right now.", next, nextCompare: next, retry: true };
  }
  if (!o.json) return { ...base, kind: "bad_response", message: UPSTREAM_TEXT, next: "Try again in a minute.", nextCompare: "Try again in a minute.", retry: true };
  if (status === 400) return { ...base, kind: "bad_ticker", message: BAD_TICKER_TEXT, next: "Fix the ticker above, or try an example.", nextCompare: "Fix or remove it in the list above.", suggest: true };
  if (status === 404)
    return { ...base, kind: "not_found", message: `We couldn't find '${t}' among US SEC filers.`, next: "Check the spelling, try an example, or search EDGAR for the company.", nextCompare: "Check the spelling and fix it in the list above, or remove it.", suggest: true, edgar: true };
  if (status === 422)
    return { ...base, kind: "unsupported", message: `${t} files in a format we don't support yet (foreign or IFRS filers).`, next: "Pick a US company that files 10-Ks with the SEC, or try an example.", nextCompare: "Remove it or replace it with a US 10-K filer.", suggest: true, edgar: true };
  return { ...base, kind: "upstream", message: UPSTREAM_TEXT, next: "Try again in a minute.", nextCompare: "Try again in a minute, or remove it to compare the rest.", retry: true };
}

/** EDGAR company search for a validated ticker (A-Z, 0-9, '-'), or null for anything else. */
export function edgarSearchUrl(ticker: string): string | null {
  return /^[A-Z0-9-]{1,10}$/.test(ticker) ? `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&type=10-K&company=${encodeURIComponent(ticker)}` : null;
}
