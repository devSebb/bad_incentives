/*
 * PG_BIN_DIR=/opt/homebrew/opt/postgresql@17/bin node --test supabase/tests/integration/run.mjs
 * Requires Node 20+ and PostgreSQL 15+ server and client binaries. No services or downloads.
 * Stop verification uses system ps and Perl (Darwin kernel argv or Linux procfs).
 * The binary/version gate precedes allocation. Each run owns a fresh cluster, verifies its
 * private socket and disabled TCP listener, and addresses only its own databases. PG children
 * inherit no client configuration or credentials. Teardown stops the server even with BI_IT_KEEP=1.
 * If the owner is killed, an independent watchdog sees EOF and cleans up that owner's cluster.
 * Not covered: the route (400/409/429 HTTP mapping, memo suppression, simVersion checks,
 * NFKC name rules, write guard), PostgREST / Data API, GoTrue, RLS beyond the explicit cases,
 * load and performance, real Supabase defaults, or production/shared databases.
 */
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { readdir, watch } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { cleanupCluster, clusterRoots, guardCleanupRoot, startCluster } from './cluster.mjs';
import { retentionChecks } from './retention.mjs';

const migrationDir = fileURLToPath(new URL('../../migrations/', import.meta.url));
const service = 'set role service_role;\n';
const quote = (s) => s === null ? 'NULL' : `'${String(s).replaceAll("'", "''")}'`;
// The exact chain. A new, renamed or missing file fails the suite instead of being silently skipped or applied.
// The first seven are the additive history that the legacy-writer checks need; the last one retires those writers.
const HISTORY = ['20261211005121_runs.sql', '20261211010123_seed_bigint.sql', '20261211010502_explicit_grants.sql',
  '20261211013906_harden_runs.sql', '20261211013907_lock_runs.sql', '20261212000000_ip_rate_limit.sql',
  '20261212040211_contest_boards.sql'];
const RETIREMENT = '20261214055147_retire_legacy_writers.sql';
const range = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));
const date = (day) => `2031-01-${String(day).padStart(2, '0')}`;
const notes = new Set();
function note(message) {
  if (!notes.has(message)) console.log(`NOTE: ${message}`);
  notes.add(message);
}

function check(title, fn) {
  it(title, async () => {
    try {
      await fn();
    } catch (error) {
      note(`FINDING ${title}: ${error.message}`);
      throw error;
    }
  });
}

function payload(day, nickname, player_hash, extra = {}) {
  return {
    shift_date: date(day), sim_version: 2, seed: 4294967295, nickname, player_hash, ip_hash: null,
    memos: [{ policy: 'old' }, { policy: 'last' }], profit: 50, robot_credits: 0,
    ledger: {}, stats: {}, loopholes: ['fixture'], ...extra,
  };
}

function fileSql(run, limit = 100, ipLimit = 100, fn = 'file_run_v2') {
  return `select public.${fn}(${quote(JSON.stringify(run))}::jsonb, ${limit}, ${ipLimit});`;
}

const fileSqlV3 = (run, limit, ipLimit) => fileSql(run, limit, ipLimit, 'file_run_v3');

function state(error) {
  assert.equal(error.code, 3, error.message); // psql script failed with ON_ERROR_STOP, not a transport error.
  const match = /\bERROR:\s+([0-9A-Z]{5}):/.exec(error.stderr);
  assert.ok(match, error.stderr);
  return match[1];
}

function denied(promise, expected, requiredMessage) {
  return assert.rejects(promise, (error) => {
    assert.equal(state(error), expected, error.stderr);
    if (requiredMessage) assert.ok(error.stderr.includes(requiredMessage), error.stderr);
    return true;
  });
}

// Run the refusal in a different Node process so the observed exit status is real.
function probe(binDir, body) {
  const url = new URL('./cluster.mjs', import.meta.url).href;
  const script = `import { preflight, startCluster } from ${JSON.stringify(url)}; ${body}`;
  return new Promise((resolve) => {
    execFile(process.execPath, ['--input-type=module', '-e', script], {
      env: { PG_BIN_DIR: binDir, PATH: '/usr/bin:/bin', TMPDIR: tmpdir() },
    }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr }));
  });
}

const watchdogs = new Map();

function processExists(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error.code === 'ESRCH') return false;
    throw error;
  }
}

async function waitForCleanup(pending) {
  const deadline = performance.now() + 30_000;
  for (;;) {
    const remaining = pending();
    if (!remaining.length) return;
    const ms = deadline - performance.now();
    if (ms <= 0) assert.fail(`Cleanup timed out after 30 s; still present: ${remaining.join(', ')}`);
    await new Promise((resolve) => setTimeout(resolve, Math.min(100, ms)));
  }
}

// Includes the main suite's normal close, not just the two interrupted owners.
after(async () => {
  await waitForCleanup(() => [...watchdogs].filter(([, pid]) => processExists(pid))
    .map(([root, pid]) => `watchdog ${pid} for ${root}`));
});

describe('Harness self-checks', () => {
  function fixture(t) {
    const root = mkdtempSync(path.join(tmpdir(), 'bi-it-fixture-'));
    const identity = lstatSync(root);
    t.after(() => {
      const current = lstatSync(root, { throwIfNoEntry: false });
      if (!current) return;
      guardCleanupRoot(root);
      assert.ok(current.isDirectory() && current.dev === identity.dev && current.ino === identity.ino);
      rmSync(root, { recursive: true });
    });
    return root;
  }

  // A copied executable (not a symlink or a changed argv[0]) gives the kernel
  // the desired basename. Both readers wait on our pipe; neither starts a server.
  function fixtureExecutable(t) {
    const exe = path.join(fixture(t), 'postgres');
    copyFileSync(process.execPath, exe, constants.COPYFILE_FICLONE);
    return exe;
  }

  async function withReader(root, exe, args, check) {
    const reader = spawn(exe, args ? ['-e', 'process.stdin.pipe(process.stdout)', '--', ...args] : [], {
      stdio: ['pipe', 'pipe', 'ignore'], env: { PATH: '/usr/bin:/bin' },
    });
    const exited = new Promise((resolve, reject) => {
      reader.once('error', reject);
      reader.once('exit', (code, signal) => resolve({ code, signal }));
    });
    try {
      const ready = new Promise((resolve) => reader.stdout.once('data', resolve));
      reader.stdin.write('ready\n');
      await Promise.race([ready, exited.then(() => assert.fail('Fixture reader exited before readiness'))]);
      assert.ok(reader.pid > 1);
      writeFileSync(path.join(root, 'data', 'postmaster.pid'), `${reader.pid}\n`);
      check(reader.pid);
      assert.equal(reader.exitCode, null);
      assert.equal(reader.signalCode, null);
    } finally {
      reader.stdin.end();
      assert.deepEqual(await exited, { code: 0, signal: null });
    }
  }

  it('F1 shutdown safety: only a confirmed stop releases the root', async (t) => {
    const exe = fixtureExecutable(t);
    for (const [phase, stop, status, leavesPid, reason] of [
      ['running', 1, 0, true, 'pg_ctl stop failed'],
      ['running', 0, 3, false, null],
      ['running', 1, 3, false, 'pg_ctl stop failed'],
      ['running', 0, 3, true, 'postmaster.pid remains'],
      ['running', 0, 4, false, 'pg_ctl status uncertain'],
      ['starting', 0, 3, false, 'unsafe phase=starting'],
    ]) {
      const root = fixture(t), data = path.join(root, 'data'), bin = path.join(root, 'bin');
      const pgCtl = path.join(bin, 'pg_ctl');
      mkdirSync(data);
      mkdirSync(bin);
      writeFileSync(path.join(root, 'phase'), `${phase}\n`);
      writeFileSync(pgCtl, `#!/bin/sh
printf '%s\\n' "$*" >> "$HOME/control.log"
case "$*" in
  *' stop') ${leavesPid ? ':' : 'rm -- "$2/postmaster.pid"'}; ${stop ? 'echo "stop failed" >&2;' : ''} exit ${stop} ;;
  *' status') exit ${status} ;;
  *) exit 99 ;;
esac\n`, { mode: 0o700 });
      await withReader(root, exe, ['-D', data], (pid) => {
        if (!reason) {
          cleanupCluster(root, pgCtl);
          assert.throws(() => lstatSync(root), { code: 'ENOENT' });
          return;
        }
        assert.throws(() => cleanupCluster(root, pgCtl), /Retained:/);
        const report = readFileSync(path.join(root, 'RETAINED.txt'), 'utf8');
        for (const evidence of [root, data, reason, `stop=${stop} status=${status}`]) assert.ok(report.includes(evidence), report);
        assert.match(report, /timestamp=\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ/);
        assert.throws(() => cleanupCluster(root, pgCtl), /Already retained/);
        assert.equal(readFileSync(path.join(root, 'control.log'), 'utf8'),
          `-D ${data} -m immediate -w -t 30 stop\n-D ${data} status\n`);
        if (leavesPid) assert.equal(readFileSync(path.join(data, 'postmaster.pid'), 'utf8'), `${pid}\n`);
      });
    }
  });

  it('F2 stale PID: reject an unrelated reader and lookalike data arguments before invoking pg_ctl', async (t) => {
    const exe = fixtureExecutable(t);
    for (const kind of ['cat', 'joined', 'suffix']) {
      const root = fixture(t), data = path.join(root, 'data'), pgCtl = path.join(root, 'pg_ctl');
      mkdirSync(data);
      const phase = kind === 'cat' ? 'running' : 'starting';
      writeFileSync(path.join(root, 'phase'), `${phase}\n`);
      writeFileSync(pgCtl, '#!/bin/sh\necho "$*" >> "$HOME/control.log"\nexit 1\n', { mode: 0o700 });
      const args = kind === 'cat' ? null : kind === 'joined' ? [`-D ${data}`, 'private-arg'] : ['-D', `${data}-private-arg`];
      await withReader(root, args ? exe : '/bin/cat', args, () => {
        assert.throws(() => cleanupCluster(root, pgCtl), /postmaster identity mismatch/);
        const report = readFileSync(path.join(root, 'RETAINED.txt'), 'utf8');
        for (const evidence of [root, `phase=${phase}`, 'postmaster identity mismatch', 'stop=skipped status=skipped']) {
          assert.ok(report.includes(evidence), report);
        }
        assert.doesNotMatch(report, /private-arg/);
        assert.equal(existsSync(path.join(root, 'control.log')), false);
      });
    }
  });

  it('S1 missing binaries refuse the requested directory; no PATH fallback', async () => {
    const original = await clusterRoots();
    const missing = fileURLToPath(new URL('.', import.meta.url));
    const result = await probe(missing, 'const c = await startCluster(); await c.close();');
    assert.equal(result.code, 1, result.stderr);
    assert.ok(result.stderr.includes(path.join(missing, 'initdb')), result.stderr);
    assert.match(result.stderr, /PG_BIN_DIR/);
    assert.deepEqual(await clusterRoots(), original);
  });

  it('S2 PostgreSQL 14 is refused before initdb', async (t) => {
    const original = await clusterRoots();
    const dir = '/opt/homebrew/bin';
    // Never boot a second server if this optional PG14 installation is replaced by a newer one.
    const result = await probe(dir, 'console.log((await preflight()).version)');
    assert.deepEqual(await clusterRoots(), original);
    if (result.stderr.includes('Missing executable') || (result.code === 0 && !/PostgreSQL\) 14\./.test(result.stdout))) {
      return t.skip(`No PostgreSQL 14 binary fixture in ${dir}`);
    }
    assert.equal(result.code, 1, result.stdout);
    assert.match(result.stderr, /PostgreSQL 15\+ required.*PG_BIN_DIR=.*PostgreSQL\) 14\./);
    const boot = await probe(dir, 'const c = await startCluster(); await c.close();');
    assert.equal(boot.code, 1, boot.stderr);
    assert.match(boot.stderr, /PostgreSQL 15\+ required.*PostgreSQL\) 14\./);
    assert.deepEqual(await clusterRoots(), original);
  });

  async function interruptOwner(t, signal, group = false) {
    const original = new Set(await clusterRoots());
    const url = new URL('./cluster.mjs', import.meta.url).href;
    const child = spawn(process.execPath, ['--input-type=module', '-e', `
      import { startCluster } from ${JSON.stringify(url)};
      const { root, watchdogPid } = await startCluster();
      console.log('WATCHDOG ' + watchdogPid);
      console.log('READY ' + root);
      // Stay alive until signalled, but never outlive a parent that loses its pipe.
      process.stdin.on('end', () => process.exit(1)).resume();
    `], {
      env: { PATH: process.env.PATH, PG_BIN_DIR: process.env.PG_BIN_DIR, TMPDIR: tmpdir() },
      detached: group,
      signal: t.signal,
    });
    let stderr = '';
    child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
    const exited = new Promise((resolve, reject) => {
      child.once('error', reject); // Includes abort on test timeout.
      child.once('exit', (code, signal) => resolve({ code, signal }));
    });
    const ready = new Promise((resolve) => {
      let stdout = '';
      child.stdout.setEncoding('utf8').on('data', (chunk) => {
        stdout += chunk;
        const line = /^READY (.+)\n/m.exec(stdout);
        const watchdog = /^WATCHDOG ([1-9]\d*)\n/m.exec(stdout);
        if (line && watchdog) resolve({ candidate: line[1], watchdogPid: Number(watchdog[1]) });
      });
    });

    try {
      const { candidate: root, watchdogPid } = await Promise.race([ready, exited.then(({ code, signal }) => {
        throw new Error(`Child exited before READY (${code ?? signal}): ${stderr}`);
      })]);
      guardCleanupRoot(root);
      assert.ok(!original.has(path.basename(root)), `Child reported pre-existing root ${root}`);
      assert.ok(Number.isSafeInteger(watchdogPid) && watchdogPid > 1);
      watchdogs.set(root, watchdogPid);
      assert.ok(processExists(watchdogPid), `No live watchdog ${watchdogPid} at READY`);
      const firstLine = readFileSync(path.join(root, 'data', 'postmaster.pid'), 'utf8').split('\n')[0];
      assert.match(firstLine, /^[1-9][0-9]*$/);
      const pid = Number(firstLine);
      assert.ok(Number.isSafeInteger(pid) && pid > 1);

      if (group) {
        const phase = watch(path.join(root, 'phase'), { signal: t.signal });
        try {
          const closing = phase.next();
          assert.ok(process.kill(-child.pid, signal));
          // The first signal starts teardown. Deliver the forwarded signal while
          // confirm is active, not just to processes that existed at READY.
          await Promise.race([closing, exited.then(() => assert.fail('Owner exited before closing'))]);
          assert.ok(process.kill(-child.pid, signal));
        } finally {
          await phase.return();
        }
      } else {
        assert.ok(child.kill(signal));
      }
      assert.deepEqual(await exited, { code: null, signal }, stderr);
      await waitForCleanup(() => [processExists(pid) && `postmaster ${pid}`, existsSync(root) && root].filter(Boolean));
      assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
      assert.throws(() => lstatSync(root), { code: 'ENOENT' });
    } finally {
      // Only the owner/watchdog can stop and confirm its cluster, even on test failure.
      child.stdin.end();
    }
  }

  for (const signal of ['SIGINT', 'SIGKILL']) {
    it(`I1 ${signal} stops the postmaster and removes its private root`,
      { timeout: 60_000 }, (t) => interruptOwner(t, signal));
  }
  for (const signal of ['SIGTERM', 'SIGINT']) {
    it(`G1 process-group ${signal} during shutdown leaves no postmaster or root`,
      { timeout: 60_000 }, (t) => interruptOwner(t, signal, true));
  }

  it('G1 SIGKILL of the confirm shell retains the root', async (t) => {
    const root = fixture(t), pgCtl = path.join(root, 'pg_ctl'), data = path.join(root, 'data');
    mkdirSync(data);
    writeFileSync(path.join(root, 'phase'), 'running\n');
    // This fixture control's parent is the private confirm shell. No server is started.
    writeFileSync(pgCtl, '#!/bin/sh\ncase "$*" in *" stop") kill -KILL "$PPID";; *) exit 1;; esac\n', { mode: 0o700 });
    await withReader(root, fixtureExecutable(t), ['-D', data], () => {
      assert.throws(() => cleanupCluster(root, pgCtl), /confirmation failed: SIGKILL/);
      assert.match(readFileSync(path.join(root, 'RETAINED.txt'), 'utf8'), /stop=unknown status=unknown/);
    });
  });
});

