# Terminal dictation

Every terminal has a **Dictate** button beneath its normal terminal screen.
Hold a terminal on a dashboard card for 600 ms to open that screen with the Dictate
button focused. Scrolling cancels the hold; an ordinary tap opens the terminal normally.
The session menu also offers **Open with dictation…** (Shift+F10). Shells, AI
sessions, grouped sessions, and custom terminal types share these controls.
Opening the terminal never starts the microphone. Dictate and Enter are grouped
on the left of the footer, with Auto-approve on the right. There is no Timing button.

## Setup

On a fresh installation, tap **Dictate** and allow microphone access in a
secure browser context (localhost or HTTPS). **Built-in Whisper** recognizes
English locally on the Viffr computer. The browser decodes the recording and
sends audio to that computer. A separate CPU process handles one recording at
a time and exits after each job, releasing the model memory. No account, API key,
GPU, FFmpeg installation or speech service is required.

Full and service-only archives include the platform engine and model. Source
installs use npm optional packages and a postinstall script to fetch
[Whisper Base English Q5_1](https://huggingface.co/ggerganov/whisper.cpp/blob/main/ggml-base.en-q5_1.bin)
into `bin/whisper`. Viffr checks the 57 MiB model against the pinned SHA-256
before installation and before inference. Repeat installs reuse a verified copy.
For offline builds, set `VIFFR_WHISPER_MODEL` to a local copy before `npm ci`.
Set `VIFFR_SKIP_WHISPER=1` to skip the download. A failed download leaves the
rest of Viffr usable. Check **Settings → Voice** for missing components. Run
`npm run whisper:install` from the checkout after restoring connectivity, then
restart the host. If optional packages were omitted, reinstall with
`npm ci --include=optional` first.

Viffr preserves saved providers and disabled settings on upgrades. To switch,
open **Settings → Voice**, add **Built-in Whisper** if needed, select the active
provider, enable dictation and save. **Local Whisper** connects to a separately
managed Whisper.cpp HTTP server, such as a GPU-accelerated setup. Other presets
include OpenAI, OpenAI-compatible services, Deepgram, AssemblyAI and custom HTTP.
For other languages, choose a provider that supports them. Cloud providers may
charge for usage. Viffr never switches providers automatically.

Settings apply to the Viffr host serving this dashboard, including dictation into
remote terminals. Credentials live in its private data directory as
`dictation.json`, outside the repository. Settings responses expose credential
presence/source without returning keys. Changing an endpoint, adapter, or
authentication method clears stored credentials unless explicitly replaced.

See [provider setup and extension](transcription-providers.md) for request formats,
custom response mappings, credentials, jobs, and version-1 migration, and
[local Whisper deployment](local-transcription/README.md) for the managed Orin
service. The model label in a Whisper profile describes the model already loaded
by that service; it does not change the running model.

## Recording and delivery

**Tap Dictate** to start, and tap it again to finish. While “Initializing,
please wait…” appears the microphone is still opening. Once capture starts, a
translucent green strip above the buttons shows **Tap Dictate when done**, elapsed
time, the microphone level and **Cancel**, which discards the recording. The
buttons stay anchored at the bottom, so the strip never moves Dictate away from
your thumb. Keyboard users can focus Dictate and press Space or Enter; key repeat
never starts extra recordings. Holding Dictate [moves buttons](apps.md) instead. Pauses in speech do not end recording. Each recording obtains
a fresh microphone stream and recorder; no browser speech-recognition API is used.

The **second tap** stops capture, transcribes the completed recording, and inserts
text at the terminal cursor. The green strip disappears immediately; a compact
status shows progress while transcription finishes. Edit the text in the terminal,
then use the always-visible **Enter ↵** button to submit. Enter is disabled while
recording, processing, or recovering a retained recording, to avoid submitting
an incomplete prompt. Otherwise it presses Enter, including to answer the
terminal's selected approval question. There is no separate Approve button.
Dictation and Enter never focus the terminal input or summon the phone keyboard.
Recognized newlines and tabs become spaces; paste and input-lease protections
remain in effect.

Tapping again before microphone permission completes cancels that attempt.
Window blur, minimizing, switching tabs, or losing terminal control stops capture
and retains completed audio without uploading or submitting it. The browser's
permission prompt does not count as leaving.
A microphone interruption also retains captured audio. Recordings stop after ten
minutes or when they exceed 12 MiB. Oversized recordings cannot be transcribed; discard them and record a shorter
prompt. Startup and stopping have bounded timeouts, and
late callbacks from discarded recordings cannot change a new recording.

If transcription fails, a compact message offers **Retry** and a dismiss icon
that discards the retained recording. Cancelling an upload retains the audio. Failed uploads never send
Enter. A completed transcript survives a failed terminal connection, so retrying
insertion does not re-transcribe it. If an input acknowledgement is lost, Viffr
blocks automatic reinsertion and offers **Copy text**; check the terminal
before manually pasting. Transcription jobs are deduplicated on the host by recording identity and audio
fingerprint for ten minutes (up to 64 results). The browser polls progress, so
slow local inference does not depend on one long-lived HTTP request. Failures require an explicit retry. Provider cancellation cannot undo
work or charges that the provider has already completed.

Up to eight recordings are retained **in memory in the current browser tab**,
including across closing/minimizing and reopening a terminal. Reloading or closing
the browser tab loses them; retry or copy the transcript before leaving. Viffr does not persist audio. The separately managed Whisper service uses private temporary
audio files for conversion and removes them after each request. Closing the terminal view never stops its process.

## Sounds and haptics

Swiping between dashboard workspaces, apps and terminals plays a soft tick
as each card comes into focus. The same cue plays when using Previous or Next.
Browsers with vibration support also give a short pulse for each card and
when recording starts or stops. A falling tone signals
that recording has stopped and transcription is starting. A rising tone confirms
transcript insertion. The **Enter** button plays a whoosh when the terminal
acknowledges the keypress. The whoosh confirms delivery only. A command may
still be running or waiting for approval.

Under **Settings → Sounds & vibration**, control card ticks, dictation sounds
and vibration independently. Changes take effect immediately. The host saves
them for this approved device and restores them when it reconnects. Browsers
on installations without device approval use local storage.
If swipes are silent, tap **Test sound**. Check media volume and the selected
audio output. On iPhone, turn off Silent Mode or enable **Play ticks as media**
and tap **Test sound** again. This option can interrupt other audio. It only
applies to card ticks. Browsers without vibration support still play sounds.

## Touch scrolling

Swipe the terminal output to read earlier or later text. Ordinary shell history
scrolls locally. When an AI app enables mouse reporting, swipes go through
xterm's existing wheel protocol and Viffr's normal input-control checks. This
also supports alternate-screen applications. A swipe does not focus the input
or open the keyboard, and does not press Enter or click a terminal choice.
Horizontal gestures and two-finger zoom do not send scroll reports. The Dictate
button's press-and-hold gesture is separate from terminal-output scrolling.

## Selecting and copying output

On a phone, hold the terminal output for about half a second to open **Select
text to copy**. Select a passage using the browser's normal text selection, then
use **Copy selection**, or use **Copy all** for the captured output. **Done**
returns to the live terminal. Swiping cancels the hold and continues scrolling.

The selectable text is a local snapshot of the active terminal buffer, including
its retained scrollback. Incoming output continues in the terminal without moving
your selection. Soft-wrapped lines are joined when copied; concealed cells and
terminal control sequences are excluded. An alternate-screen app exposes its
current screen, not history the app has not rendered. Selection does not send
mouse clicks, terminal input, or microphone requests. Native iPhone selection
handles and clipboard permissions still require device acceptance testing.

## Compatibility and verification

Microphone access requires HTTPS or localhost, browser permission, and
MediaRecorder support. The browser negotiates WebM/Opus, MP4, or Ogg/Opus rather
than assuming one format. See [MediaRecorder](https://developer.mozilla.org/en-US/docs/Web/API/MediaRecorder)
and the [OpenAI transcription API](https://developers.openai.com/api/docs/guides/speech-to-text).
The optional Electron desktop wrapper currently denies media permissions; use
the browser for dictation. Native mobile audio interruptions, screen locking,
and provider/model support still need device acceptance testing.

`npm run check` covers capture cancellation, fresh streams, final-chunk ordering,
interruption recovery, bounded capture, retained drafts, host configuration,
credential redaction, payload validation, deduplication, and concurrency.
`node --test tests/integration/dictation.test.ts` starts an isolated host and local
fixture provider to verify authenticated API handling and multipart uploads.

Set `VIFFR_TEST_CHROME` to Chrome/Chromium and run
`node --test tests/browser/dashboard-voice.test.mjs`. It exercises real dashboard
and terminal components, press/hold/release, keyboard and touch cancellation, repeated recording, Enter ordering, failure/retry,
minimize/reopen recovery, cancellation, uncertain delivery, mobile alignment,
keyboard focus, grouped/custom sessions, shells, and HTTP/WebSocket terminal
transport. It also runs Chrome's native MediaRecorder with a synthetic microphone
for consecutive recordings and audio-level feedback. Transcription is mocked in
browser tests. These tests do not prove real iPhone microphone reliability,
transcription accuracy, or native macOS/Windows behavior.
