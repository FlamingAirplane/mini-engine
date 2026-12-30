# Vendored Rapier

| | |
|---|---|
| Package | `@dimforge/rapier3d-compat` 0.21.0 (WebAssembly inside the JavaScript file) |
| Source | https://registry.npmjs.org/@dimforge/rapier3d-compat/-/rapier3d-compat-0.21.0.tgz |
| Project | https://github.com/dimforge/rapier, https://rapier.rs |
| Licence | Apache-2.0, see `LICENSE` |
| Package integrity (npm registry, checked against the download) | `sha512-tCl1HPGwOhn5aCQbgqWbOH+Nx/5fnr3IPAnzQuR7zIhC/raqi2yxC6LhvZqjdI2El5hQgY5RDAwDrAjAi2FdPA==` |
| `rapier.mjs` sha256 | `02dc6a4e2fffc013bab08fbb44fa68f501d8303615e9afe4c7d89ad4eedda0d0` |
| `LICENSE` sha256 | `4c05555705e3efde601fb1252ae48f1d63992af8a8fb8947745b7fa834e8f519` |
| Vendored on | Dec 23, 2026 |

- `rapier.mjs` is `dist/rapier.mjs` from the package, byte for byte. Do not edit it.
- `types/` holds the package's type definitions, for reference only. Nothing loads them.
- Left out: the CommonJS build, source maps, and the separate `.wasm` file with its loader.
- Only `runtime/physics/rapier-adapter.js` may import this folder.

To update: download the new package, compare its sha512 with the registry's `dist.integrity`,
replace the files and this table, then run `node --test "tests/physics/*.test.mjs"`.
