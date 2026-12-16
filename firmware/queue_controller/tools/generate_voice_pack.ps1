param(
    [string]$OutDir = "$PSScriptRoot\qms_audio",
    [int]$Rate = 1
)

Add-Type -AssemblyName System.Speech
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
$synth.Rate = $Rate
$synth.Volume = 100

$sampleRate = 16000
$format = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(
    $sampleRate,
    [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen,
    [System.Speech.AudioFormat.AudioChannel]::Mono
)

if (-not (Test-Path $OutDir)) {
    New-Item -ItemType Directory -Path $OutDir | Out-Null
}

function Optimize-PcmWav([string]$Path) {
    [byte[]]$bytes = [System.IO.File]::ReadAllBytes($Path)
    if ($bytes.Length -le 44) { return }

    # Locate 'data' chunk offset
    $pos = 12
    $dataOffset = -1
    $dataLen = 0
    while ($pos + 8 -le $bytes.Length) {
        $id = [System.Text.Encoding]::ASCII.GetString($bytes, $pos, 4)
        $sz = [BitConverter]::ToInt32($bytes, $pos + 4)
        if ($id -eq "data") {
            $dataOffset = $pos + 8
            $dataLen = [Math]::Min($sz, $bytes.Length - $dataOffset)
            break
        }
        $pos += 8 + $sz + ($sz -band 1)
    }
    if ($dataOffset -lt 0 -or $dataLen -lt 4) { return }

    $count = [int]($dataLen / 2)
    $samples = New-Object short[] $count
    $peak = 1
    for ($i = 0; $i -lt $count; $i++) {
        $s = [BitConverter]::ToInt16($bytes, $dataOffset + ($i * 2))
        $samples[$i] = $s
        $abs = [Math]::Abs([int]$s)
        if ($abs -gt $peak) { $peak = $abs }
    }

    # Trim leading/trailing silence (< 2% peak) keeping 30ms padding
    $thresh = [Math]::Max(250, [int]($peak * 0.02))
    $pad = [int]($sampleRate * 0.03)
    $start = 0
    while ($start -lt $count -and [Math]::Abs([int]$samples[$start]) -lt $thresh) { $start++ }
    $end = $count - 1
    while ($end -gt $start -and [Math]::Abs([int]$samples[$end]) -lt $thresh) { $end-- }

    $start = [Math]::Max(0, $start - $pad)
    $end   = [Math]::Min($count - 1, $end + $pad)
    $outCount = $end - $start + 1
    if ($outCount -le 0) { return }

    # Normalize to ~88% full-scale for maximum 8-bit DAC dynamic range
    $scale = 28800.0 / [double]$peak
    $outDataLen = $outCount * 2
    $outBytes = New-Object byte[] (44 + $outDataLen)

    [System.Text.Encoding]::ASCII.GetBytes("RIFF").CopyTo($outBytes, 0)
    [BitConverter]::GetBytes([int](36 + $outDataLen)).CopyTo($outBytes, 4)
    [System.Text.Encoding]::ASCII.GetBytes("WAVEfmt ").CopyTo($outBytes, 8)
    [BitConverter]::GetBytes([int]16).CopyTo($outBytes, 16)
    [BitConverter]::GetBytes([int16]1).CopyTo($outBytes, 20)
    [BitConverter]::GetBytes([int16]1).CopyTo($outBytes, 22)
    [BitConverter]::GetBytes([int]$sampleRate).CopyTo($outBytes, 24)
    [BitConverter]::GetBytes([int]($sampleRate * 2)).CopyTo($outBytes, 28)
    [BitConverter]::GetBytes([int16]2).CopyTo($outBytes, 32)
    [BitConverter]::GetBytes([int16]16).CopyTo($outBytes, 34)
    [System.Text.Encoding]::ASCII.GetBytes("data").CopyTo($outBytes, 36)
    [BitConverter]::GetBytes([int]$outDataLen).CopyTo($outBytes, 40)

    for ($i = 0; $i -lt $outCount; $i++) {
        $v = [int][Math]::Round($samples[$start + $i] * $scale)
        $v = [Math]::Max(-32767, [Math]::Min(32767, $v))
        [BitConverter]::GetBytes([int16]$v).CopyTo($outBytes, 44 + ($i * 2))
    }

    [System.IO.File]::WriteAllBytes($Path, $outBytes)
}

function New-VoiceWav([string]$FileName, [string]$Text) {
    $path = Join-Path $OutDir $FileName
    $synth.SetOutputToWaveFile($path, $format)
    $synth.Speak($Text)
    $synth.SetOutputToNull()
    Optimize-PcmWav $path
}

Write-Host "Generating normalized & trimmed 16kHz Mono 16-bit PCM WAV pack in: $OutDir"

New-VoiceWav "token_number.wav" "Token number"
New-VoiceWav "counter.wav"      "please proceed to counter"
New-VoiceWav "hundred.wav"      "hundred"

for ($i = 0; $i -le 20; $i++) { New-VoiceWav "$i.wav" "$i" }
for ($t = 30; $t -le 90; $t += 10) { New-VoiceWav "$t.wav" "$t" }
for ($h = 100; $h -le 900; $h += 100) { New-VoiceWav "$h.wav" "$h" }
foreach ($ch in @("A", "B", "C", "D")) { New-VoiceWav "$ch.wav" "$ch" }

$synth.Dispose()
Write-Host "Done! Copy the 'qms_audio' folder to the root of your FAT32 MicroSD card (/qms_audio)."
