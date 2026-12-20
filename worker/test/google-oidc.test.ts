import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { clearGoogleJwksCache, verifyGoogleIdToken } from "../src/auth/google-oidc.js";

function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function signJwt(
  privateKey: CryptoKey,
  kid: string,
  payload: Record<string, unknown>,
): Promise<string> {
  const enc = new TextEncoder();
  const headerSeg = toBase64Url(enc.encode(JSON.stringify({ alg: "RS256", typ: "JWT", kid })));
  const payloadSeg = toBase64Url(enc.encode(JSON.stringify(payload)));
  const sigBuf = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    privateKey,
    enc.encode(`${headerSeg}.${payloadSeg}`),
  );
  return `${headerSeg}.${payloadSeg}.${toBase64Url(new Uint8Array(sigBuf))}`;
}

describe("Google OIDC ID Token verifier", () => {
  it("accepts a validly signed Google RS256 ID token and rejects wrong email, audience, expiry, or tampered signature", async () => {
    clearGoogleJwksCache();
    const keyPair = (await crypto.subtle.generateKey(
      {
        name: "RSASSA-PKCS1-v1_5",
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: "SHA-256",
      },
      true,
      ["sign", "verify"],
    )) as CryptoKeyPair;
    const pubJwk = await crypto.subtle.exportKey("jwk", keyPair.publicKey);
    const kid = "test-google-kid-1";
    const mockFetcher = (async () =>
      new Response(JSON.stringify({ keys: [{ ...pubJwk, kid, alg: "RS256", use: "sig" }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })) as unknown as typeof fetch;

    const nowSec = Math.floor(Date.now() / 1000);
    const saEmail = "metr-by-collector@metr-by-prod.iam.gserviceaccount.com";
    const audience = "https://metr-by-worker.ocean8cde.workers.dev";

    const validToken = await signJwt(keyPair.privateKey, kid, {
      iss: "https://accounts.google.com",
      aud: audience,
      email: saEmail,
      email_verified: true,
      iat: nowSec - 10,
      exp: nowSec + 3600,
    });
    assert.equal(await verifyGoogleIdToken(validToken, saEmail, audience, mockFetcher), true);

    const wrongEmail = await signJwt(keyPair.privateKey, kid, {
      iss: "https://accounts.google.com",
      aud: audience,
      email: "attacker@example.com",
      email_verified: true,
      iat: nowSec - 10,
      exp: nowSec + 3600,
    });
    assert.equal(await verifyGoogleIdToken(wrongEmail, saEmail, audience, mockFetcher), false);

    const wrongAud = await signJwt(keyPair.privateKey, kid, {
      iss: "https://accounts.google.com",
      aud: "https://other-worker.example.dev",
      email: saEmail,
      email_verified: true,
      iat: nowSec - 10,
      exp: nowSec + 3600,
    });
    assert.equal(await verifyGoogleIdToken(wrongAud, saEmail, audience, mockFetcher), false);

    const expired = await signJwt(keyPair.privateKey, kid, {
      iss: "https://accounts.google.com",
      aud: audience,
      email: saEmail,
      email_verified: true,
      iat: nowSec - 7200,
      exp: nowSec - 300,
    });
    assert.equal(await verifyGoogleIdToken(expired, saEmail, audience, mockFetcher), false);

    const [h, p, s] = validToken.split(".");
    const tampered = `${h}.${p}.${s!.slice(0, -4)}AAAA`;
    assert.equal(await verifyGoogleIdToken(tampered, saEmail, audience, mockFetcher), false);
  });
});
