# Bazel Build Formulas

WIP formulas for building Bazel variants with changes yet to be integrated into mainline, or yet to be backported.

Prebuilt binaries will be published in this repository, however they are _not_ supported. This is intended for data collection (i.e. benchmarking) across a broad array of projects with less friction, such that the most impactful changes can be prioritised. 

## Formulas

Each `formulas/<name>.json` (see `formula.schema.json`) names an upstream `bazelbuild/bazel` branch to build.
Evergreen formulas are rebuilt weekly when their branch has moved.

Releases are tagged `<name>-<upstream commit>-<formula hash>` and can be used with Bazelisk by setting `.bazelversion` to `Silic0nS0ldier/<tag>`.

## Tool

Requires Node.js 26+ (TypeScript runs via type stripping) and pnpm.

```sh
pnpm install
pnpm run formula list --evergreen
pnpm run formula plan --formula evergreen_10 --repo Silic0nS0ldier/bazel
pnpm run formula build --formula evergreen_10 --out dist  # Requires Bazelisk as `bazel`
pnpm run typecheck
```
