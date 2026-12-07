#!/bin/zsh -f
set -eu
app="${0:A:h}/Latchlight LAN.app/Contents"
cd "$app/Resources/Game"
exec "$app/Helpers/node" tools/serve.mjs --open-solo --lang=en
