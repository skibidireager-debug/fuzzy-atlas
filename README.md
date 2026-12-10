# Fuzzy Atlas — an AI web browser

A desktop web browser for Mac and Windows with an AI assistant built in.
Inspired by AI browsers like ChatGPT Atlas, with its own name and look.

## What it does

- **Normal browsing**: tabs, address bar, back/forward/reload, right-click menu.
- **Ask sidebar** (the **Ask** button, or Ctrl/Cmd+E): chat with the AI about the page you're on.
  The "This page" chip lets the AI read the page; turn it off for general questions.
- **Ask about a selection**: highlight text on any page, right-click, choose "Ask AI about…".
- **New tab page**: type a question to get an answer right there, a web address to go there,
  or press "Search the web".
- **Agent mode** (🤖 chip): tell it a task ("find the cheapest flight to Lisbon next Friday")
  and it clicks, types and opens pages for you, showing each step. Press the square button to stop.
  It stops and asks before purchases, sending messages, passwords or deleting things.
- **Browser memories** (off by default, turn on in Settings): remembers pages you visit so you can
  ask things like "what was that hotel I looked at yesterday?". Stored only on your computer;
  you can view and delete them in Settings.
- **Pick your AI** in Settings › AI:
  - **Google Gemini (free)**: get a free key at https://aistudio.google.com/apikey (sign in with Google,
    click "Create API key", paste it into Settings). Free use has a daily limit.
  - **Ollama (free, offline, private)**: install from https://ollama.com/download, then run
    `ollama pull llama3.2` once. No key needed.
  - **ChatGPT (OpenAI)** or **Claude (Anthropic)**: paid keys from platform.openai.com/api-keys
    or console.anthropic.com.
  Keys are encrypted with your computer's keychain.
- **Make it yours** (Settings › Look and New tab): light/dark theme, accent colour, sidebar on the
  left or right, sidebar width, text size, compact tabs, new tab greeting, background (presets or any
  picture link), your own shortcut tiles, and an "AI personality" box (e.g. "reply casually in Spanish").

## How to install it (easy way)

**Windows**: download `Fuzzy-Atlas-0.1.0-Windows.exe` and double-click it. Nothing to install.
If Windows shows "Windows protected your PC", click **More info**, then **Run anyway**.

**Mac**: download the right zip (Apple chip M1/M2/M3/M4: `Mac-arm64`; older Intel Mac: `Mac-x64`.
Not sure? Apple menu > About This Mac: "Chip: Apple" means arm64). Double-click the zip, then drag
**Fuzzy Atlas** into your **Applications** folder.
The first time, macOS may say the app "is damaged" or "can't be opened" because it isn't registered
with Apple yet. To fix it once: open **Terminal** (search "Terminal" with Cmd+Space), paste this line and press Enter:

    xattr -cr "/Applications/Fuzzy Atlas.app"

Then open Fuzzy Atlas normally.

## How to run it from the source code

1. Install **Node.js** (the "LTS" version) from https://nodejs.org. Just click through the installer.
2. Unzip the Fuzzy Atlas folder somewhere, like your Desktop.
3. Double-click:
   - **Mac**: `Start Fuzzy Atlas (Mac).command`
     (the first time, Mac may block it: right-click it, choose **Open**, then **Open** again)
   - **Windows**: `Start Fuzzy Atlas (Windows).bat`
     (if Windows shows "Windows protected your PC", click **More info** then **Run anyway**)
4. The first start downloads what it needs (about a minute). Then Fuzzy Atlas opens.
5. Settings opens by itself the first time: follow the steps there to get a free Gemini key, paste it, press **Save**.

## Making a real installer (.dmg / .exe)

On a Mac: open Terminal in this folder and run `npm install` then `npm run dist:mac`.
On Windows: `npm install` then `npm run dist:win`.
The installer appears in the `dist` folder. (Not code-signed yet, so Mac/Windows will warn the first time.)

## Keyboard shortcuts (Ctrl on Windows, Cmd on Mac)

T new tab · W close tab · L address bar · R reload · E toggle AI sidebar · [ back · ] forward

## Files

- `src/main.js` — window, tabs, chat and agent wiring
- `src/ai.js` — talks to OpenAI (ChatGPT) and Anthropic (Claude), with streaming
- `src/agent.js` — agent mode (reads the page, decides an action, does it, repeats)
- `src/store.js` — settings, encrypted keys, memories, history
- `src/ui/` — the browser's look (tabs, address bar, sidebar, new tab page, settings)
