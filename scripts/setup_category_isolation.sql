-- =============================================================================
-- Dahotre Arts — Category Isolation & App Settings Setup
-- =============================================================================
-- Copy and run ALL lines in your Supabase Dashboard -> SQL Editor -> Run
-- =============================================================================

BEGIN;

-- 1. Create app_settings table for system configurations (e.g. isolated category)
CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  updated_by BIGINT REFERENCES users(id)
);

-- 2. Enable Row Level Security (RLS)
ALTER TABLE app_settings ENABLE ROW LEVEL SECURITY;

-- 3. Policy: Allow reading settings
DROP POLICY IF EXISTS "Allow read app_settings" ON app_settings;
DROP POLICY IF EXISTS "Allow authenticated read app_settings" ON app_settings;
CREATE POLICY "Allow read app_settings" ON app_settings
  FOR SELECT TO public USING (true);

-- 4. Policy: Allow inserting/updating settings
DROP POLICY IF EXISTS "Allow write app_settings" ON app_settings;
DROP POLICY IF EXISTS "Allow authenticated write app_settings" ON app_settings;
CREATE POLICY "Allow write app_settings" ON app_settings
  FOR ALL TO public USING (true) WITH CHECK (true);

-- 5. Policy: Allow service role full access
DROP POLICY IF EXISTS "Allow service role full access app_settings" ON app_settings;
CREATE POLICY "Allow service role full access app_settings" ON app_settings
  FOR ALL TO service_role USING (true);

-- 6. Ensure categories table permissions (allows admin actions even without service_role key)
ALTER TABLE categories ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow read categories" ON categories;
CREATE POLICY "Allow read categories" ON categories
  FOR SELECT TO public USING (true);

DROP POLICY IF EXISTS "Allow write categories" ON categories;
CREATE POLICY "Allow write categories" ON categories
  FOR ALL TO public USING (true) WITH CHECK (true);

COMMIT;
