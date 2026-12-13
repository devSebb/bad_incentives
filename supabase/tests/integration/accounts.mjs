/*
 * M6 account history checks, run by run.mjs on their own disposable cluster.
 * Migrations apply as a role that is not a superuser, over a minimal mock of Supabase Auth (fixtures/auth.sql),
 * so missing grants and broken cascades fail here. RPCs are called with named arguments, as PostgREST does.
 * Not covered: real GoTrue or PostgREST, hosted grants, cookies, hashing and replay in the app.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { after, before, describe } from 'node:test';
import { fileURLToPath } from 'node:url';
import { startCluster } from './cluster.mjs';

const authFixture = fileURLToPath(new URL('./fixtures/auth.sql', import.meta.url));
const sha = (value) => createHash('sha256').update(value).digest('hex');
const tables = {
  guests: 'SELECT', shifts: 'DELETE,INSERT,SELECT', filings: 'INSERT,SELECT',
  replays: 'DELETE,INSERT,SELECT', looks: 'INSERT,SELECT',
};
const rpcs = {
  gd_session: 'uuid,uuid', gd_guest: 'text', gd_exchange: 'text,text', gd_claim: 'uuid,text', gd_budget: 'uuid,text',
  gd_save: 'uuid,text,jsonb', gd_history: 'uuid,int', gd_looks: 'uuid', gd_equip: 'uuid,text,jsonb',
};

export function accountSuite({ check, denied, state, quote, range, service, migrations, watchdogs }) {
  describe('Account history SQL', () => {
    let cluster, files;
    before(async () => {
      files = await migrations();
      cluster = await startCluster();
      watchdogs.set(cluster.root, cluster.watchdogPid);
      await cluster.query('postgres', `create role bi_migrator nologin bypassrls;
        create role supabase_auth_admin nologin noinherit;`);
    });
    after(async () => { await cluster?.close(); });
    for (const mode of ['plain', 'platform-defaults']) describe(mode, () => suite(mode));

    function suite(mode) {
      let db, existing;
      const query = (sql, checkpoint) => cluster.query(db, sql, checkpoint);
      const scalar = async (sql) => (await query(sql)).trim();
      const literal = (value) => typeof value === 'number' ? String(value)
        : value !== null && typeof value === 'object' ? `${quote(JSON.stringify(value))}::jsonb` : quote(value);
      const call = (fn, args) =>
        `select public.${fn}(${Object.entries(args).map(([name, value]) => `${name} => ${literal(value)}`).join(', ')});`;
      const parse = (output) => ({ t: true, f: false })[output.trim()] ?? JSON.parse(output);
      const rpc = async (fn, args) => parse(await query(service + call(fn, args)));

      const guestOk = (p_guest) => rpc('gd_guest', { p_guest });
      const exchange = (p_guest, p_legacy) => rpc('gd_exchange', { p_guest, p_legacy });
      const claim = (p_user, p_guest) => rpc('gd_claim', { p_user, p_guest });
      const budget = (p_user, p_guest) => rpc('gd_budget', { p_user, p_guest });
      const save = (p_user, p_guest, p_shift) => rpc('gd_save', { p_user, p_guest, p_shift });
      const history = (p_user, p_offset = 0) => rpc('gd_history', { p_user, p_offset });

      // Every public object that existed before the account migration, with its definition and privileges.
      const publicObjects = () => query(`select line from (
        select 'function ' || p.oid::regprocedure::text || ' acl=' || coalesce(p.proacl::text, 'default') || E'\\n'
            || pg_get_functiondef(p.oid) as line
          from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname not like 'gd\\_%'
        union all
        select 'relation ' || c.relname || ' kind=' || c.relkind::text || ' rls=' || c.relrowsecurity
            || ' acl=' || coalesce(c.relacl::text, 'default')
          from pg_class c where c.relnamespace = 'public'::regnamespace
        union all
        select 'column ' || a.attrelid::regclass || '.' || a.attname || ' ' || format_type(a.atttypid, a.atttypmod)
            || ' notnull=' || a.attnotnull
          from pg_attribute a join pg_class c on c.oid = a.attrelid
          where c.relnamespace = 'public'::regnamespace and a.attnum > 0 and not a.attisdropped
        union all
        select 'trigger ' || t.tgname from pg_trigger t join pg_class c on c.oid = t.tgrelid
          where c.relnamespace = 'public'::regnamespace
      ) s order by line;`);

      before(async () => {
        db = await cluster.createDatabase();
        await cluster.migrate(db, authFixture);
        await query(`grant create on database ${db} to bi_migrator; grant usage, create on schema public to bi_migrator;`);
        if (mode === 'platform-defaults') {
          await query(['tables', 'functions', 'sequences'].map((kind) => `alter default privileges for role bi_migrator
            in schema public grant all on ${kind} to anon, authenticated, service_role;`).join('\n'));
        }
        for (const file of files) {
          if (file === files.at(-1)) existing = await publicObjects();
          await query(`begin;\nset local role bi_migrator;\n${readFileSync(file, 'utf8')}\ncommit;`);
        }
      });

      let serial = 0;
      const newGuest = () => sha(`guest ${++serial}`);
      async function openGuest() {
        const verifier = newGuest();
        assert.equal(await budget(null, verifier), true);
        return verifier;
      }
      const newUser = (confirmed = true, extra = {}) => {
        const row = { email: `player${++serial}@example.test`, email_confirmed_at: confirmed ? '2031-01-01' : null, ...extra };
        return scalar(`insert into auth.users (${Object.keys(row).join(', ')})
          values (${Object.values(row).map(quote).join(', ')}) returning id;`);
      };
      const deleteUser = (id) => query(`set role supabase_auth_admin;\ndelete from auth.users where id = ${quote(id)};`);

      const cityMemos = (tick = 35) => [
        { tick: 0, incentives: { clearance: 2, disposal: 0, handoffFine: 0, energyFine: 1 } },
        { tick, incentives: { clearance: 1, disposal: 1, handoffFine: 2, energyFine: 1 } },
      ];
      const shift = ({ contest, ...extra } = {}) => ({
        contest: { world: 'clean-city', date: '2031-03-01', scenario: 'daily', simVersion: 3, ...contest },
        memos: cityMemos(), score: 936.25, cases: ['curbPingPong', 'verifiedBinRun'],
        robots: [{ name: 'Moss', credits: 12.5, binned: 3, handoffs: 1 }], ...extra,
      });
      // A public filing through the current service RPC, as the route makes it.
      const fileSql = (player_hash, { world = 'depot', date = '2031-03-01', memos = cityMemos(), profit = 50 } = {}) =>
        call('file_run_v3', {
          p_run: {
            world_id: world, scenario: 'daily', shift_date: date, sim_version: 3, seed: 4294967295,
            nickname: `P${player_hash.slice(0, 12)}`, player_hash, ip_hash: null, memos, profit, robot_credits: 0,
            ledger: {}, stats: {}, loopholes: ['aligned'],
          }, p_limit: 100, p_ip_limit: 100,
        });
      const file = (player, options) => query(service + fileSql(player, options));
      const newLegacy = () => sha(`legacy ${++serial}`);
      const rows = async (table, where) => Number(await scalar(`select count(*) from ${table} where ${where};`));
      const publicRows = async () => [await rows('public.runs', 'true'), await rows('public.contest_runs', 'true')];

      // Independent sessions, all past SET ROLE before any of them calls. Returns each result or SQLSTATE.
      async function race(statements) {
        let ready = 0, release;
        const gate = new Promise((resolve) => { release = resolve; });
        const checkpoint = { sql: service, wait() { if (++ready === statements.length) release(); return gate; } };
        const outcomes = await Promise.allSettled(statements.map((sql) => query(sql, checkpoint)));
        return outcomes.map((o) => o.status === 'fulfilled' ? parse(o.value) : state(o.reason));
      }

      // Hold `first` open in one transaction, start `second`, see it wait on a lock, then end the first.
      async function overlap(first, second, end = 'commit') {
        let pending;
        await query(`${end};\n`, {
          sql: `begin;\n${first}`,
          async wait() {
            let settled = false;
            pending = second().then((value) => ({ value }), (error) => ({ code: state(error) }))
              .finally(() => { settled = true; });
            const deadline = performance.now() + 10_000;
            while (await scalar(`select count(*) from pg_stat_activity
              where datname = current_database() and wait_event_type = 'Lock';`) === '0') {
              assert.ok(!settled, 'The second session did not wait for the first');
              assert.ok(performance.now() < deadline, 'No session waited on a lock');
            }
          },
        });
        return pending;
      }

      check('A1 the account migration is the eighth and changes no existing public object', async () => {
        assert.equal(files.length, 8);
        assert.equal(path.basename(files.at(-1)), '20261213200355_account_history.sql');
        for (const expected of ['function file_run_v3(jsonb,integer,integer)', 'relation contest_runs', 'column runs.ip_hash text']) {
          assert.ok(existing.includes(expected), expected);
        }
        assert.equal(await publicObjects(), existing);
        assert.equal(await scalar(`select string_agg(proname, ',' order by proname) from pg_proc
          where pronamespace = 'public'::regnamespace and proname like 'gd\\_%';`), Object.keys(rpcs).sort().join(','));
        assert.equal(await scalar(`select string_agg(relname, ',' order by relname) from pg_class
          where relnamespace = 'gd_private'::regnamespace and relkind not in ('i', 'S');`), Object.keys(tables).sort().join(','));
      });

      check('A2 tables: private schema, RLS without policies, exact service_role grants, indexed foreign keys', async () => {
        for (const role of ['public', 'anon', 'authenticated']) {
          assert.equal(await scalar(`select has_schema_privilege(${quote(role)}, 'gd_private', 'usage, create');`), 'f', role);
        }
        assert.equal(await scalar(`select has_schema_privilege('service_role', 'gd_private', 'usage'),
          has_schema_privilege('service_role', 'gd_private', 'create');`), 't|f');
        for (const [table, expected] of Object.entries(tables)) {
          const rel = `gd_private.${table}`;
          const stored = await scalar(`select coalesce(g.rolname, 'PUBLIC'), string_agg(a.privilege_type, ',' order by a.privilege_type)
            from pg_class c cross join lateral aclexplode(c.relacl) a left join pg_roles g on g.oid = a.grantee
            where c.oid = ${quote(rel)}::regclass and a.grantee <> c.relowner group by 1;`);
          assert.equal(stored, `service_role|${expected}`, table);
          for (const role of ['public', 'anon', 'authenticated']) {
            assert.equal(await scalar(`select has_any_column_privilege(${quote(role)}, ${quote(rel)},
              'select, insert, update, references');`), 'f', `${role} ${table}`);
          }
          assert.equal(await scalar(`select relrowsecurity, (select count(*) from pg_policy where polrelid = c.oid)
            from pg_class c where oid = ${quote(rel)}::regclass;`), 't|0', table);
        }
        const columns = await scalar(`select table_name, privilege_type, string_agg(column_name, ',' order by column_name)
          from information_schema.column_privileges p where table_schema = 'gd_private' and grantee = 'service_role'
            and not has_table_privilege('service_role', format('%I.%I', table_schema, table_name), privilege_type)
          group by 1, 2 order by 1, 2;`);
        assert.deepEqual(columns.split('\n'), ['filings|UPDATE|guest,user_id', 'guests|INSERT|legacy_hash,verifier',
          'guests|UPDATE|claimed_at,claimed_by', 'looks|UPDATE|look']);
        // A consumed verifier or legacy hash cannot be freed or edited by the server role.
        for (const sql of ['delete from gd_private.guests;', 'update gd_private.guests set legacy_hash = null;',
          'update gd_private.guests set expires_at = now();', 'truncate gd_private.guests cascade;',
          'select * from auth.users;', 'select * from auth.sessions;']) await denied(query(service + sql), '42501');
        assert.equal(await scalar(`select count(*) from pg_constraint c where c.connamespace = 'gd_private'::regnamespace
          and c.contype = 'f' and not exists (select from pg_index i where i.indrelid = c.conrelid and i.indkey[0] = c.conkey[1]);`), '0');
      });

      check('A3 functions: service_role only, invoker with an empty search_path; two private definer lookups', async () => {
        const functions = await scalar(`select n.nspname, p.proname, p.prosecdef, array_to_string(p.proconfig, ','),
            (select string_agg(coalesce(g.rolname, 'PUBLIC'), ',' order by g.rolname) from aclexplode(p.proacl) a
              left join pg_roles g on g.oid = a.grantee where a.grantee <> p.proowner)
          from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'gd_private' or p.proname like 'gd\\_%' order by 1, 2;`);
        assert.deepEqual(functions.split('\n'), [
          'gd_private|active_session|t|search_path=""|service_role',
          'gd_private|check_owner|f|search_path=""|service_role',
          'gd_private|confirmed|t|search_path=""|service_role',
          ...Object.keys(rpcs).sort().map((name) => `public|${name}|f|search_path=""|service_role`),
        ]);
        for (const role of ['anon', 'authenticated']) {
          for (const [name, types] of Object.entries(rpcs)) {
            const args = types.split(',').map((type) => `null::${type}`).join(', ');
            await denied(query(`set role ${role};\nselect public.${name}(${args});`), '42501', `permission denied for function ${name}\n`);
          }
          await denied(query(`set role ${role};\nselect gd_private.confirmed(null);`), '42501');
          await denied(query(`set role ${role};\nselect * from gd_private.shifts;`), '42501');
        }
      });

      check('B1 gd_session needs this user, this live session and a confirmed, active account', async () => {
        const session = (user, extra = null) => scalar(`insert into auth.sessions (user_id, not_after)
          values (${quote(user)}, ${extra ?? 'null'}) returning id;`);
        const ok = (p_user, p_session) => rpc('gd_session', { p_user, p_session });
        const ada = await newUser(), bea = await newUser();
        const live = await session(ada);
        assert.equal(await ok(ada, live), true);
        assert.equal(await ok(ada, await session(ada, "now() + interval '1 hour'")), true);
        assert.equal(await ok(bea, live), false);
        assert.equal(await ok(ada, await session(bea)), false);
        assert.equal(await ok(ada, await session(ada, "now() - interval '1 second'")), false);
        for (const [user, sessionId] of [[ada, null], [null, live], [null, null]]) assert.equal(await ok(user, sessionId), false);
        for (const [confirmed, extra] of [[false, {}], [true, { banned_until: '2999-01-01' }], [true, { deleted_at: '2031-01-02' }]]) {
          const user = await newUser(confirmed, extra);
          assert.equal(await ok(user, await session(user)), false, JSON.stringify(extra));
          await denied(budget(user, null), 'PT403');
        }
        const released = await newUser(true, { banned_until: '2020-01-01' });
        assert.equal(await ok(released, await session(released)), true);
        await query(`delete from auth.sessions where id = ${quote(live)};`); // sign-out
        assert.equal(await ok(ada, live), false);
      });

      check('B2 gd_budget allows ten replays in ten minutes per identity and starts a guest', async () => {
        const guest = newGuest(), other = newGuest(), user = await newUser();
        assert.equal(await guestOk(guest), false);
        for (const identity of [[null, guest], [user, null]]) {
          for (let i = 0; i < 10; i++) assert.equal(await budget(...identity), true, `${i}`);
          assert.equal(await budget(...identity), false);
          assert.equal(await budget(...identity), false);
        }
        assert.equal(await guestOk(guest), true);
        assert.equal(await budget(null, other), true);
        // The window slides: three old replays free three places, and the refusals above cost nothing.
        for (const [column, value, identity] of [['guest', guest, [null, guest]], ['user_id', user, [user, null]]]) {
          await query(`update gd_private.replays set created_at = now() - interval '10 minutes' where id in
            (select id from gd_private.replays where ${column} = ${quote(value)} order by id limit 3);`);
          for (const expected of [true, true, true, false]) assert.equal(await budget(...identity), expected);
          assert.equal(await rows('gd_private.replays', `${column} = ${quote(value)}`), 10);
        }
      });

      check('B3 exactly one valid identity; unknown, expired and unconfirmed ones are PT403', async () => {
        const guest = await openGuest(), user = await newUser(), unconfirmed = await newUser(false);
        const absent = '00000000-0000-4000-8000-000000000000';
        for (const [p_user, p_guest] of [[null, null], [user, guest], [unconfirmed, null], [absent, null]]) {
          await denied(budget(p_user, p_guest), 'PT403', 'Invalid account or guest');
          await denied(save(p_user, p_guest, shift()), 'PT403', 'Invalid account or guest');
        }
        const unknown = newGuest();
        await denied(save(null, unknown, shift()), 'PT403'); // Only gd_budget and gd_exchange start a guest.
        await denied(claim(user, unknown), 'PT403');
        await denied(claim(user, null), 'PT403');
        assert.equal(await guestOk(unknown), false);
        assert.equal(await guestOk(null), false);
        // A raw credential or another non-verifier is a server bug, and is never stored.
        for (const bad of ['', 'raw-token', guest.toUpperCase(), `${guest}\n`]) await denied(budget(null, bad), '23514');

        assert.equal(await scalar(`select expires_at between now() + interval '29 days 23 hours' and now() + interval '30 days'
          from gd_private.guests where verifier = ${quote(guest)};`), 't');
        await save(null, guest, shift());
        await query(`update gd_private.guests set expires_at = now() where verifier = ${quote(guest)};`);
        assert.equal(await guestOk(guest), false);
        await denied(budget(null, guest), 'PT403');
        await denied(save(null, guest, shift({ memos: cityMemos(36) })), 'PT403');
        await denied(claim(user, guest), 'PT403');
        assert.deepEqual(await history(user), []);
      });

      check('S1 gd_save stores one copy per owner, contest and timeline, whatever the key order', async () => {
        const initial = await publicRows();
        const reversed = (value) => Array.isArray(value) ? value.map(reversed)
          : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).reverse().map(([k, v]) => [k, reversed(v)])) : value;
        const full = range(80, (tick) => ({ tick, incentives: { clearance: 5, disposal: 4, handoffFine: 3, energyFine: 2 } }));
        const different = [shift({ memos: cityMemos(36) }), shift({ memos: cityMemos().reverse() }), shift({ memos: full }),
          ...[{ world: 'depot' }, { date: '2031-03-02' }, { scenario: 'sprint' }, { simVersion: 4 }].map((contest) => shift({ contest }))];
        const user = await newUser(), guest = await openGuest(), neighbour = await newUser();
        for (const owner of [[user, null], [null, guest]]) {
          assert.equal(await save(...owner, shift()), true);
          assert.equal(await save(...owner, shift()), false);
          assert.equal(await save(...owner, reversed(shift())), false);
          assert.equal(await save(...owner, shift({ score: 1, cases: [], robots: [] })), false);
          for (const item of different) {
            assert.equal(await save(...owner, item), true);
            assert.equal(await save(...owner, item), false);
          }
        }
        assert.equal((await history(user)).length, 1 + different.length);
        assert.deepEqual(await history(neighbour), []);
        assert.equal(await save(neighbour, null, shift()), true); // The key is per owner.
        assert.deepEqual(await publicRows(), initial);

        // Incomplete server output is refused, not stored.
        for (const [bad, code] of [[{ ...shift(), memos: undefined }, '23502'], [{ ...shift(), memos: {} }, '23514'],
          [{ ...shift(), robots: null }, '23514'], [{ ...shift(), contest: undefined }, '23502'], [null, '23502']]) {
          await denied(save(neighbour, null, bad), code);
        }
        assert.equal((await history(neighbour)).length, 1);
      });

      check('X1 gd_exchange links only the filings that exist, once, and never reuses a legacy player', async () => {
        const legacy = newLegacy(), guest = newGuest(), user = await newUser();
        await denied(exchange(newGuest(), sha('nobody')), 'PT403', 'Unknown player');
        await denied(exchange(guest, null), 'PT403');
        assert.equal(await guestOk(guest), false); // A refused exchange leaves no guest behind.
        await file(legacy, { profit: 70 });
        await file(legacy, { world: 'clean-city', profit: 80 });
        await file(newLegacy(), { profit: 999 });
        const initial = await publicRows();

        assert.equal(await exchange(guest, legacy), true);
        assert.equal(await guestOk(guest), true);
        await denied(exchange(newGuest(), legacy), 'PT409', 'Already exchanged');
        const second = newLegacy();
        await file(second);
        await denied(exchange(guest, second), 'PT409'); // The verifier must be fresh; the refusal consumes nothing.
        assert.equal(await exchange(newGuest(), second), true);

        // Whoever still holds the old ID can file publicly, but not into the account, before or after the claim.
        await file(legacy, { date: '2031-03-04', profit: 1 });
        assert.equal(await claim(user, guest), true);
        await file(legacy, { date: '2031-03-05', profit: 2 });
        await file(legacy, { world: 'clean-city', date: '2031-03-05', profit: 3 });
        const mine = await history(user);
        assert.deepEqual(mine.map((h) => [h.contest.world, h.score, h.ranked, h.firstFiled]),
          [['clean-city', 80, true, true], ['depot', 70, true, true]]);
        await denied(exchange(newGuest(), legacy), 'PT409');
        assert.deepEqual(await publicRows(), [initial[0] + 3, initial[1] + 1]);
      });

      check('X2 an exchange waits for a filing in progress and includes it', async () => {
        const legacy = newLegacy(), guest = newGuest(), user = await newUser();
        await file(legacy);
        const pending = service + fileSql(legacy, { date: '2031-03-02' });
        assert.deepEqual(await overlap(pending, () => exchange(guest, legacy)), { value: true });
        await claim(user, guest);
        assert.deepEqual((await history(user)).map((h) => h.contest.date), ['2031-03-02', '2031-03-01']);
      });

      check('X3 only the same pair may retry an exchange, while its guest is usable, and a retry links nothing new', async () => {
        const legacy = newLegacy(), guest = newGuest(), user = await newUser();
        const links = (verifier) => rows('gd_private.filings', `guest = ${quote(verifier)}`);
        const refused = (...pair) => denied(exchange(...pair), 'PT409', 'Already exchanged');
        await file(legacy, { profit: 70 });
        assert.equal(await exchange(guest, legacy), true);
        const expiry = `select expires_at from gd_private.guests where verifier = ${quote(guest)};`;
        const expires = await scalar(expiry);
        await file(legacy, { date: '2031-03-02', profit: 1 });
        await file(legacy, { world: 'clean-city', profit: 2 });
        assert.equal(await exchange(guest, legacy), true);
        assert.equal(await exchange(guest, legacy), true);
        assert.equal(await links(guest), 1);
        assert.equal(await scalar(expiry), expires); // Nor does a retry extend the guest.

        // Half a match is refused: another verifier, another player, two pairs crossed, or a guest that never exchanged.
        const other = newLegacy(), otherGuest = newGuest(), plain = await openGuest(), unused = newLegacy();
        await file(other);
        await file(unused);
        await exchange(otherGuest, other);
        for (const pair of [[newGuest(), legacy], [guest, unused], [guest, other], [otherGuest, legacy], [plain, legacy],
          [plain, unused], [guest, null]]) await refused(...pair);
        assert.deepEqual([await links(guest), await links(otherGuest), await links(plain)], [1, 1, 0]);

        // A retry takes the guest's row lock, so whoever holds it finishes first.
        const held = `select from gd_private.guests where verifier = ${quote(guest)} for update;`;
        assert.deepEqual(await overlap(service + held, () => exchange(guest, legacy)), { value: true });
        // A retry that overlaps the claim waits for it, then sees a consumed guest. So does every later one.
        assert.deepEqual(await overlap(service + call('gd_claim', { p_user: user, p_guest: guest }), () => exchange(guest, legacy)),
          { code: 'PT409' });
        await refused(guest, legacy);
        assert.deepEqual((await history(user)).map((h) => h.score), [70]);
        await deleteUser(user);
        await refused(guest, legacy);
        await query(`update gd_private.guests set expires_at = now() where verifier = ${quote(otherGuest)};`);
        await refused(otherGuest, other);

        // Simultaneous requests for one new pair all succeed and link each filing once.
        const pair = { p_guest: newGuest(), p_legacy: unused };
        assert.deepEqual(await race(range(8, () => call('gd_exchange', pair))), Array(8).fill(true));
        assert.equal(await links(pair.p_guest), 1);
      });

      check('C1 gd_claim moves shifts and filings once, keeps the account copy of a duplicate and revokes the guest', async () => {
        const legacy = newLegacy(), guest = newGuest(), user = await newUser(), rival = await newUser();
        await file(legacy, { profit: 70 });
        await exchange(guest, legacy);
        await save(null, guest, shift({ score: 1 }));
        await save(null, guest, shift({ memos: cityMemos(40), score: 2 }));
        await save(user, null, shift({ score: 3 })); // Same timeline as the guest's first shift.
        await query(`update gd_private.shifts set saved_at = '2031-01-01' where guest = ${quote(guest)};`);

        await denied(claim(await newUser(false), guest), 'PT403');
        assert.equal(await guestOk(guest), true);
        assert.equal(await claim(user, guest), true);
        const mine = await history(user);
        assert.deepEqual(mine.map((h) => [h.score, h.ranked]).sort(), [[2, false], [3, false], [70, true]]);
        assert.ok(mine.find((h) => h.score === 2).savedAt.startsWith('2031-01-01T00:00:00')); // The save time moves too.
        assert.equal(await rows('gd_private.shifts', `guest = ${quote(guest)}`), 0);
        assert.equal(await rows('gd_private.filings', `guest = ${quote(guest)}`), 0);

        // The credential is dead for every guest call, including a save whose budget check passed before the claim.
        assert.equal(await guestOk(guest), false);
        await denied(budget(null, guest), 'PT403');
        await denied(save(null, guest, shift({ memos: cityMemos(41) })), 'PT403');
        // A retry is safe, also for a guest past its expiry. Another account is refused.
        await query(`update gd_private.guests set expires_at = now() where verifier = ${quote(guest)};`);
        assert.equal(await claim(user, guest), true);
        await denied(claim(rival, guest), 'PT409', 'Already claimed');
        assert.deepEqual(await history(user), mine);
        assert.deepEqual(await history(rival), []);
        // One account may link several guests.
        const later = await openGuest();
        await save(null, later, shift({ memos: cityMemos(42), score: 4 }));
        assert.equal(await claim(user, later), true);
        assert.equal((await history(user)).length, 4);
      });

      check('C2 eight accounts race for one guest: one wins everything, seven get PT409', async () => {
        const legacy = newLegacy(), guest = newGuest();
        await file(legacy);
        await exchange(guest, legacy);
        for (const tick of [40, 41, 42]) await save(null, guest, shift({ memos: cityMemos(tick) }));
        const users = await Promise.all(range(8, () => newUser()));
        const results = await race(users.map((p_user) => call('gd_claim', { p_user, p_guest: guest })));
        assert.deepEqual([...results].sort(), [...Array(7).fill('PT409'), true]);
        const counts = await Promise.all(users.map(async (user) => (await history(user)).length));
        assert.deepEqual(counts, results.map((result) => result === true ? 4 : 0));
      });

      check('C3 eight simultaneous claims by one account all succeed and move everything once', async () => {
        const guest = await openGuest(), user = await newUser();
        for (const tick of [40, 41]) await save(null, guest, shift({ memos: cityMemos(tick) }));
        assert.deepEqual(await race(range(8, () => call('gd_claim', { p_user: user, p_guest: guest }))), Array(8).fill(true));
        assert.equal((await history(user)).length, 2);
      });

      check('C4 a save and a claim in flight: the later one waits and no shift is lost', async () => {
        const user = await newUser(), guest = await openGuest(), other = await openGuest();
        await save(null, guest, shift());
        const late = shift({ memos: cityMemos(50) });
        // Claim first: the waiting save sees the revoked guest.
        assert.deepEqual(await overlap(service + call('gd_claim', { p_user: user, p_guest: guest }), () => save(null, guest, late)),
          { code: 'PT403' });
        assert.equal((await history(user)).length, 1);
        // Save first: the waiting claim moves that shift as well.
        assert.deepEqual(await overlap(service + call('gd_save', { p_user: null, p_guest: other, p_shift: late }),
          () => claim(user, other)), { value: true });
        assert.equal((await history(user)).length, 2);
      });

      check('C5 an interrupted claim changes nothing and a waiting account can still win', async () => {
        const legacy = newLegacy(), guest = newGuest(), ada = await newUser(), bea = await newUser();
        await file(legacy);
        await exchange(guest, legacy);
        await save(null, guest, shift());
        const first = service + call('gd_claim', { p_user: ada, p_guest: guest });
        await query(`begin;\n${first}\nrollback;`);
        assert.equal(await guestOk(guest), true);
        assert.deepEqual(await history(ada), []);
        assert.deepEqual(await overlap(first, () => claim(bea, guest), 'rollback'), { value: true });
        assert.deepEqual([(await history(ada)).length, (await history(bea)).length], [0, 2]);
        await denied(claim(ada, guest), 'PT409');
      });

      check('C6 an account deleted during its claim keeps nothing, whichever commits first', async () => {
        const guest = await openGuest(), gone = await newUser(), user = await newUser();
        await save(null, guest, shift());
        const deletion = `set role supabase_auth_admin;\ndelete from auth.users where id = ${quote(gone)};`;
        // Deletion first: the foreign key refuses the claim, which rolls back and leaves the guest claimable.
        assert.deepEqual(await overlap(deletion, () => claim(gone, guest)), { code: '23503' });
        assert.equal(await guestOk(guest), true);
        // Claim first: the waiting deletion takes the moved shift too, and the guest stays consumed.
        assert.deepEqual(await overlap(service + call('gd_claim', { p_user: user, p_guest: guest }), () => deleteUser(user)), { value: '' });
        assert.equal(await rows('gd_private.shifts', `user_id = ${quote(user)} or guest = ${quote(guest)}`), 0);
        await denied(claim(await newUser(), guest), 'PT409');
      });

      check('C7 concurrent exchanges, budget checks and identical saves stay within their limits', async () => {
        const legacy = newLegacy(), user = await newUser(), guest = newGuest();
        await file(legacy);
        const exchanges = await race(range(8, () => call('gd_exchange', { p_guest: newGuest(), p_legacy: legacy })));
        assert.deepEqual([...exchanges].sort(), [...Array(7).fill('PT409'), true]);
        assert.equal(await rows('gd_private.filings', `run_id in (select id from public.runs where player_hash = ${quote(legacy)})`), 1);
        // Twelve first requests on one new guest, then on one account.
        for (const identity of [{ p_user: null, p_guest: guest }, { p_user: user, p_guest: null }]) {
          const allowed = await race(range(12, () => call('gd_budget', identity)));
          assert.equal(allowed.filter((result) => result === true).length, 10);
          assert.equal(allowed.filter((result) => result === false).length, 2);
          const saved = await race(range(8, () => call('gd_save', { ...identity, p_shift: shift() })));
          assert.deepEqual([saved.filter((r) => r === true).length, saved.filter((r) => r === false).length], [1, 7]);
        }
      });

      check('H1 gd_history returns the exact shape, newest first, with ranked facts from both stores', async () => {
        const legacy = newLegacy(), guest = newGuest(), user = await newUser();
        const twin = { world: 'clean-city', profit: 936.25 };
        await file(legacy, twin);
        await file(legacy, twin); // A repeat filing is not first filed.
        await file(legacy, { profit: -12.5 });
        await exchange(guest, legacy);
        await claim(user, guest);
        await save(user, null, shift()); // The private twin of the City filing.
        const mine = await history(user);
        assert.deepEqual(mine.map((h) => [h.contest.world, h.ranked, h.firstFiled, h.score]), [['clean-city', false, false, 936.25],
          ['depot', true, true, -12.5], ['clean-city', true, false, 936.25], ['clean-city', true, true, 936.25]]);
        const [own, depot, repeat] = mine;
        for (const item of mine) {
          assert.deepEqual(Object.keys(item).sort(), ['cases', 'contest', 'firstFiled', 'memos', 'ranked', 'robots', 'savedAt', 'score']);
          assert.match(item.savedAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?\+00:00$/);
          assert.ok(Math.abs(Date.parse(item.savedAt) - Date.now()) < 120_000);
        }
        assert.deepEqual(own, { ...shift(), ranked: false, firstFiled: false, savedAt: own.savedAt });
        assert.deepEqual([depot.cases, depot.robots, depot.memos], [['aligned'], [], cityMemos()]);
        assert.deepEqual([repeat.contest, repeat.memos], [own.contest, own.memos]); // The data layer can match twins exactly.
        // A filing removed from the board simply disappears here.
        await query(`delete from public.runs where player_hash = ${quote(legacy)};`);
        assert.equal((await history(user)).length, 3);
        assert.deepEqual(await history(null), []);
      });

      check('H2 pages hold 200 rows in one fixed order, also when every save time ties', async () => {
        const user = await newUser();
        await query(`insert into gd_private.shifts (user_id, world_id, scenario, shift_date, sim_version, memos, score, cases, robots, saved_at)
          select ${quote(user)}, 'depot', 'daily', '2031-03-01', 3, jsonb_build_array(n), n, '[]', '[]',
            case when n > 400 then '2031-03-02'::timestamptz else '2031-03-01' end from generate_series(1, 450) n;`);
        const pages = await Promise.all([0, 200, 400, 450].map((offset) => history(user, offset)));
        assert.deepEqual(pages.map((page) => page.length), [200, 200, 50, 0]);
        const scores = pages.flat().map((h) => h.score);
        assert.equal(new Set(scores).size, 450);
        assert.ok(scores.slice(0, 50).every((n) => n > 400));
        assert.deepEqual((await history(user, 20)).map((h) => h.score), scores.slice(20, 220));
      });

      check('L1 looks are one row per robot and account', async () => {
        const user = await newUser(), other = await newUser();
        const looks = (p_user) => rpc('gd_looks', { p_user });
        const equip = (p_user, p_key, p_look) => rpc('gd_equip', { p_user, p_key, p_look });
        const red = { paint: 'service', pin: 'none' }, blue = { paint: 'signal', pin: 'laurel' };
        assert.deepEqual(await looks(user), {});
        assert.equal(await equip(user, 'depot:Pip', red), true);
        assert.equal(await equip(user, 'depot:Pip', blue), true);
        assert.deepEqual(await looks(user), { 'depot:Pip': blue });
        // Different robots equipped at the same moment do not overwrite each other.
        const keys = range(8, (i) => `clean-city:R${i}`);
        assert.deepEqual(await race(keys.map((p_key) => call('gd_equip', { p_user: user, p_key, p_look: red }))), Array(8).fill(true));
        assert.deepEqual(await looks(user), { 'depot:Pip': blue, ...Object.fromEntries(keys.map((key) => [key, red])) });
        assert.deepEqual(await looks(other), {});
        await denied(equip(await newUser(false), 'depot:Pip', red), 'PT403');
        await denied(equip(null, 'depot:Pip', red), 'PT403');
        await denied(equip(user, 'depot:Pip', ['service']), '23514');
        await denied(equip(user, '', red), '23514');
      });

      check('D1 deleting an account removes its private rows; tombstones, public filings and other accounts stay', async () => {
        const legacy = newLegacy(), guest = newGuest(), user = await newUser(), other = await newUser();
        await file(legacy);
        await file(legacy, { world: 'clean-city' });
        await exchange(guest, legacy);
        await save(null, guest, shift());
        await claim(user, guest);
        for (const owner of [user, other]) {
          await budget(owner, null);
          await save(owner, null, shift({ memos: cityMemos(60) }));
          await rpc('gd_equip', { p_user: owner, p_key: 'depot:Pip', p_look: { paint: 'signal', pin: 'none' } });
        }
        assert.equal((await history(user)).length, 4);
        const initial = await publicRows();

        await deleteUser(user); // As the Auth service, which has no privileges on gd_private.
        for (const table of ['shifts', 'filings', 'replays', 'looks']) {
          assert.equal(await rows(`gd_private.${table}`, `user_id = ${quote(user)}`), 0, table);
        }
        assert.equal(await scalar(`select claimed_at is not null, claimed_by is null, legacy_hash = ${quote(legacy)}
          from gd_private.guests where verifier = ${quote(guest)};`), 't|t|t');
        assert.deepEqual(await history(user), []);
        assert.deepEqual(await publicRows(), initial);

        // Neither the consumed cookie nor the old player ID works again, for anyone.
        await denied(claim(other, guest), 'PT409', 'Already claimed');
        await denied(claim(user, guest), 'PT403');
        assert.equal(await guestOk(guest), false);
        await denied(budget(null, guest), 'PT403');
        await denied(save(null, guest, shift()), 'PT403');
        await file(legacy, { date: '2031-03-06' });
        for (const verifier of [guest, newGuest()]) await denied(exchange(verifier, legacy), 'PT409');
        assert.deepEqual((await history(other)).map((h) => h.memos), [cityMemos(60)]);
        assert.deepEqual(await rpc('gd_looks', { p_user: other }), { 'depot:Pip': { paint: 'signal', pin: 'none' } });
      });
    }
  });
}
