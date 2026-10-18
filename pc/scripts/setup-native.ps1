$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path $PSScriptRoot -Parent
$vendor = Join-Path $projectRoot 'native/vendor'
$downloads = Join-Path (Split-Path $projectRoot -Parent) '.tools'
New-Item -ItemType Directory -Force $vendor,$downloads | Out-Null
Invoke-WebRequest 'https://raw.githubusercontent.com/mackron/miniaudio/0.11.23/miniaudio.h' -OutFile (Join-Path $vendor 'miniaudio.h')
$archive = Join-Path $downloads 'soundtouch.tar.gz'
Invoke-WebRequest 'https://www.surina.net/soundtouch/soundtouch-2.3.3.tar.gz' -OutFile $archive
# Extract only library sources/headers/license; the upstream examples contain Unix symlinks.
tar -xzf $archive -C $vendor soundtouch/include soundtouch/source/SoundTouch soundtouch/COPYING.TXT
if ($LASTEXITCODE -ne 0) { throw 'SoundTouch extraction failed' }
$ffmpegArchive = Join-Path $downloads 'ffmpeg.zip'
Invoke-WebRequest 'https://www.gyan.dev/ffmpeg/builds/packages/ffmpeg-9.0.2-essentials_build.zip' -OutFile $ffmpegArchive
Expand-Archive -LiteralPath $ffmpegArchive -DestinationPath (Join-Path $downloads 'ffmpeg') -Force
