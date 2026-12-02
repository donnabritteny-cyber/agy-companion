import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

export const ACTIVE_SERVICE = 'gemini';
export const ACTIVE_USERNAME = 'antigravity';
export const ACTIVE_TARGET = 'gemini:antigravity';
export const VAULT_SERVICE = 'agy-companion-account';

const ACCOUNT_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const CRED_EMAIL_RE = /^[^\s@"\\]+@[^\s@"\\]+\.[^\s@"\\]+$/;

function normalizeEmail(email) {
  const value = String(email || '').trim().toLowerCase();
  return CRED_EMAIL_RE.test(value) ? value : '';
}

function shortHash(buffer) {
  return createHash('sha256').update(buffer).digest('hex').slice(0, 12).toUpperCase();
}

function mismatchResult(actualEmail, expectedEmail) {
  return {
    ok: false,
    mismatch: true,
    actualEmail,
    expectedEmail,
    error: `当前系统凭据属于 ${actualEmail}，与目标账号 ${expectedEmail} 不一致，已跳过写入以防串号`,
  };
}

/**
 * Extract the authenticated email embedded in Antigravity's serialized token JSON.
 */
export function extractCredentialEmail(bufferOrText) {
  if (!bufferOrText) return '';
  try {
    const text = Buffer.isBuffer(bufferOrText) ? bufferOrText.toString('utf8') : String(bufferOrText);
    const trimmed = text.trim();
    if (!trimmed.startsWith('{')) return '';
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object') {
      const direct = normalizeEmail(parsed.id_token_email);
      if (direct) return direct;
      if (typeof parsed.token === 'string' && parsed.token) {
        const inner = Buffer.from(parsed.token, 'base64');
        try {
          return extractCredentialEmail(inner);
        } finally {
          inner.fill(0);
        }
      }
    }
  } catch {}
  return '';
}

/**
 * Resolve the isolated vault target name for a saved account slot.
 */
export function vaultTargetFor(accountId) {
  const id = String(accountId || '').trim();
  if (!ACCOUNT_ID_RE.test(id)) throw new Error('账号标识无效');
  return `agy-companion:account:${id}`;
}

function splitTarget(target) {
  if (target === ACTIVE_TARGET) {
    return { service: ACTIVE_SERVICE, account: ACTIVE_USERNAME };
  }
  const prefix = 'agy-companion:account:';
  if (typeof target === 'string' && target.startsWith(prefix)) {
    const account = target.slice(prefix.length);
    if (!ACCOUNT_ID_RE.test(account)) throw new Error('账号标识无效');
    return { service: VAULT_SERVICE, account };
  }
  throw new Error('不支持的凭据目标');
}

/**
 * Build JXA script reading a Keychain generic password silently without triggering UI prompts.
 */
export function buildMacKeychainReadScript({ service, account }) {
  return [
    "ObjC.import('Foundation');",
    "ObjC.import('Security');",
    "ObjC.import('stdlib');",
    "let step = 'init';",
    'try {',
    "  if (typeof ObjC.bindFunction === 'function') {",
    "    ObjC.bindFunction('SecKeychainSetUserInteractionAllowed', ['int', ['bool']]);",
    "    ObjC.bindFunction('SecItemCopyMatching', ['int', ['id', 'id*']]);",
    '  }',
    "  if (typeof $.SecKeychainSetUserInteractionAllowed === 'function') $.SecKeychainSetUserInteractionAllowed(false);",
    "  const isRef = v => Boolean(v) && (Object.prototype.toString.call(v) === '[object Ref]' || String(v) === '[object Ref]');",
    "  const toObj = v => (isRef(v) && typeof ObjC.castRefToObject === 'function' ? ObjC.castRefToObject(v) : v);",
    `  const service = $(${JSON.stringify(String(service || ''))});`,
    `  const account = $(${JSON.stringify(String(account || ''))});`,
    "  const kClass = toObj($.kSecClass) || $('class');",
    "  const kGenp = toObj($.kSecClassGenericPassword) || $('genp');",
    "  const kSvc = toObj($.kSecAttrService) || $('svce');",
    "  const kAcct = toObj($.kSecAttrAccount) || $('acct');",
    "  const kRetData = toObj($.kSecReturnData) || $('r_Data');",
    "  const kMatchLimit = toObj($.kSecMatchLimit) || $('m_Limit');",
    "  const kMatchOne = toObj($.kSecMatchLimitOne) || $('m_LimitOne');",
    '  const query = $.NSMutableDictionary.alloc.init;',
    '  query.setObjectForKey(kGenp, kClass);',
    '  query.setObjectForKey(service, kSvc);',
    '  query.setObjectForKey(account, kAcct);',
    '  query.setObjectForKey($.NSNumber.numberWithBool(true), kRetData);',
    '  query.setObjectForKey(kMatchOne, kMatchLimit);',
    "  step = 'copy-matching';",
    '  const outRef = Ref();',
    '  const status = $.SecItemCopyMatching(query, outRef);',
    '  if (status !== 0) { console.log(step + " OSStatus " + status); $.exit(1); }',
    '  const dataObj = toObj(outRef[0]);',
    "  if (!dataObj || (typeof dataObj.isNil === 'function' && dataObj.isNil())) { console.log(\"empty data\"); $.exit(1); }",
    '  const b64 = ObjC.unwrap(dataObj.base64EncodedStringWithOptions(0));',
    '  const outData = $(b64 + "\\n").dataUsingEncoding($.NSUTF8StringEncoding);',
    '  $.NSFileHandle.fileHandleWithStandardOutput.writeData(outData);',
    '} catch (e) {',
    '  console.log(step + " exception: " + e);',
    '  $.exit(1);',
    '}',
  ].join('\n') + '\n';
}

