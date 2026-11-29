-- DEMO SEED ONLY — clearly-marked demo rows, NOT real customers.
-- Run ONLY on a local / test D1 database, never on production:
--   npm run db:seed:local
-- Delete before real use: the keys below are public in this repo.
-- (The Worker never auto-seeds; this file is NOT a migration.)
INSERT INTO customers (name, phone, zalo, notes) VALUES
  ('Khách Demo 1 (DEMO — không phải khách thật)', '0900000001', '0900000001', 'Seed demo. Xóa trước khi dùng thật.'),
  ('Khách Demo 2 (DEMO — không phải khách thật)', '0900000002', NULL, 'Seed demo. Key đã hết hạn để test.');
INSERT INTO keys (key, customer_id, package, status, expires_at, videos_limit, videos_used) VALUES
  ('AVT-DEMO-0001-PRO1', 1, 'pro_1m', 'unactivated', datetime('now', '+1 month'), 100, 0),
  ('AVT-DEMO-0002-TRIAL', 2, 'trial_7d', 'expired', datetime('now', '-1 day'), 20, 5);
