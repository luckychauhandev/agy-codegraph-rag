$ErrorActionPreference = "Stop"

$Repo = "luckychauhandev/agy-codegraph-rag"
$TempDir = Join-Path $env:TEMP ("agy-codegraph-rag-" + [guid]::NewGuid().ToString("N").Substring(0, 8))
$ZipPath = "$TempDir.zip"

try {
  if (Get-Command git -ErrorAction SilentlyContinue) {
    git clone --depth 1 "https://github.com/$Repo.git" $TempDir
    & (Join-Path $TempDir "install.ps1")
  } else {
    New-Item -ItemType Directory -Force -Path $TempDir | Out-Null
    Invoke-WebRequest -Uri "https://github.com/$Repo/archive/refs/heads/main.zip" -OutFile $ZipPath
    Expand-Archive -Path $ZipPath -DestinationPath $TempDir -Force
    $Extracted = Join-Path $TempDir "agy-codegraph-rag-main"
    & (Join-Path $Extracted "install.ps1")
  }
} finally {
  Remove-Item -Recurse -Force $TempDir, $ZipPath -ErrorAction SilentlyContinue
}
