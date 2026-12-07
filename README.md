[![Latchlight. A porter in a hard hat lunges through a fire door into the shoulder light.](docs/media/latchlight.jpg)](https://github.com/yusenthebot/latchlight/releases/download/v0.2.0/Latchlight-One-Take.mp4)

# Latchlight

**English** · [简体中文](README.zh-CN.md) · [Watch the 30-second single-take trailer](https://github.com/yusenthebot/latchlight/releases/download/v0.2.0/Latchlight-One-Take.mp4)

Latchlight is an open-source, first-person survival horror game built with Three.js and WebGPU. In the single-player episode *Night Quarters*, the only working radio is upstairs. Cross the common room, unbolt the fire door and hold the radio long enough to call for extraction. A resident can come around the stairwell corner while your shoulder light is still pointed up the steps.

## Play locally

**[Download the macOS demo](https://github.com/yusenthebot/latchlight/releases/download/v0.2.0/Latchlight-macOS.zip)**. Extract the folder and open **Play.command** for the single-player episode. **Latchlight LAN.app** in the same folder hosts a two-player room. The download includes its own universal Node runtime. The host app is locally signed and has no Apple notarization.

Install Node.js **22.13 or later**. Use a desktop browser with WebGPU or WebGL 2 and enable audio when you enter.

```sh
git clone https://github.com/yusenthebot/latchlight.git
cd latchlight
npm ci
npm start
```

Open [Night Quarters in English](http://localhost:43187/?solo=1&lang=en) or [play in Chinese](http://localhost:43187/?solo=1&lang=zh). The game serves its models, textures and recordings locally. You can switch languages or adjust render quality from the menu.

## The East Wing

A broken bench blocks the night entrance. By the telephone clock, muddy boots point into a common room that has been turned into a treatment station. A folded wheelchair, a wheeled dressing trolley and made-up iron cots lead into the upper quarters. The same English signs, handwritten records and equipment plates appear in both interface languages.

[Compare the in-engine artwork](docs/media/art-comparison.jpg) · [How the assets were chosen](docs/art-notes.md) · [Artist credits](THIRD_PARTY.md)

## Inside the quarters

- **Listen after the shot.** Each trigger event picks a single recorded discharge. The return changes between the common room and the stairs. A casing rings when it hits tile and again on its next bounce.
- **The room remembers the fight.** A window can lose individual pieces of glass. A pendant can flicker out. Smoke hangs where you fired, catches the shoulder light and drifts up a nearby wall.
- **Watch the residents move.** Wounds stay on the animated surface. A wounded resident can stagger, regain balance and lunge again. The bodycam moves with the player when contact lands.

| Action | Input |
| --- | --- |
| Move, sprint, crouch, jump | WASD, Shift, C, Space |
| Look, aim | Mouse, hold right mouse |
| Fire, reload | Left mouse or F, R |
| Sidearm, rifle, select rifle fire mode | 1, 2, B |
| Shoulder light, map | L, M |
| Interact, transmit | E, hold E at the radio |
| Pause | Esc or P |

## Two computers on a LAN

On the host computer run `npm run lan`. Open the network address printed in its terminal on both computers, then choose **Co-op Campaign** or **Versus** in the lobby. The host also serves the game files to the second player.

## Work on the game

Run `npm test` for the gameplay, asset, rendering and room-server checks. The browser playthrough is a separate command, `npm run test:solo`, and uses a locally installed Google Chrome.

| If you want to change… | Start here |
| --- | --- |
| The player's movement, interactions and camera | [Single-player loop](src/game.js) |
| The two-storey layout and the residents' encounters | [Map geometry](src/solo-layout.js) · [Encounters](src/encounter.js) |
| Gun reports and room reflections | [Audio mix](src/solo-field.js) · [Room acoustics](src/house-shot-space.js) |
| Discharge smoke, contact effects and tracking wounds | [Smoke](src/quarters-discharge.js) · [Hit effects](src/solo-wound-fx.js) · [Character surfaces](src/resident-damage-art.js) |

## Reuse and credits

The original project code is released under the [MIT License](LICENSE). Models, animation, recordings, textures and fonts carry the licenses listed in [third-party credits](THIRD_PARTY.md). The cover and trailer use footage from the game.
