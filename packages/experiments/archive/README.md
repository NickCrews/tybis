# Archive

Approaches explored earlier, kept as single-file demos. They are type-checked but have
no use-case tests: each was dropped for a reason the later implementations address.

- `d-handler-exhaustiveness`: structural ops with a `kind`, compilers as handler records,
  and a recursive conditional type that collects every kind in a tree. The recursion has
  the depth and cost problems that F measures.
- `e-open-registry`: compilers as global registries that other modules extend through
  declaration merging and side-effect imports. Extension is global and order-dependent,
  and unused handlers cannot be tree-shaken.
