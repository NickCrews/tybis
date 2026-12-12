# m2: Bundle size of a basic query

`measure/bundle-entry.ts` builds the u1 query and compiles it for DuckDB. It is bundled
with esbuild (ESM, minified, tree-shaken) and the result gzipped. The number includes the
core, the relational builders and the DuckDB compiler: everything a browser app needs to
run u1.
