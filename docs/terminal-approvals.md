# Terminal approval requests

Codex and Claude terminals show recognized approval requests and multiple-choice
questions in their dashboard rows and workspace sidebar status. Hover the row to
read the full detected request. The workspace card also indicates pending approvals.

Use the **Auto-approve** button in the terminal footer, including dashboard
previews, to configure that terminal’s setting. You can also right-click a terminal
row in the dashboard or workspace sidebar (or use Shift+F10):

- **Off** is the default.
- **Next 30 minutes, 1 hour, 6 hours, or 24 hours** sets an absolute expiry.
- **Always** remains enabled for that terminal until switched off.

Timed settings show a live remaining-time indicator in the terminal button and
sidebar status. Open the menu again to use **+30 min**, or move the **Time to add** slider and choose **Add time**.
An extension adds to the existing expiry, preserving the time already remaining.
Concurrent or repeated extension requests cannot silently add the same time twice.
Choosing a duration preset instead starts that duration from now.

Settings belong to the terminal's host and runtime. They survive navigation,
browser closure and host restarts, and apply while the terminal is minimized.
Each terminal is independent; creating another terminal does not inherit consent.
Remote-host requests use the same authenticated workspace routing as terminal input.

Recognition is based on the visible console screen, not provider-confirmed events.
Auto-approval waits for a stable, recognized approval menu and sends **Enter once**
only when its selected answer is a one-time **Yes** or **Allow once**. It does not
change selections, choose persistent permissions, answer ordinary questions, or
send input for unrecognized layouts. CLI screen changes may require detector updates.

Codex command previews can span more than 40 rows. For these long prompts, Viffr
checks the visible screen for the command question, the two or three choices and
the confirmation footer. On a narrow screen, the second choice can wrap and push
**No** below the visible area. Viffr can still confirm **Yes, proceed** when it
is selected, the second choice repeats the start of the command, and the down
arrow and confirmation footer are visible. If the question has scrolled off the
screen, enlarge the terminal to show it again or review the request manually.

The host uses existing keeper input leases and shares the queue with human input.
It checks runtime identity, current policy, expiry, selected answer and a fresh
screen immediately before sending. Recent human input postpones automation. A
persisted attempt record prevents repeating Enter after a lost response or restart.
The menu must disappear for a stable interval before an identical request can be
approved again; very fast repeated identical menus can require manual review.
This is conservative screen automation, not an atomic provider approval API.

No keeper endpoints, launch arguments, checkpoint formats or process ownership
rules change. Existing live terminals do not need to be stopped or replaced.
