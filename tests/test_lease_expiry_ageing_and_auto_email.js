// tests/test_lease_expiry_ageing_and_auto_email.js
// Verifies Dashboard Expired Long-Term Lease display, Commercial vs. Residential Ageing Matrix,
// Daily 90-Day Dual-Party Auto-Email Reminder Scheduler, and /api/send-lease-reminder endpoint.

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const { pathToFileURL } = require('url');

console.log('=== Testing Expired Long-Term Leases, Commercial/Residential Ageing & 90-Day Daily Auto-Email ===');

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
  const htmlPath = path.resolve(__dirname, '../index.html');
  const html = fs.readFileSync(htmlPath, 'utf8');

  // 1. Verify Dashboard DOM Elements
  const requiredIds = [
    'dashLeaseExpiryAgeingSection',
    'dashExpiredLongTermCountBadge',
    'dashExpiring90CountBadge',
    'dashAutoEmailToggle',
    'dashAutoEmailStatusBadge',
    'dashRunAutoEmailNowBtn',
    'dashToggleEmailLogBtn',
    'dashCommercialAgeingCard',
    'dashResidentialAgeingCard',
    'dashLeaseAgeingMatrixTable',
    'dashLeaseAgeingMatrixBody',
    'dashExpiredLeaseTableContainer',
    'dashAutoEmailLogDrawer',
    'dashAutoEmailLogBody'
  ];
  requiredIds.forEach((id) => {
    assert.ok(html.includes(`id="${id}"`), `Missing DOM element #${id} in index.html`);
  });
  console.log(`✓ 1. All ${requiredIds.length} Dashboard Lease Expiry, Ageing & Auto-Email DOM IDs verified`);

  // 2. Test /api/send-lease-reminder Serverless Endpoint
  const apiMod = await import(pathToFileURL(path.resolve(__dirname, '../api/send-lease-reminder.js')).href);
  const handler = apiMod.default;

  const rGet = createMockRes();
  await handler({ method: 'GET' }, rGet);
  assert.strictEqual(rGet.statusCode, 405, 'GET must return 405');

  const rBad = createMockRes();
  await handler({ method: 'POST', body: { tenantEmail: '', landlordEmail: '' } }, rBad);
  assert.strictEqual(rBad.statusCode, 400, 'Missing party emails must return 400');

  const rOk = createMockRes();
  await handler(
    {
      method: 'POST',
      body: {
        tenantName: 'Apex Retail Pvt Ltd',
        tenantEmail: 'legal@apexretail.in',
        landlordName: 'Rajesh Sharma',
        landlordEmail: 'abcltd9925@gmail.com',
        unit: 'Shop 12, Kalkaji Market',
        category: 'Commercial',
        tenureMonths: 36,
        isLongTerm: true,
        daysRemaining: 42,
        endDate: '2027-01-17',
        subject: '[RentMaster Renewal Notice] Lease Expiring in 42 Days — Shop 12, Kalkaji Market (Commercial)',
        body: 'Automated daily 90-day renewal reminder for both parties.'
      }
    },
    rOk
  );
  assert.strictEqual(rOk.statusCode, 200, 'Valid POST must return 200');
  assert.strictEqual(rOk.body.ok, true);
  assert.deepStrictEqual(rOk.body.recipients, ['legal@apexretail.in', 'abcltd9925@gmail.com']);
  assert.ok(rOk.body.mailtoUrl.includes('legal%40apexretail.in') && rOk.body.mailtoUrl.includes('cc=abcltd9925%40gmail.com'));
  console.log('✓ 2. /api/send-lease-reminder endpoint verified (405 guard, 400 validation, dual-party recipients & mailto)');

  // 3. VM Runtime Verification of Ageing Matrix, Expired Long-Term Detection & Daily Auto-Email Cadence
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
      checked: true,
      className: '',
      textContent: '',
      innerHTML: '',
      style: {},
      dataset: {},
      children: [],
      classList: {
        _set: new Set(id.includes('Modal') || id.includes('Drawer') ? ['hidden'] : []),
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
      querySelectorAll() { return []; }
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
    console,
    setTimeout: (fn) => fn(),
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    alert: () => {},
    confirm: () => true,
    prompt: () => '',
    open: () => {}
  };
  sandbox.window = sandbox;
  sandbox.window.addEventListener = (ev, cb) => {
    if (ev === 'DOMContentLoaded') domListeners.push(cb);
  };

  const scriptStart = html.indexOf('<script>');
  const scriptEnd = html.indexOf('</script>', scriptStart);
  vm.createContext(sandbox);
  vm.runInContext(html.slice(scriptStart + 8, scriptEnd), sandbox);
  domListeners.forEach((fn) => fn());

  // Seed deterministic Commercial & Residential long-term / short-term leases relative to 2026-12-06
  const refDay1 = new Date('2026-12-06T10:00:00Z');
  const refDay2 = new Date('2026-12-07T10:00:00Z');

  sandbox.state.landlord = {
    name: 'Rajesh Sharma',
    email: 'abcltd9925@gmail.com',
    pan: 'ABCPS1234D'
  };
  sandbox.state.properties = [
    { id: 'p_comm_1', name: 'Shop 12, Kalkaji Market', building: 'Kalkaji Market', buildingType: 'High Street', type: 'Commercial Shop / Office', rent: 95000 },
    { id: 'p_comm_2', name: 'Office 401, Cyber Hub', building: 'Cyber Hub', buildingType: 'Mall', type: 'Commercial Shop / Office', rent: 120000 },
    { id: 'p_res_1', name: 'Flat 201, Saket Court', building: 'Saket Court', buildingType: 'Residential', type: '3 BHK Builder Floor', rent: 36000 },
    { id: 'p_res_2', name: 'Flat 104, Green Park', building: 'Green Park', buildingType: 'Residential', type: '2 BHK Residential Flat', rent: 24000 },
    { id: 'p_res_3', name: 'Flat 305, Hauz Khas', building: 'Hauz Khas', buildingType: 'Residential', type: '2 BHK Residential Flat', rent: 28000 }
  ];
  sandbox.state.tenants = [
    // 1. Commercial Expired Long-Term (36 months, expired 120 days ago -> expired_gt_90)
    {
      id: 't_comm_exp_lt',
      unit: 'Shop 12, Kalkaji Market',
      name: 'Apex Retail Pvt Ltd',
      email: 'legal@apexretail.in',
      isB2B: true,
      gstin: '07AABCU9603R1ZM',
      rent: 95000,
      status: 'Active',
      startDate: '2023-08-08',
      endDate: '2026-08-08'
    },
    // 2. Commercial Expiring in 45 days (24 months long-term -> expiring_31_60)
    {
      id: 't_comm_exp_45',
      unit: 'Office 401, Cyber Hub',
      name: 'NovaTech Systems',
      email: 'ops@novatech.in',
      isB2B: true,
      rent: 120000,
      status: 'Active',
      startDate: '2025-01-20',
      endDate: '2027-01-20'
    },
    // 3. Residential Expired Long-Term (24 months, expired 20 days ago -> expired_1_30)
    {
      id: 't_res_exp_lt',
      unit: 'Flat 201, Saket Court',
      name: 'Rohan Khanna',
      email: 'rohan.khanna@example.com',
      rent: 36000,
      status: 'Active',
      startDate: '2024-11-16',
      endDate: '2026-11-16'
    },
    // 4. Residential Expiring in 75 days (11 months -> expiring_61_90)
    {
      id: 't_res_exp_75',
      unit: 'Flat 104, Green Park',
      name: 'Priya Patel',
      email: 'priya.patel@example.com',
      rent: 24000,
      status: 'Active',
      startDate: '2026-03-20',
      endDate: '2027-02-19'
    },
    // 5. Residential Healthy (>90 days -> active_gt_90, should NOT trigger auto-email)
    {
      id: 't_res_healthy',
      unit: 'Flat 305, Hauz Khas',
      name: 'Aanya Verma',
      email: 'aanya.v@example.com',
      rent: 28000,
      status: 'Active',
      startDate: '2026-06-01',
      endDate: '2028-06-01'
    }
  ];

  // Clear log before deterministic run
  mockLocalStorage.removeItem('rpm_lease_auto_email_log_v1');

  // Verify Analytics & Ageing Matrix
  const analysis = sandbox.analyzeLeaseExpiryAndAgeing(refDay1);
  assert.strictEqual(analysis.summary.totalExpiredLongTerm, 2, 'Must detect 2 expired long-term leases (1 Commercial + 1 Residential)');
  assert.strictEqual(analysis.summary.totalExpiringWithin90, 2, 'Must detect 2 leases expiring within 90 days');
  assert.strictEqual(analysis.summary.commercial.totalLeases, 2, 'Commercial segment must have 2 leases');
  assert.strictEqual(analysis.summary.commercial.expiredLongTermCount, 1, 'Commercial must have 1 expired long-term lease');
  assert.strictEqual(analysis.summary.commercial.expiringWithin90Count, 1, 'Commercial must have 1 lease expiring <=90d');
  assert.strictEqual(analysis.summary.commercial.monthlyRentAtRisk, 215000, 'Commercial rent at risk must be 95k + 120k = 215k');
  assert.strictEqual(analysis.summary.residential.totalLeases, 3, 'Residential segment must have 3 leases');
  assert.strictEqual(analysis.summary.residential.expiredLongTermCount, 1, 'Residential must have 1 expired long-term lease');
  assert.strictEqual(analysis.summary.residential.expiringWithin90Count, 1, 'Residential must have 1 lease expiring <=90d');
  assert.strictEqual(analysis.summary.residential.monthlyRentAtRisk, 60000, 'Residential rent at risk must be 36k + 24k = 60k');

  const bucketExpGt90 = analysis.ageingMatrix.find((b) => b.id === 'expired_gt_90');
  const bucketExp1_30 = analysis.ageingMatrix.find((b) => b.id === 'expired_1_30');
  const bucket31_60 = analysis.ageingMatrix.find((b) => b.id === 'expiring_31_60');
  const bucket61_90 = analysis.ageingMatrix.find((b) => b.id === 'expiring_61_90');
  const bucketHealthy = analysis.ageingMatrix.find((b) => b.id === 'active_gt_90');
  assert.strictEqual(bucketExpGt90.commercial.count, 1);
  assert.strictEqual(bucketExp1_30.residential.count, 1);
  assert.strictEqual(bucket31_60.commercial.count, 1);
  assert.strictEqual(bucket61_90.residential.count, 1);
  assert.strictEqual(bucketHealthy.residential.count, 1);
  console.log('✓ 3. Expired Long-Term Leases & 7-Bucket Commercial vs Residential Ageing Matrix verified');

  // Verify Daily Auto-Email Engine (Day 1 -> 4 dispatches to BOTH parties; Day 1 re-run -> 0 duplicates; Day 2 -> 4 fresh daily dispatches)
  const day1Run1 = sandbox.runDailyLeaseExpiryAutoEmails({ force: false, referenceDate: refDay1 });
  assert.strictEqual(day1Run1.dispatchedCount, 4, 'Day 1 must dispatch 4 reminders (2 expired LT + 2 expiring <=90d), excluding >90d healthy lease');
  day1Run1.dispatches.forEach((d) => {
    assert.strictEqual(d.recipients.length, 2, `Each reminder (${d.unit}) must include BOTH Tenant and Landlord emails`);
    assert.ok(d.recipients.includes('abcltd9925@gmail.com'), 'Landlord email must be included');
    assert.ok(d.recipients.includes(d.tenantEmail), 'Tenant email must be included');
  });

  // Same-day idempotency (prevents duplicate spam on page reload)
  const day1Run2 = sandbox.runDailyLeaseExpiryAutoEmails({ force: false, referenceDate: refDay1 });
  assert.strictEqual(day1Run2.dispatchedCount, 0, 'Re-running on the same calendar day must NOT double-send');

  // Next calendar day (automatic daily recurrence)
  const day2Run = sandbox.runDailyLeaseExpiryAutoEmails({ force: false, referenceDate: refDay2 });
  assert.strictEqual(day2Run.dispatchedCount, 4, 'Next calendar day must automatically send daily reminders again to both parties');

  // Verify pause toggle stops automated runs
  sandbox.setLeaseAutoEmailEnabled(false);
  const pausedRun = sandbox.runDailyLeaseExpiryAutoEmails({ force: false, referenceDate: new Date('2026-12-08T10:00:00Z') });
  assert.strictEqual(pausedRun.skipped, true, 'Disabled auto-email toggle must pause scheduled daily sends');
  sandbox.setLeaseAutoEmailEnabled(true);
  console.log('✓ 4. Daily Dual-Party Auto-Email Engine verified (90-day window, both parties, same-day dedupe, next-day auto-recurrence, pause toggle)');

  // Verify Dashboard DOM rendering output
  sandbox.renderDashboardLeaseExpiryAndAgeing();
  assert.ok(elements.dashLeaseAgeingMatrixBody.innerHTML.includes('Expired &gt; 90 Days') || elements.dashLeaseAgeingMatrixBody.innerHTML.includes('Expired > 90 Days'));
  assert.ok(elements.dashExpiredLeaseTableContainer.innerHTML.includes('Apex Retail Pvt Ltd'), 'Expired Commercial Long-Term tenant must appear on Dashboard');
  assert.ok(elements.dashExpiredLeaseTableContainer.innerHTML.includes('Rohan Khanna'), 'Expired Residential Long-Term tenant must appear on Dashboard');
  assert.ok(elements.dashExpiredLeaseTableContainer.innerHTML.includes('Email Both'), '1-click Email Both button must appear');
  console.log('✓ 5. Dashboard UI rendering verified (Ageing Matrix + Expired Long-Term Watchlist + Auto-Email Log)');

  console.log('✅ ALL EXPIRED LONG-TERM LEASE, COMMERCIAL/RESIDENTIAL AGEING & DAILY AUTO-EMAIL TESTS PASSED 100%!');
})();
