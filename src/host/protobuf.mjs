/**
 * Minimal self-contained wire-format protobuf reader for local Antigravity SQLite blobs.
 * Unknown field numbers are preserved/skipped without requiring `.proto` schemas.
 */
export function decodeFields(bytes) {
  const data = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes || []);
  const result = new Map();
  let offset = 0;

  const readVarint = () => {
    let value = 0n;
    for (let shift = 0n; shift < 70n && offset < data.length; shift += 7n) {
      const byte = data[offset++];
      value |= BigInt(byte & 127) << shift;
      if ((byte & 128) === 0) return value;
    }
    throw new Error('Invalid protobuf varint');
  };

  while (offset < data.length) {
    const key = Number(readVarint());
    const number = key >>> 3;
    const wire = key & 7;
    if (!number) throw new Error('Invalid protobuf field number');
    let value;
    if (wire === 0) {
      value = Number(BigInt.asIntN(64, readVarint()));
    } else if (wire === 1 || wire === 2 || wire === 5) {
      const length = wire === 2 ? Number(readVarint()) : wire === 1 ? 8 : 4;
      if (length < 0 || offset + length > data.length) {
        throw new Error('Truncated protobuf payload');
      }
      value = data.subarray(offset, offset + length);
      offset += length;
    } else {
      throw new Error(`Unsupported protobuf wire type: ${wire}`);
    }
    if (!result.has(number)) result.set(number, []);
    result.get(number).push(value);
  }
  return result;
}

export const firstField = (map, number, fallback = null) => map?.get(number)?.[0] ?? fallback;

export const nestedFields = (map, number) => decodeFields(firstField(map, number));

export const decodeString = (map, number) => {
  const raw = firstField(map, number, null);
  return raw ? Buffer.from(raw).toString('utf8') : '';
};

/**
 * Decode protobuf Timestamp `{ seconds: 1, nanos: 2 }` into epoch milliseconds.
 */
export function decodeTimestampMs(bytes) {
  if (!bytes || !bytes.length) return null;
  const map = decodeFields(bytes);
  const sec = firstField(map, 1, 0);
  const nanos = firstField(map, 2, 0);
  if (!Number.isFinite(sec) || !Number.isFinite(nanos)) return null;
  return sec * 1000 + nanos / 1e6;
}
