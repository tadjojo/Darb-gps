-- Disposable PostgreSQL baseline for the Cloudflare RPC migration integration suite.
-- This is a test fixture, not a production migration or a copy of production data.
CREATE EXTENSION IF NOT EXISTS pgcrypto;
DO $$ BEGIN CREATE ROLE anon NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE authenticated NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE service_role NOLOGIN BYPASSRLS; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE SCHEMA IF NOT EXISTS auth;
CREATE SCHEMA IF NOT EXISTS private;
CREATE TABLE auth.users (id uuid PRIMARY KEY, email text);
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;

CREATE TABLE public.organizations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL,
 created_by uuid REFERENCES auth.users(id), created_at timestamptz NOT NULL DEFAULT now(),
 status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','archived'))
);
CREATE TABLE public.organization_members (
 organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 role text NOT NULL DEFAULT 'member' CHECK (role IN ('owner','admin','member','org_admin','fleet_supervisor')),
 created_at timestamptz NOT NULL DEFAULT now(),
 status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked','pending')),
 PRIMARY KEY (organization_id,user_id)
);
CREATE INDEX idx_organization_members_user_id ON public.organization_members(user_id);
CREATE TABLE public.vehicles (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
 display_name text NOT NULL, registration_number text, driver_name text, device_id text,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive','maintenance','archived')),
 UNIQUE (organization_id,registration_number)
);
CREATE INDEX idx_vehicles_organization ON public.vehicles(organization_id);
CREATE TABLE public.vehicle_members (
 vehicle_id uuid NOT NULL REFERENCES public.vehicles(id) ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 role text NOT NULL CHECK (role IN ('owner','manager','driver','viewer')),
 status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked')),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(vehicle_id,user_id)
);
CREATE INDEX idx_vehicle_members_user_id ON public.vehicle_members(user_id);
CREATE INDEX idx_vehicle_members_vehicle_status ON public.vehicle_members(vehicle_id,status);
CREATE TABLE public.vehicle_locations (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 vehicle_id uuid NOT NULL REFERENCES public.vehicles(id) ON DELETE CASCADE,
 latitude double precision NOT NULL CHECK(latitude BETWEEN -90 AND 90),
 longitude double precision NOT NULL CHECK(longitude BETWEEN -180 AND 180),
 speed_kmh double precision NOT NULL DEFAULT 0, heading double precision,
 recorded_at timestamptz NOT NULL DEFAULT now(), received_at timestamptz NOT NULL DEFAULT now(),
 event_id uuid, source text NOT NULL DEFAULT 'api'
);
CREATE INDEX idx_locations_vehicle_time ON public.vehicle_locations(vehicle_id,recorded_at DESC);
CREATE INDEX vehicle_locations_vehicle_recorded_idx ON public.vehicle_locations(vehicle_id,recorded_at DESC,id DESC);
CREATE UNIQUE INDEX vehicle_locations_vehicle_event_uidx ON public.vehicle_locations(vehicle_id,event_id) WHERE event_id IS NOT NULL;

CREATE TABLE private.darb_tracking_devices (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), vehicle_id uuid NOT NULL REFERENCES public.vehicles(id) ON DELETE CASCADE,
 created_by uuid NOT NULL REFERENCES auth.users(id), label text,
 credential_hash text NOT NULL UNIQUE CHECK(length(credential_hash)=64),
 status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','revoked')),
 last_seen_at timestamptz, last_protocol text, created_at timestamptz NOT NULL DEFAULT now(),
 protocol text NOT NULL DEFAULT 'json' CHECK(protocol IN ('json','gt06','nmea')),
 imei text CHECK(imei IS NULL OR imei ~ '^[0-9]{8,20}$'), model text,
 timezone_offset_minutes integer CHECK(timezone_offset_minutes IS NULL OR timezone_offset_minutes BETWEEN -840 AND 840),
 protocol_config jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE TABLE private.darb_mobile_devices (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), vehicle_id uuid NOT NULL REFERENCES public.vehicles(id) ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','revoked')),
 enrolled_at timestamptz NOT NULL DEFAULT now(), last_seen_at timestamptz,
 UNIQUE(vehicle_id,user_id)
);
CREATE TABLE private.darb_alert_rules (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
 vehicle_id uuid NOT NULL REFERENCES public.vehicles(id) ON DELETE CASCADE,
 rule_type text NOT NULL CHECK(rule_type IN ('speed_limit','geofence')),
 name text NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 120),
 config jsonb NOT NULL DEFAULT '{}'::jsonb, enabled boolean NOT NULL DEFAULT true,
 created_by uuid NOT NULL REFERENCES auth.users(id),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK(CASE WHEN rule_type='speed_limit' THEN jsonb_typeof(config->'limitKmh')='number' AND (config->>'limitKmh')::numeric BETWEEN 1 AND 300
 WHEN rule_type='geofence' THEN jsonb_typeof(config->'latitude')='number' AND jsonb_typeof(config->'longitude')='number'
 AND jsonb_typeof(config->'radiusMeters')='number' AND (config->>'latitude')::numeric BETWEEN -90 AND 90
 AND (config->>'longitude')::numeric BETWEEN -180 AND 180 AND (config->>'radiusMeters')::numeric BETWEEN 25 AND 100000 ELSE false END)
);
CREATE TABLE private.darb_alerts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
 vehicle_id uuid NOT NULL REFERENCES public.vehicles(id) ON DELETE CASCADE,
 rule_id uuid REFERENCES private.darb_alert_rules(id) ON DELETE SET NULL,
 alert_type text NOT NULL CHECK(alert_type IN ('speed_limit','geofence_enter','geofence_exit','device_offline','tamper')),
 severity text NOT NULL DEFAULT 'warning' CHECK(severity IN ('info','warning','critical')),
 title text NOT NULL, message text NOT NULL, details jsonb NOT NULL DEFAULT '{}'::jsonb,
 event_key text NOT NULL UNIQUE,
 status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','acknowledged','resolved')),
 occurred_at timestamptz NOT NULL DEFAULT now(), acknowledged_at timestamptz,
 acknowledged_by uuid REFERENCES auth.users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE OR REPLACE FUNCTION private.darb_is_org_member(_org_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.organization_members m WHERE m.organization_id=_org_id AND m.user_id=auth.uid() AND m.status='active')
$$;
CREATE OR REPLACE FUNCTION private.darb_has_org_role(_org_id uuid,_roles text[]) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.organization_members m WHERE m.organization_id=_org_id AND m.user_id=auth.uid() AND m.status='active' AND m.role=ANY(_roles))
$$;
GRANT USAGE ON SCHEMA public,private,auth TO anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon,authenticated,service_role;
