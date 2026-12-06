// api/subscription-status.js
// Live company subscription check & usage heartbeat endpoint.
// GET: returns subscription status for ?companyId=... or ?email=...
// POST: records company heartbeat (unitsCount, tenantsCount, invoicesCount, last_active_at) & returns live status.

import {
  setStandardHeaders,
  parseJsonBodySafe,
  evaluateSubscriptionStatus,
  supabaseAdminRest,
  getSupabaseAdminConfig,
  checkApiRateLimit,
  checkSameOriginCsrf
} from './_saas-utils.js';

export default async function handler(req, res) {
  setStandardHeaders(res);

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST, OPTIONS');
    return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  }

  if (!checkApiRateLimit(req, res, { bucket: 'subscription_status', limit: 60, windowMs: 60000 })) {
    return;
  }
  if (req.method === 'POST' && !checkSameOriginCsrf(req, res)) {
    return;
  }

  const parsed = req.method === 'POST' ? parseJsonBodySafe(req, 32768) : { ok: true, data: {} };
  if (!parsed.ok) {
    return res.status(parsed.errorStatus).json({ ok: false, error: parsed.error });
  }
  const body = parsed.data;
  const query = req.query || {};
  const companyId = String(body.companyId || query.companyId || 'cmp_primary').trim();
  const ownerEmail = String(body.ownerEmail || query.email || '').trim().toLowerCase();
  const companyName = String(body.companyName || 'Primary Portfolio').trim();
  const unitsCount = Math.max(0, Number(body.unitsCount) || 0);
  const tenantsCount = Math.max(0, Number(body.tenantsCount) || 0);
  const invoicesCount = Math.max(0, Number(body.invoicesCount) || 0);

  const supaCfg = getSupabaseAdminConfig();
  if (supaCfg.configured) {
    // 1. Update live usage heartbeat on POST
    if (req.method === 'POST') {
      await supabaseAdminRest('companies?on_conflict=id', {
        method: 'POST',
        prefer: 'resolution=merge-duplicates,return=representation',
        body: {
          id: companyId,
          company_name: companyName,
          owner_email: ownerEmail || 'owner@rentmaster.app',
          units_count: unitsCount,
          tenants_count: tenantsCount,
          invoices_count: invoicesCount,
          last_active_at: new Date().toISOString(),
          updated_at: new Date().toISOString()
        }
      });
    }

    // 2. Fetch authoritative subscription row from Supabase
    const subRes = await supabaseAdminRest(
      `subscriptions?company_id=eq.${encodeURIComponent(companyId)}&limit=1`
    );
    if (subRes.ok && Array.isArray(subRes.data) && subRes.data[0]) {
      const evaluated = evaluateSubscriptionStatus(subRes.data[0]);
      return res.status(200).json({
        ok: true,
        source: 'supabase',
        companyId,
        subscription: evaluated,
        timestamp: new Date().toISOString()
      });
    }
  }

  // Fallback evaluation for local / unconfigured Supabase environments
  const evaluated = evaluateSubscriptionStatus(
    body.subscription || {
      plan_code: 'pro',
      plan_name: 'Pro Portfolio Plan',
      billing_cycle: 'monthly',
      amount_inr: 3999,
      max_units: 100,
      status: 'active',
      current_period_end: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
    }
  );

  return res.status(200).json({
    ok: true,
    source: 'local_evaluation',
    companyId,
    heartbeatRecorded: req.method === 'POST',
    usage: { unitsCount, tenantsCount, invoicesCount },
    subscription: evaluated,
    timestamp: new Date().toISOString()
  });
}
