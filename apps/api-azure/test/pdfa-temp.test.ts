import { access, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { withPdfaTemp } from '../src/pdfa-temp'

describe('validator temporary directory', () => {
  it.each([false, true])(
    'cleans up after success or failure (%s)',
    async (fail) => {
      let path = ''
      const operation = withPdfaTemp(async (directory) => {
        path = directory
        if (process.platform !== 'win32') {
          expect((await stat(directory)).mode & 0o077).toBe(0)
        }
        await writeFile(join(directory, 'synthetic'), 'test')
        if (fail) throw new Error('test failure')
      })
      if (fail) await expect(operation).rejects.toThrow('test failure')
      else await expect(operation).resolves.toBeUndefined()
      await expect(access(path)).rejects.toThrow()
    },
  )
})
