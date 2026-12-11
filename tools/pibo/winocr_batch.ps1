param([string]$Root,[int]$Shard=0,[int]$Of=1)
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
$null = [Windows.Globalization.Language,Windows.Foundation,ContentType=WindowsRuntime]

function Await($WinRtTask, $ResultType) {
  $asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
  $netTask = $asTask.MakeGenericMethod($ResultType).Invoke($null, @($WinRtTask))
  $netTask.Wait(-1) | Out-Null
  $netTask.Result
}

$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new('ja'))
if ($null -eq $engine) { throw 'Japanese OCR unavailable' }
$dirs = Get-ChildItem -Path $Root -Directory | Sort-Object Name
$dirs = $dirs | Where-Object { ([int]$_.Name - 1) % $Of -eq $Shard }
$n = 0
foreach ($d in $dirs) {
  $files = Get-ChildItem -Path $d.FullName -Filter *.jpg | Sort-Object Name
  foreach ($f in $files) {
    $out = [IO.Path]::ChangeExtension($f.FullName, '.json')
    if (Test-Path $out) { continue }
    try {
      $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($f.FullName)) ([Windows.Storage.StorageFile])
      $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
      $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
      $bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
      $result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
      $lines = @()
      foreach ($line in $result.Lines) {
        $words = @()
        foreach ($w in $line.Words) {
          $r = $w.BoundingRect
          $words += [pscustomobject]@{ t=$w.Text; x=[math]::Round($r.X,1); y=[math]::Round($r.Y,1); w=[math]::Round($r.Width,1); h=[math]::Round($r.Height,1) }
        }
        $lines += [pscustomobject]@{ text=$line.Text; words=$words }
      }
      if ($lines.Count -eq 0) { "[]" | Set-Content -Encoding UTF8 $out }
      else { $lines | ConvertTo-Json -Depth 6 | Set-Content -Encoding UTF8 $out }
    } catch {
      Write-Output ("ERR " + $f.FullName + " " + $_.Exception.Message)
    }
    $n++
    if ($n % 50 -eq 0) { Write-Output ("OCR shard=$Shard n=$n " + $f.Directory.Name + "/" + $f.Name) }
  }
}
Write-Output ("FINISHED shard=$Shard n=$n")
