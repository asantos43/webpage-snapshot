// Reference validator for WSNP files (wsnp-format/FORMAT.md): checks a .wsnp against the specification.
// Node only, no dependencies, so the viewer repository can reuse it.
//
// Usage: node wsnp-check.mjs <file.wsnp> [--password=…]
//   Prints the problems found and exits 1 if there are any. A password-protected file is checked
//   as far as its outer layout without --password, and fully (decrypted in memory) with it.
// As a module: checkWsnp(bytes, { password }) → { ok, protected, errors, manifest, entries, signature }
//   (`signature`: the result of checkSignature, section 12 of the format: unsigned, valid or invalid).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { decryptWsnp, checkEncryptionInfo, payloadSize } from './wsnp-crypt.mjs';

export const WSNP_TYPE = 'application/vnd.wsnp+zip';
export const WSNPX_TYPE = 'application/vnd.wsnp.x+zip';
const ASSET_FOLDERS = ['images', 'styles', 'fonts', 'media', 'files'];
// Section 2: what a reader accepts, in the sizes the ZIP declares.
export const MAX_TOTAL_SIZE = 2 ** 32 - 1; // all the entries, uncompressed
export const MAX_MANIFEST_SIZE = 64 * 2 ** 20;

/** The entries of a ZIP, from its central directory: { name, method, size, compressedSize, crc, offset, extraLength, read() }. */
export function readZip(bytes) {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw new Error('not a ZIP file (no end of central directory)');
  const count = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  const entries = [];
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(at) !== 0x02014b50) throw new Error('broken central directory');
    const flags = buf.readUInt16LE(at + 8);
    const method = buf.readUInt16LE(at + 10);
    const crc = buf.readUInt32LE(at + 16);
    const compressedSize = buf.readUInt32LE(at + 20);
    const size = buf.readUInt32LE(at + 24);
    const nameLength = buf.readUInt16LE(at + 28);
    const extra = buf.readUInt16LE(at + 30);
    const comment = buf.readUInt16LE(at + 32);
    const offset = buf.readUInt32LE(at + 42);
    const name = buf.toString('utf8', at + 46, at + 46 + nameLength);
    at += 46 + nameLength + extra + comment;
    if (buf.readUInt32LE(offset) !== 0x04034b50) throw new Error(`broken local header for ${name}`);
    const localName = buf.readUInt16LE(offset + 26);
    const extraLength = buf.readUInt16LE(offset + 28);
    const start = offset + 30 + localName + extraLength;
    entries.push({
      name, flags, method, size, compressedSize, crc, offset, extraLength,
      read() {
        const body = buf.subarray(start, start + compressedSize);
        if (method !== 0 && method !== 8) throw new Error(`${name}: unsupported compression method ${method}`);
        // Never more than the central directory declares (section 2): inflating stops there.
        const tooMuch = () => new Error(`${name}: holds more bytes than the ZIP declares`);
        let data = body;
        if (method === 8) {
          try { data = zlib.inflateRawSync(body, { maxOutputLength: size + 1 }); } catch (err) { throw err.code === 'ERR_BUFFER_TOO_LARGE' ? tooMuch() : new Error(`${name}: ${err.message}`); }
        }
        if (data.length > size) throw tooMuch();
        return new Uint8Array(data);
      },
    });
  }
  return entries;
}

export function isSafePath(p) {
  return p.length > 0 && p.length <= 255 && /^[A-Za-z0-9._/-]+$/.test(p)
    && p.split('/').every((part) => part && part !== '.' && part !== '..');
}

// ---------------------------------------------------------------- the signature (section 12)

// A raw public key wrapped as the SubjectPublicKeyInfo that Node's crypto reads.
const SPKI_PREFIX = {
  Ed25519: Buffer.from('302a300506032b6570032100', 'hex'),
  'ECDSA-P256-SHA256': Buffer.from('3059301306072a8648ce3d020106082a8648ce3d030107034200', 'hex'),
};
const KEY_BYTES = { Ed25519: 32, 'ECDSA-P256-SHA256': 65 };

/** The SHA-256 of a raw public key, lowercase hex: what identifies the signer. */
export const fingerprintOf = (publicKey) => crypto.createHash('sha256').update(publicKey).digest('hex');
/** The first 128 bits of a fingerprint, upper case, in groups of four: `5647-5AA7-5463-474C-0285-DF5D-BF2B-CAB7`. */
export const shortFingerprint = (fingerprint) => fingerprint.slice(0, 32).toUpperCase().match(/.{4}/g).join('-');

/**
 * Checks `signature.json` against the exact bytes of `manifest.json` as FORMAT.md section 12 says.
 * `signatureBytes` undefined means there is no signature.json: { state: 'unsigned' } (valid).
 * Otherwise { state: 'valid', algorithm, fingerprint, fingerprintShort } or
 * { state: 'invalid', reason: 'unreadable' | 'unsupported' | 'manifest-mismatch' | 'bad-signature', message }.
 */
