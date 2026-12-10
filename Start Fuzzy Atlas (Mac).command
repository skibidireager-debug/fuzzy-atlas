#!/bin/bash
# Double-click to start Fuzzy Atlas on a Mac.
cd "$(dirname "$0")"
if ! command -v npm >/dev/null 2>&1; then
  echo "Node.js is not installed. Opening the download page..."
  open "https://nodejs.org/en/download"
  read -p "Install Node.js (the LTS version), then double-click this file again. Press Enter to close."
  exit 1
fi
if [ ! -d node_modules ]; then
  echo "First start: downloading what Fuzzy Atlas needs (this takes a minute)..."
  npm install || { read -p "Install failed. Press Enter to close."; exit 1; }
fi
npm start
