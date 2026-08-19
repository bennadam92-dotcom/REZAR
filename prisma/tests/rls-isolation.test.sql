\set ON_ERROR_STOP on
SET client_min_messages TO WARNING;

-- Rôle applicatif : non superutilisateur, sans BYPASSRLS, membre de rezar_app.
DROP ROLE IF EXISTS app_test;
CREATE ROLE app_test LOGIN NOSUPERUSER NOBYPASSRLS;
GRANT rezar_app TO app_test;
GRANT USAGE ON SCHEMA app, public TO app_test;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_test;

-- Jeu d'essai posé par la plateforme (bypass explicite).
BEGIN;
SET LOCAL app.bypass_rls = 'on';
INSERT INTO agencies (id, slug, name, updated_at) VALUES
  ('00000000-0000-7000-8000-00000000000a','agence-a','Agence A', now()),
  ('00000000-0000-7000-8000-00000000000b','agence-b','Agence B', now());
INSERT INTO businesses (id, agency_id, slug, name, updated_at) VALUES
  ('00000000-0000-7000-8000-0000000000a1','00000000-0000-7000-8000-00000000000a','plomberie','Plomberie A1', now()),
  ('00000000-0000-7000-8000-0000000000a2','00000000-0000-7000-8000-00000000000a','garage','Garage A2', now()),
  ('00000000-0000-7000-8000-0000000000b1','00000000-0000-7000-8000-00000000000b','salon','Salon B1', now());
INSERT INTO calls (id, agency_id, business_id, provider_call_sid, from_e164, to_e164, updated_at) VALUES
  ('00000000-0000-7000-8000-0000000000c1','00000000-0000-7000-8000-00000000000a','00000000-0000-7000-8000-0000000000a1','CA1','+15145550001','+15145559001', now()),
  ('00000000-0000-7000-8000-0000000000c2','00000000-0000-7000-8000-00000000000a','00000000-0000-7000-8000-0000000000a2','CA2','+15145550002','+15145559002', now()),
  ('00000000-0000-7000-8000-0000000000c3','00000000-0000-7000-8000-00000000000b','00000000-0000-7000-8000-0000000000b1','CB1','+15145550003','+15145559003', now());
COMMIT;

\echo '--- 1. Sans contexte : la base doit être muette ---'
SET ROLE app_test;
BEGIN;
SELECT count(*) AS calls_visibles_sans_contexte FROM calls;
COMMIT;

\echo '--- 2. Session agence A : 2 appels, 2 commerces, agence A seulement ---'
BEGIN;
SET LOCAL app.agency_id = '00000000-0000-7000-8000-00000000000a';
SELECT count(*) AS calls FROM calls;
SELECT count(*) AS commerces FROM businesses;
SELECT count(*) AS agences_visibles FROM agencies;
COMMIT;

\echo '--- 3. Session commerce A1 : 1 appel, 1 commerce ---'
BEGIN;
SET LOCAL app.agency_id = '00000000-0000-7000-8000-00000000000a';
SET LOCAL app.business_id = '00000000-0000-7000-8000-0000000000a1';
SELECT count(*) AS calls FROM calls;
SELECT count(*) AS commerces FROM businesses;
SELECT count(*) AS abonnements_visibles FROM subscriptions;
COMMIT;

\echo '--- 4. Agence A tente de lire un appel de l agence B par son ID exact ---'
BEGIN;
SET LOCAL app.agency_id = '00000000-0000-7000-8000-00000000000a';
SELECT count(*) AS fuite_inter_agence
  FROM calls WHERE id = '00000000-0000-7000-8000-0000000000c3';
COMMIT;

\echo '--- 5. Agence A tente d ECRIRE un appel dans l agence B (doit echouer) ---'
BEGIN;
SET LOCAL app.agency_id = '00000000-0000-7000-8000-00000000000a';
INSERT INTO calls (id, agency_id, business_id, provider_call_sid, from_e164, to_e164, updated_at)
VALUES ('00000000-0000-7000-8000-0000000000c9','00000000-0000-7000-8000-00000000000b','00000000-0000-7000-8000-0000000000b1','CX','+15145550009','+15145559009', now());
COMMIT;
