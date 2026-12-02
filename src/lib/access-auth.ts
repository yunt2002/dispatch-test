/** 공유 사이트 비밀번호 게이트. Edge(proxy)와 Node 테스트에서 공통 사용. */

export const ACCESS_COOKIE = "dispatch_access";
const TOKEN_PREFIX = "dispatch-access:v1:";

export function isAccessGateEnabled(
  env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env,
): boolean {
  return Boolean(env.APP_ACCESS_PASSWORD?.trim());
}

export function getAccessPassword(
  env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env,
): string | null {
  const value = env.APP_ACCESS_PASSWORD?.trim();
  return value || null;
}

/** 비밀번호 게이트를 켤 때는 APP_SESSION_SECRET도 필요하다. */
export function getSessionSecret(
  env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env,
): string | null {
  const value = env.APP_SESSION_SECRET?.trim();
  return value || null;
}

export function isAccessConfigured(
  env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env,
): boolean {
  return Boolean(getAccessPassword(env) && getSessionSecret(env));
}

export function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let out = 0;
  for (let i = 0; i < a.length; i++) out |= a[i]! ^ b[i]!;
  return out === 0;
}

export function passwordsEqual(input: string, expected: string): boolean {
  const enc = new TextEncoder();
  const left = enc.encode(input);
  const right = enc.encode(expected);
  if (left.length !== right.length) {
    timingSafeEqualBytes(left, left);
    return false;
  }
  return timingSafeEqualBytes(left, right);
}

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return [...new Uint8Array(sig)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function createAccessToken(password: string, secret: string): Promise<string> {
  return hmacHex(secret, `${TOKEN_PREFIX}${password}`);
}

export async function verifyAccessToken(
  token: string | null | undefined,
  password: string,
  secret: string,
): Promise<boolean> {
  if (!token?.trim()) return false;
  const expected = await createAccessToken(password, secret);
  const enc = new TextEncoder();
  return timingSafeEqualBytes(enc.encode(token.trim()), enc.encode(expected));
}
