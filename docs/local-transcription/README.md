# GPU Whisper on an NVIDIA Jetson Orin Nano

This is an optional, worked example. Viffr's built-in Whisper needs none of it.

Viffr consumes a transcription HTTP service; it does not load CUDA or a model in
its web/API process. The service has its own lifecycle, memory limit, and model.
Changing or restarting it cannot stop Viffr terminals. Other local engines can be
configured using the OpenAI-compatible or custom HTTP adapters.

## Verified build inputs

This deployment is built from whisper.cpp **v1.9.6**, commit
`96ec4d9823e9d0211944172da35f9f29134af990`, using CUDA 13.2 and architecture 87.
The checked-in `whisper-temp-cleanup.patch` is applied to this private build. It
ensures both temporary audio files are removed even if FFmpeg conversion fails.
No patch is submitted upstream. The source and MIT license accompany the local
installation manifest; the binaries and models are outside the Viffr repository.

FFmpeg **8.1.3** is built from its official source archive, SHA-256
`7138d28c96d9d3e3af4ee3d8cad72741f8ffb40da90c1112235dea3ecd3178a3`.
It enables audio decoding for browser MP4/AAC, WebM/Opus, Ogg, WAV, MP3 and FLAC,
and disables network protocols. CMake's official ARM64 archive is checked against
its published SHA-256 list before use. `base.en-q5_1`, `small.en-q5_1`, and
`silero-v6.2.0` are downloaded through the pinned Whisper source's model scripts.
The installation manifest records the resulting model and executable hashes.

Build conservatively on an 8 GB device with other active applications. Use one
compiler worker and monitor available memory. Two independent compiler workers
were stopped by memory pressure during validation on this busy device. The build
resumed from its completed objects using one worker, a 900 MiB systemd scope,
and CUDA 13.2’s supported internal optimizer parallelism
(`NVCC_APPEND_FLAGS="--split-compile=2 -Xptxas=--split-compile=2"`). No GGML kernels
were removed or replaced. Do not stop user terminals to make space. Avoid running
browser bundling and CUDA compilation simultaneously.

Representative Whisper configuration (substitute absolute paths):

```sh
cmake -S WHISPER_SOURCE -B BUILD_DIR -DCMAKE_BUILD_TYPE=Release \
  -DCMAKE_CUDA_COMPILER=/usr/local/cuda-13.2/bin/nvcc \
  -DCMAKE_CUDA_ARCHITECTURES=87 -DCMAKE_CUDA_FLAGS_RELEASE='-O2 -DNDEBUG' \
  -DGGML_CUDA=ON -DGGML_CUDA_NCCL=OFF -DGGML_NATIVE=OFF \
  -DWHISPER_BUILD_TESTS=OFF -DBUILD_SHARED_LIBS=OFF
cmake --build BUILD_DIR --target whisper-server whisper-cli --parallel 1
```

FFmpeg's private build uses:

```sh
./configure --prefix=INSTALL_DIR --disable-everything --disable-autodetect \
  --disable-network --disable-doc --disable-debug --enable-ffmpeg \
  --enable-protocol=file,pipe --enable-demuxer=mov,matroska,ogg,wav,mp3,flac \
  --enable-decoder=aac,opus,vorbis,pcm_s16le,pcm_f32le,pcm_s32le,pcm_s24le,pcm_u8,mp3,mp3float,flac \
  --enable-muxer=wav,mp4,webm,ogg --enable-encoder=pcm_s16le,aac,opus \
  --enable-filter=aresample,anull --enable-swresample
make -j1
make install
```

AAC encoding is used for the MP4 format fixture; WebM acceptance uses an actual
Chrome MediaRecorder capture. The native experimental Opus encoder produced a
partially silent fixture on this build, so its output is not used as acceptance
evidence. Normal Viffr use only needs decoding and WAV output. Model quality and speed must be measured on the
actual device. A synthetic or public speech fixture is not iPhone acceptance.

## Managed user service

Prepare a JSON file outside the repository containing:

```json
{
  "server": "/absolute/install/bin/whisper-server",
  "ffmpeg": "/absolute/install/bin/ffmpeg",
  "model": "/absolute/install/models/ggml-small.en-q5_1.bin",
  "vadModel": "/absolute/install/models/ggml-silero-v6.2.0.bin",
  "port": 8178,
  "threads": 2,
  "memoryMaxMiB": 1536
}
```

From Viffr's source checkout:

```sh
node scripts/local-transcription.ts plan --config /absolute/service.json
node scripts/local-transcription.ts install --config /absolute/service.json
node scripts/local-transcription.ts enable
node scripts/local-transcription.ts status
```

