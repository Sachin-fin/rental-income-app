// api/_saas-utils.js
// Shared server-side helpers for Multi-Company SaaS Monitoring, Subscription Expiry,
// Razorpay HMAC-SHA256 Webhook Verification, Supabase REST Admin calls & Renewal Emails.

import crypto from 'crypto';

export const SAAS_PLANS = {
  trial: {
    code: 'trial',
    name: '14-Day Free Trial',
    monthlyInr: 0,
    annualInr: 0,
    maxUnits: 25,
    trialDays: 14,
    graceDays: 7
  },
  starter: {
    code: 'starter',
    name: 'Starter Plan',
    monthlyInr: 1499,
    annualInr: 14390,
    maxUnits: 25,
    graceDays: 7
  },
  pro: {
    code: 'pro',
    name: 'Pro Portfolio Plan',
    monthlyInr: 3999,
    annualInr: 38390,
    maxUnits: 100,
    graceDays: 7
  },
  enterprise: {
    code: 'enterprise',
    name: 'Enterprise ERP Plan',
    monthlyInr: 9999,
    annualInr: 95990,
    maxUnits: 9999,
    graceDays: 7
  }
};

export function getPlanConfig(planCode = 'trial') {
  const key = String(planCode || 'trial').toLowerCase().trim();
  return SAAS_PLANS[key] || SAAS_PLANS.starter;
}

export function setStandardHeaders(res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
}

// Constant-time string comparison to prevent timing side-channel attacks on secrets
export function timingSafeStringEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    // Perform dummy equal-length compare to keep timing uniform
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

// Deep prototype-pollution & control-character sanitizer for JSON request payloads
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
export function sanitizeObjectDeep(val, depth = 0) {
  if (depth > 8 || val === null || val === undefined) return val;
  if (typeof val === 'string') return val.replace(/\u0000/g, '');
  if (Array.isArray(val)) return val.map((item) => sanitizeObjectDeep(item, depth + 1));
  if (typeof val === 'object') {
    const clean = Object.create(null);
    Object.keys(val).forEach((k) => {
      if (FORBIDDEN_KEYS.has(k)) return;
      clean[k] = sanitizeObjectDeep(val[k], depth + 1);
    });
    return Object.assign({}, clean);
  }
  return val;
}

export function parseJsonBodySafe(req, maxBytes = 65536) {
  if (!req || req.body === undefined || req.body === null) {
    return { ok: true, data: {} };
  }
  if (typeof req.body === 'string') {
    if (Buffer.byteLength(req.body, 'utf8') > maxBytes) {
      return { ok: false, errorStatus: 413, error: 'Payload Too Large' };
    }
    if (!req.body.trim()) return { ok: true, data: {} };
    try {
      return { ok: true, data: sanitizeObjectDeep(JSON.parse(req.body)) };
    } catch {
      return { ok: false, errorStatus: 400, error: 'Invalid JSON body' };
    }
  }
  const serialized = JSON.stringify(req.body);
  if (Buffer.byteLength(serialized, 'utf8') > maxBytes) {
    return { ok: false, errorStatus: 413, error: 'Payload Too Large' };
  }
  return { ok: true, data: sanitizeObjectDeep(req.body) };
}

export function parseJsonBody(req) {
  const res = parseJsonBodySafe(req);
  return res.ok ? res.data : {};
}

// Sliding-window in-memory per-IP rate limiter (protects against brute-force, scraping & email bombing)
const __rateLimitStore = new Map();
export function resetApiRateLimitsForTest() {
  __rateLimitStore.clear();
}

export function getClientIp(req) {
  const hdrs = (req && req.headers) || {};
  const fwd = hdrs['x-forwarded-for'] || hdrs['X-Forwarded-For'] || '';
  if (fwd) return String(fwd).split(',')[0].trim();
  return hdrs['x-real-ip'] || (req && req.socket && req.socket.remoteAddress) || 'local';
}

