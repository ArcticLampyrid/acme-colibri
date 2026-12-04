import { z } from "zod";
import { defineProvider } from "./define";
import { upstream } from "./shared/http";
import { ownerMatches, quoteTxt, relativeName, unquoteTxt } from "./shared/records";
import { signSigV4 } from "./shared/signing";

const ENDPOINT = "https://lightsail.us-east-1.amazonaws.com/";
/** Lightsail DNS is a global service signed in `us-east-1`. */
const SIGNING_REGION = "us-east-1";
const TARGET_PREFIX = "Lightsail_20161128";

const domainSchema = z.object({
  domain: z.object({ domainEntries: z.array(z.object({ name: z.string(), type: z.string(), target: z.string() })) }),
});
/** The asynchronous operation of a mutation; its failure arrives inside a 2xx body. */
const operationSchema = z.object({ status: z.string(), errorCode: z.string(), errorDetails: z.string() }).partial();
/** The response to a mutation; one with a failed operation is an API error. */
const mutationSchema = z.object({
  operation: operationSchema.refine((operation) => operation.status !== "Failed" && operation.errorCode === undefined).optional(),
});

const api = upstream(
  "Amazon Lightsail",
  z
    .object({ operation: operationSchema, message: z.string(), __type: z.string() })
    .partial()
    .transform(({ operation, message, __type }) => [operation?.errorCode, operation?.errorDetails, message, __type].filter(Boolean).join(": ")),
);

export const lightsail = defineProvider({
  type: "lightsail",
  label: "Amazon Lightsail DNS",
  fields: [
    { name: "zone_name", label: "Zone Name", secret: false, format: "domain" },
    { name: "access_key_id", label: "Access Key ID", secret: false },
    { name: "secret_access_key", label: "Secret Access Key", secret: true },
  ],
  create({ zone_name: zone, access_key_id, secret_access_key }) {
    const credentials = { accessKeyId: access_key_id, secretAccessKey: secret_access_key, region: SIGNING_REGION, service: "lightsail" };

    async function call<T>(schema: z.ZodType<T>, action: string, payload: unknown): Promise<T> {
      const body = JSON.stringify(payload);
      const headers = { "Content-Type": "application/x-amz-json-1.1", "X-Amz-Target": `${TARGET_PREFIX}.${action}` };
      const signed = await signSigV4({ ...credentials, method: "POST", url: ENDPOINT, headers, body });
      return api.json(schema, signed.url, { method: "POST", headers: signed.headers, body });
    }

    /** TXT entries at `fqdn` carrying `value`; Lightsail returns every entry of the domain at once. */
    const find = async (fqdn: string, value: string) => {
      relativeName(fqdn, zone);
      const { domain } = await call(domainSchema, "GetDomain", { domainName: zone });
      return domain.domainEntries.filter((e) => e.type === "TXT" && ownerMatches(e.name, fqdn, zone) && unquoteTxt(e.target) === value);
    };

    return {
      async addTxtRecord(fqdn, value) {
        if ((await find(fqdn, value)).length > 0) return;
        await call(mutationSchema, "CreateDomainEntry", { domainName: zone, domainEntry: { name: `${fqdn}.`, type: "TXT", target: quoteTxt(value) } });
      },

      async removeTxtRecord(fqdn, value) {
        for (const { name, target } of await find(fqdn, value)) {
          await call(mutationSchema, "DeleteDomainEntry", { domainName: zone, domainEntry: { name, type: "TXT", target } });
        }
      },
    };
  },
});
