import { z } from "zod";
import { defineProvider } from "./define";
import { upstream } from "./shared/http";
import { paginate } from "./shared/paginate";
import { relativeName } from "./shared/records";
import { presentationFormat, rrsetProvider } from "./shared/rrset";
import { signSigV4 } from "./shared/signing";
import { ProviderError } from "./types";

const ENDPOINT = "https://route53.amazonaws.com/2013-04-01";
const SIGNING_REGION = "us-east-1";
const TTL = 300;
/** Record sets per listing page (the API maximum). */
const PAGE_SIZE = 300;
/** Elements that make a record set routing-policy or alias based: it has no single owner/value list. */
const AMBIGUOUS_TAGS = [
  "SetIdentifier",
  "AliasTarget",
  "Weight",
  "Region",
  "GeoLocation",
  "MultiValueAnswer",
  "Failover",
  "TrafficPolicyInstanceId",
  "CidrRoutingConfig",
];

/** One simple `TXT` record set. Values keep the raw presentation format read from the API. */
type TxtSet = { name: string; ttl: number; values: readonly string[] };
type Change = { action: "CREATE" | "DELETE"; set: TxtSet };
type Cursor = { name: string; type: string };

// Route 53 speaks XML, and Workers have no `DOMParser`: its flat documents are read with patterns.

const XML_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

const XML_ESCAPES = Object.fromEntries(Object.entries(XML_ENTITIES).map(([name, char]) => [char, `&${name};`]));

/** Escape XML text content: TXT values are data, never markup. */
const escapeXml = (s: string): string => s.replace(/[&<>"']/g, (c) => XML_ESCAPES[c]!);

const decodeXml = (s: string): string =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, cdata: string) => cdata.replace(/&/g, "&amp;"))
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, ref: string) => {
      if (ref[0] !== "#") return XML_ENTITIES[ref.toLowerCase()] ?? entity;
      return String.fromCodePoint(/^#x/i.test(ref) ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10));
    });

const tagPattern = (tag: string): RegExp => new RegExp(`<(?:[\\w.-]+:)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w.-]+:)?${tag}\\s*>`, "g");

/**
 * Raw inner XML of every `<tag>` element (any namespace prefix, attributes allowed), in document order.
 * It does not handle nested elements of the same name.
 */
const elements = (xml: string, tag: string): string[] => Array.from(xml.matchAll(tagPattern(tag)), (m) => m[1]!);

/** Decoded text of every `<tag>` element. */
export const xmlTexts = (xml: string, tag: string): string[] => elements(xml, tag).map(decodeXml);

/** Decoded text of the first `<tag>` element, or `undefined`. */
export const xmlText = (xml: string, tag: string): string | undefined => xmlTexts(xml, tag)[0];

/** Normalized owner name: lowercase, one trailing dot removed. */
const normalizeName = (name: string): string => name.trim().toLowerCase().replace(/\.$/, "");

/** Route 53 orders record sets by reversed labels; the same key detects a page past the target owner. */
const sortKey = (name: string): string => name.split(".").reverse().join(".");

/** An error body is an XML document: its `<Code>` and `<Message>` say what is wrong. */
const api = upstream(
  "Route 53",
  z.string().transform((xml) => [xmlText(xml, "Code"), xmlText(xml, "Message")].filter(Boolean).join(": ")),
);

const recordSetXml = (set: TxtSet): string =>
  `<ResourceRecordSet><Name>${escapeXml(set.name)}</Name><Type>TXT</Type><TTL>${set.ttl}</TTL><ResourceRecords>` +
  set.values.map((value) => `<ResourceRecord><Value>${escapeXml(value)}</Value></ResourceRecord>`).join("") +
  "</ResourceRecords></ResourceRecordSet>";

