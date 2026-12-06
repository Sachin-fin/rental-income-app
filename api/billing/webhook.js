// api/billing/webhook.js
// Razorpay Payment & Subscription Webhook Handler with HMAC-SHA256 signature verification.
// Automatically activates, renews, or flags expired/failed company subscriptions in Supabase.

import {
  setStandardHeaders,
  parseJsonBodySafe,
  getPlanConfig,
  verifyRazorpaySignature,
  supabaseAdminRest,
  getSupabaseAdminConfig,
  checkApiRateLimit
} from '../_saas-utils.js';

export default async function handler(req, res) {
  setStandardHeaders(res);

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST, OPTIONS');
    return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  }

  if (!checkApiRateLimit(req, res, { bucket: 'billing_webhook', limit: 120, windowMs: 60000 })) {
    return;
  }

  const rawBody = typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {});
  const parsed = parseJsonBodySafe(req, 131072);
  if (!parsed.ok) {
    return res.status(parsed.errorStatus).json({ ok: false, error: parsed.error });
  }
  const payload = parsed.data;
  const webhookSecret = (process.env.RAZORPAY_WEBHOOK_SECRET || '').trim();
  const signature = (req.headers && (req.headers['x-razorpay-signature'] || req.headers['X-Razorpay-Signature'])) || '';

  // Mandatory HMAC-SHA256 verification whenever RAZORPAY_WEBHOOK_SECRET is configured
  if (webhookSecret) {
    const valid = verifyRazorpaySignature(rawBody, signature, webhookSecret);
    if (!valid) {
      return res.status(401).json({ ok: false, error: 'Invalid Razorpay webhook signature' });
    }
  }

  const eventType = String(payload.event || '').trim();
  if (!eventType) {
    return res.status(400).json({ ok: false, error: 'Missing webhook event type' });
  }

  const subEntity = payload.payload && payload.payload.subscription && payload.payload.subscription.entity;
  const payEntity = payload.payload && payload.payload.payment && payload.payload.payment.entity;
  const notes = (subEntity && subEntity.notes) || (payEntity && payEntity.notes) || payload.notes || {};

  const companyId = String(notes.company_id || payload.companyId || '').trim();
  if (!companyId) {
    return res.status(400).json({ ok: false, error: 'Missing notes.company_id in webhook payload' });
  }

  const planCode = String(notes.plan_code || payload.planCode || 'pro').toLowerCase();
  const billingCycle = String(notes.billing_cycle || payload.billingCycle || 'monthly').toLowerCase();
  const plan = getPlanConfig(planCode);
  const amountInr = payEntity && payEntity.amount
    ? Math.round(Number(payEntity.amount) / 100)
    : (billingCycle === 'annual' ? plan.annualInr : plan.monthlyInr);

  const MS_PER_DAY = 24 * 60 * 60 * 1000;
  const now = Date.now();
  let nextStatus = null;
  let nextPeriodEnd = null;
  let nextGraceEnd = null;

  if (['subscription.charged', 'subscription.activated', 'payment.captured'].includes(eventType)) {
    const durationDays = billingCycle === 'annual' ? 365 : 30;
    nextStatus = 'active';
    nextPeriodEnd = new Date(now + durationDays * MS_PER_DAY).toISOString();
    nextGraceEnd = new Date(now + (durationDays + (plan.graceDays || 7)) * MS_PER_DAY).toISOString();
  } else if (['payment.failed', 'subscription.pending', 'subscription.halted'].includes(eventType)) {
    nextStatus = 'grace_period';
    nextPeriodEnd = new Date(now).toISOString();
    nextGraceEnd = new Date(now + (plan.graceDays || 7) * MS_PER_DAY).toISOString();
  } else if (['subscription.cancelled', 'subscription.completed'].includes(eventType)) {
    nextStatus = 'cancelled';
    nextPeriodEnd = new Date(now).toISOString();
    nextGraceEnd = new Date(now).toISOString();
  } else {
    return res.status(200).json({ ok: true, ignored: true, event: eventType });
  }

  const updateRecord = {
    id: `sub_${companyId}`,
    company_id: companyId,
    plan_code: plan.code,
    plan_name: plan.name,
    billing_cycle: billingCycle,
    amount_inr: amountInr,
    max_units: plan.maxUnits,
    status: nextStatus,
    current_period_end: nextPeriodEnd,
    grace_ends_at: nextGraceEnd,
    gateway: 'razorpay',
    gateway_subscription_id: (subEntity && subEntity.id) || '',
    last_payment_id: (payEntity && payEntity.id) || '',
    updated_at: new Date().toISOString()
  };

  let persisted = false;
  if (getSupabaseAdminConfig().configured) {
    const upRes = await supabaseAdminRest('subscriptions?on_conflict=company_id', {
      method: 'POST',
      prefer: 'resolution=merge-duplicates,return=representation',
      body: updateRecord
    });
    persisted = upRes.ok;

    await supabaseAdminRest('subscription_events', {
      method: 'POST',
      body: {
        company_id: companyId,
        event_type: eventType,
        gateway_event_id: (payEntity && payEntity.id) || (subEntity && subEntity.id) || '',
        amount_inr: amountInr,
        note: `Webhook processed: ${eventType} -> ${nextStatus}`,
        payload
      }
    });
  }

  return res.status(200).json({
    ok: true,
    event: eventType,
    companyId,
    persisted,
    subscription: updateRecord,
    timestamp: new Date().toISOString()
  });
}
