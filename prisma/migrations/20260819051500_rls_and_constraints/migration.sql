-- =============================================================================
-- ISOLATION MULTI-LOCATAIRE — Row Level Security
--
-- Modèle : la base est partagée, l'isolation est appliquée par PostgreSQL
-- lui-même, pas seulement par le code applicatif. Une requête Prisma qui
-- oublierait un `where: { agencyId }` ne renvoie rien au lieu de fuir.
--
-- Contexte transmis par transaction (SET LOCAL) :
--   app.agency_id    UUID de l'agence de la session       (obligatoire)
--   app.business_id  UUID du commerce, vide = toute l'agence
--   app.bypass_rls   'on' pour les tâches de fond et le support plateforme
--                    — n'a d'effet que pour un rôle membre de rezar_admin
-- =============================================================================

CREATE SCHEMA IF NOT EXISTS app;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rezar_app') THEN
    CREATE ROLE rezar_app NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rezar_admin') THEN
    CREATE ROLE rezar_admin NOLOGIN;
  END IF;
END
$$;

-- Le propriétaire de la base est membre de rezar_admin pour permettre les
-- amorçages et les tâches de maintenance. En production, le rôle utilisé par
-- l'application web ne doit PAS l'être.
DO $$
BEGIN
  EXECUTE format('GRANT rezar_admin TO %I', current_user);
EXCEPTION WHEN OTHERS THEN NULL;
END
$$;

CREATE OR REPLACE FUNCTION app.current_agency_id() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE AS
$$ SELECT NULLIF(current_setting('app.agency_id', true), '')::uuid $$;

CREATE OR REPLACE FUNCTION app.current_business_id() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE AS
$$ SELECT NULLIF(current_setting('app.business_id', true), '')::uuid $$;

-- Le contournement exige DEUX conditions : la variable de session ET
-- l'appartenance au rôle rezar_admin. Une injection SQL seule ne suffit pas.
CREATE OR REPLACE FUNCTION app.bypass_rls() RETURNS boolean
  LANGUAGE sql STABLE PARALLEL SAFE AS
$$ SELECT coalesce(current_setting('app.bypass_rls', true), 'off') = 'on'
        AND pg_has_role(current_user, 'rezar_admin', 'member') $$;

-- -----------------------------------------------------------------------------
-- Application des politiques
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  t          text;
  predicate  text;
  -- Portée agence + commerce. business_id NULL => invisible pour une session
  -- limitée à un commerce, ce qui est le comportement voulu.
  scoped     text[] := ARRAY[
    'opening_hours','hours_exceptions','service_areas','service_offerings',
    'knowledge_items','escalation_rules','staff_members','agent_configs',
    'agent_config_versions','calendar_connections','contacts','calls',
    'call_events','call_costs','recordings','transcripts','transcript_segments',
    'leads','appointments','messages','usage_periods','monthly_reports',
    'memberships','invitations'
  ];
  -- Portée agence, lisible par toute session de l'agence (résolution de marque).
  agency_wide text[] := ARRAY['custom_domains'];
  -- Portée agence, réservé aux sessions non limitées à un commerce.
  agency_only text[] := ARRAY['subscriptions','invoices','api_keys'];
BEGIN
  FOREACH t IN ARRAY scoped LOOP
    predicate := format(
      'app.bypass_rls() OR (%I.agency_id = app.current_agency_id() '
      'AND (app.current_business_id() IS NULL '
      'OR %I.business_id = app.current_business_id()))', t, t);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (%s) WITH CHECK (%s)',
      t, predicate, predicate);
  END LOOP;

  FOREACH t IN ARRAY agency_wide LOOP
    predicate := format(
      'app.bypass_rls() OR %I.agency_id = app.current_agency_id()', t);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (%s) WITH CHECK (%s)',
      t, predicate, predicate);
  END LOOP;

  FOREACH t IN ARRAY agency_only LOOP
    predicate := format(
      'app.bypass_rls() OR (%I.agency_id = app.current_agency_id() '
      'AND app.current_business_id() IS NULL)', t);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (%s) WITH CHECK (%s)',
      t, predicate, predicate);
  END LOOP;
END
$$;

-- --- Tables à politique particulière -----------------------------------------

-- L'agence ne voit qu'elle-même.
ALTER TABLE agencies ENABLE ROW LEVEL SECURITY;
ALTER TABLE agencies FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON agencies
  USING (app.bypass_rls() OR id = app.current_agency_id())
  WITH CHECK (app.bypass_rls() OR id = app.current_agency_id());

-- Le commerce est lui-même la dimension de portée : on compare sur `id`.
ALTER TABLE businesses ENABLE ROW LEVEL SECURITY;
ALTER TABLE businesses FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON businesses
  USING (app.bypass_rls() OR (agency_id = app.current_agency_id()
     AND (app.current_business_id() IS NULL OR id = app.current_business_id())))
  WITH CHECK (app.bypass_rls() OR (agency_id = app.current_agency_id()
     AND (app.current_business_id() IS NULL OR id = app.current_business_id())));

