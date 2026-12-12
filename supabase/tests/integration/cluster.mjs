import { execFile, spawn, spawnSync } from 'node:child_process';
import { randomBytes, randomInt } from 'node:crypto';
import { lstatSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const tools = ['initdb', 'pg_ctl', 'postgres', 'psql'];

// ps renders both ["-D", data] and ["-D " + data] identically. Check the native
// NUL-delimited arguments as well. Only an exit status leaves this helper.
const exactDataArg = String.raw`/usr/bin/perl -e '
  use strict;
  my ($pid, $data) = @ARGV;
  my @args;
  if ($^O eq "darwin") {
    # Darwin __sysctl(CTL_KERN, KERN_PROCARGS2, pid): argc, exec path, padding, argv.
    my $buf = "\0" x 262144;
    my $len = pack("J", length($buf));
    exit 1 if syscall(202, pack("i3", 1, 49, $pid), 3, $buf, $len, 0, 0) != 0;
    my $used = unpack("J", $len);
    exit 1 unless $used > 4 && $used < length($buf);
    substr($buf, $used) = "";
    my $argc = unpack("i", $buf);
    exit 1 unless $argc >= 3 && $argc < $used;
    pos($buf) = 4;
    exit 1 unless $buf =~ m{\G([^\0]+)\0+}gc && $1 =~ m{(?:\A|/)postgres\z};
    for (1 .. $argc) {
      exit 1 unless $buf =~ /\G([^\0]*)\0/gc;
      push @args, $1;
    }
  } elsif ($^O eq "linux") {
    exit 1 unless (readlink("/proc/$pid/exe") // "") =~ m{/postgres\z};
    open my $fh, "<:raw", "/proc/$pid/cmdline" or exit 1;
    local $/; @args = split /\0/, <$fh>;
  } else { exit 1; }
  for (my $i = 1; $i + 1 < @args; $i++) {
    exit 0 if $args[$i] eq "-D" && $args[$i+1] eq $data;
  }
  exit 1;
' "$pid" "$data" >/dev/null 2>&1`;

// Exactly one decision procedure for the synchronous owner and the EOF watchdog.
// It reports evidence; only its caller may retain or remove the directory.
const confirmStop = `
trap '' HUP INT TERM
pgctl=$1 data=$2 root=$3
present() { [ -e "$1" ] || [ -L "$1" ]; }
owns_postmaster() {
  [ -f "$pidfile" ] && [ ! -L "$pidfile" ] && IFS= read -r pid < "$pidfile" || return 1
  case "$pid" in ''|*[!0-9]*) return 1 ;; esac
  [ "$pid" -gt 1 ] 2>/dev/null || return 1
  comm=$(ps -p "$pid" -o comm= 2>/dev/null) || return 1
  case "$comm" in postgres|*/postgres) ;; *) return 1 ;; esac
  args=$(ps -ww -p "$pid" -o args= 2>/dev/null) || return 1
  case " $args " in *" -D $data "*) ;; *) return 1 ;; esac
  ${exactDataArg} || return 1
  IFS= read -r current < "$pidfile" && [ "$current" = "$pid" ]
}
ctl() {
  /usr/bin/env -i PATH="$(dirname "$pgctl"):/usr/bin:/bin" LANG=C LC_ALL=C TZ=UTC HOME="$root" \
    PGSERVICEFILE=/dev/null PGPASSFILE=/dev/null PGSYSCONFDIR=/dev/null PGSSLMODE=disable PGCONNECT_TIMEOUT=5 \
    "$pgctl" -D "$data" "$@" >/dev/null 2>&1
}
confirm() {
  reason='' stop=skipped status=0
  phase=$(cat "$root/phase") || phase=unknown
  pidfile="$data/postmaster.pid"
  case "$phase" in
    created|running|closing) printf 'closing\\n' > "$root/phase" || reason='cannot record closing;' ;;
    *) reason="unsafe phase=$phase;" ;;
  esac
  if present "$pidfile"; then
    if owns_postmaster; then
      stop=0; ctl -m immediate -w -t 30 stop || stop=$?
      [ "$stop" = 0 ] || reason="$reason pg_ctl stop failed;"
    else
      status=skipped; reason="$reason postmaster identity mismatch;"
    fi
  fi
  if [ "$status" != skipped ]; then
    ctl status || status=$?
    if [ "$status" != 3 ] && { [ "$status" != 4 ] || present "$data"; }; then
      reason="$reason pg_ctl status uncertain;"
    fi
  fi
  if present "$data/postmaster.pid"; then reason="$reason postmaster.pid remains;"; fi
  [ -n "$reason" ] || return 0
  printf 'root=%s\\ndata=%s\\nphase=%s\\nreason=%s\\nstop=%s status=%s\\ntimestamp=%s\\n' \
    "$root" "$data" "$phase" "$reason" "$stop" "$status" "$(date -u +%FT%TZ)"
  return 1
}`;

// Only the cluster owner holds the write end. No JS handler needs to run for EOF.
function startWatchdog(pgCtl, data, root, temp, keep) {
  const script = `
${confirmStop}
if IFS= read -r reply && [ "$reply" = done ]; then exit 0; fi
case "$3" in
  "\${4%/}"/bi-it-*/*) exit 1 ;;
  "\${4%/}"/bi-it-*) ;;
  *) exit 1 ;;
esac
[ -d "$root" ] && [ ! -L "$root" ] && ! present "$root/RETAINED.txt" || exit 0
if report=$(confirm); then
  ${keep ? ':' : 'rm -rf -- "$root"'}
else
  printf '%s\\n' "$report" > "$root/RETAINED.txt"
  exit 1
fi
`;
  return spawn('/bin/sh', ['-c', script, 'bi-it-watchdog', pgCtl, data, root, temp], {
    stdio: ['pipe', 'ignore', 'ignore'], env: { PATH: '/usr/bin:/bin' },
  });
}

function environment(binDir, root) {
  return {
    PATH: binDir + ':/usr/bin:/bin', LANG: 'C', LC_ALL: 'C', TZ: 'UTC', HOME: root,
    PGSERVICEFILE: '/dev/null', PGPASSFILE: '/dev/null', PGSYSCONFDIR: '/dev/null',
    PGSSLMODE: 'disable', PGCONNECT_TIMEOUT: '5',
  };
}

// A checkpoint holds a live psql session at a known SQL boundary, without sleeps.
function execute(file, args, env, { input = '', timeout, checkpoint } = {}) {
  return new Promise((resolve, reject) => {
    const marker = `bi_ready_${randomBytes(12).toString('hex')}\n`;
    let checkpointError;
    const child = execFile(file, args, { env, timeout, killSignal: 'SIGKILL' }, (error, stdout, stderr) => {
      if (checkpointError) return reject(checkpointError);
      if (error) return reject(Object.assign(error, { stdout, stderr }));
      resolve(checkpoint ? stdout.replace(marker, '') : stdout);
    });
    child.stdin.on('error', (error) => {
      // ON_ERROR_STOP can close the pipe before Node finishes writing.
      if (error.code !== 'EPIPE') {
        checkpointError = error;
        child.kill('SIGKILL');
      }
    });
    if (!checkpoint) {
      child.stdin.end(input);
      return;
    }

    let buffer = '';
    function onData(chunk) {
      buffer += chunk;
      if (!buffer.includes(marker)) return;
      child.stdout.off('data', onData);
      Promise.resolve().then(checkpoint.wait).then(() => {
        if (!child.stdin.destroyed) child.stdin.end(input);
      }, (error) => {
        checkpointError = error;
        child.kill('SIGKILL');
      });
    }
    child.stdout.on('data', onData);
    child.stdin.write(`${checkpoint.sql ?? ''}\n\\echo ${marker}`);
  });
}

async function executable(file) {
  try {
    await fs.access(file, fs.constants.X_OK);
    return (await fs.stat(file)).isFile();
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'EACCES'].includes(error.code)) return false;
    throw error;
  }
}

