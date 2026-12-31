# Licensing and provenance policy

## Project license

Viffr is licensed under Apache-2.0. The license is included in [LICENSE](../LICENSE), and package metadata declares `Apache-2.0`. `private: true` remains an npm publication safeguard; it does not change the source license. Third-party code and assets retain their existing licenses and notices. Contributors keep the copyright in their contributions. The license appendix contains the standard illustrative placeholders and is retained unchanged.

## Dependency workflow

Resolve and commit lockfiles, inventory direct/transitive dependencies, inspect actual license texts and notices, and review compatibility for the specific distributed artifacts. `npm run check:licenses` conservatively checks npm metadata against a small reviewed-license policy and writes `.local/dependency-inventory.json`. Unknown or compound licenses require review. Passing the metadata screen is not a legal determination or a substitute for inspecting actual license files.

Before release, generate and verify third-party notices from the resolved versions, include required texts/notices in source and binary/web distributions, and produce an SBOM. Rust dependencies follow the target-specific policy below. Tooling needs to cover embedded third-party code, optional platform packages, fonts/icons, and copied examples too.

The dependency set is locked, and the screening writes its inventory to `.local/dependency-inventory.json`. The Monaco 0.52.2 license and its embedded third-party notices are retained verbatim under `apps/web/public/licenses/monaco-editor/` and copied by Vite into the web distribution. Runtime license texts and generated release inventories are covered by the preview distribution artifacts below; broader embedded-asset review remains ongoing. The application chrome uses system fonts, text symbols, and original styling. Monaco also bundles its Codicon font; its upstream license and notices are retained with the editor.

## Notes dependency review

The lockfile resolves the open-source Tiptap extensions at 3.32.0, the official
MCP TypeScript SDK at 1.32.1 and Zod at 4.6.7. Their installed license files
identify MIT licensing; no Tiptap Pro or hosted service is used. ProseMirror and
all other transitive metadata are included in the screening.

`npm run licenses:notes` retains the installed license and notice texts for
157 packages in the Notes dependency tree, including shared dependencies, at
`apps/web/public/licenses/notes-dependencies.txt`. Vite copies this into the web
distribution. Keep it with server distributions too, since it also covers the
MCP bridge. The generator checks installed versions against the lockfile and
fails on missing license text; `npm run check:licenses` verifies the generated
artifact is current. Review changes when dependencies change. This supplements
the existing Monaco and integration-asset notices; it does not complete the
remaining application-wide bundled-asset review. The native packager generates the SBOM described below. No new external fonts
or image assets are bundled.

