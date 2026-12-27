# Generates the French voice-over of the demo with the Windows speech engine (offline, no account): one WAV
# per line of narration.json. Uses the Windows.Media speech voices (Paul, male, by default; also Julie and
# Hortense), through Windows PowerShell 5.1.
#   powershell -ExecutionPolicy Bypass -File tools/demo/voice.ps1 -OutDir <folder> [-Voice Paul] [-Rate 1.0]
#                                                                  [-Rates <rates.json>] [-Only key1,key2]
# -Rates: a JSON object { "key": rate } to speak some lines faster, so each fits the time of its step.
param(
  [Parameter(Mandatory = $true)][string]$OutDir,
  [string]$Voice = "Paul",
  [double]$Rate = 1.0,
  [string]$Rates = "",
  [string[]]$Only = @()
)
$ErrorActionPreference = "Stop"
$null = [Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType = WindowsRuntime]
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq "AsTask" -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
function Await($op, [Type]$type) {
  $task = $asTask.MakeGenericMethod($type).Invoke($null, @($op))
  $task.Wait(-1) | Out-Null
  $task.Result
}

$lines = Get-Content -Raw -Encoding UTF8 (Join-Path $PSScriptRoot "narration.json") | ConvertFrom-Json
$perLine = @{}
if ($Rates) { (Get-Content -Raw $Rates | ConvertFrom-Json).PSObject.Properties | ForEach-Object { $perLine[$_.Name] = [double]$_.Value } }
$v = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices | Where-Object { $_.DisplayName -like "*$Voice*" -and $_.Language -like "fr*" } | Select-Object -First 1
if (-not $v) { throw "No French voice named $Voice" }
New-Item -ItemType Directory -Force $OutDir | Out-Null

foreach ($p in $lines.PSObject.Properties) {
  if ($Only.Count -and ($Only -notcontains $p.Name)) { continue }
  $s = New-Object Windows.Media.SpeechSynthesis.SpeechSynthesizer
  $s.Voice = $v
  $r = if ($perLine.ContainsKey($p.Name)) { $perLine[$p.Name] } else { $Rate }
  $s.Options.SpeakingRate = $r
  $stream = Await ($s.SynthesizeTextToStreamAsync($p.Value)) ([Windows.Media.SpeechSynthesis.SpeechSynthesisStream])
  $reader = New-Object Windows.Storage.Streams.DataReader($stream.GetInputStreamAt(0))
  $n = [uint32]$stream.Size
  Await ($reader.LoadAsync($n)) ([uint32]) | Out-Null
  $bytes = New-Object byte[] $n
  $reader.ReadBytes($bytes)
  [System.IO.File]::WriteAllBytes((Join-Path $OutDir ($p.Name + ".wav")), $bytes)
  $reader.Dispose(); $stream.Dispose(); $s.Dispose()
  "{0}  rate {1}  {2} bytes" -f $p.Name, $r, $n
}
