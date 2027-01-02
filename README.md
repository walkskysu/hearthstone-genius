# 炉石陪玩伴侣 · Hearthstone Genius

Q 版诸葛亮站在炉石画面上，陪你打牌。不管轮到谁，他都在琢磨：捻须、摇着羽扇轻轻摇头，或是掏出竹简细细研究，随机换着来。你在自己回合抽到传说卡，他会微笑着掏出一个锦囊；你受伤，他跟着疼；你打伤对手，他就施展计谋。界面上没有任何数据面板。

伤害越高，演得越大：

| 伤害 | 你打对手 | 对手打你 |
|---|---|---|
| 1–3 点 | 召唤东风 | 羽扇挡脸 |
| 4–7 点 | 天降神雷 | 眼冒金星 |
| 8 点以上 | 火烧连船 | 吐血 |

<img src="docs/kongming.png" width="720" alt="诸葛亮：抽到传说掏锦囊、摇扇思考、研读竹简，以及六个招式：召唤东风、天降神雷、火烧连船、羽扇挡脸、眼冒金星、吐血">

右键菜单里可以换成貂蝉。动作和诸葛亮一样多，招式是她自己的：

| 伤害 | 你打对手 | 对手打你 |
|---|---|---|
| 1–3 点 | 落花水袖舞 | 团扇挡脸 |
| 4–7 点 | 飞吻 | 眼冒金星 |
| 8 点以上 | 吕布骑赤兔助阵 | 泪如泉涌 |

抽到传说亮出玉连环；思考时托腮、摇团扇或弹琵琶。

<img src="docs/diaochan.png" width="720" alt="貂蝉：抽到传说亮玉连环、摇团扇思考、弹琵琶，以及六个招式：水袖舞、飞吻、吕布助阵、团扇挡脸、眼冒金星、泪如泉涌">

也可以换成穿恐龙睡衣的迪迪：

<img src="docs/companion.png" width="720" alt="迪迪的三种表情：思考、疼、得意">

Windows 桌面悬浮窗，使用 Tauri 2、Rust 和原生 HTML/CSS/JS。只读取本机炉石客户端生成的 `Power.log`，运行时无需联网，不注入游戏进程，不读取游戏内存，不操作游戏。

## 快速使用

