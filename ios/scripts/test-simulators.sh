#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../.."
failed=0
shutdown_simulator() {
  python3 - "$1" <<'PY'
import subprocess, sys
try:
    subprocess.run(["xcrun", "simctl", "shutdown", sys.argv[1]], check=True, timeout=30)
except subprocess.TimeoutExpired:
    raise SystemExit("Simulator shutdown exceeded 30 seconds")
PY
}
if [[ "${BANDMIXER_YOUTUBE_SMOKE:-0}" == 1 ]]; then
  if ! python3 ios/scripts/probe-youtube.py; then
    echo "Public player probe failed; the iOS integration test remains authoritative."
  fi
fi
for version in 18 26; do
  destination=$(xcrun simctl list devices available --json | python3 -c '
import json,sys
version=sys.argv[1]
devices=json.load(sys.stdin)["devices"]
family="iPhone" if version=="18" else "iPad"
matches=[d for runtime,items in devices.items() if f".iOS-{version}-" in runtime for d in items if d.get("isAvailable") and family in d["name"]]
if not matches: raise SystemExit(f"Required iOS {version} {family} simulator is not installed; do not silently skip compatibility tests")
print(matches[0]["udid"])
' "$version")
  xcrun simctl boot "$destination" || true
  xcrun simctl bootstatus "$destination" -b
  # Build the app explicitly before XCTest resolves its hosted test executable.
  if ! xcodebuild -workspace ios/BandMixer.xcworkspace -scheme BandMixer -configuration Debug \
    -destination "platform=iOS Simulator,id=$destination,arch=$(uname -m)" \
    -destination-timeout 120 ARCHS="$(uname -m)" ONLY_ACTIVE_ARCH=YES CODE_SIGNING_ALLOWED=NO build; then
    failed=1
    if ! shutdown_simulator "$destination"; then failed=1; fi
    continue
  fi
  # XCTest inherits smoke-test opt-in via the simulator child environment.
  if ! SIMCTL_CHILD_BANDMIXER_YOUTUBE_SMOKE="${BANDMIXER_YOUTUBE_SMOKE:-0}" xcodebuild \
    -workspace ios/BandMixer.xcworkspace -scheme BandMixer -configuration Debug \
    -destination "platform=iOS Simulator,id=$destination,arch=$(uname -m)" -destination-timeout 120 \
    -resultBundlePath "ios/build/iOS-$version.xcresult" -test-timeouts-enabled YES \
    -default-test-execution-time-allowance 180 -maximum-test-execution-time-allowance 240 \
    ARCHS="$(uname -m)" ONLY_ACTIVE_ARCH=YES CODE_SIGNING_ALLOWED=NO test; then
    failed=1
  fi
  echo "Completed iOS $version tests; shutting down simulator"
  if ! shutdown_simulator "$destination"; then failed=1; fi
done
exit "$failed"