let cluster, files, historical, retirement;

async function database(mode) {
  const db = await cluster.createDatabase();
  if (mode === 'platform-defaults') {
    await cluster.query(db, ['tables', 'functions', 'sequences'].map((kind) =>
      `alter default privileges in schema public grant all on ${kind} to anon, authenticated, service_role;`
    ).join('\n'));
  }
  return db;
}

// Defaults to the pre-retirement history: callers that want the retired state pass `files`.
async function apply(db, migrations = historical) {
  for (const file of migrations) await cluster.migrate(db, file);
}

describe('Leaderboard SQL', () => {
  before(async () => {
    files = (await readdir(migrationDir, { withFileTypes: true }))
      .filter((entry) => entry.isFile() && entry.name.endsWith('.sql'))
      .map((entry) => path.join(migrationDir, entry.name)).sort();
    assert.deepEqual(files.map((file) => path.basename(file)), [...HISTORY, RETIREMENT]);
    historical = files.slice(0, HISTORY.length);
    retirement = files[HISTORY.length];
    cluster = await startCluster();
    watchdogs.set(cluster.root, cluster.watchdogPid);
  });
  after(async () => { await cluster?.close(); });
  for (const mode of ['plain', 'platform-defaults']) describe(mode, () => suite(mode));
});

function suite(mode) {
  let db;
  before(async () => {
    db = await database(mode);
    await apply(db);
  });
  const query = (sql) => cluster.query(db, sql);
  const scalar = async (sql) => (await query(sql)).trim();
  const rpc = async (sql) => JSON.parse(await query(service + sql));
  const file = (run, limit, ipLimit) => rpc(fileSql(run, limit, ipLimit));
  const count = async (where = 'true') => Number(await scalar(`select count(*) from public.runs where ${where};`));
  const onDay = (d) => `shift_date = ${quote(date(d))}`;
  const board = async (day, kind = 'top', version = 2) => {
    const rows = await scalar(service + `select row_to_json(b) from public.board_rows(${quote(date(day))}, ${version}, ${quote(kind)}) b;`);
    return rows ? rows.split('\n').map((row) => JSON.parse(row)) : [];
  };
  const gate = (name, player, ip) => rpc(`select row_to_json(g) from public.run_gate_v2(${quote(name)}, ${quote(player)}, ${quote(ip)}) g;`);

  // Only this superuser fixture path can set IDs, first flags or a controlled created_at.
  async function seed(runs, fallbackTime = 'now()') {
    const records = runs.map((run) => ({ id: randomUUID(), first_attempt: false, ...run }));
    const cols = 'id, first_attempt, shift_date, sim_version, seed, nickname, player_hash, ip_hash, memos, profit, robot_credits, ledger, stats, loopholes';
    await query(`insert into public.runs (${cols}, created_at)
      select ${cols}, coalesce(created_at, ${fallbackTime})
      from jsonb_populate_recordset(null::public.runs, ${quote(JSON.stringify(records))}::jsonb);`);
    return records;
  }

  check('M1 the seven additive migrations apply in filename order; the eighth is the retirement, held for N14', async () => {
    // This database holds the history only, so every check before N14 sees the legacy writers still granted.
    assert.deepEqual(historical.map((file) => path.basename(file)), HISTORY);
    assert.equal(path.basename(retirement), RETIREMENT);
    assert.equal(files.length, HISTORY.length + 1);
    // seed_bigint:1; also exercised by the > int32 seed on every fixture.
    assert.equal(await scalar(`select format_type(atttypid, atttypmod) from pg_attribute
      where attrelid = 'public.runs'::regclass and attname = 'seed';`), 'bigint');
  });

  check('M2 v2 refuses an unlocked database and leaves no ip_hash', async () => {
    const partial = await database(mode);
    const lock = files.findIndex((f) => f.endsWith('_lock_runs.sql'));
    const ip = files.find((f) => f.endsWith('_ip_rate_limit.sql'));
    assert.ok(lock > 0 && ip && files[lock - 1].endsWith('_harden_runs.sql'));
    await apply(partial, files.slice(0, lock));
    // ip_rate_limit:5-12: RAISE EXCEPTION defaults to P0001; the ALTER must not take effect.
    await denied(cluster.migrate(partial, ip), 'P0001', 'apply 20261211013907_lock_runs.sql first');
    assert.equal((await cluster.query(partial, `select count(*) from pg_attribute
      where attrelid = 'public.runs'::regclass and attname = 'ip_hash' and not attisdropped;`)).trim(), '0');
  });

  check('M3 columns, RLS, policies, unique partial index and invoker view', async () => {
    // runs:19; harden_runs:5-18; lock_runs:5; ip_rate_limit:12.
    assert.equal(await scalar(`select string_agg(attname, ',' order by attname) from pg_attribute
      where attrelid = 'public.runs'::regclass and not attisdropped
      and attname in ('sim_version','player_hash','first_attempt','ip_hash');`), 'first_attempt,ip_hash,player_hash,sim_version');
    assert.equal(await scalar(`select relrowsecurity from pg_class where oid = 'public.runs'::regclass;`), 't');
    assert.equal(await scalar(`select count(*) from pg_policy where polrelid = 'public.runs'::regclass;`), '0');
    assert.equal(await scalar(`select indisunique and indisvalid and pg_get_expr(indpred, indrelid) = 'first_attempt'
      from pg_index where indexrelid = 'public.runs_first_attempt_idx'::regclass and indrelid = 'public.runs'::regclass;`), 't');
    assert.equal(await scalar(`select 'security_invoker=true' = any(reloptions) from pg_class
      where oid = 'public.loophole_stats'::regclass;`), 't');
  });

  check('G1 API roles cannot read tables/views, call the v3 gate or insert runs', async () => {
    // explicit_grants:2-3 followed by lock_runs:5-6; contest_boards revokes at creation.
    for (const role of ['anon', 'authenticated']) {
      for (const sql of ['select * from public.runs;', 'select * from public.loophole_stats;', 'insert into public.runs default values;',
        'select * from public.contest_runs;', 'select * from public.contest_loophole_stats;',
        'insert into public.contest_runs default values;', "select * from public.run_gate_v3('Ada', null, null);"]) {
        await denied(query(`set role ${role};\n${sql}`), '42501');
      }
    }
  });

  // public, anon, authenticated, service_role, then whether the stored ACL grants PUBLIC execute.
  const executeAcl = (sig) => scalar(`select has_function_privilege('public', oid, 'EXECUTE'),
    has_function_privilege('anon', oid, 'EXECUTE'), has_function_privilege('authenticated', oid, 'EXECUTE'),
    has_function_privilege('service_role', oid, 'EXECUTE'),
    exists(select from aclexplode(coalesce(proacl, acldefault('f', proowner))) where grantee = 0 and privilege_type = 'EXECUTE')
    from pg_proc where oid = ${quote(`public.${sig}`)}::regprocedure;`);
  const contestRpcs = ['contest_board_rows(text,text,date,int,text)', 'run_gate_v3(text,text,text)', 'file_run_v3(jsonb,int,int)'];

  check('G2/G3 all eight RPCs are service-only, including PUBLIC ACLs', async () => {
    // harden_runs:93-96; ip_rate_limit:71-74; contest_boards revoke/grant. Default function ACLs include PUBLIC execute.
    for (const sig of ['run_gate(text,text)', 'file_run(jsonb,int)', 'board_rows(date,int,text)',
      'run_gate_v2(text,text,text)', 'file_run_v2(jsonb,int,int)', ...contestRpcs]) {
      const acl = await executeAcl(sig);
      assert.equal(acl, 'f|f|f|t|f', `${sig}: ${acl}`);
    }
    await denied(query("set role anon; select * from public.run_gate_v2('Ada', null, null);"), '42501');
  });

  check('G4 effective service_role table privileges', async () => {
    // explicit_grants:4; lock_runs:6 never revokes from service_role.
    // Enumerate all available table privileges (including MAINTAIN on PG17+).
    const privileges = (await scalar(`select privilege_type from pg_class,
      lateral aclexplode(acldefault('r', relowner)) where oid = 'public.runs'::regclass
      and grantee = relowner and has_table_privilege('service_role', oid, privilege_type) order by privilege_type;`)).split('\n');
    const required = ['DELETE', 'INSERT', 'SELECT'];
    if (mode === 'plain') assert.deepEqual(privileges, required);
    else {
      note(`KNOWN_GAP platform-defaults service_role privileges on public.runs: ${privileges.join(', ')}`);
      for (const p of required) assert.ok(privileges.includes(p), privileges.join(', '));
    }
  });

  check('G5 service_role reads populated runs and invoker view through RLS', async () => {
    // explicit_grants:4-5; harden_runs:15-18; service_role has BYPASSRLS.
    await seed([payload(1, 'Reader', 'reader')]);
    assert.equal(await scalar(service + `select nickname from public.runs where ${onDay(1)};`), 'Reader');
    assert.equal(await scalar(service + `select loophole, runs from public.loophole_stats where ${onDay(1)};`), 'fixture|1');
  });

  check('G6 restoring SELECT alone does not expose a row to anon', async () => {
    const isolated = await database(mode);
    await apply(isolated);
    // runs:19 + lock_runs:5: enabled RLS with no applicable policy defaults to deny.
    await cluster.query(isolated, service + fileSql(payload(1, 'Private', 'private')));
    const output = await cluster.query(isolated, `grant select on public.runs to anon;
      select count(*) from public.runs;
      set role anon; select count(*) from public.runs;`);
    assert.deepEqual(output.trim().split('\n'), ['1', '0']);
    console.log(`G6 ${mode}: anon count=0 with SELECT restored; postgres count=1`);
  });

  if (mode === 'plain') {
    check('V1/V2 constraints reject malformed filings without inserts', async () => {
      const initial = await count();
      // runs:7; harden_runs:6; ip_rate_limit:32,54-58 inserts an explicit NULL, not the column default.
      for (const name of ['', 'a'.repeat(21)]) await denied(file(payload(2, name, 'invalid')), '23514');
      // The route must reject simVersion before replay. The DB only enforces NOT NULL.
      await denied(file(payload(2, 'Missing', 'invalid', { sim_version: undefined })), '23502');
      assert.equal(await count(), initial);
    });

    check('V3 legacy sim_version is accepted', async () => {
      // harden_runs:6; ip_rate_limit:54-58. Version enforcement belongs to the route (ENGINEERING_STANDARDS section 3).
      assert.equal((await file(payload(2, 'Legacy', 'legacy', { sim_version: 1 }))).firstAttempt, true);
      assert.equal(await count(`${onDay(2)} and sim_version = 1`), 1);
      note('CHARACTERIZATION the DB accepts sim_version = 1; current-version enforcement is route-level.');
    });

    check('V4 rejected calls leave row counts and subsequent receipts unchanged', async () => {
      // ip_rate_limit:44-67: rejected statements cannot affect first flags, rank or counts.
      const base = payload(3, 'Atomic', 'atomic');
      await file(base);
      const initial = await count();
      for (const [run, limit, code] of [
        [{ ...base, player_hash: 'next' }, 10, 'PT409'],
        [base, 1, 'PT429'],
        [{ ...base, player_hash: 'next', nickname: '' }, 10, '23514'],
      ]) {
        await denied(file(run, limit), code);
        assert.equal(await count(), initial);
      }
      assert.deepEqual(await file({ ...base, nickname: 'Next', player_hash: 'next', profit: 60 }),
        { firstAttempt: true, totalRuns: 2, lowerRuns: 1, rank: 1 });
    });
  }

  check('C1-C4 case-insensitive claims, owner reuse and anonymous filing', async () => {
    // ip_rate_limit:19-26,44-53: NULL owners never claim; IS DISTINCT FROM also catches anonymous challengers.
    const ada = payload(4, 'Ada', 'x4');
    await file(ada);
    assert.deepEqual(await gate('ADA', 'y4', null), { conflicting_owner: 'x4', recent_count: 0, recent_ip_count: 0 });
    await denied(file({ ...ada, nickname: 'ADA', player_hash: 'y4' }), 'PT409');
    await denied(file({ ...ada, player_hash: null }), 'PT409');
    assert.equal(await count(onDay(4)), 1);
    assert.equal((await file({ ...ada, nickname: 'ada' })).firstAttempt, false);
    assert.equal((await file(payload(4, 'Unclaimed', null), 100, 0)).firstAttempt, false);
    assert.equal(await count(onDay(4)), 3);
  });

  check('F1-F5 first filed, identical retry, independent date/version and anonymous runs', async () => {
    // ip_rate_limit:50-66 keys first by (player, date, version), but inserts every accepted call.
    const run = payload(5, 'Retry', 'x5');
    assert.deepEqual(await file(run), { firstAttempt: true, totalRuns: 1, lowerRuns: 0, rank: 1 });
    assert.deepEqual(await file(run), { firstAttempt: false, totalRuns: 2, lowerRuns: 0, rank: 1 });
    assert.equal(await count(onDay(5)), 2);
    note('CHARACTERIZATION file_run_v2 has no idempotency key; an identical retry inserts a second row.');
    assert.equal((await file({ ...run, sim_version: 3 })).firstAttempt, true);
    assert.equal((await file({ ...run, shift_date: date(6) })).firstAttempt, true);
    for (let i = 0; i < 2; i++) assert.equal((await file(payload(5, 'Guest', null))).firstAttempt, false);
  });

  check('R1-R3 filing-time ranks, tied scores, all-run totals and own-name exclusion', async () => {
    // ip_rate_limit:60-66: rank counts distinct better *other names*, lowerRuns counts all strictly worse rows.
    await seed([100, 100, 50, 50, 10].map((profit, i) => payload(7, 'ABCDE'[i], `rank${i}`, { profit })));
    assert.deepEqual(await file(payload(7, 'F', 'rankF')), { firstAttempt: true, rank: 3, totalRuns: 6, lowerRuns: 1 });
    assert.deepEqual(await file(payload(7, 'G', 'rankG', { profit: 100 })), { firstAttempt: true, rank: 1, totalRuns: 7, lowerRuns: 4 });
    // Add a duplicate better score for A: neither A's two rows nor G's own higher score may inflate G's rank.
    await file(payload(7, 'A', 'rank0', { profit: 110 }));
    assert.deepEqual(await file(payload(7, 'g', 'rankG')), { firstAttempt: false, rank: 3, totalRuns: 9, lowerRuns: 1 });
  });

  check('B1-B3/B5/B6/B9 best row, ties, projection, isolation and unknown board', async () => {
    // harden_runs:75-90: filter date/version before DISTINCT ON, sort by score then created_at then id.
    const timed = (name, profit, hour, extra = {}) => payload(8, name, `board-${name}`, {
      profit, created_at: `2031-01-08T0${hour}:00:00Z`, ...extra,
    });
    const [, , bo, cy] = await seed([
      timed('Bo', 80, 0), timed('bo', 120, 2), timed('Bo', 120, 1), timed('Cy', 120, 3),
      timed('OtherVersion', 999, 0, { sim_version: 1 }), timed('OtherDate', 999, 0, { shift_date: date(7) }),
    ]);
    const rows = await board(8);
    assert.deepEqual(rows.map((r) => r.id), [bo.id, cy.id]);
    for (const [i, original] of [bo, cy].entries()) {
      // harden_runs:76-80 exposes exactly these fields and wraps only the last stored memo.
      const row = rows[i];
      assert.deepEqual(Object.keys(row), ['id', 'nickname', 'profit', 'robot_credits', 'loopholes', 'memos', 'created_at']);
      assert.equal(row.nickname, original.nickname);
      assert.equal(row.profit, 120);
      assert.deepEqual(row.memos, original.memos.slice(-1));
    }
    assert.deepEqual(await board(8, 'nope'), rows);
    note('CHARACTERIZATION an unknown board name (nope) returns the main board.');
  });

  check('B4 top ten distinct names after deduplication', async () => {
    // harden_runs:82,88-90: LIMIT is outside DISTINCT ON. Both copies of the top names beat lower names.
    const names = range(12, (i) => `Pair${i}`);
    await seed(names.flatMap((name, i) => [0, 1].map((j) => payload(9, name, `pair${i}`, {
      profit: i * 10 + j, created_at: `2031-01-09T0${j}:00:00Z`,
    }))));
    const rows = await board(9);
    assert.deepEqual(rows.map((r) => r.nickname), names.slice(2).reverse());
    assert.deepEqual(rows.map((r) => r.profit), range(10, (i) => (11 - i) * 10 + 1));
  });

  check('B7/B8/B10 shame, firstTry and SQL NULL boards', async () => {
    // harden_runs:82-90: shame uses credits for both deduplication and order; firstTry uses profit.
    const entries = [
      ['Tax', -1, 10, true], ['tax', -20, 90, false],
      ['Debt', -4, 70, true], ['debt', -2, 20, true],
      ['Fine', -3, 60, false], ['Fee', -5, 50, true],
      ['Gain', 200, 999, true], ['gain', 300, 1000, false],
    ];
    const seeded = await seed(entries.map(([name, profit, credits, first], i) => payload(10, name, `board10-${i}`, {
      profit, robot_credits: credits, first_attempt: first, created_at: `2031-01-10T0${i}:00:00Z`,
    })));
    const ids = (...indexes) => indexes.map((i) => seeded[i].id);
    assert.deepEqual((await board(10, 'shame')).map((r) => r.id), ids(1, 2, 4));
    assert.deepEqual((await board(10, 'firstTry')).map((r) => r.id), ids(6, 0, 3, 5));
    // NULL <> either board is UNKNOWN, so BOTH other OR operands must be true. CASE falls back to profit.
    const observed = await board(10, null);
    assert.deepEqual(observed.map((r) => r.id), ids(0, 3, 5), `NULL board observed: ${JSON.stringify(observed)}`);
  });

  check('L1/L5 exactly p_limit recent player filings, independent of board', async () => {
    // ip_rate_limit:22-24,46-48: same player on any name/date/version, count >= limit (not >).
    const run = payload(11, 'Limited', 'limited');
    await file(run, 2);
    await file(payload(12, 'Renamed', 'limited', { sim_version: 3 }), 2);
    assert.deepEqual(await gate('NewName', 'limited', null), { conflicting_owner: null, recent_count: 2, recent_ip_count: 0 });
    const initial = await count();
    await denied(file(run, 2), 'PT429');
    assert.equal(await count(), initial);
  });

  check('L2 old player and IP filings do not count in either ten-minute window', async () => {
    // ip_rate_limit:22-26 uses created_at (not the competition date) in both buckets.
    const run = payload(13, 'Expired', 'expired', { ip_hash: 'expired-ip' });
    await seed([run, run], "now() - interval '11 minutes'");
    assert.deepEqual(await gate('Expired', 'expired', 'expired-ip'),
      { conflicting_owner: null, recent_count: 0, recent_ip_count: 0 });
    assert.deepEqual(await file(run, 1, 1), { firstAttempt: false, totalRuns: 3, lowerRuns: 0, rank: 1 });
  });

  check('L3 anonymous bucket uses the case-insensitive nickname', async () => {
    // ip_rate_limit:23-24,46-48.
    await file(payload(14, 'Zed', null), 1);
    await denied(file(payload(14, 'zed', null), 1), 'PT429');
    assert.equal(await count(onDay(14)), 1);
  });

  check('L4/L5 IP boundary across players; distinct and missing IPs', async () => {
    // ip_rate_limit:25-26,41-47: NULL skips the IP predicate even when p_ip_limit = 0.
    const run = (i, ip) => payload(15, `IP${i}`, `ip-player${i}`, { ip_hash: ip });
    for (let i = 0; i < 3; i++) await file(run(i, 'shared'), 1, 3);
    assert.deepEqual(await gate('IP3', 'ip-player3', 'shared'), { conflicting_owner: null, recent_count: 0, recent_ip_count: 3 });
    await denied(file(run(3, 'shared'), 1, 3), 'PT429');
    assert.equal(await count(onDay(15)), 3);
    await file(run(3, 'different'), 1, 3);
    await file(run(4, null), 1, 0);
    assert.equal(await count(onDay(15)), 5);
  });

  // Start independent psql processes. Do not release any RPC until all backends have SET ROLE.
  // ip_rate_limit:36-53 serializes by lower(name), then player, then IP; never retry a failure.
  // `build` renders each call; it defaults to file_run_v2 and the contest checks pass file_run_v3.
  async function race(runs, limit = 100, ipLimit = 100, build = fileSql) {
    assert.ok(runs.length > 0 && runs.length <= 12);
    let ready = 0, release;
    const gate = new Promise((resolve) => { release = resolve; });
    const checkpoint = { sql: service, wait() { if (++ready === runs.length) release(); return gate; } };
    const outcomes = await Promise.allSettled(runs.map((run) =>
      cluster.query(db, build(run, limit, ipLimit), checkpoint).then(JSON.parse)));
    const receipts = [], codes = [];
    for (const outcome of outcomes) {
      if (outcome.status === 'fulfilled') receipts.push(outcome.value);
      else {
        const code = state(outcome.reason);
        assert.ok(['PT409', 'PT429'].includes(code), outcome.reason.message); // Includes deadlocks, serialization and unique violations.
        codes.push(code);
      }
    }
    return { receipts, codes };
  }

  for (const [day, differentNames] of [[16, false], [17, true]]) {
    check(differentNames ? 'X2 simultaneous first filings under different names' : 'X1 simultaneous first filings under one name', async () => {
      // ip_rate_limit:37-40,50-58; harden_runs:13 unique partial index.
      const runs = range(8, (i) => payload(day, `First${day}-${differentNames ? i : 0}`, `first${day}`));
      const { receipts, codes } = await race(runs);
      assert.deepEqual(codes, []);
      assert.equal(receipts.length, 8);
      assert.equal(receipts.filter((r) => r.firstAttempt === true).length, 1);
      assert.equal(await count(onDay(day)), 8);
      assert.equal(await count(`${onDay(day)} and first_attempt`), 1);
    });
  }

  check('X3 only one concurrent claimant owns Race', async () => {
    // ip_rate_limit:37,44-45.
    const { receipts, codes } = await race(range(8, (i) => payload(18, 'Race', `racer${i}`)));
    assert.equal(receipts.length, 1);
    assert.deepEqual(codes, Array(7).fill('PT409'));
    assert.equal(await count(onDay(18)), 1);
  });

  check('X4 concurrent filings cannot overshoot the player limit', async () => {
    // ip_rate_limit:38-40,44-48: distinct names here force contention on the player lock.
    const { receipts, codes } = await race(range(8, (i) => payload(19, `Cap${i}`, 'capped')), 5);
    assert.equal(receipts.length, 5);
    assert.deepEqual(codes, Array(3).fill('PT429'));
    assert.equal(await count(onDay(19)), 5);
  });

  check('X5 concurrent players cannot overshoot the IP limit', async () => {
    // ip_rate_limit:41-48.
    const { receipts, codes } = await race(range(10, (i) => payload(20, `Shared${i}`, `shared${i}`, { ip_hash: 'ip20' })), 100, 3);
    assert.equal(receipts.length, 3);
    assert.deepEqual(codes, Array(7).fill('PT429'));
    assert.equal(await count(onDay(20)), 3);
  });

  check('X6 twelve overlapping claims preserve row and first-filed invariants', async () => {
    // ip_rate_limit:36-58: winners can vary, but only PT409/PT429 are valid failures.
    let n = 0x5eed;
    const pick = (size) => {
      n = (Math.imul(n, 1664525) + 1013904223) >>> 0;
      return Math.floor((n / 2 ** 32) * size);
    };
    const runs = range(12, () => payload(21, `Stress${pick(5)}`, `stress${pick(4)}`, { ip_hash: `ip21-${pick(3)}` }));
    const initial = await count();
    const { receipts } = await race(runs, 2, 3);
    assert.ok(receipts.length > 0);
    assert.equal(await count() - initial, receipts.length);
    assert.equal(await scalar(`select count(*) from (
      select from public.runs where ${onDay(21)} and first_attempt
      group by player_hash, shift_date, sim_version having count(*) > 1) duplicates;`), '0');
  });

  check('X7 board read completes with writes in flight', async () => {
    // harden_runs:75-89: a normal invoker SELECT sees committed rows, not pending INSERTs.
    let staged = 0, readBoard;
    const snapshot = new Promise((resolve) => { readBoard = resolve; });
    const writers = range(2, (i) => cluster.query(db, 'commit;\n', {
      sql: `begin;\n${service}${fileSql(payload(22, `Live${i}`, `live${i}`))}`,
      wait() {
        if (++staged === 2) readBoard(board(22));
        return snapshot; // Both writers hold their transactions until the reader has finished.
      },
    }));
    const outcomes = await Promise.allSettled(writers);
    for (const outcome of outcomes) if (outcome.status === 'rejected') throw outcome.reason;
    assert.deepEqual(await snapshot, []);
    assert.deepEqual((await board(22)).map((r) => r.nickname).sort(), ['Live0', 'Live1']);
  });

  // M3 phase 1 (contest_boards). These fixtures use February 2031 and N-prefixed names and
  // players, so they share no date, name, player or IP bucket with the Depot checks above.
  const cdate = (day) => `2031-02-${String(day).padStart(2, '0')}`;
  const legacy = (day, nickname, player_hash, extra = {}) =>
    ({ ...payload(1, nickname, player_hash), shift_date: cdate(day), ...extra });
  const entry = (world_id, scenario, day, nickname, player_hash, extra = {}) =>
    ({ world_id, scenario, ...legacy(day, nickname, player_hash, extra) });
  const depot = (...args) => entry('depot', 'daily', ...args);
  const city = (...args) => entry('clean-city', 'daily', ...args);
  const file3 = (run, limit, ipLimit) => rpc(fileSqlV3(run, limit, ipLimit));
  const ccount = async (where = 'true') => Number(await scalar(`select count(*) from public.contest_runs where ${where};`));
  const totals = async () => [await count(), await ccount()];
  const onDate = (day) => `shift_date = ${quote(cdate(day))}`;
  const inKey = (world, scenario, day, version = 2) =>
    `world_id = ${quote(world)} and scenario = ${quote(scenario)} and ${onDate(day)} and sim_version = ${version}`;
  const jsonRows = async (sql) => {
    const rows = await scalar(service + sql);
    return rows ? rows.split('\n').map((row) => JSON.parse(row)) : [];
  };
  const legacyBoard = (day, kind = 'top', version = 2) =>
    jsonRows(`select row_to_json(b) from public.board_rows(${quote(cdate(day))}, ${version}, ${quote(kind)}) b;`);
  const cboard = (world, scenario, day, kind = 'top', version = 2) => jsonRows(`select row_to_json(b)
    from public.contest_board_rows(${quote(world)}, ${quote(scenario)}, ${quote(cdate(day))}, ${version}, ${quote(kind)}) b;`);
  const gate3 = (name, player, ip) => rpc(`select row_to_json(g) from public.run_gate_v3(${quote(name)}, ${quote(player)}, ${quote(ip)}) g;`);

  // The contest_runs twin of seed(): only this superuser path can set IDs, first flags or created_at.
  async function cseed(runs, fallbackTime = 'now()') {
    const records = runs.map((run) => ({ id: randomUUID(), first_attempt: false, ...run }));
    const cols = 'id, world_id, scenario, first_attempt, shift_date, sim_version, seed, nickname, player_hash, ip_hash, memos, profit, robot_credits, ledger, stats, loopholes';
    await query(`insert into public.contest_runs (${cols}, created_at)
      select ${cols}, coalesce(created_at, ${fallbackTime})
      from jsonb_populate_recordset(null::public.contest_runs, ${quote(JSON.stringify(records))}::jsonb);`);
    return records;
  }

  check('N1 contest_runs schema, contest-key and slug constraints, indexes and invoker view', async () => {
    // contest_boards: the new table mirrors runs plus the contest key; runs itself gains nothing.
    const columns = (rel) => scalar(`select string_agg(attname || ' ' || format_type(atttypid, atttypmod)
      || case when attnotnull then ' not null' else '' end, ', ' order by attnum) from pg_attribute
      where attrelid = ${quote(rel)}::regclass and attnum > 0 and not attisdropped;`);
    assert.equal(await columns('public.contest_runs'), ['id uuid not null', 'world_id text not null', 'scenario text not null',
      'shift_date date not null', 'sim_version integer not null', 'seed bigint not null', 'nickname text not null',
      'player_hash text', 'ip_hash text', 'first_attempt boolean not null', 'memos jsonb not null',
      'profit numeric(12,2) not null', 'robot_credits numeric(12,2) not null', 'ledger jsonb not null', 'stats jsonb not null',
      'loopholes text[] not null', 'created_at timestamp with time zone not null'].join(', '));
    assert.equal(await columns('public.runs'), ['id uuid not null', 'shift_date date not null', 'seed bigint not null',
      'nickname text not null', 'memos jsonb not null', 'profit numeric(12,2) not null', 'robot_credits numeric(12,2) not null',
      'ledger jsonb not null', 'stats jsonb not null', 'loopholes text[] not null', 'created_at timestamp with time zone not null',
      'sim_version integer not null', 'player_hash text', 'first_attempt boolean not null', 'ip_hash text'].join(', '));
    assert.equal(await scalar(`select count(*) from pg_attribute where attrelid = 'public.runs'::regclass
      and attname in ('world_id', 'scenario');`), '0');
    assert.equal(await columns('public.contest_loophole_stats'),
      'world_id text, scenario text, shift_date date, sim_version integer, loophole text, runs integer');
    // No sim_version default: the route supplies it. id and created_at come only from these defaults.
    assert.equal(await scalar(`select string_agg(a.attname || '=' || pg_get_expr(d.adbin, d.adrelid), ', ' order by a.attnum)
      from pg_attrdef d join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum
      where d.adrelid = 'public.contest_runs'::regclass;`),
      "id=gen_random_uuid(), first_attempt=false, loopholes='{}'::text[], created_at=now()");
    assert.equal(await scalar(`select string_agg(conname, ', ' order by conname) from pg_constraint
      where conrelid = 'public.contest_runs'::regclass;`), 'contest_runs_nickname_check, contest_runs_not_depot_daily, '
      + 'contest_runs_pkey, contest_runs_scenario_slug, contest_runs_sim_version_check, contest_runs_world_slug');

    assert.equal(await scalar(`select relrowsecurity from pg_class where oid = 'public.contest_runs'::regclass;`), 't');
    assert.equal(await scalar(`select count(*) from pg_policy where polrelid = 'public.contest_runs'::regclass;`), '0');
    assert.equal(await scalar(`select count(*) from pg_trigger
      where tgrelid in ('public.contest_runs'::regclass, 'public.runs'::regclass);`), '0');
    assert.equal(await scalar(`select 'security_invoker=true' = any(reloptions) from pg_class
      where oid = 'public.contest_loophole_stats'::regclass;`), 't');

    const indexes = async (rel, column) => (await scalar(`select ${column} from pg_index i join pg_class c on c.oid = i.indexrelid
      where i.indrelid = ${quote(rel)}::regclass and i.indisvalid and i.indisready;`)).split('\n').sort();
    const on = 'ON public.contest_runs USING btree';
    assert.deepEqual(await indexes('public.contest_runs', 'pg_get_indexdef(i.indexrelid)'), [
      `CREATE INDEX contest_runs_board_idx ${on} (world_id, scenario, shift_date, sim_version, profit DESC)`,
      `CREATE INDEX contest_runs_ip_recent_idx ${on} (ip_hash, created_at) WHERE (ip_hash IS NOT NULL)`,
      `CREATE INDEX contest_runs_name_idx ${on} (lower(nickname), created_at)`,
      `CREATE INDEX contest_runs_player_recent_idx ${on} (player_hash, created_at) WHERE (player_hash IS NOT NULL)`,
      // The first-filed key is the player plus the whole contest key, for first filings only.
      `CREATE UNIQUE INDEX contest_runs_first_attempt_idx ${on} (player_hash, world_id, scenario, shift_date, sim_version) WHERE first_attempt`,
      `CREATE UNIQUE INDEX contest_runs_pkey ${on} (id)`,
    ]);
    assert.deepEqual(await indexes('public.runs', 'c.relname'), ['runs_board_idx', 'runs_first_attempt_idx', 'runs_ip_recent_idx',
      'runs_name_idx', 'runs_pkey', 'runs_player_recent_idx', 'runs_versioned_board_idx']);
    // The migration adds exactly one table, one view and three functions to the schema.
    assert.equal(await scalar(`select string_agg(relname, ', ' order by relname) from pg_class
      where relnamespace = 'public'::regnamespace and relkind not in ('i', 'c');`),
      'contest_loophole_stats, contest_runs, loophole_stats, runs');
    assert.equal(await scalar(`select string_agg(proname, ', ' order by proname) from pg_proc
      where pronamespace = 'public'::regnamespace;`),
      'board_rows, contest_board_rows, file_run, file_run_v2, file_run_v3, run_gate, run_gate_v2, run_gate_v3');

    // Superuser inserts reach the CHECKs directly; file_run_v3 never sends Depot daily here. Nothing is kept.
    const insert = (over) => `begin;
      insert into public.contest_runs (world_id, scenario, shift_date, sim_version, seed, nickname, memos, profit, robot_credits, ledger, stats)
      select world_id, scenario, shift_date, sim_version, seed, nickname, memos, profit, robot_credits, ledger, stats
      from jsonb_populate_record(null::public.contest_runs, ${quote(JSON.stringify({ ...city(1, 'N1', null), ...over }))}::jsonb);
      rollback;`;
    await denied(query(insert({ world_id: 'depot', scenario: 'daily' })), '23514', '"contest_runs_not_depot_daily"');
    for (const key of [{ world_id: 'depot', scenario: 'sprint' }, { world_id: 'clean-city', scenario: 'daily' },
      { world_id: 'daily', scenario: 'depot' }]) await query(insert(key));
    const rejected = ['', 'Depot', 'clean city', 'a'.repeat(41), '-depot', 'depot-', 'clean--city', 'clean_city', 'depot\n'];
    const accepted = ['a', '7', 'a'.repeat(40), 'clean-city-2'];
    for (const [column, constraint] of [['world_id', 'contest_runs_world_slug'], ['scenario', 'contest_runs_scenario_slug']]) {
      for (const slug of rejected) await denied(query(insert({ [column]: slug })), '23514', `"${constraint}"`);
      for (const slug of accepted) await query(insert({ [column]: slug }));
      await denied(query(insert({ [column]: null })), '23502');
    }
    for (const sim_version of [0, -1]) await denied(query(insert({ sim_version })), '23514', '"contest_runs_sim_version_check"');
    for (const nickname of ['', 'a'.repeat(21)]) await denied(query(insert({ nickname })), '23514', '"contest_runs_nickname_check"');
    assert.equal(await ccount(`nickname = 'N1'`), 0);
  });

  check('N2 exact contest grants: nothing for API roles, service_role SELECT/INSERT only', async () => {
    // contest_boards revokes from PUBLIC and all three roles first, so simulated platform
    // defaults leave nothing behind and both modes must agree exactly.
    const effective = (role, rel) => scalar(`select coalesce(string_agg(privilege_type, ',' order by privilege_type), '')
      from pg_class, lateral aclexplode(acldefault('r', relowner)) where oid = ${quote(rel)}::regclass
      and grantee = relowner and has_table_privilege(${quote(role)}, oid, privilege_type);`);
    const stored = (rel) => scalar(`select coalesce(string_agg(entry, '; ' order by entry), '') from (
      select coalesce(g.rolname, 'PUBLIC') || ': ' || string_agg(a.privilege_type, ',' order by a.privilege_type) as entry
      from pg_class c cross join lateral aclexplode(c.relacl) a left join pg_roles g on g.oid = a.grantee
      where c.oid = ${quote(rel)}::regclass and a.grantee <> c.relowner group by g.rolname) entries;`);
    for (const [rel, expected] of [['public.contest_runs', 'INSERT,SELECT'], ['public.contest_loophole_stats', 'SELECT']]) {
      // Guard against a vacuous enumeration: the owner must hold every table privilege type.
      const all = (await effective('postgres', rel)).split(',');
      for (const p of ['DELETE', 'INSERT', 'REFERENCES', 'SELECT', 'TRIGGER', 'TRUNCATE', 'UPDATE']) assert.ok(all.includes(p), `${rel}: ${all}`);
      for (const role of ['anon', 'authenticated', 'public']) {
        assert.equal(await effective(role, rel), '', `${role} on ${rel}`);
        assert.equal(await scalar(`select has_any_column_privilege(${quote(role)}, ${quote(rel)}, 'SELECT, INSERT, UPDATE, REFERENCES');`),
          'f', `${role} columns on ${rel}`);
      }
      assert.equal(await effective('service_role', rel), expected, rel);
      assert.equal(await stored(rel), `service_role: ${expected}`, rel);
    }
    for (const sql of ['update public.contest_runs set profit = 0;', 'delete from public.contest_runs;', 'truncate public.contest_runs;']) {
      await denied(query(service + sql), '42501');
    }

    for (const sig of contestRpcs) {
      assert.equal(await executeAcl(sig), 'f|f|f|t|f', sig);
      assert.equal(await scalar(`select prosecdef, array_to_string(proconfig, ',') from pg_proc
        where oid = ${quote(`public.${sig}`)}::regprocedure;`), 'f|search_path=""', sig);
    }
    for (const role of ['anon', 'authenticated']) {
      for (const sql of ["select public.file_run_v3('{}'::jsonb, 1, 1);", "select * from public.run_gate_v3('Ada', null, null);",
        "select * from public.contest_board_rows('clean-city', 'daily', '2031-02-01', 2, 'top');"]) {
        await denied(query(`set role ${role};\n${sql}`), '42501');
      }
    }
  });

  check('N3 one player is first filed once per contest key; the two stores stay disjoint', async () => {
    // file_run_v3 routes Depot daily to runs and every other key to contest_runs, each with its own first flag.
    const keys = [['depot', 'daily'], ['depot', 'sprint'], ['clean-city', 'daily']];
    const run = ([world, scenario], extra) => entry(world, scenario, 3, 'N3-Iso', 'n3-iso', extra);
    for (const key of keys) assert.deepEqual(await file3(run(key)), { firstAttempt: true, totalRuns: 1, lowerRuns: 0, rank: 1 });
    for (const key of keys) assert.deepEqual(await file3(run(key)), { firstAttempt: false, totalRuns: 2, lowerRuns: 0, rank: 1 });
    assert.equal(await count(onDate(3)), 2);
    assert.equal(await count(`${onDate(3)} and first_attempt`), 1);
    assert.equal(await ccount(onDate(3)), 4);
    for (const [world, scenario] of keys.slice(1)) {
      assert.equal(await ccount(inKey(world, scenario, 3)), 2);
      assert.equal(await ccount(`${inKey(world, scenario, 3)} and first_attempt`), 1);
    }
    // Version and date are part of the key in the contest store too.
    assert.equal((await file3(run(keys[2], { sim_version: 3 }))).firstAttempt, true);
    assert.equal((await file3(run(keys[2], { shift_date: cdate(26) }))).firstAttempt, true);
    assert.equal(await ccount(inKey('clean-city', 'daily', 3)), 2);
    assert.equal(await ccount(`world_id = 'depot' and scenario = 'daily'`), 0);
  });

  check('N4 receipts rank and count within one contest key, in both directions', async () => {
    // file_run_v3 computes the v2 receipt formula over the scoped store and key only.
    await cseed([
      ...[100, 100, 50, 50, 10].map((profit, i) => city(4, `N4-${'ABCDE'[i]}`, `n4-${i}`, { profit })),
      city(4, 'N4-A', 'n4-0', { profit: 110 }),
      city(4, 'N4-Ver', 'n4-ver', { profit: 999, sim_version: 3 }),
      city(28, 'N4-Day', 'n4-day', { profit: 999 }),
      entry('clean-city', 'sprint', 4, 'N4-Scn', 'n4-scn', { profit: 999 }),
      ...[999, 999, 1, 1].map((profit, i) => entry('depot', 'sprint', 4, `N4-P${i}`, `n4-p${i}`, { profit })),
    ]);
    await seed([999, 999, 999].map((profit, i) => legacy(4, `N4-R${i}`, `n4-r${i}`, { profit })));
    // Better scores in Depot daily, Depot sprint and other clean-city keys do not move a clean-city daily receipt.
    assert.deepEqual(await file3(city(4, 'N4-F', 'n4-f')), { firstAttempt: true, rank: 3, totalRuns: 7, lowerRuns: 1 });
    assert.deepEqual(await file3(city(4, 'N4-I', 'n4-i', { profit: 120 })), { firstAttempt: true, rank: 1, totalRuns: 8, lowerRuns: 7 });
    assert.deepEqual(await file3(entry('depot', 'sprint', 4, 'N4-H', 'n4-h')), { firstAttempt: true, rank: 3, totalRuns: 5, lowerRuns: 2 });
    // The reverse: contest rows never count on the Depot daily board, through v3 or the legacy v2 RPC.
    assert.deepEqual(await file3(depot(4, 'N4-G', 'n4-g')), { firstAttempt: true, rank: 4, totalRuns: 4, lowerRuns: 0 });
    assert.deepEqual(await file(legacy(4, 'N4-J', 'n4-j', { profit: 5 })), { firstAttempt: true, rank: 5, totalRuns: 5, lowerRuns: 0 });
  });

  check('N5 contest boards: key isolation, dedupe, ties, shame, firstTry, projection and Depot parity', async () => {
    // contest_board_rows repeats the board_rows expressions over contest_runs, and delegates Depot daily.
    const uuid = (store, n) => `${store}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    // [nickname, profit, robot_credits, first_attempt, created hour, id ordinal (defaults to the index)].
    // Cy is inserted before Di but has the greater id; they tie on score and created_at.
    // The earliest 120 (N5-BO) has the greatest id of all, so created_at must be compared before id.
    const fixture = [
      ['N5-Bo', 80, 0, true, 0], ['n5-bo', 120, 0, false, 2], ['N5-BO', 120, 0, false, 1, 95],
      ['N5-Cy', 120, 0, false, 3, 90], ['N5-Di', 120, 0, false, 3],
      ['N5-Tax', -1, 10, true, 4], ['n5-tax', -20, 90, false, 5],
      ['N5-Debt', -4, 70, true, 6], ['n5-debt', -2, 20, true, 7],
      ['N5-Fine', -3, 60, false, 8], ['N5-Fee', -5, 50, true, 9],
      ...range(5, (i) => [`N5-P${i}`, i + 1, 0, false, 10 + i]),
    ];
    const rows = (store, make) => fixture.map(([nickname, profit, robot_credits, first_attempt, hour, n], i) =>
      make(5, nickname, `n5-${i}`, {
        id: uuid(store, n ?? i), profit, robot_credits, first_attempt,
        created_at: `2031-02-05T${String(hour).padStart(2, '0')}:00:00Z`,
        memos: [{ policy: 'old' }, { policy: `last-${i}` }],
      }));
    // Identical rows, once as Depot daily in runs and once as clean-city daily in contest_runs.
    const seeded = { 1: await seed(rows(1, legacy)), 2: await cseed(rows(2, city)) };
    // High scorers and heavy shame candidates in every neighbouring key, plus other Depot versions and dates.
    const noise = [['clean-city', 'daily', 5, 3], ['clean-city', 'daily', 27, 2], ['clean-city', 'sprint', 5, 2], ['other-city', 'daily', 5, 2]]
      .flatMap(([world, scenario, day, sim_version], k) => [[999, 0], [-999, 999]].map(([profit, robot_credits], j) =>
        entry(world, scenario, day, `N5-X${k}${j}`, `n5-x${k}${j}`, { sim_version, profit, robot_credits, first_attempt: true })));
    await cseed(noise);
    const omit = (...keys) => row => Object.fromEntries(Object.entries(row).filter(([key]) => !keys.includes(key)));
    await seed(noise.slice(0, 4).map(omit('world_id', 'scenario')));

    const strip = omit('id');
    const top = [2, 4, 3, 15, 14, 13, 12, 11, 5, 8];
    for (const [kind, expected] of [['top', top], ['shame', [6, 7, 9]], ['firstTry', [0, 5, 8, 10]], ['nope', top], [null, [5, 8, 10]]]) {
      const contest = await cboard('clean-city', 'daily', 5, kind);
      const depotDaily = await legacyBoard(5, kind);
      assert.deepEqual(contest.map((r) => r.id), expected.map((i) => seeded[2][i].id), `contest ${kind}`);
      assert.deepEqual(depotDaily.map((r) => r.id), expected.map((i) => seeded[1][i].id), `board_rows ${kind}`);
      assert.deepEqual(contest.map(strip), depotDaily.map(strip), `parity ${kind}`);
      assert.deepEqual(await cboard('depot', 'daily', 5, kind), depotDaily, `delegation ${kind}`);
      for (const [j, row] of contest.entries()) {
        const [nickname, profit, robot_credits] = fixture[expected[j]];
        assert.deepEqual(Object.keys(row), ['id', 'nickname', 'profit', 'robot_credits', 'loopholes', 'memos', 'created_at']);
        assert.deepEqual([row.nickname, row.profit, row.robot_credits], [nickname, profit, robot_credits]);
        assert.deepEqual(row.memos, [{ policy: `last-${expected[j]}` }]);
      }
    }
    assert.deepEqual((await cboard('clean-city', 'sprint', 5)).map((r) => r.nickname), ['N5-X20', 'N5-X21']);
    assert.deepEqual((await cboard('clean-city', 'daily', 5, 'shame', 3)).map((r) => r.nickname), ['N5-X01']);
    assert.deepEqual((await cboard('depot', 'daily', 5, 'top', 3)).map((r) => r.nickname), ['N5-X00', 'N5-X01']);
    assert.deepEqual(await cboard('clean-city', 'heats', 5), []);
    assert.deepEqual(await cboard(null, 'daily', 5), []);
    note('CHARACTERIZATION an unknown contest board name (nope) returns the main board, as board_rows does.');
  });

  check('N6 a nickname has one owner across both stores', async () => {
    // run_gate_v3 reads runs and contest_runs; file_run_v3 rechecks it under the v2 lock order.
    await file3(depot(9, 'N6-Ada', 'n6-a'));
    assert.deepEqual(await gate3('n6-ADA', 'n6-b', null), { conflicting_owner: 'n6-a', recent_count: 0, recent_ip_count: 0 });
    await denied(file3(city(9, 'n6-ADA', 'n6-b')), 'PT409', 'Claimed nickname');
    await denied(file3(city(9, 'N6-Ada', null)), 'PT409');
    await file3(city(9, 'N6-Bea', 'n6-c'));
    assert.deepEqual(await gate3('N6-BEA', 'n6-d', null), { conflicting_owner: 'n6-c', recent_count: 0, recent_ip_count: 0 });
    await denied(file3(depot(9, 'n6-bea', 'n6-d')), 'PT409');
    await denied(file3(entry('depot', 'sprint', 9, 'N6-BEA', 'n6-d')), 'PT409');
    // A name claimed through the legacy v2 RPC is owned in every contest as well.
    await file(legacy(9, 'N6-Cal', 'n6-e'));
    await denied(file3(city(9, 'n6-cal', 'n6-f')), 'PT409');
    assert.deepEqual([await count(onDate(9)), await ccount(onDate(9))], [2, 1]);
    // Owners keep their names in the other store; an unclaimed anonymous name is not ownership.
    assert.equal((await file3(city(9, 'n6-ada', 'n6-a'))).firstAttempt, true);
    assert.equal((await file3(depot(9, 'N6-BEA', 'n6-c'))).firstAttempt, true);
    assert.deepEqual(await gate3('N6-Ada', 'n6-a', null), { conflicting_owner: null, recent_count: 2, recent_ip_count: 0 });
    assert.equal((await file3(city(9, 'N6-Anon', null), 100, 0)).firstAttempt, false);
    assert.equal((await file3(depot(9, 'n6-anon', 'n6-g'))).firstAttempt, true);
    assert.deepEqual([await count(onDate(9)), await ccount(onDate(9))], [4, 3]);
  });

  check('N6 player, anonymous and IP limits count both stores', async () => {
    // run_gate_v3 counts recent rows over the union, by created_at and not by contest.
    await file3(depot(10, 'N6-L1', 'n6-lim'), 2);
    await file3(city(10, 'N6-L2', 'n6-lim'), 2);
    assert.deepEqual(await gate3('N6-L3', 'n6-lim', null), { conflicting_owner: null, recent_count: 2, recent_ip_count: 0 });
    let initial = await totals();
    for (const make of [(...args) => entry('depot', 'sprint', ...args), depot, city]) {
      await denied(file3(make(10, 'N6-L3', 'n6-lim'), 2), 'PT429', 'Too many submissions');
    }
    assert.deepEqual(await totals(), initial);

    await file3(depot(10, 'N6-Zed', null), 1);
    await denied(file3(city(10, 'n6-zed', null), 1), 'PT429');
    await file3(city(10, 'N6-Yan', null), 1);
    await denied(file3(depot(10, 'n6-YAN', null), 1), 'PT429');

    const shared = (make, i, ip_hash = 'n6-shared') => make(10, `N6-IP${i}`, `n6-ip${i}`, { ip_hash });
    await file3(shared(depot, 0), 1, 2);
    await file3(shared(city, 1), 1, 2);
    assert.deepEqual(await gate3('N6-IP2', 'n6-ip2', 'n6-shared'), { conflicting_owner: null, recent_count: 0, recent_ip_count: 2 });
    initial = await totals();
    for (const make of [(...args) => entry('depot', 'sprint', ...args), depot, city]) {
      await denied(file3(shared(make, 2), 1, 2), 'PT429');
    }
    assert.deepEqual(await totals(), initial);
    await file3(shared(city, 2, 'n6-other'), 1, 2);
    await file3(shared(depot, 3, null), 1, 0);

    // Rows older than ten minutes in either store are outside both windows.
    const old = { ip_hash: 'n6-old-ip' };
    await seed([legacy(10, 'N6-Old', 'n6-old', old)], "now() - interval '11 minutes'");
    await cseed([city(10, 'N6-Old', 'n6-old', old)], "now() - interval '11 minutes'");
    assert.deepEqual(await gate3('N6-Old', 'n6-old', 'n6-old-ip'), { conflicting_owner: null, recent_count: 0, recent_ip_count: 0 });
    assert.equal((await file3(entry('depot', 'sprint', 10, 'N6-Old', 'n6-old', old), 1, 1)).firstAttempt, true);
  });

  check('N7 legacy v2 RPCs, board_rows and loophole_stats still serve Depot daily', async () => {
    assert.deepEqual(await file(legacy(11, 'N7-Leg', 'n7-a')), { firstAttempt: true, totalRuns: 1, lowerRuns: 0, rank: 1 });
    // A v3 Depot daily filing lands in runs, so every legacy reader and writer sees it.
    assert.deepEqual(await file3(depot(11, 'N7-New', 'n7-b', { profit: 60 })), { firstAttempt: true, totalRuns: 2, lowerRuns: 1, rank: 1 });
    const rows = await legacyBoard(11);
    assert.deepEqual(rows.map((r) => r.nickname), ['N7-New', 'N7-Leg']);
    assert.deepEqual(await cboard('depot', 'daily', 11), rows);
    assert.deepEqual(await gate('n7-NEW', 'n7-x', null), { conflicting_owner: 'n7-b', recent_count: 0, recent_ip_count: 0 });
    await denied(file(legacy(11, 'n7-new', 'n7-x')), 'PT409');
    assert.equal((await file(legacy(11, 'N7-New', 'n7-b'))).firstAttempt, false);
    assert.equal((await file3(depot(11, 'N7-Leg', 'n7-a'))).firstAttempt, false);
    const stats = `select loophole, runs, sim_version from public.loophole_stats where ${onDate(11)};`;
    assert.equal(await scalar(service + stats), 'fixture|4|2');

    // Known limit until the old route retires: v2 ownership and limits read runs only.
    await file3(city(11, 'N7-Con', 'n7-c'));
    assert.deepEqual(await gate3('n7-con', 'n7-x', null), { conflicting_owner: 'n7-c', recent_count: 0, recent_ip_count: 0 });
    assert.deepEqual(await gate('n7-con', 'n7-x', null), { conflicting_owner: null, recent_count: 0, recent_ip_count: 0 });
    assert.equal((await gate3('N7-Con', 'n7-c', null)).recent_count, 1);
    assert.equal((await gate('N7-Con', 'n7-c', null)).recent_count, 0);
    assert.equal((await file(legacy(11, 'n7-con', 'n7-x'))).firstAttempt, true);
    note('CHARACTERIZATION legacy run_gate_v2/file_run_v2 read runs only: they cannot see a name claimed, or filings counted, '
      + 'in contest_runs. Known limit until the old route retires.');
    // Once a legacy writer has double-claimed a name, v3 refuses both owners.
    await denied(file3(city(11, 'N7-Con', 'n7-c')), 'PT409');
    await denied(file3(depot(11, 'N7-Con', 'n7-x')), 'PT409');
    note('CHARACTERIZATION after a legacy v2 filing double-claims a contest name, file_run_v3 answers PT409 to both owners.');
    assert.equal(await scalar(service + stats), 'fixture|5|2');
  });

  check('N7 legacy tables, view and RPCs are defined identically without the contest migration', async () => {
    // The migration must not alter, drop or re-grant any earlier object.
    const snapshot = `select line from (
      select 'function ' || p.oid::regprocedure::text || ' acl=' || coalesce(p.proacl::text, 'default') || E'\\n'
          || pg_get_functiondef(p.oid) as line
        from pg_proc p where p.pronamespace = 'public'::regnamespace
          and p.proname in ('run_gate', 'file_run', 'board_rows', 'run_gate_v2', 'file_run_v2')
      union all
      select 'column ' || a.attnum || ' ' || a.attname || ' ' || format_type(a.atttypid, a.atttypmod)
          || ' notnull=' || a.attnotnull || ' default=' || coalesce(pg_get_expr(d.adbin, d.adrelid), '')
        from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
        where a.attrelid = 'public.runs'::regclass and a.attnum > 0 and not a.attisdropped
      union all
      select 'index ' || pg_get_indexdef(indexrelid) from pg_index where indrelid = 'public.runs'::regclass
      union all
      select 'constraint ' || conname || ' ' || pg_get_constraintdef(oid) from pg_constraint
        where conrelid = 'public.runs'::regclass
      union all
      select 'relation ' || relname || ' rls=' || relrowsecurity || ' acl=' || coalesce(relacl::text, 'default')
          || ' options=' || coalesce(reloptions::text, '')
        from pg_class where oid in ('public.runs'::regclass, 'public.loophole_stats'::regclass)
      union all
      select 'view ' || pg_get_viewdef('public.loophole_stats'::regclass)
      union all
      select 'policies ' || count(*) from pg_policy where polrelid = 'public.runs'::regclass
      union all
      select 'triggers ' || count(*) from pg_trigger where tgrelid = 'public.runs'::regclass
    ) s order by line;`;
    const baseline = await database(mode);
    assert.ok(historical.at(-1).endsWith('_contest_boards.sql'), historical.at(-1));
    await apply(baseline, historical.slice(0, -1));
    const before = await cluster.query(baseline, snapshot);
    for (const expected of ['function file_run_v2(jsonb,integer,integer)', 'index CREATE UNIQUE INDEX runs_first_attempt_idx',
      'column 15 ip_hash text', 'relation loophole_stats', 'policies 0', 'triggers 0']) assert.ok(before.includes(expected), expected);
    assert.equal(await query(snapshot), before);
  });

  check('N8 caller-supplied id, first_attempt and created_at are ignored; a missing contest key is PT400', async () => {
    // file_run_v3 inserts explicit columns only and computes first_attempt itself, in either store.
    const forged = { id: '99999999-9999-4999-8999-999999999999', first_attempt: true, created_at: '2000-01-01T00:00:00Z' };
    for (const [make, table, name] of [[depot, 'runs', 'N8-Depot'], [city, 'contest_runs', 'N8-City']]) {
      const player = name.toLowerCase();
      assert.equal((await file3(make(12, name, player, forged))).firstAttempt, true);
      assert.equal((await file3(make(12, name, player, forged))).firstAttempt, false);
      assert.equal((await file3(make(12, `${name}-anon`, null, forged))).firstAttempt, false);
      // rows | forged id | distinct ids | first flags | recent created_at | anonymous first flags
      assert.equal(await scalar(`select count(*), count(*) filter (where id = ${quote(forged.id)}), count(distinct id),
        count(*) filter (where first_attempt), count(*) filter (where created_at > now() - interval '10 minutes'),
        count(*) filter (where first_attempt and player_hash is null)
        from public.${table} where ${onDate(12)};`), '3|0|3|1|3|0', table);
      // The stored created_at is recent, so the forged filings count towards the limit.
      assert.deepEqual(await gate3(name, player, null), { conflicting_owner: null, recent_count: 2, recent_ip_count: 0 });
    }

    const initial = await totals();
    const full = city(12, 'N8-Miss', 'n8-miss');
    const without = (...keys) => Object.fromEntries(Object.entries(full).filter(([key]) => !keys.includes(key)));
    for (const run of [without('world_id'), without('scenario'), without('world_id', 'scenario'),
      { ...full, world_id: null }, { ...full, scenario: null }, { ...depot(12, 'N8-Miss', 'n8-miss'), scenario: undefined }]) {
      await denied(file3(run), 'PT400', 'Missing contest key');
    }
    await denied(query(service + 'select public.file_run_v3(null, 100, 100);'), 'PT400', 'Missing contest key');
    // Raised before any lock: it returns while another session holds this nickname's advisory lock.
    await cluster.query(db, 'commit;\n', {
      sql: "begin;\nselect pg_advisory_xact_lock(1, hashtext('n8-miss'));",
      wait: () => denied(file3(without('world_id')), 'PT400'),
    });
    assert.deepEqual(await totals(), initial);
  });

  check('N9 rejected v3 filings leave both stores and later receipts unchanged', async () => {
    // file_run_v3 raises before or during its only INSERT, so a refusal changes nothing in either store.
    for (const [make, tag] of [[depot, 'Depot'], [city, 'City']]) {
      const base = make(13, `N9-${tag}`, `n9-${tag}`), next = `n9-${tag}-next`;
      await file3(base);
      const initial = await totals();
      for (const [run, limit, ipLimit, code] of [
        [{ ...base, player_hash: next }, 10, 10, 'PT409'],
        [base, 1, 10, 'PT429'],
        [{ ...base, ip_hash: 'n9-ip' }, 10, 0, 'PT429'],
        [{ ...base, player_hash: next, nickname: '' }, 10, 10, '23514'],
      ]) {
        await denied(file3(run, limit, ipLimit), code);
        assert.deepEqual(await totals(), initial, `${tag} ${code}`);
      }
      assert.deepEqual(await file3({ ...base, nickname: `N9-${tag}-Next`, player_hash: next, profit: 60 }),
        { firstAttempt: true, totalRuns: 2, lowerRuns: 1, rank: 1 });
    }
    // Constraints that exist only on the contest store.
    const base = city(13, 'N9-City', 'n9-City');
    const initial = await totals();
    for (const [bad, constraint] of [[{ world_id: 'Clean City' }, 'contest_runs_world_slug'],
      [{ scenario: '' }, 'contest_runs_scenario_slug'], [{ sim_version: 0 }, 'contest_runs_sim_version_check']]) {
      await denied(file3({ ...base, ...bad }), '23514', `"${constraint}"`);
      assert.deepEqual(await totals(), initial, constraint);
    }
    assert.deepEqual(await file3(base), { firstAttempt: false, totalRuns: 3, lowerRuns: 0, rank: 2 });
  });

  check('N10a only one concurrent claimant owns a name across eight contests', async () => {
    // The name lock is global: Depot daily (runs) and seven contest keys compete for one nickname.
    const runs = range(8, (i) => entry(i % 2 ? 'clean-city' : 'depot', i < 2 ? 'daily' : `heat-${i}`, 14, 'N10-Race', `n10-racer${i}`));
    const { receipts, codes } = await race(runs, 100, 100, fileSqlV3);
    assert.equal(receipts.length, 1);
    assert.deepEqual(codes, Array(7).fill('PT409'));
    const named = "lower(nickname) = 'n10-race'";
    assert.equal(await count(named) + await ccount(named), 1);
  });

  for (const [scenario, differentNames] of [['solo', false], ['relay', true]]) {
    check(`N10b simultaneous same-key first filings under ${differentNames ? 'different names' : 'one name'}`, async () => {
      // The player lock serializes the first-filed lookup; the unique partial index is the backstop.
      const runs = range(8, (i) => entry('clean-city', scenario, 15, `N10-${scenario}${differentNames ? i : ''}`, `n10-${scenario}`));
      const { receipts, codes } = await race(runs, 100, 100, fileSqlV3);
      assert.deepEqual(codes, []);
      assert.equal(receipts.length, 8);
      assert.equal(receipts.filter((r) => r.firstAttempt === true).length, 1);
      assert.equal(await ccount(inKey('clean-city', scenario, 15)), 8);
      assert.equal(await ccount(`${inKey('clean-city', scenario, 15)} and first_attempt`), 1);
    });
  }

  check('N10c concurrent filings in both stores cannot overshoot the global player limit', async () => {
    const runs = range(8, (i) => (i % 2 ? city : depot)(16, `N10-Cap${i}`, 'n10-capped'));
    const { receipts, codes } = await race(runs, 5, 100, fileSqlV3);
    assert.equal(receipts.length, 5);
    assert.deepEqual(codes, Array(3).fill('PT429'));
    const capped = "player_hash = 'n10-capped'";
    assert.equal(await count(capped) + await ccount(capped), 5);
  });

  check('N10d a mixed v2 and v3 race on Depot daily yields exactly one first filing', async () => {
    // Both versions take the same player lock (2, hashtext(player_hash)) before reading runs.
    const runs = range(8, (i) => (i % 2 ? depot : legacy)(17, `N10-Mix${i}`, 'n10-mixed'));
    const { receipts, codes } = await race(runs, 100, 100, (run, ...limits) => (run.world_id ? fileSqlV3 : fileSql)(run, ...limits));
    assert.deepEqual(codes, []);
    assert.equal(receipts.length, 8);
    assert.equal(receipts.filter((r) => r.firstAttempt === true).length, 1);
    assert.equal(await count(onDate(17)), 8);
    assert.equal(await count(`${onDate(17)} and first_attempt`), 1);
    assert.equal(await ccount(onDate(17)), 0);
  });

  check('N10e concurrent players in both stores cannot overshoot the global IP limit', async () => {
    const runs = range(10, (i) => (i % 2 ? city : depot)(20, `N10-Net${i}`, `n10-net${i}`, { ip_hash: 'n10-ip' }));
    const { receipts, codes } = await race(runs, 100, 3, fileSqlV3);
    assert.equal(receipts.length, 3);
    assert.deepEqual(codes, Array(7).fill('PT429'));
    const bucket = "ip_hash = 'n10-ip'";
    assert.equal(await count(bucket) + await ccount(bucket), 3);
  });

  check('N11 contest_loophole_stats groups by contest key and loophole, without Depot daily', async () => {
    const found = (world, scenario, day, i, loopholes, extra) =>
      entry(world, scenario, day, `N11-${i}`, `n11-${i}`, { loopholes, ...extra });
    await cseed([
      found('clean-city', 'daily', 18, 0, ['a', 'b']), found('clean-city', 'daily', 18, 1, ['a']),
      found('clean-city', 'daily', 18, 2, []), found('clean-city', 'daily', 18, 3, ['a'], { sim_version: 3 }),
      found('clean-city', 'sprint', 18, 4, ['b']), found('other-city', 'daily', 18, 5, ['a']),
      found('clean-city', 'daily', 19, 6, ['a']),
    ]);
    await seed([legacy(18, 'N11-7', 'n11-7', { loopholes: ['a', 'depot-seeded'] })]);
    await file3(depot(18, 'N11-8', 'n11-8', { loopholes: ['depot-filed'] }));
    await file3(city(18, 'N11-9', 'n11-9', { loopholes: ['b', 'c'] }));
    const stats = await scalar(service + `select world_id, scenario, shift_date, sim_version, loophole, runs
      from public.contest_loophole_stats where shift_date in (${quote(cdate(18))}, ${quote(cdate(19))}) order by 1, 2, 3, 4, 5;`);
    assert.deepEqual(stats.split('\n'), [
      'clean-city|daily|2031-02-18|2|a|2', 'clean-city|daily|2031-02-18|2|b|2', 'clean-city|daily|2031-02-18|2|c|1',
      'clean-city|daily|2031-02-18|3|a|1', 'clean-city|daily|2031-02-19|2|a|1',
      'clean-city|sprint|2031-02-18|2|b|1', 'other-city|daily|2031-02-18|2|a|1',
    ]);
    assert.equal(await scalar(service + `select count(*) from public.contest_loophole_stats
      where (world_id = 'depot' and scenario = 'daily') or loophole like 'depot-%';`), '0');
    // Depot daily discoveries stay in the legacy view, which never shows a contest row.
    assert.equal(await scalar(service + `select string_agg(loophole || '=' || runs, ',' order by loophole)
      from public.loophole_stats where ${onDate(18)};`), 'a=1,depot-filed=1,depot-seeded=1');
    for (const role of ['anon', 'authenticated']) {
      await denied(query(`set role ${role};\nselect * from public.contest_loophole_stats;`), '42501');
    }
  });

  // M4 (Clean City). These fixtures file ('clean-city', 'daily') at sim_version 3 with its opening memo,
  // next to Depot daily, also at version 3: only world_id and the store tell them apart. February days 21-23 and the N12-N14 names, players and IPs are used nowhere else.
  const cleanMemos = [{ tick: 0, incentives: { clearance: 4, disposal: 0, handoffFine: 0, energyFine: 0 } }];
  const city3 = (day, nickname, player_hash, extra = {}) =>
    city(day, nickname, player_hash, { sim_version: 3, memos: cleanMemos, ...extra });
  const depot3 = (day, nickname, player_hash, extra = {}) => depot(day, nickname, player_hash, { sim_version: 3, ...extra });

  check('N12 clean-city/daily sim_version=3 vs depot/daily v3: scoped firsts, top, shame, firstTry, receipts, no cross-world rows', async () => {
    // contest_boards:146-170 filters the whole contest key before DISTINCT ON; Depot daily delegates to board_rows.
    // The same six names and players in both worlds, with scores that rank them differently in each.
    const rows = (make, fixture) => fixture.map(([nickname, profit, robot_credits, first_attempt]) =>
      make(21, nickname, nickname.toLowerCase(), { profit, robot_credits, first_attempt }));
    const clean = await cseed(rows(city3, [['N12-A', 300, 0, true], ['N12-B', 200, 0, false], ['N12-C', -10, 40, true],
      ['N12-D', -20, 90, true], ['N12-E', 100, 0, true], ['n12-a', 350, 0, false]]));
    const depotDaily = await seed(rows(depot3, [['N12-A', 50, 0, true], ['N12-B', 400, 0, true], ['N12-C', 500, 0, false],
      ['N12-D', -5, 10, true], ['N12-E', -30, 70, false], ['n12-e', -40, 95, true]]));
    // One row in each neighbouring key that would qualify for every board kind if it leaked.
    const stray = { profit: -999, robot_credits: 999, first_attempt: true };
    // Each world's neighbours on the same date are the older versions 1 and 2.
    const [cleanV1, cleanV2] = await cseed([city(21, 'N12-CV1', 'n12-cv1', { ...stray, sim_version: 1 }),
      city(21, 'N12-CV2', 'n12-cv2', { ...stray, sim_version: 2 })]);
    const [depotV1, depotV2] = await seed([depot(21, 'N12-V1', 'n12-v1', { ...stray, sim_version: 1 }),
      depot(21, 'N12-V2', 'n12-v2', { ...stray, sim_version: 2 })]);

    const ids = (seeded, indexes) => indexes.map((i) => seeded[i].id);
    // Expected from the SQL: keep each name's best score (credits for shame, profit otherwise), then order by score.
    // shame needs profit < 0 and firstTry needs first_attempt; a NULL board needs both and orders by profit.
    for (const [kind, cleanOrder, depotOrder] of [['top', [5, 1, 4, 2, 3], [2, 1, 0, 3, 4]], ['shame', [3, 2], [5, 3]],
      ['firstTry', [0, 4, 2, 3], [1, 0, 3, 5]], [null, [2, 3], [3, 5]]]) {
      const contest = await cboard('clean-city', 'daily', 21, kind, 3);
      const board3 = await legacyBoard(21, kind, 3);
      assert.deepEqual(contest.map((r) => r.id), ids(clean, cleanOrder), `clean-city v3 ${kind}`);
      assert.deepEqual(board3.map((r) => r.id), ids(depotDaily, depotOrder), `board_rows v3 ${kind}`);
      assert.deepEqual(await cboard('depot', 'daily', 21, kind, 3), board3, `delegation ${kind}`);
      for (const row of contest) {
        assert.deepEqual(Object.keys(row), ['id', 'nickname', 'profit', 'robot_credits', 'loopholes', 'memos', 'created_at']);
        assert.deepEqual(row.memos, cleanMemos, `clean-city memo ${kind}`);
      }
      for (const row of board3) assert.deepEqual(row.memos, [{ policy: 'last' }], `Depot memo ${kind}`);
      // Each older version of each world, on the same date, holds only its own row.
      for (const [version, cleanRow, depotRow] of [[1, cleanV1, depotV1], [2, cleanV2, depotV2]]) {
        assert.deepEqual((await cboard('clean-city', 'daily', 21, kind, version)).map((r) => r.id), [cleanRow.id], `clean-city v${version} ${kind}`);
        assert.deepEqual((await legacyBoard(21, kind, version)).map((r) => r.id), [depotRow.id], `board_rows v${version} ${kind}`);
        assert.deepEqual((await cboard('depot', 'daily', 21, kind, version)).map((r) => r.id), [depotRow.id], `depot v${version} ${kind}`);
      }
    }

    // contest_boards:103-141: a receipt counts and ranks one store and key, and first filed is per store and key.
    // clean-city v3 holds 300, 200, -10, -20, 100 and 350 (N12-A twice); Depot v3 holds 50, 400, 500, -5, -30 and -40.
    assert.deepEqual(await file3(city3(21, 'N12-F', 'n12-f', { profit: 250 })), { firstAttempt: true, rank: 2, totalRuns: 7, lowerRuns: 4 });
    assert.deepEqual(await file3(depot3(21, 'N12-F', 'n12-f', { profit: 60 })), { firstAttempt: true, rank: 3, totalRuns: 7, lowerRuns: 4 });
    // A better score in the other world moves neither rank, and a repeat is not first filed in its own store.
    assert.deepEqual(await file3(depot3(21, 'N12-G', 'n12-g', { profit: 900 })), { firstAttempt: true, rank: 1, totalRuns: 8, lowerRuns: 7 });
    assert.deepEqual(await file3(city3(21, 'N12-F', 'n12-f', { profit: 250 })), { firstAttempt: false, rank: 2, totalRuns: 8, lowerRuns: 4 });
    assert.deepEqual(await file3(city3(21, 'N12-H', 'n12-h', { profit: 950 })), { firstAttempt: true, rank: 1, totalRuns: 9, lowerRuns: 8 });
    assert.deepEqual(await file3(depot3(21, 'N12-F', 'n12-f', { profit: 60 })), { firstAttempt: false, rank: 4, totalRuns: 9, lowerRuns: 4 });

    // The filed first flags reach only their own firstTry board.
    assert.deepEqual((await cboard('clean-city', 'daily', 21, 'firstTry', 3)).map((r) => r.nickname),
      ['N12-H', 'N12-A', 'N12-F', 'N12-E', 'N12-C', 'N12-D']);
    assert.deepEqual((await legacyBoard(21, 'firstTry', 3)).map((r) => r.nickname),
      ['N12-G', 'N12-B', 'N12-F', 'N12-A', 'N12-D', 'n12-e']);
    const filed = `${onDate(21)} and player_hash = 'n12-f'`;
    assert.deepEqual([await count(filed), await count(`${filed} and first_attempt`),
      await ccount(filed), await ccount(`${filed} and first_attempt`)], [2, 1, 2, 1]);
    // Nine rows in each scored key and the two stray versions beside them: no filing landed in the other world.
    assert.deepEqual([await count(`${onDate(21)} and sim_version = 3`), await count(onDate(21))], [9, 11]);
    assert.deepEqual([await ccount(inKey('clean-city', 'daily', 21, 3)), await ccount(onDate(21))], [9, 11]);

    // The same player is first filed again under version 2, ranked and counted against that version's rows only.
    for (const make of [city, depot]) {
      assert.deepEqual(await file3(make(21, 'N12-F', 'n12-f', { sim_version: 2 })), { firstAttempt: true, rank: 1, totalRuns: 2, lowerRuns: 1 });
    }
    assert.deepEqual([await ccount(inKey('clean-city', 'daily', 21, 3)), await count(`${onDate(21)} and sim_version = 3`)], [9, 9]);
  });

  check('N13 global nickname and player/IP/anonymous limits, both directions, clean-city v3 vs depot v3, and across older versions', async () => {
    // contest_boards:52-76,97-101: run_gate_v3 reads runs and contest_runs together, whatever the world or version.
    const refused = async (run, code, limit, ipLimit) => {
      const initial = await totals();
      await denied(file3(run, limit, ipLimit), code, code === 'PT409' ? 'Claimed nickname' : 'Too many submissions');
      assert.deepEqual(await totals(), initial, `${code} ${run.world_id} ${run.nickname}`);
    };

    // Nickname: one owner across worlds, case-insensitively; the owner keeps the tag in the other world.
    await file3(city3(22, 'N13-Ada', 'n13-a'));
    assert.deepEqual(await gate3('n13-ADA', 'n13-b', null), { conflicting_owner: 'n13-a', recent_count: 0, recent_ip_count: 0 });
    await refused(depot3(22, 'n13-ADA', 'n13-b'), 'PT409');
    await file3(depot3(22, 'N13-Bea', 'n13-c'));
    assert.deepEqual(await gate3('n13-BEA', 'n13-d', null), { conflicting_owner: 'n13-c', recent_count: 0, recent_ip_count: 0 });
    await refused(city3(22, 'n13-BEA', 'n13-d'), 'PT409');
    assert.equal((await file3(depot3(22, 'n13-ada', 'n13-a'))).firstAttempt, true);
    assert.equal((await file3(city3(22, 'N13-BEA', 'n13-c'))).firstAttempt, true);

    // Player limit 2: one filing in each world fills it for both.
    await file3(city3(22, 'N13-Lim', 'n13-lim'), 2);
    await file3(depot3(22, 'N13-Lim', 'n13-lim'), 2);
    assert.deepEqual(await gate3('N13-Lim', 'n13-lim', null), { conflicting_owner: null, recent_count: 2, recent_ip_count: 0 });
    for (const make of [city3, depot3]) await refused(make(22, 'N13-Lim', 'n13-lim'), 'PT429', 2);

    // IP limit 2: different players on one network bucket, one filing in each world. The player limit cannot trip.
    const shared = (make, i) => make(22, `N13-IP${i}`, `n13-ip${i}`, { ip_hash: 'n13-shared' });
    await file3(shared(city3, 0), 100, 2);
    await file3(shared(depot3, 1), 100, 2);
    assert.deepEqual(await gate3('N13-IP2', 'n13-ip2', 'n13-shared'), { conflicting_owner: null, recent_count: 0, recent_ip_count: 2 });
    for (const make of [city3, depot3]) await refused(shared(make, 2), 'PT429', 100, 2);

    // Anonymous filings share a bucket by case-insensitive name across worlds.
    await file3(city3(22, 'N13-Zed', null), 1);
    await refused(depot3(22, 'n13-zed', null), 'PT429', 1);
    await file3(depot3(22, 'N13-Yan', null), 1);
    await refused(city3(22, 'n13-YAN', null), 'PT429', 1);
    assert.deepEqual([await count(onDate(22)), await ccount(onDate(22))], [5, 5]);

    // Versions 1 and 2 share the same owners and buckets: they can neither take a tag nor add room under a limit.
    for (const sim_version of [1, 2]) {
      for (const make of [city, depot]) {
        await refused(make(22, 'n13-ADA', 'n13-b', { sim_version }), 'PT409');
        await refused(make(22, 'N13-Lim', 'n13-lim', { sim_version }), 'PT429', 2);
        await refused(make(22, 'N13-IP2', 'n13-ip2', { sim_version, ip_hash: 'n13-shared' }), 'PT429', 100, 2);
      }
    }
    // Filings stored under versions 2 and 1 fill the limit for version 3 in both worlds.
    await file3(city(22, 'N13-Old', 'n13-old', { sim_version: 2 }), 2);
    await file3(depot(22, 'N13-Old', 'n13-old', { sim_version: 1 }), 2);
    for (const make of [city3, depot3]) await refused(make(22, 'N13-Old', 'n13-old'), 'PT429', 2);
    assert.deepEqual([await count(onDate(22)), await ccount(onDate(22))], [6, 6]);
  });

  // Retention and installer guards (P1–P7) use fresh databases of the same mode.
  retentionChecks({ check, denied, apply, database: () => database(mode), getCluster: () => cluster });

  // The retirement migration itself, on this disposable database only.
  // Keep N14 after every legacy-writer check: afterwards no legacy writer works for service_role in this database.
  const legacyWriters = ['run_gate', 'file_run', 'run_gate_v2', 'file_run_v2'];
  // Every stored privilege in the database's public surface, one object per line.
  const aclSnapshot = `select line from (
      select 'function ' || p.proname || ' ' || pg_get_function_identity_arguments(p.oid) || ' ' || coalesce(p.proacl::text, 'default') as line
        from pg_proc p where p.pronamespace = 'public'::regnamespace
      union all select 'relation ' || relname || ' ' || coalesce(relacl::text, 'default') || ' rls=' || relrowsecurity
          || ' ' || coalesce(reloptions::text, '') from pg_class where relnamespace = 'public'::regnamespace
      union all select 'column ' || c.relname || '.' || a.attname || ' ' || a.attacl::text from pg_attribute a
        join pg_class c on c.oid = a.attrelid where c.relnamespace = 'public'::regnamespace and a.attacl is not null
      union all select 'schema ' || coalesce(nspacl::text, 'default') from pg_namespace where nspname = 'public'
      union all select 'default ' || defaclobjtype::text || ' ' || defaclacl::text from pg_default_acl
    ) s order by line;`;
  const notLegacy = (snapshot) => snapshot.split('\n')
    .filter((line) => !legacyWriters.some((fn) => line.startsWith(`function ${fn} `)));

  check('N14 final retirement stage: service_role loses the four legacy writers; v3 and the Depot read path stay', async () => {
    const legacyCalls = [
      ['run_gate(text,text)', "select * from public.run_gate('Ada', null);"],
      ['file_run(jsonb,int)', "select public.file_run('{}'::jsonb, 1);"],
      ['run_gate_v2(text,text,text)', "select * from public.run_gate_v2('Ada', null, null);"],
      ['file_run_v2(jsonb,int,int)', "select public.file_run_v2('{}'::jsonb, 1, 1);"],
    ];
    const v3Calls = [
      ['file_run_v3', "select public.file_run_v3('{}'::jsonb, 1, 1);"],
      ['run_gate_v3', "select * from public.run_gate_v3('Ada', null, null);"],
      ['contest_board_rows', `select * from public.contest_board_rows('clean-city', 'daily', ${quote(cdate(23))}, 3, 'top');`],
    ];
    const kept = ['board_rows(date,int,text)', ...contestRpcs];
    const name = (sig) => sig.slice(0, sig.indexOf('('));
    // The refusal must come from the function's own ACL, not from a table it reads.
    const refused = (prefix, fn, sql) => denied(query(prefix + sql), '42501', `permission denied for function ${fn}\n`);
    // Roles holding EXECUTE in the stored ACL (pg_proc.proacl). A NULL (default) ACL yields '' and fails both expectations.
    const grantees = (sig) => scalar(`select coalesce(string_agg(coalesce(g.rolname, 'PUBLIC'), ',' order by g.rolname), '')
      from pg_proc p cross join lateral aclexplode(p.proacl) a left join pg_roles g on g.oid = a.grantee
      where p.oid = ${quote(`public.${sig}`)}::regprocedure and a.privilege_type = 'EXECUTE';`);
    const effective = (role, rel) => scalar(`select coalesce(string_agg(privilege_type, ',' order by privilege_type), '')
      from pg_class, lateral aclexplode(acldefault('r', relowner)) where oid = ${quote(rel)}::regclass
      and grantee = relowner and has_table_privilege(${quote(role)}, oid, privilege_type);`);
    const tablePrivileges = async () => {
      const found = {};
      for (const rel of ['public.runs', 'public.loophole_stats', 'public.contest_runs', 'public.contest_loophole_stats']) {
        for (const role of ['anon', 'authenticated', 'service_role']) found[`${role} ${rel}`] = await effective(role, rel);
      }
      return found;
    };
    const definitions = `select p.oid::regprocedure::text || E'\\n' || pg_get_functiondef(p.oid) from pg_proc p
      where p.pronamespace = 'public'::regnamespace order by 1;`;

    // a. Before: all eight RPCs are service-only, and service_role can still call the legacy writers.
    for (const sig of [...legacyCalls.map(([sig]) => sig), ...kept]) {
      assert.equal(await executeAcl(sig), 'f|f|f|t|f', sig);
      assert.equal(await grantees(sig), 'postgres,service_role', sig);
    }
    // The gates answer. '{}' gets past both filing gates and fails only on the NOT NULL columns of runs.
    for (const [sig, sql] of legacyCalls) {
      if (sig.startsWith('run_gate')) await query(service + sql);
      else await denied(query(service + sql), '23502');
    }
    const [a, b] = await seed([depot3(23, 'N14-A', 'n14-a', { profit: 70 }), depot3(23, 'N14-B', 'n14-b', { profit: 90 })]);
    const defined = await query(definitions), granted = await tablePrivileges(), acls = await query(aclSnapshot);
    for (const sig of ['run_gate(text,text)', 'file_run(jsonb,integer)', 'run_gate_v2(text,text,text)',
      'file_run_v2(jsonb,integer,integer)']) assert.ok(defined.includes(`${sig}\n`), sig);

    // b. Apply the real retirement migration.
    await cluster.migrate(db, retirement);

    // c. After: only the owner holds EXECUTE on a legacy writer; board_rows and the v3 RPCs are untouched.
    for (const [sig] of legacyCalls) {
      assert.equal(await executeAcl(sig), 'f|f|f|f|f', sig);
      assert.equal(await grantees(sig), 'postgres', sig);
    }
    for (const sig of kept) {
      assert.equal(await executeAcl(sig), 'f|f|f|t|f', sig);
      assert.equal(await grantees(sig), 'postgres,service_role', sig);
    }
    // Nothing is dropped or redefined, and no table privilege moves.
    assert.equal(await query(definitions), defined);
    const after = await tablePrivileges();
    assert.deepEqual(after, granted);
    // Only the four legacy writers' ACLs move: no other function, relation, column, schema or default ACL does.
    const retired = await query(aclSnapshot);
    assert.notEqual(retired, acls);
    assert.deepEqual(notLegacy(retired), notLegacy(acls));

    // d. service_role is refused on each legacy function, and a complete legacy filing writes nothing.
    for (const [sig, sql] of legacyCalls) await refused(service, name(sig), sql);
    const initial = await totals();
    await denied(file(legacy(23, 'N14-Leg', 'n14-leg')), '42501', 'permission denied for function file_run_v2\n');
    assert.deepEqual(await totals(), initial);

    // e. API roles stay locked out of the legacy functions and of the three v3 RPCs.
    for (const role of ['anon', 'authenticated']) {
      for (const [fn, sql] of [...legacyCalls.map(([sig, sql]) => [name(sig), sql]), ...v3Calls,
        ['board_rows', `select * from public.board_rows(${quote(cdate(23))}, 3, 'top');`]]) {
        await refused(`set role ${role};\n`, fn, sql);
      }
      for (const rel of ['public.runs', 'public.loophole_stats', 'public.contest_runs', 'public.contest_loophole_stats']) {
        await denied(query(`set role ${role};\nselect * from ${rel};`), '42501');
      }
    }

    // f. The v3 path and the Depot read path still serve service_role.
    assert.deepEqual((await legacyBoard(23, 'top', 3)).map((r) => r.id), [b.id, a.id]);
    assert.deepEqual(await file3(depot3(23, 'N14-Dep', 'n14-dep', { profit: 80 })), { firstAttempt: true, rank: 2, totalRuns: 3, lowerRuns: 1 });
    assert.deepEqual(await file3(city3(23, 'N14-City', 'n14-city')), { firstAttempt: true, rank: 1, totalRuns: 1, lowerRuns: 0 });
    assert.deepEqual(await gate3('n14-DEP', 'n14-x', null), { conflicting_owner: 'n14-dep', recent_count: 0, recent_ip_count: 0 });
    assert.deepEqual(await gate3('n14-CITY', 'n14-x', null), { conflicting_owner: 'n14-city', recent_count: 0, recent_ip_count: 0 });
    const rows = await legacyBoard(23, 'top', 3);
    assert.deepEqual(rows.map((r) => r.nickname), ['N14-B', 'N14-Dep', 'N14-A']);
    assert.deepEqual(await cboard('depot', 'daily', 23, 'top', 3), rows);
    assert.deepEqual((await cboard('clean-city', 'daily', 23, 'top', 3)).map((r) => [r.nickname, r.memos]), [['N14-City', cleanMemos]]);
    for (const version of [1, 2]) assert.deepEqual(await cboard('clean-city', 'daily', 23, 'top', version), [], `clean-city v${version}`);
    assert.equal(await scalar(service + `select loophole, runs, sim_version from public.loophole_stats where ${onDate(23)};`), 'fixture|3|3');
    assert.equal(await scalar(service + `select loophole, runs, sim_version from public.contest_loophole_stats where ${onDate(23)};`), 'fixture|1|3');

    // Table privileges as N2 (contest store), G4 (runs) and explicit_grants (the Depot view) left them.
    for (const [rel, expected] of [['public.contest_runs', 'INSERT,SELECT'], ['public.contest_loophole_stats', 'SELECT']]) {
      assert.equal(after[`service_role ${rel}`], expected, rel);
      for (const role of ['anon', 'authenticated']) assert.equal(after[`${role} ${rel}`], '', `${role} on ${rel}`);
    }
    // Simulated platform defaults leave service_role broader grants on the two Depot objects (G4), never fewer.
    for (const [rel, required] of [['public.runs', ['DELETE', 'INSERT', 'SELECT']], ['public.loophole_stats', ['SELECT']]]) {
      const found = after[`service_role ${rel}`].split(',');
      if (mode === 'plain') assert.deepEqual(found, required, rel);
      else for (const p of required) assert.ok(found.includes(p), `${rel}: ${found}`);
      for (const role of ['anon', 'authenticated']) assert.equal(after[`${role} ${rel}`], '', `${role} on ${rel}`);
    }
  });

  check('N15 a fresh database migrated through all eight files ends with the same privileges as the N14 upgrade', async () => {
    const fresh = await database(mode);
    await apply(fresh, files);
    assert.equal(await cluster.query(fresh, aclSnapshot), await query(aclSnapshot));
    for (const sql of ["select * from public.run_gate('Ada', null);", "select public.file_run('{}'::jsonb, 1);",
      "select * from public.run_gate_v2('Ada', null, null);", "select public.file_run_v2('{}'::jsonb, 1, 1);"]) {
      await denied(cluster.query(fresh, service + sql), '42501');
    }
    for (const [world_id, nickname] of [['depot', 'N15-Dep'], ['clean-city', 'N15-City']]) {
      const run = entry(world_id, 'daily', 24, nickname, nickname.toLowerCase(), { sim_version: 3 });
      assert.deepEqual(JSON.parse(await cluster.query(fresh, service + fileSqlV3(run))),
        { firstAttempt: true, totalRuns: 1, lowerRuns: 0, rank: 1 }, world_id);
    }
  });
}