从 [GitHub Releases](https://github.com/walkskysu/hearthstone-genius/releases/latest) 下载 Windows x64 版 `.exe`，无需安装。页面还提供 `log.config` 示例和 EXE 的 SHA-256 校验文件。

1. 首次使用时，检查 `%LOCALAPPDATA%\Blizzard\Hearthstone\log.config`。如果文件不存在，复制仓库根目录的 [log.config](log.config) 到该位置。已有配置请只合并或更新其中的 `[Power]` 段，保留其他设置。
2. 完全退出并重新启动炉石。建议使用窗口化模式，独占全屏时可能看不到悬浮窗。
3. 运行下载的 EXE（自行构建时为 `src-tauri\target\release\hearthstone-genius.exe`）。可以先最小化，检测到新对局后会自动恢复。
4. 按住角色拖动，位置会记住。身体以外的地方，点击会直接传给游戏。
5. 右键点角色：换角色（诸葛亮、貂蝉、迪迪）、调大小、试演表情、手动指定我方、选择日志文件夹、查看连接状态（悬停可看日志路径）、最小化、退出。

### 日志在哪里

程序会自己找到炉石：查 Windows 的已安装程序列表和默认位置 `%ProgramFiles(x86)%\Hearthstone`。如果有几份（比如搬过家，旧文件夹还在），用日志最近写过的那份，再读其中最新的 `Power.log`。

找错或找不到时，右键点角色，在“日志”一行点“选择文件夹…”。选炉石的安装文件夹或 `Logs` 文件夹都行，选择会记住；点“自动识别”恢复。

调试时也可以用环境变量指定，菜单里手动选的文件夹优先于它。

```powershell
$env:HEARTHSTONE_LOGS = 'D:\Games\Hearthstone\Logs'
& .\src-tauri\target\release\hearthstone-genius.exe
```

环境变量也可以指向一个已有的日志文件。Hearthstone Deck Tracker 会在游戏退出后把 `Power.log` 改名为 `Power_old.log`，这不影响对局中的使用。日志可能包含玩家标识，分享前请脱敏。要停用本项目开启的日志，可将对应 Power 段的 `FilePrinting` 改为 `false` 并重启游戏。

## 角色怎么决定演什么

```text
Power.log ─→ game.rs ─→ director.js ─→ rig.js + fx.js
             发生了什么   反应导演        骨骼动画 + 特效
             谁打了谁     演什么、第几档   怎么动
```

事件不直接触发动画，中间隔着**反应导演** `ui/director.js`：

| 步骤 | 做什么 |
|---|---|
| 归拢 | 破甲加掉血、群伤、互相攻击，约 0.2 秒内的伤害算同一拍，只演一次 |
| 评估 | 英雄比随从重要，伤害越高、剩余血量越低反应越重。主动进攻时吃的反击打折，对手自残不算我的功劳 |
| 分档 | 同一拍的点数加起来：1–3、4–7、8 以上。英雄和随从都算；只算对手打我方、我方打对手的，自残和主动进攻时吃的反击不算 |
| 决定 | 没进档的轻伤只抖一下，不换表情。双方都重创就先疼后得意 |
| 传说 | 开局起手和换牌不算；自己回合从牌库抽到传说才掏锦囊，发现、生成的牌不算。掏的时候打中对手，先把锦囊亮出来再得意；挨了重击则立刻喊疼 |
| 思考 | 我方 0.9 秒没动静、对手回合开始 1.5 秒后就琢磨起来。三种演法随机挑，不连着重复，想超过 11 秒就换一种。闷闷不乐时，对手回合里不想 |
| 排戏 | 表情至少停留 0.7 秒；重击可以打断；连续挨打会加重而不是重播，更高档的伤害会升档换招；反复小赚会慢慢习惯；反应完喘口气再接着想 |
| 余韵 | 一直挨打，平时也会闷闷不乐，约一分钟后恢复 |

英雄挨打时先有一个立刻的缩身反射，看清这一拍后才换表情。所有手感参数都在文件开头的 `TUNING`。赢了会欢呼，输了会难过。

日志里同一个动作写两遍：`GameState` 是客户端收到时写的，`PowerTaskList` 是播放动画时写的。实测伤害前者中位数早约 1 秒，最多早 8 秒以上。这里用后者，免得角色提前剧透。

我方由开局日志判断（对手名字此时是隐藏的），断线重连后也能认出；打 AI 等情况改为看谁的手牌可见。认错时可在右键菜单里指定。未针对酒馆战棋、观战等模式设计。

## 换动作、换角色

`art/` 里是 [Rigby2D](https://rigby2d.com) 工程，头身比例相同：`kongming.rigby`（14 根骨骼、43 个部件、20 个动作）、`diaochan.rigby`（17 根、40 个、20 个）、`didi.rigby`（15 根、16 个、11 个）。改好后导出，再重新构建。

```powershell
python scripts/export_rig.py art/kongming.rigby ui/kongming 1075   # 需要 Pillow；1075 是画面高度，给高帽子留位置
python scripts/export_rig.py art/diaochan.rigby ui/diaochan 1075
python scripts/export_rig.py art/didi.rigby ui/didi
```

循环动作：`idle` `glum` `think` `pain` `smug` `win` `lose`。分档动作：`smug1`–`smug3`（打对手）、`pain1`–`pain3`（被打），没有这些动作的角色会改演 `smug` 和 `pain`。诸葛亮和貂蝉还有 `draw`（抽到传说）、`think2`、`think3`（另外两种思考）；没有 `think2` 的角色在对手回合里歇着。动作中途可以用附件关键帧换部件；放一个名叫 `loop` 的事件，它之前就是只演一次的开场。叠加的一次性动作：`perk` `flinch` `pop` `droop`。名字要保留，导演按名字点播。特效用代码画，每个角色一个文件（`ui/fx-kongming.js`、`ui/fx-diaochan.js`），由 `ui/fx.js` 播放，节拍和动作对齐，改一边时另一边也要改。加新角色时，导出到 `ui/` 下的新文件夹，再在 `ui/index.html` 的“角色”一行和 `ui/app.js` 的 `CAST` 里登记；有特效的话，在 `ui/fx.js` 的 `CASTS` 里也登记。

## 构建和测试

Windows 需要 Rust MSVC 工具链、Visual Studio C++ 构建工具和 WebView2。前端直接打入可执行文件，常规构建无需 Node.js。

```powershell
cargo test --manifest-path src-tauri/Cargo.toml --locked --release
cargo build --manifest-path src-tauri/Cargo.toml --locked --release
node --test tests/director.test.mjs     # 导演的测试，需要 Node.js
```

用真实日志检查解析结果：

```powershell
$env:HEARTHSTONE_LOGS = 'C:\path\to\Power.log'
cargo test --manifest-path src-tauri/Cargo.toml real_log -- --ignored --nocapture
```

## 发布 Windows 版本

在准备发布的提交上创建并推送 `v主版本.次版本.修订号` 格式的标签。以 `v0.1.1` 为例，在仓库根目录运行：

```powershell
git tag -a v0.1.1 -m "Hearthstone Genius v0.1.1"
git push origin refs/tags/v0.1.1
```

新标签会触发 [Release Windows EXE](https://github.com/walkskysu/hearthstone-genius/actions/workflows/release.yml)。工作流在 Windows 上运行前端和 Rust 测试，将标签版本写入 EXE，构建并校验成功后自动发布 GitHub Release。日常推送分支不会发版。

## 数据来源

日志解析参考 [HearthSim 的 Power 日志格式](https://github.com/HearthSim/python-hslog/blob/master/hslog/tokens.py) 和 [Hearthstone Deck Tracker 的日志配置](https://github.com/HearthSim/Hearthstone-Deck-Tracker/wiki/Setting-up-the-log.config)。

卡牌类型和基础生命值（日志标签缺失时备用）来自 [HearthstoneJSON](https://hearthstonejson.com/docs/cards.html)，游戏数据版权归 Blizzard Entertainment 所有。本项目与暴雪无隶属关系。游戏更新后可在仓库根目录用 Node.js 刷新索引，再重新构建。

```powershell
curl.exe -fLsS https://api.hearthstonejson.com/v1/latest/zhCN/cards.json -o cards.tmp.json
node scripts/cards.mjs cards.tmp.json
```
