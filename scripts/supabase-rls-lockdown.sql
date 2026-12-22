-- TaskHub Supabase RLS Full Lockdown Script
-- IMPORTANT: Run this ONLY AFTER adding SUPABASE_SERVICE_ROLE_KEY (and AUTH_SECRET)
-- to Vercel Environment Variables (Production) and redeploying TaskHub!
--
-- Effect:
--   - Enables Row Level Security (RLS) on public.taskhub_state
--   - Removes ALL public `anon` and `authenticated` direct access policies
--   - Blocks 100% of direct REST queries using the public VITE_SUPABASE_ANON_KEY
--   - Only Vercel server functions using SUPABASE_SERVICE_ROLE_KEY (/api/mcp, /api/state,
--     /api/auth, /api/public-portal, /api/drive-bridge, /api/cron-*) can access the table.

ALTER TABLE public.taskhub_state ENABLE ROW LEVEL SECURITY;

-- Drop any legacy permissive policies on taskhub_state
DO $$
DECLARE
  pol RECORD;
BEGIN
  FOR pol IN
    SELECT policyname
    FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'taskhub_state'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.taskhub_state', pol.policyname);
  END LOOP;
END $$;

-- Explicitly revoke direct privileges from anon role as defense-in-depth
REVOKE ALL ON TABLE public.taskhub_state FROM anon;
REVOKE ALL ON TABLE public.taskhub_state FROM authenticated;

-- Verification query (service_role bypasses RLS automatically; anon now gets 0 rows / 401):
SELECT tablename, rowsecurity
FROM pg_tables
WHERE schemaname = 'public' AND tablename = 'taskhub_state';
