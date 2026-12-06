// api/cron/check-subscriptions.js
// Daily Vercel Cron Job (03:30 UTC / 09:00 AM IST) to monitor all company paid plans:
// 1. Detects plans expiring in <=15 days and sends automated renewal reminder emails.
// 2. Transitions plans past current_period_end -> 'grace_period'.
// 3. Transitions plans past grace_ends_at -> 'expired' (triggers Read-Only paywall lock).

import {
  setStandardHeaders,
  parseJsonBodySafe,
  evaluateSubscriptionStatus,
  supabaseAdminRest,
  getSupabaseAdminConfig,
  sendSubscriptionReminderEmail,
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

  if (!checkApiRateLimit(req, res, { bucket: 'cron_subscriptions', limit: 20, windowMs: 60000 })) {
    return;
  }

  // Constant-time CRON_SECRET bearer check for production Vercel Cron security
  const cronSecret = (process.env.CRON_SECRET || '').trim();
  if (cronSecret) {
    const authHeader = String((req.headers && (req.headers.authorization || req.headers.Authorization)) || '');
    if (!timingSafeStringEqual(authHeader, `Bearer ${cronSecret}`)) {
      return res.status(401).json({ ok: false, error: 'Unauthorized cron trigger' });
    }
  }

  const parsed = req.method === 'POST' ? parseJsonBodySafe(req, 131072) : { ok: true, data: {} };
  if (!parsed.ok) {
    return res.status(parsed.errorStatus).json({ ok: false, error: parsed.error });
  }
  const body = parsed.data;
  const referenceDate = body.referenceDate ? new Date(body.referenceDate) : new Date();
  const supaCfg = getSupabaseAdminConfig();

  let records = [];
  if (supaCfg.configured) {
    const subRes = await supabaseAdminRest('subscriptions?select=*,companies(company_name,owner_email)');
    if (subRes.ok && Array.isArray(subRes.data)) {
      records = subRes.data;
    }
  } else if (Array.isArray(body.subscriptions)) {
    records = body.subscriptions;
  }

  const summary = {
    checked: records.length,
    activeCount: 0,
    expiringSoonCount: 0,
    movedToGraceCount: 0,
    movedToExpiredCount: 0,
    remindersSentCount: 0,
    transitions: []
  };

  for (const row of records) {
    const evaluated = evaluateSubscriptionStatus(row, referenceDate);
    const prevStatus = String(row.status || '').toLowerCase();
    const companyMeta = row.companies || {};
    const companyName = companyMeta.company_name || row.company_name || row.company_id;
    const ownerEmail = companyMeta.owner_email || row.owner_email || '';

    if (evaluated.status === 'active' || evaluated.status === 'trialing') {
      summary.activeCount++;
    }
    if (evaluated.isExpiringSoon) {
      summary.expiringSoonCount++;
    }
    if (evaluated.status === 'grace_period' && prevStatus !== 'grace_period') {
      summary.movedToGraceCount++;
    }
    if (evaluated.status === 'expired' && prevStatus !== 'expired') {
      summary.movedToExpiredCount++;
    }

    const statusChanged = prevStatus !== evaluated.status;
    if (statusChanged && supaCfg.configured && row.company_id) {
      await supabaseAdminRest(`subscriptions?company_id=eq.${encodeURIComponent(row.company_id)}`, {
        method: 'PATCH',
        body: {
          status: evaluated.status,
          updated_at: new Date().toISOString()
        }
      });
      await supabaseAdminRest('subscription_events', {
        method: 'POST',
        body: {
          company_id: row.company_id,
          event_type: `cron_transition_${evaluated.status}`,
          note: `Auto-transitioned from ${prevStatus} to ${evaluated.status}`
        }
      });
    }

    const shouldRemind =
      evaluated.isExpiringSoon ||
      evaluated.status === 'grace_period' ||
      (evaluated.status === 'expired' && statusChanged);

    let emailResult = { dispatched: false, mode: 'skipped' };
    if (shouldRemind && ownerEmail) {
      emailResult = await sendSubscriptionReminderEmail({
        toEmail: ownerEmail,
        companyName,
        planName: evaluated.planName,
        status: evaluated.status,
        daysRemaining: evaluated.daysRemaining,
        expiryDate: evaluated.currentPeriodEnd.slice(0, 10)
      });
      if (emailResult.dispatched) summary.remindersSentCount++;
    }

    if (statusChanged || shouldRemind) {
      summary.transitions.push({
        companyId: row.company_id,
        companyName,
        previousStatus: prevStatus,
        newStatus: evaluated.status,
        daysRemaining: evaluated.daysRemaining,
        reminderMode: emailResult.mode
      });
    }
  }

  return res.status(200).json({
    ok: true,
    source: supaCfg.configured ? 'supabase' : 'payload_sweep',
    timestamp: referenceDate.toISOString(),
    summary
  });
}
