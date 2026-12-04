import { describe, expect, it } from "vitest";
import { signSigV4, uriEncode } from "../../src/providers/shared/signing";

// Expected values come from the vendors' official SDKs for the same inputs: botocore here; the vectors
// for alibabacloud_openapi_util, tencentcloud-sdk-python and huaweicloudsdkcore live with their providers.
const AK = "AKIDEXAMPLE";
const SK = "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY";
const NOW = new Date("2026-12-05T01:02:03Z");

it("uriEncode follows RFC 3986", () => {
  expect(uriEncode("a b*c~!'()/=_.-")).toBe("a%20b%2Ac~%21%27%28%29%2F%3D_.-");
});

describe("signSigV4", () => {
  const aws = { accessKeyId: AK, secretAccessKey: SK, region: "us-east-1" };

  it("matches the official get-vanilla test vector", async () => {
    const signed = await signSigV4({ ...aws, service: "service", method: "GET", url: "https://example.amazonaws.com/", now: new Date("2015-08-30T12:36:00Z") });
    expect(signed).toEqual({
      url: "https://example.amazonaws.com/",
      headers: {
        "X-Amz-Date": "20150830T123600Z",
        Authorization:
          "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31",
      },
    });
  });

  it("signs Route 53 queries (sent in canonical order) and Lightsail JSON calls", async () => {
    const list = await signSigV4({
      ...aws,
      service: "route53",
      method: "GET",
      url: "https://route53.amazonaws.com/2013-04-01/hostedzone/Z0123/rrset?type=TXT&name=_acme-challenge.example.com.",
      now: NOW,
    });
    expect(list.url).toBe("https://route53.amazonaws.com/2013-04-01/hostedzone/Z0123/rrset?name=_acme-challenge.example.com.&type=TXT");
    expect(list.headers.Authorization).toBe(
      "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20261205/us-east-1/route53/aws4_request, SignedHeaders=host;x-amz-date, Signature=91c117ed059ca792a55ca1b8658df95131aa16a7e250dcdb3bc3643cc55a9208",
    );

    const headers = { "Content-Type": "application/x-amz-json-1.1", "X-Amz-Target": "Lightsail_20161128.GetDomain" };
    const call = await signSigV4({
      ...aws,
      service: "lightsail",
      method: "POST",
      url: "https://lightsail.us-east-1.amazonaws.com/",
      headers,
      body: '{"domainName":"example.com"}',
      now: NOW,
    });
    expect(call.headers).toEqual({
      ...headers,
      "X-Amz-Date": "20261205T010203Z",
      Authorization:
        "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20261205/us-east-1/lightsail/aws4_request, SignedHeaders=content-type;host;x-amz-date;x-amz-target, Signature=7176abb6fcd36630f73adfe32eb05c82952fa667d6be183a1b32a4545f9323d8",
    });
  });
});
