# tybis-playground

A web page for writing tybis queries in the browser and seeing the PRQL and SQL they compile to.
It is deployed at <https://nickcrews.github.io/tybis/>.

The editor is Monaco, with autocomplete and type errors from the `tybis` and `tybis-sql-compiler` declarations.
`vite-plugin-tybis-dts.ts` bundles those declarations from the packages' source,
so the dev server needs no prior build and its types match the source.
The code in the editor is transpiled with Babel and run on the page; it can import `tybis` and `tybis-sql-compiler`.
The example dropdown comes from [`tybis-examples`](../examples).

```sh
pnpm playground                                  # dev server, from the repo root
pnpm --filter tybis-playground deploy            # build and publish to GitHub Pages
```

Private; not published to npm.
