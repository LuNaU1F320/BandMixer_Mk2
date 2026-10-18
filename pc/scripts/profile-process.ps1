param([Parameter(Mandatory=$true)][int]$AppProcessId, [int]$Seconds = 5)
$ErrorActionPreference = 'Stop'
function Measure-AppTree {
    $all = Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name
    $ids = [System.Collections.Generic.HashSet[int]]::new()
    [void]$ids.Add($AppProcessId)
    do {
        $changed = $false
        foreach ($process in $all) { if ($ids.Contains([int]$process.ParentProcessId) -and $ids.Add([int]$process.ProcessId)) { $changed = $true } }
    } while ($changed)
    $cpu = 0.0; $memory = 0L; $names = @()
    foreach ($processId in $ids) {
        $process = Get-Process -Id $processId -ErrorAction SilentlyContinue
        if ($process) { $cpu += $process.TotalProcessorTime.TotalSeconds; $memory += $process.WorkingSet64; $names += $process.ProcessName }
    }
    return @{Cpu=$cpu; Memory=$memory; Names=$names}
}
$before = Measure-AppTree
$timer = [Diagnostics.Stopwatch]::StartNew()
Start-Sleep -Seconds $Seconds
$after = Measure-AppTree
$elapsed = $timer.Elapsed.TotalSeconds
[pscustomobject]@{
    SampleSeconds=[math]::Round($elapsed,2)
    CpuPercentOfOneCore=[math]::Round(100*($after.Cpu-$before.Cpu)/$elapsed,2)
    WorkingSetMiB=[math]::Round($after.Memory/1MB,2)
    Processes=$after.Names
    PythonWorkerRunning=($after.Names -contains 'python')
} | ConvertTo-Json
