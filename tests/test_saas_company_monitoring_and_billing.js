// tests/test_saas_company_monitoring_and_billing.js
// End-to-end verification of Multi-Company SaaS Monitoring, Paid Plan Expiry,
// Razorpay HMAC Webhook, Daily Expiry Cron, Founder Admin API & Read-Only Paywall.

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const assert = require('assert');
const { pathToFileURL } = require('url');

console.log('=== Testing Multi-Company SaaS Monitoring, Paid Plan Expiry & Billing Flow ===');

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
  // 1. Verify SQL Schema & Vercel Cron Config
  const sql = fs.readFileSync(path.resolve(__dirname, '../supabase-schema.sql'), 'utf8');
  ['companies', 'company_users', 'subscriptions', 'subscription_events'].forEach((tbl) => {
    assert.ok(sql.includes(`CREATE TABLE IF NOT EXISTS public.${tbl}`), `Missing SaaS SQL table public.${tbl}`);
  });
  assert.ok(sql.includes('is_company_subscription_active'), 'Missing RLS subscription expiry helper function');

  const vercelCfg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../vercel.json'), 'utf8'));
  assert.ok(
    Array.isArray(vercelCfg.crons) && vercelCfg.crons.some((c) => c.path === '/api/cron/check-subscriptions'),
    'vercel.json must configure daily cron for /api/cron/check-subscriptions'
  );
  console.log('✓ 1. Supabase multi-company SaaS schema & Vercel daily cron verified');

  // 2. Test /api/subscription-status (GET & POST heartbeat)
  const statusMod = await import(pathToFileURL(path.resolve(__dirname, '../api/subscription-status.js')).href);
  const statusHandler = statusMod.default;
  const rStatusPost = createMockRes();
  await statusHandler(
    {
      method: 'POST',
      body: { companyId: 'cmp_acme', companyName: 'Acme Estates', ownerEmail: 'ceo@acme.in', unitsCount: 18, tenantsCount: 15, invoicesCount: 12 }
    },
    rStatusPost
  );
  assert.strictEqual(rStatusPost.statusCode, 200);
  assert.strictEqual(rStatusPost.body.ok, true);
  assert.strictEqual(rStatusPost.body.heartbeatRecorded, true);
  assert.strictEqual(rStatusPost.body.usage.unitsCount, 18);

  const rStatusDel = createMockRes();
  await statusHandler({ method: 'DELETE' }, rStatusDel);
  assert.strictEqual(rStatusDel.statusCode, 405);
  console.log('✓ 2. /api/subscription-status heartbeat & evaluation verified');

  // 3. Test /api/billing/webhook (Razorpay HMAC-SHA256 signature guard + event transitions)
  const whMod = await import(pathToFileURL(path.resolve(__dirname, '../api/billing/webhook.js')).href);
  const whHandler = whMod.default;
  const origWhSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
  process.env.RAZORPAY_WEBHOOK_SECRET = 'test_rzp_secret_2026';

  const chargedPayload = JSON.stringify({
    event: 'subscription.charged',
    payload: {
      subscription: { entity: { id: 'sub_rzp_123', notes: { company_id: 'cmp_skyline', plan_code: 'pro', billing_cycle: 'monthly' } } },
      payment: { entity: { id: 'pay_rzp_999', amount: 399900 } }
    }
  });
  const validSig = crypto.createHmac('sha256', 'test_rzp_secret_2026').update(chargedPayload).digest('hex');

  // Tampered signature must be rejected with 401
  const rWhBadSig = createMockRes();
  await whHandler({ method: 'POST', headers: { 'x-razorpay-signature': 'bad_sig_000' }, body: chargedPayload }, rWhBadSig);
  assert.strictEqual(rWhBadSig.statusCode, 401, 'Invalid Razorpay HMAC signature must return 401');

  // Valid signature activates subscription
  const rWhOk = createMockRes();
  await whHandler({ method: 'POST', headers: { 'x-razorpay-signature': validSig }, body: chargedPayload }, rWhOk);
  assert.strictEqual(rWhOk.statusCode, 200);
  assert.strictEqual(rWhOk.body.subscription.status, 'active');
  assert.strictEqual(rWhOk.body.subscription.amount_inr, 3999);

  // Payment failed moves company to grace_period
  const failPayload = JSON.stringify({
    event: 'payment.failed',
    notes: { company_id: 'cmp_skyline', plan_code: 'pro' }
  });
  const failSig = crypto.createHmac('sha256', 'test_rzp_secret_2026').update(failPayload).digest('hex');
  const rWhFail = createMockRes();
  await whHandler({ method: 'POST', headers: { 'x-razorpay-signature': failSig }, body: failPayload }, rWhFail);
  assert.strictEqual(rWhFail.statusCode, 200);
  assert.strictEqual(rWhFail.body.subscription.status, 'grace_period');

  if (origWhSecret === undefined) delete process.env.RAZORPAY_WEBHOOK_SECRET;
  else process.env.RAZORPAY_WEBHOOK_SECRET = origWhSecret;
  console.log('✓ 3. /api/billing/webhook verified (HMAC-SHA256 401 guard, charged -> active, failed -> grace_period)');

  // 4. Test /api/cron/check-subscriptions
  const cronMod = await import(pathToFileURL(path.resolve(__dirname, '../api/cron/check-subscriptions.js')).href);
  const cronHandler = cronMod.default;
  const origCronSecret = process.env.CRON_SECRET;
  process.env.CRON_SECRET = 'cron_secret_xyz';

  const rCronUnauth = createMockRes();
  await cronHandler({ method: 'GET', headers: {} }, rCronUnauth);
  assert.strictEqual(rCronUnauth.statusCode, 401, 'Unauthorized cron must return 401');

  const refNow = new Date('2026-12-06T09:00:00Z');
  const rCronOk = createMockRes();
  await cronHandler(
    {
      method: 'POST',
      headers: { authorization: 'Bearer cron_secret_xyz' },
      body: {
        referenceDate: refNow.toISOString(),
        subscriptions: [
          // Active expiring in 5 days -> expiringSoon
          { company_id: 'c1', company_name: 'Alpha Realty', owner_email: 'a@alpha.in', plan_code: 'pro', status: 'active', current_period_end: '2026-12-11T00:00:00Z', grace_ends_at: '2026-12-18T00:00:00Z' },
          // Past period_end, within grace -> grace_period
          { company_id: 'c2', company_name: 'Beta Homes', owner_email: 'b@beta.in', plan_code: 'starter', status: 'active', current_period_end: '2026-12-03T00:00:00Z', grace_ends_at: '2026-12-10T00:00:00Z' },
          // Past grace_ends_at -> expired
          { company_id: 'c3', company_name: 'Gamma Towers', owner_email: 'g@gamma.in', plan_code: 'pro', status: 'grace_period', current_period_end: '2026-11-20T00:00:00Z', grace_ends_at: '2026-11-27T00:00:00Z' }
        ]
      }
    },
    rCronOk
  );
  assert.strictEqual(rCronOk.statusCode, 200);
  assert.strictEqual(rCronOk.body.summary.checked, 3);
  assert.strictEqual(rCronOk.body.summary.expiringSoonCount, 1);
  assert.strictEqual(rCronOk.body.summary.movedToGraceCount, 1);
  assert.strictEqual(rCronOk.body.summary.movedToExpiredCount, 1);

  if (origCronSecret === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = origCronSecret;
  console.log('✓ 4. /api/cron/check-subscriptions verified (Bearer guard, expiringSoon, grace_period & expired transitions)');

  // 5. Test /api/admin/companies
  const adminMod = await import(pathToFileURL(path.resolve(__dirname, '../api/admin/companies.js')).href);
  const adminHandler = adminMod.default;
  const origAdminSecret = process.env.PLATFORM_ADMIN_SECRET;
  process.env.PLATFORM_ADMIN_SECRET = 'founder_secret_99';

  const rAdminForbid = createMockRes();
  await adminHandler({ method: 'GET', headers: { 'x-admin-secret': 'wrong' } }, rAdminForbid);
  assert.strictEqual(rAdminForbid.statusCode, 403, 'Invalid admin secret must return 403');

  const rAdminActivate = createMockRes();
  await adminHandler(
    {
      method: 'POST',
      headers: { 'x-admin-secret': 'founder_secret_99' },
      body: { action: 'activate_paid_plan', companyId: 'cmp_delta', planCode: 'enterprise', billingCycle: 'annual' }
    },
    rAdminActivate
  );
  assert.strictEqual(rAdminActivate.statusCode, 200);
  assert.strictEqual(rAdminActivate.body.subscription.status, 'active');
  assert.strictEqual(rAdminActivate.body.subscription.planCode, 'enterprise');

  if (origAdminSecret === undefined) delete process.env.PLATFORM_ADMIN_SECRET;
  else process.env.PLATFORM_ADMIN_SECRET = origAdminSecret;
  console.log('✓ 5. /api/admin/companies verified (403 auth guard + founder paid plan activation)');

  // 6. Test Frontend Founder SaaS Console & Read-Only Expiry Guard in VM Sandbox
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  [
    'tabBtnSaas',
    'navSaasCompaniesCount',
    'tabViewSaas',
    'saasSubscriptionBanner',
    'saasPlanExpiredModal',
    'saasKpiTotalCompanies',
    'saasKpiActivePaid',
    'saasKpiMrr',
    'saasAddCompanyForm',
    'saasCompaniesTableBody',
    'saasEventsLogBody'
  ].forEach((id) => {
    assert.ok(html.includes(`id="${id}"`), `Missing SaaS UI DOM element #${id}`);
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
        _set: new Set(id.includes('Modal') || id.includes('Banner') ? ['hidden'] : []),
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
      reset() {}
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

  const sStart = html.indexOf('<script>');
  const sEnd = html.indexOf('</script>', sStart);
  vm.createContext(sandbox);
  vm.runInContext(html.slice(sStart + 8, sEnd), sandbox);
  domListeners.forEach((fn) => fn());

  // Onboard 2 client companies: 1 paid Starter, 1 already expired Pro
  const starterComp = sandbox.registerSaasCompany({
    companyName: 'Skyline Estates Pvt Ltd',
    ownerEmail: 'founder@skyline.in',
    gstin: '07AABCU9603R1ZM',
    planCode: 'starter',
    billingCycle: 'monthly'
  });
  const expiredComp = sandbox.registerSaasCompany({
    companyName: 'Metro Spaces LLP',
    ownerEmail: 'ops@metrospaces.in',
    planCode: 'pro',
    billingCycle: 'monthly',
    currentPeriodEnd: new Date(Date.now() - 12 * 86400000).toISOString(),
    graceEndsAt: new Date(Date.now() - 5 * 86400000).toISOString()
  });

  const sweep = sandbox.runSaasSubscriptionExpirySweep({ notify: false });
  assert.strictEqual(sweep.movedToExpired, 1, 'Expired company must automatically transition to expired status');

  const metrics = sandbox.getSaasPlatformMetrics();
  assert.strictEqual(metrics.totalCompanies, 3, 'Should monitor 3 total companies (Primary + Skyline + Metro)');
  assert.strictEqual(metrics.activePaid, 2, 'Primary + Skyline must be Active Paid');
  assert.strictEqual(metrics.expired, 1, 'Metro Spaces must be Expired');
  assert.ok(metrics.mrrInr >= 4698, `MRR must sum Primary annual/12 + Starter ₹1,499, got ₹${metrics.mrrInr}`);

  // Switch active workspace to expired company and verify Read-Only Write Guard + Paywall Modal
  sandbox.switchActiveSaasCompany(expiredComp.id);
  const allowedWhileExpired = sandbox.enforceSubscriptionWriteGuard('add property');
  assert.strictEqual(allowedWhileExpired, false, 'Write guard must block mutations while subscription is expired');
  assert.strictEqual(elements.saasPlanExpiredModal.classList.contains('hidden'), false, 'Paywall modal must open when expired');
  assert.strictEqual(elements.saasSubscriptionBanner.classList.contains('hidden'), false, 'Expired banner must be visible');

  // Renew / activate paid plan -> immediately unlocks writes and hides paywall modal
  const renewed = sandbox.activateSaasCompanyPlan(expiredComp.id, 'pro', 'monthly', 'razorpay');
  assert.strictEqual(renewed.status, 'active');
  assert.strictEqual(renewed.isReadOnly, false);
  const allowedAfterRenew = sandbox.enforceSubscriptionWriteGuard('add property');
  assert.strictEqual(allowedAfterRenew, true, 'Write guard must immediately allow writes after renewal');
  assert.strictEqual(elements.saasPlanExpiredModal.classList.contains('hidden'), true, 'Paywall modal must close after renewal');

  // Switch to Tab 10 SaaS Monitor Console and verify table rendering
  sandbox.switchTab('saas');
  assert.strictEqual(sandbox.state.activeTab, 'saas');
  assert.ok(elements.saasCompaniesTableBody.innerHTML.includes('Skyline Estates Pvt Ltd'));
  assert.ok(elements.saasCompaniesTableBody.innerHTML.includes('Metro Spaces LLP'));
  console.log(`✓ 6. Frontend SaaS Monitor Console, MRR (₹${metrics.mrrInr}), Expiry Sweep & Read-Only Paywall verified`);

  console.log('\n✅ ALL MULTI-COMPANY SAAS MONITORING & PAID PLAN EXPIRY TESTS PASSED 100%!');
})();
