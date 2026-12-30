import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import {
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

async function verifiedInstaller({ directory, version, publicKey, verify }) {
  async function filesIn(path) {
    const entries = await readdir(path, { withFileTypes: true })
    return (
      await Promise.all(
        entries.map((entry) =>
          entry.isDirectory()
            ? filesIn(`${path}/${entry.name}`)
            : [`${path}/${entry.name}`],
        ),
      )
    ).flat()
  }
  const files = await filesIn(directory)
  const suffix = '-setup.exe'
  const matches = files.filter((file) => file.endsWith(suffix))
  if (matches.length !== 1)
    throw new Error(`Expected one ${suffix} in ${directory}`)
  const file = matches[0]
  const signature = (await readFile(`${file}.sig`, 'utf8')).trim()
  if (!signature) throw new Error(`Empty signature for ${file}`)
  await verify({ file, signature, publicKey, version })
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return {
    file,
    signature,
    digest: `sha256:${hash.digest('hex')}`,
    size: (await stat(file)).size,
  }
}

function uploadedInstaller({
  release,
  version,
  repo,
  installer,
  expectedDraft,
}) {
  if (
    !release ||
    release.tagName !== `v${version}` ||
    release.isDraft !== expectedDraft ||
    !Array.isArray(release.assets)
  )
    throw new Error('Release tag, state or asset list does not match')
  const candidates = release.assets.filter(
    (asset) =>
      typeof asset?.name === 'string' && asset.name.endsWith('-setup.exe'),
  )
  if (candidates.length !== 1)
    throw new Error('Expected exactly one uploaded installer')
  const asset = candidates[0]
  if (
    asset.state !== 'uploaded' ||
    asset.digest !== installer.digest ||
    asset.size !== installer.size
  )
    throw new Error('Uploaded installer does not match the verified installer')
  let url
  let parts
  try {
    url = new URL(asset.url)
    parts = url.pathname.split('/').slice(1).map(decodeURIComponent)
  } catch {
    throw new Error('Invalid uploaded installer URL')
  }
  let releaseIdentifier = `v${version}`
  if (expectedDraft) {
    let draftUrl
    let draftParts
    try {
      draftUrl = new URL(release.url)
      draftParts = draftUrl.pathname.split('/').slice(1).map(decodeURIComponent)
    } catch {
      throw new Error('Invalid draft release URL')
    }
    const prefix = [...repo.split('/'), 'releases', 'tag']
    if (
      draftUrl.protocol !== 'https:' ||
      draftUrl.host !== 'github.com' ||
      draftUrl.username ||
      draftUrl.password ||
      draftUrl.search ||
      draftUrl.hash ||
      draftParts.length !== prefix.length + 1 ||
      prefix.some((part, index) => part !== draftParts[index]) ||
      !/^(?:untagged-[0-9a-f]+|v[\w.+-]+)$/.test(draftParts.at(-1))
    )
      throw new Error('Draft release URL does not match its repository')
    releaseIdentifier = draftParts.at(-1)
    if (releaseIdentifier.startsWith('v') && releaseIdentifier !== `v${version}`)
      throw new Error('Draft release URL does not match its tag')
  }
  const expected = [
    ...repo.split('/'),
    'releases',
    'download',
    releaseIdentifier,
    asset.name,
  ]
  if (
    url.protocol !== 'https:' ||
    url.host !== 'github.com' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    parts.length !== expected.length ||
    parts.some((part, index) => part !== expected[index])
  )
    throw new Error(
      'Uploaded installer URL does not match its release and asset name',
    )
  return url.href
}

export async function verifySignature({
  file,
  signature,
  publicKey,
  version,
  run = execFileSync,
}) {
  const temp = await mkdtemp(join(tmpdir(), 'updater-verify-'))
  try {
    const keyPath = join(temp, 'public.key')
    const signaturePath = join(temp, 'artifact.minisig')
    await writeFile(keyPath, Buffer.from(publicKey, 'base64'))
    const decodedSignature = Buffer.from(signature, 'base64').toString('utf8')
    await writeFile(signaturePath, decodedSignature)
    run('minisign', ['-Vm', file, '-p', keyPath, '-x', signaturePath], {
      stdio: 'inherit',
    })
    const trusted = decodedSignature
      .split('\n')
      .find((line) => line.startsWith('trusted comment: '))
    if (!trusted?.split('\t').includes(`version:${version}`))
      throw new Error(`Missing or incorrect signed version for ${file}`)
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}

export async function createUpdaterMetadata({
  version,
  repo,
  publicKey,
  windowsDir = 'windows',
  verify = verifySignature,
  release,
  expectedDraft = false,
}) {
  if (!version || !repo || !publicKey)
    throw new Error(
      'RELEASE_VERSION, GH_REPO and updater public key are required',
    )
  const installer = await verifiedInstaller({
    directory: windowsDir,
    version,
    publicKey,
    verify,
  })
  const platforms = {
    'windows-x86_64': {
      signature: installer.signature,
      url: uploadedInstaller({
        release,
        version,
        repo,
        installer,
        expectedDraft,
      }),
    },
  }
  return { version, platforms }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const publicKey = (
    await readFile('apps/desktop/src-tauri/updater.pub', 'utf8')
  ).trim()
  const version = process.env.RELEASE_VERSION
  const repo = process.env.GH_REPO
  if (!version || !repo || !publicKey)
    throw new Error(
      'RELEASE_VERSION, GH_REPO and updater public key are required',
    )
  if (process.argv[2] === '--verify-and-stage' && process.argv.length === 3) {
    if (
      !/^\d+\.\d+\.\d+([-.][0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/.test(version)
    )
      throw new Error('Invalid release version')
    const installer = await verifiedInstaller({
      directory: 'windows',
      version,
      publicKey,
      verify: verifySignature,
    })
    await mkdir('release-assets')
    const staged = `release-assets/PDF-E-Rechnung_${version}_x64-setup.exe`
    await copyFile(installer.file, staged)
    await copyFile(`${installer.file}.sig`, `${staged}.sig`)
  } else if (
    process.argv.length === 4 &&
    ['draft', 'published'].includes(process.argv[3])
  ) {
    const release = JSON.parse(await readFile(process.argv[2], 'utf8'))
    const metadata = await createUpdaterMetadata({
      version,
      repo,
      publicKey,
      release,
      windowsDir: 'release-assets',
      expectedDraft: process.argv[3] === 'draft',
    })
    if (process.argv[3] === 'published')
      await writeFile('latest.json', JSON.stringify(metadata, null, 2) + '\n')
  } else {
    throw new Error(
      'Expected --verify-and-stage or <release.json> <draft|published>',
    )
  }
}
