# ==============================================================================
# AegisSystem - 本地服務一鍵啟動程序 (Local Dev Server Launcher)
# 維護者 / 製作者: Office of William
# ==============================================================================

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$Host.UI.RawUI.WindowTitle = "AegisSystem Local Service"

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "         AegisSystem 本地開發服務一鍵啟動程序            " -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host ""

# 1. 取得專案路徑
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$WebLoginDir = Join-Path $ScriptDir "web-login"

if (-not (Test-Path $WebLoginDir)) {
    Write-Host "[錯誤] 找不到服務目錄: $WebLoginDir" -ForegroundColor Red
    Pause
    exit 1
}

Set-Location $WebLoginDir
Write-Host "[1/4] 工作目錄設定成功: $WebLoginDir" -ForegroundColor Green

# 2. 檢查環境變數檔案 (.env.local)
$EnvFile = Join-Path $WebLoginDir ".env.local"
if (-not (Test-Path $EnvFile)) {
    Write-Host "[警告] 未找到 .env.local 環境變數檔案！" -ForegroundColor Yellow
    Write-Host "       請確認是否已設定 TURSO_DATABASE_URL 與 TURSO_AUTH_TOKEN。" -ForegroundColor Yellow
    $ExampleEnv = Join-Path $WebLoginDir "_env_local_example"
    if (Test-Path $ExampleEnv) {
        Write-Host "       已為您複製 _env_local_example -> .env.local，請記得補齊金鑰。" -ForegroundColor Yellow
        Copy-Item $ExampleEnv $EnvFile
    }
} else {
    Write-Host "[2/4] 環境變數檔案 (.env.local) 檢查正常" -ForegroundColor Green
}

# 3. 檢查 node_modules
$NodeModulesDir = Join-Path $WebLoginDir "node_modules"
if (-not (Test-Path $NodeModulesDir)) {
    Write-Host "[提示] 偵測到尚未安裝相依套件，正在執行 npm install..." -ForegroundColor Yellow
    npm install
    if ($LASTEXITCODE -ne 0) {
        Write-Host "[錯誤] npm install 失敗，請檢查網路連線與 Node.js 環境！" -ForegroundColor Red
        Pause
        exit 1
    }
} else {
    Write-Host "[3/4] 相依套件庫 (node_modules) 檢查齊全" -ForegroundColor Green
}

# 4. 檢查 Port 3000 是否真正處於監聽狀態 (-State Listen，排除 TimeWait 殘留連線)
$listeningConns = @(Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue)
if ($listeningConns.Count -gt 0) {
    $portPids = @($listeningConns | Select-Object -ExpandProperty OwningProcess -Unique | Where-Object { $_ -gt 0 })
    $procInfos = @()
    $isAegisRunning = $false

    foreach ($pId in $portPids) {
        $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$pId" -ErrorAction SilentlyContinue
        if ($proc) {
            $procInfos += "PID $pId ($($proc.Name))"
            if ($proc.CommandLine -like "*AegisSystem*") {
                $isAegisRunning = $true
            }
        }
    }

    Write-Host "[提示] 偵測到 Port 3000 已有程式正在監聽中：$($procInfos -join ', ')" -ForegroundColor Yellow
    if ($isAegisRunning) {
        Write-Host "       AegisSystem 目前已在運行中（具備熱重載 Hot Reload，一般無需重啟）。" -ForegroundColor Cyan
    }
    Write-Host "       [N] 不重啟，直接開啟 http://localhost:3000（預設，不影響其他 Port）" -ForegroundColor Green
    Write-Host "       [Y] 僅終止並重啟 Port 3000 服務（不會影響 Port 3001 等其他服務）" -ForegroundColor Yellow

    $choice = Read-Host "       是否要重啟 Port 3000 服務？ (Y/N，預設 N)"
    if ($choice -match "^[Yy]") {
        # 僅精準清理監聽 Port 3000 的程序與 AegisSystem 自身相關程序，絕不誤殺其他 Port 的 node.exe
        $targetPids = New-Object System.Collections.Generic.HashSet[int]
        foreach ($pId in $portPids) {
            [void]$targetPids.Add([int]$pId)
            $pInfo = Get-CimInstance Win32_Process -Filter "ProcessId=$pId" -ErrorAction SilentlyContinue
            if ($pInfo -and $pInfo.ParentProcessId -gt 0) {
                $parentInfo = Get-CimInstance Win32_Process -Filter "ProcessId=$($pInfo.ParentProcessId)" -ErrorAction SilentlyContinue
                if ($parentInfo -and $parentInfo.Name -eq "node.exe" -and $parentInfo.CommandLine -like "*AegisSystem*") {
                    [void]$targetPids.Add([int]$parentInfo.ProcessId)
                }
            }
        }

        $aegisNodeProcs = Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
            Where-Object { $_.CommandLine -like "*AegisSystem\web-login*" }
        foreach ($np in $aegisNodeProcs) {
            [void]$targetPids.Add([int]$np.ProcessId)
        }

        foreach ($targetPid in $targetPids) {
            Stop-Process -Id $targetPid -Force -ErrorAction SilentlyContinue
        }

        Start-Sleep -Seconds 1
        Write-Host "       已僅清理 Port 3000 舊程序，準備重新啟動（Port 3001 未受影響）。" -ForegroundColor Green
    } else {
        Write-Host "       保持現有 Port 3000 服務運行，不進行重啟。" -ForegroundColor Green
        Start-Process "http://localhost:3000"
        Write-Host "       已開啟 http://localhost:3000。" -ForegroundColor DarkCyan
        exit 0
    }
}

# 5. 啟動本機開發伺服器
Write-Host "[4/4] 正在啟動 Next.js 本地開發伺服器..." -ForegroundColor Cyan
Write-Host "----------------------------------------------------------" -ForegroundColor DarkGray
Write-Host " 👉 服務網址: http://localhost:3000" -ForegroundColor Green
Write-Host " 👉 具備熱重載 (Hot Reload) 監控模式" -ForegroundColor DarkCyan
Write-Host " 👉 按下 Ctrl + C 即可終止伺服器" -ForegroundColor DarkGray
Write-Host "----------------------------------------------------------" -ForegroundColor DarkGray
Write-Host ""

# 自動在預設瀏覽器打開頁面 (延遲 3 秒等待服務啟動)
Start-Job -ScriptBlock {
    Start-Sleep -Seconds 3
    Start-Process "http://localhost:3000"
} | Out-Null

# 執行 npm run dev 並明確指定 -p 3000，避免 Port 3000 忙線時自動跳轉搶佔 Port 3001
npm run dev -- -p 3000

