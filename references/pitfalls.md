# 踩坑复盘全集

按"现象 → 根因 → 解法"整理。前四节是生产环境踩出来的，后两节是 git 与定时任务运维坑。

## 1. 网络与反爬

### 1.1 Node.js 抓取在 CN 网络下全线失败
- 现象：Node `fetch`（undici）访问 `feeds.bloomberg.com` 报 ECONNRESET；`news.google.com`、`reuters.com` 超时；但 `example.com`、`baidu.com` 正常。
- 根因：站点按 TLS 客户端指纹（JA3/JA4）识别并封锁 Node undici 的握手。curl for Windows（同为 Schannel）也失败，说明目标端还叠加了其他识别，但 PowerShell `Invoke-WebRequest` 稳定可用。
- 解法：**所有对 Bloomberg/Google News/Reuters 的请求一律走 PowerShell**；Node 只做本地文件处理。新增数据源前先测 PowerShell 可达性。
- 代理陷阱：本机 Clash 类代理（127.0.0.1:10808）对 Bloomberg 无效（000 超时），PowerShell 不走代理也能通——**不要假设代理可用，也不要假设必须走代理**。

### 1.2 Reuters 官方 API 的 DataDome
- 现象：`reuters.com/pf/api/v3/content/fetch/articles-by-section-alias-or-id-v1` 返回 401 + 跳转 `geo.captcha-delivery.com`。
- 根因：Reuters 全站 DataDome 反爬（RSSHub issue #19001 同样未解）。
- 解法：Google News RSS 过滤 `site:reuters.com`（加 `when:1d` 限当天）。代价：链接是 news.google.com 跳转串（脚本内正则解码）、description 是标题复读——中文摘要部分弥补了信息量损失。恢复官方源的三条路：浏览器拿 DataDome cookie（会过期）/ curl_cffi 等模拟 TLS 指纹（Node 端仍有 1.1 问题）/ 海外部署。

### 1.3 Bloomberg 全文 API
- RSS 只有标题+摘要；RSSHub 上游调 `bloomberg.com/article/api/story/slug/` 拿全文，该接口有 PX3 反爬，本项目未做全文抓取。

## 2. PowerShell 5.1 三连坑（Windows 中文环境必读）

### 2.1 编码
- 现象：`.ps1` 含中文 → 执行乱码，甚至整段代码块被错误解析（`$reutersResults` 变 null）。
- 根因：PS 5.1 默认按系统 ANSI（GBK）读 `.ps1`；UTF-8 无 BOM 的中文被当 GBK 解码。
- 解法：脚本**全 ASCII**，中文显示名放 Node 端 CATEGORY_MAP。实在要用中文必须存 UTF-8 带 BOM。
- 输出 JSON：用 `New-Object System.Text.UTF8Encoding $false` + `[System.IO.File]::WriteAllText` 写 UTF-8 无 BOM；Node 读时 `.replace(/^\uFEFF/, '')` 双保险。

### 2.2 `&` 字符
- 现象：`"..." + $query + "&hl=en-US"` 报 `The ampersand (&) character is not allowed`。
- 根因：PS 5.1 中 `&` 跟在 `+` 后的字符串字面量开头被解析为调用运算符。
- 解法：`$amp = [char]38` 再插值 `"https://...?q=$query${amp}hl=en-US"`。

### 2.3 `?.` 空条件运算符
- PS 5.1 不支持。封装 `Get-XmlText` 函数做 null 判断。

## 3. lark-cli（Node spawnSync 调用）

1. **入口定位**：lark-cli 是 sh wrapper，Node spawn 下 `$0` 解析失效 → `sh -c "which lark-cli"` 拿到 wrapper 路径，拼出真实入口 `<dir>/node_modules/@larksuite/cli/scripts/run.js` 用 node 直跑。**前提是环境里得有 `sh`**：PowerShell 工具环境的 PATH 不含 `sh`，sync 脚本在那里跑会报"未找到 lark-cli"——两个 sync 脚本必须在 bash 环境下运行。
2. **查记录必须 ndjson**：`+record-list --format json` 返回**无 record_id 的裸矩阵**（解析不出记录）；必须 `--format ndjson --output <文件>`，且 **--output 只接受相对路径**（绝对路径报 unsafe output path）。
3. **ndjson 成功输出是 manifest**：stdout 是带 `manifest_version` 的 manifest、没有 `ok` 字段——解析逻辑必须兼容（`if (parsed.ok === undefined && parsed.manifest_version) return parsed`）。
4. **limit 上限**：普通模式 ≤200，ndjson ≤2000。超限（如 page-size 500）会导致判重静默失败 → 曾因此重复写入 3 轮（51 条写了 4 份）。教训：**判重逻辑必须先小流量验证**。
5. **删除是高危写**：`+record-delete` 需 `--yes`，支持 `--record-id` 重复传参批量删。
6. **参数传递**：一律 `spawnSync` 参数数组（彻底避开 shell 转义）；大 JSON body 写临时文件用 `--json @文件` / `--content @文件`，用完即删。
7. **日期过滤**：filter JSON 用 `ExactDate(YYYY-MM-DD)` 可用。
8. 身份：`--as bot` 全程 bot 身份（用户无需授权）；日常 silenced 通知用环境变量 `LARKSUITE_CLI_NO_UPDATE_NOTIFIER=1`。

