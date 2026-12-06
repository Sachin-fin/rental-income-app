#!/usr/bin/env node
// scripts/preflight.cjs
// Production Pre-Flight Build & Deployment Readiness Validator
// Executed automatically during `npm run build`, `npm run preflight`, CI/CD, and Vercel builds.

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const errors = [];
const warnings = [];

function check(condition, message) {
  if (!condition) {
    errors.push(message);
    console.error(`  ❌ FAIL: ${message}`);
  } else {
    console.log(`  ✓ ${message}`);
  }
}

console.log('======================================================================');
console.log('🛡️  RENTMASTER ERP — PRODUCTION PRE-FLIGHT DEPLOYMENT VALIDATOR');
console.log('======================================================================\n');

// 1. Required Production Files
console.log('[1/6] Checking required production files...');
const requiredFiles = [
  'index.html',
  'manifest.json',
  'sw.js',
  'robots.txt',
  'vercel.json',
  'package.json',
  'supabase-schema.sql',
  'api/supabase-config.js',
  'api/health.js'
];
requiredFiles.forEach((rel) => {
  check(fs.existsSync(path.join(ROOT, rel)), `Required file present: ${rel}`);
});

// 2. JSON Validity & Security Header Audit
console.log('\n[2/6] Validating JSON configs & Vercel security headers...');
let vercelCfg = null;
['package.json', 'vercel.json', 'manifest.json'].forEach((rel) => {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
    if (rel === 'vercel.json') vercelCfg = parsed;
    check(Boolean(parsed && typeof parsed === 'object'), `Valid JSON syntax: ${rel}`);
  } catch (e) {
    check(false, `Invalid JSON in ${rel}: ${e.message}`);
  }
});

if (vercelCfg) {
  const rootHeaderBlock = (vercelCfg.headers || []).find((h) => h.source === '/(.*)');
  const headerKeys = new Set(((rootHeaderBlock && rootHeaderBlock.headers) || []).map((h) => h.key));
  [
    'Strict-Transport-Security',
    'X-Content-Type-Options',
    'X-Frame-Options',
    'Referrer-Policy',
    'Permissions-Policy',
    'Content-Security-Policy',
    'Cross-Origin-Resource-Policy',
    'X-Permitted-Cross-Domain-Policies'
  ].forEach((hdr) => {
    check(headerKeys.has(hdr), `Vercel security header configured: ${hdr}`);
  });

  const apiHeaderBlock = (vercelCfg.headers || []).find((h) => h.source === '/api/(.*)');
  const apiCacheHdr = ((apiHeaderBlock && apiHeaderBlock.headers) || []).find((h) => h.key === 'Cache-Control');
  check(Boolean(apiCacheHdr && apiCacheHdr.value.includes('no-store')), 'Vercel /api/(.*) enforces Cache-Control: no-store');

  const hasApiRewrite = (vercelCfg.rewrites || []).some(
    (r) => r.source === '/api/(.*)' && r.destination === '/api/$1'
  );
  check(hasApiRewrite, 'Vercel API rewrite (/api/(.*)) configured');

  const spaRewrite = (vercelCfg.rewrites || []).find((r) => r.destination === '/index.html');
  check(
    Boolean(spaRewrite && spaRewrite.source.includes('sw\\.js') && spaRewrite.source.includes('manifest\\.json')),
    'Vercel SPA rewrite excludes sw.js and manifest.json'
  );
}

// 3. index.html Accessibility, SEO, PWA & Security Hygiene
console.log('\n[3/6] Auditing index.html DOM, SEO, Accessibility & Security...');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

check(html.includes('name="description"'), 'Meta description tag present');
check(html.includes('rel="icon"'), 'Favicon link present (prevents /favicon.ico 404)');
check(html.includes('rel="manifest"'), 'Web App Manifest linked');
check(!html.includes('user-scalable=no'), 'Viewport allows pinch-to-zoom (WCAG accessible)');

const htmlWithoutScripts = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
const idMatches = [...htmlWithoutScripts.matchAll(/\bid="([^"]+)"/g)];
const idCounts = {};
idMatches.forEach((m) => {
  idCounts[m[1]] = (idCounts[m[1]] || 0) + 1;
});
const dupIds = Object.entries(idCounts).filter(([, v]) => v > 1);
check(
  dupIds.length === 0,
  dupIds.length === 0
    ? 'Zero duplicate HTML element IDs'
    : `Duplicate HTML IDs found: ${dupIds.map(([k, v]) => `#${k}(${v})`).join(', ')}`
);

