#!/usr/bin/env bash
set -euo pipefail

app_name="Safari AI Assistant"
bundle_identifier="com.fengchupc.Safari-AI-Assistant"
repository_root="$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
build_root="${RUNNER_TEMP:-$repository_root/.build}/safari-ai-assistant-macos"
generated_root="$build_root/project"
derived_data="$build_root/DerivedData"
artifact_directory="$repository_root/artifacts"
archive_path="$artifact_directory/Safari-AI-Assistant-macOS-arm64-adhoc-signed.zip"
native_handler="$repository_root/native/SafariWebExtensionHandler.swift"

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "This build requires macOS and Xcode." >&2
  exit 1
fi

for command_name in xcrun xcodebuild codesign ditto; do
  if ! command -v "$command_name" >/dev/null 2>&1; then
    echo "Missing required command: $command_name" >&2
    exit 1
  fi
done

mkdir -p "$generated_root" "$derived_data" "$artifact_directory"

xcrun safari-web-extension-converter \
  --project-location "$generated_root" \
  --app-name "$app_name" \
  --bundle-identifier "$bundle_identifier" \
  --swift \
  --copy-resources \
  --macos-only \
  --no-open \
  --no-prompt \
  --force \
  "$repository_root/extension"

project_path="$(find "$generated_root" -type d -name '*.xcodeproj' -print -quit)"
if [[ -z "$project_path" ]]; then
  echo "Safari Web Extension Converter did not create an Xcode project." >&2
  exit 1
fi

generated_handler="$(find "$generated_root" -type f -name 'SafariWebExtensionHandler.swift' -print -quit)"
if [[ -z "$generated_handler" ]]; then
  echo "Generated Safari native message handler was not found." >&2
  exit 1
fi
cp "$native_handler" "$generated_handler"

extension_plist=""
while IFS= read -r candidate; do
  if /usr/libexec/PlistBuddy -c 'Print :NSExtension' "$candidate" >/dev/null 2>&1; then
    extension_plist="$candidate"
    break
  fi
done < <(find "$generated_root" -type f -name 'Info.plist' -print)
if [[ -z "$extension_plist" ]]; then
  echo "Generated Safari extension Info.plist was not found." >&2
  exit 1
fi

set_plist_string() {
  local key="$1"
  local value="$2"
  /usr/libexec/PlistBuddy -c "Delete :$key" "$extension_plist" >/dev/null 2>&1 || true
  if [[ -z "$value" ]]; then
    return
  fi
  /usr/libexec/PlistBuddy -c "Add :$key string $value" "$extension_plist"
}

set_plist_string OpenAIAuthClientID "${OPENAI_SIWC_CLIENT_ID:-}"
set_plist_string OpenAIAuthAuthorizeURL "${OPENAI_SIWC_AUTHORIZE_URL:-}"
set_plist_string OpenAIAuthTokenURL "${OPENAI_SIWC_TOKEN_URL:-}"
set_plist_string OpenAIAuthRedirectURI "${OPENAI_SIWC_REDIRECT_URI:-}"
set_plist_string OpenAIAuthCallbackScheme "${OPENAI_SIWC_CALLBACK_SCHEME:-}"
set_plist_string OpenAIAuthScopes "${OPENAI_SIWC_SCOPES:-}"

if [[ -n "${OPENAI_SIWC_CALLBACK_SCHEME:-}" ]]; then
  app_plist=""
  while IFS= read -r candidate; do
    if ! /usr/libexec/PlistBuddy -c 'Print :NSExtension' "$candidate" >/dev/null 2>&1; then
      app_plist="$candidate"
      break
    fi
  done < <(find "$generated_root" -type f -name 'Info.plist' -print)
  if [[ -n "$app_plist" ]]; then
    /usr/libexec/PlistBuddy -c 'Delete :CFBundleURLTypes' "$app_plist" >/dev/null 2>&1 || true
    /usr/libexec/PlistBuddy -c 'Add :CFBundleURLTypes array' "$app_plist"
    /usr/libexec/PlistBuddy -c 'Add :CFBundleURLTypes:0 dict' "$app_plist"
    /usr/libexec/PlistBuddy -c 'Add :CFBundleURLTypes:0:CFBundleURLName string OpenAI OAuth callback' "$app_plist"
    /usr/libexec/PlistBuddy -c 'Add :CFBundleURLTypes:0:CFBundleURLSchemes array' "$app_plist"
    /usr/libexec/PlistBuddy -c "Add :CFBundleURLTypes:0:CFBundleURLSchemes:0 string ${OPENAI_SIWC_CALLBACK_SCHEME}" "$app_plist"
  fi
fi

scheme="$({ xcodebuild -project "$project_path" -list -json; } | /usr/bin/python3 -c '
import json
import sys

data = json.load(sys.stdin)
schemes = data.get("project", {}).get("schemes", [])
preferred = [scheme for scheme in schemes if "Extension" not in scheme]
if not preferred:
    raise SystemExit("No application scheme found in generated Xcode project")
print(preferred[0])
')"

xcodebuild \
  -project "$project_path" \
  -scheme "$scheme" \
  -configuration Release \
  -destination "generic/platform=macOS" \
  -derivedDataPath "$derived_data" \
  ARCHS=arm64 \
  ONLY_ACTIVE_ARCH=NO \
  CODE_SIGN_STYLE=Manual \
  CODE_SIGN_IDENTITY=- \
  CODE_SIGNING_ALLOWED=YES \
  CODE_SIGNING_REQUIRED=YES \
  AD_HOC_CODE_SIGNING_ALLOWED=YES \
  DEVELOPMENT_TEAM= \
  PROVISIONING_PROFILE_SPECIFIER= \
  build

app_path="$(find "$derived_data/Build/Products/Release" -maxdepth 1 -type d -name '*.app' -print -quit)"
if [[ -z "$app_path" ]]; then
  echo "xcodebuild completed without producing a macOS app." >&2
  exit 1
fi

codesign --verify --deep --strict --verbose=2 "$app_path"
ditto -c -k --sequesterRsrc --keepParent "$app_path" "$archive_path"
echo "Built artifact: $archive_path"
