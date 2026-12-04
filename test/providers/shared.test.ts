import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { isRejection, notFound, upstream, UpstreamError } from "../../src/providers/shared/http";
import { MAX_PAGES, paginate } from "../../src/providers/shared/paginate";
import { ownerMatches, quoteTxt, relativeName, sameTxt, unquoteTxt } from "../../src/providers/shared/records";
import { adding, presentationFormat, removing } from "../../src/providers/shared/rrset";
import { ProviderError } from "../../src/providers/types";
import { jsonResponse, routes, stubFetch } from "../helpers";

afterEach(() => vi.restoreAllMocks());

describe("upstream", () => {
  const RECORDS = "https://api.example.com/records";
  const api = upstream("Example", z.object({ message: z.string() }).transform((body) => body.message));
  const recordSchema = z.object({ id: z.number() });
  const failure = (promise: Promise<unknown>) => promise.then(() => undefined, (e: unknown) => e);

  it("asks for JSON and sends a string body as JSON, without following redirects", async () => {
    const calls = stubFetch(
      routes({
        [`POST ${RECORDS}`]: () => jsonResponse({ id: 1, name: "ignored" }),
        [`DELETE ${RECORDS}/1`]: () => new Response(null, { status: 204 }),
        [`PUT ${RECORDS}`]: () => new Response("<ok/>"),
      }),
    );

    const created = await api.json(recordSchema, `${RECORDS}?name=a+b`, { method: "POST", headers: { Authorization: "Bearer t" }, body: JSON.stringify({ type: "TXT" }) });
    expect(created).toEqual({ id: 1 });
    expect(await api.send(`${RECORDS}/1`, { method: "DELETE" })).toBe("");
    // Headers of the caller win, and only a string body is declared as JSON.
    expect(await api.send(RECORDS, { method: "PUT", headers: { Accept: "application/xml" }, body: new URLSearchParams({ a: "b" }) })).toBe("<ok/>");

    const [create, , put] = calls;
    expect(create!.url.href).toBe(`${RECORDS}?name=a+b`);
    expect([create!.init?.redirect, create!.init?.signal instanceof AbortSignal]).toEqual(["manual", true]);
    expect(Object.fromEntries(create!.headers)).toEqual({ accept: "application/json", "content-type": "application/json", authorization: "Bearer t" });
    expect(create!.json).toEqual({ type: "TXT" });
    expect(Object.fromEntries(put!.headers)).toEqual({ accept: "application/xml", "content-type": "application/x-www-form-urlencoded;charset=UTF-8" });
  });

  it("reports a failed response with a one-line detail of at most 200 characters, and keeps its status and body", async () => {
    const message = `bad token\n${"x".repeat(300)}`;
    stubFetch(() => jsonResponse({ message }, 403));
    const error = await failure(api.json(recordSchema, RECORDS));
    expect(error).toBeInstanceOf(UpstreamError);
    const { status, body, message: text } = error as UpstreamError;
    expect([status, body]).toEqual([403, { message }]);
    expect(text).toBe(`Example API error: ${`bad token ${"x".repeat(300)}`.slice(0, 200)}`);

    // Without a message the error schema can read, the status is the detail.
    stubFetch(() => new Response("<html>Bad Gateway</html>", { status: 502 }));
    expect(await failure(api.send(RECORDS))).toMatchObject({ message: "Example API error: HTTP 502", status: 502, body: "<html>Bad Gateway</html>" });
    stubFetch(() => new Response(null, { status: 302, headers: { Location: "https://elsewhere.example/" } }));
    await expect(api.send(RECORDS)).rejects.toThrow("Example API error: HTTP 302");
  });

  it("separates an error reported in a 2xx body from a response of another shape", async () => {
    stubFetch(() => jsonResponse({ message: "quota exceeded" }));
    expect(await failure(api.json(recordSchema, RECORDS))).toMatchObject({ message: "Example API error: quota exceeded", status: 200 });

    for (const response of [() => jsonResponse({ id: "1" }), () => new Response("<html>"), () => new Response(null, { status: 204 })]) {
      stubFetch(response);
      const error = await failure(api.json(recordSchema, RECORDS));
      expect(error).toEqual(new ProviderError("Example API returned an invalid response"));
      expect(error).not.toBeInstanceOf(UpstreamError);
    }
  });

  it("maps network failures and timeouts to a ProviderError", async () => {
    stubFetch(() => {
      throw new TypeError("connect failed");
    });
    await expect(api.send(RECORDS)).rejects.toThrow(new ProviderError("Example API request failed"));
    stubFetch(() => {
      throw new DOMException("The operation timed out", "TimeoutError");
    });
    await expect(api.send(RECORDS)).rejects.toThrow(new ProviderError("Example API request timed out"));
  });

  it("classifies failures: a 404 as absent, a refusal as distinct from a service failure", async () => {
    const respond = (status: number) => stubFetch(() => jsonResponse({ message: "no" }, status));

    respond(404);
    expect(await api.json(recordSchema, RECORDS).catch(notFound)).toBeUndefined();
    respond(403);
    await expect(api.json(recordSchema, RECORDS).catch(notFound)).rejects.toThrow("Example API error: no");

    for (const [status, refused] of [[400, true], [409, true], [429, false], [500, false]] as const) {
      respond(status);
      expect(isRejection(await failure(api.send(RECORDS))), `HTTP ${status}`).toBe(refused);
    }
    stubFetch(() => jsonResponse({ message: "refused in the body" }));
    expect(isRejection(await failure(api.json(recordSchema, RECORDS)))).toBe(true);
    expect(isRejection(new ProviderError("Example API request failed"))).toBe(false);
  });
});

