#!/usr/bin/env node
// Local offline decryptor for TaskHub AES-256-GCM encrypted monthly backups (.enc.json)
// Usage:
//   BACKUP_ENCRYPTION_KEY="<your-key>" node scripts/decrypt-backup.mjs path/to/taskhub-backup-2027-01-15.enc.json

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const inputPath = process.argv[2];
const passphrase = String(process.env.BACKUP_ENCRYPTION_KEY || '').trim();

if (!inputPath) {
  console.error('Usage: BACKUP_ENCRYPTION_KEY="..." node scripts/decrypt-backup.mjs <backup.enc.json>');
  process.exit(1);
}
if (passphrase.length < 16) {
  console.error('Error: set BACKUP_ENCRYPTION_KEY environment variable (min 16 characters).');
  process.exit(1);
}

const raw = fs.readFileSync(inputPath, 'utf8');
const envelope = JSON.parse(raw);

if (!envelope?.encrypted || envelope.alg !== 'AES-256-GCM') {
  console.error('Error: input file is not a TaskHub AES-256-GCM encrypted backup.');
  process.exit(1);
}

const salt = Buffer.from(envelope.salt, 'base64');
const iv = Buffer.from(envelope.iv, 'base64');
const tag = Buffer.from(envelope.tag, 'base64');
const ciphertext = Buffer.from(envelope.ciphertext, 'base64');

const key = crypto.scryptSync(passphrase, salt, 32);
const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
decipher.setAuthTag(tag);

const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
const outPath = inputPath.replace(/\.enc\.json$/i, '.decrypted.json');
const finalOut = outPath === inputPath ? `${inputPath}.decrypted.json` : outPath;

fs.writeFileSync(finalOut, decrypted, 'utf8');
console.log(`Decrypted backup written to: ${path.resolve(finalOut)}`);
