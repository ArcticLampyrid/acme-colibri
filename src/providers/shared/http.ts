import type { z } from "zod";
import { ProviderError } from "../types";

const TIMEOUT_MS = 10_000;
const DETAIL_MAX_LENGTH = 200;

/** A response the upstream reports as failed. `body` is its JSON, or its text when that is not JSON. */
export class UpstreamError extends ProviderError {
  constructor(
    message: string,
    readonly status: number,
    readonly body: unknown,
  ) {
    super(message);
  }
}

/**
 * The upstream refused this request (a 4xx other than `429`, or an error in a 2xx body), as opposed to a
 * service, rate-limit or network failure. Only a refusal can mean "already exists"; everything else
 * fails fast and is retried by the ACME client.
 */
export const isRejection = (e: unknown): e is UpstreamError =>
  e instanceof UpstreamError && e.status < 500 && e.status !== 429;

/** For `.catch`: a `404` means the resource does not exist, so the result is `undefined`. */
export const notFound = (e: unknown): undefined => {
  if (e instanceof UpstreamError && e.status === 404) return undefined;
  throw e;
};

/** The JSON value of a body, or its text when it is not JSON (empty, XML, an HTML error page). */
const decode = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};

/**
 * `fetch` for one upstream API. `name` starts every error message, e.g. `"Cloudflare"`; `errorSchema`
 * reads the message of an error body. Both functions take the arguments of `fetch`, with these differences:
 * - A request times out after 10 s and never follows a redirect (a 3xx is an error), so credentials
 *   are sent only to the given URL.
 * - A request asks for JSON, and a string body is JSON, unless its headers say otherwise.
 * - A network failure or timeout throws `ProviderError`; a response that is not 2xx throws `UpstreamError`.
 */
export function upstream(name: string, errorSchema: z.ZodType<string | undefined>) {
  /** What the upstream says is wrong, on one line of at most 200 characters. */
  const detail = (body: unknown): string | undefined =>
    errorSchema.safeParse(body).data?.replace(/\s+/g, " ").trim().slice(0, DETAIL_MAX_LENGTH) || undefined;

  /** Status and text of a 2xx response. */
  async function exchange(input: string | URL, init: RequestInit = {}) {
    const headers = new Headers(init.headers);
    if (!headers.has("Accept")) headers.set("Accept", "application/json");
    if (typeof init.body === "string" && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");

    const response = await fetch(input, { ...init, headers, redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS) })
      .then(async (res) => ({ ok: res.ok, status: res.status, text: await res.text() }))
      .catch((e: unknown) => {
        const timedOut = e instanceof Error && e.name === "TimeoutError";
        throw new ProviderError(`${name} API request ${timedOut ? "timed out" : "failed"}`);
      });
    if (response.ok) return response;
    const body = decode(response.text);
    throw new UpstreamError(`${name} API error: ${detail(body) ?? `HTTP ${response.status}`}`, response.status, body);
  }

  return {
    /** The response text: XML, or the response to a mutation that nobody reads. */
    send: async (input: string | URL, init?: RequestInit): Promise<string> => (await exchange(input, init)).text,

    /**
     * The JSON response, validated by `schema`. A 2xx body of another shape is an `UpstreamError` when
     * `errorSchema` reads a message from it (the API reports the failure in the body), else a `ProviderError`.
     */
    async json<T>(schema: z.ZodType<T>, input: string | URL, init?: RequestInit): Promise<T> {
      const { status, text } = await exchange(input, init);
      const body = decode(text);
      const parsed = schema.safeParse(body);
      if (parsed.success) return parsed.data;
      const reported = detail(body);
      if (reported === undefined) throw new ProviderError(`${name} API returned an invalid response`);
      throw new UpstreamError(`${name} API error: ${reported}`, status, body);
    },
  };
}
