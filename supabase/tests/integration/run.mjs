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

const migrationDir = fileURLToPath(new URL('../../migrations/', import.meta.url));
const service = 'set role service_role;\n';
const quote = (s) => s === null ? 'NULL' : `'${String(s).replaceAll("'", "''")}'`;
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

function fileSql(run, limit = 100, ipLimit = 100) {
  return `select public.file_run_v2(${quote(JSON.stringify(run))}::jsonb, ${limit}, ${ipLimit});`;
}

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

let cluster, files;

async function database(mode) {
  const db = await cluster.createDatabase();
  if (mode === 'platform-defaults') {
    await cluster.query(db, ['tables', 'functions', 'sequences'].map((kind) =>
      `alter default privileges in schema public grant all on ${kind} to anon, authenticated, service_role;`
    ).join('\n'));
  }
  return db;
}

async function apply(db, migrations = files) {
  for (const file of migrations) await cluster.migrate(db, file);
}

describe('Leaderboard SQL', () => {
  before(async () => {
    files = (await readdir(migrationDir, { withFileTypes: true }))
      .filter((entry) => entry.isFile() && entry.name.endsWith('.sql'))
      .map((entry) => path.join(migrationDir, entry.name)).sort();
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

  check('M1 all six migrations apply in filename order', async () => {
    assert.equal(files.length, 6);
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

  check('G1 API roles cannot read tables/view or insert runs', async () => {
    // explicit_grants:2-3 followed by lock_runs:5-6.
    for (const role of ['anon', 'authenticated']) {
      for (const sql of ['select * from public.runs;', 'select * from public.loophole_stats;', 'insert into public.runs default values;']) {
        await denied(query(`set role ${role};\n${sql}`), '42501');
      }
    }
  });

  check('G2/G3 all five RPCs are service-only, including PUBLIC ACLs', async () => {
    // harden_runs:93-96; ip_rate_limit:71-74. Default function ACLs include PUBLIC execute.
    for (const sig of ['run_gate(text,text)', 'file_run(jsonb,int)', 'board_rows(date,int,text)',
      'run_gate_v2(text,text,text)', 'file_run_v2(jsonb,int,int)']) {
      const acl = await scalar(`select has_function_privilege('public', oid, 'EXECUTE'),
        has_function_privilege('anon', oid, 'EXECUTE'), has_function_privilege('authenticated', oid, 'EXECUTE'),
        has_function_privilege('service_role', oid, 'EXECUTE'),
        exists(select from aclexplode(coalesce(proacl, acldefault('f', proowner))) where grantee = 0 and privilege_type = 'EXECUTE')
        from pg_proc where oid = ${quote(`public.${sig}`)}::regprocedure;`);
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
  async function race(runs, limit = 100, ipLimit = 100) {
    assert.ok(runs.length > 0 && runs.length <= 12);
    let ready = 0, release;
    const gate = new Promise((resolve) => { release = resolve; });
    const checkpoint = { sql: service, wait() { if (++ready === runs.length) release(); return gate; } };
    const outcomes = await Promise.allSettled(runs.map((run) =>
      cluster.query(db, fileSql(run, limit, ipLimit), checkpoint).then(JSON.parse)));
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
}