export function checkApiRateLimit(req, res, { bucket = 'default', limit = 60, windowMs = 60000 } = {}) {
  const ip = getClientIp(req);
  const key = `${bucket}:${ip}`;
  const now = Date.now();
  const windowStart = now - windowMs;
  const timestamps = (__rateLimitStore.get(key) || []).filter((ts) => ts > windowStart);

  if (timestamps.length >= limit) {
    const oldest = timestamps[0] || now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    res.setHeader('Retry-After', String(retryAfterSec));
    res.setHeader('X-RateLimit-Limit', String(limit));
    res.setHeader('X-RateLimit-Remaining', '0');
    res.status(429).json({
      ok: false,
      error: 'Too Many Requests — rate limit exceeded. Please retry later.',
      retryAfterSeconds: retryAfterSec
    });
    return false;
  }

  timestamps.push(now);
  __rateLimitStore.set(key, timestamps);
  // Periodic cleanup to prevent unbounded memory growth
  if (__rateLimitStore.size > 2000) {
    for (const [k, list] of __rateLimitStore.entries()) {
      if (!list.length || list[list.length - 1] <= windowStart) __rateLimitStore.delete(k);
    }
  }
  res.setHeader('X-RateLimit-Limit', String(limit));
  res.setHeader('X-RateLimit-Remaining', String(Math.max(0, limit - timestamps.length)));
  return true;
}

