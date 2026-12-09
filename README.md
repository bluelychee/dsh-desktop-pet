# DSH 桌面宠物

一只浮在 Windows 桌面上的小鲸鱼，用三种状态显示 DSH 活跃会话：

| 状态 | 宠物表现 | 判定 |
| --- | --- | --- |
| 空闲 | 打瞌睡、冒 Zzz | 没有运行中的会话，也没有待确认 |
| 待确认 | 琥珀色感叹号、抖一抖 | 任一运行中会话存在权限确认或提问 |
| 猛猛工作中 | 冒速度线、摇尾巴 | 有会话在跑，且没有待确认 |
| 已断开 | 灰色、眼睛变叉 | 连不上 DSH（这是连接状态，不属于上面三态） |

默认每 2 秒刷新一次显示；会话列表每 8 秒拉取一次，运行中和最近会话的详细状态每 2 秒查询一次。会话很多时也不会成天刷全量数据。

## 运行

要求 Windows 10/11 x64。

下载：[Releases](https://github.com/bluelychee/dsh-desktop-pet/releases/latest)（全量包与更新包都在那里，附 `.sha256` 校验文件）。

1. 下载并解压 `DSH-Pet-<版本>-win-x64.zip`。
2. 双击 `DSH-Pet.exe`。首次启动会出现在屏幕右下角。
   如果双击没反应，右键 exe → 属性 → 勾选“解除锁定”，再运行（从网上下载的 exe 会被 Windows 标记）。
3. 右键宠物或托盘图标 → 设置，填 DSH 的地址和端口。

默认连接 `127.0.0.1:3080`（Windows 本机 DSH Web 的常用端口）。如果 DSH 监听在别的地址或端口，在设置里改成实际值。

## 更新已有安装

每次发版会出两个包，在 [Releases](https://github.com/bluelychee/dsh-desktop-pet/releases) 里按需下载一个：

- **全量包** `DSH-Pet-<版本>-win-x64.zip`：Electron 运行时 + 程序，约 110 MB，解压即用。
- **更新包** `DSH-Pet-<版本>-update-win-x64.zip`：只有程序代码，通常几十 KB。

更新时把更新包解压到全量包解压出来的**同一级目录**（即能看到 `DSH-Pet` 文件夹的那一层），覆盖 `DSH-Pet\resources\app` 即可，不用重新下载运行时。升级前建议先退出正在运行的宠物。

## 连接说明

- **地址**：运行 DSH 的机器 IP 或主机名，不要带 `http://`。
- **端口**：DSH Web 的监听端口。
- **访问令牌**：可留空。DSH 的 Web 默认要令牌；如果这台 DSH 已经配置为免令牌访问，可以留空。
- 令牌在 DSH 启动日志里：找 `http://.../?token=`，复制 `token=` 后面那串字符。
- 连接局域网里的 DSH 时，DSH 必须监听在局域网地址上，Windows 防火墙要放行该端口；只绑 `127.0.0.1` 的 DSH 从别的机器连不上。

测试连接可以在设置里点「测试连接」，它会真的读一次会话列表，不会改配置。

## 交互

- 按住宠物、气泡或状态胶囊拖动，位置会记住；支持多显示器，拖过副屏不会跳位。
- 左键点宠物或下方状态胶囊，打开/关闭会话面板。
- 面板里点会话，用默认浏览器打开 DSH。
- 右键宠物或托盘图标：打开面板、立即刷新、置顶开关、隐藏、退出。
- 隐藏后从托盘图标恢复；托盘菜单里退出。
- 鼠标靠近宠物才接收点击，其余透明区域点击穿透。
- 设置里可以关闭「始终显示在其他窗口上层」。

## 数据与安全

- 只向设置里填写的 DSH 地址发请求，不经过第三方。
- 调试日志写在 `%APPDATA%\DSH 桌面宠物\pet.log`，超过 1 MB 时轮转为 `pet.log.1`。内容包括版本与系统信息、显示器列表、拖动的逐帧坐标、窗口位置修正、连接错误和界面异常，**不含访问令牌**。设置页的「日志」按钮，或托盘/右键菜单的「打开日志目录」，可以直接打开这个文件夹；反馈拖动、多显示器问题时把它发给开发者即可。
- 访问令牌保存在 `%APPDATA%\DSH 桌面宠物\settings.json`，明文存储，仅当前 Windows 用户可读。令牌等同于 DSH 的登录权限，不要把该文件发给别人。
- 不需要令牌时建议留空。

## 开发

```bash
npm install
npm start
npm test              # 三态聚合的单元测试
npm run test:client   # 需要 DSH_TOKEN 和正在运行的 DSH
npm run test:ui       # 需要先 npx playwright install chromium
npm run test:electron # 需要图形界面；再配 DSH_TOKEN 可连真实 DSH
npm run test:drag     # 需要图形界面；校验拖动与窗口回收
npm run build:win     # 全量包 + 更新包
npm run build:app     # 只打更新包（不重新下载/解压 Electron 运行时）
npm run build:full    # 只打全量包
```

构建脚本会从 npmmirror（失败时回退 GitHub）下载 Electron 33.4.11 的 Windows 运行时，把 `src/` 和 `assets/` 打进 `resources/app`，产出免安装 zip。全量包约 110 MB；更新包只含 `DSH-Pet/resources/app`，通常几十 KB。构建依赖 `python3` 的 `zipfile`，不需要 wine。

目录：

- `src/main.js`：窗口、托盘、置顶/拖动/点击穿透、轮询与设置持久化。
- `src/log.js`：批量追加的调试日志（异步落盘、1 MB 轮转）。
- `src/dsh-client.js`：DSH HTTP API 客户端，令牌换 cookie，`session/list` 和 `session/state`。
- `src/aggregate.js`：三态聚合，过滤空白会话与内部子会话。
- `src/renderer/`：宠物界面。
- `demo/pet-demo.html`：最早的可点击交互演示，保留作设计参考。

## 已知边界

- 未做代码签名，Windows SmartScreen 可能提示"未知发布者"，选"仍要运行"。
- 只支持 x64 Windows；没有做开机自启。
- 托盘图标和窗口都是本地资源，不联网更新。
- 调试日志会持续写入；如果不想保留，退出宠物后删掉 `%APPDATA%\DSH 桌面宠物\pet.log*` 即可，下次启动会重新创建。

## 许可证

MIT，见 [LICENSE](LICENSE)。
