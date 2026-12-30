# Starter sounds: sources and licences

`jump.wav`, `coin.wav`, `hit.wav` and `click.wav` are the starter sounds for release 1.2, ready for the asset drawer and starter games. `chime.wav` is the example loop used by the room and the sample games.

All five files are generated from scratch by `examples/make-sounds.mjs` using pure math (sine waves and an envelope). Nothing was recorded, downloaded, bought or copied, and no third-party samples or tools were used. The files are dedicated to the public domain under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) (Made for Mini Engine), so no credit line is required.

`examples/sounds/library.json` lists the four starter sounds with their names, relative paths, lengths and credit for the asset drawer.

| File | Role | Length | Bytes | SHA-256 |
|---|---|---|---|---|
| `jump.wav` | Starter: a quick upward slide | 0.22 s | 9746 | `bf33adfe049fe688c849dfe28001fc2bb9661422cecd20c299867f2a7880110f` |
| `coin.wav` | Starter: two bright notes, B5 then E6 | 0.35 s | 15478 | `cece237ab103e4546a1432271f77515c47b190ea7c9aa484e669cec42edf5bdb` |
| `hit.wav` | Starter: a short low thud with a bright knock | 0.18 s | 7982 | `2722bc72af7e91e3709972554de00688dd7cad6a1dd73dfa109b21ffaaaba46d` |
| `click.wav` | Starter: a very short high tick | 0.06 s | 2690 | `7a35962f80f0eff5f21acffa20830d4ac3486790cba0360d0dff477ece010b83` |
| `chime.wav` | Example loop: C, E, G, then a short silence | 1.6 s | 70604 | `03557d9ddfe897be040380863f4502f5e98f24cc6885e88af7bcef9859f3e4a6` |

Format: WAV (PCM), mono, 22050 Hz, 16-bit. The four starter sounds together are 35,896 bytes (about 35 KB), and the file bytes are the same on every run.

To regenerate them from the mini-engine folder:

```sh
node examples/make-sounds.mjs
```
