# Generates the French voice-over of the demo with the Windows speech engine (offline, no account):
# one WAV per line of narration.json, 24 kHz, 16 bit, mono.
#   powershell -ExecutionPolicy Bypass -File tools/demo/voice.ps1 -OutDir <folder> [-Voice "Microsoft Hortense Desktop"]
param(
  [Parameter(Mandatory = $true)][string]$OutDir,
  [string]$Voice = "Microsoft Hortense Desktop",
  [int]$Rate = 0
)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Speech
$lines = Get-Content -Raw -Encoding UTF8 (Join-Path $PSScriptRoot "narration.json") | ConvertFrom-Json
New-Item -ItemType Directory -Force $OutDir | Out-Null
$format = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(24000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
foreach ($p in $lines.PSObject.Properties) {
  $s = New-Object System.Speech.Synthesis.SpeechSynthesizer
  $s.SelectVoice($Voice)
  $s.Rate = $Rate
  $file = Join-Path $OutDir ($p.Name + ".wav")
  $s.SetOutputToWaveFile($file, $format)
  $s.Speak($p.Value)
  $s.Dispose()
  "{0}  {1:N1} s" -f $p.Name, (((Get-Item $file).Length - 44) / 48000)
}
