# Bazel Build Formulas

WIP formulas for building Bazel variants with changes yet to be integrated into mainline, or yet to be backported.

Prebuilt binaries will be published in this repository, however they are _not_ supported. This is intended for data collection (i.e. benchmarking) across a broad array of projects with less friction, such that the most impactful changes can be prioritised.

## Formulas

Each `formulas/<name>.json` (see `formula.schema.json`) names an upstream `bazelbuild/bazel` branch to build.
Evergreen formulas are rebuilt weekly when their branch has moved.

Patches in `formulas/<name>/patches/` are applied with `git apply`, in file name order (e.g. `0001-…`, `0002-…`). A pull request's patch can be obtained with `gh api repos/bazelbuild/bazel/pulls/<number> -H 'Accept: application/vnd.github.patch'`. Patches are part of the formula hash, so changing them produces a new release.

Linux binaries are built with upstream's hermetic LLVM toolchain (`--config=llvm`), so they don't implicitly link against the build hosts glibc and libstdc++ libraries.

Releases are tagged `<version>-<name>_<upstream commit>_<formula hash>` (e.g. `10.0.0-evergreen_10_36ba6e2b1d6c_58b2dd0f`), the only free-form shape Bazelisk accepts for forks. Formula names are therefore limited to letters, digits and `_`. Releases can be used with Bazelisk by setting `.bazelversion` to `Silic0nS0ldier/<tag>`.

## Tool

Requires Node.js 26+ (TypeScript runs via type stripping) and pnpm.

```sh
pnpm install
pnpm run formula list --evergreen
pnpm run formula plan --formula evergreen_10 --repo Silic0nS0ldier/bazel
pnpm run formula build --formula evergreen_10 --out dist  # Requires Bazelisk as `bazel`
pnpm run typecheck
```
