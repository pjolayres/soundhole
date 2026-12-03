# Soundhole

A small guitar tuner and metronome that installs like an app and works offline.

## What it does

**Tuner**
- Listens through the microphone and shows the note, how many cents flat or sharp you are, and the frequency.
- Picks the nearest string automatically, or tap a string to tune only that one.
- Tunings: Standard, Drop D, Half step down, Whole step down, Drop C, DADGAD, Open G, Open D, Open E, and Chromatic.
- "By ear" mode plays each string's reference note so you can tune without the microphone.
- Adjustable reference pitch (A4 from 415 to 466 Hz, default 440).

**Metronome**
- 30 to 260 BPM with a slider, plus and minus buttons (hold to repeat), and tap tempo.
- 1 to 12 beats per bar, with an optional accent on beat one.
- One, two, three (triplets) or four clicks per beat.
- Clicks are scheduled on the audio clock, so timing stays steady even if the screen stutters.
- On a keyboard: Space starts and stops, T taps the tempo, arrow keys nudge it.

The screen stays awake while the tuner is listening or the metronome is running. Settings are remembered on the device.

## Install it on your phone

Open the site's address in your phone's browser, then:

- **Android (Chrome):** tap **Install** at the top of the tuner, or use the browser menu's **Install app**.
- **iPhone or iPad (Safari):** tap **Share**, then **Add to Home Screen**.

Once it has opened once with a connection, it works with no connection at all.

## Host it on GitHub Pages

1. Put these files at the root of a repository.
2. In the repository, open **Settings → Pages**, set **Source** to **Deploy from a branch**, pick `main` and `/ (root)`, and save.
3. After a minute the app is live at `https://<your-username>.github.io/<repository-name>/`.

The microphone and offline mode both need HTTPS, which GitHub Pages provides.

## Updating

Installed copies run from their offline cache. After changing any file, raise the version at the top of `sw.js` (for example `soundhole-v1` to `soundhole-v2`) so phones download the new files. The update applies the next time the app is opened.

## Files

| File | Purpose |
| --- | --- |
| `index.html`, `styles.css` | Layout and look |
| `app.js` | Screens and controls |
| `tuner.js` | Microphone input, pitch detection (YIN), tunings, reference tones |
| `metronome.js` | Click scheduler |
| `audio.js` | Shared audio setup |
| `sw.js` | Offline cache |
| `manifest.webmanifest`, `icons/` | Install name and icons |
| `fonts/` | Familjen Grotesk, under the SIL Open Font License (`fonts/OFL.txt`) |

No build step and no outside requests: everything the app needs is in this folder.
