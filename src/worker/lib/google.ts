// Sign in with Google: OpenID Connect authorization code flow with PKCE, using Web Crypto only.
// https://developers.google.com/identity/openid-connect/openid-connect#server-flow

import { randomToken, sha256B64Url } from "./auth";

export interface GoogleClient {
  id: string;
  secret: string;
}
export interface GoogleIdentity {
  sub: string;
  email: string;
  /** Google runs the mailbox (Gmail, or Workspace via the `hd` claim). Elsewhere, "verified" only means it once was. */
  emailTrusted: boolean;
}
/** Secrets for one sign-in attempt. They wait in an HttpOnly cookie while the browser visits Google. */
export interface SignInAttempt {
  state: string;
  nonce: string;
  verifier: string;
}

export const newAttempt = (): SignInAttempt => ({ state: randomToken(), nonce: randomToken(), verifier: randomToken() });

export async function authorizationUrl(client: GoogleClient, redirectUri: string, attempt: SignInAttempt): Promise<string> {
  return `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
    client_id: client.id,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email",
    state: attempt.state,
    nonce: attempt.nonce,
    code_challenge: await sha256B64Url(attempt.verifier),
    code_challenge_method: "S256",
    prompt: "select_account",
  })}`;
}

/** Trade the one-time code for the person's verified identity. Throws if anything about the answer is wrong. */
export async function exchangeCode(client: GoogleClient, redirectUri: string, code: string, attempt: SignInAttempt): Promise<GoogleIdentity> {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      code,
      client_id: client.id,
      client_secret: client.secret,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
      code_verifier: attempt.verifier,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Google token endpoint returned ${res.status}`);
  const { id_token: idToken } = (await res.json()) as { id_token?: unknown };
  if (typeof idToken !== "string") throw new Error("Google returned no ID token");
  return verifiedIdentity(decodeClaims(idToken), client.id, attempt.nonce);
}

/** Only for a token read straight from Google's token endpoint over TLS: Google documents that its signature
 *  needs no separate check there. A token from anywhere else must have its signature verified first. */
function decodeClaims(idToken: string): Record<string, unknown> {
  const payload = idToken.split(".")[1];
  if (!payload) throw new Error("Malformed ID token");
  const bytes = Uint8Array.from(atob(payload.replace(/-/g, "+").replace(/_/g, "/")), (ch) => ch.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
}

function verifiedIdentity(claims: Record<string, unknown>, clientId: string, nonce: string): GoogleIdentity {
  if (claims.iss !== "https://accounts.google.com" && claims.iss !== "accounts.google.com") throw new Error("Unexpected ID token issuer");
  if (claims.aud !== clientId) throw new Error("ID token is for another app");
  if (typeof claims.exp !== "number" || claims.exp * 1000 <= Date.now()) throw new Error("ID token expired");
  if (claims.nonce !== nonce) throw new Error("ID token nonce mismatch");
  if (typeof claims.sub !== "string" || !claims.sub) throw new Error("ID token has no user ID");
  // Google documents this claim as both a boolean and the string "true".
  if (typeof claims.email !== "string" || !claims.email || (claims.email_verified !== true && claims.email_verified !== "true")) throw new Error("Google email is missing or unverified");
  const email = claims.email.toLowerCase();
  return { sub: claims.sub, email, emailTrusted: email.endsWith("@gmail.com") || (typeof claims.hd === "string" && claims.hd !== "") };
}
