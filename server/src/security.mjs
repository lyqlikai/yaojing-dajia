import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

function requireKey(key) {
  if (!Buffer.isBuffer(key) || key.length !== 32) {
    throw new TypeError('The application encryption key must be exactly 32 bytes.');
  }
}

export function encryptSecret(plaintext, key) {
  requireKey(key);
  if (typeof plaintext !== 'string' || plaintext.length === 0) {
    throw new TypeError('Secret must be a non-empty string.');
  }
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return `v1:${nonce.toString('base64url')}:${cipher.getAuthTag().toString('base64url')}:${ciphertext.toString('base64url')}`;
}

export function decryptSecret(envelope, key) {
  requireKey(key);
  if (typeof envelope !== 'string') throw new TypeError('Encrypted secret must be a string.');
  const [version, nonceText, tagText, ciphertextText, extra] = envelope.split(':');
  if (version !== 'v1' || !nonceText || !tagText || !ciphertextText || extra !== undefined) {
    throw new Error('Unsupported or malformed encrypted secret.');
  }
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(nonceText, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagText, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertextText, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}

export function masterKeyFromEnvironment(value = process.env.APP_MASTER_KEY) {
  if (typeof value !== 'string' || !/^[0-9a-fA-F]{64}$/.test(value)) {
    throw new Error('APP_MASTER_KEY must be a 64-character hexadecimal key.');
  }
  return Buffer.from(value, 'hex');
}
