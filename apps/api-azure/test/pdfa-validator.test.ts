import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { executeValidator, validatePdfa } from '../src/pdfa-validator'

describe('PDF/A validator failures', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('fails closed if the runtime is not configured', async () => {
    vi.stubEnv('EINVOICE_VERAPDF_JAR', '')
    vi.stubEnv('EINVOICE_JAVA_EXECUTABLE', '')
    await expect(
      validatePdfa(new Uint8Array([37, 80, 68, 70, 45])),
    ).resolves.toEqual({
      kind: 'unavailable',
    })
  })

  it('fails closed if the configured executable cannot start', async () => {
    vi.stubEnv('EINVOICE_VERAPDF_JAR', join(tmpdir(), 'missing-validator.jar'))
    vi.stubEnv(
      'EINVOICE_JAVA_EXECUTABLE',
      join(tmpdir(), 'missing-einvoice-java-executable'),
    )
    await expect(
      validatePdfa(new Uint8Array([37, 80, 68, 70, 45])),
    ).resolves.toEqual({
      kind: 'unavailable',
    })
  })

  it.each([
    'process.exit(2)',
    "process.stdout.write('not json')",
    "process.stdout.write('x'.repeat(100000))",
    'setInterval(() => {}, 1000)',
  ])(
    'fails closed for validator crash, malformed output, overflow or timeout',
    async (script) => {
      await expect(
        executeValidator(
          process.execPath,
          ['-e', script],
          new Uint8Array([37]),
          500,
          512,
        ),
      ).resolves.toEqual({ kind: 'unavailable' })
    },
    10_000,
  )
})
