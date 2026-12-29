#!/bin/sh
# Installs Loha for the current user on Linux and macOS:
#
#   curl -fsSL https://raw.githubusercontent.com/dipankarmaikap/loha/master/install.sh | sh
#
# Settings, as environment variables:
#   LOHA_VERSION   a version such as 0.1.0 instead of the newest
#   LOHA_HOME      another folder to install to
#   LOHA_FROM      a folder with the downloaded files, instead of GitHub
#   LOHA_NO_PATH   set to 1 to leave the path alone
set -eu

fail() {
  echo "loha: $1" >&2
  exit 1
}

# In a function, so that a download that breaks off half way runs nothing.
main() {
  repo="dipankarmaikap/loha"
  case "$(uname -s)" in
    Linux) system=linux ;;
    Darwin) system=macos ;;
    *) fail "there is no Loha for $(uname -s). On Windows, use install.ps1" ;;
  esac
  case "$(uname -m)" in
    x86_64 | amd64) machine=x64 ;;
    aarch64 | arm64) machine=arm64 ;;
    *) fail "there is no Loha for $(uname -m)" ;;
  esac
  file="loha-$system-$machine.tar.gz"
  target="${LOHA_HOME:-$HOME/.loha/bin}"
  work="$(mktemp -d)"
  trap 'rm -rf "$work"' EXIT

  if [ -n "${LOHA_FROM:-}" ]; then
    echo "Copying Loha from $LOHA_FROM"
    cp "$LOHA_FROM/$file" "$LOHA_FROM/SHA256SUMS" "$work/"
  else
    if [ -n "${LOHA_VERSION:-}" ]; then
      tag="v${LOHA_VERSION#v}"
    else
      # "latest" on GitHub leaves out previews, so take the first of the list.
      tag="$(curl -fsSL "https://api.github.com/repos/$repo/releases?per_page=1" | sed -n 's/.*"tag_name": *"\([^"]*\)".*/\1/p' | head -n 1)"
      [ -n "$tag" ] || fail "there is no release to download yet"
    fi
    echo "Downloading Loha $tag"
    for name in "$file" SHA256SUMS; do
      curl -fsSL "https://github.com/$repo/releases/download/$tag/$name" -o "$work/$name" || fail "cannot download $name of $tag"
    done
  fi

  wanted="$(awk -v file="$file" '{ sub(/^\*/, "", $2); if ($2 == file) print $1 }' "$work/SHA256SUMS")"
  [ -n "$wanted" ] || fail "there is no checksum for $file"
  if command -v sha256sum >/dev/null 2>&1; then
    actual="$(sha256sum "$work/$file" | cut -d ' ' -f 1)"
  else
    actual="$(shasum -a 256 "$work/$file" | cut -d ' ' -f 1)"
  fi
  [ "$actual" = "$wanted" ] || fail "$file is damaged or was changed. Nothing was installed"

  tar -xzf "$work/$file" -C "$work"
  mkdir -p "$target"
  # Moving into place also works while an older Loha is running.
  for path in "$work"/loha/*; do
    name="$(basename "$path")"
    cp "$path" "$target/.$name.new"
    mv -f "$target/.$name.new" "$target/$name"
  done
  chmod +x "$target/loha"
  echo "Installed $("$target/loha" --version) in $target"

  case ":$PATH:" in
    *":$target:"*) ;;
    *)
      line="export PATH=\"$target:\$PATH\""
      if [ "${LOHA_NO_PATH:-}" = 1 ]; then
        echo "To use it by name: $line"
      else
        case "${SHELL:-}" in
          */zsh) profile="${ZDOTDIR:-$HOME}/.zshrc" ;;
          */bash) if [ "$system" = macos ]; then profile="$HOME/.bash_profile"; else profile="$HOME/.bashrc"; fi ;;
          *) profile="$HOME/.profile" ;;
        esac
        if ! grep -qsF "$line" "$profile"; then printf '\n# Loha\n%s\n' "$line" >>"$profile"; fi
        echo "Added it to the path in $profile. Open a new terminal to use it."
      fi
      ;;
  esac
  echo "Next: run \`loha doctor\` to see whether this computer has what Loha needs."
}

main