export function checkSignature(manifestBytes, signatureBytes) {
  if (signatureBytes === undefined) return { state: 'unsigned' };
  const invalid = (reason, message) => ({ state: 'invalid', reason, message });
  const base64 = (v) => typeof v === 'string' && /^[A-Za-z0-9+/]+={0,2}$/.test(v);
  let record;
  try { record = JSON.parse(Buffer.from(signatureBytes).toString('utf8')); } catch { return invalid('unreadable', 'signature.json is not valid JSON'); }
  if (typeof record !== 'object' || record === null || Array.isArray(record)) return invalid('unreadable', 'signature.json is not an object');
  const { algorithm } = record;
  if (typeof algorithm !== 'string' || !Object.hasOwn(KEY_BYTES, algorithm)) return invalid('unsupported', `signature.json uses an algorithm this reader cannot check: ${JSON.stringify(algorithm)}`);
  if (record.signed !== 'manifest.json' || !base64(record.public_key) || !base64(record.signature) || typeof record.manifest_sha256 !== 'string') {
    return invalid('unreadable', 'signature.json is missing a field or has one that is not readable');
  }
  const publicKey = Buffer.from(record.public_key, 'base64');
  const signature = Buffer.from(record.signature, 'base64');
  if (publicKey.length !== KEY_BYTES[algorithm] || signature.length !== 64) return invalid('unreadable', 'signature.json has a key or a signature of the wrong size');
  const manifest = Buffer.from(manifestBytes);
  if (crypto.createHash('sha256').update(manifest).digest('hex') !== record.manifest_sha256.toLowerCase()) {
    return invalid('manifest-mismatch', 'the manifest was edited after it was signed (its SHA-256 is not the signed one)');
  }
  let ok = false;
  try {
    const key = crypto.createPublicKey({ key: Buffer.concat([SPKI_PREFIX[algorithm], publicKey]), format: 'der', type: 'spki' });
    ok = algorithm === 'Ed25519'
      ? crypto.verify(null, manifest, key, signature)
      : crypto.verify('sha256', manifest, { key, dsaEncoding: 'ieee-p1363' }, signature);
  } catch { return invalid('unreadable', 'signature.json holds a public key that is not valid'); }
  if (!ok) return invalid('bad-signature', 'the signature does not check with the public key in signature.json');
  const fingerprint = fingerprintOf(publicKey);
  return { state: 'valid', algorithm, fingerprint, fingerprintShort: shortFingerprint(fingerprint) };
}

const sha256 = async (bytes) => Buffer.from(await crypto.subtle.digest('SHA-256', bytes)).toString('hex');
const text = (bytes) => new TextDecoder().decode(bytes);