export const route53 = defineProvider({
  type: "route53",
  label: "Amazon Route 53",
  fields: [
    { name: "zone_name", label: "Zone Name", secret: false, format: "domain" },
    { name: "hosted_zone_id", label: "Hosted Zone ID", secret: false },
    { name: "access_key_id", label: "Access Key ID", secret: false },
    { name: "secret_access_key", label: "Secret Access Key", secret: true },
  ],
  create({ zone_name: zone, hosted_zone_id, access_key_id, secret_access_key }) {
    const credentials = { accessKeyId: access_key_id, secretAccessKey: secret_access_key, region: SIGNING_REGION, service: "route53" };
    const rrsetUrl = `${ENDPOINT}/hostedzone/${encodeURIComponent(hosted_zone_id.replace(/^\/?hostedzone\//i, ""))}/rrset`;

    async function send(method: "GET" | "POST", url: string, body?: string): Promise<string> {
      const headers = body === undefined ? undefined : { "Content-Type": "application/xml" };
      const signed = await signSigV4({ ...credentials, method, url, headers, body });
      // `Accept` is added after signing: it is not a signed header.
      return api.send(signed.url, { method, headers: { ...signed.headers, Accept: "application/xml" }, body });
    }

    /** One listing page from `cursor`: the simple TXT sets of `target`, and where to continue. */
    async function listPage(target: string, cursor: Cursor) {
      const xml = await send("GET", `${rrsetUrl}?${new URLSearchParams({ name: cursor.name, type: cursor.type, maxitems: String(PAGE_SIZE) })}`);
      const blocks = elements(xml, "ResourceRecordSet").map((block) => ({ block, owner: normalizeName(xmlText(block, "Name") ?? "") }));
      const items = blocks
        .filter(({ block, owner }) => owner === target && xmlText(block, "Type") === "TXT")
        .map(({ block, owner }): TxtSet => {
          const ambiguous = AMBIGUOUS_TAGS.filter((tag) => tagPattern(tag).test(block));
          if (ambiguous.length > 0) throw new ProviderError(`Route 53 record set "${owner}" uses routing policy (${ambiguous.join(", ")}); refusing to modify it`);
          const ttl = Number(xmlText(block, "TTL"));
          return { name: xmlText(block, "Name")!.trim(), ttl: Number.isInteger(ttl) && ttl > 0 ? ttl : TTL, values: xmlTexts(block, "Value") };
        });
      // The listing is ordered: the first owner past the target ends the search.
      const passed = blocks.some(({ owner }) => sortKey(owner) > sortKey(target));
      const name = xmlText(xml, "NextRecordName");
      const more = !passed && xmlText(xml, "IsTruncated") === "true" && name !== undefined;
      return { items, next: more ? { name, type: xmlText(xml, "NextRecordType") ?? "TXT" } : undefined };
    }

    /** Apply all changes atomically. Route 53 requires every `DELETE` to match the current set exactly. */
    const change = async (changes: readonly Change[]): Promise<void> => {
      await send(
        "POST",
        rrsetUrl,
        '<?xml version="1.0" encoding="UTF-8"?>' +
          '<ChangeResourceRecordSetsRequest xmlns="https://route53.amazonaws.com/doc/2013-04-01/"><ChangeBatch><Changes>' +
          changes.map((c) => `<Change><Action>${c.action}</Action>${recordSetXml(c.set)}</Change>`).join("") +
          "</Changes></ChangeBatch></ChangeResourceRecordSetsRequest>",
      );
    };

    return rrsetProvider<TxtSet, string>({
      codec: presentationFormat,
      async read(fqdn) {
        relativeName(fqdn, zone);
        const sets = await paginate<TxtSet, Cursor>({ name: `${fqdn}.`, type: "TXT" }, (cursor) => listPage(fqdn, cursor));
        if (sets.length > 1) throw new ProviderError(`Route 53 returned ${sets.length} TXT record sets for "${fqdn}"`);
        return sets[0];
      },
      values: (set) => set.values,
      write(fqdn, step) {
        switch (step.kind) {
          case "create":
            return change([{ action: "CREATE", set: { name: `${fqdn}.`, ttl: TTL, values: step.values } }]);
          case "replace":
            return change([{ action: "DELETE", set: step.set }, { action: "CREATE", set: { ...step.set, values: step.values } }]);
          case "delete":
            return change([{ action: "DELETE", set: step.set }]);
        }
      },
    });
  },
});
