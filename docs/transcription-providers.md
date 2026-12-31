# Transcription provider framework

Voice capture, provider protocols, transcription jobs, and terminal input are
separate components. Adding a provider never changes microphone capture or
terminal delivery. Models and credentials are host configuration, not repository
content.

## Profiles and protocols

**Settings → Voice** stores up to sixteen named profiles and one active provider.
Each profile has a stable ID, endpoint, adapter, model, language, timeout,
authentication method, and provider-specific options. Switching providers retains
the others' settings. Available adapters:

| Adapter | Request | Transcript | Intended services |
| --- | --- | --- | --- |
| Built-in Whisper | 16 kHz mono signed PCM16, little-endian | Worker output | Local English CPU inference |
| OpenAI-compatible | Multipart file/model/language | JSON `text` | OpenAI and compatible cloud/local APIs |
| Whisper.cpp | Multipart file/language, JSON response requested | JSON `text` | Local Whisper with audio conversion enabled |
| Deepgram | Raw audio with model/language/options in query | `results.channels[0].alternatives[0].transcript` | Deepgram Listen |
| AssemblyAI | Upload audio, submit job, poll until complete | JSON `text` | AssemblyAI v2, including regional base endpoints |
| Custom HTTP | Multipart, binary, or JSON with base64 audio | JSON pointer or plain text | Other synchronous HTTP transcription services |

Custom HTTP supports named audio, model, language and MIME fields. Leave optional
fields blank to omit them. JSON pointers use RFC 6901, for example `/text` or
`/results/0/transcript`; no expressions or user code are evaluated. Options are a
JSON object of text, number, boolean, or flat-list values (at most 32 list items
and 64 KiB of options per profile). Lists become repeated `name[]` multipart
fields, repeated query parameters for raw audio, or native JSON arrays. Scalar
options become body fields or query parameters. For example, the OpenAI preset
can use `{"keywords":["Viffr","Stock Scout","NVIDIA"]}`. Its `gpt-transcribe`
model receives `languages[]`; older compatible models and Whisper receive the
singular `language` field. See the [OpenAI file transcription guide](https://developers.openai.com/api/docs/guides/speech-to-text). Dedicated adapters
are required for protocols beyond these mappings, such as vendor-specific
WebSockets, signing, streaming events, or other asynchronous job protocols.
“Custom HTTP” does not promise universal compatibility with every vendor API.

Authentication supports none, Bearer, Token, and a custom credential header
(e.g. `api-key`, `x-api-key`, or `authorization`). HTTPS is the default requirement
for remote endpoints. HTTP is allowed on loopback; other trusted-network HTTP
requires explicit opt-in. Redirects are rejected to prevent forwarding a key to
another destination. Put credentials in the API key field, never the endpoint or
provider options. Changing adapter, endpoint, or authentication clears stored
credentials unless explicitly replaced. Rename/model/language changes preserve
the key.

## Storage and migration

`<host-data>/dictation.json` is version 2, private to the host user, written through
an exclusive private temporary file and atomic rename. Updates require the saved
revision. GET responses expose only `hasApiKey` and `credentialSource` metadata.
Only the official OpenAI endpoint with Bearer authentication can use
`VIFFR_TRANSCRIPTION_API_KEY` / `OPENAI_API_KEY` from the host environment.

Version-1 OpenAI/local settings migrate in memory to a single profile, preserving
the revision, enablement, endpoint, model, and credential. The file is rewritten
only on an explicit save. Corrupt or unsupported versions are preserved and
reported as errors. Disabling dictation does not delete provider profiles. There is no automatic
cloud fallback.

## Jobs and failure behavior

The browser uses authenticated host API endpoints:

- `POST /api/dictation/jobs`: `{ requestId, mime, audio }`, where audio is base64.
  Returns a job immediately (202), or an existing completed job (200).
- `GET /api/dictation/jobs/:id`: status, elapsed time, selected provider identity,
  and either a transcript or a sanitized error.
- `DELETE /api/dictation/jobs/:id`: cancels delivery and aborts upstream requests.
- `/api/dictation/settings`: GET and revision-checked POST.

The original synchronous `/api/dictation/transcribe` endpoint remains for trusted
callers; the browser polls jobs so a slow model does not require an open proxy
request. Each job snapshots its selected profile. Later settings edits do not
change its destination. Timeouts are configurable from 10 to 600 seconds.
Successful results remain available across settings edits. Same-ID/same-audio
retries reuse pending or completed work; reusing an ID for different audio fails.
Failed/cancelled jobs require an explicit retry. Polling errors preserve browser
audio; retrying recovers an existing job without another provider upload.

Browser recordings and HTTP provider uploads are limited to 12 MiB.
For built-in Whisper, the browser converts recordings to `audio/x-viffr-pcm16`
before submitting a job (ten minutes plus one second of codec padding).
The host refuses to forward this internal format to an HTTP provider.
The host runs one built-in job at a time across all profiles. HTTP providers
allow one job per Whisper server profile or two per other profile. The global
limit is four concurrent jobs. Completed results expire after ten minutes and are pruned on subsequent job
requests, up to 64 cached jobs. Audio is released when the provider call completes; the host job
cache holds metadata and transcript text, not an audio archive. Job state is
in-memory and does not survive a host restart. The browser retains the recording
and can explicitly retry it. Provider work/charges already completed cannot be
undone by cancellation, timeout, or host restart.

Transcript text is validated before reaching the terminal: empty, oversized, and
terminal-control-character responses fail. Terminal paste is acknowledged before
Enter. Uncertain delivery blocks automatic reinsertion. No adapter has access to
terminal commands or input leases.

## Extending the framework

1. Define a new adapter ID/descriptor and optional preset in
   `packages/transcription/index.ts`. This is portable domain/configuration code.
2. Implement `TranscriptionAdapter.transcribe` in `apps/host/transcription` and
   register it in `transcriptionRegistry`. Use the supplied AbortSignal and fetch
   transport, bounded response reader, explicit authentication, and redirect
   rejection. Return text; never write terminal input. Keep provider error bodies
   and credentials out of user-visible errors.
3. Test request encoding, response parsing, cancellation, errors, and credential
   routing with injected fetch. Add host integration tests for new job behavior.
   The registry/catalog test prevents UI adapters without an implementation.
4. If native tools are needed, put process/platform policy in
   `apps/host/platform`, expose a public capability, and retain portable HTTP
   operation for other hosts. Never import native process APIs into provider UI.

See [local deployment](local-transcription/README.md) and
[terminal dictation](voice-prompts.md). Live vendor acceptance is separate from
fixture tests; no cloud recordings are uploaded by the automated test suite.
