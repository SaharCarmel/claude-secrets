#!/bin/bash
# Records docs/demo.gif. Needs tmux, asciinema and agg (brew install tmux asciinema agg).
# It drives a real Claude Code session that loads only this mod, on private tmux servers.
# The key in the recording is made up. The session is closed with /exit, which removes it.
set -eu
R=$(cd "$(dirname "$0")/.." && pwd)
W=$(mktemp -d)
# A fixed, empty folder: Claude Code asks once whether to trust a new folder.
CWD=/tmp/claude-secrets-demo-cwd
mkdir -p "$CWD"
# Built from pieces, so that no scanner reads this file as holding a key.
KEY="tok_$(printf 'demo0Fake%.0s' 1 2 3 4)"
COLS=100
ROWS=30

t() { tmux -L secdemo "$@"; }
screen() { t capture-pane -t d -p; }
slow() { # types $1 as a person does
  local text=$1 i
  for ((i = 0; i < ${#text}; i++)); do
    t send-keys -t d -l "${text:i:1}"
    sleep 0.035
  done
}
idle() { # waits until Claude has finished its turn
  local quiet=0
  sleep 4
  for _ in $(seq 1 90); do
    if screen | grep -q "esc to interrupt"; then quiet=0; else quiet=$((quiet + 1)); fi
    [ "$quiet" -ge 2 ] && return 0
    sleep 1
  done
}

t kill-server 2>/dev/null || true
tmux -L secrec kill-server 2>/dev/null || true
t -f /dev/null new-session -d -s d -x "$COLS" -y "$ROWS" -c "$CWD" \
  "sleep 1; claude --setting-sources project,local --permission-mode default --allowedTools Bash --model sonnet --plugin-dir $R"
t set -g status off >/dev/null
t set -g focus-events on >/dev/null
t set -g window-size latest >/dev/null
sleep 9
if screen | grep -qi "trust"; then
  t send-keys -t d Enter
  sleep 8
fi
tmux -L secrec -f /dev/null new-session -d -s r -x "$COLS" -y "$ROWS" \
  "asciinema rec --overwrite -q --cols $COLS --rows $ROWS -c 'tmux -L secdemo attach -t d' $W/demo.cast"
sleep 2.5

# 1. A token pasted in the chat: the mod takes it out before Claude reads the message.
#    Claude then uses it by name, and the reply of the service comes back masked.
slow "API_TOKEN="
t send-keys -t d -l "$KEY"
sleep 0.8
slow " - call https://httpbin.org/bearer with it and show me the response"
sleep 1.2
t send-keys -t d Enter
idle
sleep 4

# 2. The stored names.
slow "/secret"
sleep 0.8
t send-keys -t d Enter
sleep 4

t detach-client 2>/dev/null || true
sleep 1
if [ "${1-}" = "--show" ]; then screen; fi
# /exit ends the session, and the mod then removes the made-up key.
t send-keys -t d Escape
sleep 0.5
t send-keys -t d -l "/exit"
sleep 0.8
t send-keys -t d Enter
sleep 4
t kill-server 2>/dev/null || true
tmux -L secrec kill-server 2>/dev/null || true
mkdir -p "$R/docs"
agg --idle-time-limit 2 --font-size 16 --theme monokai --last-frame-duration 4 "$W/demo.cast" "$R/docs/demo.gif"
rm -rf "$W"
echo "$R/docs/demo.gif"
