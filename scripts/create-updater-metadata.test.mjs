import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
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
    const macosDir = join(dir, 'macos')
    await mkdir(join(windowsDir, 'nsis'), { recursive: true })
    await mkdir(join(macosDir, 'macos'), { recursive: true })
    for (const file of [
      join(windowsDir, 'nsis', 'App 1-setup.exe'),
      join(macosDir, 'macos', 'App.app.tar.gz'),
    ]) {
      await writeFile(file, 'artifact')
      await writeFile(`${file}.sig`, 'signature')
    }
    const seen = []
    const metadata = await createUpdaterMetadata({
      version: '1.0.0-alpha.1',
      repo: 'owner/repo',
      publicKey: 'key',
      windowsDir,
      macosDir,
      verify: async (args) => {
        seen.push(args)
      },
    })
    assert.equal(seen.length, 2)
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
        macosDir,
        verify: async () => {
          throw new Error('bad signature')
        },
      }),
      /bad signature/,
    )
    await writeFile(join(windowsDir, 'nsis', 'another-setup.exe'), 'duplicate')
    await assert.rejects(
      createUpdaterMetadata({
        version: '1.0.0',
        repo: 'owner/repo',
        publicKey: 'key',
        windowsDir,
        macosDir,
        verify: async () => {},
      }),
      /Expected one/,
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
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