`plan` prints the exact unit without writing anything. `install` refuses to
replace an unrelated service. This helper supports Linux systemd user services;
macOS and Windows report this operation unavailable and can connect to separately
managed local servers through the same portable provider settings.

The unit binds `127.0.0.1:8178`, loads the selected model, enables VAD, and resets
context between recordings. FFmpeg temporary files live in the service's private
runtime directory, with `UMask=0077`, and are removed after each request. The
runtime directory is removed on service stop. The service has a memory cap,
restart rate limit, and elevated OOM score so memory pressure prefers it over
ordinary user work. After a failure, systemd waits 45 seconds before trying
again. This keeps automatic retries within the three-start limit per 120 seconds
even if memory pressure lasts several minutes. A manual stop still stays stopped.
These controls do not create additional GPU memory.

Select **Local Whisper** in Viffr's Voice settings. Its endpoint is
`http://127.0.0.1:8178/inference`, authentication is **None**, and the model field
is a descriptive label: changing it does not hot-swap the server's loaded model.
To change models, update the service JSON, reinstall the owned unit, and restart
only the transcription service. Keep model and executable versions available
until that restart succeeds.

```sh
node scripts/local-transcription.ts restart
node scripts/local-transcription.ts stop
```

Health is available at `http://127.0.0.1:8178/health`. Service logs are available
through `journalctl --user -u viffr-transcription.service`. Cancellation prevents
Viffr delivery; the underlying inference server may finish an already-running
request. A failed or interrupted Viffr job never falls back to a cloud service.

## Installed deployment and validation

The verified Orin deployment uses `small.en-q5_1` on CUDA, with English selected,
two CPU threads, Silero VAD, and a 1.5 GiB service memory limit. Its provider is
named **Local Whisper (Orin, English)**. It is enabled and selected in Viffr;
the existing cloud profile is preserved. Close and reopen an already-open
Dictate panel to load settings changed outside that browser.

Runtime files are outside the repository:

- `~/.local/share/viffr/transcription/whisper-1.9.6-cuda13.2/`: executables,
  models, source archives, licenses, validation reports, and a SHA-256 manifest.
- `~/.local/share/viffr/transcription/service.json`: private service configuration
  (mode 0600).
- `~/.config/systemd/user/viffr-transcription.service`: managed user unit.

The installed unit is enabled and user lingering is enabled. Boot persistence
was configured but a machine reboot was not performed. The HTTP health check,
CUDA backend initialization, memory limit, and empty temporary-audio directory
were verified after browser acceptance.

Measured on the Linux ARM64 Orin Nano with CUDA 13.2, using repeated requests for
an approximately nine-second synthetic English finance recording:

| Engine | Model | Warm median request time | Peak process RSS |
| --- | --- | ---: | ---: |
| CUDA | base.en-q5_1 | 0.74 s | 707 MiB |
| CUDA | small.en-q5_1 | 1.19 s | 906 MiB |
| CPU | base.en-q5_1 | 7.17 s | 185 MiB |
| CPU | small.en-q5_1 | 28.69 s | 381 MiB |

These are fixture measurements, not latency guarantees. CPU reference runs
overlapped compilation, so they are not a controlled CPU/GPU speed comparison.
Process RSS does not measure total GPU/shared memory usage. The small model
handled wording and a five-second pause more accurately in these fixtures;
both models still made a word error in a noisy recording.

Acceptance covered WAV, actual Chrome WebM/Opus, normal and fragmented MP4/AAC,
silence, pauses, numbers, synthetic noise, repeated requests, malformed-audio
rejection, recovery, and temporary-file cleanup. The production browser flow
also completed two consecutive MediaRecorder recordings through Viffr's real
job API and the installed GPU service, with terminal writes confined to a test
fixture. Mobile viewport layout and keyboard focus were checked. Physical
iPhone microphone behavior remains unverified.

`npm run check` passed with 373 tests and no skips, and both relevant host
integration tests passed, including a real fixture PTY. Cloud adapter behavior
was tested using controlled HTTP responses, not paid live-service requests.
Native execution was verified only on Linux ARM64; explicit macOS/Windows
policy inputs do not establish native platform acceptance. The five existing
running terminal identities survived deployment and verification.

An installed `bin/whisper-server-cpu` and the base English model provide an
explicit lower-memory alternative. To select it, change the service JSON's
`server` and `model` paths, reinstall the owned unit, and restart only the speech
service. Update the Viffr profile's descriptive model label to match. There is
no automatic change of engine or provider on failure.
