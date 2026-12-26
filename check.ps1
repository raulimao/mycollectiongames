# Esteira única de qualidade do MyCollection (GameVault) — Windows PowerShell 5.1+
# Falha imediatamente (fail-fast) se qualquer etapa retornar erro.
param(
    [switch]$E2E
)

$ErrorActionPreference = "Stop"

$ProjectRoot = $PSScriptRoot
Push-Location $ProjectRoot

try {
    $PythonExe = Join-Path $ProjectRoot ".venv\Scripts\python.exe"
    $RuffExe = Join-Path $ProjectRoot ".venv\Scripts\ruff.exe"

    if (-not (Test-Path $PythonExe)) {
        Write-Host "FALHA: .venv\Scripts\python.exe não encontrado. Crie o ambiente virtual local primeiro." -ForegroundColor Red
        exit 1
    }
    if (-not (Test-Path $RuffExe)) {
        Write-Host "FALHA: .venv\Scripts\ruff.exe não encontrado. Instale pytest, pytest-cov e ruff no .venv." -ForegroundColor Red
        exit 1
    }

    $TotalSteps = if ($E2E) { 6 } else { 5 }

    Write-Host "=== [1/$TotalSteps] Ruff Lint (server.py + tests/) ===" -ForegroundColor Cyan
    & $RuffExe check server.py tests
    if ($LASTEXITCODE -ne 0) {
        Write-Host "FALHA: ruff check retornou código $LASTEXITCODE" -ForegroundColor Red
        exit $LASTEXITCODE
    }

    Write-Host "`n=== [2/$TotalSteps] Bandit SAST (server.py -ll) ===" -ForegroundColor Cyan
    & $PythonExe -m bandit -r server.py -ll
    if ($LASTEXITCODE -ne 0) {
        Write-Host "FALHA: bandit retornou código $LASTEXITCODE" -ForegroundColor Red
        exit $LASTEXITCODE
    }

    Write-Host "`n=== [3/$TotalSteps] Pytest (tests/) ===" -ForegroundColor Cyan
    & $PythonExe -m pytest tests/ -v
    if ($LASTEXITCODE -ne 0) {
        Write-Host "FALHA: pytest retornou código $LASTEXITCODE" -ForegroundColor Red
        exit $LASTEXITCODE
    }

    Write-Host "`n=== [4/$TotalSteps] ESLint (npm run lint) ===" -ForegroundColor Cyan
    & npm.cmd run lint
    if ($LASTEXITCODE -ne 0) {
        Write-Host "FALHA: npm run lint retornou código $LASTEXITCODE" -ForegroundColor Red
        exit $LASTEXITCODE
    }

    Write-Host "`n=== [5/$TotalSteps] Jest (npx jest --no-coverage) ===" -ForegroundColor Cyan
    & npx.cmd jest --no-coverage
    if ($LASTEXITCODE -ne 0) {
        Write-Host "FALHA: jest retornou código $LASTEXITCODE" -ForegroundColor Red
        exit $LASTEXITCODE
    }

    if ($E2E) {
        Write-Host "`n=== [6/$TotalSteps] Playwright E2E ===" -ForegroundColor Cyan
        & npx.cmd playwright test
        if ($LASTEXITCODE -ne 0) {
            Write-Host "FALHA: playwright test retornou código $LASTEXITCODE" -ForegroundColor Red
            exit $LASTEXITCODE
        }
    }

    Write-Host "`n=== CHECK OK (exit code 0) ===" -ForegroundColor Green
    exit 0
}
finally {
    Pop-Location
}
