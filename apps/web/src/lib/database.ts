/** The application owns this version. Add ordered, non-destructive upgrades here;
 * feature modules own their records and validate every value read from storage. */
export const databaseName = 'pdf-e-rechnung'
// Version 3 closes older connections that do not maintain recipient revisions.
export const databaseVersion = 3
export type DatabaseStore = 'metadata' | 'recipients' | 'lineItems'
export type DatabaseErrorCode =
  'unavailable' | 'blocked' | 'version-changed' | 'quota' | 'aborted'

export class DatabaseError extends Error {
  constructor(readonly code: DatabaseErrorCode) {
    super('Local database operation failed')
  }
}

function errorCode(error: DOMException | null): DatabaseErrorCode {
  return error?.name === 'QuotaExceededError' ? 'quota' : 'aborted'
}

export type AppDatabase = {
  /** Queue requests synchronously. The returned reader runs only after commit. */
  transaction: <T>(
    stores: Array<DatabaseStore>,
    mode: IDBTransactionMode,
    work: (transaction: IDBTransaction) => () => T,
  ) => Promise<T>
  close: () => void
}

export function openAppDatabase(
  options: { name?: string; onVersionChange?: () => void } = {},
): Promise<AppDatabase> {
  return new Promise((resolve, reject) => {
    let request: IDBOpenDBRequest
    let finished = false
    try {
      request = indexedDB.open(options.name ?? databaseName, databaseVersion)
    } catch {
      reject(new DatabaseError('unavailable'))
      return
    }
    request.onupgradeneeded = (event) => {
      const db = request.result
      if (event.oldVersion < 1) {
        db.createObjectStore('metadata')
        db.createObjectStore('recipients', { keyPath: 'id' })
      }
      if (event.oldVersion < 2)
        db.createObjectStore('lineItems', { keyPath: 'id' })
    }
    request.onblocked = () => {
      if (!finished) {
        finished = true
        reject(new DatabaseError('blocked'))
      }
    }
    request.onerror = () => {
      if (!finished) {
        finished = true
        reject(
          new DatabaseError(
            request.error?.name === 'VersionError'
              ? 'version-changed'
              : 'unavailable',
          ),
        )
      }
    }
    request.onsuccess = () => {
      const db = request.result
      if (finished) {
        db.close()
        return
      }
      finished = true
      let closed = false
      const close = () => {
        closed = true
        db.close()
      }
      db.onversionchange = () => {
        close()
        options.onVersionChange?.()
      }
      const transaction: AppDatabase['transaction'] = <T>(
        stores: Array<DatabaseStore>,
        mode: IDBTransactionMode,
        work: (transaction: IDBTransaction) => () => T,
      ) =>
        new Promise<T>((complete, fail) => {
          if (closed) {
            fail(new DatabaseError('version-changed'))
            return
          }
          let tx: IDBTransaction | undefined
          let read: () => T
          try {
            tx = db.transaction(stores, mode)
            read = work(tx)
          } catch {
            try {
              tx?.abort()
            } catch {
              /* transaction already inactive */
            }
            fail(new DatabaseError('aborted'))
            return
          }
          const active = tx
          active.oncomplete = () => {
            try {
              complete(read())
            } catch {
              fail(new DatabaseError('aborted'))
            }
          }
          active.onabort = () =>
            fail(new DatabaseError(errorCode(active.error)))
          active.onerror = () => {
            /* onabort reports the transaction outcome */
          }
        })
      resolve({
        close,
        transaction,
      })
    }
  })
}
