import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, utimesSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createUsageReader } from '../src/host/usage-reader.mjs';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');

function encodeVarint(value) {
  let v = BigInt(value);
  const out = [];
  while (v >= 0x80n) {
    out.push(Number((v & 0x7fn) | 0x80n));
    v >>= 7n;
  }
  out.push(Number(v));
  return Buffer.from(out);
}

function pbVarint(fieldNum, value) {
  return Buffer.concat([encodeVarint((fieldNum << 3) | 0), encodeVarint(value)]);
}

function pbBytes(fieldNum, buf) {
  return Buffer.concat([encodeVarint((fieldNum << 3) | 2), encodeVarint(buf.length), buf]);
}

function pbTimestamp(ms) {
  const sec = Math.floor(ms / 1000);
  const nanos = Math.floor((ms % 1000) * 1_000_000);
  return Buffer.concat([pbVarint(1, sec), pbVarint(2, nanos)]);
}

function buildStepMetadata(createdMs) {
  return pbBytes(1, pbTimestamp(createdMs));
}

function buildGenMetadata({ stepIndices, executionId, modelName, inputTokens, outputTokens, cacheReadTokens, requestId }) {
  const usage = Buffer.concat([
    pbVarint(2, inputTokens),
    pbVarint(3, outputTokens),
    pbVarint(5, cacheReadTokens),
  ]);
  const reqEntry = Buffer.concat([
    pbBytes(1, Buffer.from('request_id')),
    pbBytes(2, Buffer.from(requestId)),
  ]);
  const chat = Buffer.concat([
    pbBytes(4, usage),
    pbBytes(20, reqEntry),
    pbBytes(21, Buffer.from(modelName)),
  ]);
  return Buffer.concat([
    pbBytes(1, chat),
    ...stepIndices.map((idx) => pbVarint(2, idx)),
    pbBytes(4, Buffer.from(executionId)),
  ]);
}

test('usage-reader decodes SQLite protobuf payloads, filters by sinceMs, deduplicates, and invalidates cache', () => {
  const appDir = mkdtempSync(join(tmpdir(), 'agy-cmp-usage-'));
  try {
    const convDir = join(appDir, 'conversations');
    mkdirSync(convDir, { recursive: true });
    const dbPath = join(convDir, 'conv-alpha.db');
    const db = new DatabaseSync(dbPath);
    db.exec('CREATE TABLE steps (idx INTEGER PRIMARY KEY, metadata BLOB);');
    db.exec('CREATE TABLE gen_metadata (idx INTEGER PRIMARY KEY, data BLOB);');

    const tOld = 1_700_000_000_000;
    const tNew = 1_700_000_050_000;
    db.prepare('INSERT INTO steps (idx, metadata) VALUES (?, ?)').run(1, buildStepMetadata(tOld));
    db.prepare('INSERT INTO steps (idx, metadata) VALUES (?, ?)').run(2, buildStepMetadata(tNew));

    db.prepare('INSERT INTO gen_metadata (idx, data) VALUES (?, ?)').run(
      1,
      buildGenMetadata({
        stepIndices: [1],
        executionId: 'exec-1',
        modelName: 'gemini-4-neon',
        inputTokens: 1000,
        outputTokens: 200,
        cacheReadTokens: 500,
        requestId: 'req-old',
      }),
    );
    db.prepare('INSERT INTO gen_metadata (idx, data) VALUES (?, ?)').run(
      2,
      buildGenMetadata({
        stepIndices: [2],
        executionId: 'exec-2',
        modelName: 'gemini-4-neon',
        inputTokens: 2000,
        outputTokens: 400,
        cacheReadTokens: 1000,
        requestId: 'req-new',
      }),
    );
    db.close();

    const reader = createUsageReader({ appDataDir: appDir, includeCli: false });
    const res1 = reader.collectUsageSince(tOld);
    assert.equal(res1.events.length, 1);
    assert.equal(res1.events[0].id, 'req-new');
    assert.equal(res1.events[0].inputTokens, 2000);
    assert.equal(res1.events[0].cacheReadTokens, 1000);
    assert.equal(res1.events[0].outputTokens, 400);

    // Append another generation after tNew and ensure mtime cache invalidates cleanly
    const db2 = new DatabaseSync(dbPath);
    const tNew2 = 1_700_000_090_000;
    db2.prepare('INSERT INTO steps (idx, metadata) VALUES (?, ?)').run(3, buildStepMetadata(tNew2));
    db2.prepare('INSERT INTO gen_metadata (idx, data) VALUES (?, ?)').run(
      3,
      buildGenMetadata({
        stepIndices: [3],
        executionId: 'exec-3',
        modelName: 'gemini-4-hydrogen',
        inputTokens: 3000,
        outputTokens: 600,
        cacheReadTokens: 0,
        requestId: 'req-new-2',
      }),
    );
    db2.close();
    // Bump mtime explicitly in case filesystem mtime granularity is coarse
    const bump = new Date(Date.now() + 2000);
    utimesSync(dbPath, bump, bump);

    const res2 = reader.collectUsageSince(tOld);
    assert.equal(res2.events.length, 2);
    assert.deepEqual(
      res2.events.map((e) => e.id).sort(),
      ['req-new', 'req-new-2'],
    );
  } finally {
    rmSync(appDir, { recursive: true, force: true });
  }
});
