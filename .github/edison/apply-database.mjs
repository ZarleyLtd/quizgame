// Applies one pull request's database change. Run by apply-database.yml, always from main.
// Edison's copy is templates/apply-database.mjs; tests are in Edison's tests/apply-database.test.js.
//
// The run's log is public. A database error can quote rows, so only errors about names, syntax and
// permissions are shown in full (see publicError).
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export class Refused extends Error {}

const MIGRATION = /^supabase\/migrations\/\d{14}_([a-z0-9_]+)\.sql$/;

// changes: [{ status, path }] from git, for everything under supabase/.
export function planChange(changes, mainFiles, { schema, fn }) {
  const migrations = [];
  let deploy = false;
  const used = new Set(mainFiles.map((path) => (MIGRATION.exec(path) || [])[1]).filter(Boolean));
  for (const { status, path } of changes) {
    if (path.startsWith('supabase/migrations/')) {
      if (status !== 'A') throw new Refused(`${path} is already on main, so it may have run. Put the change in a new migration.`);
      const name = (MIGRATION.exec(path) || [])[1];
      if (!name) throw new Refused(`${path} is not named like 20270102120000_${schema}_what_it_does.sql.`);
      if (!name.startsWith(schema + '_')) throw new Refused(`${path}: the name after the date must start with ${schema}_, because every app shares one migration history.`);
      if (used.has(name)) throw new Refused(`There is already a migration named ${name}. Give the new one another name.`);
      used.add(name);
      migrations.push({ path, name });
    } else if (path.startsWith('supabase/functions/_shared/') || path.startsWith(`supabase/functions/${fn}/`)) {
      deploy = true;
    } else {
      throw new Refused(`${path} can't be applied from here. Only new migrations and ${fn} can. Do this one from a PC session.`);
    }
  }
  if (!migrations.length && !deploy) throw new Refused('This pull request has no database or server change to apply.');
  migrations.sort((a, b) => (a.path < b.path ? -1 : 1));
  return { migrations, deploy };
}

