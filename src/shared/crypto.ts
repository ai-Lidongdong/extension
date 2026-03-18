import { base64ToBytes, bytesToBase64 } from './encoding';

const pbkdf2Iterations = 210_000;

async function deriveAesKey(password: string, salt: Uint8Array) {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveKey'],
  );

  return await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: pbkdf2Iterations, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export type EncryptedBlobV1 = {
  v: 1;
  saltB64: string;
  ivB64: string;
  dataB64: string;
};

export async function encryptString(plaintext: string, password: string): Promise<EncryptedBlobV1> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(password, salt);

  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(plaintext),
  );

  return {
    v: 1,
    saltB64: bytesToBase64(salt),
    ivB64: bytesToBase64(iv),
    dataB64: bytesToBase64(new Uint8Array(encrypted)),
  };
}

export async function decryptString(blob: EncryptedBlobV1, password: string): Promise<string> {
  const salt = base64ToBytes(blob.saltB64);
  const iv = base64ToBytes(blob.ivB64);
  const data = base64ToBytes(blob.dataB64);
  const key = await deriveAesKey(password, salt);

  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv },
    key,
    data,
  );

  return new TextDecoder().decode(decrypted);
}

