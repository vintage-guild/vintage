import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertEncrypted, backupTarget } from './backup-upload.mjs';

test('a nightly copy is kept 90 days', () => {
  assert.deepEqual(backupTarget(new Date('2026-12-23T10:23:05.123Z')), {
    pathname: 'convex/nightly/2026-12-23T102305Z.zip.cms',
    ttlDays: 90,
  });
});

test('the 1st of the month (UTC) is kept 2 years', () => {
  assert.deepEqual(backupTarget(new Date('2027-01-01T00:00:00.000Z')), {
    pathname: 'convex/monthly/2027-01-01T000000Z.zip.cms',
    ttlDays: 730,
  });
});

test('a plain zip or an empty file is refused', () => {
  assert.throws(() => assertEncrypted(Buffer.from('PK\u0003\u0004')), /unencrypted/);
  assert.throws(() => assertEncrypted(Buffer.alloc(0)), /empty/);
  assert.doesNotThrow(() => assertEncrypted(Buffer.from([0x30, 0x82, 0x01])));
});