// Another pull request that is live on the server but not on main: applying this one would undo its server code.
export function appliedElsewhere(runs, openPulls, pull) {
  const open = new Set(openPulls.map(Number));
  for (const run of runs) {
    const number = Number((/^Apply #(\d+) /.exec(run.display_title || '') || [])[1]);
    if (run.conclusion === 'success' && number !== Number(pull) && open.has(number)) return number;
  }
  return 0;
}

export const fingerprint = (sql) => 'edison:' + createHash('sha256').update(sql.replace(/\r\n/g, '\n')).digest('hex');
const literal = (text) => "'" + text.replace(/'/g, "''") + "'";

// history: [{ name, createdBy }] already in the shared history.
export function pending(migrations, history) {
  return migrations.filter(({ name, sql }) => {
    const rows = history.filter((row) => row.name === name);
    if (!rows.length) return true;
    if (rows.some((row) => row.createdBy.startsWith('edison:') && row.createdBy !== fingerprint(sql))) {
      throw new Refused(`${name} has already been applied, and was edited afterwards. Put the change in a new migration.`);
    }
    return false; // applied by an earlier run, or from a PC session
  });
}

// Each migration runs inside EXECUTE, where Postgres refuses "commit" and "rollback", so a migration can't end the
// transaction early and leave half a change behind. Quoting it also keeps psql from reading it as its own commands.
export function migrationSql(migrations, now = new Date()) {
  const lines = ['\\set ON_ERROR_STOP on', '\\set VERBOSITY verbose', 'set standard_conforming_strings = on;', 'begin;'];
  migrations.forEach(({ name, sql }, index) => {
    if (sql.includes('\0')) throw new Refused(`${name} is not a text file.`);
    const tag = '$edison_' + randomBytes(8).toString('hex') + '$';
    const version = new Date(now.getTime() + index * 1000).toISOString().replace(/\D/g, '').slice(0, 14);
    lines.push(`do ${tag} begin execute ${literal(sql)}; end ${tag};`);
    lines.push(`insert into supabase_migrations.schema_migrations (version, name, statements, created_by) values ('${version}', ${literal(name)}, array[${literal(sql)}], '${fingerprint(sql)}');`);
  });
  lines.push("notify pgrst, 'reload schema';", 'commit;', '');
  return lines.join('\n');
}

export function publicError(stderr) {
  const found = /^(?:psql:[^\n]*?: )?(?:ERROR|FATAL):\s+([0-9A-Z]{5}): ([^\n]*)/m.exec(stderr || '');
  if (!found) return 'Could not connect to the database, or psql failed.';
  const [, code, message] = found;
  if (/^(42|0A|25|55|57)/.test(code)) return `Postgres refused the migration: ${message} (${code}). Nothing was changed.`;
  return `Postgres refused the migration with code ${code}. Nothing was changed. The details stay out of this public log, because they can include data.`;
}

// Supabase's own certificate authority, from the project's database settings. Public, valid to April 2031.
const SUPABASE_CA = `
-----BEGIN CERTIFICATE-----
MIIDxDCCAqygAwIBAgIUbLxMod62P2ktCiAkxnKJwtE9VPYwDQYJKoZIhvcNAQEL
BQAwazELMAkGA1UEBhMCVVMxEDAOBgNVBAgMB0RlbHdhcmUxEzARBgNVBAcMCk5l
dyBDYXN0bGUxFTATBgNVBAoMDFN1cGFiYXNlIEluYzEeMBwGA1UEAwwVU3VwYWJh
c2UgUm9vdCAyMDIxIENBMB4XDTIxMDQyODEwNTY1M1oXDTMxMDQyNjEwNTY1M1ow
azELMAkGA1UEBhMCVVMxEDAOBgNVBAgMB0RlbHdhcmUxEzARBgNVBAcMCk5ldyBD
YXN0bGUxFTATBgNVBAoMDFN1cGFiYXNlIEluYzEeMBwGA1UEAwwVU3VwYWJhc2Ug
Um9vdCAyMDIxIENBMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAqQXW
QyHOB+qR2GJobCq/CBmQ40G0oDmCC3mzVnn8sv4XNeWtE5XcEL0uVih7Jo4Dkx1Q
DmGHBH1zDfgs2qXiLb6xpw/CKQPypZW1JssOTMIfQppNQ87K75Ya0p25Y3ePS2t2
GtvHxNjUV6kjOZjEn2yWEcBdpOVCUYBVFBNMB4YBHkNRDa/+S4uywAoaTWnCJLUi
cvTlHmMw6xSQQn1UfRQHk50DMCEJ7Cy1RxrZJrkXXRP3LqQL2ijJ6F4yMfh+Gyb4
O4XajoVj/+R4GwywKYrrS8PrSNtwxr5StlQO8zIQUSMiq26wM8mgELFlS/32Uclt
NaQ1xBRizkzpZct9DwIDAQABo2AwXjALBgNVHQ8EBAMCAQYwHQYDVR0OBBYEFKjX
uXY32CztkhImng4yJNUtaUYsMB8GA1UdIwQYMBaAFKjXuXY32CztkhImng4yJNUt
aUYsMA8GA1UdEwEB/wQFMAMBAf8wDQYJKoZIhvcNAQELBQADggEBAB8spzNn+4VU
tVxbdMaX+39Z50sc7uATmus16jmmHjhIHz+l/9GlJ5KqAMOx26mPZgfzG7oneL2b
VW+WgYUkTT3XEPFWnTp2RJwQao8/tYPXWEJDc0WVQHrpmnWOFKU/d3MqBgBm5y+6
jB81TU/RG2rVerPDWP+1MMcNNy0491CTL5XQZ7JfDJJ9CCmXSdtTl4uUQnSuv/Qx
Cea13BX2ZgJc7Au30vihLhub52De4P/4gonKsNHYdbWjg7OWKwNv/zitGDVDB9Y2
CMTyZKG3XEu5Ghl1LEnI3QmEKsqaCLv12BnVjbkSeZsMnevJPs1Ye6TjjJwdik5P
o/bKiIz+Fq8=
-----END CERTIFICATE-----
`.trimStart();

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...options });
  if (result.error) throw result.error;
  return result;
}

function git(...args) {
  const result = run('git', args);
  if (result.status !== 0) throw new Error(`git ${args[0]} failed: ${result.stderr.trim()}`);
  return result.stdout;
}

function github(path) {
  const result = run('gh', ['api', `repos/${process.env.GITHUB_REPOSITORY}/${path}`]);
  if (result.status !== 0) throw new Error(`GitHub did not answer for ${path.split('?')[0]}.`);
  return JSON.parse(result.stdout);
}

