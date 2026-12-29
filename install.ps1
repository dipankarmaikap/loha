# Installs Loha for the current user on Windows:
#
#   irm https://raw.githubusercontent.com/dipankarmaikap/loha/master/install.ps1 | iex
#
# Settings, as environment variables:
#   LOHA_VERSION   a version such as 0.1.0 instead of the newest
#   LOHA_HOME      another folder to install to
#   LOHA_FROM      a folder with the downloaded files, instead of GitHub
#   LOHA_NO_PATH   set to 1 to leave the path alone

& {
  $ErrorActionPreference = "Stop"
  $ProgressPreference = "SilentlyContinue" # the progress bar makes downloads very slow
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

  $repo = "dipankarmaikap/loha"
  $file = "loha-windows-x64.zip"
  $target = if ($env:LOHA_HOME) { $env:LOHA_HOME } else { Join-Path $env:LOCALAPPDATA "Programs\loha" }
  $work = Join-Path ([IO.Path]::GetTempPath()) ("loha-" + [Guid]::NewGuid())
  New-Item -ItemType Directory $work | Out-Null
  try {
    if ($env:LOHA_FROM) {
      Write-Host "Copying Loha from $env:LOHA_FROM"
      foreach ($name in $file, "SHA256SUMS") { Copy-Item -LiteralPath (Join-Path $env:LOHA_FROM $name) $work }
    } else {
      if ($env:LOHA_VERSION) { $tag = "v" + $env:LOHA_VERSION.TrimStart("v") }
      else {
        # "latest" on GitHub leaves out previews, so take the first of the list.
        $releases = @(Invoke-RestMethod -UseBasicParsing "https://api.github.com/repos/$repo/releases?per_page=1" | ForEach-Object { $_ })
        if ($releases.Count -eq 0) { throw "Loha has no release to download yet" }
        $tag = $releases[0].tag_name
      }
      Write-Host "Downloading Loha $tag"
      foreach ($name in $file, "SHA256SUMS") {
        Invoke-WebRequest -UseBasicParsing "https://github.com/$repo/releases/download/$tag/$name" -OutFile (Join-Path $work $name)
      }
    }

    $line = Get-Content (Join-Path $work "SHA256SUMS") | Where-Object { ($_ -split "\s+\*?")[1] -eq $file }
    if (-not $line) { throw "there is no checksum for $file" }
    $actual = (Get-FileHash -Algorithm SHA256 (Join-Path $work $file)).Hash
    if ($actual -ne ($line -split "\s+")[0]) { throw "$file is damaged or was changed. Nothing was installed" }

    Expand-Archive (Join-Path $work $file) $work
    New-Item -ItemType Directory -Force $target | Out-Null
    try { Copy-Item (Join-Path $work "loha\*") $target -Force }
    catch { throw "cannot write to $target. If Loha is running, stop it first. $_" }
  } finally {
    Remove-Item -Recurse -Force $work
  }

  $version = & (Join-Path $target "loha.exe") --version
  Write-Host "Installed $version in $target"

  if ($env:LOHA_NO_PATH -ne "1") {
    # Read without filling in names such as %USERPROFILE%, so that they stay as they are.
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey("Environment", $true)
    $path = [string]$key.GetValue("Path", "", "DoNotExpandEnvironmentNames")
    if (($path -split ";") -notcontains $target) {
      $new = (@($path.TrimEnd(";"), $target) | Where-Object { $_ }) -join ";"
      $key.SetValue("Path", $new, "ExpandString")
      # Setting any variable this way tells Windows that the list has changed.
      [Environment]::SetEnvironmentVariable("LOHA_INSTALLED", "1", "User")
      [Environment]::SetEnvironmentVariable("LOHA_INSTALLED", $null, "User")
    }
    $key.Close()
    if (($env:Path -split ";") -notcontains $target) { $env:Path = "$env:Path;$target" }
  }
  Write-Host "Next: run ``loha doctor`` to see whether this computer has what Loha needs."
}
