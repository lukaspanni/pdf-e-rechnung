# Browser database

`database.ts` owns the native IndexedDB name, version and ordered schema
upgrades. Version 1 creates `metadata` and `recipients`; version 2 adds
`lineItems` without rewriting or deleting existing records. Version 3 keeps the
stores unchanged but closes older connections that cannot maintain recipient
revision metadata. No invoice archive
or invoice schema is implemented. Add future object stores or indexes in an
`oldVersion`-guarded upgrade, increment the version, and test upgrades from each
supported version without deleting existing stores.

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
and per-record writes. Legacy localStorage records are never automatically
imported, even after IndexedDB is cleared: users explicitly select records to
recover. The selected records are merged atomically without overwriting existing
records. Invalid input or an ID collision aborts the entire import. Storage
events and focus detect changes by older tabs; a stale selection is rejected.
The old bytes are never modified or deleted by this app: an older tab could write
between a check and deletion. Users can close older app windows and manually delete
the specific legacy localStorage key in browser developer tools; deleting all
browser data also removes the database. Import uses the explicitly selected
snapshot and checks its source again inside the database transaction, but
IndexedDB and localStorage cannot be synchronized atomically: a write immediately
after that check is reported on the next storage event or focus refresh. Deleting
a recipient does not delete the retained legacy copy. Previous versions' migration
metadata is left untouched but does not trigger an automatic import.
Each recipient-directory write advances a random revision in `metadata` within
the same transaction. Reads attach this revision to in-memory snapshots; delete
compares both the snapshot and revision atomically, so even deletion and
reimport of identical values cannot reuse an old confirmation. Unrelated
directory changes conservatively require confirmation again.

`invoice-item-repository.ts` stores reusable invoice-line templates separately
from drafts and exported invoices. Values use the invoice model's net unit-price
minor units, ISO currency code, unit code, optional price-basis quantity and VAT
rate in basis points. It does not store invoice-specific VAT categories,
exemption reasons, quantities, review evidence or totals. Duplicate descriptions
are allowed; IDs are the only uniqueness rule. Applying a stored item to a draft
is a future UI concern and must still require review.

Tabs receive content-free BroadcastChannel refresh hints after commits; focus
also refreshes when notifications are unavailable. A failed operation switches
the current window to memory-only mode, with no automatic later write-back.
Reload is required to reconnect; in-memory changes will be lost. IndexedDB and
the retained legacy copy are unencrypted browser-profile data, not a backup or
a sync mechanism. Deleting browser data can remove both.