export function check(env = process.env, api = github) {
  const { PULL, COMMIT, APP_SCHEMA: schema, APP_FUNCTION: fn, GITHUB_REPOSITORY: repo } = env;
  if (!/^\d{1,9}$/.test(PULL || '') || !/^[0-9a-f]{40}$/.test(COMMIT || '')) throw new Refused('Give a pull request number and a full commit.');
  const pull = api(`pulls/${PULL}`);
  if (pull.state !== 'open') throw new Refused(`Pull request #${PULL} is not open.`);
  if (pull.base.ref !== 'main') throw new Refused(`Pull request #${PULL} is not for main.`);
  if (!pull.head.repo || pull.head.repo.full_name !== repo) throw new Refused(`Pull request #${PULL} comes from another repository.`);
  if (pull.head.sha !== COMMIT) throw new Refused(`Pull request #${PULL} has changed since it was reviewed. Look at it again, then apply.`);

  const runs = api('actions/workflows/apply-database.yml/runs?status=success&per_page=100').workflow_runs;
  const other = appliedElsewhere(runs, api('pulls?state=open&per_page=100').map((item) => item.number), PULL);
  if (other) throw new Refused(`Pull request #${other} has been applied but not merged. Merge or close it first, or this would undo its server change.`);

  git('fetch', '--quiet', 'origin', COMMIT);
  const base = git('merge-base', 'HEAD', COMMIT).trim();
  if (git('diff', '--name-only', base, 'HEAD', '--', 'supabase/').trim()) {
    throw new Refused('main has newer database or server changes than this pull request. Send it to the agent to bring it up to date with main.');
  }
  const changes = git('diff', '--name-status', '--no-renames', '-z', base, COMMIT, '--', 'supabase/').split('\0').filter(Boolean);
  const list = [];
  for (let i = 0; i < changes.length; i += 2) list.push({ status: changes[i], path: changes[i + 1] });
  const mainFiles = git('ls-tree', '-r', '--name-only', '-z', 'HEAD', 'supabase/migrations/').split('\0');
  // A link could pull a file from the runner into the deployed function.
  if (git('ls-tree', '-r', COMMIT, 'supabase/').split('\n').some((line) => line && !line.startsWith('100'))) throw new Refused('The supabase folder contains a link. Use ordinary files only.');
  const plan = planChange(list, mainFiles, { schema, fn });
  for (const item of plan.migrations) item.sql = git('show', `${COMMIT}:${item.path}`);
  console.log(`Pull request #${PULL} at ${COMMIT.slice(0, 7)}`);
  for (const item of plan.migrations) console.log(`  new migration: ${item.name}`);
  console.log(plan.deploy ? `  server function: ${fn}` : '  server function: no change');
  return plan;
}

function migrate() {
  const { migrations } = check();
  if (!migrations.length) return console.log('No migrations to run.');
  if (!process.env.DEPLOY_PASSWORD) throw new Refused('The DEPLOY_PASSWORD secret is missing from the supabase-live environment.');
  const folder = mkdtempSync(join(tmpdir(), 'apply-'));
  const ca = join(folder, 'ca.crt');
  writeFileSync(ca, SUPABASE_CA);
  const psql = (input) => {
    const result = run('psql', ['--no-psqlrc', '--quiet', '--tuples-only', '--no-align', '--file', '-'], {
      input,
      env: {
        PATH: process.env.PATH,
        PGHOST: 'aws-0-eu-west-1.pooler.supabase.com', PGPORT: '5432', PGDATABASE: 'postgres',
        PGUSER: `${process.env.APP_SCHEMA}_deploy.${process.env.PROJECT_REF}`, PGPASSWORD: process.env.DEPLOY_PASSWORD,
        PGSSLMODE: 'verify-full', PGSSLROOTCERT: ca, PGCONNECT_TIMEOUT: '20', PGCLIENTENCODING: 'UTF8'
      }
    });
    if (result.status !== 0) throw new Refused(publicError(result.stderr));
    return result.stdout;
  };
  try {
    const names = migrations.map((item) => `'${item.name}'`).join(',');
    const history = psql(`\\set ON_ERROR_STOP on\n\\set VERBOSITY verbose\nselect name || '|' || case when created_by like 'edison:%' then created_by else '' end from supabase_migrations.schema_migrations where name in (${names});\n`)
      .split('\n').filter(Boolean).map((line) => ({ name: line.split('|')[0], createdBy: line.slice(line.indexOf('|') + 1) }));
    const todo = pending(migrations, history);
    if (!todo.length) return console.log('The migrations have already been applied.');
    psql(migrationSql(todo));
    for (const item of todo) console.log(`Applied ${item.name}.`);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

function deploy() {
  const plan = check();
  const { APP_FUNCTION: fn, PROJECT_REF: ref, COMMIT } = process.env;
  if (!plan.deploy) return console.log('No server change to deploy.');
  if (!process.env.SUPABASE_ACCESS_TOKEN) throw new Refused('The SUPABASE_ACCESS_TOKEN secret is missing from the supabase-live environment.');
  // The reviewed function code, with main's own config.
  rmSync('supabase/functions', { recursive: true, force: true });
  git('checkout', COMMIT, '--', 'supabase/functions');
  const result = run('supabase', ['functions', 'deploy', fn, '--no-verify-jwt', '--use-api', '--project-ref', ref], { stdio: 'inherit' });
  if (result.status !== 0) throw new Refused(`${fn} was not deployed. Any migration has been applied; applying again skips it and retries the deploy.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const step = { check, migrate, deploy }[process.argv[2]];
    if (!step) throw new Error('Use check, migrate or deploy.');
    step();
  } catch (error) {
    // Edison shows this line on the ticket.
    console.log(`::error::${error.message.replace(/%/g, '%25').replace(/\r?\n/g, ' ')}`);
    process.exitCode = 1;
  }
}
