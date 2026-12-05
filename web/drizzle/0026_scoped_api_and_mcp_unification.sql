-- Better Auth stores its permission map as serialized JSON in a text column.
-- Preserve other resources/actions and retain the key hash, counters and owner.
WITH legacy AS (
  SELECT id, permissions::jsonb AS grants FROM api_keys WHERE permissions IS NOT NULL
), upgraded AS (
  SELECT id, (grants - 'transfer') || jsonb_build_object('models', (
    SELECT coalesce(jsonb_agg(DISTINCT action), '[]'::jsonb)
    FROM jsonb_array_elements(
      coalesce(grants->'models', '[]') || coalesce(grants->'transfer', '[]') ||
      CASE WHEN grants->'experiments' @> '["access"]' THEN '["access"]'::jsonb ELSE '[]'::jsonb END
    ) AS actions(action)
  )) AS grants
  FROM legacy WHERE grants ? 'transfer' OR grants->'experiments' @> '["access"]'
)
UPDATE api_keys SET permissions = upgraded.grants::text FROM upgraded WHERE api_keys.id = upgraded.id;
--> statement-breakpoint
-- Preserve historical resource records and their metadata. Link clients to
-- the unified resource and carry their previous audiences into their scopes.
INSERT INTO oauth_resources (id, identifier, name)
SELECT gen_random_uuid()::text, canonical, 'SeedBuddy MCP'
FROM (SELECT DISTINCT regexp_replace(identifier, '/api/(experiments|annotation)/mcp$', '/api/mcp') AS canonical
      FROM oauth_resources WHERE identifier ~ '/api/(experiments|annotation)/mcp$') old
ON CONFLICT (identifier) DO NOTHING;
--> statement-breakpoint
WITH capabilities AS (
  SELECT client_id, array_agg(DISTINCT capability) AS scopes
  FROM oauth_client_resources
  CROSS JOIN LATERAL unnest(CASE WHEN resource_id ~ '/api/experiments/mcp$'
    THEN ARRAY['experiments','models'] ELSE ARRAY['annotation'] END) capability
  WHERE resource_id ~ '/api/(experiments|annotation)/mcp$'
  GROUP BY client_id
)
UPDATE oauth_clients c SET scopes = ARRAY(SELECT DISTINCT unnest(coalesce(c.scopes, ARRAY['openid','profile','email','offline_access']) || capabilities.scopes))
FROM capabilities WHERE c.client_id = capabilities.client_id;
--> statement-breakpoint
INSERT INTO oauth_client_resources (id, client_id, resource_id, created_at)
SELECT gen_random_uuid()::text, client_id, canonical, now() FROM (
  SELECT DISTINCT client_id, regexp_replace(resource_id, '/api/(experiments|annotation)/mcp$', '/api/mcp') AS canonical
  FROM oauth_client_resources WHERE resource_id ~ '/api/(experiments|annotation)/mcp$'
) old ON CONFLICT (client_id, resource_id) DO NOTHING;
--> statement-breakpoint
DO $migration$
DECLARE grant_table text;
BEGIN
  FOREACH grant_table IN ARRAY ARRAY['oauth_consents','oauth_access_tokens','oauth_refresh_tokens']
  LOOP
    EXECUTE format($sql$
      UPDATE %I SET
        scopes = ARRAY(SELECT DISTINCT unnest(scopes ||
          CASE WHEN EXISTS (SELECT FROM unnest(resources) r WHERE r ~ '/api/experiments/mcp$') THEN ARRAY['experiments','models'] ELSE ARRAY[]::text[] END ||
          CASE WHEN EXISTS (SELECT FROM unnest(resources) r WHERE r ~ '/api/annotation/mcp$') THEN ARRAY['annotation'] ELSE ARRAY[]::text[] END)),
        resources = ARRAY(SELECT DISTINCT regexp_replace(r, '/api/(experiments|annotation)/mcp$', '/api/mcp') FROM unnest(resources) r)
      WHERE EXISTS (SELECT FROM unnest(resources) r WHERE r ~ '/api/(experiments|annotation)/mcp$')
    $sql$,grant_table);
  END LOOP;
END $migration$;
