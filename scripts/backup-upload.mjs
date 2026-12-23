#!/usr/bin/env node
// Uploads the encrypted nightly backup (.github/workflows/backup.yml) to the private Vercel Blob
// store. Uses the SDK from our lockfile, not `npx vercel`: this step holds a token that can also
// delete backups, so it shouldn't run a dependency tree resolved fresh every night.
import { readFileSync } from 'node:fs';

/** Where a copy goes and how long Blob keeps it: the 1st of the month (UTC) lasts 2 years. */
export function backupTarget(now) {
  const stamp = now
    .toISOString()
    .replace(/\.\d+Z$/, 'Z')
    .replaceAll(':', '');
  const monthly = now.getUTCDate() === 1;
  return {
    pathname: `convex/${monthly ? 'monthly' : 'nightly'}/${stamp}.zip.cms`,
    ttlDays: monthly ? 730 : 90,
  };
}

/** Refuses anything that still looks like a plain zip (`PK`), or is empty. */
export function assertEncrypted(body) {
  if (body.length === 0) throw new Error('The backup file is empty.');
  if (body.subarray(0, 2).toString('latin1') === 'PK') {
    throw new Error('The backup file is an unencrypted zip.');
  }
}

if (process.argv[1]?.endsWith('backup-upload.mjs')) {
  const file = process.argv[2];
  // biome-ignore lint/suspicious/noUndeclaredEnvVars: run by the Backup workflow, never by turbo
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!file || !token) {
    console.error('Usage: BLOB_READ_WRITE_TOKEN=… node scripts/backup-upload.mjs <file.zip.cms>');
    process.exit(2);
  }
  const { head, put } = await import('@vercel/blob');
  const body = readFileSync(file);
  assertEncrypted(body);
  const { pathname, ttlDays } = backupTarget(new Date());
  await put(pathname, body, { access: 'private', ttlDays, token });
  const stored = await head(pathname, { token });
  if (stored.size !== body.length) {
    throw new Error(`Stored ${stored.size} bytes, expected ${body.length}.`);
  }
  console.log(`Stored ${pathname} (${stored.size} bytes, kept ${ttlDays} days).`);
}
