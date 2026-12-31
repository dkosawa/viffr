# Backdrops

The dashboard and each workspace desktop draw a backdrop behind their content.
Choose it in **Settings > Appearance**:

- **Dashboard settings** set the dashboard's backdrop. It is also the backdrop
  of every workspace that hasn't chosen its own. This computer's host stores it.
- **Workspace settings** can keep *Use the dashboard's backdrop* or choose one
  for that workspace. The workspace's host stores the choice, so a remote
  workspace keeps its backdrop on every device.

| Scene | Look |
| --- | --- |
| Aurora (default) | Soft curtains of light drifting across a dark sky |
| Horizon | A glowing horizon over a perspective grid rolling toward you, under faint stars |
| Starfield | Stars at two depths drifting past a nebula |
| Circuit | Circuit traces with a glow that orbits slowly |
| Hex grid | A honeycomb with a scan line passing through |
| Dots | The original quiet dot grid |
| Plain | A flat dark background |
| Your image | A PNG, JPEG, GIF, WebP or SVG image under 2 MB, covering the area |

Every backdrop has an **accent** hue for the built-in scenes, a **dim** amount
(0–90%) to darken it behind content, and **motion** on or off. Motion only
transforms prerendered layers on the compositor; on the Linux ARM64 development
machine it made no measurable difference to main-thread or GPU-process CPU.
Motion always stops when the system asks for reduced motion.

Settings are stored in `<dataDirectory>/appearance.json` with a revision, so
two clients can't overwrite each other. Images go in
`<dataDirectory>/backdrops/`, named by their SHA-256 hash, and are shown as CSS
images, where SVG scripts never run. An image no setting uses is deleted an
hour after upload, at the next save. Deleting a workspace removes its backdrop
entry at the next save. A host from before backdrops shows the default scene,
and settings ask for a restart.
