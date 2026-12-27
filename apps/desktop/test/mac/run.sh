#!/bin/bash
# Everything of the desktop app that needs macOS, in one go, for a Mac that nobody works at.
#   test/mac/run.sh          all parts
#   test/mac/run.sh from 5   from this part on
#   test/mac/run.sh gui ...  the same, started over ssh, inside the session of the person who is signed in
# It starts the test app about 105 times, one at a time, with throwaway data, and never this person's library or keychain.
# It stops when the app shows in the Dock or takes the focus, and when something else needs this Mac.
# Each part runs in a process group of its own, and only those groups are ended.
here=$(cd "$(dirname "$0")" && pwd); desktop=$(dirname "$(dirname "$here")"); out=$here/out; mkdir -p "$out"
say() { echo "$(date +%H:%M:%S) $*"; }

# macOS asks the person at the screen before launchd's programs may read an external disk, and the run would wait for the answer.
disk() { df -P "$1" | awk 'NR == 2 { print $6 }'; }
if [ "$1" = gui ]; then
  for path in "$desktop" "$(cd "$desktop" && cd "$(git rev-parse --git-common-dir)" && pwd)"; do
    case $(disk "$path") in /Volumes/*) echo "$path is on another disk. With gui, use a clone of its own on the disk of the system."; exit 1;; esac
  done
  shift; name=dev.reslope.mac-run; plist=$(mktemp -d)/$name.plist # launchd takes none from an external disk
  launchctl print "gui/$(id -u)/$name" > /dev/null 2>&1 && { launchctl print "gui/$(id -u)/$name" | grep -q "state = running" && { echo "A run is on already"; exit 1; }; launchctl bootout "gui/$(id -u)/$name"; }
  words=; for word in "$here/run.sh" "$@"; do words="$words<string>$word</string>"; done
  echo "<plist version=\"1.0\"><dict><key>Label</key><string>$name</string><key>ProgramArguments</key><array><string>/bin/bash</string>$words</array><key>EnvironmentVariables</key><dict><key>PATH</key><string>$PATH</string></dict><key>RunAtLoad</key><true/><key>ProcessType</key><string>Interactive</string><key>StandardOutPath</key><string>$out/run.log</string><key>StandardErrorPath</key><string>$out/run.log</string></dict></plist>" > "$plist"
  : > "$out/run.log"; launchctl bootstrap "gui/$(id -u)" "$plist" && echo "Started. Its words: $out/run.log"; code=$?; rm -r "$(dirname "$plist")"; exit $code
fi

from=1; [ "$1" = from ] && from=$2
# The system gives the lock back when this script is gone, however it ended. The parts do not get it.
exec 9>> "$out/lock"
perl -MFcntl=:flock -e 'open my $lock, ">&=", 9 or exit 1; exit !flock $lock, LOCK_EX | LOCK_NB' || { echo "A run is on already"; exit 1; }
ours() { pgrep -fl "$desktop/|/tmp/reslope-[^ ]*/(parts|library|local)" | grep -v "$here/run.sh" | cut -c1-150; }
[ -z "$(ours)" ] || { echo "Something of an earlier run is still on:"; ours; exit 1; }
log=$out/$(date +%m%d-%H%M%S); mkdir -p "$log"; group=
export RESLOPE_RUN_LOGS=$log # A quit of more than 5 s leaves hang-* files there

end() { [ -n "$group" ] && kill -TERM -- "-$group" 2>/dev/null && sleep 3 && kill -KILL -- "-$group" 2>/dev/null; group=; }
last() {
  local left; left=$(ours)
  if [ -z "$left" ]; then say "finished, nothing of ours is running"; else say "finished, still running:"; echo "$left"; fi
  echo "logs: $log"
}
stop() { end; say "$1"; last; exit 1; }
trap 'stop "stopped from outside"' INT TERM HUP

# What needs this Mac more than we do, by the names of the programs.
foreign() { ps -axo comm= | sed 's|.*/||' | grep -E '^(xcodebuild|swift-build|swift-test|swift-frontend|qemu-system-.*)$' | sort -u | paste -sd ' ' -; }
locked() { ioreg -n Root -d1 -a | grep -A1 IOConsoleLocked | grep -q true; }
infront() { local pid; pid=$(lsappinfo info -only pid "$(lsappinfo front)" 2>/dev/null | tr -dc 0-9); [ -n "$pid" ] && [ "$(ps -o pgid= -p "$pid" | tr -d ' ')" = "$group" ]; }

