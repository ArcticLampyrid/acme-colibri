export type LoginError = "denied" | "failed";

const PARAMS = ["login_error", "error"];

// Removes the OIDC callback result from the URL, so a reload does not show it again. Other parameters stay.
export function takeLoginError(): LoginError | null {
  const url = new URL(location.href);
  const value = PARAMS.map((name) => url.searchParams.get(name)).find((v) => v !== null);
  if (value === undefined) return null;
  for (const name of PARAMS) url.searchParams.delete(name);
  history.replaceState(history.state, "", url.pathname + url.search + url.hash);
  return value === "denied" ? "denied" : "failed";
}
