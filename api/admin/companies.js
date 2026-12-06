// api/admin/companies.js
// Founder / Platform Owner SaaS Monitoring & Subscription Control API.
// Protected by PLATFORM_ADMIN_SECRET (when configured) and uses server-side SUPABASE_SERVICE_ROLE_KEY.

import {
  setStandardHeaders,
  parseJsonBodySafe,
  getPlanConfig,
  evaluateSubscriptionStatus,
  supabaseAdminRest,
  getSupabaseAdminConfig,
  timingSafeStringEqual,
  checkApiRateLimit
} from '../_saas-utils.js';

export default async function handler(req, res) {
  setStandardHeaders(res);

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST, OPTIONS');
    return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  }

  if (!checkApiRateLimit(req, res, { bucket: 'admin_companies', limit: 30, windowMs: 60000 })) {
    return;
  }

  const adminSecret = (process.env.PLATFORM_ADMIN_SECRET || '').trim();
  if (adminSecret) {
    const provided = String((req.headers && (req.headers['x-admin-secret'] || req.headers['X-Admin-Secret'])) || '');
    if (!timingSafeStringEqual(provided, adminSecret)) {
      return res.status(403).json({ ok: false, error: 'Forbidden: Invalid Platform Admin credentials' });
    }
  }

  const supaCfg = getSupabaseAdminConfig();

  // GET: Return Platform SaaS KPIs + All Registered Companies & Subscription Statuses
  if (req.method === 'GET') {
    if (!supaCfg.configured) {
      return res.status(200).json({
        ok: true,
        source: 'local_mode',
        metrics: {
          totalCompanies: 0,
          activePaid: 0,
          trialing: 0,
          gracePeriod: 0,
          expiringSoon: 0,
          expired: 0,
          mrrInr: 0,
          arrInr: 0
        },
        companies: []
      });
    }

    const compRes = await supabaseAdminRest('companies?select=*,subscriptions(*)&order=created_at.desc');
    const list = (compRes.ok && Array.isArray(compRes.data)) ? compRes.data : [];
    const enriched = list.map((c) => {
      const subRow = Array.isArray(c.subscriptions) ? c.subscriptions[0] : c.subscriptions;
      const evaluated = evaluateSubscriptionStatus(subRow || { plan_code: 'trial', status: 'trialing' });
      return {
        id: c.id,
        companyName: c.company_name,
        ownerName: c.owner_name,
        ownerEmail: c.owner_email,
        phone: c.phone,
        gstin: c.gstin,
        unitsCount: Number(c.units_count) || 0,
        tenantsCount: Number(c.tenants_count) || 0,
        invoicesCount: Number(c.invoices_count) || 0,
        lastActiveAt: c.last_active_at,
        createdAt: c.created_at,
        subscription: evaluated
      };
    });

    const metrics = {
      totalCompanies: enriched.length,
      activePaid: enriched.filter((x) => x.subscription.status === 'active').length,
      trialing: enriched.filter((x) => x.subscription.status === 'trialing').length,
      gracePeriod: enriched.filter((x) => x.subscription.status === 'grace_period').length,
      expiringSoon: enriched.filter((x) => x.subscription.isExpiringSoon).length,
      expired: enriched.filter((x) => x.subscription.isExpired).length,
      mrrInr: enriched.reduce((sum, x) => sum + (x.subscription.monthlyMrr || 0), 0),
      arrInr: 0
    };
    metrics.arrInr = metrics.mrrInr * 12;

    return res.status(200).json({
      ok: true,
      source: 'supabase',
      metrics,
      companies: enriched,
      timestamp: new Date().toISOString()
    });
  }

  // POST: Founder Actions (register_company, activate_paid_plan, extend_grace, suspend_company)
  const parsed = parseJsonBodySafe(req, 65536);
  if (!parsed.ok) {
    return res.status(parsed.errorStatus).json({ ok: false, error: parsed.error });
  }
  const body = parsed.data;
  const action = String(body.action || '').trim();
  const companyId = String(body.companyId || `cmp_${Date.now().toString(36)}`).trim();
  const MS_PER_DAY = 24 * 60 * 60 * 1000;

  if (!action) {
    return res.status(400).json({ ok: false, error: 'Missing admin action' });
  }

  if (action === 'activate_paid_plan') {
    const plan = getPlanConfig(body.planCode || 'pro');
    const billingCycle = body.billingCycle === 'annual' ? 'annual' : 'monthly';
    const days = billingCycle === 'annual' ? 365 : 30;
    const amountInr = billingCycle === 'annual' ? plan.annualInr : plan.monthlyInr;
    const subPayload = {
      id: `sub_${companyId}`,
      company_id: companyId,
      plan_code: plan.code,
      plan_name: plan.name,
      billing_cycle: billingCycle,
      amount_inr: amountInr,
      max_units: plan.maxUnits,
      status: 'active',
      current_period_end: new Date(Date.now() + days * MS_PER_DAY).toISOString(),
      grace_ends_at: new Date(Date.now() + (days + (plan.graceDays || 7)) * MS_PER_DAY).toISOString(),
      gateway: body.gateway || 'offline',
      last_payment_id: body.paymentRef || `MANUAL_${Date.now()}`,
      updated_at: new Date().toISOString()
    };

    if (supaCfg.configured) {
      await supabaseAdminRest('subscriptions?on_conflict=company_id', {
        method: 'POST',
        prefer: 'resolution=merge-duplicates,return=representation',
        body: subPayload
      });
    }
    return res.status(200).json({ ok: true, action, companyId, subscription: evaluateSubscriptionStatus(subPayload) });
  }

  if (action === 'extend_grace') {
    const extraDays = Math.max(1, Math.min(90, Number(body.days) || 7));
    const newGrace = new Date(Date.now() + extraDays * MS_PER_DAY).toISOString();
    if (supaCfg.configured) {
      await supabaseAdminRest(`subscriptions?company_id=eq.${encodeURIComponent(companyId)}`, {
        method: 'PATCH',
        body: { status: 'grace_period', grace_ends_at: newGrace, updated_at: new Date().toISOString() }
      });
    }
    return res.status(200).json({ ok: true, action, companyId, graceEndsAt: newGrace });
  }

  if (action === 'suspend_company') {
    if (supaCfg.configured) {
      await supabaseAdminRest(`subscriptions?company_id=eq.${encodeURIComponent(companyId)}`, {
        method: 'PATCH',
        body: { status: 'expired', updated_at: new Date().toISOString() }
      });
    }
    return res.status(200).json({ ok: true, action, companyId, status: 'expired' });
  }

  return res.status(400).json({ ok: false, error: `Unsupported action: ${action}` });
}
