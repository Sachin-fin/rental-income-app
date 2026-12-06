// api/health.js
// Production health & readiness check endpoint for Vercel deployment monitoring and uptime probes.

export default function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  if (req.method && req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD, OPTIONS');
    return res.status(405).json({ status: 'error', error: 'Method Not Allowed' });
  }

  const supabaseUrlConfigured = Boolean(
    (process.env.SUPABASE_URL ||
      process.env.NEXT_PUBLIC_SUPABASE_URL ||
      process.env.VITE_SUPABASE_URL ||
      process.env.REACT_APP_SUPABASE_URL ||
      '').trim()
  );

  const supabaseKeyConfigured = Boolean(
    (process.env.SUPABASE_ANON_KEY ||
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
      process.env.VITE_SUPABASE_ANON_KEY ||
      process.env.REACT_APP_SUPABASE_ANON_KEY ||
      '').trim()
  );

  const payload = {
    status: 'ok',
    app: 'rental-income-app',
    version: '1.0.0',
    environment: process.env.VERCEL_ENV || process.env.NODE_ENV || 'production',
    region: process.env.VERCEL_REGION || 'local',
    supabaseConfigured: supabaseUrlConfigured && supabaseKeyConfigured,
    timestamp: new Date().toISOString(),
    uptimeSeconds: typeof process !== 'undefined' && typeof process.uptime === 'function'
      ? Math.round(process.uptime())
      : 0
  };

  if (req.method === 'HEAD') {
    return res.status(200).end();
  }

  return res.status(200).json(payload);
}