-- La marque par défaut de l'agence (business_id NULL) doit rester lisible
-- depuis une session commerce, sinon le tableau de bord perd son habillage.
ALTER TABLE brands ENABLE ROW LEVEL SECURITY;
ALTER TABLE brands FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON brands
  USING (app.bypass_rls() OR (agency_id = app.current_agency_id()
     AND (app.current_business_id() IS NULL
          OR business_id IS NULL
          OR business_id = app.current_business_id())))
  WITH CHECK (app.bypass_rls() OR (agency_id = app.current_agency_id()
     AND (app.current_business_id() IS NULL OR business_id = app.current_business_id())));

-- Les numéros du pool plateforme (agency_id NULL) ne sont jamais visibles.
ALTER TABLE phone_numbers ENABLE ROW LEVEL SECURITY;
ALTER TABLE phone_numbers FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON phone_numbers
  USING (app.bypass_rls() OR (agency_id IS NOT NULL
     AND agency_id = app.current_agency_id()
     AND (app.current_business_id() IS NULL
          OR business_id = app.current_business_id())))
  WITH CHECK (app.bypass_rls() OR (agency_id IS NOT NULL
     AND agency_id = app.current_agency_id()));

-- Journal d'audit : lecture par l'agence, écriture réservée au serveur.
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_read ON audit_logs FOR SELECT
  USING (app.bypass_rls() OR (agency_id IS NOT NULL
     AND agency_id = app.current_agency_id()
     AND (app.current_business_id() IS NULL
          OR business_id = app.current_business_id())));
CREATE POLICY tenant_append ON audit_logs FOR INSERT
  WITH CHECK (app.bypass_rls() OR agency_id = app.current_agency_id());

-- Les webhooks bruts appartiennent à la plateforme : aucun accès locataire.
ALTER TABLE webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE webhook_events FORCE ROW LEVEL SECURITY;
CREATE POLICY platform_only ON webhook_events
  USING (app.bypass_rls()) WITH CHECK (app.bypass_rls());

ALTER TABLE idempotency_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE idempotency_keys FORCE ROW LEVEL SECURITY;
CREATE POLICY platform_only ON idempotency_keys
  USING (app.bypass_rls()) WITH CHECK (app.bypass_rls());

-- users / auth_* / plans restent hors RLS : ce sont des tables d'identité
-- globales, jamais interrogées sans filtre explicite par le code d'auth, et
-- la jointure vers memberships est elle-même protégée.

GRANT USAGE ON SCHEMA app TO rezar_app, rezar_admin;
GRANT USAGE ON SCHEMA public TO rezar_app, rezar_admin;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO rezar_app, rezar_admin;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO rezar_app, rezar_admin;

-- =============================================================================
-- CONTRAINTES D'INTÉGRITÉ MÉTIER
-- =============================================================================

-- Une seule marque par défaut par agence (celles dont business_id est NULL).
CREATE UNIQUE INDEX brands_agency_default_key
  ON brands (agency_id) WHERE business_id IS NULL;

-- Un commerce ne peut pas avoir deux périodes d'usage pour le même mois : déjà
-- couvert par @@unique. Ici on garantit la cohérence des bornes.
ALTER TABLE usage_periods
  ADD CONSTRAINT usage_periods_period_valid CHECK (period_end >= period_start);

ALTER TABLE monthly_reports
  ADD CONSTRAINT monthly_reports_period_valid CHECK (period_end >= period_start);

ALTER TABLE appointments
  ADD CONSTRAINT appointments_time_valid CHECK (end_at > start_at);

ALTER TABLE opening_hours
  ADD CONSTRAINT opening_hours_day_valid CHECK (day_of_week BETWEEN 0 AND 6),
  ADD CONSTRAINT opening_hours_range_valid CHECK (
    opens_at_min BETWEEN 0 AND 1440
    AND closes_at_min BETWEEN 0 AND 1440
    AND closes_at_min > opens_at_min);

ALTER TABLE service_offerings
  ADD CONSTRAINT service_offerings_price_range_valid CHECK (
    price_min_cents IS NULL OR price_max_cents IS NULL
    OR price_max_cents >= price_min_cents);

ALTER TABLE businesses
  ADD CONSTRAINT businesses_close_rate_valid CHECK (
    close_rate_basis_points BETWEEN 0 AND 10000),
  ADD CONSTRAINT businesses_retention_valid CHECK (
    recording_retention_days BETWEEN 1 AND 3650
    AND transcript_retention_days BETWEEN 1 AND 3650);

ALTER TABLE calls
  ADD CONSTRAINT calls_duration_valid CHECK (
    duration_seconds >= 0 AND billable_seconds >= 0);

-- Format E.164 sur les colonnes téléphoniques les plus exposées.
ALTER TABLE phone_numbers
  ADD CONSTRAINT phone_numbers_e164_valid CHECK (e164 ~ '^\+[1-9][0-9]{6,14}$');
ALTER TABLE contacts
  ADD CONSTRAINT contacts_e164_valid CHECK (phone_e164 ~ '^\+[1-9][0-9]{6,14}$');

-- Aucun chevauchement de rendez-vous pour un même intervenant.
CREATE EXTENSION IF NOT EXISTS btree_gist;
ALTER TABLE appointments
  ADD CONSTRAINT appointments_no_overlap_per_staff
  EXCLUDE USING gist (
    staff_member_id WITH =,
    tstzrange(start_at, end_at) WITH &&
  ) WHERE (staff_member_id IS NOT NULL
           AND status IN ('PENDING_CONFIRMATION','CONFIRMED','RESCHEDULED'));
