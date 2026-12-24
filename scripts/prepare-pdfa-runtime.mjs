import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import {
  access,
  copyFile,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const target = resolve(
  root,
  'apps/desktop/src-tauri/target/desktop-resources/pdfa',
)
const version = '1.30.4'
const digest =
  '04415ef3f149526a3048b9889723e81320ddf013bd891bcc7f0f297f3eadcc23'
const executableSuffix = process.platform === 'win32' ? '.exe' : ''
const java = process.env.JAVA_HOME
  ? join(process.env.JAVA_HOME, 'bin', `java${executableSuffix}`)
  : 'java'
const jlink = process.env.JAVA_HOME
  ? join(process.env.JAVA_HOME, 'bin', `jlink${executableSuffix}`)
  : 'jlink'
const triple = process.env.TAURI_ENV_TARGET_TRIPLE
const targetOs =
  process.platform === 'win32'
    ? 'windows'
    : process.platform === 'darwin'
      ? 'darwin'
      : process.platform === 'linux'
        ? 'linux'
        : ''
const targetArch =
  process.arch === 'x64' ? 'x86_64' : process.arch === 'arm64' ? 'aarch64' : ''
if (
  !targetArch ||
  !targetOs ||
  (triple &&
    (!triple.includes(targetOs) || !triple.startsWith(`${targetArch}-`)))
) {
  throw new Error(
    'PDF/A runtime must be built on the target operating system and architecture',
  )
}

if (process.env.EINVOICE_INCLUDE_PDFA !== 'true') {
  await rm(target, { recursive: true, force: true })
  await mkdir(target, { recursive: true })
  await writeFile(join(target, 'validation-disabled.txt'), '')
  console.log('PDF/A validation disabled; veraPDF and Java will not be bundled')
  process.exit(0)
}

if (process.env.EINVOICE_INCLUDE_PDFA === 'true') {
  try {
    await access(join(target, 'validation-disabled.txt'))
    await rm(target, { recursive: true, force: true })
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
}

try {
  await access(target)
  const marker = await readFile(join(target, 'version.txt'), 'utf8')
  if (marker.trim() !== version)
    throw new Error('Existing PDF/A runtime has a different version')
  await access(join(target, 'runtime', 'bin', `java${executableSuffix}`))
  await access(join(target, 'verapdf', 'bin', `cli-${version}.jar`))
  console.log(`Using cached veraPDF ${version} runtime`)
} catch (error) {
  if (error.code !== 'ENOENT') throw error
  // Only install into a new directory. Never replace unexpected existing resources.
  try {
    await access(target)
    throw new Error(`Incomplete PDF/A runtime: ${target}`)
  } catch (existing) {
    if (existing.code !== 'ENOENT') throw existing
  }
  await mkdir(dirname(target), { recursive: true })
  const work = await mkdtemp(join(dirname(target), 'pdfa-build-'))
  try {
    const archive = join(work, 'installer.zip')
    if (process.env.EINVOICE_VERAPDF_INSTALLER) {
      await copyFile(process.env.EINVOICE_VERAPDF_INSTALLER, archive)
    } else {
      const response = await fetch(
        `https://software.verapdf.org/rel/1.30/verapdf-greenfield-${version}-installer.zip`,
      )
      if (!response.ok)
        throw new Error(`veraPDF download failed: HTTP ${response.status}`)
      await writeFile(archive, Buffer.from(await response.arrayBuffer()))
    }
    if (
      createHash('sha256')
        .update(await readFile(archive))
        .digest('hex') !== digest
    ) {
      throw new Error(
        'veraPDF installer checksum does not match the pinned release',
      )
    }
    run('tar', ['-xf', archive, '-C', work])
    const installDir = join(work, 'installed')
    const xmlPath = join(work, 'install.xml')
    const xmlPathValue = installDir.replace(/&/g, '&amp;').replace(/</g, '&lt;')
    await writeFile(
      xmlPath,
      `<AutomatedInstallation langpack="eng"><com.izforge.izpack.panels.htmlhello.HTMLHelloPanel id="welcome"/><com.izforge.izpack.panels.target.TargetPanel id="install_dir"><installpath>${xmlPathValue}</installpath></com.izforge.izpack.panels.target.TargetPanel><com.izforge.izpack.panels.packs.PacksPanel id="sdk_pack_select"><pack index="0" name="veraPDF GUI" selected="false"/><pack index="1" name="veraPDF CLI" selected="true"/><pack index="2" name="veraPDF Documentation" selected="false"/><pack index="3" name="veraPDF Sample Plugins" selected="false"/></com.izforge.izpack.panels.packs.PacksPanel><com.izforge.izpack.panels.install.InstallPanel id="install"/><com.izforge.izpack.panels.finish.FinishPanel id="finish"/></AutomatedInstallation>`,
    )
    run(java, [
      '-jar',
      join(
        work,
        `verapdf-greenfield-${version}`,
        `verapdf-izpack-installer-${version}.jar`,
      ),
      xmlPath,
    ])
    const bundle = join(work, 'bundle')
    await mkdir(join(bundle, 'verapdf', 'bin'), { recursive: true })
    await copyFile(
      join(installDir, 'bin', `cli-${version}.jar`),
      join(bundle, 'verapdf', 'bin', `cli-${version}.jar`),
    )
    run(jlink, [
      '--add-modules',
      'java.se,jdk.crypto.ec,jdk.unsupported',
      '--no-header-files',
      '--no-man-pages',
      '--strip-debug',
      '--output',
      join(bundle, 'runtime'),
    ])
    await writeFile(join(bundle, 'version.txt'), `${version}\n`)
    await writeFile(join(bundle, 'validation-enabled.txt'), '')
    await cp(bundle, target, {
      recursive: true,
      force: false,
      errorOnExist: true,
    })
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}

function run(command, args) {
  const result = spawnSync(command, args, { stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0)
    throw new Error(`${command} exited with status ${result.status}`)
}
