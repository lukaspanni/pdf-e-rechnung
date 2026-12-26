# Browser database

`database.ts` owns the native IndexedDB name, version and ordered schema
upgrades. Version 1 creates only `metadata` and `recipients`; no invoice
archive or invoice schema is implemented. Add future object stores or indexes in
an `oldVersion`-guarded upgrade, increment the version, and test upgrades from
each supported version without deleting existing stores.

`openAppDatabase()` returns a closable connection. `transaction(stores, mode,
work)` queues native IndexedDB requests synchronously and resolves only after
the transaction commits. The callback returns a function that reads request
results after commit. Never await unrelated work inside a transaction. The
connection closes on `versionchange`; callers must stop using it and ask the
user to reload. Blocked opens, version errors, aborted transactions and quota
failures are reported with non-sensitive error codes. Feature repositories own
record schemas and must parse untrusted values, use transactions for compound
operations, and never assume a failed read means an empty store.

`recipient-repository.ts` owns recipient validation, atomic duplicate checking
and per-record writes. Its one-time localStorage import and migration marker
commit in the same transaction. Invalid input or an ID collision aborts the
entire import. The old bytes are not modified; users can explicitly remove the
legacy copy after closing older app windows. Since IndexedDB and localStorage
cannot share a transaction, old app versions must not edit that copy concurrently
with removal. Deleting a recipient does not delete the retained legacy copy.

Tabs receive content-free BroadcastChannel refresh hints after commits; focus
also refreshes when notifications are unavailable. A failed operation switches
the current window to memory-only mode, with no automatic later write-back.
Reload is required to reconnect; in-memory changes will be lost. IndexedDB and
the retained legacy copy are unencrypted browser-profile data, not a backup or
a sync mechanism. Deleting browser data can remove both.