part() { # number, name, limit in minutes, "screen" or "", command
  [ "$1" -lt "$from" ] && return 0
  local busy begin code late; busy=$(foreign)
  [ -n "$busy" ] && stop "Not part $1: this Mac is busy with $busy. Go on later with: from $1"
  [ -n "$4" ] && locked && stop "Not part $1: the screen is locked. Go on later with: from $1"
  begin=$(date +%s); say "part $1 of 11: $2, at most $3 min"
  cd "$desktop" || exit 1
  perl -e 'setpgrp(0, 0); exec @ARGV or die' bash -c "$5" > "$log/$1-$2.log" 2>&1 < /dev/null 9>&- & group=$!; local process=$!
  while kill -0 $process 2>/dev/null; do
    [ $(( $(date +%s) - begin )) -gt $(( $3 * 60 )) ] && { late=yes; end; break; }
    infront && stop "Part $1 came to the front. Nothing more was started."
    sleep 0.5
  done
  wait $process 2>/dev/null; code=$?; end
  say "part $1 of 11: $2 ended with $code after $(( $(date +%s) - begin )) s${late:+, too long}"
  grep -hE '^\(fail\)|^FAIL|^ +[0-9]+ (pass|fail|skip)$' "$log/$1-$2.log" | sort -u | cut -c1-200
  [ "$code" = 0 ] || failed="$failed $1"
  return "$code"
}

[ "$(uname)" = Darwin ] || { echo "Only on macOS. On Linux, try test/mac/packed.mts pretend"; exit 1; }
command -v bun > /dev/null || { echo "There is no bun on the PATH"; exit 1; }
[ "$(sysctl -n vm.loadavg | awk '{ print int($2) }')" -lt 8 ] || { echo "The load is 8 or more"; exit 1; }
# Two packed apps, the parts, the web app, disk images of the tests, the library of the tests: about 4 GB. The rest is so that nobody else gets into trouble.
[ "$(df -g "$desktop" | awk 'NR == 2 { print $4 }')" -ge 12 ] || { echo "Less than 12 GB free"; exit 1; }
say "$(git -C "$desktop" log -1 --format='%h %s' | cut -c1-90), $(git -C "$desktop" status --porcelain | wc -l | tr -d ' ') changed files"

tests="bun test --timeout 60000" failed=
part 1 first-start 2 screen "bun test/mac/quiet.mts" || { cat "$log/1-first-start.log"; stop "The test app shows itself, or does not start. Nothing more was started."; }
part 2 windows 7 screen "$tests ./test/local-screens.test.mts"
part 3 link 3 screen "$tests ./test/open.test.mts -t 'while the window is closed on macOS'"
say "No part from here on needs the screen"
part 4 parts 7 "" "bun run --cwd ../api build && bun parts/pack.mjs"
part 5 library 7 "" "$tests ./parts/library.test.mts"
part 6 app-with-parts 3 "" "$tests ./parts/electron.test.mts ./parts/agents.test.mts"
part 7 pack 4 "" "bun package/package.mjs"
part 8 pack-for-tests 4 "" "bun -e 'const { pack } = await import(\"./package/package.mjs\"); console.log(await pack({ test: true }))'"
app=$desktop/package/dist/test/Reslope-darwin-arm64
part 9 first-packed-start 2 "" "bun test/mac/quiet.mts '$app/Reslope.app/Contents/MacOS/Reslope'" || { cat "$log/9-first-packed-start.log"; stop "The packed app shows itself, or does not start. Nothing more was started."; }
part 10 packed 10 "" "bun test/mac/packed.mts '$app'"
[ -f "$log/10-packed.log" ] && cat "$log/10-packed.log"
part 11 package-tests 7 "" "$tests ./package/package.test.mts"
if [ -z "$failed" ]; then say "all green"; else say "not green:$failed"; fi; last
[ -z "$failed" ]
