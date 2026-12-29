import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  createUpdaterMetadata,
  verifySignature,
} from './create-updater-metadata.mjs'

test('assembles nested artifacts with signed content and escaped release URLs', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'updater-test-'))
  try {
    const windowsDir = join(dir, 'windows')
    await mkdir(join(windowsDir, 'nsis'), { recursive: true })
    const installer = join(windowsDir, 'nsis', 'App 1-setup.exe')
    await writeFile(installer, 'artifact')
    await writeFile(`${installer}.sig`, 'signature')
    const seen = []
    const metadata = await createUpdaterMetadata({
      version: '1.0.0-alpha.1',
      repo: 'owner/repo',
      publicKey: 'key',
      windowsDir,
      verify: async (args) => {
        seen.push(args)
      },
    })
    assert.equal(seen.length, 1)
    assert.deepEqual(Object.keys(metadata.platforms), ['windows-x86_64'])
    assert.equal(metadata.platforms['windows-x86_64'].signature, 'signature')
    assert.match(
      metadata.platforms['windows-x86_64'].url,
      /v1\.0\.0-alpha\.1\/App%201-setup\.exe$/,
    )
    await assert.rejects(
      createUpdaterMetadata({
        version: '1.0.0',
        repo: 'owner/repo',
        publicKey: 'key',
        windowsDir,
        verify: async () => {
          throw new Error('bad signature')
        },
      }),
      /bad signature/,
    )
    await rm(`${installer}.sig`)
    await assert.rejects(
      createUpdaterMetadata({
        version: '1.0.0',
        repo: 'owner/repo',
        publicKey: 'key',
        windowsDir,
        verify: async () => {},
      }),
      /ENOENT/,
    )
    await writeFile(`${installer}.sig`, 'signature')
    await writeFile(join(windowsDir, 'nsis', 'another-setup.exe'), 'duplicate')
    await assert.rejects(
      createUpdaterMetadata({
        version: '1.0.0',
        repo: 'owner/repo',
        publicKey: 'key',
        windowsDir,
        verify: async () => {},
      }),
      /Expected one/,
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('release workflow builds and publishes Windows only after verification', async () => {
  const workflow = await readFile(
    new URL('../.github/workflows/desktop-release.yml', import.meta.url),
    'utf8',
  )
  assert.match(workflow, /runs-on: windows-latest/)
  assert.match(workflow, /tauri build --bundles nsis/)
  assert.match(workflow, /requireSignedVersion: true/)
  assert.match(
    workflow,
    /TAURI_SIGNING_PRIVATE_KEY: \$\{\{ secrets\.TAURI_SIGNING_PRIVATE_KEY \}\}/,
  )
  assert.match(workflow, /name: windows-installer/)
  assert.doesNotMatch(workflow, /macos|darwin/i)
  const verify = workflow.indexOf('node scripts/create-updater-metadata.mjs')
  const release = workflow.indexOf('gh release create "$tag"')
  const channel = workflow.indexOf('gh release upload updater-channel')
  assert.ok(verify >= 0 && verify < release && release < channel)
  assert.match(workflow, /find windows -type f/)
})

test('requires successful signature verification and matching signed version', async () => {
  const signature = (version) =>
    Buffer.from(`trusted comment: timestamp:1\tversion:${version}\n`).toString(
      'base64',
    )
  const input = {
    file: 'artifact',
    publicKey: Buffer.from('public key').toString('base64'),
    version: '1.2.3',
  }
  let invoked = false
  await verifySignature({
    ...input,
    signature: signature('1.2.3'),
    run: () => {
      invoked = true
    },
  })
  assert.equal(invoked, true)
  await assert.rejects(
    verifySignature({ ...input, signature: signature('1.2.2'), run: () => {} }),
    /incorrect signed version/,
  )
  await assert.rejects(
    verifySignature({
      ...input,
      signature: signature('1.2.3'),
      run: () => {
        throw new Error('invalid signature')
      },
    }),
    /invalid signature/,
  )
})
