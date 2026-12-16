# Generates 16 kHz, 16-bit signed little-endian mono PCM voice packs for QMS Bridge
# Uses Windows built-in System.Speech (100% offline, zero external dependencies).
param(
    [string]$VoicesRoot = (Join-Path $PSScriptRoot "..\voices")
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Speech

function Convert-WavToPcm16k {
    param([string]$WavPath, [string]$PcmPath)
    $bytes = [System.IO.File]::ReadAllBytes($WavPath)
    # Locate 'data' chunk dynamically
    $pos = 12
    while ($pos + 8 -le $bytes.Length) {
        $id = [System.Text.Encoding]::ASCII.GetString($bytes, $pos, 4)
        $sz = [BitConverter]::ToUInt32($bytes, $pos + 4)
        if ($id -eq "data") {
            $start = $pos + 8
            $len = [Math]::Min($sz, $bytes.Length - $start)
            $pcm = New-Object byte[] $len
            [Array]::Copy($bytes, $start, $pcm, 0, $len)
            [System.IO.File]::WriteAllBytes($PcmPath, $pcm)
            return
        }
        $pos += 8 + $sz + ($sz % 2)
    }
}

$fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(
    16000,
    [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen,
    [System.Speech.AudioFormat.AudioChannel]::Mono
)

$phrases = @{
    "token_number" = "Token number"
    "counter"      = "please proceed to counter"
    "hundred"      = "hundred"
    "thousand"     = "thousand"
    "A" = "A"; "B" = "B"; "C" = "C"; "D" = "D"; "E" = "E"; "F" = "F"
    "0" = "zero"; "1" = "one"; "2" = "two"; "3" = "three"; "4" = "four"
    "5" = "five"; "6" = "six"; "7" = "seven"; "8" = "eight"; "9" = "nine"
    "10" = "ten"; "11" = "eleven"; "12" = "twelve"; "13" = "thirteen"; "14" = "fourteen"
    "15" = "fifteen"; "16" = "sixteen"; "17" = "seventeen"; "18" = "eighteen"; "19" = "nineteen"
    "20" = "twenty"; "30" = "thirty"; "40" = "forty"; "50" = "fifty"
    "60" = "sixty"; "70" = "seventy"; "80" = "eighty"; "90" = "ninety"
    "100" = "one hundred"; "200" = "two hundred"; "300" = "three hundred"
    "400" = "four hundred"; "500" = "five hundred"; "600" = "six hundred"
    "700" = "seven hundred"; "800" = "eight hundred"; "900" = "nine hundred"
}

$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
$installed = $synth.GetInstalledVoices()

$targets = @(
    @{ Id = "en-female"; Gender = "Female" },
    @{ Id = "en-male";   Gender = "Male" }
)

foreach ($t in $targets) {
    $dir = Join-Path $VoicesRoot $t.Id
    New-Item -ItemType Directory -Force -Path $dir | Out-Null

    $voice = $installed | Where-Object { $_.VoiceInfo.Gender -eq $t.Gender -and $_.VoiceInfo.Culture.Name -like "en*" } | Select-Object -First 1
    if (-not $voice) {
        $voice = $installed | Select-Object -First 1
    }
    if ($voice) {
        $synth.SelectVoice($voice.VoiceInfo.Name)
        Write-Host "[VOICE] Generating $($t.Id) using $($voice.VoiceInfo.Name)..."
    }
    $synth.Rate = -1

    foreach ($k in $phrases.Keys) {
        $tmpWav = Join-Path $dir "_tmp_$k.wav"
        $outPcm = Join-Path $dir "$k.pcm"
        $synth.SetOutputToWaveFile($tmpWav, $fmt)
        $synth.Speak($phrases[$k])
        $synth.SetOutputToNull()
        Convert-WavToPcm16k -WavPath $tmpWav -PcmPath $outPcm
        Remove-Item -Force $tmpWav
    }
}
$synth.Dispose()

# Create Nepali studio voice folder with clear instructions for studio WAV/PCM clips or Piper .onnx
$npDir = Join-Path $VoicesRoot "np-female"
New-Item -ItemType Directory -Force -Path $npDir | Out-Null
$npReadme = @"
# Nepali Studio Voice Pack (16 kHz, 16-bit signed LE mono PCM or .wav)

Place studio-recorded Nepali clips here (either raw `.pcm` at 16 kHz 16-bit mono, or `.wav` which the bridge auto-converts and normalizes):
- `chime.pcm` / `chime.wav`
- `token_number.pcm` ("Tokan number")
- `counter.pcm` ("kripaya counter number ... ma januhos")
- `0.pcm` .. `99.pcm` (Recommended: pre-record all 0-99 Nepali number words like ekkais, bais, teis for natural pronunciation)
- `100.pcm`, `200.pcm` .. `900.pcm`, `1000.pcm`
- Or drop a Nepali Piper `.onnx` + `.onnx.json` model here and place `piper.exe` in `bridge/piper/`.
"@
Set-Content -Path (Join-Path $npDir "README.md") -Value $npReadme -Encoding UTF8

Write-Host "[VOICE] Offline PCM packs built at $VoicesRoot"