/**
 * Build JXA script writing large Keychain payloads with Google Team ID Partition ACLs
 * so Antigravity can read restored credentials without interactive password prompts.
 */
export function buildMacKeychainWriteScript({ service, account, dataBase64 }) {
  return [
    "ObjC.import('Foundation');",
    "ObjC.import('Security');",
    "ObjC.import('stdlib');",
    "let step = 'init';",
    'try {',
    "  if (typeof ObjC.bindFunction === 'function') {",
    "    ObjC.bindFunction('SecItemUpdate', ['int', ['id', 'id']]);",
    "    ObjC.bindFunction('SecItemAdd', ['int', ['id', 'void*']]);",
    "    ObjC.bindFunction('SecTrustedApplicationCreateFromPath', ['int', ['string', 'id*']]);",
    "    ObjC.bindFunction('SecAccessCreate', ['int', ['id', 'id', 'id*']]);",
    "    ObjC.bindFunction('SecAccessCopyMatchingACLList', ['id', ['id', 'id']]);",
    "    ObjC.bindFunction('SecACLSetContents', ['int', ['id', 'void*', 'id', 'int']]);",
    "    ObjC.bindFunction('SecACLCreateWithSimpleContents', ['int', ['id', 'void*', 'id', 'int', 'id*']]);",
    "    ObjC.bindFunction('SecACLUpdateAuthorizations', ['int', ['id', 'id']]);",
    "    ObjC.bindFunction('SecCopyErrorMessageString', ['id', ['int', 'void*']]);",
    '  }',
    "  const isRef = v => Boolean(v) && (Object.prototype.toString.call(v) === '[object Ref]' || String(v) === '[object Ref]');",
    "  const toObj = v => (isRef(v) && typeof ObjC.castRefToObject === 'function' ? ObjC.castRefToObject(v) : v);",
    `  const service = $(${JSON.stringify(String(service || ''))});`,
    `  const account = $(${JSON.stringify(String(account || ''))});`,
    `  const data = $.NSData.alloc.initWithBase64EncodedStringOptions($(${JSON.stringify(String(dataBase64 || ''))}), 0);`,
    '  if (!data || data.isNil()) { console.log("invalid base64 payload"); $.exit(1); }',
    "  step = 'constants';",
    "  const kClass = toObj($.kSecClass) || $('class');",
    "  const kGenp = toObj($.kSecClassGenericPassword) || $('genp');",
    "  const kSvc = toObj($.kSecAttrService) || $('svce');",
    "  const kAcct = toObj($.kSecAttrAccount) || $('acct');",
    "  const kVal = toObj($.kSecValueData) || $('v_Data');",
    '  const kAccess = toObj($.kSecAttrAccess);',
    '  const query = $.NSMutableDictionary.alloc.init;',
    '  query.setObjectForKey(kGenp, kClass);',
    '  query.setObjectForKey(service, kSvc);',
    '  query.setObjectForKey(account, kAcct);',
    '  const attrs = $.NSMutableDictionary.alloc.init;',
    '  attrs.setObjectForKey(data, kVal);',
    "  step = 'update';",
    '  let status = $.SecItemUpdate(query, attrs);',
    '  if (status === -25300) {',
    '    const addQuery = query.mutableCopy;',
    '    addQuery.setObjectForKey(data, kVal);',
    '    const list = $.NSMutableArray.alloc.init;',
    "    for (const path of ['/usr/bin/osascript', '/usr/bin/security']) {",
    "      step = path === '/usr/bin/security' ? 'trusted-security' : 'trusted-self';",
    '      const app = Ref();',
    '      status = $.SecTrustedApplicationCreateFromPath(path, app);',
    '      if (status !== 0) break;',
    '      list.addObject(toObj(app[0]));',
    '    }',
    '    if (status === 0) {',
    "      step = 'access';",
    '      const access = Ref();',
    '      status = $.SecAccessCreate(service, list, access);',
    '      if (status === 0) {',
    '        const accessObj = toObj(access[0]);',
    "        const kPart = toObj($.kSecACLAuthorizationPartitionID) || $('ACLAuthorizationPartitionID');",
    '        const partitionXml = $(\'<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>Partitions</key><array><string>apple-tool:</string><string>apple:</string><string>teamid:EQHXZ8M8AV</string></array></dict></plist>\');',
    '        const existingAcls = $.SecAccessCopyMatchingACLList(accessObj, kPart);',
    '        if (existingAcls && (!existingAcls.isNil || !existingAcls.isNil()) && existingAcls.count > 0) {',
    "          step = 'partition-update';",
    '          status = $.SecACLSetContents(existingAcls.objectAtIndex(0), null, partitionXml, 0);',
    '        } else {',
    "          step = 'partition-create';",
    '          const aclRef = Ref();',
    '          status = $.SecACLCreateWithSimpleContents(accessObj, null, partitionXml, 0, aclRef);',
    '          if (status === 0) {',
    "            step = 'partition-auth';",
    '            const auths = $.NSMutableArray.alloc.init;',
    '            auths.addObject(kPart);',
    '            status = $.SecACLUpdateAuthorizations(toObj(aclRef[0]), auths);',
    '          }',
    '        }',
    '        if (status === 0) {',
    '          if (!kAccess) { status = -50; }',
    '          else {',
    "            step = 'add';",
    '            addQuery.setObjectForKey(accessObj, kAccess);',
    '            status = $.SecItemAdd(addQuery, null);',
    "            if (status === -25299) { step = 'update-after-dup'; status = $.SecItemUpdate(query, attrs); }",
    '          }',
    '        }',
    '      }',
    '    }',
    '  }',
    '  if (status !== 0) {',
    "    const errRef = typeof $.SecCopyErrorMessageString === 'function' ? $.SecCopyErrorMessageString(status, null) : null;",
    '    const errObj = errRef ? toObj(errRef) : null;',
    "    const msg = errObj ? (typeof ObjC.unwrap === 'function' ? ObjC.unwrap(errObj) : String(errObj)) : '';",
    '    console.log(step + " OSStatus " + status + (msg ? ": " + msg : ""));',
    '    $.exit(1);',
    '  }',
    '} catch (e) {',
    '  console.log(step + " exception: " + e);',
    '  $.exit(1);',
    '}',
  ].join('\n') + '\n';
}