it("paginate follows cursors and fails instead of truncating", async () => {
  const pages = (total: number) => (page: number) => Promise.resolve({ items: [page], next: page < total ? page + 1 : undefined });
  expect(await paginate(1, pages(3))).toEqual([1, 2, 3]);
  await expect(paginate(1, pages(MAX_PAGES + 1))).rejects.toThrow(ProviderError);
});

describe("records", () => {
  it("computes RRset transitions that keep sibling values", () => {
    const set = { id: 1 };
    const codec = presentationFormat;
    expect(adding(undefined, [], "v", codec)).toEqual({ kind: "create", values: ['"v"'] });
    expect(adding(set, ["sib", '"v"'], "v", codec)).toEqual({ kind: "noop" });
    expect(adding(set, ["sib"], "v", codec)).toEqual({ kind: "replace", set, values: ["sib", '"v"'] });
    expect(removing(undefined, [], "v", codec)).toEqual({ kind: "noop" });
    expect(removing(set, ["sib"], "v", codec)).toEqual({ kind: "noop" });
    expect(removing(set, ['"sib"', '"v"', "v"], "v", codec)).toEqual({ kind: "replace", set, values: ['"sib"'] });
    expect(removing(set, ['"v"'], "v", codec)).toEqual({ kind: "delete", set });
  });

  it("quotes and unquotes TXT data", () => {
    const value = 'a"b\\c';
    expect(quoteTxt(value)).toBe('"a\\"b\\\\c"');
    expect(unquoteTxt(quoteTxt(value))).toBe(value);
    expect(unquoteTxt('"abc" "def"')).toBe("abcdef");
    expect(unquoteTxt('"\\065bc"')).toBe("Abc");
    for (const raw of ["plain", '"unterminated', '"a"b"']) expect(unquoteTxt(raw)).toBe(raw);
    expect([sameTxt('"v"', "v"), sameTxt('"v"', '"v"'), sameTxt("w", "v")]).toEqual([true, true, false]);
  });

  it("derives relative names and recognizes owner names", () => {
    expect(relativeName("_acme-challenge.www.example.com", "example.com")).toBe("_acme-challenge.www");
    expect(relativeName("_acme-challenge.example.com", "_acme-challenge.example.com", "")).toBe("");
    expect(() => relativeName("_acme-challenge.example.org", "example.com")).toThrow(ProviderError);

    const fqdn = "_acme-challenge.www.example.com";
    for (const name of ["_acme-challenge.www", "_ACME-challenge.www.example.com.", fqdn]) expect(ownerMatches(name, fqdn, "example.com"), name).toBe(true);
    for (const name of ["", "@", "_acme-challenge", "www"]) expect(ownerMatches(name, fqdn, "example.com"), name).toBe(false);
    for (const name of ["", "@", "_acme-challenge.example.com."]) expect(ownerMatches(name, "_acme-challenge.example.com", "_acme-challenge.example.com")).toBe(true);
  });
});
