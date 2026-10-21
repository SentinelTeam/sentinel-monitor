// Test helper for the login. Integration tests only (the local test database).
// "token.signature", the way Better Auth signs a session cookie: HMAC-SHA256 of the token with the secret, in base64, all URL-encoded.
export async function signedToken(token: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(token)));
  return encodeURIComponent(`${token}.${btoa(String.fromCharCode(...mac))}`);
}
