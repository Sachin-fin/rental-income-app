// tests/test_production_deployment_readiness.js
// Comprehensive verification suite for Production Deployment Readiness:
// - Serverless API endpoints (/api/health, /api/supabase-config) + security guards
// - Full-field Supabase cloud sync + graceful schema fallback + offline queue
// - Salted default RBAC hashing & security posture reporting
// - Global Error Boundary, Network Resilience Monitor & Deployment Readiness Report

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const { execSync } = require('child_process');
const { pathToFileURL } = require('url');

console.log('=== Testing Production Deployment Readiness & Hardening ===');

function createMockRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    ended: false,
    setHeader(k, v) {
      this.headers[k.toLowerCase()] = v;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      this.ended = true;
      return this;
    },
    end() {
      this.ended = true;
      return this;
    }
  };
  return res;
}

(async () => {
  // 1. Run scripts/preflight.cjs
  execSync('node scripts/preflight.cjs', { stdio: 'pipe' });
  console.log('✓ 1. Pre-flight build validator (scripts/preflight.cjs) passed');

  // 2. Test /api/health endpoint
  const healthMod = await import(pathToFileURL(path.resolve(__dirname, '../api/health.js')).href);
  const healthHandler = healthMod.default;
  const rGet = createMockRes();
  healthHandler({ method: 'GET' }, rGet);
  assert.strictEqual(rGet.statusCode, 200, '/api/health GET must return 200');
  assert.strictEqual(rGet.body.status, 'ok', '/api/health status must be ok');
  assert.strictEqual(rGet.headers['x-content-type-options'], 'nosniff');

  const rPost = createMockRes();
  healthHandler({ method: 'POST' }, rPost);
  assert.strictEqual(rPost.statusCode, 405, '/api/health POST must return 405');
  console.log('✓ 2. /api/health endpoint verified (GET 200, POST 405, nosniff header)');

  // 3. Test /api/supabase-config endpoint & service_role leak guard
  const cfgMod = await import(pathToFileURL(path.resolve(__dirname, '../api/supabase-config.js')).href);
  const cfgHandler = cfgMod.default;

  const origUrl = process.env.SUPABASE_URL;
  const origKey = process.env.SUPABASE_ANON_KEY;

  // Test valid public anon key
  const anonPayload = Buffer.from(JSON.stringify({ role: 'anon' })).toString('base64url');
  const servicePayload = Buffer.from(JSON.stringify({ role: 'service_role' })).toString('base64url');
  process.env.SUPABASE_URL = 'https://prod-demo.supabase.co/';
  process.env.SUPABASE_ANON_KEY = `eyJhbGciOiJIUzI1NiJ9.${anonPayload}.sig`;

  const rCfgOk = createMockRes();
  cfgHandler({ method: 'GET' }, rCfgOk);
  assert.strictEqual(rCfgOk.statusCode, 200);
  assert.strictEqual(rCfgOk.body.connected, true);
  assert.strictEqual(rCfgOk.body.url, 'https://prod-demo.supabase.co');

  // Test service_role leak protection
  process.env.SUPABASE_ANON_KEY = `eyJhbGciOiJIUzI1NiJ9.${servicePayload}.sig`;
  const rCfgBlocked = createMockRes();
  cfgHandler({ method: 'GET' }, rCfgBlocked);
  assert.strictEqual(rCfgBlocked.body.anonKey, '', 'service_role JWT must NEVER be leaked by /api/supabase-config');
  assert.strictEqual(rCfgBlocked.body.connected, false);

  // Test invalid HTTP URL rejected
  process.env.SUPABASE_URL = 'http://insecure.example.com';
  process.env.SUPABASE_ANON_KEY = `eyJhbGciOiJIUzI1NiJ9.${anonPayload}.sig`;
  const rCfgBadUrl = createMockRes();
  cfgHandler({ method: 'GET' }, rCfgBadUrl);
  assert.strictEqual(rCfgBadUrl.body.url, '', 'Non-HTTPS URL must be rejected');

  // Test POST rejected
  const rCfgPost = createMockRes();
  cfgHandler({ method: 'POST' }, rCfgPost);
  assert.strictEqual(rCfgPost.statusCode, 405);

  if (origUrl === undefined) delete process.env.SUPABASE_URL;
  else process.env.SUPABASE_URL = origUrl;
  if (origKey === undefined) delete process.env.SUPABASE_ANON_KEY;
  else process.env.SUPABASE_ANON_KEY = origKey;
  console.log('✓ 3. /api/supabase-config verified (HTTPS validation, service_role leak guard, method restriction)');

  // 4. Test Runtime Resilience, Salted RBAC, & Full-Field Supabase Push with Schema Fallback
  const htmlContent = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  const scriptStart = htmlContent.indexOf('<script>');
  const scriptEnd = htmlContent.indexOf('</script>', scriptStart);
  const jsCode = htmlContent.slice(scriptStart + 8, scriptEnd);

  const storage = {};
  const mockLocalStorage = {
    getItem: (k) => (k in storage ? storage[k] : null),
    setItem: (k, v) => { storage[k] = String(v); },
    removeItem: (k) => { delete storage[k]; },
    clear: () => { Object.keys(storage).forEach((k) => delete storage[k]); }
  };

  const elements = {};
  function createMockEl(id, tag = 'div') {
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
        _set: new Set(),
        add(...cls) { cls.forEach((c) => this._set.add(c)); },
        remove(...cls) { cls.forEach((c) => this._set.delete(c)); },
        contains(c) { return this._set.has(c); }
      },
      addEventListener() {},
      setAttribute() {},
      getAttribute() { return null; },
      closest() { return null; },
      appendChild() {},
      querySelector() { return null; },
      querySelectorAll() { return []; }
    };
  }

  const windowListeners = {};
  const pushedTables = {};
  let simulateMissingColumnOnLandlord = false;

  const mockSupabase = {
    createClient: () => ({
      from: (tableName) => ({
        select: () => ({
          limit: () => Promise.resolve({ data: [], error: null }),
          order: () => Promise.resolve({ data: [], error: null }),
          eq: () => Promise.resolve({ data: [], error: null })
        }),
        upsert: (rows) => {
          if (simulateMissingColumnOnLandlord && tableName === 'landlord_settings' && rows && 'sac_code' in rows) {
            return Promise.resolve({
              data: null,
              error: { code: 'PGRST204', message: "Could not find the 'sac_code' column" }
            });
          }
          pushedTables[tableName] = rows;
          return Promise.resolve({ data: rows, error: null });
        }
      })
    })
  };

  const sandbox = {
    window: {},
    navigator: { onLine: true },
    location: { protocol: 'https:', hostname: 'rentmaster.vercel.app' },
    document: {
      getElementById: (id) => {
        if (!elements[id]) elements[id] = createMockEl(id);
        return elements[id];
      },
      createElement: (tag) => createMockEl('el_' + tag, tag),
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {},
      body: createMockEl('body')
    },
    localStorage: mockLocalStorage,
    console,
    setTimeout,
    clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
    alert: () => {},
    confirm: () => true,
    prompt: () => ''
  };
  sandbox.window = sandbox;
  sandbox.window.supabase = mockSupabase;
  sandbox.window.addEventListener = (ev, cb) => {
    if (!windowListeners[ev]) windowListeners[ev] = [];
    windowListeners[ev].push(cb);
  };

  vm.createContext(sandbox);
  vm.runInContext(jsCode, sandbox);
  (windowListeners.DOMContentLoaded || []).forEach((fn) => fn());

  // Verify default accounts use salted hashes & Security Posture counts them accurately
  const accounts = sandbox.getStoredAccounts();
  assert(accounts.length >= 4, 'Default RBAC accounts should exist');
  accounts.forEach((acc) => {
    assert(String(acc.password).startsWith('sh2$'), `Account ${acc.email} must store salted hash, not plaintext`);
  });
  const secReport = sandbox.getSecurityPostureReport();
  const hashCheck = secReport.checks.find((c) => c.id === 'password_hashing');
  assert(hashCheck && hashCheck.detail.startsWith(`${accounts.length}/${accounts.length}`), `Expected ${accounts.length}/${accounts.length} hashed accounts, got: ${hashCheck && hashCheck.detail}`);
  console.log(`✓ 4. Default RBAC accounts salted-hashed & Security Posture reports ${hashCheck.detail} (Grade ${secReport.grade})`);

  // Verify Global Error Boundary captures uncaught runtime errors
  assert(Array.isArray(windowListeners.error) && windowListeners.error.length > 0, 'window.error listener must be registered');
  assert(Array.isArray(windowListeners.unhandledrejection) && windowListeners.unhandledrejection.length > 0, 'unhandledrejection listener must be registered');
  windowListeners.error[0]({ message: 'Simulated runtime fault', filename: 'index.html', lineno: 42 });
  assert(sandbox.__rpmRuntimeErrors.length === 1, 'Error boundary must capture error in __rpmRuntimeErrors');

  // Verify Deployment Readiness Report
  const readiness = sandbox.getDeploymentReadinessReport();
  assert.strictEqual(readiness.appVersion, '1.0.0');
  assert.strictEqual(readiness.runtimeErrorCount, 1);
  assert.strictEqual(readiness.securityGrade, 'A+');
  console.log('✓ 5. Global Error Boundary & Deployment Readiness Report verified');

  // Verify full-field Supabase push (B2B tenant + property area + landlord GST) + graceful schema fallback
  sandbox.localStorage.setItem('rpm_supabase_url', 'https://prod-demo.supabase.co');
  sandbox.localStorage.setItem('rpm_supabase_key', 'eyJhbGciOiJIUzI1NiJ9.mockanon.sig');
  sandbox.localStorage.setItem('rpm_supabase_autosync', 'true');
  sandbox.initSupabaseClient();

  sandbox.state.properties = [
    { id: 'p1', building: 'Cyber Hub', buildingType: 'Commercial', name: 'Office 401', superArea: 1850, carpetArea: 1400, rent: 95000, deposit: 285000 }
  ];
  sandbox.state.tenants = [
    { id: 't1', unit: 'Office 401', name: 'Acme Corp', isB2B: true, businessName: 'Acme Pvt Ltd', gstin: '07AABCU9603R1ZM', camAmount: 12000, rent: 95000, status: 'Active' }
  ];
  sandbox.state.landlord = { name: 'Rajesh Sharma', pan: 'ABCPS1234D', email: 'abcltd9925@gmail.com', gstin: '07AAAAA0000A1Z5', sacCode: '997212' };

  const okFull = await sandbox.pushToSupabase(true);
  assert.strictEqual(okFull, true, 'Full-field pushToSupabase must succeed');
  assert.strictEqual(pushedTables.properties[0].building_type, 'Commercial', 'Property building_type must be synced');
  assert.strictEqual(pushedTables.properties[0].super_area, 1850, 'Property super_area must be synced');
  assert.strictEqual(pushedTables.tenants[0].gstin, '07AABCU9603R1ZM', 'B2B tenant GSTIN must be synced');
  assert.strictEqual(pushedTables.tenants[0].cam_amount, 12000, 'B2B tenant CAM amount must be synced');
  assert.strictEqual(pushedTables.landlord_settings.sac_code, '997212', 'Landlord SAC code must be synced');

  // Now simulate legacy Supabase schema missing new landlord_settings columns
  simulateMissingColumnOnLandlord = true;
  const okFallback = await sandbox.pushToSupabase(true);
  assert.strictEqual(okFallback, true, 'pushToSupabase must gracefully fall back when remote schema lacks new columns');
  assert.strictEqual(pushedTables.landlord_settings.name, 'Rajesh Sharma');
  console.log('✓ 6. Full-field Supabase push & legacy-schema graceful fallback verified');

  // 7. Verify UI View & Efficiency Upgrades (Compact Density, Network Pill, 12x Ledger Optimization, Perf Telemetry)
  assert(htmlContent.includes('id="headerDensityToggleBtn"'), 'Header must include Compact Density Toggle button');
  assert(htmlContent.includes('id="headerNetworkStatusPill"'), 'Header must include Live Network Status pill');
  assert(htmlContent.includes('.dark .saas-card'), 'CSS must include Dark Mode .saas-card surface elevation');
  assert(htmlContent.includes('body.ui-compact-mode'), 'CSS must include Compact Density mode rules');

  const nextDensity = sandbox.toggleUiDensity();
  assert.strictEqual(nextDensity, 'compact', 'toggleUiDensity should switch to compact');
  assert.strictEqual(sandbox.document.body.classList.contains('ui-compact-mode'), true, 'body must have ui-compact-mode class');
  assert.strictEqual(sandbox.localStorage.getItem('rpm_ui_density'), 'compact');
  sandbox.toggleUiDensity();
  assert.strictEqual(sandbox.document.body.classList.contains('ui-compact-mode'), false, 'toggleUiDensity should restore comfortable mode');

  // Verify live network status pill reacts to offline / online events
  (windowListeners.offline || []).forEach((fn) => fn());
  assert.strictEqual(sandbox.document.getElementById('headerNetworkStatusText').textContent, 'Offline');
  (windowListeners.online || []).forEach((fn) => fn());
  assert.strictEqual(sandbox.document.getElementById('headerNetworkStatusText').textContent, 'Online');

  // Verify 12x efficiency optimization: getMonthlyCollectionTotals computes each property ledger at most ONCE (not 12x)
  let ledgerCalcCalls = 0;
  const origGenLedger = sandbox.generatePropertyLedgerData;
  sandbox.generatePropertyLedgerData = function (pid) {
    ledgerCalcCalls++;
    return origGenLedger(pid);
  };
  sandbox.state.dashSelectedFy = 'FY 2026-27';
  const monthlyData = sandbox.getMonthlyCollectionTotals();
  assert.strictEqual(monthlyData.length, 12, 'Must return all 12 monthly cycles');
  assert(ledgerCalcCalls <= sandbox.state.properties.length, `Expected <= ${sandbox.state.properties.length} ledger calculations (1x per property), got ${ledgerCalcCalls}`);
  sandbox.generatePropertyLedgerData = origGenLedger;

  // Verify renderAll performance telemetry & deployment readiness report
  const readinessAfter = sandbox.getDeploymentReadinessReport();
  assert(readinessAfter.perf && readinessAfter.perf.totalRenders >= 1, 'Performance telemetry must track render counts');
  assert.strictEqual(readinessAfter.uiDensity, 'comfortable');
  console.log(`✓ 7. UI View & Efficiency verified (Compact Density, Live Network Pill, 1x/property Ledger O(P) Optimization, Perf Telemetry: ${readinessAfter.perf.lastRenderMs}ms)`);

  console.log('\n======================================================================');
  console.log('🚀 ALL PRODUCTION DEPLOYMENT READINESS TESTS PASSED 100%!');
  console.log('======================================================================');
})();
