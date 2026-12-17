# Fuzzy Atlas

A fast, good-looking web browser for Mac and Windows, built on Chromium. You sign in to Google once, you get your own wallpapers, you can pin sites in a sidebar that opens them beside the page, and Claude can use the browser for you.

## Download

Get the newest version from **[Releases](https://github.com/skibidireager-debug/fuzzy-atlas/releases/latest)**:

| Computer | File |
| --- | --- |
| Mac with Apple chip (M1–M4) | `Fuzzy-Atlas-…-Mac-AppleChip-M1-M4.zip` |
| Mac with Intel chip | `Fuzzy-Atlas-…-Mac-Intel.zip` |
| Windows 10 or 11 | `Fuzzy-Atlas-…-Windows.exe` |

**Mac:** unzip, drag **Fuzzy Atlas** into Applications. The first time, right-click it and choose **Open** (it isn't from the App Store).
**Windows:** run the installer. If SmartScreen appears, click **More info › Run anyway**.

Already have Fuzzy Atlas? Use the **Update** button when it appears, or **Check for updates** at the bottom of Settings. Your tabs, history, sidebar sites, notes and wallpaper move to the new version on their own.

## What's inside

**A real browser**
- Real Chromium, so sites like Gmail, YouTube, Docs, Maps and WhatsApp Web work like in Chrome.
- Tabs you can drag, pin, mute, move to another window or put side by side (split view).
- Address bar that searches, finishes addresses as you type, and does maths (`12*4+3`).
- Bookmarks and a bookmarks bar, history, downloads, find in page, zoom per site, print, picture-in-picture.
- Private windows that keep nothing after you close them.
- Your tabs come back after a restart. Closed a tab by mistake? `Ctrl+Shift+T` (`Cmd+Shift+T` on Mac).
- Built-in ad and tracker blocker, with a one-click "allow on this site".
- Bring your bookmarks over from Chrome, Edge or Brave.

**Your Google**
- Sign in to Google once and Gmail, YouTube, Drive and the rest stay signed in.
- Your photo in the toolbar, your Google apps on the new tab page, and your unread Gmail count on the sidebar.

**Wallpapers**
- 12 built-in wallpapers, solid colours, Bing's picture of the day, or your own photos.
- Blur and darken controls, light/dark/system theme, accent colours, and a "glass" or classic look.
- Change it from **Customize** on the new tab page.

**Sidebar**
- Pin any site. It opens in a panel beside the page, so chat or music stays open while you browse.
- Comes with Gmail, Calendar, YouTube Music, WhatsApp, Claude and **Notes** (a note pad that saves as you type).
- Add the page you're on with one click, drag icons to reorder, right-click to rename, change the address or turn on **Mobile View** for a site.
- Unread counts show on the icons. Move the sidebar to the right side in Settings.

**Claude**
- **Ask Claude** (the ✦ button) opens the Claude app with your page ready to talk about.
- **Connect Claude** and then just tell Claude what you want, for example *"find me a cheap flight to Lisbon in March"* or *"read this article and give me the main points"*. Claude opens tabs, reads pages, clicks, types and scrolls in Fuzzy Atlas.
- A glowing border and a **Stop** button show whenever Claude is working. Settings shows a log of everything it did.
- Claude never types into password or card fields, and never sees your private windows.

**Other nice things**
- Memory saver: tabs you haven't used for an hour go to sleep and wake up when you click them.
- Screenshot of a page (`Ctrl+Shift+S`), commands in the address bar (type `settings`, `history`, `clear`…), keyboard shortcuts for everything.

## Connect Claude (once)

1. Install the **Claude app** for Mac or Windows from [claude.ai/download](https://claude.ai/download) and sign in.
2. In Fuzzy Atlas, open **Settings › Claude** and click **Connect**.
3. The Claude app opens and shows **Fuzzy Atlas**. Click **Install**.
4. Keep Fuzzy Atlas open and ask Claude to do something in your browser.

If the Claude app doesn't open by itself: click **Show the file** in Fuzzy Atlas's Settings › Claude. Then in the Claude app open **Settings › Extensions › Advanced settings › Install Extension…** and pick **Fuzzy Atlas for Claude**. If Claude doesn't see the browser after installing, restart the Claude app. On a work (Team or Enterprise) account, your admin may have to allow custom extensions.

The connection only works on your own computer: Fuzzy Atlas listens on a private local address with a secret key that only the Claude extension can read. Turn it off any time in **Settings › Claude**.

## Good to know

- **Google sign-in asks for a passkey that doesn't work:** choose **Try another way** and sign in with your password (or a code on your phone).
- **Netflix, Disney+, Spotify's web player and other DRM video** don't play. That needs a licence only Chrome, Edge, Safari and Firefox have. Use their apps or another browser for those.
- **Chrome extensions** aren't supported.
- To make Fuzzy Atlas open links from other apps: **Settings › System › Default browser › Make default**.

## Keyboard shortcuts

| | Windows | Mac |
| --- | --- | --- |
| New tab / window / private window | `Ctrl+T` / `Ctrl+N` / `Ctrl+Shift+N` | `Cmd+T` / `Cmd+N` / `Cmd+Shift+N` |
| Close tab / reopen it | `Ctrl+W` / `Ctrl+Shift+T` | `Cmd+W` / `Cmd+Shift+T` |
| Address bar | `Ctrl+L` | `Cmd+L` |
| Find in page | `Ctrl+F` | `Cmd+F` |
| Next / previous tab | `Ctrl+Tab` / `Ctrl+Shift+Tab` | `Ctrl+Tab` / `Ctrl+Shift+Tab` |
| Bookmark this page | `Ctrl+D` | `Cmd+D` |
| History / downloads | `Ctrl+H` / `Ctrl+J` | `Cmd+Y` / `Cmd+Shift+J` |
| Zoom in / out / reset | `Ctrl+=` / `Ctrl+-` / `Ctrl+0` | `Cmd+=` / `Cmd+-` / `Cmd+0` |

The full list is in **Settings › Keyboard shortcuts**.

## For developers

```sh
npm install
npm start          # run it
npm run mcpb       # rebuild the Claude extension (build/fuzzy-atlas.mcpb)
npm test           # end-to-end tests (Linux, needs xvfb-run)
```

Changing `version` in `package.json` on `main` builds the Mac and Windows apps on GitHub Actions and publishes a release, which the app's Update button installs. The 0.x app is kept on the `legacy-0.10` branch.

Code map: `src/main` (browser process: windows, tabs, sidebar, Google, wallpapers, Claude bridge), `src/ui` (toolbar, tabs, sidebar), `src/pages` (new tab, settings, history, bookmarks, downloads), `claude-extension` (the Claude app extension).
