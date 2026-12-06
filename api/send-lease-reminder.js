// api/send-lease-reminder.js
// Serverless endpoint for dispatching daily lease expiry reminder emails to BOTH parties (Tenant + Landlord).
// Uses Resend REST API when RESEND_API_KEY is configured in Vercel Environment Variables;
// otherwise returns a clean client-side mailto fallback payload so local/unconfigured deployments never error.

import {
  setStandardHeaders,
  parseJsonBodySafe,
  checkApiRateLimit,
  checkSameOriginCsrf
} from './_saas-utils.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function sanitizeLine(val, maxLen = 240) {
  return String(val || '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/[<>]/g, '')
    .trim()
    .slice(0, maxLen);
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function buildMailtoUrl(tenantEmail, landlordEmail, subject, body) {
  const validTenant = EMAIL_RE.test(tenantEmail) ? tenantEmail : '';
  const validLandlord = EMAIL_RE.test(landlordEmail) ? landlordEmail : '';
  const to = validTenant || validLandlord;
  const params = [];
  if (validTenant && validLandlord && validTenant.toLowerCase() !== validLandlord.toLowerCase()) {
    params.push(`cc=${encodeURIComponent(validLandlord)}`);
  }
  params.push(`subject=${encodeURIComponent(subject)}`);
  params.push(`body=${encodeURIComponent(body)}`);
  return `mailto:${encodeURIComponent(to)}?${params.join('&')}`;
}

function buildReminderHtml(payload) {
  const statusBannerBg = payload.isExpired ? '#fef2f2' : '#fffbeb';
  const statusBannerBorder = payload.isExpired ? '#fecaca' : '#fde68a';
  const statusBannerColor = payload.isExpired ? '#991b1b' : '#92400e';
  const statusHeadline = payload.isExpired
    ? `EXPIRED ${payload.isLongTerm ? 'LONG-TERM ' : ''}LEASE AGREEMENT (${payload.daysExpired} Days Overdue)`
    : `LEASE EXPIRING IN ${payload.daysRemaining} DAYS (90-Day Daily Renewal Notice)`;

  return `
    <div style="font-family:Inter,Arial,sans-serif;max-width:640px;margin:0 auto;color:#0f172a;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
      <div style="background:#0f172a;color:#ffffff;padding:18px 24px;">
        <div style="font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:#a5b4fc;font-weight:700;">RentMaster ERP · Automated Daily Lease Reminder</div>
        <h2 style="margin:6px 0 0;font-size:18px;">${escapeHtml(payload.subject)}</h2>
      </div>
      <div style="padding:20px 24px;">
        <div style="background:${statusBannerBg};border:1px solid ${statusBannerBorder};color:${statusBannerColor};padding:12px 14px;border-radius:8px;font-weight:700;font-size:13px;margin-bottom:16px;">
          ${escapeHtml(statusHeadline)}
        </div>
        <table style="width:100%;border-collapse:collapse;font-size:13px;margin-bottom:16px;">
          <tr><td style="padding:6px 0;color:#64748b;width:40%;">Property / Unit</td><td style="padding:6px 0;font-weight:700;">${escapeHtml(payload.unit)}</td></tr>
          <tr><td style="padding:6px 0;color:#64748b;">Category</td><td style="padding:6px 0;font-weight:700;">${escapeHtml(payload.category)} (${payload.isLongTerm ? `Long-Term · ${payload.tenureMonths} Months` : `${payload.tenureMonths} Months`})</td></tr>
          <tr><td style="padding:6px 0;color:#64748b;">Tenant (Party 1)</td><td style="padding:6px 0;font-weight:600;">${escapeHtml(payload.tenantName)} &lt;${escapeHtml(payload.tenantEmail || 'N/A')}&gt;</td></tr>
          <tr><td style="padding:6px 0;color:#64748b;">Landlord (Party 2)</td><td style="padding:6px 0;font-weight:600;">${escapeHtml(payload.landlordName)} &lt;${escapeHtml(payload.landlordEmail || 'N/A')}&gt;</td></tr>
          <tr><td style="padding:6px 0;color:#64748b;">Lease Expiry Date</td><td style="padding:6px 0;font-weight:700;color:${statusBannerColor};">${escapeHtml(payload.endDate)}</td></tr>
        </table>
        <pre style="white-space:pre-wrap;font-family:Inter,Arial,sans-serif;font-size:13px;line-height:1.55;background:#f8fafc;border:1px solid #e2e8f0;padding:14px;border-radius:8px;margin:0;">${escapeHtml(payload.body)}</pre>
      </div>
      <div style="background:#f8fafc;padding:12px 24px;font-size:11px;color:#64748b;border-top:1px solid #e2e8f0;">
        Automated daily reminder triggered within 90 days of lease expiry for both Landlord and Tenant.
      </div>
    </div>
  `;
}

export default async function handler(req, res) {
  setStandardHeaders(res);

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST, OPTIONS');
    return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  }

  if (!checkApiRateLimit(req, res, { bucket: 'lease_reminder', limit: 30, windowMs: 60000 })) {
    return;
  }
  if (!checkSameOriginCsrf(req, res)) {
    return;
  }

  const parsed = parseJsonBodySafe(req, 32768);
  if (!parsed.ok) {
    return res.status(parsed.errorStatus).json({ ok: false, error: parsed.error });
  }
  const bodyObj = parsed.data;

  const tenantEmail = sanitizeLine(bodyObj.tenantEmail, 160);
  const landlordEmail = sanitizeLine(bodyObj.landlordEmail, 160);
  const tenantName = sanitizeLine(bodyObj.tenantName || 'Tenant', 120);
  const landlordName = sanitizeLine(bodyObj.landlordName || 'Landlord', 120);
  const unit = sanitizeLine(bodyObj.unit || 'Rental Unit', 160);
  const category = bodyObj.category === 'Commercial' ? 'Commercial' : 'Residential';
  const tenureMonths = Math.max(1, Number(bodyObj.tenureMonths) || 12);
  const isLongTerm = Boolean(bodyObj.isLongTerm || tenureMonths >= 12);
  const daysRemaining = Number(bodyObj.daysRemaining);
  const isExpired = Number.isFinite(daysRemaining) ? daysRemaining < 0 : Boolean(bodyObj.isExpired);
  const daysExpired = isExpired && Number.isFinite(daysRemaining) ? Math.abs(daysRemaining) : (Number(bodyObj.daysExpired) || 0);
  const endDate = sanitizeLine(bodyObj.endDate || '', 40);
  const subject = sanitizeLine(
    bodyObj.subject || `Lease Expiry Reminder: ${unit} (${category})`,
    220
  );
  const textBody = String(bodyObj.body || '').trim().slice(0, 6000);

  const recipients = Array.from(
    new Set([tenantEmail, landlordEmail].filter((e) => EMAIL_RE.test(e)))
  );

  if (recipients.length === 0) {
    return res.status(400).json({
      ok: false,
      error: 'At least one valid party email address (tenantEmail or landlordEmail) is required.'
    });
  }

  const mailtoUrl = buildMailtoUrl(tenantEmail, landlordEmail, subject, textBody);
  const resendApiKey = (process.env.RESEND_API_KEY || '').trim();
  const fromEmail = (process.env.LEASE_REMINDER_FROM_EMAIL || 'RentMaster ERP <reminders@rentmaster.app>').trim();

  if (resendApiKey && typeof fetch === 'function') {
    try {
      const html = buildReminderHtml({
        subject,
        body: textBody,
        unit,
        category,
        tenureMonths,
        isLongTerm,
        daysRemaining: Number.isFinite(daysRemaining) ? daysRemaining : 0,
        isExpired,
        daysExpired,
        endDate,
        tenantName,
        tenantEmail,
        landlordName,
        landlordEmail
      });

      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendApiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          from: fromEmail,
          to: recipients,
          subject,
          text: textBody,
          html
        })
      });

      const data = await resp.json().catch(() => ({}));
      if (resp.ok) {
        return res.status(200).json({
          ok: true,
          dispatched: true,
          mode: 'resend_api',
          messageId: data.id || null,
          recipients,
          mailtoUrl,
          timestamp: new Date().toISOString()
        });
      }

      return res.status(200).json({
        ok: true,
        dispatched: false,
        mode: 'client_mailto_fallback',
        providerError: data.message || `HTTP ${resp.status}`,
        recipients,
        mailtoUrl,
        timestamp: new Date().toISOString()
      });
    } catch (err) {
      return res.status(200).json({
        ok: true,
        dispatched: false,
        mode: 'client_mailto_fallback',
        providerError: err.message || 'Network error',
        recipients,
        mailtoUrl,
        timestamp: new Date().toISOString()
      });
    }
  }

  return res.status(200).json({
    ok: true,
    dispatched: false,
    mode: 'client_mailto_fallback',
    recipients,
    mailtoUrl,
    timestamp: new Date().toISOString()
  });
}
