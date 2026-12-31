# Platform compatibility

Treat Linux, macOS, and Windows as design targets for every change. This is a
compatibility policy, not a claim that native hosting is complete on all three.
Read `docs/platforms.md` when changing host, terminal, filesystem, or setup code.

- Put operating-system policy in `apps/host/platform`. Application services use
  its public entry points; do not scatter OS checks, process commands, Unix
  signals, PTY imports, or executable discovery through the app.
- Preserve existing keeper endpoints, launch arguments, versioned formats, and
  process identity checks when changing the platform layer. Never stop live
  terminals just to upgrade code or run tests.
- Use host-native path APIs for host filesystem work. Browser code must treat
  remote host paths independently of the browser's operating system. Consider
  Windows drive/UNC paths, separators, filename rules, case sensitivity, links,
  permissions, and line endings. Avoid adding Unix-only path manipulation.
- Expose unavailable operations as capabilities with useful errors. Do not fake
  successful cleanup or weaken ownership/permission checks to make a port pass.
- Test policy with explicit OS/environment inputs and native behavior on the
  relevant CI runner. Use temporary paths and portable commands in tooling.
  Keep platform skips specific and documented; a skip is not validation.
- Run `npm run check`; run relevant integration tests for host changes. Report
  which platforms actually ran, and distinguish portable tests/builds from
  native PTY, lifecycle, filesystem, and browser verification.
