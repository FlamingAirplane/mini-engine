# Now reading (optional example)

A screen that shows the manga or light novel you read most recently on AniList: its title, your chapter and its cover. It reads a **public** AniList list. No key, no login, and no extension needed.

## Use it

1. Open the editor and choose **File → Open a file…**, then pick `examples/now-reading/now-reading.json`.
2. Select **Now reading board** and open the **Details** tab. Under **Settings of Now reading**, set **AniList username** to your name on AniList. The text `your-anilist-name` is only a placeholder.
3. Press **Play**. The screen shows your newest in-progress entry. It checks again every 10 minutes while the game runs.
4. To put it on your website, export the game as usual. The exported page fetches AniList when it opens.

## Good to know

- **Your list must be public** on AniList, or the screen stays on its quiet "NOW READING" label.
- **Quiet fallback:** placeholder name, no internet, a private or empty list, or a cover that will not load: the screen never shows an error. It shows the title and chapter it has, or just the label.
- **Covers:** AniList's picture server allows other sites to use its pictures. A page opened from a file on your computer may or may not show the cover (the browser decides). The title and chapter show either way. This still needs a check in a real browser.
- **Only public information is read:** the name you type is the only thing sent to AniList.

## Change it

- The script is in `now-reading.script.js`. The scene file is built from it, so after an edit run:
  `node examples/now-reading/make-scene.mjs`
- Tests (mocked responses, no network):
  `node --test tests/examples/now-reading.test.mjs`
