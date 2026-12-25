/** A small, version-independent AES-GCM primitive; callers own the envelope. */
export type SealedSecret = Readonly<{ iv: string; ciphertext: string }>;

export function generateSealedSecretKey(): string {
  return encode(crypto.getRandomValues(new Uint8Array(32)));
}

export async function sealSecret(input: {
  readonly key: string;
  readonly plaintext: string;
  readonly associatedData: string;
}): Promise<SealedSecret> {
  const keyBytes = decode(input.key, 32);
  const plaintext = new TextEncoder().encode(input.plaintext);
  const additionalData = validateAssociatedData(input.associatedData);
  if (!plaintext.length || plaintext.length > 16_384)
    throw new Error("sealed_secret_invalid");
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await crypto.subtle.importKey("raw", keyBytes, "AES-GCM", false, [
    "encrypt",
  ]);
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData },
    key,
    plaintext,
  );
  return { iv: encode(iv), ciphertext: encode(new Uint8Array(ciphertext)) };
}

export async function openSealedSecret(input: {
  readonly key: string;
  readonly sealed: SealedSecret;
  readonly associatedData: string;
}): Promise<string> {
  const keyBytes = decode(input.key, 32);
  const iv = decode(input.sealed.iv, 12);
  const ciphertext = decode(input.sealed.ciphertext);
  const additionalData = validateAssociatedData(input.associatedData);
  if (ciphertext.length < 17 || ciphertext.length > 16_400)
    throw new Error("sealed_secret_invalid");
  try {
    const key = await crypto.subtle.importKey(
      "raw",
      keyBytes,
      "AES-GCM",
      false,
      ["decrypt"],
    );
    const plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData },
      key,
      ciphertext,
    );
    return new TextDecoder("utf-8", { fatal: true }).decode(plaintext);
  } catch {
    throw new Error("sealed_secret_invalid");
  }
}

function validateAssociatedData(value: string): Uint8Array<ArrayBuffer> {
  const bytes = new TextEncoder().encode(value);
  if (!bytes.length || bytes.length > 4096)
    throw new Error("sealed_secret_invalid");
  return bytes;
}

function encode(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/u, "");
}

function decode(
  value: string,
  expectedLength?: number,
): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]+$/u.test(value) || value.length > 32_000)
    throw new Error("sealed_secret_invalid");
  try {
    const binary = atob(value.replaceAll("-", "+").replaceAll("_", "/"));
    const bytes = Uint8Array.from(binary, (character) =>
      character.charCodeAt(0),
    );
    if (
      encode(bytes) !== value ||
      (expectedLength !== undefined && bytes.length !== expectedLength)
    )
      throw new Error("invalid");
    return bytes;
  } catch {
    throw new Error("sealed_secret_invalid");
  }
}
