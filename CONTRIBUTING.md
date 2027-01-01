# Contributing

**Feature requests, bug reports and even a quick “this looks odd” are welcome.**
[Open an issue](https://github.com/dkosawa/viffr-releases/issues/new) and tell us what you saw or what you’d like Viffr to do.
No code, pull request or proposed fix needed. If you can share steps to reproduce
a problem, they help, but it’s fine if you only saw it once.

Vibe-coded improvements and bug fixes are welcome. We appreciate AI-generated
and AI-assisted pull requests. Review the result, test it and describe what
you verified. The same quality and licensing standards apply to every patch.

Please report security problems privately, as described in [SECURITY.md](SECURITY.md), and open an issue before starting a large change.

The project is under active development and licensed under [Apache-2.0](LICENSE). Unless explicitly stated otherwise, contributions intentionally submitted for inclusion are provided under Apache-2.0, as described in section 5 of the license. Preserve existing third-party notices and submit only work you have the right to contribute.

Check [REUSE.toml](REUSE.toml) when adding files. For copied code, images,
fonts or generated assets, record the source, terms and any modifications in
the [licensing guide](docs/legal.md) and include the required notices. This
applies to AI-assisted changes too. The file check runs in CI. To run it
locally, use `pipx run --spec reuse==6.3.0 reuse lint` from the repository root.

## Development

Use Node 24. Install with `npm ci`. Run `npm run check` and `npm run build`. Core tests use `node --test --test-isolation=none tests/*.test.ts` without a test framework dependency. They run in one process and must not mutate shared globals; tests for process isolation will use separate integration fixtures.

Keep changes small and describe the user-visible behavior, module boundary, and verification performed. Do not claim a test passed unless it ran. Add tests for meaningful behaviors and regressions, not implementation mirroring.

For terminal work, run `npm run test:integration` in an environment that permits Unix sockets and PTYs. This launches a temporary shell, tests disconnect/reconnect, input ownership and stopping, then cleans it up. It never launches AI tools. A sandbox skip is not a passing persistence verification. Run `npm run host` and `npm run dev` in separate terminals for manual UI checks. Dependencies added to `package.json` require `npm install` and a matching lockfile before CI or license screening can pass.

## Boundaries

- Core packages are browser/framework independent and expose only their `index.ts` interface.
- File handlers receive file access through an interface, never by accessing host paths or databases themselves.
- React components render views and invoke application operations; domain rules belong in independently testable packages.
- MCP and HTTP will call the same application services with the same authorization.
- Adding a viewer should not change the window system, runtime, or remote routing.
- Public interfaces and storage formats require explicit versioning and compatibility notes.
- OS-specific host behavior belongs in `apps/host/platform`, accessed through its public entry points. Keep Linux, macOS, and Windows in scope for every change; see [platform policy and current support](docs/platforms.md).

`npm run check:boundaries` checks static imports, re-exports, and dynamic imports using the TypeScript parser. New packages require an explicit dependency declaration in that checker.

## Platform compatibility

CI runs unit checks and the web build on Ubuntu, macOS, and Windows; native host integration is configured on Ubuntu and macOS; native cleanup
checks remain Linux-only. New OS-dependent behavior needs tests with explicit platform/environment inputs and native tests on its target runner. Do not claim native host support from a successful web build.

Use `node:path` and `node:os` for host paths and temporary directories, and portable Node commands in CI. A remote host's path syntax is independent of the browser OS. Consider drive/UNC roots, filesystem case sensitivity, permissions, symlinks/junctions, reserved names, line endings, and Windows CLI shims. Keep missing capabilities explicit and preserve files when ownership or safe cleanup cannot be verified. Document any platform-specific skips and verify native lifecycle behavior before enabling a port.

## Provenance and dependencies

Record the source and license of third-party code/assets. Do not paste code merely because it is publicly visible. New dependencies require license review, lockfile changes, and verification of notices in release artifacts. Generated code is reviewed and tested under the same standards as other contributions.

A Developer Certificate of Origin sign-off workflow is proposed in `docs/legal.md`; it is not yet an adopted contribution agreement. Do not invent sign-offs or sign on behalf of another contributor.

## Rust terminal runtime development

The independent runtime is in `crates/terminal-runtime`; its protocol and upgrade
rules are in [docs/terminal-runtime.md](docs/terminal-runtime.md). Install a stable
Rust toolchain (minimum 1.85; CI pins 1.99.1) with rustfmt and Clippy, fetch
dependencies with `cargo fetch --locked`, and keep
`Cargo.lock` under review. `npm run runtime:build` runs Rust unit tests and creates
an immutable executable selection for **new** terminals. It never restarts live
sessions. Native integration tests must run outside restrictive authoring
sandboxes on Linux and macOS before release; a skipped PTY test is not validation.

Do not modify or prune an executable that owns live work. Host protocol changes
must retain adapters for live versions or explicitly block an incompatible
upgrade. Add regression tests for compatibility and verify dependency notices
when changing Rust crates. Windows hosting is available in the [native preview](docs/windows-hosting.md).
Run the native Windows checks for ConPTY and process containment changes.

Before submitting runtime changes, run:

```bash
cargo fmt --all -- --check
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo test --workspace --locked
cargo test --workspace --locked -- --ignored --test-threads=1
npm run runtime:build
CI=1 npm run test:integration
node scripts/smoke-runtime.mjs .
```

The ignored Rust tests exercise real PTYs. Run them serially because Linux
subreaper ownership is process-wide. The integration suite and runtime smoke
test additionally require local Unix/TCP listener permission. Runtime builds
collect target-specific Rust license texts and toolchain notices; review the
result when changing Cargo dependencies. UI-only changes do not require Rust.
