# u4: Saved search: store, migrate, reload

A CRM lets users save a filter ("VIP customers worth over 1000") and run it later.
The filter is built in one process, serialized, written to the application database,
and read back weeks later by a different process that only has the op registry, not
the objects that built it. Meanwhile the library has evolved.

The current library has `gt` at **wire version 2**. Version 1 stored its operands
under `lhs`/`rhs`; version 2 uses `left`/`right`. Version-1 payloads are still in the
database.

## Success criteria

1. Build `tier == 'vip' and lifetime_value > 1000`, serialize it, store it in the app
   database, and read it back as text.
2. Rehydrate it using only the op registry, apply it as a filter on `customers`,
   compile for DuckDB, and get `expectedVip`.
3. The rehydrated tree reaches `compile` through a runtime check that narrows its type.
   No `as any` or other unchecked cast.
4. A version-1 payload for `lifetime_value > 2000` (in the implementation's own wire
   format) migrates on load and returns `expectedLegacy`.
5. A payload with an unknown op kind is rejected on load, with an error naming the
   kind.
6. Types are recomputed on load, not trusted: a payload claiming the wrong dtype for a
   node gets the right one.
