# fetch-news.ps1 - Fetch Bloomberg / Reuters / NYT / AIHOT news, output JSON
# PowerShell 5.1: save as UTF-8 WITH BOM (Chinese comments break without it)
# Usage: powershell -ExecutionPolicy Bypass -File fetch-news.ps1 -Limit 6
# Exit codes: 0 = all sources OK, 2 = partial failure (usable data), 1 = total failure

param(
    [int]$Limit = 6
)

[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$script:StartTime = Get-Date
$script:LogLines = @()

function Write-Log {
    param([string]$Message)
    $line = "[" + (Get-Date).ToString("yyyy-MM-dd HH:mm:ss") + "] " + $Message
    $script:LogLines += $line
    Write-Host $line
}

function Save-Log {
    # Append today's log lines to logs/fetch-YYYY-MM-DD.log (ASCII only)
    $logDir = Join-Path $PSScriptRoot "logs"
    if (-not (Test-Path $logDir)) { New-Item -ItemType Directory -Path $logDir | Out-Null }
    $logPath = Join-Path $logDir ("fetch-" + (Get-Date).ToString("yyyy-MM-dd") + ".log")
    $ascii = [System.Text.Encoding]::ASCII
    [System.IO.File]::AppendAllText($logPath, ($script:LogLines -join "`r`n") + "`r`n", $ascii)
}

function Clean-Ascii {
    # Make a string safe for the ASCII log file, truncate to 200 chars
    param([string]$Text)
    if (-not $Text) { return "" }
    $t = $Text -replace '[^\x20-\x7E]', '?'
    $t = $t -replace '\s+', ' '
    if ($t.Length -gt 200) { $t = $t.Substring(0, 200) }
    return $t
}

function Invoke-Fetch {
    param([string]$Url, [hashtable]$Headers = @{})
    try {
        $defaultHeaders = @{
            "User-Agent" = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
            "Accept" = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
            "Accept-Language" = "en-US,en;q=0.9"
        }
        foreach ($k in $Headers.Keys) { $defaultHeaders[$k] = $Headers[$k] }
        $resp = Invoke-WebRequest -Uri $Url -Headers $defaultHeaders -UseBasicParsing -TimeoutSec 20 -MaximumRedirection 5
        $content = $resp.Content
        # 部分 RSS（如 NYT）响应头不带 charset，PS 5.1 会按 ISO-8859-1 解码导致乱码；这里按字节重解 UTF-8
        try {
            $stream = $resp.RawContentStream
            if ($stream -and $stream.CanRead) {
                $stream.Position = 0
                $ms = New-Object System.IO.MemoryStream
                $stream.CopyTo($ms)
                $bytes = $ms.ToArray()
                if ($bytes.Length -gt 0) {
                    $utf8Text = [System.Text.Encoding]::UTF8.GetString($bytes)
                    if ($utf8Text -match '<\?xml|<rss') { $content = $utf8Text }
                }
            }
        } catch { }
        return @{ Success = $true; Status = $resp.StatusCode; Content = $content }
    } catch {
        return @{ Success = $false; Error = $_.Exception.Message }
    }
}

function Strip-Html {
    param([string]$Html)
    if (-not $Html) { return "" }
    $text = $Html -replace '<[^>]*>', ' '
    $text = $text -replace '&nbsp;', ' '
    $text = $text -replace '&amp;', '&'
    $text = $text -replace '&lt;', '<'
    $text = $text -replace '&gt;', '>'
    $text = $text -replace '&quot;', '"'
    $text = $text -replace '&#039;', "'"
    $text = $text -replace '\s+', ' '
    return $text.Trim()
}

function Get-XmlText {
    param($Node, [string]$XPath)
    $elem = $Node.SelectSingleNode($XPath)
    if ($elem -and $elem.InnerText) { return $elem.InnerText }
    return ""
}

function Parse-Rss {
    param([string]$Xml, [string]$Source, [string]$Category)
    $items = @()
    if (-not $Xml) { return ,$items }
    try {
        $xmlDoc = New-Object System.Xml.XmlDocument
        $xmlDoc.LoadXml($Xml)
        $nodes = $xmlDoc.SelectNodes("//item")
        foreach ($node in $nodes) {
            $title = Get-XmlText $node "title"
            $link = Get-XmlText $node "link"
            $pubDate = Get-XmlText $node "pubDate"
            $descRaw = Get-XmlText $node "description"
            $cleanDesc = Strip-Html $descRaw
            if ($cleanDesc.Length -gt 300) { $cleanDesc = $cleanDesc.Substring(0, 300) }
            if ($title -and $link) {
                $items += @{
                    title = $title
                    link = $link
                    pubDate = $pubDate
                    description = $cleanDesc
                    source = $Source
                    category = $Category
                }
            }
        }
    } catch {
        Write-Host "  RSS parse error: $($_.Exception.Message)"
    }
    return ,$items
}

# ============ Bloomberg ============
$bloombergFeeds = @(
    @{ id = "markets"; name = "Markets"; url = "https://feeds.bloomberg.com/markets/news.rss" },
    @{ id = "business"; name = "Business"; url = "https://feeds.bloomberg.com/business/news.rss" },
    @{ id = "technology"; name = "Technology"; url = "https://feeds.bloomberg.com/technology/news.rss" },
    @{ id = "politics"; name = "Politics"; url = "https://feeds.bloomberg.com/politics/news.rss" },
    @{ id = "economics"; name = "Economics"; url = "https://feeds.bloomberg.com/economics/news.rss" }
)

Write-Log ("Fetch started (Limit=" + $Limit + ")")

$bloombergResults = @()
foreach ($feed in $bloombergFeeds) {
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $srcError = $null
    $items = @()
    try {
        $fetch = Invoke-Fetch $feed.url
        if ($fetch.Success) {
            $parsed = Parse-Rss $fetch.Content "Bloomberg" $feed.name
            $items = @($parsed | Select-Object -First $Limit)
        } else {
            $srcError = $fetch.Error
        }
    } catch {
        $srcError = $_.Exception.Message
    }
    $sw.Stop()
    $bloombergResults += @{ feed = $feed; items = $items; error = $srcError }
    if ($srcError) {
        Write-Log ("[FAIL] Bloomberg/" + $feed.name + " - 0 items - " + [int]$sw.Elapsed.TotalSeconds + "s - " + (Clean-Ascii $error))
    } else {
        Write-Log ("[OK] Bloomberg/" + $feed.name + " - " + $items.Count + " items - " + [int]$sw.Elapsed.TotalSeconds + "s")
    }
}

# Reuters is OFF by default (2026-11-13): Google News returns 503 "automated queries" for our IP,
# and Reuters' own endpoints are dead (arc/outboundfeeds -> 404, agency feed -> connection reset).
# CNBC takes over the fast-news lane. Set $EnableReuters = $true to re-enable the legacy lane.
$EnableReuters = $false

# ============ Reuters (via Google News RSS, disabled by default) ============
$reutersTopics = @(
    @{ id = "business"; name = "Business"; query = "site:reuters.com business when:1d" },
    @{ id = "markets"; name = "Markets"; query = "site:reuters.com markets when:1d" },
    @{ id = "technology"; name = "Technology"; query = "site:reuters.com technology when:1d" },
    @{ id = "world"; name = "World"; query = "site:reuters.com world when:1d" }
)

if (-not $EnableReuters) {
    $reutersTopics = @()
    Write-Log "Reuters: disabled (Google News 503 limits; official RSS endpoints dead) - CNBC lane in use"
}

$reutersResults = @()
foreach ($topic in $reutersTopics) {
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $srcError = $null
    $items = @()
    try {
        $encodedQuery = [System.Uri]::EscapeDataString($topic.query)
        $amp = [char]38
        $url = "https://news.google.com/rss/search?q=" + $encodedQuery + $amp + "hl=en-US" + $amp + "gl=US" + $amp + "ceid=US:en"
        $fetch = Invoke-Fetch $url
        if ($fetch.Success) {
            $parsed = Parse-Rss $fetch.Content "Reuters" $topic.name
            $items = @($parsed | Select-Object -First $Limit)
            foreach ($item in $items) {
                if ($item.link -match 'url=([^&]+)') {
                    $item.link = [System.Uri]::UnescapeDataString($matches[1])
                }
            }
        } else {
            $srcError = $fetch.Error
        }
    } catch {
        $srcError = $_.Exception.Message
    }
    $sw.Stop()
    $reutersResults += @{ section = $topic; items = $items; error = $srcError }
    if ($srcError) {
        Write-Log ("[FAIL] Reuters/" + $topic.name + " - 0 items - " + [int]$sw.Elapsed.TotalSeconds + "s - " + (Clean-Ascii $error))
    } else {
        Write-Log ("[OK] Reuters/" + $topic.name + " - " + $items.Count + " items - " + [int]$sw.Elapsed.TotalSeconds + "s")
    }
}

# ============ CNBC (official RSS, free, replaces the Reuters lane) ============
$cnbcFeeds = @(
    @{ id = "top"; name = "Top News"; url = "https://www.cnbc.com/id/100003114/device/rss/rss.html" },
    @{ id = "markets"; name = "Markets"; url = "https://www.cnbc.com/id/20910258/device/rss/rss.html" },
    @{ id = "technology"; name = "Technology"; url = "https://www.cnbc.com/id/19854910/device/rss/rss.html" },
    @{ id = "world"; name = "World"; url = "https://www.cnbc.com/id/100727362/device/rss/rss.html" }
)

$cnbcResults = @()
foreach ($feed in $cnbcFeeds) {
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $srcError = $null
    $items = @()
    try {
        $fetch = Invoke-Fetch $feed.url
        if ($fetch.Success) {
            $parsed = Parse-Rss $fetch.Content "CNBC" $feed.name
            $items = @($parsed | Select-Object -First $Limit)
        } else {
            $srcError = $fetch.Error
        }
    } catch {
        $srcError = $_.Exception.Message
    }
    $sw.Stop()
    $cnbcResults += @{ feed = $feed; items = $items; error = $srcError }
    if ($srcError) {
        Write-Log ("[FAIL] CNBC/" + $feed.name + " - 0 items - " + [int]$sw.Elapsed.TotalSeconds + "s - " + (Clean-Ascii $srcError))
    } else {
        Write-Log ("[OK] CNBC/" + $feed.name + " - " + $items.Count + " items - " + [int]$sw.Elapsed.TotalSeconds + "s")
    }
}

# ============ New York Times (official RSS, needs proxy) ============
$nytFeeds = @(
    @{ id = "business"; name = "Business"; url = "https://rss.nytimes.com/services/xml/rss/nyt/Business.xml" },
    @{ id = "technology"; name = "Technology"; url = "https://rss.nytimes.com/services/xml/rss/nyt/Technology.xml" },
    @{ id = "world"; name = "World"; url = "https://rss.nytimes.com/services/xml/rss/nyt/World.xml" }
)

$nytResults = @()
foreach ($feed in $nytFeeds) {
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $srcError = $null
    $items = @()
    try {
        $fetch = Invoke-Fetch $feed.url
        if ($fetch.Success) {
            $parsed = Parse-Rss $fetch.Content "New York Times" $feed.name
            $items = @($parsed | Select-Object -First $Limit)
        } else {
            $srcError = $fetch.Error
        }
    } catch {
        $srcError = $_.Exception.Message
    }
    $sw.Stop()
    $nytResults += @{ feed = $feed; items = $items; error = $srcError }
    if ($srcError) {
        Write-Log ("[FAIL] NYT/" + $feed.name + " - 0 items - " + [int]$sw.Elapsed.TotalSeconds + "s - " + (Clean-Ascii $srcError))
    } else {
        Write-Log ("[OK] NYT/" + $feed.name + " - " + $items.Count + " items - " + [int]$sw.Elapsed.TotalSeconds + "s")
    }
}

# ============ AIHOT (中文 AI 情报精选, 公开 RSS 免 Key) ============
$aihotFeeds = @(
    @{ id = "picks"; name = "AI 情报"; url = "https://aihot.news/feed.xml" }
)

$aihotResults = @()
foreach ($feed in $aihotFeeds) {
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $srcError = $null
    $items = @()
    try {
        $fetch = Invoke-Fetch $feed.url
        if ($fetch.Success) {
            $parsed = Parse-Rss $fetch.Content "AIHOT" $feed.name
            # 去掉 AIHOT 摘要尾部的「阅读原文 via AIHOT · URL」，避免污染中文摘要
            foreach ($item in $parsed) {
                $desc = [string]$item.description
                $cut = $desc.IndexOf('via AIHOT')
                if ($cut -lt 0) { $cut = $desc.IndexOf('AIHOT ·') }
                if ($cut -gt 0) { $desc = $desc.Substring(0, $cut) }
                $desc = $desc.Trim()
                # 兜底：截到最后一个句末标点，去掉残留的链接图标与说明
                $dot = $desc.LastIndexOf([char]0x3002)
                if ($dot -gt 20 -and $dot -lt ($desc.Length - 1)) { $desc = $desc.Substring(0, $dot + 1) }
                $item.description = $desc.Trim()
            }
            $items = @($parsed | Select-Object -First $Limit)
        } else {
            $srcError = $fetch.Error
        }
    } catch {
        $srcError = $_.Exception.Message
    }
    $sw.Stop()
    $aihotResults += @{ feed = $feed; items = $items; error = $srcError }
    if ($srcError) {
        Write-Log ("[FAIL] AIHOT/" + $feed.name + " - 0 items - " + [int]$sw.Elapsed.TotalSeconds + "s - " + (Clean-Ascii $srcError))
    } else {
        Write-Log ("[OK] AIHOT/" + $feed.name + " - " + $items.Count + " items - " + [int]$sw.Elapsed.TotalSeconds + "s")
    }
}

# ============ Global dedup by link (keep first occurrence) ============
$seenLinks = @{}
$script:DupRemoved = 0
foreach ($group in $bloombergResults) {
    $kept = @()
    foreach ($item in $group.items) {
        if (-not $seenLinks.ContainsKey($item.link)) {
            $seenLinks[$item.link] = $true
            $kept += $item
        } else {
            $script:DupRemoved++
        }
    }
    $group.items = $kept
}
foreach ($group in $reutersResults) {
    $kept = @()
    foreach ($item in $group.items) {
        if (-not $seenLinks.ContainsKey($item.link)) {
            $seenLinks[$item.link] = $true
            $kept += $item
        } else {
            $script:DupRemoved++
        }
    }
    $group.items = $kept
}
foreach ($group in $cnbcResults) {
    $kept = @()
    foreach ($item in $group.items) {
        if (-not $seenLinks.ContainsKey($item.link)) {
            $seenLinks[$item.link] = $true
            $kept += $item
        } else {
            $script:DupRemoved++
        }
    }
    $group.items = $kept
}
foreach ($group in $nytResults) {
    $kept = @()
    foreach ($item in $group.items) {
        if (-not $seenLinks.ContainsKey($item.link)) {
            $seenLinks[$item.link] = $true
            $kept += $item
        } else {
            $script:DupRemoved++
        }
    }
    $group.items = $kept
}
foreach ($group in $aihotResults) {
    $kept = @()
    foreach ($item in $group.items) {
        if (-not $seenLinks.ContainsKey($item.link)) {
            $seenLinks[$item.link] = $true
            $kept += $item
        } else {
            $script:DupRemoved++
        }
    }
    $group.items = $kept
}

# ============ Output JSON ============
$output = @{
    generatedAt = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
    bloomberg = $bloombergResults
    reuters = $reutersResults
    cnbc = $cnbcResults
    nytimes = $nytResults
    aihot = $aihotResults
}

$jsonPath = Join-Path $PSScriptRoot "news-data.json"
$json = $output | ConvertTo-Json -Depth 10
$utf8NoBom = New-Object System.Text.UTF8Encoding $false
[System.IO.File]::WriteAllText($jsonPath, $json, $utf8NoBom)
Write-Log ("Data saved: " + $jsonPath)

# ============ Archive copy (overwrite same-day archive) ============
$archiveDir = Join-Path $PSScriptRoot "archive"
if (-not (Test-Path $archiveDir)) { New-Item -ItemType Directory -Path $archiveDir | Out-Null }
$archivePath = Join-Path $archiveDir ("news-data-" + (Get-Date).ToString("yyyy-MM-dd") + ".json")
Copy-Item -Path $jsonPath -Destination $archivePath -Force
Write-Log ("Archived: " + $archivePath)

# ============ Exit code ============
$okCount = 0
$totalItems = 0
foreach ($g in $bloombergResults) {
    $totalItems += $g.items.Count
    if (-not $g.error) { $okCount++ }
}
foreach ($g in $reutersResults) {
    $totalItems += $g.items.Count
    if (-not $g.error) { $okCount++ }
}
foreach ($g in $cnbcResults) {
    $totalItems += $g.items.Count
    if (-not $g.error) { $okCount++ }
}
foreach ($g in $nytResults) {
    $totalItems += $g.items.Count
    if (-not $g.error) { $okCount++ }
}
foreach ($g in $aihotResults) {
    $totalItems += $g.items.Count
    if (-not $g.error) { $okCount++ }
}
$totalSources = $bloombergResults.Count + $reutersResults.Count + $cnbcResults.Count + $nytResults.Count + $aihotResults.Count
$elapsed = ((Get-Date) - $script:StartTime).TotalSeconds

Write-Log ("Total: " + $totalItems + " items (dedup removed " + $script:DupRemoved + "), sources " + $okCount + "/" + $totalSources + " ok, elapsed " + [int]$elapsed + "s")

Save-Log

if ($okCount -eq $totalSources) {
    exit 0
} elseif ($okCount -eq 0) {
    exit 1
} else {
    exit 2
}
