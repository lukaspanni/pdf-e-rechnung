import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { test } from 'node:test'
import {
  createUpdaterMetadata,
  verifySignature,
} from './create-updater-metadata.mjs'

test('uses GitHub uploaded asset URL rather than the local filename', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'updater-test-'))
  try {
    const windowsDir = join(dir, 'windows')
    await mkdir(join(windowsDir, 'nsis'), { recursive: true })
    const installer = join(windowsDir, 'nsis', 'App 1-setup.exe')
    await writeFile(installer, 'artifact')
    await writeFile(`${installer}.sig`, 'signature')
    const release = {
      tagName: 'v1.0.0-alpha.1',
      isDraft: false,
      assets: [
        {
          name: 'App.1-setup.exe',
          url: 'https://github.com/owner/repo/releases/download/v1.0.0-alpha.1/App.1-setup.exe',
          state: 'uploaded',
          digest: `sha256:${createHash('sha256').update('artifact').digest('hex')}`,
          size: 8,
        },
      ],
    }
    const seen = []
    const metadata = await createUpdaterMetadata({
      version: '1.0.0-alpha.1',
      repo: 'owner/repo',
      publicKey: 'key',
      windowsDir,
      release,
      verify: async (args) => {
        seen.push(args)
      },
    })
    assert.equal(seen.length, 1)
    assert.deepEqual(Object.keys(metadata.platforms), ['windows-x86_64'])
    assert.equal(metadata.platforms['windows-x86_64'].signature, 'signature')
    assert.match(
      metadata.platforms['windows-x86_64'].url,
      /v1\.0\.0-alpha\.1\/App\.1-setup\.exe$/,
    )
    assert.equal(
      metadata.platforms['windows-x86_64'].url,
      release.assets[0].url,
    )
    const special = structuredClone(release)
    special.tagName = 'v1.0.0+build.1'
    special.isDraft = true
    special.url = 'https://github.com/owner/repo/releases/tag/untagged-3934aa8b5002773513b6'
    special.assets[0].name = 'Invoice & €-setup.exe'
    special.assets[0].url =
      'https://github.com/owner/repo/releases/download/untagged-3934aa8b5002773513b6/Invoice%20%26%20%E2%82%AC-setup.exe'
    const specialMetadata = await createUpdaterMetadata({
      version: '1.0.0+build.1',
      repo: 'owner/repo',
      publicKey: 'key',
      windowsDir,
      release: special,
      expectedDraft: true,
      verify: async () => {},
    })
    assert.equal(
      specialMetadata.platforms['windows-x86_64'].url,
      special.assets[0].url,
    )
    for (const bad of [
      { ...special, url: 'https://evil.example/owner/repo/releases/tag/untagged-3934aa8b5002773513b6' },
      { ...special, url: 'https://github.com/owner/repo/releases/tag/untagged-other' },
      { ...special, url: 'https://github.com/owner/repo/releases/tag/untagged-1234' },
      { ...special, url: 'https://github.com/owner/repo/releases/tag/v9.0.0' },
      { ...special, url: `${special.url}?redirect=elsewhere` },
    ]) {
      await assert.rejects(createUpdaterMetadata({
        version: '1.0.0+build.1',
        repo: 'owner/repo',
        publicKey: 'key',
        windowsDir,
        release: bad,
        expectedDraft: true,
        verify: async () => {},
      }))
    }
    const options = {
      version: '1.0.0-alpha.1',
      repo: 'owner/repo',
      publicKey: 'key',
      windowsDir,
      verify: async () => {},
    }
    for (const bad of [
      { ...release, tagName: 'v0.9.0' },
      { ...release, isDraft: true },
      { ...release, assets: [] },
      { ...release, assets: [release.assets[0], release.assets[0]] },
      { ...release, assets: [{ ...release.assets[0], state: 'starter' }] },
      { ...release, assets: [{ ...release.assets[0], digest: null }] },
      {
        ...release,
        assets: [{ ...release.assets[0], digest: 'sha256:wrong' }],
      },
      { ...release, assets: [{ ...release.assets[0], size: 7 }] },
      {
        ...release,
        assets: [
          { ...release.assets[0], url: 'https://evil.example/installer' },
        ],
      },
      {
        ...release,
        assets: [
          {
            ...release.assets[0],
            url: 'https://github.com/owner/repo/releases/download/v1.0.0-alpha.1/App%201-setup.exe',
          },
        ],
      },
      {
        ...release,
        assets: [
          {
            ...release.assets[0],
            url: `${release.assets[0].url}?redirect=elsewhere`,
          },
        ],
      },
    ]) {
      await assert.rejects(createUpdaterMetadata({ ...options, release: bad }))
    }
    await assert.rejects(
      createUpdaterMetadata({
        version: '1.0.0',
        repo: 'owner/repo',
        publicKey: 'key',
        windowsDir,
        release,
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
        release,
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
        release,
        verify: async () => {},
      }),
      /Expected one/,
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('CLI stages special filenames and uses the actual uploaded URL, failing closed on mismatch', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'updater-cli-'))
  try {
    await mkdir(join(dir, 'windows'), { recursive: true })
    await mkdir(join(dir, 'apps', 'desktop', 'src-tauri'), { recursive: true })
    const installer = join(dir, 'windows', 'PDF #Rechnung & €-setup.exe')
    const version = '1.0.0-alpha.1'
    await writeFile(installer, 'artifact')
    await writeFile(
      `${installer}.sig`,
      Buffer.from(
        `trusted comment: timestamp:1\tversion:${version}\n`,
      ).toString('base64'),
    )
    await writeFile(
      join(dir, 'apps', 'desktop', 'src-tauri', 'updater.pub'),
      Buffer.from('public key').toString('base64'),
    )
    const mock = join(dir, 'mock.mjs')
    await writeFile(
      mock,
      `
      import { createRequire, syncBuiltinESMExports } from 'node:module'
      const cp = createRequire(import.meta.url)('node:child_process')
      cp.execFileSync = () => {}
      syncBuiltinESMExports()
    `,
    )
    const script = fileURLToPath(
      new URL('./create-updater-metadata.mjs', import.meta.url),
    )
    const run = (...args) =>
      spawnSync(
        process.execPath,
        ['--import', pathToFileURL(mock).href, script, ...args],
        {
          cwd: dir,
          env: {
            ...process.env,
            RELEASE_VERSION: version,
            GH_REPO: 'owner/repo',
          },
          encoding: 'utf8',
        },
      )
    const staged = run('--verify-and-stage')
    assert.equal(staged.status, 0, staged.stderr)
    assert.equal(
      await readFile(
        join(dir, 'release-assets', `PDF-E-Rechnung_${version}_x64-setup.exe`),
        'utf8',
      ),
      'artifact',
    )
    const release = {
      tagName: `v${version}`,
      isDraft: true,
      url: 'https://github.com/owner/repo/releases/tag/untagged-3934aa8b5002773513b6',
      assets: [
        {
          name: `PDF.E-Rechnung_${version}_x64-setup.exe`,
          url: `https://github.com/owner/repo/releases/download/untagged-3934aa8b5002773513b6/PDF.E-Rechnung_${version}_x64-setup.exe`,
          state: 'uploaded',
          digest: `sha256:${createHash('sha256').update('artifact').digest('hex')}`,
          size: 8,
        },
      ],
    }
    const writeRelease = () =>
      writeFile(join(dir, 'release.json'), JSON.stringify(release))
    await writeRelease()
    const draft = run('release.json', 'draft')
    assert.equal(draft.status, 0, draft.stderr)
    await assert.rejects(readFile(join(dir, 'latest.json'), 'utf8'), /ENOENT/)
    release.isDraft = false
    release.assets[0].url = `https://github.com/owner/repo/releases/download/v${version}/${release.assets[0].name}`
    await writeRelease()
    const published = run('release.json', 'published')
    assert.equal(published.status, 0, published.stderr)
    const latest = await readFile(join(dir, 'latest.json'), 'utf8')
    assert.equal(
      JSON.parse(latest).platforms['windows-x86_64'].url,
      release.assets[0].url,
    )
    release.assets[0].digest = 'sha256:wrong'
    await writeRelease()
    const mismatch = run('release.json', 'published')
    assert.notEqual(mismatch.status, 0)
    assert.equal(await readFile(join(dir, 'latest.json'), 'utf8'), latest)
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
  const verify = workflow.indexOf(
    'node scripts/create-updater-metadata.mjs --verify-and-stage',
  )
  const release = workflow.indexOf('gh release create "$tag"')
  const draftCheck = workflow.indexOf(
    'node scripts/create-updater-metadata.mjs release.json draft',
  )
  const publish = workflow.indexOf(
    'gh release edit "v$RELEASE_VERSION" --draft=false',
  )
  const publishedCheck = workflow.indexOf(
    'node scripts/create-updater-metadata.mjs release.json published',
  )
  const channel = workflow.indexOf('gh release upload updater-channel')
  assert.ok(
    verify >= 0 &&
      verify < release &&
      release < draftCheck &&
      draftCheck < publish &&
      publish < publishedCheck &&
      publishedCheck < channel,
  )
  assert.match(workflow, /--generate-notes --draft/)
  assert.match(workflow, /find release-assets -type f/)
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