// Same-Origin CSRF Guard for browser-triggered state-changing endpoints
export function checkSameOriginCsrf(req, res) {
  const hdrs = (req && req.headers) || {};
  const origin = hdrs.origin || hdrs.Origin || '';
  if (!origin) return true; // Non-browser / server-to-server / same-origin navigation without Origin header
  const host = hdrs.host || hdrs.Host || '';
  if (!host) return true;
  try {
    const parsedOrigin = new URL(origin);
    if (parsedOrigin.host.toLowerCase() === String(host).toLowerCase()) {
      return true;
    }
    const allowedExtra = (process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    if (allowedExtra.includes(origin.toLowerCase())) {
      return true;
    }
  } catch {
    // Malformed Origin header
  }
  res.status(403).json({ ok: false, error: 'Forbidden: Cross-origin CSRF request blocked' });
  return false;
}

export function evaluateSubscriptionStatus(sub, referenceDate = new Date()) {
  const nowMs = (referenceDate instanceof Date ? referenceDate : new Date(referenceDate)).getTime();
  const MS_PER_DAY = 24 * 60 * 60 * 1000;
  const plan = getPlanConfig(sub && sub.plan_code);

  const rawStatus = String((sub && sub.status) || 'trialing').toLowerCase();
  const periodEndMs = sub && sub.current_period_end ? new Date(sub.current_period_end).getTime() : (nowMs + 14 * MS_PER_DAY);
  const graceEndMs = sub && sub.grace_ends_at
    ? new Date(sub.grace_ends_at).getTime()
    : (periodEndMs + (plan.graceDays || 7) * MS_PER_DAY);

  const daysRemaining = Math.ceil((periodEndMs - nowMs) / MS_PER_DAY);
  const graceDaysLeft = Math.max(0, Math.ceil((graceEndMs - nowMs) / MS_PER_DAY));

  let effectiveStatus = rawStatus;
  if (rawStatus === 'suspended' || rawStatus === 'cancelled') {
    effectiveStatus = rawStatus;
  } else if (nowMs > graceEndMs) {
    effectiveStatus = 'expired';
  } else if (nowMs > periodEndMs) {
    effectiveStatus = 'grace_period';
  } else if (rawStatus === 'expired' || rawStatus === 'grace_period') {
    effectiveStatus = plan.code === 'trial' ? 'trialing' : 'active';
  }

  const isExpired = effectiveStatus === 'expired' || effectiveStatus === 'suspended' || effectiveStatus === 'cancelled';
  const isGrace = effectiveStatus === 'grace_period';
  const isExpiringSoon = !isExpired && !isGrace && daysRemaining <= 15;
  const isReadOnly = isExpired;

  const billingCycle = String((sub && sub.billing_cycle) || 'monthly').toLowerCase();
  const amountInr = Number(sub && sub.amount_inr) || (billingCycle === 'annual' ? plan.annualInr : plan.monthlyInr);
  const monthlyMrr = effectiveStatus === 'active'
    ? (billingCycle === 'annual' ? Math.round(amountInr / 12) : amountInr)
    : 0;

  return {
    planCode: plan.code,
    planName: (sub && sub.plan_name) || plan.name,
    billingCycle,
    amountInr,
    monthlyMrr,
    maxUnits: Number(sub && sub.max_units) || plan.maxUnits,
    status: effectiveStatus,
    daysRemaining,
    graceDaysLeft,
    currentPeriodEnd: new Date(periodEndMs).toISOString(),
    graceEndsAt: new Date(graceEndMs).toISOString(),
    isExpired,
    isGrace,
    isExpiringSoon,
    isReadOnly
  };
}

export function verifyRazorpaySignature(rawPayload, signatureHeader, webhookSecret) {
  if (!webhookSecret || !signatureHeader) return false;
  const payloadStr = typeof rawPayload === 'string' ? rawPayload : JSON.stringify(rawPayload || {});
  const expected = crypto
    .createHmac('sha256', String(webhookSecret))
    .update(payloadStr)
    .digest('hex');

  const sigBuf = Buffer.from(String(signatureHeader).trim(), 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

export function getSupabaseAdminConfig() {
  const url = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const configured = Boolean(url && url.startsWith('https://') && serviceKey);
  return { url, serviceKey, configured };
}

export async function supabaseAdminRest(pathWithQuery, options = {}) {
  const cfg = getSupabaseAdminConfig();
  if (!cfg.configured || typeof fetch !== 'function') {
    return { ok: false, configured: false, data: null, error: 'Supabase service credentials not configured' };
  }
  const method = options.method || 'GET';
  const headers = {
    apikey: cfg.serviceKey,
    Authorization: `Bearer ${cfg.serviceKey}`,
    'Content-Type': 'application/json',
    Prefer: options.prefer || 'return=representation'
  };
  const resp = await fetch(`${cfg.url}/rest/v1/${pathWithQuery}`, {
    method,
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  const data = await resp.json().catch(() => null);
  return {
    ok: resp.ok,
    configured: true,
    status: resp.status,
    data,
    error: resp.ok ? null : (data && (data.message || data.error)) || `HTTP ${resp.status}`
  };
}

export async function sendSubscriptionReminderEmail({ toEmail, companyName, planName, status, daysRemaining, expiryDate }) {
  const apiKey = (process.env.RESEND_API_KEY || '').trim();
  const fromEmail = (process.env.LEASE_REMINDER_FROM_EMAIL || 'RentMaster ERP <reminders@rentmaster.app>').trim();
  if (!apiKey || !toEmail || typeof fetch !== 'function') {
    return { dispatched: false, mode: 'logged_only' };
  }
  const subject = status === 'expired'
    ? `[Action Required] RentMaster ERP Subscription Expired — ${companyName}`
    : status === 'grace_period'
      ? `[Grace Period Alert] Renew RentMaster ERP for ${companyName}`
      : `[Renewal Reminder] RentMaster ERP Plan Expires in ${daysRemaining} Days — ${companyName}`;

  const text = [
    `Hello ${companyName},`,
    '',
    `Your RentMaster ERP subscription (${planName}) status is currently: ${status.toUpperCase()}.`,
    `Plan Expiry Date: ${expiryDate}`,
    status === 'expired'
      ? 'Your account is currently in Read-Only mode. Renew now to immediately unlock full access.'
      : `Days Remaining: ${daysRemaining}. Please renew before expiry to avoid interruption.`,
    '',
    'Regards,',
    'RentMaster ERP Billing Team'
  ].join('\n');

  try {
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ from: fromEmail, to: [toEmail], subject, text })
    });
    return { dispatched: resp.ok, mode: resp.ok ? 'resend_api' : 'provider_error' };
  } catch {
    return { dispatched: false, mode: 'network_error' };
  }
}
