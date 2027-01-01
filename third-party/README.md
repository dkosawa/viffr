# License supplements

`xterm-5.5.0.txt` is the unmodified [xterm.js 5.5.0 license](https://github.com/xtermjs/xterm.js/blob/5.5.0/LICENSE), verified against upstream. It supplements the missing license files in the npm packages `@xterm/headless@5.5.0` and `@xterm/addon-serialize@0.13.0`. Version changes require review.

`remark-math.txt` is the unmodified [remark-math license](https://github.com/remarkjs/remark-math/blob/main/license). It supplements the missing license files in the npm packages `remark-math` and `rehype-katex`, which are published from that repository under MIT.

## SSH acceptance fixtures

The test-only `ssh2@1.17.0`, its optional `cpu-features@0.0.10` accelerator and
`buildcheck@0.0.7` build helper declare MIT using legacy `licenses` arrays rather
than `license`. Their installed top-level LICENSE texts were reviewed as MIT.
The metadata checker has exact-version fallbacks for these three packages,
including runners where optional native packages fail to install. They are dev
dependencies and are excluded from distributed Viffr packages. `cpu-features`
also contains Google's Apache-2.0 cpu_features sources and upstream notices;
those remain in the test dependency and are not redistributed by Viffr.

## Built-in Whisper

Built-in dictation uses the platform-specific `@fugood/node-whisper-*`
optional package pinned in the npm lockfile. Its native binding, whisper.cpp
and the quantized OpenAI Whisper Base English model have accompanying notices
in `whisper.node-MIT.txt`, `whisper.cpp-MIT.txt` and `whisper-model-MIT.txt`.
Release inventories include the installed package and the model digest.
