# Viffr patch to vt100

Upstream: https://github.com/doy/vt100-rust
Base: crates.io vt100 0.16.2, copied from Cargo's verified registry cache.
Registry archive SHA-256: `054ff75fb8fa83e609e685106df4faeffdf3a735d3c74ebce97ec557d5d36fd9`
License: MIT; upstream copyright and license are retained in LICENSE.
Local version: 0.16.2-viffr.1. This is a modified dependency, not an upstream release.

Viffr changes (2026-10-16):
- Preserve normal-buffer rows above the cursor in scrollback when reducing
  terminal height, instead of truncating the cursor and recent output.
- Keep alternate-buffer resize behavior unchanged, and adjust saved cursor
  positions with the retained normal content.
- Apply workspace rustfmt formatting to the copied sources.
- Set the local package version and omit unused upstream development dependencies.
  Cargo.toml.upstream preserves the original manifest.

Runtime regression tests live in crates/terminal-runtime/src/screen.rs. Review
this patch against every upstream update. Remove the fork once an upstream
version provides and passes the required resize behavior. Width reflow is not
implemented by this patch.
