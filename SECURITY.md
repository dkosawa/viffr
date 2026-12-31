# Security

## Report a vulnerability

Please report security problems privately, not in a public issue. On GitHub, open
the repository's **Security** tab and choose **Report a vulnerability**. Include
the version or commit, your operating system, and steps to reproduce it.

Viffr is an alpha maintained in spare time. Fixes are made on `main` and in the
next preview release; older previews are not patched.

## What Viffr protects, and what it doesn't

Viffr runs terminals and edits files **with your user account's permissions**.
Anyone who can use your Viffr can do anything you can do on that computer.

It is designed for one trusted person. It is not a sandbox, a multi-user server
or a public web service.

**How access is limited**

- The server and web interface listen on `127.0.0.1` only.
- The host API needs a random token, kept in a private file in the data folder.
- Browser requests must have the expected host and origin. This stops other
  websites from reaching Viffr through your browser, and pages can't be framed.
- Remote browser access is optional. It goes through a separate loopback gateway
  that accepts only requests from Tailscale Serve carrying a verified identity.
  Tailscale Funnel (public) requests are refused.
- With [device approval](docs/browser-accounts.md) on, each new browser needs a
  one-time code approved from an admin device.
- Connections to other machines use your system's OpenSSH. An unknown host key
  needs your approval, and a changed one is refused.
- HTML in viffs and local workspace apps is shown in a sandboxed frame.

**What to watch for**

- **Other accounts on the same computer.** Unless device approval is on, any
  program or user that can reach `localhost` on the machine can use Viffr. Don't
  run it on a computer shared with people you don't trust.
- **Never expose the ports.** Don't bind, forward or proxy ports 5173, 4317 or
  5180 to a network. Use Tailscale Serve or an SSH tunnel.
- **MCP access is full by default.** A connected AI can type into any terminal.
  Choose **Read only** or limit it to one workspace when that's enough.
- **Auto-approve** accepts an agent's one-time permission prompts without you.
  It is off by default; prefer a time limit to **Always**.
- **Approval devices are a convenience, not a boundary.** Limits on what a device
  shows don't isolate it from the rest of your files.
- **Cloud dictation.** Built-in Whisper keeps audio on your computer. Other speech
  providers receive your recordings.
