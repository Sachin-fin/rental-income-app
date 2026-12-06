-- ====================================================================
-- RENTAL INCOME & PROPERTY MANAGER - SUPABASE DATABASE SCHEMA (v2.5)
-- ====================================================================
-- Instructions:
-- 1. Open your Supabase Dashboard: https://supabase.com/dashboard
-- 2. Select your Project -> Click on "SQL Editor" in the left sidebar
-- 3. Paste this entire script and click "Run" (Ctrl+Enter / Cmd+Enter)
-- 4. Copy your Project URL & Anon Key from Project Settings -> API
-- 5. Safe to re-run on existing databases (idempotent migrations included)
-- ====================================================================

-- 1. Properties Table
CREATE TABLE IF NOT EXISTS public.properties (
    id TEXT PRIMARY KEY,
    building TEXT NOT NULL DEFAULT 'Sagarpur',
    building_type TEXT DEFAULT 'Residential',
    name TEXT NOT NULL,
    address TEXT,
    type TEXT DEFAULT '1 BHK Residential Flat',
    super_area NUMERIC DEFAULT 0,
    carpet_area NUMERIC DEFAULT 0,
    common_area NUMERIC DEFAULT 0,
    rent NUMERIC NOT NULL DEFAULT 12000,
    deposit NUMERIC NOT NULL DEFAULT 24000,
    upic TEXT,
    meter_no TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 2. Tenants Table
CREATE TABLE IF NOT EXISTS public.tenants (
    id TEXT PRIMARY KEY,
    unit TEXT NOT NULL,
    name TEXT NOT NULL,
    mobile TEXT,
    email TEXT,
    rent NUMERIC NOT NULL DEFAULT 12000,
    os_amount NUMERIC NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'Active',
    start_date TEXT,
    rent_start_date TEXT DEFAULT '',
    end_date TEXT,
    security_deposit NUMERIC DEFAULT 0,
    tenant_id_number TEXT,
    perm_address TEXT,
    is_b2b BOOLEAN DEFAULT FALSE,
    business_name TEXT DEFAULT '',
    gstin TEXT DEFAULT '',
    pan TEXT DEFAULT '',
    billing_address TEXT DEFAULT '',
    increment_period TEXT DEFAULT 'Every Year',
    increment_pct NUMERIC DEFAULT 10,
    lock_in_period TEXT DEFAULT '1 Year (12 Months)',
    lease_period TEXT DEFAULT '3 Years (36 Months)',
    b2b_increment_clause TEXT DEFAULT '',
    area_sq_ft NUMERIC DEFAULT 0,
    rent_per_sq_ft NUMERIC DEFAULT 0,
    cam_rate_per_sq_ft NUMERIC DEFAULT 0,
    cam_amount NUMERIC DEFAULT 0,
    auto_bill_cam_separate BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 3. Ledger Installments Table (Multi-date rent payments)
CREATE TABLE IF NOT EXISTS public.ledger_installments (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    prop_id TEXT NOT NULL,
    cycle TEXT NOT NULL,
    installment_index INT DEFAULT 0,
    date TEXT NOT NULL,
    amount NUMERIC NOT NULL DEFAULT 0,
    mode TEXT DEFAULT 'UPI',
    ref TEXT DEFAULT '',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 4. Landlord Settings Table (including GST & Statutory fields)
CREATE TABLE IF NOT EXISTS public.landlord_settings (
    id TEXT PRIMARY KEY DEFAULT 'primary',
    name TEXT NOT NULL DEFAULT 'Rajesh Sharma',
    pan TEXT DEFAULT 'ABCPS1234D',
    phone TEXT DEFAULT '',
    email TEXT DEFAULT 'abcltd9925@gmail.com',
    address TEXT DEFAULT '',
    gstin TEXT DEFAULT '07AAAAA0000A1Z5',
    trade_name TEXT DEFAULT '',
    state TEXT DEFAULT '07 - Delhi',
    sac_code TEXT DEFAULT '997212',
    is_gst_registered BOOLEAN DEFAULT TRUE,
    bank_name TEXT DEFAULT '',
    account_no TEXT DEFAULT '',
    ifsc_code TEXT DEFAULT '',
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 5. MCD Property Tax Records Table
CREATE TABLE IF NOT EXISTS public.mcd_records (
    id TEXT PRIMARY KEY,
    unit TEXT NOT NULL,
    upic TEXT DEFAULT '',
    year TEXT NOT NULL DEFAULT '2026-27',
    tax NUMERIC NOT NULL DEFAULT 0,
    due_date TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'Pending',
    paid_date TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 6. GST Invoices & Credit Notes Table
CREATE TABLE IF NOT EXISTS public.gst_invoices (
    id TEXT PRIMARY KEY,
    invoice_no TEXT NOT NULL,
    invoice_type TEXT DEFAULT 'Tax Invoice',
    tenant_id TEXT,
    unit TEXT DEFAULT '',
    cycle TEXT DEFAULT '',
    invoice_date TEXT DEFAULT '',
    taxable_amount NUMERIC DEFAULT 0,
    gst_amount NUMERIC DEFAULT 0,
    total_amount NUMERIC DEFAULT 0,
    payload JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ====================================================================
-- Idempotent Column Migrations (Safe upgrade for existing databases)
-- ====================================================================
ALTER TABLE public.properties ADD COLUMN IF NOT EXISTS building_type TEXT DEFAULT 'Residential';
ALTER TABLE public.properties ADD COLUMN IF NOT EXISTS super_area NUMERIC DEFAULT 0;
ALTER TABLE public.properties ADD COLUMN IF NOT EXISTS carpet_area NUMERIC DEFAULT 0;
ALTER TABLE public.properties ADD COLUMN IF NOT EXISTS common_area NUMERIC DEFAULT 0;

ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS rent_start_date TEXT DEFAULT '';
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS security_deposit NUMERIC DEFAULT 0;
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS is_b2b BOOLEAN DEFAULT FALSE;
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS business_name TEXT DEFAULT '';
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS gstin TEXT DEFAULT '';
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS pan TEXT DEFAULT '';
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS billing_address TEXT DEFAULT '';
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS increment_period TEXT DEFAULT 'Every Year';
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS increment_pct NUMERIC DEFAULT 10;
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS lock_in_period TEXT DEFAULT '1 Year (12 Months)';
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS lease_period TEXT DEFAULT '3 Years (36 Months)';
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS b2b_increment_clause TEXT DEFAULT '';
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS area_sq_ft NUMERIC DEFAULT 0;
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS rent_per_sq_ft NUMERIC DEFAULT 0;
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS cam_rate_per_sq_ft NUMERIC DEFAULT 0;
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS cam_amount NUMERIC DEFAULT 0;
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS auto_bill_cam_separate BOOLEAN DEFAULT TRUE;

ALTER TABLE public.landlord_settings ADD COLUMN IF NOT EXISTS gstin TEXT DEFAULT '07AAAAA0000A1Z5';
ALTER TABLE public.landlord_settings ADD COLUMN IF NOT EXISTS trade_name TEXT DEFAULT '';
ALTER TABLE public.landlord_settings ADD COLUMN IF NOT EXISTS state TEXT DEFAULT '07 - Delhi';
ALTER TABLE public.landlord_settings ADD COLUMN IF NOT EXISTS sac_code TEXT DEFAULT '997212';
ALTER TABLE public.landlord_settings ADD COLUMN IF NOT EXISTS is_gst_registered BOOLEAN DEFAULT TRUE;
ALTER TABLE public.landlord_settings ADD COLUMN IF NOT EXISTS bank_name TEXT DEFAULT '';
ALTER TABLE public.landlord_settings ADD COLUMN IF NOT EXISTS account_no TEXT DEFAULT '';
ALTER TABLE public.landlord_settings ADD COLUMN IF NOT EXISTS ifsc_code TEXT DEFAULT '';

-- ====================================================================
-- Performance Indexes
-- ====================================================================
CREATE INDEX IF NOT EXISTS idx_properties_building ON public.properties (building);
CREATE INDEX IF NOT EXISTS idx_tenants_unit ON public.tenants (unit);
CREATE INDEX IF NOT EXISTS idx_tenants_status ON public.tenants (status);
CREATE INDEX IF NOT EXISTS idx_ledger_prop_cycle ON public.ledger_installments (prop_id, cycle);
CREATE INDEX IF NOT EXISTS idx_gst_invoices_cycle ON public.gst_invoices (cycle);

-- ====================================================================
-- Row Level Security (RLS)
-- ====================================================================
ALTER TABLE public.properties ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ledger_installments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.landlord_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mcd_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gst_invoices ENABLE ROW LEVEL SECURITY;

-- Anonymous Access Policies (for Web Client with Anon Public Key)
DROP POLICY IF EXISTS "Allow anon all on properties" ON public.properties;
CREATE POLICY "Allow anon all on properties" ON public.properties FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow anon all on tenants" ON public.tenants;
CREATE POLICY "Allow anon all on tenants" ON public.tenants FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow anon all on ledger_installments" ON public.ledger_installments;
CREATE POLICY "Allow anon all on ledger_installments" ON public.ledger_installments FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow anon all on landlord_settings" ON public.landlord_settings;
CREATE POLICY "Allow anon all on landlord_settings" ON public.landlord_settings FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow anon all on mcd_records" ON public.mcd_records;
CREATE POLICY "Allow anon all on mcd_records" ON public.mcd_records FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow anon all on gst_invoices" ON public.gst_invoices;
CREATE POLICY "Allow anon all on gst_invoices" ON public.gst_invoices FOR ALL USING (true) WITH CHECK (true);

-- Enable Realtime (for live multi-device sync)
BEGIN;
  DROP PUBLICATION IF EXISTS supabase_realtime;
  CREATE PUBLICATION supabase_realtime FOR TABLE
    public.properties,
    public.tenants,
    public.ledger_installments,
    public.landlord_settings,
    public.mcd_records,
    public.gst_invoices;
COMMIT;

-- ====================================================================
-- MULTI-COMPANY SAAS MONITORING & SUBSCRIPTION BILLING SCHEMA (v3.0)
-- Enables central company tracking, paid plan expiry enforcement & MRR
-- ====================================================================

-- 7. Registered SaaS Companies (Organizations)
CREATE TABLE IF NOT EXISTS public.companies (
    id TEXT PRIMARY KEY,
    company_name TEXT NOT NULL,
    owner_name TEXT NOT NULL DEFAULT '',
    owner_email TEXT NOT NULL,
    phone TEXT DEFAULT '',
    gstin TEXT DEFAULT '',
    industry TEXT DEFAULT 'Real Estate & Property Management',
    status TEXT NOT NULL DEFAULT 'active',
    units_count INT NOT NULL DEFAULT 0,
    tenants_count INT NOT NULL DEFAULT 0,
    invoices_count INT NOT NULL DEFAULT 0,
    last_active_at TIMESTAMPTZ DEFAULT NOW(),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 8. Company Memberships (Maps Auth Users to Companies)
CREATE TABLE IF NOT EXISTS public.company_users (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    company_id TEXT NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    user_id TEXT DEFAULT '',
    user_email TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'owner',
    status TEXT NOT NULL DEFAULT 'Active',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 9. Company Paid Plans & Subscription Expiry Table
CREATE TABLE IF NOT EXISTS public.subscriptions (
    id TEXT PRIMARY KEY,
    company_id TEXT NOT NULL UNIQUE REFERENCES public.companies(id) ON DELETE CASCADE,
    plan_code TEXT NOT NULL DEFAULT 'trial',
    plan_name TEXT NOT NULL DEFAULT '14-Day Free Trial',
    billing_cycle TEXT NOT NULL DEFAULT 'monthly',
    amount_inr NUMERIC NOT NULL DEFAULT 0,
    max_units INT NOT NULL DEFAULT 25,
    status TEXT NOT NULL DEFAULT 'trialing',
    started_at TIMESTAMPTZ DEFAULT NOW(),
    current_period_end TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '14 days'),
    grace_ends_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '21 days'),
    gateway TEXT NOT NULL DEFAULT 'razorpay',
    gateway_customer_id TEXT DEFAULT '',
    gateway_subscription_id TEXT DEFAULT '',
    last_payment_id TEXT DEFAULT '',
    last_reminder_sent_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 10. Immutable Subscription & Billing Event Audit Log
CREATE TABLE IF NOT EXISTS public.subscription_events (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    company_id TEXT NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    event_type TEXT NOT NULL,
    gateway_event_id TEXT DEFAULT '',
    amount_inr NUMERIC DEFAULT 0,
    note TEXT DEFAULT '',
    payload JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Multi-tenant company_id columns on operational tables (safe idempotent migration)
ALTER TABLE public.properties ADD COLUMN IF NOT EXISTS company_id TEXT DEFAULT 'cmp_primary';
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS company_id TEXT DEFAULT 'cmp_primary';
ALTER TABLE public.ledger_installments ADD COLUMN IF NOT EXISTS company_id TEXT DEFAULT 'cmp_primary';
ALTER TABLE public.landlord_settings ADD COLUMN IF NOT EXISTS company_id TEXT DEFAULT 'cmp_primary';
ALTER TABLE public.mcd_records ADD COLUMN IF NOT EXISTS company_id TEXT DEFAULT 'cmp_primary';
ALTER TABLE public.gst_invoices ADD COLUMN IF NOT EXISTS company_id TEXT DEFAULT 'cmp_primary';

-- SaaS Indexes
CREATE INDEX IF NOT EXISTS idx_companies_owner_email ON public.companies (owner_email);
CREATE INDEX IF NOT EXISTS idx_companies_last_active ON public.companies (last_active_at DESC);
CREATE INDEX IF NOT EXISTS idx_subscriptions_status_expiry ON public.subscriptions (status, current_period_end);
CREATE INDEX IF NOT EXISTS idx_subscription_events_company ON public.subscription_events (company_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_properties_company_id ON public.properties (company_id);
CREATE INDEX IF NOT EXISTS idx_tenants_company_id ON public.tenants (company_id);

-- Helper Function for Database-Level Subscription Expiry Enforcement (RLS Write Guard)
CREATE OR REPLACE FUNCTION public.is_company_subscription_active(p_company_id TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.subscriptions s
    WHERE s.company_id = p_company_id
      AND s.status IN ('trialing', 'active', 'grace_period')
      AND COALESCE(s.grace_ends_at, s.current_period_end) > NOW()
  );
$$;

-- 11. Immutable Cyber Security & Breach Audit Log
CREATE TABLE IF NOT EXISTS public.security_audit_logs (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    company_id TEXT DEFAULT 'cmp_primary',
    actor_email TEXT DEFAULT '',
    event_type TEXT NOT NULL,
    severity TEXT NOT NULL DEFAULT 'info',
    ip_hash TEXT DEFAULT '',
    details JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_security_audit_logs_created ON public.security_audit_logs (created_at DESC);

-- Strict Tenant-Isolated RLS on SaaS Tables (Prevents Cross-Company Enumeration & Data Leaks)
-- Note: Server-side Vercel APIs using SUPABASE_SERVICE_ROLE_KEY bypass RLS for Founder Admin, Webhooks & Cron.
ALTER TABLE public.companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.company_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscription_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.security_audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow read own company" ON public.companies;
CREATE POLICY "Allow read own company" ON public.companies
  FOR SELECT
  USING (LOWER(owner_email) = LOWER(COALESCE(auth.jwt() ->> 'email', '')));

DROP POLICY IF EXISTS "Allow read own company memberships" ON public.company_users;
CREATE POLICY "Allow read own company memberships" ON public.company_users
  FOR SELECT
  USING (LOWER(user_email) = LOWER(COALESCE(auth.jwt() ->> 'email', '')));

DROP POLICY IF EXISTS "Allow read own subscription" ON public.subscriptions;
CREATE POLICY "Allow read own subscription" ON public.subscriptions
  FOR SELECT
  USING (
    company_id IN (
      SELECT id FROM public.companies
      WHERE LOWER(owner_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
    )
  );

DROP POLICY IF EXISTS "Allow read own subscription events" ON public.subscription_events;
CREATE POLICY "Allow read own subscription events" ON public.subscription_events
  FOR SELECT
  USING (
    company_id IN (
      SELECT id FROM public.companies
      WHERE LOWER(owner_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
    )
  );

DROP POLICY IF EXISTS "Allow insert security audit events" ON public.security_audit_logs;
CREATE POLICY "Allow insert security audit events" ON public.security_audit_logs
  FOR INSERT
  WITH CHECK (true);
