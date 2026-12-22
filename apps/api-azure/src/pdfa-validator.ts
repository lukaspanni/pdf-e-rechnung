import { spawn } from 'node:child_process'
import { dirname, isAbsolute } from 'node:path'
import { parsePdfaReport } from './pdfa-report'
import { withPdfaTemp } from './pdfa-temp'
import type { PdfaValidationResult } from '@app/einvoice-service'

const timeoutMs = 60_000
const maxReportBytes = 1024 * 1024
let running = false

/** veraPDF consumes the final PDF over stdin; invoice bytes never touch disk here. */
export async function validatePdfa(
  pdf: Uint8Array,
): Promise<PdfaValidationResult> {
  const jar = process.env['EINVOICE_VERAPDF_JAR']
  const java = process.env['EINVOICE_JAVA_EXECUTABLE']
  if (!jar || !java || !isAbsolute(jar) || !isAbsolute(java) || running)
    return { kind: 'unavailable' }
  running = true
  try {
    const home = dirname(dirname(jar))
    return await withPdfaTemp((directory) =>
      executeValidator(
        java,
        [
          '-Xmx192m',
          '-classpath',
          jar,
          '-Dfile.encoding=UTF8',
          `-Djava.io.tmpdir=${directory}`,
          `-Dapp.home=${home}`,
          `-Dapp.repo=${dirname(jar)}`,
          `-Dbasedir=${home}`,
          '--add-exports=java.base/sun.security.pkcs=ALL-UNNAMED',
          'org.verapdf.apps.GreenfieldCliWrapper',
          '--flavour',
          '3b',
          '--format',
          'json',
          '--loglevel',
          '0',
          '--maxfailuresdisplayed',
          '1',
        ],
        pdf,
      ),
    )
  } catch {
    return { kind: 'unavailable' }
  } finally {
    running = false
  }
}

export function executeValidator(
  java: string,
  args: Array<string>,
  pdf: Uint8Array,
  timeout = timeoutMs,
  outputLimit = maxReportBytes,
): Promise<PdfaValidationResult> {
  return new Promise((resolve) => {
    const env = { ...process.env }
    delete env['JAVA_TOOL_OPTIONS']
    delete env['JDK_JAVA_OPTIONS']
    delete env['_JAVA_OPTIONS']
    delete env['CLASSPATH']
    const child = spawn(java, args, {
      env,
      stdio: ['pipe', 'pipe', 'ignore'],
      windowsHide: true,
    })
    const chunks: Array<Buffer> = []
    let bytes = 0
    let failed = false
    const timer = setTimeout(() => {
      failed = true
      child.kill()
    }, timeout)
    child.stdin.on('error', () => {
      failed = true
    })
    child.stdout.on('data', (chunk: Buffer) => {
      bytes += chunk.length
      if (bytes > outputLimit) {
        failed = true
        child.kill()
      } else chunks.push(chunk)
    })
    child.on('error', () => {
      failed = true
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve(
        failed
          ? { kind: 'unavailable' }
          : parsePdfaReport(Buffer.concat(chunks).toString('utf8'), code),
      )
    })
    child.stdin.end(pdf)
  })
}
