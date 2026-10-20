param([string]$Model, [string]$Question, [int]$MaxOut = 800, [string]$Thinking = '', [switch]$NoImage)
$ErrorActionPreference = 'Stop'
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$envFile = 'C:\Users\navan\projects\youtube_plugin_study\.env.local'
$key = ((Get-Content $envFile | Where-Object { $_ -match '^GEMINI_API_KEY=' }) -split '=', 2)[1].Trim()

$transcript = Get-Content "$dir\window.txt" -Raw
$system = 'You are a teaching assistant for a technical lecture. Use the transcript excerpt and the paused video frame as context; if they do not cover the question, answer from general knowledge and say so. Plain text, concise.'
$text = "Lecture: ""Transformers & LLMs, Lecture 1"" - Chapter: ""Word representation"" - Paused at 45:02`nTranscript (42:37-46:02):`n$transcript`n`nQuestion: $Question"

$parts = @()
if (-not $NoImage) { $parts += @{ inline_data = @{ mime_type = 'image/jpeg'; data = [Convert]::ToBase64String([IO.File]::ReadAllBytes("$dir\frame768.jpg")) } } }
$parts += @{ text = $text }
$gen = @{ maxOutputTokens = $MaxOut; temperature = 0.2 }
if ($Thinking) { $gen.thinkingConfig = @{ thinkingLevel = $Thinking } }
$body = @{ system_instruction = @{ parts = @(@{ text = $system }) }; contents = @(@{ role = 'user'; parts = $parts }); generationConfig = $gen } | ConvertTo-Json -Depth 8

$sw = [Diagnostics.Stopwatch]::StartNew()
try {
  $r = Invoke-RestMethod "https://generativelanguage.googleapis.com/v1beta/models/${Model}:generateContent" -Method Post -Headers @{ 'x-goog-api-key' = $key } -ContentType 'application/json' -Body $body
} catch {
  $sw.Stop()
  "HTTP $($_.Exception.Response.StatusCode.value__) after $([math]::Round($sw.Elapsed.TotalSeconds,2)) s"
  ($_.ErrorDetails.Message -replace [regex]::Escape($key), '[REDACTED]')
  return
}
$sw.Stop()
$u = $r.usageMetadata
"model=$Model thinking=$Thinking wall_s=$([math]::Round($sw.Elapsed.TotalSeconds,2)) finish=$($r.candidates[0].finishReason)"
"prompt_tok=$($u.promptTokenCount) out_tok=$($u.candidatesTokenCount) thinking_tok=$($u.thoughtsTokenCount) total=$($u.totalTokenCount)"
if ($u.promptTokensDetails) { "prompt by modality: " + (($u.promptTokensDetails | ForEach-Object { "$($_.modality)=$($_.tokenCount)" }) -join ' ') }
"--- answer ---"
($r.candidates[0].content.parts | Where-Object { $_.text } | ForEach-Object { $_.text }) -join ''
