import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const migrationsDir = path.resolve(process.cwd(), '../../supabase/migrations');
const migrationFiles = fs.readdirSync(migrationsDir).filter((name) => name.endsWith('.sql')).sort();
const sql = migrationFiles.map((name) => fs.readFileSync(path.join(migrationsDir, name), 'utf8')).join('\n');
const functionMatches = [...sql.matchAll(/CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+([a-z_][\w]*\.[a-z_][\w]*)\s*\(/gi)];

test('all staged SECURITY DEFINER functions pin search_path', () => {
  const definers = [];
  for (const match of functionMatches) {
    const end = sql.indexOf('$$;', match.index);
    if (end < 0) continue;
    const definition = sql.slice(match.index, end + 3);
    if (/SECURITY\s+DEFINER/i.test(definition)) definers.push({ name: match[1], definition });
  }
  assert.ok(definers.length > 0, 'expected SECURITY DEFINER functions in staged migrations');
  for (const fn of definers) assert.match(fn.definition, /SET\s+search_path\s*=/i, \`\${fn.name} must pin search_path\`);
});

test('all staged SECURITY DEFINER functions revoke default PUBLIC execution', () => {
  const names = new Set();
  for (const match of functionMatches) {
    const end = sql.indexOf('$$;', match.index);
    if (end < 0) continue;
    const definition = sql.slice(match.index, end + 3);
    if (/SECURITY\s+DEFINER/i.test(definition)) names.add(match[1].toLowerCase());
  }
  assert.ok(names.size > 0);
  for (const name of names) {
    const escaped = name.replace('.', '\\.');
    const revokePattern = new RegExp('REVOKE\\s+ALL\\s+ON\\s+FUNCTION\\s+' + escaped + '\\s*\\(', 'i');
    assert.match(sql, revokePattern, \`\${name} must revoke default PUBLIC execute\`);
  }
});

test('staged migration set contains the core Cloudflare RPC groups', () => {
  assert.ok(migrationFiles.length >= 10, 'migration directory unexpectedly incomplete');
  assert.match(sql, /darb_api_create_organization/i);
  assert.match(sql, /darb_api_ingest_gps_tracker/i);
  assert.match(sql, /darb_api_list_alerts/i);
});
