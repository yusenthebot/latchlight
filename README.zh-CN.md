[![Latchlight 夜班宿舍。一名戴安全帽的感染者从防火门后扑进肩灯的光束。](docs/media/latchlight.jpg)](https://github.com/yusenthebot/latchlight/releases/download/v0.2.0/Latchlight-One-Take.mp4)

# Latchlight · 夜班宿舍

[English](README.md) · **简体中文** · [观看 30 秒实机一镜到底](https://github.com/yusenthebot/latchlight/releases/download/v0.2.0/Latchlight-One-Take.mp4)

Latchlight 是一款用 Three.js 和 WebGPU 制作的开源随身摄像机视角生存恐怖游戏。单人关卡《夜班宿舍》里，能呼叫接应的电台在楼上。穿过休息室，拉开防火门，上楼守住电台直到发报完成。走到楼梯转角时要留意左手边，肩灯还照着台阶，感染者可能已经伸手过来。

## 本机试玩

**[下载 macOS 试玩包](https://github.com/yusenthebot/latchlight/releases/download/v0.2.0/Latchlight-macOS.zip)**。解压整个文件夹，双击 **Play.command** 进入单人宿舍。旁边的 **Latchlight LAN.app** 可以创建双人房间。试玩包自带 Intel 和 Apple Silicon 通用运行环境，房主应用使用本地签名，未经 Apple 公证。

安装 **Node.js 22.13 或更新版本**，使用支持 WebGPU 或 WebGL 2 的桌面浏览器。进入游戏时开启声音。

```sh
git clone https://github.com/yusenthebot/latchlight.git
cd latchlight
npm ci
npm start
```

打开[中文版](http://localhost:43187/?solo=1&lang=zh)或[英文版](http://localhost:43187/?solo=1&lang=en)。模型、贴图和录音都从本机读取。菜单中可以切换语言和画质。

## 宿舍东翼

进门先翻过损坏的木长凳。壁挂钟下面放着一双沾泥的胶靴，休息室里留有轮椅，靠窗的推车上还搁着急救箱。楼上是铁床和没来得及整理的床单。切换中文或英文界面时，物件上的手写记录、房号和设备铭牌都保持英文。

[查看同机位实机对照](docs/media/art-comparison.jpg) · [素材挑选记录](docs/art-notes.md) · [作者与许可](THIRD_PARTY.md)

## 宿舍里有什么

- **开火后听余响。** 每次击发只触发一条单发录音。休息室和楼梯间的回响不同，弹壳落上瓷砖、再次弹起落下，各有各的声响。
- **交火会留下痕迹。** 窗玻璃可以逐块打落，吊灯中弹会闪灭。枪烟停留在开枪的位置，肩灯扫过时能照出来，贴墙时会向上散开。
- **留意感染者的重心。** 伤口跟着身体动作移动。感染者受伤后会踉跄，也可能重新站稳，再次扑近。真正撞到玩家时，镜头会跟着身体偏移。

| 动作 | 操作 |
| --- | --- |
| 移动、疾跑、蹲下、跳跃 | WASD、Shift、C、空格 |
| 转动视角、瞄准 | 移动鼠标、按住右键 |
| 开火、换弹 | 左键或 F、R |
| 手枪、步枪、切换步枪射击模式 | 1、2、B |
| 肩灯、地图 | L、M |
| 交互、发报 | E，在电台旁按住 E |
| 暂停 | Esc 或 P |

## 两台电脑联机

房主运行 `npm run lan`。同一局域网的两台电脑打开终端显示的网络地址，在大厅选择「双人合作战役」或「双人对战」。第二位玩家直接从房主电脑载入游戏。

## 修改游戏

`npm test` 会运行玩法、素材、渲染逻辑和房间服务检查。另有一项真实浏览器通关检查，可在安装 Google Chrome 后运行 `npm run test:solo`。

| 想改什么 | 从哪里开始 |
| --- | --- |
| 移动、交互、镜头 | [单人游戏循环](src/game.js) |
| 两层宿舍的布局、感染者埋伏和追逐 | [地图结构](src/solo-layout.js) · [遭遇逻辑](src/encounter.js) |
| 枪声、室内反射与混音 | [混音](src/solo-field.js) · [房间声学](src/house-shot-space.js) |
| 枪烟、命中表现与跟随动作的伤口 | [枪烟](src/quarters-discharge.js) · [命中特效](src/solo-wound-fx.js) · [角色表面](src/resident-damage-art.js) |

## 许可与署名

项目原创代码采用 [MIT 许可证](LICENSE)。模型、动作、录音、纹理和字体的作者、来源及各自的许可见[素材署名](THIRD_PARTY.md)。主图和宣传片均取自游戏实机。