// Addresses that would make the page load something from the network when opened.
function onlineReferences(html) {
  const found = [];
  const re = (r) => [...html.matchAll(r)].map((m) => m[0].slice(0, 120));
  found.push(...re(/<(?:img|source|video|audio|track|embed|iframe|input|script)\b[^>]*?\s(?:src|poster|data)\s*=\s*["']?(?:https?:)?\/\/[^\s"'>]+/gi));
  found.push(...re(/<(?:img|source)\b[^>]*?\ssrcset\s*=\s*["'][^"']*(?:https?:)?\/\/[^"']*/gi));
  for (const tag of html.match(/<link\b[^>]*>/gi) || []) {
    const rel = (tag.match(/\srel\s*=\s*["']?([^"'>]+)/i) || [])[1] || '';
    if (/stylesheet|icon|preload|prefetch|modulepreload|manifest|dictionary/i.test(rel) && /\shref\s*=\s*["']?(?:https?:)?\/\//i.test(tag)) found.push(tag.slice(0, 120));
  }
  found.push(...cssOnline(html));
  return found;
}
const cssOnline = (css) => [...css.matchAll(/url\(\s*["']?(?:https?:)?\/\/[^)]*\)|@import\s+(?:url\()?\s*["']?(?:https?:)?\/\/[^;]*/gi)].map((m) => m[0].slice(0, 120));

/**
 * Checks a WSNP file. `bytes`: the whole file. Returns { ok, protected, errors, manifest, entries }.
 */
export async function checkWsnp(bytes, options = {}) {
  const result = { ok: false, protected: false, errors: [], manifest: null, entries: [], signature: null };
  try {
    return await inspect(bytes, options, result);
  } catch (err) { // an entry that cannot be read, or a value of a type nothing expected
    result.errors.push(err.message);
    result.ok = false;
    return result;
  }
}

async function inspect(bytes, { password }, result) {
  const { errors } = result;
  const fail = (message) => { errors.push(message); return result; };
  bytes = new Uint8Array(bytes);

  // Identification: `mimetype` first, stored, no extra field, its content at byte 38.
  const head = Buffer.from(bytes.subarray(0, 38 + WSNPX_TYPE.length));
  if (head.length < 38 || head.readUInt32LE(0) !== 0x04034b50) return fail('not a ZIP file');
  if (head.toString('latin1', 30, 38) !== 'mimetype') return fail('the first entry is not "mimetype"');
  if (head.readUInt16LE(8) !== 0) errors.push('"mimetype" is compressed (it must be stored)');
  if (head.readUInt16LE(28) !== 0) errors.push('"mimetype" has an extra field');
  let entries;
  try { entries = readZip(bytes); } catch (err) { return fail(err.message); }
  result.entries = entries;
  if (entries[0]?.name !== 'mimetype') return fail('the first entry is not "mimetype"');
  if (entries.reduce((n, e) => n + e.size, 0) > MAX_TOTAL_SIZE) return fail('too large: the entries add up to more than 4 294 967 295 bytes uncompressed');
  if (entries.some((e) => e.name === 'manifest.json' && e.size > MAX_MANIFEST_SIZE)) return fail('too large: manifest.json is over 64 MiB');
  if (errors.length) return result;
  const mediaType = text(entries[0].read());
  if (mediaType === WSNPX_TYPE) return fail('this is a .wsnpx file (a snapshot with an application of its own), which this reader does not open');
  if (mediaType !== WSNP_TYPE) return fail(`"mimetype" is "${mediaType}", not ${WSNP_TYPE}`);
  if (entries.some((e) => e.flags & 1)) return fail('ZIP-level encryption is not allowed');

  const byName = new Map(entries.map((e) => [e.name, e]));

  // A password-protected file: mimetype, encryption.json and _wsnp/encrypted only.
  if (byName.has('encryption.json')) {
    result.protected = true;
    const names = entries.map((e) => e.name).join(', ');
    if (names !== 'mimetype, encryption.json, _wsnp/encrypted') return fail(`a protected file holds exactly mimetype, encryption.json and _wsnp/encrypted, in that order (found ${names})`);
    let info;
    try { info = JSON.parse(text(byName.get('encryption.json').read())); } catch { return fail('encryption.json is not valid JSON'); }
    errors.push(...checkEncryptionInfo(info));
    if (!errors.length && byName.get('_wsnp/encrypted').size !== payloadSize(info)) errors.push('encryption.json: "payload_bytes" does not match the size of the protected content');
    if (errors.length || password === undefined) {
      result.ok = !errors.length;
      return result;
    }
    let inner;
    try { inner = await decryptWsnp(bytes, password); } catch (err) { return fail(err.message); }
    const checked = await checkWsnp(inner, {});
    if (checked.protected) return fail('the decrypted content is protected again');
    return { ...checked, protected: true, errors: checked.errors.map((e) => `(decrypted) ${e}`) };
  }

  // The manifest.
  if (!byName.has('manifest.json')) return fail('no manifest.json');
  let manifest;
  const manifestBytes = byName.get('manifest.json').read();
  try { manifest = JSON.parse(text(manifestBytes)); } catch { return fail('manifest.json is not valid JSON'); }
  result.manifest = manifest;
  const need = (ok, message) => { if (!ok) errors.push(`manifest: ${message}`); };
  const isString = (v) => typeof v === 'string';
  need(manifest.format === 'wsnp', '"format" must be "wsnp"');
  const [major] = String(manifest.format_version || '').split('.');
  need(/^\d+\.\d+$/.test(manifest.format_version || ''), '"format_version" must be "major.minor"');
  if (major && major !== '1') return fail(`format version ${manifest.format_version} is not supported (this reader knows 1.x)`);
  need(isString(manifest.generator?.name) && isString(manifest.generator?.version), '"generator" needs "name" and "version"');
  need(isString(manifest.created) && !Number.isNaN(Date.parse(manifest.created)), '"created" must be an ISO 8601 date');
  need(isString(manifest.title), '"title" must be a string');
  need(isString(manifest.description), '"description" must be a string');
  let sourceOk = false;
  try { sourceOk = ['http:', 'https:', 'file:'].includes(new URL(manifest.source?.url).protocol); } catch { /* not a URL */ }
  need(sourceOk, '"source.url" must be the page\'s address');
  need(!manifest.source || (isString(manifest.source.canonical ?? '') && isString(manifest.source.language ?? '')), '"source.canonical" and "source.language" must be strings');
  need(Array.isArray(manifest.pages) && manifest.pages.length === 1, '"pages" must list exactly one page in a .wsnp');
  for (const page of manifest.pages || []) {
    need(isString(page.entry) && byName.has(page.entry), `page entry "${page.entry}" is missing`);
  }
  if (manifest.preview !== undefined) need(byName.has(manifest.preview), `preview "${manifest.preview}" is missing`);
  need(Number.isFinite(manifest.viewport?.width) && Number.isFinite(manifest.viewport?.height), '"viewport" needs "width" and "height"');
  need(Array.isArray(manifest.files), '"files" must be a list');
  need(Array.isArray(manifest.failed), '"failed" must be a list');
  if (errors.length) return result;

  // The signature, if there is one (1.1): unsigned is valid; one that cannot be checked or does not check is refused.
  result.signature = checkSignature(manifestBytes, byName.get('signature.json')?.read());
  if (result.signature.state === 'invalid') errors.push(`signature: ${result.signature.message}`);

  // Every file listed, present, with its size, hash and type; the path rules.
  const listed = new Map();
  const lower = new Set();
  for (const f of manifest.files) {
    if (!isString(f.path)) { errors.push('a file entry has no "path"'); continue; }
    if (listed.has(f.path)) errors.push(`${f.path} is listed twice`);
    listed.set(f.path, f);
  }
  for (const e of entries) {
    if (!isSafePath(e.name)) errors.push(`unsafe path "${e.name}"`);
    if (lower.has(e.name.toLowerCase())) errors.push(`"${e.name}" clashes with another name when case is ignored`);
    lower.add(e.name.toLowerCase());
    if (e.method !== 0 && e.method !== 8) errors.push(`${e.name}: compression method ${e.method} (only stored or DEFLATE)`);
    // The entries the manifest does not list: it cannot list itself, and signature.json signs it.
    if (e.name === 'mimetype' || e.name === 'manifest.json' || e.name === 'signature.json') continue;
    const parts = e.name.split('/');
    if (parts[0] === 'assets' && (parts.length < 3 || !ASSET_FOLDERS.includes(parts[1]))) {
      errors.push(`${e.name} is not in one of the assets/ folders (${ASSET_FOLDERS.join(', ')})`);
    }
    const f = listed.get(e.name);
    if (!f) { errors.push(`${e.name} is not listed in the manifest`); continue; }
    const data = e.read();
    if (f.bytes !== data.length) errors.push(`${e.name}: size ${data.length}, the manifest says ${f.bytes}`);
    if (!isString(f.media_type) || !/^[a-z]+\/[a-z0-9.+-]+$/.test(f.media_type)) errors.push(`${e.name}: no valid "media_type"`);
    if (f.sha256 !== await sha256(data)) errors.push(`${e.name}: SHA-256 does not match`);
    if (!['page', 'tab', 'network', 'picture', 'generated'].includes(f.source)) errors.push(`${e.name}: unknown "source" ${f.source}`);
    if (/\.html?$/i.test(e.name)) {
      const html = text(data);
      for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
        const attrs = m[1];
        const isData = /\stype\s*=\s*["']?application\/(?:ld\+)?json/i.test(attrs);
        if (!isData && !/\ssrc\s*=/i.test(attrs)) errors.push(`${e.name}: inline script (not allowed)`);
        if (/\ssrc\s*=/i.test(attrs) && !/\ssrc\s*=\s*["']?_wsnp\//i.test(attrs)) errors.push(`${e.name}: a script that is not the format's own (_wsnp/)`);
      }
      for (const ref of onlineReferences(html)) errors.push(`${e.name}: loads from the network: ${ref}`);
    }
    if (/\.css$/i.test(e.name)) for (const ref of cssOnline(text(data))) errors.push(`${e.name}: loads from the network: ${ref}`);
  }
  for (const p of listed.keys()) if (!byName.has(p)) errors.push(`${p} is listed in the manifest but missing`);
  result.ok = !errors.length;
  return result;
}

// Command line.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const file = args.find((a) => !a.startsWith('--'));
  const password = args.find((a) => a.startsWith('--password='))?.slice(11);
  if (!file) {
    console.error('usage: node wsnp-check.mjs <file.wsnp> [--password=…]');
    process.exit(2);
  }
  const result = await checkWsnp(fs.readFileSync(file), { password });
  for (const e of result.errors) console.log(`  ✗ ${e}`);
  if (result.ok) {
    const m = result.manifest;
    const sig = result.signature;
    const signed = sig?.state === 'valid' ? `, signed by ${sig.fingerprintShort} (${sig.algorithm})` : sig?.state === 'unsigned' ? ', not signed (nothing protects its information)' : '';
    console.log(result.protected && !m ? `OK (password-protected; give --password=… to check its content): ${file}` : `OK ${file}: "${m.title}" from ${m.source.url}, ${m.files.length} files${result.protected ? ', password-protected' : ''}${signed}`);
  } else {
    console.log(`INVALID ${file} (${result.errors.length} problem${result.errors.length === 1 ? '' : 's'})`);
    process.exitCode = 1;
  }
}