export async function preflight() {
  let binDir = process.env.PG_BIN_DIR;
  if (binDir === undefined) {
    for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
      if (path.isAbsolute(dir) && await executable(path.join(dir, 'initdb'))) {
        binDir = dir;
        break;
      }
    }
  }
  const hint = 'Set PG_BIN_DIR to the absolute directory containing initdb, pg_ctl, postgres and psql (e.g. /opt/homebrew/opt/postgresql@17/bin)';
  if (!binDir || !path.isAbsolute(binDir) || binDir.includes(':')) throw new Error(hint);
  for (const tool of tools) {
    if (!await executable(path.join(binDir, tool))) throw new Error(`Missing executable ${path.join(binDir, tool)}. ${hint}`);
  }
  // There is not yet a cluster root. Give the version-only probe an inert HOME.
  const version = (await execute(path.join(binDir, 'postgres'), ['--version'], environment(binDir, '/dev/null'))).trim();
  const major = Number(/^postgres \(PostgreSQL\) (\d+)\./.exec(version)?.[1]);
  if (!(major >= 15)) throw new Error(`PostgreSQL 15+ required (target 17.12); PG_BIN_DIR=${binDir} reported: ${version}`);
  return { binDir, version };
}

async function exists(file) {
  try {
    await fs.lstat(file);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

export async function clusterRoots(temp = tmpdir()) {
  return (await fs.readdir(temp, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory() && entry.name.startsWith('bi-it-'))
    .map((entry) => entry.name).sort();
}

export function guardCleanupRoot(root, temp = tmpdir()) {
  if (path.dirname(root) !== temp || !root.startsWith(path.join(temp, 'bi-it-'))) {
    throw new Error(`Unsafe cleanup path: ${root}`);
  }
}

export function cleanupCluster(root, pgCtl, { keep = false, done } = {}) {
  guardCleanupRoot(root);
  const entry = lstatSync(root, { throwIfNoEntry: false });
  if (!entry) return;
  if (!entry.isDirectory()) throw new Error(`Unsafe cleanup path: ${root}`);
  const retained = path.join(root, 'RETAINED.txt'), data = path.join(root, 'data');
  if (lstatSync(retained, { throwIfNoEntry: false })) throw new Error(`Already retained: ${root}`);
  const result = spawnSync('/bin/sh', ['-c', `${confirmStop}\nconfirm`, 'bi-it-cleanup', pgCtl, data, root], {
    env: { PATH: '/usr/bin:/bin' }, encoding: 'utf8',
  });
  if (result.status !== 0) {
    const report = result.stdout || `root=${root}\ndata=${data}\nreason=confirmation failed: ${result.error ?? result.signal ?? result.status}\nstop=unknown status=unknown\ntimestamp=${new Date().toISOString()}\n`;
    writeFileSync(retained, report, { flag: 'wx' });
    throw new Error(`Retained: ${report.trim()}`);
  }
  done?.();
  if (keep) console.log(`BI_IT_KEEP=1: kept ${root}`);
  else rmSync(root, { recursive: true });
}

export async function startCluster() {
  const { binDir, version } = await preflight();
  const temp = tmpdir();
  // Never let libpq parse the socket as a host list or the GUC as config syntax.
  if (!/^\/[a-zA-Z0-9_./-]*$/.test(temp) || path.resolve(temp) !== temp) {
    throw new Error(`Unsafe Unix socket parent: ${temp}`);
  }
  const existing = (await clusterRoots(temp)).length;
  if (existing) console.log(`NOTE: ${existing} existing bi-it-* directories in ${temp}; leaving them untouched.`);
  // Allocate and install the process handlers in the same event-loop turn.
  const root = mkdtempSync(path.join(temp, 'bi-it-'));
  const data = path.join(root, 'data');
  const phase = (value) => writeFileSync(path.join(root, 'phase'), `${value}\n`);
  const socket = path.join(root, 's');
  const env = environment(binDir, root);
  const databases = new Set(['postgres']);
  const pgCtl = path.join(binDir, 'pg_ctl');
  const keep = process.env.BI_IT_KEEP === '1';
  const ctl = (...args) => execute(pgCtl, ['-D', data, ...args], env);
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  let watchdog, port, started = false, closed = false;

  function close() {
    if (closed) return;
    try {
      cleanupCluster(root, pgCtl, { keep, done: () => watchdog?.stdin?.end('done\n') });
    } finally {
      closed = true;
      if (watchdog?.stdin && !watchdog.stdin.writableEnded) watchdog.stdin.end();
      process.off('exit', cleanupSync);
      for (const signal of signals) process.off(signal, onSignal);
    }
  }

  function cleanupSync() {
    try {
      close();
    } catch (error) {
      console.error(`Cleanup failed for ${root}: ${error.message}`);
      process.exitCode = 1;
    }
  }

  function onSignal(signal) {
    try {
      cleanupSync();
    } finally {
      // Even under a test runner, let the original signal determine termination.
      process.removeAllListeners(signal);
      process.kill(process.pid, signal);
    }
  }

  for (const signal of signals) process.prependListener(signal, onSignal);
  process.on('exit', cleanupSync);

  function psql(db, sql, file, checkpoint) {
    if (!started || closed || !databases.has(db)) throw new Error('Not an active harness database');
    const args = ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-h', socket,
      '-p', String(port), '-U', 'postgres', '-d', db, '-v', 'VERBOSITY=verbose'];
    if (file) args.push('-1', '-f', file);
    return execute(path.join(binDir, 'psql'), args, env, { input: sql, timeout: 30_000, checkpoint });
  }

  try {
    phase('created');
    watchdog = startWatchdog(pgCtl, data, root, temp, keep);
    // Fail before initdb if the backstop could not be launched.
    await new Promise((resolve, reject) => {
      watchdog.once('error', reject);
      watchdog.once('spawn', resolve);
    });
    watchdog.unref();
    watchdog.stdin.unref();
    await fs.chmod(root, 0o700);
    port = randomInt(49152, 65536);
    const socketFile = path.join(socket, `.s.PGSQL.${port}`);
    if (Buffer.byteLength(socketFile) >= 100) throw new Error(`Unix socket path too long: ${socketFile}`);
    await fs.mkdir(socket, { mode: 0o700 });
    if (await exists(socketFile)) throw new Error(`Socket already exists: ${socketFile}`);
    phase('initdb');
    await execute(path.join(binDir, 'initdb'),
      ['-D', data, '-U', 'postgres', '-A', 'trust', '-E', 'UTF8', '--locale=C', '--no-sync'], env);
    await fs.appendFile(path.join(data, 'postgresql.conf'), `
listen_addresses = ''
unix_socket_directories = '${socket}'
port = ${port}
unix_socket_permissions = 0700
max_connections = 50
fsync = off
synchronous_commit = off
full_page_writes = off
logging_collector = off
timezone = 'UTC'
`);
    phase('starting');
    await ctl('-l', path.join(root, 'server.log'), '-w', '-t', '60', 'start');
    started = true;
    const settings = await psql('postgres', `show listen_addresses;
show data_directory;
show unix_socket_directories;
show port;
show server_version_num;
`);
    const [listen, actualData, actualSocket, actualPort, num] = settings.trimEnd().split('\n');
    if (listen !== '' || actualData !== data || actualSocket !== socket || actualPort !== String(port) ||
        !/^\d+$/.test(num) || Number(num) < 150000) {
      throw new Error(`Refusing unverified cluster; SHOW returned ${JSON.stringify(settings)}`);
    }
    phase('running');
    console.log(`PostgreSQL server: ${version} (server_version_num=${num})`);
    await psql('postgres', `create role anon nologin noinherit;
create role authenticated nologin noinherit;
create role service_role nologin noinherit bypassrls;
grant usage on schema public to anon, authenticated, service_role;`);
    return {
      root,
      watchdogPid: watchdog.pid,
      close,
      async createDatabase() {
        const db = `bi_it_${randomBytes(4).toString('hex')}`;
        await psql('postgres', `create database ${db};`);
        databases.add(db);
        return db;
      },
      query: (db, sql, checkpoint) => psql(db, sql, undefined, checkpoint),
      migrate: (db, file) => psql(db, '', file),
    };
  } catch (error) {
    try {
      await close();
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], `${error.message}\nCleanup failed for ${root}: ${cleanupError.message}`);
    }
    throw error;
  }
}
