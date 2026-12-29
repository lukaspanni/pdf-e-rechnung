import { execFileSync } from 'node:child_process'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

async function platform(
  directory,
  suffix,
  { version, repo, publicKey, verify },
) {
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
  const matches = files.filter((file) => file.endsWith(suffix))
  if (matches.length !== 1)
    throw new Error(`Expected one ${suffix} in ${directory}`)
  const file = matches[0]
  const signature = (await readFile(`${file}.sig`, 'utf8')).trim()
  if (!signature) throw new Error(`Empty signature for ${file}`)
  await verify({ file, signature, publicKey, version })
  const url = `https://github.com/${repo}/releases/download/${encodeURIComponent(`v${version}`)}/${encodeURIComponent(file.split('/').at(-1))}`
  return { signature, url }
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
  macosDir = 'macos',
  verify = verifySignature,
}) {
  if (!version || !repo || !publicKey)
    throw new Error(
      'RELEASE_VERSION, GH_REPO and updater public key are required',
    )
  const options = { version, repo, publicKey, verify }
  const platforms = {
    'windows-x86_64': await platform(windowsDir, '-setup.exe', options),
    'darwin-aarch64': await platform(macosDir, '.app.tar.gz', options),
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
  const metadata = await createUpdaterMetadata({
    version: process.env.RELEASE_VERSION,
    repo: process.env.GH_REPO,
    publicKey,
  })
  await writeFile('latest.json', JSON.stringify(metadata, null, 2) + '\n')
}
