/*
 * IP bucket retention: supabase/ops/ip_hash_cleanup.sql and its install guards, registered by run.mjs.
 * Each check installs it in its own disposable database, so no other fixture is eligible for cleanup.
 * supabase/ops/schedule_ip_hash_cleanup.sql is only checked for refusing without pg_cron; schedules need a real server.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const opsFile = fileURLToPath(new URL('../../ops/ip_hash_cleanup.sql', import.meta.url));
const scheduleFile = fileURLToPath(new URL('../../ops/schedule_ip_hash_cleanup.sql', import.meta.url));
const call = 'select depot_cleared, city_cleared from gd_maintenance.expire_ip_hashes();';
const stores = ['public.runs', 'public.contest_runs'];
const roles = ['anon', 'authenticated', 'service_role'];
const testRole = () => `bi_r_${randomUUID().slice(0, 8)}`; // Roles are cluster-wide, so never reuse a name.

// Each guard's own message on the ERROR line, so an unrelated failure never counts as a refusal.
const untrustedTarget = /ERROR:.*clean postgres-owned target/;
const notPostgres = /ERROR:.*run this script as the postgres role/;
const noColumns = /ERROR:.*apply 20261212000000_ip_rate_limit\.sql and 20261212040211_contest_boards\.sql first/;
const noCron = /ERROR:.*pg_cron is not enabled/;
function refused(promise, message, label) {
  assert.ok(message instanceof RegExp, 'refused() needs the expected guard message');
  return assert.rejects(promise, (error) => {
    assert.equal(error.code, 3, error.message);
    assert.match(error.stderr, message);
    return true;
  }, label);
}

// One row per spec in the given store. `age` and `ip` are SQL expressions; now() is the caller's transaction time.
function insert(table, specs) {
  const city = table === 'public.contest_runs';
  const literal = (s) => s === null ? 'NULL' : `'${String(s).replaceAll("'", "''")}'`;
  const values = specs.map(({ name, age, ip = name, player = name }) => `(${city ? "'clean-city', 'daily', " : ''}`
    + `'2031-03-01', 3, 4294967295, ${literal(name)}, ${literal(player)}, ${literal(ip)}, `
    + `'[{"tick": 0}]', 50, 2, '{"l": 1}', '{"s": 1}', '{fixture}', now() - interval '${age}')`);
  return `insert into ${table} (${city ? 'world_id, scenario, ' : ''}shift_date, sim_version, seed, nickname, player_hash,
    ip_hash, memos, profit, robot_credits, ledger, stats, loopholes, created_at) values ${values.join(',\n')};`;
}

export function retentionChecks({ check, denied, database, apply, getCluster }) {
  async function install() {
    const db = await database();
    await apply(db);
    await getCluster().migrate(db, opsFile); // As postgres, the owner, in one transaction.
    const query = (sql, checkpoint) => getCluster().query(db, sql, checkpoint);
    const lines = async (sql) => (await query(sql)).trim().split('\n').filter(Boolean);
    const cleanup = async () => (await lines(call))[0];
    // Row count and digest of every column except ip_hash, per store (digests keep large seeds within psql's buffer).
    const preserved = () => query(stores.map((t) =>
      `select '${t}', count(*), md5(string_agg((to_jsonb(r) - 'ip_hash')::text, E'\\n' order by id)) from ${t} r;`).join('\n'));
    // name=ip_hash for every row of one store.
    const buckets = (t) => lines(`select nickname || '=' || coalesce(ip_hash, 'NULL') from ${t} order by nickname;`);
    return { db, query, lines, cleanup, preserved, buckets };
  }

  check('P1 cleanup is an owner-only SECURITY INVOKER function and needs no pg_cron', async () => {
    const { query, lines, cleanup } = await install();
    const fn = "'gd_maintenance.expire_ip_hashes()'::regprocedure";
    assert.deepEqual(await lines(`select pg_get_userbyid(proowner), prosecdef, pg_get_function_result(oid)
      from pg_proc where oid = ${fn};`), ['postgres|f|TABLE(depot_cleared bigint, city_cleared bigint)']);
    // Grantees other than the owner, including PUBLIC, from the effective (possibly default) function ACL.
    assert.deepEqual(await lines(`select coalesce(g.rolname, 'PUBLIC') from pg_proc p
      cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
      left join pg_roles g on g.oid = a.grantee where p.oid = ${fn} and a.grantee <> p.proowner;`), []);
    for (const role of roles) {
      assert.deepEqual(await lines(`select has_function_privilege('${role}', ${fn}, 'EXECUTE'),
        has_schema_privilege('${role}', 'gd_maintenance', 'USAGE'),
        has_schema_privilege('${role}', 'gd_maintenance', 'CREATE');`), ['f|f|f'], role);
    }
    // Seed an eligible row: a refused call must leave it alone.
    await query(insert('public.runs', [{ name: 'P1', age: '2 hours' }]));
    for (const role of roles) await denied(query(`set role ${role};\n${call}`), '42501');
    assert.deepEqual(await lines('select ip_hash from public.runs;'), ['P1']);
    assert.deepEqual(await lines("select count(*) from pg_extension where extname = 'pg_cron';"), ['0']);
    assert.equal(await cleanup(), '1|0');
  });

  check('P2 only hashes strictly older than one hour are nulled, in both stores; nothing else changes; retries are no-ops', async () => {
    const { query, lines, cleanup, preserved, buckets } = await install();
    const depot = [
      { name: 'exact', age: '1 hour' }, // Not older than one hour: kept.
      { name: 'past', age: '1 hour 0.000001 seconds' },
      { name: 'under', age: '59 minutes 59.999999 seconds' },
      { name: 'new', age: '0 seconds' },
      { name: 'future', age: '-1 day' },
      { name: 'blank', age: '30 days', ip: null },
    ];
    // Different eligible counts per store, so swapped result columns cannot pass.
    const city = [...depot, { name: 'ancient', age: '365 days' }];
    const expected = (specs) => specs.map(({ name, ip = name }) =>
      `${name}=${['past', 'ancient'].includes(name) ? 'NULL' : ip ?? 'NULL'}`).sort();
    // One transaction: now() is identical for the inserts and the function, so the boundary is exact.
    const [first] = await lines(`begin;\n${insert(stores[0], depot)}\n${insert(stores[1], city)}\n${call}\ncommit;`);
    assert.equal(first, '1|2');
    assert.deepEqual((await buckets(stores[0])).sort(), expected(depot));
    assert.deepEqual((await buckets(stores[1])).sort(), expected(city));

    // Rows are compared in a second transaction, after making two more rows eligible.
    await query(`${insert(stores[0], [{ name: 'later', age: '2 hours' }])}\n${insert(stores[1], [{ name: 'later', age: '2 hours' }])}`);
    const before = await preserved();
    // 'exact' and 'under' have aged past one hour by now, in addition to 'later'.
    const untouched = () => query(stores.map((t) => `select nickname, xmin, ip_hash from ${t}
      where nickname in ('new', 'future', 'blank', 'past') order by nickname;`).join('\n'));
    const versions = await untouched();
    assert.equal(await cleanup(), '3|3');
    assert.equal(await preserved(), before);
    assert.equal(await untouched(), versions, 'young, already NULL and already cleared rows must not be rewritten');
    const state = await query(stores.map((t) => `select id, xmin, ip_hash from ${t} order by id;`).join('\n'));
    for (let i = 0; i < 2; i++) assert.equal(await cleanup(), '0|0');
    assert.equal(await query(stores.map((t) => `select id, xmin, ip_hash from ${t} order by id;`).join('\n')), state);
  });

  check('P3 cleanup leaves v2 and v3 rate gates, refusals and boards unchanged', async () => {
    const { query, lines, cleanup } = await install();
    const rows = (prefix) => [
      // Old filings on the same network bucket and player: eligible, and outside the ten-minute window.
      { name: `${prefix}-old`, age: '2 hours', ip: 'net', player: 'p' },
      { name: `${prefix}-hour`, age: '1 hour 1 second', ip: 'net', player: 'p' },
      // Outside the rate window but still inside retention.
      { name: `${prefix}-mid`, age: '30 minutes', ip: 'net', player: 'p' },
      // Inside the rate window.
      { name: `${prefix}-now`, age: '1 minute', ip: 'net', player: 'p' },
      { name: `${prefix}-late`, age: '9 minutes', ip: 'net', player: 'p' },
    ];
    await query(`${insert(stores[0], rows('d'))}\n${insert(stores[1], rows('c'))}`);
    const gates = () => lines(`set role service_role;
      select * from public.run_gate_v2('fresh', 'p', 'net');
      select * from public.run_gate_v3('fresh', 'p', 'net');
      select * from public.run_gate_v3('D-NOW', 'other', 'net');
      select * from public.board_rows('2031-03-01', 3, 'top');
      select * from public.contest_board_rows('clean-city', 'daily', '2031-03-01', 3, 'top');`);
    const before = await gates();
    assert.deepEqual(before.slice(0, 3), ['|2|2', '|4|4', 'p|0|4']);
    assert.equal(await cleanup(), '2|2');
    assert.deepEqual(await gates(), before);
    // The IP limit alone still refuses a new player on that network, through both writers.
    const run = { shift_date: '2031-03-01', sim_version: 3, seed: 1, nickname: 'fresh', player_hash: 'fresh', ip_hash: 'net',
      memos: [], profit: 1, robot_credits: 0, ledger: {}, stats: {}, loopholes: [] };
    for (const [fn, extra, limit] of [['file_run_v2', {}, 2], ['file_run_v3', { world_id: 'clean-city', scenario: 'daily' }, 4]]) {
      await denied(query(`set role service_role;
        select public.${fn}('${JSON.stringify({ ...run, ...extra })}'::jsonb, 100, ${limit});`), 'PT429');
    }
  });

  check('P4 each call clears at most 5000 rows per store, oldest first', async () => {
    const { query, lines, cleanup, preserved } = await install();
    // g = 1 is newest. Insert order and ip_hash order both run newest to oldest, against the required order.
    await query(`insert into public.runs (shift_date, sim_version, seed, nickname, ip_hash, memos, profit, robot_credits, ledger, stats)
        select '2031-03-01', 3, 1, 'n' || g, lpad(g::text, 6, '0'), '[]', 1, 0, '{}', '{}' from generate_series(1, 5002) g;
      update public.runs set created_at = now() - interval '2 hours' - substr(nickname, 2)::int * interval '1 second';
      insert into public.contest_runs (world_id, scenario, shift_date, sim_version, seed, nickname, ip_hash, memos, profit,
          robot_credits, ledger, stats, created_at)
        select 'clean-city', 'daily', '2031-03-01', 3, 1, 'n' || g, lpad(g::text, 6, '0'), '[]', 1, 0, '{}', '{}',
          now() - interval '2 hours' - g * interval '1 second' from generate_series(1, 5003) g;`);
    const before = await preserved();
    const remaining = (t) => lines(`select nickname from ${t} where ip_hash is not null order by created_at desc;`);
    assert.equal(await cleanup(), '5000|5000');
    assert.deepEqual(await remaining(stores[0]), ['n1', 'n2']);
    assert.deepEqual(await remaining(stores[1]), ['n1', 'n2', 'n3']);
    assert.equal(await cleanup(), '2|3');
    assert.equal(await cleanup(), '0|0');
    assert.equal(await preserved(), before);
  });

  check('P5 locked rows are skipped without waiting and cleared by a later call', async () => {
    const { query, lines, cleanup, buckets } = await install();
    const specs = [{ name: 'held', age: '3 hours' }, { name: 'free', age: '2 hours' }];
    await query(`${insert(stores[0], specs)}\n${insert(stores[1], specs)}`);
    await query('commit;\n', {
      sql: `begin;\n${stores.map((t) => `select id from ${t} where nickname = 'held' for update;`).join('\n')}`,
      async wait() {
        // A waiting implementation fails here with 55P03 instead of hanging.
        assert.deepEqual(await lines(`set lock_timeout = '3s';\n${call}`), ['1|1']);
        for (const t of stores) assert.deepEqual(await buckets(t), ['free=NULL', 'held=held']);
      },
    });
    assert.equal(await cleanup(), '1|1');
    for (const t of stores) assert.deepEqual(await buckets(t), ['free=NULL', 'held=NULL']);
  });

  // Everything the install script could create or re-own.
  const installed = `select 'schema', pg_get_userbyid(nspowner), nspacl from pg_namespace where nspname = 'gd_maintenance';
    select 'function', p.oid::regprocedure, pg_get_userbyid(p.proowner), p.proacl, md5(pg_get_functiondef(p.oid))
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'gd_maintenance' order by 2;`;

  check('P6 rerun is safe; a re-install refuses another role\'s grants and leaves them as found', async () => {
    const { db, query, cleanup } = await install();
    const rerun = () => getCluster().migrate(db, opsFile);
    const clean = await query(installed);
    await rerun();
    assert.equal(await query(installed), clean);
    const role = testRole();
    await query(`create role ${role} nologin;`);
    for (const grant of ['create on schema gd_maintenance', 'usage on schema gd_maintenance',
      'execute on function gd_maintenance.expire_ip_hashes()']) {
      await query(`grant ${grant} to ${role};`);
      const found = await query(installed);
      assert.notEqual(found, clean, grant);
      await refused(rerun(), untrustedTarget, `re-install accepted: grant ${grant}`);
      assert.equal(await query(installed), found, grant);
      await query(`revoke ${grant} from ${role};`);
      await rerun(); // Control: only that grant caused the refusal.
    }
    assert.equal(await cleanup(), '0|0');
  });

  check('P7 refused installs leave nothing behind: untrusted schema owner, non-postgres installer, missing column, no pg_cron', async () => {
    const fresh = async () => {
      const db = await database();
      await apply(db);
      return db;
    };
    const run = (db, sql) => getCluster().query(db, sql);
    const absent = async (db) => assert.equal(await run(db, installed), '');

    const owned = await fresh(), owner = testRole();
    await run(owned, `create role ${owner} nologin; create schema gd_maintenance authorization ${owner};`);
    const found = await run(owned, installed);
    await refused(getCluster().migrate(owned, opsFile), untrustedTarget, 'untrusted schema owner accepted');
    assert.equal(await run(owned, installed), found);

    // A superuser lacks no privilege, so only the script's own check can refuse it. All of this is rolled back:
    // by the final statement if the script succeeds, by the closing connection if it fails.
    const db = await fresh(), admin = testRole(), script = readFileSync(opsFile, 'utf8');
    assert.doesNotMatch(script, /^\s*(begin|commit|rollback)\s*;/im, 'script must not end the surrounding transaction');
    const as = (setRole) => `begin;\ncreate role ${admin} superuser;\n${setRole}\n${script}\nrollback;`;
    await run(db, as('')); // Control: the same batch installs as postgres.
    await refused(run(db, as(`set local role ${admin};`)), notPostgres, 'non-postgres installer accepted');
    await absent(db);
    assert.equal((await run(db, `select count(*) from pg_roles where rolname = '${admin}';`)).trim(), '0');

    for (const table of stores) {
      const partial = await fresh();
      await run(partial, `alter table ${table} drop column ip_hash;`);
      await refused(getCluster().migrate(partial, opsFile), noColumns, `installed without ${table}.ip_hash`);
      await absent(partial);
    }

    await getCluster().migrate(db, opsFile);
    const before = await run(db, installed);
    await refused(getCluster().migrate(db, scheduleFile), noCron);
    assert.equal(await run(db, installed), before);
    assert.equal((await run(db, `select count(*) from pg_extension where extname = 'pg_cron';
      select to_regnamespace('cron') is null;`)).replaceAll('\n', '|'), '0|t|');
  });
}