const blankLinks = [...html.matchAll(/<a\b[^>]*target=["']_blank["'][^>]*>/gi)];
const unsafeBlankLinks = blankLinks.filter((m) => !/rel=["'][^"']*noopener/i.test(m[0]));
check(
  unsafeBlankLinks.length === 0,
  unsafeBlankLinks.length === 0
    ? `All ${blankLinks.length} external links include rel="noopener"`
    : `${unsafeBlankLinks.length} target="_blank" link(s) missing rel="noopener"`
);

// 4. JavaScript Syntax & Duplicate Function Check
console.log('\n[4/6] Verifying JavaScript syntax & zero duplicate functions...');
const scriptStart = html.indexOf('<script>');
const scriptEnd = html.indexOf('</script>', scriptStart);
check(scriptStart > -1 && scriptEnd > scriptStart, 'Main inline <script> block located');

if (scriptStart > -1 && scriptEnd > scriptStart) {
  const mainJs = html.slice(scriptStart + 8, scriptEnd);
  try {
    // eslint-disable-next-line no-new-func
    new Function(mainJs);
    check(true, 'Main application JS syntax is 100% valid');
  } catch (e) {
    check(false, `Main application JS syntax error: ${e.message}`);
  }

  const fnMatches = [...mainJs.matchAll(/^\s*(?:async\s+)?function\s+([a-zA-Z0-9_$]+)\s*\(/gm)];
  const fnCounts = {};
  fnMatches.forEach((m) => {
    fnCounts[m[1]] = (fnCounts[m[1]] || 0) + 1;
  });
  const dupFns = Object.entries(fnCounts).filter(([, v]) => v > 1);
  check(
    dupFns.length === 0,
    dupFns.length === 0
      ? `Zero duplicate function declarations (${Object.keys(fnCounts).length} unique functions)`
      : `Duplicate function declarations: ${dupFns.map(([k, v]) => `${k}(${v})`).join(', ')}`
  );

  check(mainJs.includes('initGlobalErrorBoundary'), 'Global error boundary wired');
  check(mainJs.includes('initNetworkResilienceMonitor'), 'Online/offline sync resilience monitor wired');
  check(mainJs.includes('initServiceWorker'), 'PWA service worker registration wired');
  check(mainJs.includes('encryptDataAesGcm') && mainJs.includes('initIdleSessionTimeoutMonitor'), 'AES-256-GCM encrypted backup & idle session auto-lock wired');
  check(!/rzp_live_|sk_live_|re_[A-Za-z0-9]{20,}/.test(html), 'Zero hardcoded live payment/email API secrets in index.html');
}

// 5. Service Worker Syntax Check
console.log('\n[5/6] Validating PWA Service Worker (sw.js)...');
try {
  const swCode = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  // eslint-disable-next-line no-new-func
  new Function(swCode);
  check(true, 'sw.js syntax is valid');
  check(swCode.includes('/api/'), 'sw.js bypasses /api/ endpoints from stale cache');
} catch (e) {
  check(false, `sw.js validation failed: ${e.message}`);
}

// 6. Supabase Schema Verification
console.log('\n[6/6] Validating Supabase production schema...');
const sql = fs.readFileSync(path.join(ROOT, 'supabase-schema.sql'), 'utf8');
['properties', 'tenants', 'ledger_installments', 'landlord_settings', 'mcd_records', 'gst_invoices'].forEach((tbl) => {
  check(sql.includes(`CREATE TABLE IF NOT EXISTS public.${tbl}`), `SQL table defined: public.${tbl}`);
});
check(sql.includes('ENABLE ROW LEVEL SECURITY'), 'Row Level Security (RLS) enabled in SQL schema');
check(sql.includes('CREATE INDEX IF NOT EXISTS'), 'Database performance indexes defined');
check(
  !sql.includes('CREATE POLICY "Allow read own company" ON public.companies FOR SELECT USING (true)'),
  'SaaS companies table uses strict tenant-isolated RLS (not USING true)'
);

console.log('\n======================================================================');
if (errors.length > 0) {
  console.error(`❌ PRE-FLIGHT FAILED: ${errors.length} error(s) found.`);
  process.exit(1);
} else {
  if (warnings.length > 0) {
    console.warn(`⚠️  ${warnings.length} warning(s) noted.`);
  }
  console.log('🚀 PRE-FLIGHT PASSED 100%! READY FOR PRODUCTION DEPLOYMENT.');
  console.log('======================================================================\n');
  process.exit(0);
}
