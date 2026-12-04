import { z } from "zod";
import { base64urlDecode, base64urlEncode, utf8 } from "../lib/crypto";
import { defineProvider } from "./define";
import { notFound, upstream } from "./shared/http";
import { cachedTokenProvider, oauthErrorSchema, tokenResponseSchema, type TokenProvider } from "./shared/oauth";
import { relativeName } from "./shared/records";
import { presentationFormat, rrsetProvider } from "./shared/rrset";
import { ProviderError } from "./types";

const API = "https://dns.googleapis.com/dns/v1/projects";
const SCOPE = "https://www.googleapis.com/auth/ndev.clouddns.readwrite";
/** TTL of a new RRset; an existing RRset keeps its own TTL. */
const TTL = 300;

/** The fields of a Cloud DNS `ResourceRecordSet` this adapter writes. */
const rrsetSchema = z.object({ name: z.string(), type: z.string(), ttl: z.number(), rrdatas: z.array(z.string()).readonly() });
type Rrset = z.infer<typeof rrsetSchema>;

const api = upstream("Google Cloud DNS", z.object({ error: z.object({ message: z.string() }) }).transform((body) => body.error.message));

// Google service-account grant (RS256 JWT bearer, RFC 7523), used only by this provider.

/** Fixed token endpoint: the `token_uri` of a key file is never used, so the assertion cannot be sent elsewhere. */
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const JWT_LIFETIME_S = 3600;
const INVALID_KEY = "Google service account private key is invalid (expected a PKCS#8 PEM: BEGIN PRIVATE KEY)";

const tokenApi = upstream("Google", oauthErrorSchema);

/** Import the RSA key of a PKCS#8 PEM (literal `\n` escapes from the JSON key file accepted). Errors never include key material. */
async function importPrivateKey(pem: string): Promise<CryptoKey> {
  const match = /-----BEGIN PRIVATE KEY-----([\s\S]*?)-----END PRIVATE KEY-----/.exec(pem.replace(/\\n/g, "\n"));
  const base64 = match?.[1]!.replace(/\s+/g, "");
  if (!base64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw new ProviderError(INVALID_KEY);
  try {
    const der = base64urlDecode(base64.replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, ""));
    return await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  } catch {
    throw new ProviderError(INVALID_KEY);
  }
}

const base64urlJson = (value: unknown) => base64urlEncode(utf8(JSON.stringify(value)));

/**
 * Access tokens for a service account: an RS256 JWT (`iss`, `scope`, `aud`, `iat`, `exp`) exchanged
 * with the `jwt-bearer` grant. The key is imported on the first token request, never in `create`.
 */
function serviceAccountToken(clientEmail: string, privateKeyPem: string): TokenProvider {
  return cachedTokenProvider({
    name: "Google",
    identity: ["jwt-bearer", GOOGLE_TOKEN_URL, clientEmail, SCOPE, privateKeyPem],
    async fetchToken() {
      const key = await importPrivateKey(privateKeyPem);
      const iat = Math.floor(Date.now() / 1000);
      const claims = { iss: clientEmail, scope: SCOPE, aud: GOOGLE_TOKEN_URL, iat, exp: iat + JWT_LIFETIME_S };
      const unsigned = `${base64urlJson({ alg: "RS256", typ: "JWT" })}.${base64urlJson(claims)}`;
      const signature = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, utf8(unsigned)));
      const assertion = `${unsigned}.${base64urlEncode(signature)}`;
      const body = new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion });
      return tokenApi.json(tokenResponseSchema, GOOGLE_TOKEN_URL, { method: "POST", body });
    },
  });
}

export const gcloud = defineProvider({
  type: "gcloud",
  label: "Google Cloud DNS",
  fields: [
    { name: "zone_name", label: "Zone Name", secret: false, format: "domain" },
    { name: "project_id", label: "Project ID", secret: false },
    { name: "managed_zone", label: "Managed Zone", secret: false },
    { name: "client_email", label: "Service Account Email", secret: false },
    { name: "private_key_pem", label: "Service Account Private Key (PKCS#8 PEM)", secret: true, multiline: true },
  ],
  create({ zone_name: zone, project_id, managed_zone, client_email, private_key_pem }) {
    const token = serviceAccountToken(client_email, private_key_pem);
    const base = `${API}/${encodeURIComponent(project_id)}/managedZones/${encodeURIComponent(managed_zone)}`;
    const auth = async () => ({ Authorization: `Bearer ${await token()}` });
    /** One atomic change: the exact old set out, the new one in; omitted arrays are left out. */
    const change = async (deletions: Rrset[], additions: Rrset[]) => {
      const body = JSON.stringify({ ...(deletions.length > 0 && { deletions }), ...(additions.length > 0 && { additions }) });
      await api.send(`${base}/changes`, { method: "POST", headers: await auth(), body });
    };

    return rrsetProvider<Rrset, string>({
      codec: presentationFormat,
      async read(fqdn) {
        relativeName(fqdn, zone);
        const url = `${base}/rrsets/${encodeURIComponent(`${fqdn}.`)}/TXT`;
        const set = await api.json(rrsetSchema.extend({ routingPolicy: z.unknown().optional() }), url, { headers: await auth() }).catch(notFound);
        // A routing policy makes the set ambiguous: never merge into or delete it.
        if (set?.routingPolicy !== undefined) throw new ProviderError(`Google Cloud DNS set "${fqdn}." uses a routing policy; refusing to modify it`);
        return set && { name: set.name, type: set.type, ttl: set.ttl, rrdatas: set.rrdatas };
      },
      values: (set) => set.rrdatas,
      write(fqdn, step) {
        switch (step.kind) {
          case "create":
            return change([], [{ name: `${fqdn}.`, type: "TXT", ttl: TTL, rrdatas: step.values }]);
          case "replace":
            return change([step.set], [{ ...step.set, rrdatas: step.values }]);
          case "delete":
            return change([step.set], []);
        }
      },
    });
  },
});
