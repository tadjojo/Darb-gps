-- Runs after the staged migration set is applied to the disposable PostgreSQL service.
-- CI regression note: tracker service-role block uses valid dollar-quoted DO $ syntax.
-- Added tracker profile and service-role ingestion assertions to this disposable test.
\set ON_ERROR_STOP on
INSERT INTO auth.users(id,email) VALUES
 ('00000000-0000-4000-8000-000000000001','owner@example.test'),
 ('00000000-0000-4000-8000-000000000002','viewer@example.test'),
 ('00000000-0000-4000-8000-000000000003','outsider@example.test');

DO $$
DECLARE
  org jsonb; vehicle jsonb; device jsonb; result jsonb; first_event uuid := '10000000-0000-4000-8000-000000000001';
  second_event uuid := '10000000-0000-4000-8000-000000000002'; owner_id uuid := '00000000-0000-4000-8000-000000000001';
  viewer_id uuid := '00000000-0000-4000-8000-000000000002'; outsider_id uuid := '00000000-0000-4000-8000-000000000003'; vehicle_id uuid; mobile_id uuid; alerts jsonb; outsider_org jsonb;
BEGIN
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,false);
  org := public.darb_api_create_organization('Integration Test Fleet');
  IF org->>'id' IS NULL THEN RAISE EXCEPTION 'organization creation failed'; END IF;
  vehicle := public.darb_api_create_vehicle((org->>'id')::uuid,'Test Vehicle','TEST-001');
  vehicle_id := (vehicle->>'id')::uuid;
  IF vehicle_id IS NULL THEN RAISE EXCEPTION 'vehicle creation failed'; END IF;

  INSERT INTO public.organization_members(organization_id,user_id,role,status)
  VALUES((org->>'id')::uuid,viewer_id,'member','active');
  result := public.darb_api_add_vehicle_member(vehicle_id,viewer_id,'viewer');
  IF result->>'status' <> 'active' THEN RAISE EXCEPTION 'viewer membership failed'; END IF;

  result := public.darb_api_create_alert_rule(vehicle_id,'speed_limit','Speed limit',jsonb_build_object('limitKmh',50),true);
  IF result->>'id' IS NULL THEN RAISE EXCEPTION 'alert rule creation failed'; END IF;

  result := public.darb_api_enroll_mobile_device(vehicle_id);
  mobile_id := (result->'device'->>'id')::uuid;
  IF mobile_id IS NULL THEN RAISE EXCEPTION 'mobile enrollment failed'; END IF;

  result := public.darb_api_ingest_mobile_location(vehicle_id,31.95,35.91,10,NULL,now()-interval '2 minutes',first_event,mobile_id,8);
  IF coalesce((result->>'accepted')::boolean,false) IS NOT TRUE THEN RAISE EXCEPTION 'first mobile point rejected'; END IF;
  result := public.darb_api_ingest_mobile_location(vehicle_id,31.96,35.92,70,NULL,now()-interval '1 minute',second_event,mobile_id,8);
  IF coalesce((result->>'accepted')::boolean,false) IS NOT TRUE THEN RAISE EXCEPTION 'second mobile point rejected'; END IF;
  result := public.darb_api_ingest_mobile_location(vehicle_id,31.96,35.92,70,NULL,now()-interval '1 minute',second_event,mobile_id,8);
  IF coalesce((result->>'duplicate')::boolean,false) IS NOT TRUE THEN RAISE EXCEPTION 'idempotent duplicate was not detected'; END IF;

  alerts := public.darb_api_list_alerts('open',vehicle_id,20);
  IF jsonb_array_length(alerts) < 1 THEN RAISE EXCEPTION 'speed-limit alert was not generated'; END IF;
  result := public.darb_api_list_organizations();
  IF jsonb_array_length(result) <> 1 THEN RAISE EXCEPTION 'organization list did not return caller organization'; END IF;

  -- Create a second tenant, then verify the first tenant cannot enumerate it.
  PERFORM set_config('request.jwt.claim.sub',outsider_id::text,false);
  outsider_org := public.darb_api_create_organization('Outsider Tenant');
  IF outsider_org->>'id' IS NULL THEN RAISE EXCEPTION 'outsider organization creation failed'; END IF;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,false);
  result := public.darb_api_list_organizations();
  IF jsonb_array_length(result) <> 1 THEN RAISE EXCEPTION 'cross-tenant organization leakage detected'; END IF;
  BEGIN
    PERFORM public.darb_api_list_vehicles((outsider_org->>'id')::uuid);
    RAISE EXCEPTION 'owner unexpectedly listed outsider tenant vehicles';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  PERFORM set_config('request.jwt.claim.sub',viewer_id::text,false);
  result := public.darb_api_list_organizations();
  IF jsonb_array_length(result) <> 1 THEN RAISE EXCEPTION 'viewer should see only their member organization'; END IF;
  result := public.darb_api_list_vehicles((org->>'id')::uuid);
  IF jsonb_array_length(result) <> 1 THEN RAISE EXCEPTION 'viewer should list their assigned vehicle'; END IF;
  PERFORM set_config('request.jwt.claim.sub',outsider_id::text,false);
  BEGIN
    PERFORM public.darb_api_list_vehicles((org->>'id')::uuid);
    RAISE EXCEPTION 'outsider unexpectedly listed tenant vehicle';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.darb_api_ingest_mobile_location(vehicle_id,31.97,35.93,5,NULL,now(),gen_random_uuid(),NULL,5);
    RAISE EXCEPTION 'viewer unexpectedly ingested a location';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  IF has_function_privilege('anon','public.darb_api_create_organization(text)','EXECUTE') THEN
    RAISE EXCEPTION 'anon must not execute authenticated organization RPC';
  END IF;
  IF NOT has_function_privilege('authenticated','public.darb_api_create_organization(text)','EXECUTE') THEN
    RAISE EXCEPTION 'authenticated role must execute organization RPC';
  END IF;
