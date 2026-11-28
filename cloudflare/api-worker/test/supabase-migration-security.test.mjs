import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const migrationsDir = path.resolve(process.cwd(), '../../supabase/migrations');
const migrationFiles = fs.readdirSync(migrationsDir)
  .filter((name) => name.endsWith('.sql'))
  .sort();
const sql = migrationFiles
  .map((name) => fs.readFileSync(path.join(migrationsDir, name), 'utf8'))
  .join('\n');

test('all staged SECURITY DEFINER functions pin search_path', () => {
  const definitions = [...sql.matchAll(
    /CREATE\\s+(?:OR\\s+REPLACE\\s+)?FUNCTION\\s+([a-z_][\\w]*\\.[a-z_][\\w]*)\\s*\\([\\s\\S]*?\\)\\s*RETURNS[\\s\\S]*?\\$\\$[\\s\\S]*?\\$\\$\\s*;/gi,
  )];
  const definerFunctions = definitions.filter((match) => /SECURITY\\s+DEFINER/i.test(match[0]));
  assert.ok(definerFunctions.length > 0, 'expected to inspect SECURITY DEFINER functions');
  for (const fn of definerFunctions) {
    assert.match(fn[0], /SET\\s+search_path\\s*=/i, `${fn[1]} must pin search_path`);
  }
});

test('every staged SECURITY DEFINER function has explicit PUBLIC execute revocation', () => {
  const definitions = [...sql.matchAll(
    /CREATE\\s+(?:OR\\s+REPLACE\\s+)?FUNCTION\\s+([a-z_][\\w]*\\.[a-z_][\\w]*)\\s*\\(/gi,
  )];
  const definerNames = new Set();
  for (const match of definitions) {
    const tail = sql.slice(match.index, match.index + 12000);
    const functionBody = tail.slice(0, tail.indexOf('$$;') >= 0 ? tail.indexOf('$$;') + 3 : 12000);
    if (/SECURITY\\s+DEFINER/i.test(functionBody)) definerNames.add(match[1].toLowerCase());
  }
  assert.ok(definerNames.size > 0);
  for (const name of definerNames) {
    const escaped = name.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\$&');
    const revoke = new RegExp(`REVOKE\\\\s+ALL\\\\s+ON\\\\s+FUNCTION\\\\s+${escaped}\\\\s*\\\\(`, 'i');
    assert.match(sql, revoke, `${name} must revoke default PUBLIC execute`);
  }
});

test('migration set is present and includes the Cloudflare RPC layer', () => {
  assert.ok(migrationFiles.length >= 10, 'migration directory unexpectedly incomplete');
  assert.match(sql, /darb_api_create_organization/i);
  assert.match(sql, /darb_api_ingest_gps_tracker/i);
  assert.match(sql, /darb_api_list_alerts/i);
});
