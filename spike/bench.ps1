param([string]$Model, [int]$Repeats = 3)
$ErrorActionPreference = 'Stop'
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$img = [Convert]::ToBase64String([IO.File]::ReadAllBytes("$dir\slide.png"))
$transcript = "[12:01] so every time the array fills up we double it. [12:09] that copy is expensive, linear in n. [12:15] but we only do it rarely, so if we spread the cost over all the appends, [12:22] we use a potential function to make that precise."
$system = "You are a teaching assistant for a technical lecture. Use the transcript excerpt and slide image as context. Plain text, concise."
$questions = @(
  @{ id = 'quick';  q = 'What is amortized analysis?'; max = 256 },
  @{ id = 'screen'; q = 'Explain the potential function shown on the slide.'; max = 512 },
  @{ id = 'why';    q = 'Why is the append O(1) amortized even though a single append can be O(n)?'; max = 512 }
)

# Unload so the first call measures a cold load.
Invoke-RestMethod http://127.0.0.1:11434/api/generate -Method Post -Body (@{ model = $Model; keep_alive = 0 } | ConvertTo-Json) | Out-Null
Start-Sleep 2

$rows = @()
for ($r = 1; $r -le $Repeats; $r++) {
  foreach ($item in $questions) {
    $body = @{
      model = $Model; stream = $false; think = $false; keep_alive = '5m'
      options = @{ seed = 42; temperature = 0; num_ctx = 4096; num_predict = $item.max }
      messages = @(
        @{ role = 'system'; content = $system },
        @{ role = 'user'; content = "Transcript:`n$transcript`n`nQuestion: $($item.q)"; images = @($img) }
      )
    } | ConvertTo-Json -Depth 6
    $sw = [Diagnostics.Stopwatch]::StartNew()
    $res = Invoke-RestMethod http://127.0.0.1:11434/api/chat -Method Post -Body $body -ContentType 'application/json' -TimeoutSec 600
    $sw.Stop()
    $vram = (nvidia-smi --query-gpu=memory.used --format=csv,noheader,nounits).Trim()
    $rows += [pscustomobject]@{
      run = $r; q = $item.id
      wall_s = [math]::Round($sw.Elapsed.TotalSeconds, 2)
      load_s = [math]::Round($res.load_duration / 1e9, 2)
      prompt_tok = $res.prompt_eval_count
      out_tok = $res.eval_count
      tok_per_s = [math]::Round($res.eval_count / ($res.eval_duration / 1e9), 1)
      vram_mib = [int]$vram
      stop = $res.done_reason
    }
    if ($r -eq 1) { Set-Content -Encoding utf8 "$dir\answer_$($Model -replace '[:]','_')_$($item.id).txt" $res.message.content }
  }
}
$rows | Format-Table -AutoSize | Out-String -Width 200
& "$env:LOCALAPPDATA\Programs\Ollama\ollama.exe" ps