END $$;

-- Service-role-only tracker ingestion: provisioning is authenticated; ingest is server-only.
DO $$
DECLARE owner_id uuid := '00000000-0000-4000-8000-000000000001'; org_id uuid; vehicle_id uuid; tracker jsonb; result jsonb; hash text := repeat('a',64);
BEGIN
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,false);
  SELECT id INTO org_id FROM public.organizations WHERE created_by=owner_id ORDER BY created_at DESC LIMIT 1;
  SELECT id INTO vehicle_id FROM public.vehicles WHERE organization_id=org_id ORDER BY created_at DESC LIMIT 1;
  tracker := public.darb_api_enroll_gps_tracker(vehicle_id,'Bench tracker','json',NULL,'Test unit',NULL,hash);
  IF tracker->>'id' IS NULL THEN RAISE EXCEPTION 'tracker provisioning failed'; END IF;
  IF has_function_privilege('authenticated','public.darb_api_ingest_gps_tracker(text,text,double precision,double precision,double precision,double precision,timestamptz,uuid,boolean)','EXECUTE') THEN
    RAISE EXCEPTION 'authenticated role must not execute hardware ingestion RPC';
  END IF;
  IF NOT has_function_privilege('service_role','public.darb_api_ingest_gps_tracker(text,text,double precision,double precision,double precision,double precision,timestamptz,uuid,boolean)','EXECUTE') THEN
    RAISE EXCEPTION 'service_role must execute hardware ingestion RPC';
  END IF;
END $$;

-- Exercise the server-only tracker credential path under the actual service_role.
SET ROLE service_role;
DO $$
DECLARE profile jsonb; ingested jsonb; credential text := repeat('a',64);
BEGIN
  profile := public.darb_api_get_gps_tracker_profile(credential);
  IF profile->>'protocol' <> 'json' THEN RAISE EXCEPTION 'tracker profile lookup failed'; END IF;
  ingested := public.darb_api_ingest_gps_tracker(credential,'json',31.955,35.915,18,NULL,now(),gen_random_uuid(),false);
  IF coalesce((ingested->>'accepted')::boolean,false) IS NOT TRUE THEN
    RAISE EXCEPTION 'service-role tracker ingestion failed';
  END IF;
END $$;
RESET ROLE;

SELECT 'DARB GPS PostgreSQL integration assertions passed' AS result;