/**
 * Create macOS Keychain vault for isolated per-account credential backup & restore.
 */
export function createCredentialVault({
  platform = process.platform,
  runSpawn = spawnSync,
} = {}) {
  const supported = platform === 'darwin';
  const backend = supported ? 'darwin-keychain' : 'unsupported';

  function probe() {
    if (supported) {
      return { supported: true, backend, reason: '' };
    }
    return { supported: false, backend, reason: '当前仅支持 macOS 钥匙串切换' };
  }

  function readMacSecret(service, account, { preferJxa = false } = {}) {
    const readViaJxa = () => {
      const script = buildMacKeychainReadScript({ service, account });
      const res = runSpawn('/usr/bin/osascript', ['-l', 'JavaScript'], {
        input: script,
        stdio: ['pipe', 'pipe', 'pipe'],
        timeout: 8000,
      });
      if (res.status !== 0 || !res.stdout) return null;
      const b64 = Buffer.from(res.stdout).toString('utf8').trim();
      if (!b64) return null;
      try {
        return Buffer.from(b64, 'base64').toString('utf8');
      } catch {
        return null;
      }
    };

    const readViaSecurity = () => {
      const res = runSpawn('/usr/bin/security', ['find-generic-password', '-s', service, '-a', account, '-w'], {
        timeout: 8000,
      });
      if (res.status !== 0 || !res.stdout) return null;
      return Buffer.from(res.stdout).toString('utf8').replace(/[\r\n]+$/, '');
    };

    if (preferJxa) {
      const fromJxa = readViaJxa();
      if (fromJxa !== null) return fromJxa;
      return readViaSecurity();
    }
    const fromSec = readViaSecurity();
    if (fromSec !== null) return fromSec;
    return readViaJxa();
  }

  function inspect(target) {
    if (!supported) return { exists: false, hash: '' };
    const { service, account } = splitTarget(target);
    const secret = readMacSecret(service, account, { preferJxa: service === VAULT_SERVICE });
    if (secret === null) return { exists: false, hash: '' };
    const buf = Buffer.from(secret, 'utf8');
    try {
      const hash = shortHash(buf);
      const email = extractCredentialEmail(buf);
      return { exists: true, hash, ...(email ? { email } : {}) };
    } finally {
      buf.fill(0);
    }
  }

  function has(target) {
    if (!supported) return false;
    const { service, account } = splitTarget(target);
    const res = runSpawn('/usr/bin/security', ['find-generic-password', '-s', service, '-a', account], {
      stdio: 'ignore',
      timeout: 8000,
    });
    return res.status === 0;
  }

  function copy(fromTarget, toTarget, { expectedEmail = '' } = {}) {
    if (!supported) return { ok: false, error: '当前仅支持 macOS 钥匙串切换' };
    const normalizedExpected = normalizeEmail(expectedEmail);
    const src = splitTarget(fromTarget);
    const dst = splitTarget(toTarget);

    const secret = readMacSecret(src.service, src.account, { preferJxa: src.service === VAULT_SERVICE });
    if (secret === null) {
      return { ok: false, error: '未能读取当前凭据' };
    }

    const buf = Buffer.from(secret, 'utf8');
    let email = '';
    let hash = '';
    try {
      email = extractCredentialEmail(buf);
      if (normalizedExpected && email && email !== normalizedExpected) {
        return mismatchResult(email, normalizedExpected);
      }
      hash = shortHash(buf);

      const cmdPrefix = `add-generic-password -U -s ${JSON.stringify(dst.service)} -a ${JSON.stringify(dst.account)} -X `;
      const hexCmdBytes = Buffer.byteLength(cmdPrefix, 'utf8') + buf.length * 2 + 1;
      const singleQuoteSafe = /^[\x20-\x7e]+$/.test(secret) && !secret.includes("'");
      const rawCmd = singleQuoteSafe
        ? `add-generic-password -U -s ${JSON.stringify(dst.service)} -a ${JSON.stringify(dst.account)} -w '${secret}'\n`
        : '';

      let writeRes;
      if (hexCmdBytes < 3800) {
        // Use `/usr/bin/security -i` via stdin so secrets never appear in argv.
        const hex = buf.toString('hex');
        writeRes = runSpawn('/usr/bin/security', ['-i'], {
          input: `${cmdPrefix}${hex}\n`,
          stdio: ['pipe', 'ignore', 'pipe'],
          timeout: 8000,
        });
      } else if (rawCmd && Buffer.byteLength(rawCmd, 'utf8') < 3800) {
        writeRes = runSpawn('/usr/bin/security', ['-i'], {
          input: rawCmd,
          stdio: ['pipe', 'ignore', 'pipe'],
          timeout: 8000,
        });
      } else {
        // Payloads exceeding `/usr/bin/security -i`'s 4096-byte line buffer use Security.framework via JXA stdin.
        const b64 = buf.toString('base64');
        const script = buildMacKeychainWriteScript({ service: dst.service, account: dst.account, dataBase64: b64 });
        writeRes = runSpawn('/usr/bin/osascript', ['-l', 'JavaScript'], {
          input: script,
          stdio: ['pipe', 'ignore', 'pipe'],
          timeout: 8000,
        });
      }

      if (writeRes.status !== 0) {
        return { ok: false, error: String(writeRes.stderr || '').trim() || '写入钥匙串失败' };
      }
      return { ok: true, bytes: Buffer.byteLength(secret, 'utf8'), hash, ...(email ? { email } : {}) };
    } finally {
      buf.fill(0);
    }
  }

  function remove(target) {
    if (!supported) return { ok: false, error: '当前仅支持 macOS 钥匙串切换' };
    const { service, account } = splitTarget(target);
    const res = runSpawn('/usr/bin/security', ['delete-generic-password', '-s', service, '-a', account], {
      stdio: 'ignore',
      timeout: 8000,
    });
    // Exit status 44 (errSecItemNotFound) means the slot is already absent.
    return { ok: res.status === 0 || res.status === 44 };
  }

  return {
    supported,
    backend,
    probe,
    has,
    inspect,
    copy,
    remove,
    targetFor: vaultTargetFor,
    saveActiveTo: (accountId, opts) => copy(ACTIVE_TARGET, vaultTargetFor(accountId), opts),
    restoreToActive: (accountId, opts) => copy(vaultTargetFor(accountId), ACTIVE_TARGET, opts),
    hasSaved: (accountId) => has(vaultTargetFor(accountId)),
    inspectSaved: (accountId) => inspect(vaultTargetFor(accountId)),
    inspectActive: () => inspect(ACTIVE_TARGET),
    removeSaved: (accountId) => remove(vaultTargetFor(accountId)),
  };
}