## 4. 飞书平台限制

1. **看板视图不支持按 datetime 字段分组**（API 800010526，只支持 select 类字段）。解法：加"新闻日期" select 字段（一天一选项）按它分组。
2. **select 选项不自动创建**：写入不存在的选项报 not_found。必须先 `+field-get` 读 options → `+field-update`（PUT **全量** options，带 `--yes`）追加。
3. **bot 建的文档用户看不到**：必须 `drive +member-add --token <doc-token> --type docx --member-id <ou_xxx> --member-type openid --perm full_access --yes` 共享给用户。`member-list` 查询接口缺 scope 会报错，可忽略，member-add 成功即可。
4. **样式升级不要重建文档**：重建 = 新链接 + 旧文档变孤儿（bot 无删除权限，删不掉）。用 `docs +update --command overwrite` 原地重写内容，链接永久固定；主页重排全部日期板块依赖本地 `feishu-docs.json` 存的 title/brief/total 快照。
5. **block 插入**：主页顶部插新日期用 `docs +update --command block_insert_after --block-id 0`。**但 block-id 0 是标题块，插在它后面会插到导读 callout 之前、挤乱版式**（导读应永远是第一块）。正确做法：动态定位导读 callout 的 block-id，`block_insert_after` 插到它后面；已插错位置的可用 `block_move_after --block-id <锚点块> --src-block-ids <要移动的块>` 原地调序，不用删了重插。
6. **幂等判断不能信本地映射**：v3 曾把"当天是否已插入主页"的判断建立在 `feishu-docs.json` 的 `map.days` 上，而映射在判断**之前**就已写入 → 新一天的板块**永远被误判为已插入而漏插**（只在样式升级走全量重写分支时才侥幸补上）。修复：判断前实际 `docs +fetch` 抓主页内容，校验当天链接是否真的存在。
7. 大内容一律临时文件 + `@文件` 传递，绝不拼命令行。

## 5. 数据与渲染

1. **音视频条目**：中文只写 `titleZh`，**绝不动原 `title`**——渲染器/同步脚本靠原 title 识别，改了会被判"未翻译"（生产事故复现过一次）。
2. **dayBrief 必须是字符串**：三个消费端（generate-digest / sync-feishu / sync-feishu-doc）都对它 `.trim()` / 按字符串拼接——写成数组会导致 HTML 丢今日速览 + sync 脚本报错。速览内容用 `\n` 或"；"拼成一个长字符串。
3. **翻译键值冲突**：reuters 与 bloomberg 的 feed id 重名（business/markets/technology），合并脚本键必须带来源前缀。
4. **静默失败是最大敌人**：v1 版全局 `SilentlyContinue` + 无 exit code + 无日志 + 覆盖写，失败完全无感知。v2 改为：exit code 0/1/2、按日日志、按日归档、空结果不生成空页面。
5. **fetch 进度输出巨长**：PS 5.1 的 `Invoke-WebRequest` 会刷大量"正在读取响应流"进度行（PowerShell 工具管道下尤甚），属正常现象，看结尾的 `[OK]/[FAIL]` 汇总与 `Data saved` 即可。
6. **XML/HTML 转义**：所有动态字段过 esc（`& < >` + 换行转 `<br/>`）；HTML 数据岛用 `</` → `\u003c` 防提前闭合；link 仅放行 http/https。
7. **抓取频率**：每天 1 次最优；上限 2 次（+晚间盘前）；6 小时一轮纯浪费（窗口滚动重复率高 + 翻译成本×4）。RSS 是"当前快照"没有历史库，想要历史就靠每日归档。

## 6. git / GitHub / 定时任务运维

1. **浅克隆直推报 "did not receive expected object"**：用 `commit-tree` 以上游快照树造新根，cherry-pick 自定义提交重建干净历史。
2. **push 网络**：环境代理 6403 常 502，改 `git -c http.proxy=socks5h://127.0.0.1:10808 push <remote> master`。
3. **建仓**：MCP github token 无建仓权限（403），用 `gh repo create`（repo scope）。
4. **定时任务不补跑**：本机桌面客户端调度在电脑睡眠时不跑且无 catch-up → 主任务 + 兜底任务双保险，兜底 prompt 必须自包含（含完整流程与收尾链接）。
5. **automation create 的 cwds 传数组会被双重编码**：用 update 修成纯字符串 `"<项目根目录>"`。
6. **改脚本路径必须同步更新定时任务 prompt**（prompt 里写死了绝对路径）。

