# 炉石对局助手 · Hearthstone Genius

Windows 桌面悬浮窗，使用 Tauri 2、Rust 和原生 HTML/CSS/JS。面向双人对战，只读取本机炉石客户端生成的 `Power.log`。运行时无需联网，不注入游戏进程，不读取游戏内存，不操作游戏。

<img src="docs/overlay.png" width="320" alt="模拟对局中的手牌、场面和受伤记录"> <img src="docs/snapshot.png" width="320" alt="点击受伤记录查看双方当时的场面">

## 快速使用

1. 首次使用时，检查 `%LOCALAPPDATA%\Blizzard\Hearthstone\log.config`。如果文件不存在，复制仓库根目录的 [log.config](log.config) 到该位置。已有配置请只合并或更新其中的 `[Power]` 段，保留其他设置。
2. 完全退出并重新启动炉石。建议使用窗口化模式，独占全屏时可能看不到悬浮窗。
3. 运行 `src-tauri\target\release\hearthstone-genius.exe`。等待页可以预览模拟对局。助手可以先最小化，检测到新对局后会自动恢复。请保持助手进程运行。
4. 拖动标题栏可移动，拖动边缘可调整大小。右上角的设置按钮可调整背景透明度、查看日志路径和修正我方位置。

默认读取 `%ProgramFiles(x86)%\Hearthstone\Logs` 下最近写入的 `Power.log`，包括各个会话子目录。自定义安装位置可以在 PowerShell 中运行以下命令。

```powershell
$env:HEARTHSTONE_LOGS = 'D:\Games\Hearthstone\Logs'
& .\src-tauri\target\release\hearthstone-genius.exe
```

也可将环境变量指向一个已有的日志文件。每秒检查新会话，每 200 毫秒读取一次增量，界面每 200 毫秒请求变化。实际延迟还取决于游戏写入日志的时机。日志可能包含玩家标识，分享前请脱敏。要停用本项目开启的日志，可将对应 Power 段的 `FilePrinting` 改为 `false` 并重启游戏。

## 如何看数据

- 英雄行显示护甲、当前生命和生命上限。随从按场上位置排列，数字分别是攻击和剩余生命，鼠标悬停可查看完整名称和生命上限。
- **当前手牌**显示手牌及费用。**本局入手**按最近获得的顺序列出进入手牌区的牌，包括起手换出的牌、生成牌和回手牌。同一实体离开后再次入手会新增一条。
- **受伤记录**保留最近 100 次血甲损失。点击一条即可查看该标签变化后双方英雄及随从的快照。回看时日志仍在更新，点击“返回当前场面”继续查看。护甲和生命分开记录，护甲消耗也可能来自其他效果。记录按受损方归类，不推断伤害来源。
- 识别到同一方同时有两张可见手牌后，将其视为我方。位置有误时可手动选择玩家 1 或 2。进入下一局后清空记录并重新识别。助手不另存对局历史。
- 只展示日志能还原的数据。卡牌基础属性来自离线索引，日志中的实时标签优先。缺失数据会显示 ID、未知卡牌或短横线。断线重连、回溯效果、缺少开局记录或客户端日志格式变化可能影响还原结果。未针对酒馆战棋、观战等模式设计。

## 构建和测试

Windows 需要 Rust MSVC 工具链、Visual Studio C++ 构建工具和 WebView2。前端直接打入可执行文件，常规构建无需 Node.js。

```powershell
cargo test --manifest-path src-tauri/Cargo.toml --locked --release
cargo build --manifest-path src-tauri/Cargo.toml --locked --release
```

使用仓库的模拟数据检查日志读取流程。

```powershell
$env:HEARTHSTONE_LOGS = (Resolve-Path .\fixtures\demo.power).Path
& .\src-tauri\target\release\hearthstone-genius.exe
Remove-Item Env:HEARTHSTONE_LOGS
```

## 数据来源

日志解析参考 [HearthSim 的 Power 日志格式](https://github.com/HearthSim/python-hslog/blob/master/hslog/tokens.py) 和 [Hearthstone Deck Tracker 的日志配置](https://github.com/HearthSim/Hearthstone-Deck-Tracker/wiki/Setting-up-the-log.config)。

简体中文卡名、类型及基础数值来自 [HearthstoneJSON](https://hearthstonejson.com/docs/cards.html)，游戏数据版权归 Blizzard Entertainment 所有。本项目与暴雪无隶属关系。游戏更新后可在仓库根目录用 Node.js 刷新索引，再重新构建。

```powershell
curl.exe -fLsS https://api.hearthstonejson.com/v1/latest/zhCN/cards.json -o cards.tmp.json
node scripts/cards.mjs cards.tmp.json
```