- [Tiptap license](https://github.com/ueberdosis/tiptap/blob/main/LICENSE.md)
- [MCP SDK license](https://github.com/modelcontextprotocol/typescript-sdk/blob/v1.x/LICENSE)

## Asset provenance

`apps/web/public/brand/icon-v1.png` was generated on 2026-10-15 using an AI image generation tool for this project's branding. It uses a mint/violet folded-ribbon symbol on a transparent background, with no supplied third-party reference image. The generated PNG is copied into the repository and used for the app header and favicon. Display text and the selected asset URL are centralized in `packages/branding/index.ts`. This provenance record does not constitute trademark clearance or an outbound license grant.

## Integration boundaries

The Codex terminal badge uses `apps/web/public/integrations/openai-logo.svg`, copied unmodified from [OpenAI's Agents SDK repository](https://github.com/openai/openai-agents-python/blob/main/docs/assets/logo.svg) on 2026-10-15 (Git blob `ba36fc2aa74b32d2baeecd3b8555dc9cb1b7e304`). Its white artwork, proportions, and built-in clear space are preserved. It identifies the OpenAI Codex integration only, remains subordinate to this project's branding, and is not used as the project's logo or favicon. The OpenAI logo and Codex name belong to OpenAI; this project is not endorsed by OpenAI.

The upstream repository's MIT notice, source references, and trademark attribution are retained in `apps/web/public/third-party-notices.txt`, which Vite copies into the web distribution. The software license does not grant trademark rights. [OpenAI's brand guidelines](https://openai.com/brand/), reviewed on 2026-10-16, separately govern mark usage, including attribution, unchanged artwork, and restrictions on implying endorsement. Their conditional permission can change or be revoked; reassess this use before release and when the terms change. This record is not a blanket legal guarantee or a complete dependency notice inventory.

An external AI CLI is not automatically open source because the framework is. Treat optional user-installed executables separately from code redistributed in installers or containers. Review provider licenses, API/authentication terms, trademark rules, and redistribution rights for every shipped integration. Connecting through MCP does not waive those requirements.

## Contributions

Contributions intentionally submitted for inclusion follow Apache-2.0 section 5 unless explicitly stated otherwise. DCO 1.1 with contributor sign-offs remains a proposal, not an adopted requirement. Contributors certify their right to submit work; preserve provenance of copied/adapted code. Do not fabricate sign-offs or assume generated code is cleared of all third-party obligations.

## References

- Apache-2.0: https://www.apache.org/licenses/LICENSE-2.0
- MIT: https://opensource.org/license/mit
- DCO 1.1: https://developercertificate.org/
- Monaco: https://github.com/microsoft/monaco-editor
- React: https://github.com/facebook/react
- React Markdown: https://github.com/remarkjs/react-markdown
- TypeScript: https://github.com/microsoft/TypeScript
- Vite: https://github.com/vitejs/vite

Automated checks assist compliance; ambiguous licenses, patents, trademarks, and unusual distribution conditions require case-specific review rather than a blanket guarantee.

## Preview distribution artifacts

`npm run licenses:runtime` retains license and notice text for every installed
runtime dependency record, including the Notes tree and embedded notices
shipped by Monaco. `npm run check:licenses` verifies these texts
against the installed lockfile versions. Two xterm packages omit their license
files; version-specific supplements are recorded in `licenses/README.md`.

The native packager retains production package files (excluding the legacy
node-pty development dependency), the web
notices and Node distribution LICENSE (including bundled dependency notices).
It generates a production dependency inventory and CycloneDX 1.5 SBOM. The
bundled launcher contains project code; esbuild is a build tool, not bundled.
No provider executables, external fonts or new third-party logo assets are added
by the packaging work. The SBOM lists npm components and Node, with Node's
embedded components documented in its license file. This is an automated
inventory, not a guarantee of exhaustive legal compliance.

The release gate now verifies complete runtime license texts and packages these
artifacts. Broader embedded-asset and security review remains ongoing; previews
must be described as experimental, not certified or audited production releases.

## Rust runtime distribution

The runtime is Apache-2.0, with exact resolution in `Cargo.lock`. Its main
libraries are portable-pty 0.9.0 (MIT) and vt100 0.16.2-viffr.1 (MIT).
The latter is a local patch of upstream 0.16.2, retained under `vendor/vt100`
with its original license, archive checksum, upstream manifest and modification
notice. It fixes loss of normal-buffer output when terminal height shrinks. The notice generator
reviews the active native/build dependency graph for each target, checks an
explicit allowlist of reviewed expressions, and requires actual license files.
The Linux ARM64 graph currently contains 32 registry packages and this one
explicitly reviewed local dependency. Unknown local dependencies fail notice
generation; the modified parser and its notice are included in release inventories. Dual-license
alternatives, Unicode-3.0 text, and separate NOTICES files are preserved.

`npm run licenses:rust` collects these texts, the lockfile, a dependency
inventory, and the installed compiler's standard-library copyright and license
files. `npm run runtime:build` runs it into the immutable binary directory;
release packaging copies it into `licenses/rust` and lists the runtime and Rust
packages in the SBOM. Toolchain notices cover embedded standard-library code.
New or changed license expressions require source-text review and an explicit
policy update. Metadata checks and bundled notices do not replace broader
embedded-code review or establish trademark clearance.

## Desktop distributions

The Electron desktop has its own npm project and lockfile
(`apps/desktop/package-lock.json`). Only Electron is redistributed: the
installers contain Electron's MIT license (`LICENSE.electron.txt`) and
Chromium's third-party notices (`LICENSES.chromium.html`), both placed by
electron-builder, plus Viffr's `LICENSE` in the app's resources. The app has no
runtime npm dependencies; electron-builder and its tooling are build-time only.
`npm run check:licenses` verifies that the desktop lockfile matches its manifest
and that Electron's license is MIT. Electron upgrades require reviewing
Chromium's notices for new license terms. Startup assets reuse the recorded
project icon; the Linux launcher icons are resized copies of it. These checks
provide provenance, not a blanket legal opinion.