## 7. 正文匹配层（用免费二手源补正文，2026-09-10）

需求背景：RSS 只有标题+一句话描述，中文摘要容易写空。用户一度要求"别管合法非法，去找别人绕过付费墙读原文的方法"——**已拒绝**（不抄绕墙方案），改为走"通讯社稿被免费站点授权全文转载"这条合法路径，用户认可。

### 7.1 可行做法
`enrich-articles.ps1`：拉免费源 RSS 建**候选池**（标题 + 真实链接，约 290 条，缓存 6h）→ 与我们的条目按标题 Dice 相似度匹配 → 抓命中页 → 清洗抽正文 → `article-text.json`。

可用源（21 个，全部 PowerShell 可达）：
- Yahoo Finance：`https://finance.yahoo.com/rss/{rssindex,business,economy,politics,world,finance,energy,technology,markets}` + `https://finance.yahoo.com/rss/headline?s={CL=F,GC=F,^TNX,^GSPC,^DJI,DX-Y.NYB}`（`=` `^` 要 URL 编码成 `%3D` `%5E`）
- CNBC：`https://www.cnbc.com/id/10000664/device/rss/rss.html`（金融）、`id/100727362`（世界）
- OilPrice `https://oilprice.com/rss/main`、Business Standard、Economic Times、FXStreet

正文抽取：Yahoo 用容器 `data-testid="article-content-wrapper"` → `</article>`；其他站通用做法是先删 `<script|style|noscript|svg>`，抽 `<p>`（长度 45~1200），过滤垃圾特征，再取**最长连续合格段落**（垃圾段会切断正文，取最长段最稳）。

### 7.2 两档置信度（必须分档，否则会写错摘要）
跨站转载会改写标题，纯阈值二选一会两头不讨好：
- `auto`：Dice ≥ 0.62 且重合词 ≥ 5 → 可直接用
- `review`：Dice 0.40~0.62 且重合词 ≥ 4 → **必须人工核对是否同一件事**再用
- 其余无匹配，只用标题+描述

### 7.3 覆盖率天花板（别对它期望过高）
实测 52 条里 auto 1 + review 3 ≈ **7.7%**。根因是**覆盖不是阈值**：
- 彭博社的稿子免费源基本不转载（占我们一半以上，近零命中）；路透稿虽被转载，但候选池只有几百条、标题又被各站改写。
- 提高覆盖的唯一办法是接更多免费二手源（要逐个验证 RSS 可达 + 正文可抽），或走付费授权 API（LSEG/Factiva）。

### 7.4 死路（勿重复踩）
1. **Yahoo 搜索 API 已废**：`query1.finance.yahoo.com/v1/finance/search?q=xxx` 不响应 `q`，返回固定无关列表；补 cookie + `v1/test/getcrumb` 拿 crumb 也一样。不能当搜索引擎用。
2. **Google News 跳转链接还原不了**：文章 ID（`CBMi...`）是加密令牌，base64 解不出 URL；非浏览器 UA 只是 302 回自己；`/ _/DotsSplashUi/data/batchexecute`（`Fbv4je`）请求格式不稳，实测 400。
3. **Bing**：`format=RSS` 返回的是 HTML 页面；普通搜索页对长标题只给泛化结果（解出来的 `u=a1<base64>` 是维基百科之类）；Bing News 页面里没有 `ck/a` 链接。
4. **Investing.com**：RSS 可用（且有路透稿），但**文章页 403**，只能弃用。
5. **AP News**：搜索页 403。
6. **Yahoo sitemap**：robots.txt 只暴露 `sitemap_en-us_quotes_index.xml`（行情），没有新闻 sitemap。

### 7.5 过滤与清洗
- **域名白名单**：源 RSS 会混入 WSJ（付费墙）、advfn（低质聚合）等外链 → 只保留白名单域名，否则会抓到别的站甚至付费墙页面。
- **排除音视频页**：URL 含 `/video/ /videos/ /audio/ /podcast/` 的一律丢（Yahoo 视频转写页会把三天前的视频当成当天新闻）。
- **垃圾段特征**：券商免责声明（`Yahoo Finance is not a broker-dealer`、`Coinbase pays us`）、`Watch:`、`Sponsored`、`Click here`、`Sign up for` 等，不加就会变成正文首段。

### 7.6 使用边界
正文只用于**本地生成中文摘要**：不做全文翻译、不整段发到飞书文档或公开仓库。`article-text.json` / `pool-cache.json` 已 gitignore。免费源只做正常 HTTP 读取，不绕过任何付费墙。

