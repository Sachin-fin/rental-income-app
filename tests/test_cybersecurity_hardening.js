// tests/test_cybersecurity_hardening.js
// Comprehensive Cyber Security & Data Breach Prevention Verification Suite:
// - HTTP CSP, CORP, X-Permitted-Cross-Domain-Policies & API no-store headers
// - Strict multi-tenant Supabase RLS on SaaS companies & subscriptions
// - API timing-safe auth, prototype-pollution sanitizer, 413 payload limit, 429 rate limit & 403 CSRF guard
// - Client PII Privacy Shield masking, XSS/SQLi threat detector, 15-min idle auto-lock & AES-256-GCM backup

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const assert = require('assert');
const { pathToFileURL } = require('url');

console.log('=== Testing Enterprise Cyber Security & Data Breach Prevention Hardening ===');

function createMockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    status(c) { this.statusCode = c; return this; },
    json(p) { this.body = p; return this; },
    end() { return this; }
  };
}

(async () => {
  // 1. Verify Hardened HTTP Headers in vercel.json
  const vercelCfg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../vercel.json'), 'utf8'));
  const rootHdrs = (vercelCfg.headers.find((h) => h.source === '/(.*)') || {}).headers || [];
  const rootMap = Object.fromEntries(rootHdrs.map((h) => [h.key, h.value]));
  assert.ok(rootMap['Content-Security-Policy'] && rootMap['Content-Security-Policy'].includes("frame-ancestors 'none'"), 'CSP must include frame-ancestors none');
  assert.ok(rootMap['Content-Security-Policy'].includes("object-src 'none'"), 'CSP must disallow object-src');
  assert.strictEqual(rootMap['Cross-Origin-Resource-Policy'], 'same-origin');
  assert.strictEqual(rootMap['X-Permitted-Cross-Domain-Policies'], 'none');

  const apiHdrs = (vercelCfg.headers.find((h) => h.source === '/api/(.*)') || {}).headers || [];
  const apiMap = Object.fromEntries(apiHdrs.map((h) => [h.key, h.value]));
  assert.ok(apiMap['Cache-Control'] && apiMap['Cache-Control'].includes('no-store'), '/api/(.*) must enforce Cache-Control: no-store');
  console.log('✓ 1. Hardened HTTP Security Headers (CSP, CORP, X-Permitted-Cross-Domain-Policies, API no-store) verified');

  // 2. Verify Strict Tenant-Isolated RLS in supabase-schema.sql
  const sql = fs.readFileSync(path.resolve(__dirname, '../supabase-schema.sql'), 'utf8');
  assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS public.security_audit_logs'), 'security_audit_logs table must be defined');
  assert.ok(!sql.includes('ON public.companies FOR SELECT USING (true)'), 'companies table must NOT allow anonymous USING(true) enumeration');
  assert.ok(!sql.includes('ON public.subscriptions FOR SELECT USING (true)'), 'subscriptions table must NOT allow anonymous USING(true) enumeration');
  assert.ok(sql.includes("auth.jwt() ->> 'email'"), 'SaaS RLS policies must scope reads to authenticated JWT email');
  console.log('✓ 2. Strict Multi-Tenant Supabase RLS & security_audit_logs table verified');

  // 3. Verify API Security Guards (Timing-Safe Compare, Prototype Pollution, 413 Payload Size, 429 Rate Limit, 403 CSRF)
  const utils = await import(pathToFileURL(path.resolve(__dirname, '../api/_saas-utils.js')).href);
  assert.strictEqual(utils.timingSafeStringEqual('secret_abc_123', 'secret_abc_123'), true);
  assert.strictEqual(utils.timingSafeStringEqual('secret_abc_123', 'secret_abc_124'), false);
  assert.strictEqual(utils.timingSafeStringEqual('short', 'much_longer_secret'), false);

  const polluted = JSON.parse('{"name":"Acme","__proto__":{"isAdmin":true},"constructor":{"bad":1},"nested":{"prototype":{"x":1},"ok":"yes"}}');
  const sanitized = utils.sanitizeObjectDeep(polluted);
  assert.strictEqual(Object.prototype.hasOwnProperty.call(sanitized, '__proto__'), false, '__proto__ must be stripped');
  assert.strictEqual(Object.prototype.hasOwnProperty.call(sanitized, 'constructor'), false, 'constructor must be stripped');
  assert.strictEqual(Object.prototype.hasOwnProperty.call(sanitized.nested, 'prototype'), false, 'nested prototype must be stripped');
  assert.strictEqual(sanitized.nested.ok, 'yes');

  const hugeParsed = utils.parseJsonBodySafe({ body: 'x'.repeat(70000) }, 65536);
  assert.strictEqual(hugeParsed.ok, false);
  assert.strictEqual(hugeParsed.errorStatus, 413, 'Oversized payload must return 413');

  // Test Same-Origin CSRF Guard
  const rCsrfBlocked = createMockRes();
  const csrfPass = utils.checkSameOriginCsrf(
    { headers: { origin: 'https://evil-attacker.example', host: 'rentmaster.vercel.app' } },
    rCsrfBlocked
  );
  assert.strictEqual(csrfPass, false);
  assert.strictEqual(rCsrfBlocked.statusCode, 403, 'Cross-origin POST must return 403');

  const rCsrfOk = createMockRes();
  assert.strictEqual(
    utils.checkSameOriginCsrf({ headers: { origin: 'https://rentmaster.vercel.app', host: 'rentmaster.vercel.app' } }, rCsrfOk),
    true
  );

  // Test Rate Limiter (429 after limit exceeded)
  utils.resetApiRateLimitsForTest();
  for (let i = 0; i < 3; i++) {
    const r = createMockRes();
    assert.strictEqual(utils.checkApiRateLimit({ headers: { 'x-forwarded-for': '203.0.113.9' } }, r, { bucket: 'test_sec', limit: 3, windowMs: 60000 }), true);
  }
  const r429 = createMockRes();
  const allowed4th = utils.checkApiRateLimit({ headers: { 'x-forwarded-for': '203.0.113.9' } }, r429, { bucket: 'test_sec', limit: 3, windowMs: 60000 });
  assert.strictEqual(allowed4th, false);
  assert.strictEqual(r429.statusCode, 429, '4th request above limit=3 must return 429');
  assert.ok(Number(r429.headers['retry-after']) >= 1, '429 response must set Retry-After header');
  utils.resetApiRateLimitsForTest();
  console.log('✓ 3. API Security Guards verified (Timing-Safe Compare, Prototype Pollution, 413 Size Limit, 403 CSRF, 429 Rate Limit)');

  // 4. Verify Client Cyber Security Engine (PII Masking, Threat Detector, Idle Auto-Lock, AES-256-GCM Backup, 10/10 A+ Posture)
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  ['headerPrivacyShieldBtn', 'dsExportEncryptedBackupBtn', 'dsImportEncryptedBackupInput', 'dsTogglePrivacyShieldBtn'].forEach((id) => {
    assert.ok(html.includes(`id="${id}"`), `Missing cybersecurity UI element #${id}`);
  });

  const storage = {};
  const mockLocalStorage = {
    getItem: (k) => (k in storage ? storage[k] : null),
    setItem: (k, v) => { storage[k] = String(v); },
    removeItem: (k) => { delete storage[k]; },
    clear: () => { Object.keys(storage).forEach((k) => delete storage[k]); }
  };
  const elements = {};
  function makeEl(id, tag = 'div') {
    return {
      id,
      tagName: tag.toUpperCase(),
      value: '',
      checked: false,
      className: '',
      textContent: '',
      innerHTML: '',
      style: {},
      dataset: {},
      children: [],
      classList: {
        _set: new Set(id.includes('Modal') ? ['hidden'] : []),
        add(...c) { c.forEach((x) => this._set.add(x)); },
        remove(...c) { c.forEach((x) => this._set.delete(x)); },
        contains(c) { return this._set.has(c); },
        toggle(c) { if (this._set.has(c)) { this._set.delete(c); return false; } this._set.add(c); return true; }
      },
      addEventListener() {},
      setAttribute(k, v) { this[k] = v; },
      getAttribute(k) { return this[k] || null; },
      closest() { return null; },
      appendChild(child) { this.children.push(child); return child; },
      querySelector() { return null; },
      querySelectorAll() { return []; },
      click() {}
    };
  }
  const domListeners = [];
  const sandbox = {
    window: {},
    document: {
      getElementById: (id) => (elements[id] || (elements[id] = makeEl(id))),
      createElement: (tag) => makeEl('el_' + tag, tag),
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {},
      body: makeEl('body')
    },
    localStorage: mockLocalStorage,
    crypto: crypto.webcrypto,
    TextEncoder,
    TextDecoder,
    Buffer,
    console,
    setTimeout: (fn) => fn(),
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    alert: () => {},
    confirm: () => true,
    prompt: () => '',
    URL: { createObjectURL: () => 'blob:mock', revokeObjectURL: () => {} },
    Blob: function (parts, opts) { this.parts = parts; this.opts = opts; }
  };
  sandbox.window = sandbox;
  sandbox.window.addEventListener = (ev, cb) => {
    if (ev === 'DOMContentLoaded') domListeners.push(cb);
  };

  const sStart = html.indexOf('<script>');
  const sEnd = html.indexOf('</script>', sStart);
  vm.createContext(sandbox);
  vm.runInContext(html.slice(sStart + 8, sEnd), sandbox);
  domListeners.forEach((fn) => fn());

  // 4a. PII Masking & Privacy Shield Toggle
  assert.strictEqual(sandbox.maskPiiValue('ABCPS1234D', 'pan'), 'ABC****34D');
  assert.strictEqual(sandbox.maskPiiValue('4891-2019-3312', 'aadhaar'), 'XXXX-XXXX-3312');
  assert.strictEqual(sandbox.maskPiiValue('9811012345', 'phone'), 'XXXXXX2345');
  assert.strictEqual(sandbox.maskPiiValue('priya.patel@example.com', 'email'), 'p***@example.com');
  assert.strictEqual(sandbox.maskPiiValue('07AABCU9603R1ZM', 'gstin'), '07*********R1ZM');

  assert.strictEqual(sandbox.togglePiiPrivacyMode(), true);
  assert.strictEqual(sandbox.document.body.classList.contains('pii-privacy-mode'), true);
  assert.strictEqual(sandbox.togglePiiPrivacyMode(), false);
  assert.strictEqual(sandbox.document.body.classList.contains('pii-privacy-mode'), false);

  // 4b. XSS / SQLi / Prototype Pollution Threat Detection
  const threat1 = sandbox.detectSuspiciousPayload('<script>fetch("https://evil.test")</script>');
  assert.strictEqual(threat1.suspicious, true);
  assert.ok(threat1.signatures.includes('xss_script_tag'));

  const threat2 = sandbox.detectSuspiciousPayload("admin' OR '1'='1; DROP TABLE tenants;");
  assert.strictEqual(threat2.suspicious, true);
  assert.ok(threat2.signatures.includes('sqli_pattern'));

  const safeInput = sandbox.detectSuspiciousPayload('Flat 104, Green Park Main, New Delhi');
  assert.strictEqual(safeInput.suspicious, false);

  // 4c. 15-Min Idle Session Auto-Lock (sign in first so an active authenticated session exists)
  elements.authLoginIdentifier = makeEl('authLoginIdentifier', 'input');
  elements.authLoginIdentifier.value = 'abcltd9925@gmail.com';
  elements.authLoginPassword = makeEl('authLoginPassword', 'input');
  elements.authLoginPassword.value = 'password123';
  await sandbox.handleAuthSignIn();

  const t0 = Date.now();
  sandbox.touchUserSessionActivity(t0);
  const activeCheck = sandbox.checkIdleSessionTimeout(t0 + 5 * 60 * 1000);
  assert.strictEqual(activeCheck.locked, false, '5m idle must NOT lock active session');
  const expiredCheck = sandbox.checkIdleSessionTimeout(t0 + 16 * 60 * 1000);
  assert.strictEqual(expiredCheck.locked, true, '16m idle must auto-lock unattended session');

  // 4d. AES-256-GCM + PBKDF2 Encrypted Backup Round-Trip & Tamper Rejection
  const origPropsCount = sandbox.state.properties.length;
  const encBundle = await sandbox.exportEncryptedBackupJson('StrongVault#2026!');
  assert.strictEqual(encBundle.format, 'RENTMASTER_AES256_GCM_V1');
  assert.strictEqual(encBundle.iterations, 120000);
  assert.ok(!JSON.stringify(encBundle).includes('Sagarpur'), 'Ciphertext must NOT leak plaintext property names');

  // Wrong passphrase must fail cleanly
  const badPassRes = await sandbox.importEncryptedBackupJson(encBundle, 'WrongPassword#999');
  assert.strictEqual(badPassRes.success, false, 'Wrong passphrase must fail AES-GCM decryption');

  // Tampered ciphertext must fail GCM authentication tag
  const tampered = { ...encBundle, cipherB64: 'AAAA' + encBundle.cipherB64.slice(4) };
  const tamperRes = await sandbox.importEncryptedBackupJson(tampered, 'StrongVault#2026!');
  assert.strictEqual(tamperRes.success, false, 'Tampered ciphertext must fail AES-GCM auth tag');

  // Correct passphrase decrypts & restores exact state
  sandbox.state.properties = [];
  const goodRestore = await sandbox.importEncryptedBackupJson(encBundle, 'StrongVault#2026!');
  assert.strictEqual(goodRestore.success, true, 'Valid AES-256-GCM encrypted backup must decrypt and restore');
  assert.strictEqual(sandbox.state.properties.length, origPropsCount);

  // 4e. Upgraded 10/10 Grade A+ Security Posture Report
  const secPosture = sandbox.getSecurityPostureReport();
  assert.strictEqual(secPosture.grade, 'A+');
  assert.strictEqual(secPosture.scorePct, 100);
  assert.strictEqual(secPosture.totalChecks, 10, 'Security Posture must report all 10 active enterprise security controls');
  console.log('✓ 4. Client Cyber Security Engine verified (PII Shield, Threat Detector, 15m Idle Lock, AES-256-GCM Backup, 10/10 Grade A+)');

  console.log('\n✅ ALL ENTERPRISE CYBER SECURITY & DATA BREACH PREVENTION TESTS PASSED 100%!');
})();
