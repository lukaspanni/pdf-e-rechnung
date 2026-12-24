import { execFile } from 'node:child_process'
import { chmod, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

/** veraPDF can spill decoded PDF streams even when the input arrives via stdin. */
export async function withPdfaTemp<T>(
  run: (directory: string) => Promise<T>,
): Promise<T> {
  const configuredParent = process.env['EINVOICE_PDFA_TEMP_PARENT']
  const parent =
    process.argv[2] === '--desktop-ipc' &&
    configuredParent &&
    isAbsolute(configuredParent)
      ? configuredParent
      : tmpdir()
  const directory = await mkdtemp(join(parent, 'einvoice-pdfa-'))
  try {
    if (process.platform === 'win32') {
      const root = process.env['SystemRoot'] ?? process.env['SYSTEMROOT']
      if (!root) throw new Error('Windows system directory is unavailable')
      const options = { windowsHide: true, timeout: 10_000, maxBuffer: 8192 }
      const { stdout } = await execFileAsync(
        join(root, 'System32', 'whoami.exe'),
        ['/user', '/fo', 'csv', '/nh'],
        options,
      )
      const sid = stdout.match(/S-1-\d+(?:-\d+)+/)?.[0]
      if (!sid) throw new Error('Windows account SID is unavailable')
      await execFileAsync(
        join(root, 'System32', 'icacls.exe'),
        [directory, '/inheritance:r', '/grant:r', `*${sid}:(OI)(CI)F`],
        options,
      )
    } else {
      await chmod(directory, 0o700)
    }
    return await run(directory)
  } finally {
    await rm(directory, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    })
  }
}
