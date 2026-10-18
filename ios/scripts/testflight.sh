#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
for name in IOS_TEAM_ID IOS_BUNDLE_ID IOS_CERTIFICATE_BASE64 IOS_CERTIFICATE_PASSWORD IOS_PROFILE_BASE64 ASC_KEY_ID ASC_ISSUER_ID ASC_PRIVATE_KEY_BASE64; do
  if [[ -z "${!name:-}" ]]; then echo "Missing required Apple setting: $name" >&2; exit 1; fi
done
signing=$(mktemp -d "$RUNNER_TEMP/bandmixer-signing.XXXXXX")
keychain="$signing/signing.keychain-db"
keychain_password=$(openssl rand -hex 24)
profile_path=""
cleanup() {
  security delete-keychain "$keychain" >/dev/null 2>&1 || true
  if [[ -n "$profile_path" ]]; then rm -f "$profile_path"; fi
  rm -rf "$signing"
}
trap cleanup EXIT
printf '%s' "$IOS_CERTIFICATE_BASE64" | base64 --decode > "$signing/certificate.p12"
printf '%s' "$IOS_PROFILE_BASE64" | base64 --decode > "$signing/profile.mobileprovision"
security cms -D -i "$signing/profile.mobileprovision" > "$signing/profile.plist"
profile_uuid=$(/usr/libexec/PlistBuddy -c 'Print UUID' "$signing/profile.plist")
profile_team=$(/usr/libexec/PlistBuddy -c 'Print TeamIdentifier:0' "$signing/profile.plist")
profile_app=$(/usr/libexec/PlistBuddy -c 'Print Entitlements:application-identifier' "$signing/profile.plist")
[[ "$profile_team" == "$IOS_TEAM_ID" ]] || { echo 'Profile team mismatch' >&2; exit 1; }
[[ "$profile_app" == "$IOS_TEAM_ID.$IOS_BUNDLE_ID" ]] || { echo 'Profile bundle ID mismatch' >&2; exit 1; }
security create-keychain -p "$keychain_password" "$keychain"
security set-keychain-settings -lut 21600 "$keychain"
security unlock-keychain -p "$keychain_password" "$keychain"
security import "$signing/certificate.p12" -P "$IOS_CERTIFICATE_PASSWORD" -A -t cert -f pkcs12 -k "$keychain"
security set-key-partition-list -S apple-tool:,apple: -k "$keychain_password" "$keychain" >/dev/null
security list-keychains -d user -s "$keychain"
mkdir -p "$HOME/Library/MobileDevice/Provisioning Profiles"
profile_path="$HOME/Library/MobileDevice/Provisioning Profiles/$profile_uuid.mobileprovision"
cp "$signing/profile.mobileprovision" "$profile_path"
build_version="${GITHUB_RUN_NUMBER:-1}.${GITHUB_RUN_ATTEMPT:-1}"
xcodebuild -workspace ios/BandMixer.xcworkspace -scheme BandMixer -configuration Release \
  -destination 'generic/platform=iOS' -archivePath ios/build/BandMixer.xcarchive \
  PRODUCT_BUNDLE_IDENTIFIER="$IOS_BUNDLE_ID" DEVELOPMENT_TEAM="$IOS_TEAM_ID" \
  CURRENT_PROJECT_VERSION="$build_version" CODE_SIGN_STYLE=Manual \
  CODE_SIGN_IDENTITY='Apple Distribution' PROVISIONING_PROFILE_SPECIFIER="$profile_uuid" archive
python3 - "$IOS_TEAM_ID" "$IOS_BUNDLE_ID" "$profile_uuid" <<'PY'
import plistlib,sys
with open('ios/build/ExportOptions.plist','wb') as f:
    plistlib.dump({'method':'app-store-connect','signingStyle':'manual','teamID':sys.argv[1],
                  'signingCertificate':'Apple Distribution','provisioningProfiles':{sys.argv[2]:sys.argv[3]}},f)
PY
xcodebuild -exportArchive -archivePath ios/build/BandMixer.xcarchive \
  -exportPath ios/build/export -exportOptionsPlist ios/build/ExportOptions.plist
mkdir -p "$signing/private_keys"
printf '%s' "$ASC_PRIVATE_KEY_BASE64" | base64 --decode > "$signing/private_keys/AuthKey_$ASC_KEY_ID.p8"
ipa=$(find ios/build/export -maxdepth 1 -name '*.ipa' -type f | head -1)
test -n "$ipa"
API_PRIVATE_KEYS_DIR="$signing/private_keys" xcrun altool --upload-app --type ios --file "$ipa" \
  --apiKey "$ASC_KEY_ID" --apiIssuer "$ASC_ISSUER_ID"
echo 'Upload accepted. App Store Connect processing and internal TestFlight availability are separate checks.'
