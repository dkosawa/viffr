# ADR 0001: Separate persistent runtimes from application behavior

Status: accepted and implemented as a preview; Linux native integration passes.
Extracted-package, macOS and real AI CLI acceptance remain pending.

## Context

Users expect shells and AI tasks to survive browser disconnection and application upgrades. Sessions group terminals but should not cause every terminal to share the same failure/upgrade boundary. Contributors need to add viewers without changing process ownership or remote routing.

## Decision

Use independent Rust processes per persistent terminal, with versioned local IPC. Keep application rules, APIs/MCP, provider adapters, and presentation in TypeScript modules. Services that restart must not own the last live handle keeping a terminal or structured AI process connected. Use the OS service manager to preserve runtime lifetimes.

Core TypeScript packages have no framework or external dependencies. Public package indexes are the only cross-package import surface. Build-time file handlers receive file access through interfaces and load lazily. The boundary checker enforces this direction.

## Consequences

Two language toolchains and protocol compatibility tests are required. Runtime binaries remain in immutable installation directories while application modules update. More processes trade a modest per-terminal overhead for isolated upgrades. Existing Node keepers are retained; selection changes only new launches. See [the runtime contract and acceptance gates](../terminal-runtime.md).

## Alternatives

An all-TypeScript implementation could preserve the same process boundaries and simplify tooling. Rust is proposed for the small process-owning core, not as a requirement for correctness. A runtime per workspace would couple independent terminals unnecessarily. A browser-owned process would violate the disconnect requirement.
