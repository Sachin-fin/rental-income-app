// api/supabase-config.js
// Vercel Serverless Function to permanently link Supabase with Vercel and the client web app.
// Safely serves public Supabase connection credentials configured in Vercel Environment Variables.

function isValidSupabaseUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

function isServiceRoleKey(jwtKey) {
  if (!jwtKey || typeof jwtKey !== 'string') return false;
  // Never accidentally expose a Supabase service_role or secret key to browsers
  if (jwtKey.startsWith('sb_secret_')) return true;
  const parts = jwtKey.split('.');
  if (parts.length !== 3) return false;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    return payload && payload.role === 'service_role';
  } catch {
    return false;
  }
}

export default function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  if (req.method && req.method !== 'GET') {
    res.setHeader('Allow', 'GET, OPTIONS');
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const rawUrl = (
    process.env.SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL ||
    process.env.REACT_APP_SUPABASE_URL ||
    ''
  ).trim().replace(/\/+$/, '');

  const rawAnonKey = (
    process.env.SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    process.env.REACT_APP_SUPABASE_ANON_KEY ||
    ''
  ).trim();

  const url = isValidSupabaseUrl(rawUrl) ? rawUrl : '';
  const safeAnonKey = rawAnonKey && !isServiceRoleKey(rawAnonKey) ? rawAnonKey : '';

  return res.status(200).json({
    url,
    anonKey: safeAnonKey,
    connected: Boolean(url && safeAnonKey),
    linkedWith: 'Vercel + Supabase Direct Integration'
  });
}
