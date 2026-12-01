import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const runner = fileURLToPath(new URL('../action/release.js', import.meta.url))
const setup = fileURLToPath(new URL('../action/setup-codecs.sh', import.meta.url))

async function fixture(t) {
  const workspace = await mkdtemp(join(tmpdir(), 'dictasset-action-test-'))
  t.after(() => rm(workspace, { recursive: true, force: true }))

  const bin = join(workspace, 'bin')
  const old = join(workspace, 'old build')
  const out = join(workspace, 'current')
  const scratch = join(workspace, 'temp')
  await Promise.all([bin, old, out, scratch].map(path => mkdir(path)))

  const bytes = Array.from({ length: 300 }, (_, i) =>
    createHash('sha256').update(String(i)).digest('hex'),
  ).join('\n')
  await writeFile(join(old, 'app-12345678.js'), bytes)
  await writeFile(join(out, 'app-ABCDEFGH.js'), bytes + '!')

  const env = {
    PATH: bin + ':' + process.env.PATH,
    DICTASSET_OUT_DIR: 'current',
    RUNNER_TEMP: scratch,
  }

  return {
    bin,
    old,
    out,
    scratch,
    workspace,
    env,
    run: overrides =>
      exec(process.execPath, [runner], { cwd: workspace, env: { ...env, ...overrides } }),
    manifest: async () => JSON.parse(await readFile(join(out, 'dictasset.json'))),
  }
}

async function executable(path, text) {
  await writeFile(path, text)
  await chmod(path, 0o755)
}

test('release action seeds, upgrades from local history, and safely retries', async t => {
  const action = await fixture(t)

  await action.run()
  const first = await action.manifest()
  assert.ok(first.assets[0].registration)
  assert.equal(first.assets[0].variants.length, 0)

  const env = {
    DICTASSET_PREVIOUS: 'old build\nmissing',
    DICTASSET_REPORT: 'report.json',
  }
  await action.run(env)
  const second = await action.manifest()
  assert.ok(
    JSON.parse(await readFile(join(action.workspace, 'report.json'))).variantBytes > 0,
  )
  assert.deepEqual(
    second.assets[0].variants.map(v => v.encoding),
    ['dcb', 'dcz'],
  )

  await action.run(env)
  assert.deepEqual(await action.manifest(), second)
  assert.deepEqual(await readdir(action.scratch), [])

  await writeFile(join(action.old, 'dictasset.json'), 'invalid')
  await assert.rejects(action.run(env))
  assert.deepEqual(await action.manifest(), second)
})

test('release action chooses older stable tags and skips missing images, cleaning every created container', async t => {
  const action = await fixture(t)
  const log = join(action.workspace, 'docker-log')

  await executable(
    join(action.bin, 'git'),
    `#!/bin/sh
printf '%s\\n' v1.2.9 v1.1.0 v1.3.0-rc.1 v1.10.0 v9.0.0 v2.0.0 v1.11.0
`,
  )

  await executable(
    join(action.bin, 'docker'),
    `#!/bin/sh
echo "$*" >> "$DOCKER_TEST_LOG"
case "$1" in
  create)
    case "$*" in
      *v1.11.0*) echo aaaaaaaaaaaa ;;
      *v1.10.0*) exit 1 ;;
      *copy-failure*) echo bbbbbbbbbbbb ;;
      *) exit 9 ;;
    esac ;;
  cp)
    case "$*" in
      *aaaaaaaaaaaa:/etc/example/web/.*) cp -R "$OLD_RELEASE/." "$3" ;;
      *) exit 1 ;;
    esac ;;
  rm) exit 0 ;;
  *) exit 8 ;;
esac
`,
  )

  await action.run({
    DOCKER_TEST_LOG: log,
    OLD_RELEASE: action.old,
    DICTASSET_PREVIOUS_IMAGES: 'example/ui:copy-failure',
    DICTASSET_IMAGE: 'example/ui',
    DICTASSET_IMAGE_PATH: '/etc/example/web',
    DICTASSET_RELEASE_TAG: 'v2.0.0-rc.1',
  })

  assert.equal((await action.manifest()).assets[0].variants.length, 2)

  const calls = await readFile(log, 'utf8')
  assert.match(calls, /example\/ui:v1\.11\.0/)
  assert.match(calls, /example\/ui:v1\.10\.0/)
  assert.doesNotMatch(calls, /example\/ui:v1\.2\.9|example\/ui:v2\.0\.0/)
  assert.match(calls, /rm .*aaaaaaaaaaaa/)
  assert.match(calls, /rm .*bbbbbbbbbbbb/)
  assert.deepEqual(await readdir(action.scratch), [])
})

test('action probes real Zstandard and dictionary-enabled Brotli codecs', async () => {
  await exec('bash', [setup])
})

test('breaks a release if a dictionary encoder cannot reconstruct the new asset', async t => {
  const action = await fixture(t)
  await action.run()
  const before = await action.manifest()

  await executable(join(action.bin, 'brotli'), '#!/bin/sh\nprintf wrong')
  await assert.rejects(
    action.run({ DICTASSET_PREVIOUS: action.old, DICTASSET_ENCODINGS: 'dcb' }),
  )
  assert.deepEqual(await action.manifest(), before)
  assert.deepEqual(await readdir(action.scratch), [])
})
