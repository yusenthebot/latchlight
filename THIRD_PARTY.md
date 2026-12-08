# Credits and licenses / 素材与许可

Latchlight’s source code and original game art use the repository’s MIT license. The guide cart, charging dock, dormitory layout and game-specific animations are original work. The game also ships models, scans, sound recordings and fonts under the licenses below. Some original surface artwork was prepared using OpenAI ImageGen. [Project license](LICENSE)

《夜班宿舍》的代码、巡灯车、停靠位、宿舍布局及原创动作采用项目的 MIT 许可。下列第三方模型、环境扫描、录音和字体各自保留原许可。部分原创表面贴图使用 OpenAI ImageGen 辅助制作。[项目许可](LICENSE)

The in-game credits identify source works, creators and edits in both languages. The file register maps the distributed media and font notices to their sources and SHA-256 digests. 实机署名页可切换中英文，文件清单记录了 游戏素材及字体许可文件的出处与校验值。[In-game credits / 游戏内署名](assets/credits.html) · [File register / 文件清单](assets/asset-register.json)

## Characters and animation / 角色与动作

The following works are licensed under Creative Commons Attribution 4.0 International. Credit these artists when sharing the models or gameplay footage that features their work. 以下作品采用知识共享署名 4.0 国际许可。再发布模型或包含它们的实机影像时，请保留下列署名，可随作品附上此页链接。[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

| Shipped asset / 游戏素材 | Source and author / 原作与作者 | Changes for the game / 游戏改作 |
| --- | --- | --- |
| Rifle viewmodel / 步枪持械模型 | [FPS AK-74m animations — Cransh](https://sketchfab.com/3d-models/fps-ak-74m-animations-94be8385c402474cacd39bc096c6ca14) · [AK74M Assault Rifle — creationwasteland](https://sketchfab.com/3d-models/ak74m-assault-rifle-8eea0d04d81b4476bb36bf7e6cfc389c) | Converted for glTF. The original rig and animation drive new project-authored hand, glove and sleeve meshes with graphite-colored leather. 保留原作骨架与动作，为本作重建手部、手套和袖口，并重新蒙皮。 |
| Pistol viewmodel / 手枪持械模型 | [FPS pistol animations — Cransh](https://sketchfab.com/3d-models/fps-pistol-animations-0d7a343dcb6f401197a73c91aee93f6d) · [Springfield Armory XD Mod.2 Sub-Compact — raimeiyonke](https://sketchfab.com/3d-models/springfield-armory-xd-mod2-sub-compact-7e635c86995b4d27b76bfe3bb45e4bc1) · [Original collection notice](assets/sidearm/license.txt) | Rebuilt gloves, sleeves and skinning for the original animation. 原动作驱动自制手套和衣袖，材质与步枪共用。 |
| Maintenance infected / 维修感染者 | [Zombie Soldier — Peter_D](https://sketchfab.com/3d-models/zombie-soldier-176e930e63d144cc8f615b8dd3a8c74f) | The body and rig drive the game’s original clips. The night porter uses the separate scan and eye materials credited below. 原版身体和骨架驱动本作的五组动作，门卫的脸部扫描与眼部素材另行署名。 |
| Mill infected / 磨工感染者 | [Zombie — pxltiger](https://sketchfab.com/3d-models/zombie-73ef58af341e46afba1da53366ed79cf) | Five new gameplay clips, edited skin and hands, fitted workwear and goggles. The creator asks that the model not be resold as a competing asset pack. 新制五组动作、脸部与手部贴图、贴身工装和护目镜；原作者请勿将模型作为同类素材包转售。 |

The night porter’s head adapts *Infinite 3D Head Scan* by **Lee Perry-Smith / Infinite-Realities**, converted by Morgan McGuire and Guedis Cardenas, with textures packaged by Keijiro Takahashi. Latchlight reshaped and reduced the scan, fitted it to the animated body, and built eyesockets, lids, a jaw, teeth and a collar. The scan is CC BY 3.0. The eye material derives from MakeHuman’s CC0 *Brown* by Data Collection AB, Joel Palmius and Jonas Hauquier. The fire-door resident has an alternate sculpt, teeth and two articulated eyes. Its skin incorporates patches of Peter_D’s CC BY 4.0 face remapped onto the scan. 门卫面部采用独立署名的扫描头。防火门感染者的皮肤结合扫描肤色与重新映射的 Peter_D 脸部细节，牙齿、眼睑和两只眼球都可随表演活动。[Head and original notice](https://github.com/mrdoob/three.js/tree/r187/examples/models/gltf/LeePerrySmith) · [Texture conversion credits](https://github.com/keijiro/InfiniteScan) · [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) · [MakeHuman eye data](https://github.com/makehumancommunity/makehuman/tree/master/makehuman/data/eyes)

The earlier solo custodian model combines Peter_D’s CC BY 4.0 rig and clips, the CC BY 3.0 Infinite-Realities head scan, and Poly Haven’s CC0 Rough Linen weave. Latchlight rebuilt the garments, hands, boots, hair and lanyard in Blender and generated the iris and sclera textures. 早期单人模式值班员模型采用上述角色骨架、动作及头像扫描，并使用 Poly Haven 亚麻织纹。服装、手部、靴子、头发、工牌及眼部贴图由项目在 Blender 中制作。[Rough Linen](https://polyhaven.com/a/rough_linen) · [Blender source](tools/blender/build_infected_hero.py)

The Round 3 hero infected characters (earlier versions of both hero GLBs) were authored headlessly in Blender 5.2 from [MPFB2 v2.0.18](https://extensions.blender.org/add-ons/mpfb/) and MakeHuman CC0 community packs (`makehuman_system_assets`, `skins02` by `jartur69` and `onlytheghosts`, `shoes01` by `toigo`, `eyebrows01`), layered with Poly Haven CC0 fabric and leather surfaces ([Denim Fabric 04](https://polyhaven.com/a/denim_fabric_04), [Cotton Jersey](https://polyhaven.com/a/cotton_jersey), [Brown Leather](https://polyhaven.com/a/brown_leather)). Locomotion, idle, scan, lunge, stumble, and floor-rise clips use real human optical motion capture data obtained from the [Carnegie Mellon University Graphics Lab Motion Capture Database](http://mocap.cs.cmu.edu/) (funded by NSF EIA-0196217; MotionBuilder BVH conversion via `una-dinosauria/cmu-mocap`, free for all commercial and non-commercial uses). Hit-reaction and collapse-death clips are retargeted from the CC0 [Quaternius Universal Animation Library](https://quaternius.com/packs/universalanimationlibrary.html). 第三轮两名高精度感染者主角（两份 GLB 的早期版本）基于 MPFB2 v2.0.18 与 MakeHuman CC0 实拍皮肤和服装资产包，叠加 Poly Haven CC0 织物与皮革贴图，并采用卡内基梅隆大学图形实验室（CMU Graphics Lab）光学动捕数据与 Quaternius CC0 通用动作库重定向制作。[Blender source](tools/blender/build_r3_heroes.py) · [Mocap retargeter](tools/blender/mocap_retarget.py) · [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)

The Milestone M2 Hero #1 downstairs infected custodian (`assets/infected/hero_downstairs.glb`) is built headlessly in Blender 5.2 LTS from the **Ten24 Official Sample Scan** by **Ten24 / 3DScanStore** ([Ten24 Sample Scan](https://ten24.info/sample-scan/)). Ten24's verbatim license notice: *"Feel free to use this scan as you wish for both commercial and personal projects. All we ask is that you provide us with a credit wherever it's used."* Latchlight adapted Ten24's SubD Level 2 quad photogrammetry mesh, 8K colour map, and SubD-6-to-SubD-2 8K tangent-space normal map with gaunt anatomical sculpting, separate 3D glossy wet corneal eyeballs, a physically opened recessed oral cavity with sculpted stained upper and lower teeth, non-destructive 4K horror PBR compositing, 16 vertex-level FACS facial morph targets, a fitted 31-bone `cmu_mb` rig, and 10 optical motion-capture clips retargeted from the [CMU Graphics Lab Motion Capture Database](http://mocap.cs.cmu.edu/) and the CC0 [Quaternius Universal Animation Library](https://quaternius.com/packs/universalanimationlibrary.html). M2 里程碑一号主角楼下感染者值班员（`hero_downstairs.glb`）基于 Ten24 官方商业许可影棚摄影测量扫描制作，保留真实面部毛孔、胡茬与织物法线，结合无损 4K 恐怖 PBR 材质、独立湿润角膜眼球、开口口腔与上下齿列、16 个 FACS 面部形变目标、31 骨 `cmu_mb` 骨架及 10 段光学动捕动画。[Ten24 Sample Scan](https://ten24.info/sample-scan/) · [Blender source](tools/blender/build_hero1_ten24.py) · [Mocap retargeter](tools/blender/mocap_retarget.py)

The Milestone M2 Hero #2 upstairs infected staffer (`assets/infected/hero_upstairs.glb`) replaces MakeHuman with a Path-C commercial hybrid built headlessly in Blender 5.2 LTS: the neck-down body, shredded hospital smock, muddy torn trousers, boots, and 10 splayed fingers come from a native Apple Silicon MLX 1024^3 O-Voxel mesh generated by [Microsoft TRELLIS.2-4B](https://github.com/microsoft/TRELLIS.2) (MIT license) via [trellis2-mlx](https://github.com/gtrg55/trellis2-mlx) (MIT license), seamlessly grafted with an animation-ready SubD Level 2 quad head and neck from the **Ten24 Official Sample Scan** by **Ten24 / 3DScanStore** ([Ten24 Sample Scan](https://ten24.info/sample-scan/) - *"Feel free to use this scan as you wish for both commercial and personal projects. All we ask is that you provide us with a credit wherever it's used."*). The grafted Ten24 head is resculpted into a distinct gaunt middle-aged female technician with beard-healed 2K photogrammetry skin PBR maps, separate glossy wet corneal eyes, a traced 20-edge lip seam and dark wet oral cavity with sculpted stained dental arches, 3-layer alpha-mapped matted shoulder-length hair cards, 16 exact FACS morph targets, a 31-bone `cmu_mb` rig, and 10 retargeted CMU Graphics Lab optical motion capture and Quaternius CC0 clips. M2 里程碑楼上感染者主角（`assets/infected/hero_upstairs.glb`）采用商业混合管线在 Blender 5.2 LTS 中无头制作：颈下躯体、破损护工罩衫、长裤、靴子与十指基于微软 MIT 许可的 TRELLIS.2-4B（经 Apple Silicon `trellis2-mlx` 1024^3 O-Voxel 推理）烘焙重拓扑，头部与颈部嫁接 Ten24 官方商业许可影棚摄影测量 SubD-2 扫描并重塑为清瘦中年女性面孔，配合去胡茬 2K 真实毛孔皮肤贴图、湿润角膜眼球、20 边精准唇缝口腔与染渍齿列、三层透明通道散乱长发发片、16 组 FACS 形态键及 31 骨 `cmu_mb` 光学动捕重定向制作。[TRELLIS.2-4B (MIT)](https://huggingface.co/microsoft/TRELLIS.2-4B) · [trellis2-mlx (MIT)](https://github.com/gtrg55/trellis2-mlx) · [Ten24 Sample Scan](https://ten24.info/sample-scan/) · [Blender source](tools/blender/build_hero2_trellis2.py) · [Mocap retargeter](tools/blender/mocap_retarget.py)

The reconstructed breaker panel, caged bulkhead lamp, corridor trim, steel fire door and utility cart are original Latchlight assets with baked wear maps. 重建的配电盘、防护舱灯、走廊饰件、钢制防火门与工具车均为原创资产，磨损贴图在 Blender 中烘焙。[Blender source](tools/blender/build_all.py) · [File register](assets/asset-register.json)

The Milestone M1 Night Quarters static architectural shell (`assets/level/night-quarters-arch.glb`), hero props (`Hero_DutyRadio`, `Hero_CRTMonitor`, `Hero_Noticeboard`, `Hero_BreakerCabinet`), and dual-state 2K Cycles Metal GPU baked GI lightmaps (`assets/level/lightmap-poweroff.webp`, `assets/level/lightmap-poweron.webp`, `assets/level/lightmap-meta.json`) are authored headlessly in Blender 5.2 by Latchlight contributors, compositing existing repository CC0 Poly Haven surface detail scans ([Plastered Wall 03](https://polyhaven.com/a/plastered_wall_03), [Damaged Plaster](https://polyhaven.com/a/damaged_plaster), [Concrete Floor Worn 02](https://polyhaven.com/a/concrete_floor_worn_02), [Rusty Metal 02](https://polyhaven.com/a/rusty_metal_02)). M1 里程碑夜班宿舍静态建筑壳体、核心道具与双态 Cycles 全局光照贴图在 Blender 5.2 中无头生成并融合既有 Poly Haven CC0 表面扫描。[Blender source](tools/blender/build_m1_architecture.py) · [File register](assets/asset-register.json)

The first-person sleeves, reinforced glove panels and painted-metal wear use three CC0 surface sets by Greg Zaal, Rico Cilliers and Rob Tuytel. Original garment stitching, inventory markings and fitted mesh edits are embedded with the licensed animation rigs. 第一人称袖料、手套补强层和道具磨损使用三组 CC0 表面，服装的走线、编号和网格适配为本作制作。[Denim Fabric 06](https://polyhaven.com/a/denim_fabric_06) · [Fabric Leather 02](https://polyhaven.com/a/fabric_leather_02) · [Blue Metal Plate](https://polyhaven.com/a/blue_metal_plate)

## Scans, recordings and effects / 扫描、录音与特效

- Poly Haven supplies the scanned room surfaces, furniture, HDR environment, generator, junction boxes and workshop props. The file register credits each photographer or artist separately. 室内表面、家具、环境光、发电机和维修道具采用 Poly Haven 的 CC0 扫描，逐件创作者见文件清单。[Poly Haven’s CC0 dedication](https://polyhaven.com/license) · [File register](assets/asset-register.json)
- The East Wing adds eight adapted Poly Haven props. Garreth Dean made the folding wheelchair, Savva Zakharov the trolley, Ulan Cabanilla the medical box, L the boots, James Ray Cock the electrical cabinet, Luca B the iron bed, Kirill Sannikov the wooden bench and Adrian C the telephone clock. The peeling plaster is by Dimitrios Savva and Amal Kumar. The linen is by colormass and Rico Cilliers. 东翼物件按原通道和拾取点适配，包含重做的英文表盘、床单和门口断凳。[Individual artist and source links](assets/asset-register.json) · [Poly Haven CC0](https://polyhaven.com/license)
- The Free Firearm Sound Library by **Ben Jaszczak, Brian Nelson, Kevin Heras and Matthew Nanney** supplies the individual recorded reports. **Nox_Sound, Fission9 and Quistard** recorded the room and stair responses. Latchlight trimmed individual sounds, reworked the impulse responses and mixes them by room. 枪声按单发剪辑，室内和楼梯回响由实测响应加工而成。[Free Firearm Sound Library](https://opengameart.org/content/the-free-firearm-sound-library) · [Nox_Sound](https://freesound.org/people/Nox_Sound/sounds/585743/) · [Fission9](https://freesound.org/people/Fission9/sounds/465296/) · [Quistard](https://freesound.org/people/Quistard/sounds/174084/)
- Kenney, Darsycho, Till Behrend / TinyWorlds, Fantozzi, Kastenfrosch, Fission9, loganzsound, DrNI, epichero, skysonglark, npeng, TBMcQueen, ericnorcross81 and GryffDavid contributed CC0 impact, voice, footstep, mechanical and fabric recordings. The in-game index links the original recordings and describes the edits. 碰撞、感染者人声、脚步、机械与布料拟音均可在游戏内署名页按作者和作品追溯。[Audio source index](assets/asset-register.json) · [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)
- Kenney’s transparent particle sprites and Thomas Iché / Unity Labs Paris’s DiscSmoke01 and WispySmoke01 sequences are CC0. The smoke was resampled for animated, lit flipbooks. Liquid impact frames were rendered from original particle simulations. 粒子精灵与两组烟流序列使用 CC0 素材；溅液动画来自本作原创粒子模拟。[Particle Pack — Kenney](https://kenney.nl/assets/particle-pack) · [VFX image sequences — Unity](https://unity.com/blog/engine-platform/free-vfx-image-sequences-flipbooks)

The porter’s scarf and work clothes use Rob Tuytel’s CC0 Denim Fabric and Denim Fabric 02. 工装与围领保留两组实拍织物在擦痕和缝线处的细节。[Denim Fabric](https://polyhaven.com/a/denim_fabric) · [Denim Fabric 02](https://polyhaven.com/a/denmin_fabric_02)

The evacuation plan and inspection-lamp note use ambientCG’s *Paper 001*, combined with original English artwork. This CC0 material is listed by its creator as an approximation. 英文疏散图及巡检交班条采用 ambientCG 的 Paper 001 纸张材质，结合项目原创排字和痕迹。[Paper 001](https://ambientcg.com/view?id=Paper001) · [ambientCG license](https://docs.ambientcg.com/license/)

## Night Quarters field recordings / 夜班宿舍实录拟音

These edits use Freesound high-quality previews released under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). The two impulse responses retain their measured early reflections. 游戏内拟音由实录编辑制作，两段空间脉冲响应保留实测早期反射。

- `puddle-a.wav`, `puddle-b.wav` · patchytherat / Freesound. [Puddle footsteps](https://freesound.org/people/patchytherat/sounds/531566/)
- `metal-step-a.wav`, `metal-step-b.wav`, `metal-step-c.wav` · IENBA / Freesound. [Footsteps on Metal](https://freesound.org/people/IENBA/sounds/698697/)
- `glass-crunch.wav` · Soup_UnderScore / Freesound. [Heavy Boots Crushing Glass on Tiled Floor SFX](https://freesound.org/people/Soup_UnderScore/sounds/708023/)
- `door-latch.wav` · timonunderwater / Freesound. [School Door With Metal Latch Inside](https://freesound.org/people/timonunderwater/sounds/532788/)
- `door-rattle.wav` · kyles / Freesound. [Door Wood Metal Latch Grab Unlock Rattle](https://freesound.org/people/kyles/sounds/452603/)
- `door-creak.wav` · LampEight / Freesound. [Door Close Heavy Metal Glass Slow Creak Seal Theatre](https://freesound.org/people/LampEight/sounds/402459/)
- `door-slam.wav` · kyles / Freesound. [Door Metal Big Heavy Close Kinda Slam Thud Echo Offmic](https://freesound.org/people/kyles/sounds/406197/)
- `cloth-a.wav`, `cloth-b.wav` · zazz.sound.design / Freesound. [Cloth Rustle 2](https://freesound.org/people/zazz.sound.design/sounds/435290/)
- `cloth-c.wav` · zazz.sound.design / Freesound. [Cloth Rustle 1](https://freesound.org/people/zazz.sound.design/sounds/435291/)
- `breath-calm.wav` · ShaneF91 / Freesound. [Heavy Breathing 1](https://freesound.org/people/ShaneF91/sounds/386573/)
- `breath-panic.wav` · perspektywa_tn / Freesound. [Heavy Breathing Female](https://freesound.org/people/perspektywa_tn/sounds/844097/)
- `ballast-starter.wav` · EverydaySounds / Freesound. [Faulty Fluorescent Light Starter & Hum](https://freesound.org/people/EverydaySounds/sounds/125064/)
- `ballast-hum.wav` · kyles / Freesound. [Neon Tube Fluorescent Light Hum CU2](https://freesound.org/people/kyles/sounds/454098/)
- `ceiling-thud.wav` · Osvoldon / Freesound. [Big Structure Collision Heard From Inside](https://freesound.org/people/Osvoldon/sounds/653294/)
- `metal-drag.wav` · kyles / Freesound. [Crowbar Metal Drag on Concrete Scrape](https://freesound.org/people/kyles/sounds/452587/)
- `cart-roll.wav` · AcousticEel / Freesound. [Rolling Metal Cart/Table](https://freesound.org/people/AcousticEel/sounds/877756/)
- `cart-squeak.wav` · reconsider59 / Freesound. [Noisy Rolling Metal Cart on Rubber Wheels](https://freesound.org/people/reconsider59/sounds/397994/)
- `cardboard-drop.wav` · VSokorelos / Freesound. [Cardboard Box Drop](https://freesound.org/people/VSokorelos/sounds/346169/)
- `corridor-ir.wav` · LewisEmmott5 / Freesound. [Small Corridor IR](https://freesound.org/people/LewisEmmott5/sounds/732030/)
- `stair-ir.wav` · djericmark / Freesound. [GARAGE 0.78s CORRIDOR-STAIRS IR REVERB](https://freesound.org/people/djericmark/sounds/732132/)

### M2 boot and combat recordings / M2 靴步与战斗拟音

All edits below use CC0 1.0 source recordings. The file register links each HQ preview and records the exact SHA-256 of each shipped WAV. 下列素材均由 CC0 1.0 实录剪辑，文件清单逐项记录原始预览与交付 WAV 的 SHA-256。

- `boot-drive-a.wav`, `boot-drive-b.wav`, `boot-drive-c.wav` · amsaenz03 / Freesound. [Boots Heavy Steps Concrete Jogging and Stops_PSE_FTS_kbvAd](https://freesound.org/people/amsaenz03/sounds/788231/)
- `boot-tile-a.wav`, `boot-tile-b.wav`, `boot-tile-c.wav`, `boot-tile-d.wav`, `boot-tile-e.wav` · jtnewlin13 / Freesound. [Footsteps on Tile](https://freesound.org/people/jtnewlin13/sounds/349865/)
- `boot-concrete-a.wav`, `boot-concrete-b.wav`, `boot-concrete-c.wav`, `boot-concrete-d.wav` · SoftDistortionFX / Freesound. [Concrete Footsteps](https://freesound.org/people/SoftDistortionFX/sounds/465299/)
- `boot-concrete-e.wav` · jtnewlin13 / Freesound. [Footsteps on Tile (smooth concrete alternate)](https://freesound.org/people/jtnewlin13/sounds/349865/)
- `boot-wet-a.wav`, `boot-wet-b.wav`, `boot-wet-c.wav`, `boot-wet-d.wav` · ChristopherJngs / Freesound. [Splashing Footsteps Shallow Water](https://freesound.org/people/ChristopherJngs/sounds/861369/)
- `boot-wet-e.wav` · launemax / Freesound. [footsteps in a water puddle](https://freesound.org/people/launemax/sounds/249911/)
- `boot-metal-a.wav`, `boot-metal-b.wav`, `boot-metal-c.wav`, `boot-metal-d.wav`, `boot-metal-e.wav` · IENBA / Freesound. [Footsteps on Metal (stair contacts)](https://freesound.org/people/IENBA/sounds/698697/)
- `boot-wood-a.wav`, `boot-wood-b.wav`, `boot-wood-c.wav` · Fission9 / Freesound. [Hiking Boot Footsteps on Wooden Planks](https://freesound.org/people/Fission9/sounds/521589/)
- `boot-wood-d.wav`, `boot-wood-e.wav` · taure / Freesound. [Walking_Wood.mp3](https://freesound.org/people/taure/sounds/362777/)
- `boot-debris-a.wav` · BlondPanda / Freesound. [Glass Shards Crunching 10](https://freesound.org/people/BlondPanda/sounds/778603/)
- `boot-debris-b.wav` · BlondPanda / Freesound. [Glass_Shards_Crunching_08](https://freesound.org/people/BlondPanda/sounds/778601/)
- `boot-debris-c.wav` · BlondPanda / Freesound. [Glass_Shards_Crunching_07](https://freesound.org/people/BlondPanda/sounds/778600/)
- `boot-debris-d.wav`, `glass-settle.wav` · BlondPanda / Freesound. [Glass_Shards_Crunching_05](https://freesound.org/people/BlondPanda/sounds/778598/)
- `boot-debris-e.wav` · Soup_UnderScore / Freesound. [Heavy Boots Crushing Glass on Tiled Floor SFX](https://freesound.org/people/Soup_UnderScore/sounds/708023/)
- `stone-hit-a.wav` · dslrguide / Freesound. [Concrete Hit](https://freesound.org/people/dslrguide/sounds/321477/)
- `stone-hit-b.wav` · dslrguide / Freesound. [Concrete Hit 2](https://freesound.org/people/dslrguide/sounds/321478/)
- `stone-grit.wav` · loganzsound / Freesound. [Concrete Breaks Several Denoised](https://freesound.org/people/loganzsound/sounds/843339/)
- `steel-hit-a.wav` · Stereo Surgeon / Freesound. [Metal Sheet Hit](https://freesound.org/people/Stereo%20Surgeon/sounds/262516/)
- `steel-hit-b.wav` · Mihacappy / Freesound. [metcollide1.wav](https://freesound.org/people/Mihacappy/sounds/825197/)
- `steel-ring.wav` · Mihacappy / Freesound. [ting2.wav](https://freesound.org/people/Mihacappy/sounds/828150/)
- `wood-split-a.wav`, `wood-split-b.wav` · loganzsound / Freesound. [wood_tear](https://freesound.org/people/loganzsound/sounds/774268/)
- `pane-break.wav` · loganzsound / Freesound. [Glass break hammer](https://freesound.org/people/loganzsound/sounds/784151/)
- `flesh-slap-a.wav` · magnuswaker / Freesound. [Meat Slap 2](https://freesound.org/people/magnuswaker/sounds/540076/)
- `flesh-slap-b.wav`, `flesh-wet-a.wav`, `flesh-wet-b.wav` · Eneasz / Freesound. [wet slop plop.wav](https://freesound.org/people/Eneasz/sounds/194456/)
- `flesh-tear.wav` · ValentinPetiteau / Freesound. [Clothes - fabric - tear - rip - bedsheet - close.wav](https://freesound.org/people/ValentinPetiteau/sounds/627626/)
- `bone-a.wav`, `bone-b.wav` · breadparticles / Freesound. [celery crunching](https://freesound.org/people/breadparticles/sounds/584395/)
- `body-drop-a.wav`, `body-drop-b.wav` · Vrymaa / Freesound. [Body - Fall, heavy dangerous](https://freesound.org/people/Vrymaa/sounds/734629/)
- `breaker-throw-a.wav`, `breaker-throw-b.wav` · kyles / Freesound. [switch breaker flip on off click close various.wav](https://freesound.org/people/kyles/sounds/629932/)
- `brass-floor-a.wav`, `brass-floor-b.wav`, `brass-floor-c.wav`, `brass-floor-roll.wav` · Nox_Sound / Freesound. [Object_Bullet_Shell_Concrete.wav](https://freesound.org/people/Nox_Sound/sounds/490309/)
- `rifle-action-a.wav`, `rifle-action-b.wav` · fennelliott / Freesound. [gun bolt.wav](https://freesound.org/people/fennelliott/sounds/347360/)
- `pistol-action-a.wav`, `pistol-action-b.wav` · Stoniac / Freesound. [Glock17_Slide](https://freesound.org/people/Stoniac/sounds/842731/)
- `window-rain.wav` · cinnxi / Freesound. [Heavy Rain Indoors - Window closed](https://freesound.org/people/cinnxi/sounds/854720/)

## Fonts / 字体

Barlow Semi Condensed Semibold by Jeremy Tribby and the Barlow Project Authors is distributed unchanged under SIL OFL 1.1. It appears in the interface and on original facility signs. 界面及设施标牌采用 Jeremy Tribby 与 Barlow 项目作者的原版字体，随游戏附上完整许可。[Font and authors](https://github.com/google/fonts/tree/main/ofl/barlowsemicondensed) · [SIL Open Font License](assets/type/OFL.txt)

## Runtime libraries / 运行时库

Three.js and ws are installed from npm under their respective MIT licenses. The macOS archive bundles an unmodified Node.js runtime and its complete license notice in the application’s Resources directory. Three.js 与 ws 由 npm 安装，各自采用 MIT 许可。macOS 试玩包在应用资源目录中附带原版 Node.js 和完整许可。[Three.js license](https://github.com/mrdoob/three.js/blob/dev/LICENSE) · [ws license](https://github.com/websockets/ws/blob/master/LICENSE)

The `three-mesh-bvh` npm package accelerates collision queries and ships with its MIT license. 碰撞查询使用 `three-mesh-bvh` 加速，随包附带 MIT 许可。[Bundled three-mesh-bvh license](node_modules/three-mesh-bvh/LICENSE)

Rapier 3D by Dimforge is distributed as the `@dimforge/rapier3d-compat` npm package under Apache-2.0. The macOS archive includes the package and its license. [Bundled Rapier license](node_modules/@dimforge/rapier3d-compat/LICENSE)

## Gameplay media / 实机影像

The single-take trailer pairs the recorded game audio with an excerpt of *Ambient Horror Track 01* by Cleyton Kauffman, released under CC0 1.0. The original stereo track contains the footsteps, four discharges, residents and fire door recorded in that take. 一镜到底宣传片选用了 Cleyton Kauffman 的 CC0 1.0 曲目《Ambient Horror Track 01》。现场立体声收录了这次游玩中的脚步、四次击发、感染者和防火门。[Music and composer credit / 曲目与作者](https://opengameart.org/content/ambient-horror-track-01) · [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)

The README image and trailer contain rendered gameplay. The character and first-person credits above apply to the corresponding shots. When sharing the trailer, include a link to this credits page alongside the video. README 主图和宣传片均含实机画面。分享视频时，可在发布文字中附上本页，保留镜头里角色及持械动作的署名。[Public credits permalink](https://github.com/yusenthebot/latchlight/blob/main/THIRD_PARTY.md)
