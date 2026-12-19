param([switch]$RefreshNetwork, [switch]$LoginOnly)
$ErrorActionPreference = 'Stop'
if ($RefreshNetwork -and $LoginOnly) {throw 'Выберите один режим доступа.'}
if ($RefreshNetwork -or $LoginOnly) {
  $OutputEncoding = [System.Text.UTF8Encoding]::new($false)
  $script = Get-Content -Raw -Encoding utf8 -LiteralPath "$PSScriptRoot/owner-network.sh"
  $command = if ($LoginOnly) {
    'tr -d ''\r'' | sudo -n bash -s -- --login-only'
  } else {
    'tr -d ''\r'' | sudo -n bash -s -- "${SSH_CONNECTION%% *}"'
  }
  $script.Replace([string][char]13, '') | ssh -o StrictHostKeyChecking=yes -o BatchMode=yes -o ClearAllForwardings=yes regru-mongo $command
  if ($LASTEXITCODE) {throw 'Не удалось изменить режим доступа dev.'}
}
Write-Output 'На https://dev.vedelo.ru/login используйте телефон и пароль от «Ведело» на дату копии базы.'
