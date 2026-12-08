import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { once } from "node:events";
import { join, resolve } from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import { captureAudio, measureGameplayAudio, recordQuarters } from "./quarters-capture.mjs";
const film = process.env.LATCHLIGHT_HOUSE_FILM;
const profile = process.env.LATCHLIGHT_HOUSE_PROFILE;
const combatCapture = process.env.LATCHLIGHT_HOUSE_COMBAT_CAPTURE;
const visualCapture = process.env.LATCHLIGHT_HOUSE_SCREENSHOTS;
const tapeCapture = process.env.LATCHLIGHT_M1_SCREENSHOTS;
const actCapture = process.env.LATCHLIGHT_M4_SCREENSHOTS;
const zeroKill = process.env.LATCHLIGHT_M4_ZERO_KILL === "1";
const audioReport = process.env.LATCHLIGHT_M2_AUDIO_REPORT;
const m3Audit = process.env.LATCHLIGHT_M3_AUDIT === "1";
const climbBudget = process.env.LATCHLIGHT_M3_CLIMB_BUDGET === "1";
const combatPhaseProfile = climbBudget || process.env.LATCHLIGHT_M3_COMBAT_PHASES === "1";
const uncapped = process.env.LATCHLIGHT_UNCAPPED === "1";
if (tapeCapture) mkdirSync(tapeCapture, { recursive: true });
if (actCapture) mkdirSync(actCapture, { recursive: true });
const upperFrameLimit = Number(process.env.LATCHLIGHT_HOUSE_MAX_UPPER_FRAME_MS);
const language=process.env.LATCHLIGHT_HOUSE_LANG==="en" ? "en" : "zh";
const probe=createServer();
probe.listen(0,"127.0.0.1");await once(probe,"listening");
const port=probe.address().port;await new Promise(r=>probe.close(r));
const packageRoot=process.env.LATCHLIGHT_HOUSE_ROOT && resolve(process.env.LATCHLIGHT_HOUSE_ROOT);
const node=process.execPath;
const host=spawn(node,["tools/serve.mjs"],{cwd:packageRoot || process.cwd(),env:{...process.env,LATCHLIGHT_PORT:String(port)},stdio:"pipe"});
const exited=once(host,"exit");
const url="http://127.0.0.1:"+port;
let browser, renderFilm;
try {
  let reachable=false, startupLog="";
  host.stderr.on("data",chunk=>{startupLog+=chunk;});
  for(let i=0;i<160 && host.exitCode===null;i++){
    reachable=await fetch(url+"/health").then(r=>r.ok).catch(()=>false);
    if(reachable)break;
    await delay(100);
  }
  assert.ok(reachable,"Night Quarters server did not start. "+startupLog);
  browser=await chromium.launch({channel:"chrome",headless:true,args:["--headless=new","--no-proxy-server",
    ...(uncapped?["--disable-frame-rate-limit","--disable-gpu-vsync"]:[])]});
  const native1080p = visualCapture || film || tapeCapture || actCapture || audioReport || m3Audit || zeroKill;
  const retinaProfile = profile && !combatCapture && !visualCapture && !tapeCapture && !audioReport && !m3Audit;
  const page=await browser.newPage({
    deviceScaleFactor: retinaProfile ? 2 : 1,
    viewport: native1080p ? {width:1920,height:1080} : profile && !combatCapture ? {width:1440,height:900} :
      process.env.LATCHLIGHT_HOUSE_STILL ? {width:1440,height:900} : {width:960,height:600},
  });
  const errors=[];
  const warnings=[];
  const roleAssets=new Map();
  const compat = Boolean(process.env.LATCHLIGHT_HOUSE_COMPAT);
  await page.addInitScript(({ compat, combatCapture })=>{
    HTMLCanvasElement.prototype.requestPointerLock = () => {
      if (compat && combatCapture) {
        queueMicrotask(()=>document.dispatchEvent(new Event("pointerlockerror")));
        return undefined;
      }
      if (compat) return Promise.reject(new Error("drag controls"));
      Object.defineProperty(document,"pointerLockElement",{configurable:true,value:document.querySelector("canvas")});
      document.dispatchEvent(new Event("pointerlockchange"));
      return Promise.resolve();
    };
    document.exitPointerLock = () => {
      delete document.pointerLockElement;
      document.dispatchEvent(new Event("pointerlockchange"));
    };
  }, { compat, combatCapture:Boolean(combatCapture) });
  page.on("pageerror",e=>{errors.push(e.message);console.error(e.stack ?? e.message);});
  page.on("response",res=>{
    if(/\/assets\/infected\/(hero_downstairs|hero_upstairs|custodian_hero)\.glb$/.test(res.url()))
      roleAssets.set(new URL(res.url()).pathname,res.status());
    if(res.status()>=400 && (m3Audit || res.url().startsWith(url+"/"))){
      const message=res.status()+" "+res.url();
      errors.push(message);
      console.error(message);
    }
  });
  page.on("console",m=>{
    if(m3Audit && m.type()==="warning") warnings.push(m.text());
    if(m.type()!=="error" && !(m3Audit && /(?:WASM|WebAssembly).*(?:failed|error|exception)/i.test(m.text())))return;
    const message=m.text().slice(0,280);
    errors.push(message);
    if(errors.length<=3)console.error(message);
  });
  page.on("console",m=>{
    if(m.type()==="warning" && /GPUValidationError|render pipeline.*invalid|too many.*texture/i.test(m.text())) {
      errors.push(m.text());
      if(errors.length<=3)console.error(m.text());
    }
  });
  if(m3Audit) page.on("requestfailed",request=>errors.push(`${request.failure().errorText} ${request.url()}`));
  await page.addInitScript(()=>{
    window.gpuValidationErrors=[];
    window.gpuFragmentTextures={limit:0,peak:0,pipelines:0};
    if(typeof GPUAdapter==="undefined")return;
    const request=GPUAdapter.prototype.requestDevice;
    GPUAdapter.prototype.requestDevice=async function(...args) {
      const device=await request.apply(this,args);
      device.addEventListener("uncapturederror",event=>window.gpuValidationErrors.push(event.error.message));
      const count=window.gpuFragmentTextures, modules=new WeakMap();
      const groups=new WeakMap(), layouts=new WeakMap();
      const createGroup=device.createBindGroupLayout.bind(device);
      device.createBindGroupLayout=descriptor=>{
        const group=createGroup(descriptor);
        groups.set(group,descriptor.entries.filter(entry=>
          (entry.texture || entry.externalTexture) && (entry.visibility & GPUShaderStage.FRAGMENT)).length);
        return group;
      };
      const createLayout=device.createPipelineLayout.bind(device);
      device.createPipelineLayout=descriptor=>{
        const layout=createLayout(descriptor);
        layouts.set(layout,descriptor.bindGroupLayouts.reduce((total,group)=>total+(groups.get(group)??0),0));
        return layout;
      };
      const pop=device.popErrorScope.bind(device);
      device.popErrorScope=async()=>{
        const error=await pop();
        if(error instanceof GPUValidationError) window.gpuValidationErrors.push(error.message);
        return error;
      };
      count.limit=device.limits.maxSampledTexturesPerShaderStage;
      const createModule=device.createShaderModule.bind(device);
      device.createShaderModule=descriptor=>{
        const module=createModule(descriptor);
        if(descriptor.code.includes("@fragment"))
          modules.set(module,(descriptor.code.match(/\bvar\s+\w+\s*:\s*texture_(?!storage)\w+/g) ?? []).length);
        return module;
      };
      for(const method of ["createRenderPipeline","createRenderPipelineAsync"]){
        const create=device[method].bind(device);
        device[method]=descriptor=>{
          if(descriptor.fragment){
            count.pipelines++;
            count.peak=Math.max(count.peak,layouts.get(descriptor.layout)??modules.get(descriptor.fragment.module)??0);
          }
          return create(descriptor);
        };
      }
      return device;
    };
  });
  if(m3Audit) await page.route("**/src/weapon-interactions.js",async route=>{
    const response=await route.fetch(), source=await response.text();
    const anchor="  let elapsed = 0;";
    assert(source.includes(anchor));
    await route.fulfill({response,body:source.replace(anchor,anchor+"\n  window.activeWeaponGesture = () => action?.kind ?? null;")});
  });
  if(m3Audit) await page.route("**/src/solo-blood-v2.js",async route=>{
    const response=await route.fetch(), source=await response.text();
    const anchor="  return { prepare, stamp, reset };";
    assert(source.includes(anchor));
    await route.fulfill({response,body:source.replace(anchor,`  return { prepare, reset, stamp(...args) {
    const start = performance.now();
    const result = stamp(...args);
    const duration = performance.now() - start;
    if (result) (window.m3WoundTimings ??= []).push(duration);
    return result;
  } };`)});
  });
  if(process.env.LATCHLIGHT_HOUSE_CHECK_SCALE)await page.route("**/src/lens.js",async r=>{
    const res=await r.fetch(),src=await res.text(),anchor="  return { seed, exposure, shotExposure, pipeline,";
    assert.ok(src.includes(anchor));
    await r.fulfill({response:res,body:src.replace(anchor,
      "  window.attachmentScales=()=>[passNode.getResolutionScale(),front.passNode.getResolutionScale()];\n"+anchor)});
  });
  if(m3Audit && combatPhaseProfile) await page.route("**/src/encounter.js",async route=>{
    const response=await route.fetch();
    let source=await response.text();
    const markers=[
      ["const pending = director.tick(dt, eye, player, bodyEye, (actor, contact) => {","director"],
      ["let retained = 0;","projectiles"],
      ["fx.update(dt);","effects"],
      ["wounds.update(dt, eye);","wounds"],
    ];
    for(const [marker,name] of markers){
      assert(source.includes(marker));
      source=source.replace(marker,`window.m3CombatPhases.${name}=performance.now(); ${marker}`);
    }
    await route.fulfill({response,body:source});
  });
  if(m3Audit && combatPhaseProfile) await page.route("**/src/solo-hero-director.js",async route=>{
    const response=await route.fetch();
    let source=await response.text();
    for(const [marker,name] of [["beforeImpulse?.(injury);","woundEmit"],
      ["collapse.actor.die(ragdolls, collapse.contact, collapse.direction, collapse.strength);","ragdollSpawn"]]){
      assert(source.includes(marker));
      source=source.replace(marker,`const start_${name}=performance.now(); ${marker}
      window.m3CombatPhases.${name}=performance.now()-start_${name};`);
    }
    await route.fulfill({response,body:source});
  });
  await page.route("**/src/game.js",async r=>{
    const res=await r.fetch();
    let source=await res.text();
    if(m3Audit){
      const tick="combat.tick(dt,elapsed,camera.position,yaw,confirmHit,hurt,player,bodyEye);";
      assert(source.includes(tick));
      source=source.replace(tick,`const combatStarted=performance.now();
      ${combatPhaseProfile ? "window.m3CombatPhases={};" : ""} ${tick}
      window.trackUpperCombat?.(combatStarted,performance.now());`);
    }
    if(uncapped) source=source.replace('if(mode==="play") resolution.sample(delta);',"");
    if(combatCapture || visualCapture) {
      const anchor="  renderer.setAnimationLoop((frameTime) => {";
      assert.ok(source.includes(anchor));
      source=source.replace(anchor,anchor+"\n    if (window.freezeCombatFrame) return;");
    }
    await r.fulfill({response:res,body:source.replace('      elapsed += delta;', '      window.trackFrame?.(delta);\n      window.drive?.(dt);\n      elapsed += delta;')+`
      let reports=0, flashes=0, kicks=0, contacts=0, sceneMarks=0, wallMarks=0;
      const takeEvents=[], trackedLunges=new WeakSet(), steps=[];
      const mainsEvents=[];
      let phantomSteps=0;
      interactions.subscribe(event=>{
        if(event.actorId==="breaker-panel") mainsEvents.push(event.type);
        if(event.type==="footstep" && event.actorId==="upstairs_staff") steps.push(event);
        if(event.actorId==="upstairs-ambience") phantomSteps++;
      });
      let headKills=0, torsoKills=0, contactsFromLunges=0;
      const take=(event,detail={})=>takeEvents.push({t:performance.now()/1000,event,place:houseArea(player),...detail});
      // Measure the first climb through the visibility changes and into the upper corridor.
      const upperFrames=[];
      const upperCombat=[];
      window.m3CombatPhases={};
      window.trackUpperCombat=(started,finished)=>{
        if(upperReached || player.y<.98)return;
        const frame={ms:finished-started,x:player.x,y:player.y,z:player.z};
        const {director,projectiles,effects,wounds,woundEmit,ragdollSpawn}=window.m3CombatPhases;
        if(wounds!==undefined) frame.phases={director:projectiles-director,projectiles:effects-projectiles,
          effects:wounds-effects,wounds:finished-wounds,woundEmit,ragdollSpawn};
        upperCombat.push(frame);
      };
      window.upperCombatSummary=()=>({samples:upperCombat.length,worst:upperCombat.reduce((peak,frame)=>
        frame.ms>peak.ms ? frame : peak,{ms:0})});
      const routeFrames=[];
      let upperReached=false;
      window.trackFrame=delta=>{
        if (${uncapped}) routeFrames.push(delta * 1000);
        if(delta>.14)take("frame-delay",{ms:Math.round(delta*1000)});
        if(upperReached || player.y<.98)return;
        upperFrames.push({ms:delta*1000,x:player.x,y:player.y,z:player.z});
        upperReached=player.y>=RISE-.02 && player.z<-3 && player.x<3;
      };
      window.upperFrameSummary=()=>{
        const sorted=upperFrames.slice().sort((a,b)=>a.ms-b.ms);
        const total=sorted.reduce((ms,frame)=>ms+frame.ms,0);
        return {reached:upperReached,samples:sorted.length,meanFps:total?1000*sorted.length/total:null,
          p95Ms:sorted[Math.ceil(sorted.length*.95)-1]?.ms,
          missedSlots:sorted.reduce((slots,frame)=>slots+Math.max(0,Math.round(frame.ms*60/1000)-1),0),
          threeSlotHitches:sorted.filter(frame=>Math.round(frame.ms*60/1000)>=3).length,
          worst:sorted.at(-1)};
      };
      window.routeFrameSummary=()=>{
        const sorted=routeFrames.toSorted((a,b)=>a-b);
        const total=sorted.reduce((ms,frame)=>ms+frame,0);
        return {samples:sorted.length,fps:1000*sorted.length/total,
          p95Ms:sorted[Math.ceil(sorted.length*.95)-1],worstMs:sorted.at(-1),
          canvas:[canvas.width,canvas.height],worldScale:canvas.bodycamDiagnostics()?.worldScale};
      };
      const samples=[];
      const m2Audio = { cues: [], impacts: [] };
      const actEvents=[];
      window.actEvents=actEvents;
      window.m2Audio = m2Audio;
      window.m2AudioStatus = () => ({ failed: audio.commercialFailures,
        running: audio.ctx?.state === "running" });
      interactions.subscribe(event => {
        if (${Boolean(audioReport)} && mode === "play" && event.contactKind) m2Audio.impacts.push(event);
        if (mode === "play" && event.type.startsWith("cart-")) actEvents.push({type:event.type,actor:event.actorId});
      });
      const receiverCue=audio.receiverCue.bind(audio);
      audio.receiverCue=(cue,point)=>{
        actEvents.push({type:cue,elapsed});
        receiverCue(cue,point);
      };
      const report=audio.report.bind(audio), muzzleFlash=flash.fire.bind(flash);
      const shoulderKick=shoulderSpring.impulse.bind(shoulderSpring);
      shoulderSpring.impulse=n=>{kicks++;shoulderKick(n);};
      const sample=audio.sample.bind(audio), bodyContact=audio.houseImpact.bind(audio);
      const clawContact=audio.swipeContact.bind(audio);
      audio.swipeContact=(...args)=>{clawContact(...args);contactsFromLunges++;take("pounce-contact");};
      audio.report=(...args)=>{report(...args);reports++;
        const axis=camera.getWorldDirection(new T.Vector3());
        takeEvents.push({t:performance.now()/1000,event:"shot",place:houseArea(player),fire:fireModeLabel(),
          rifle:slot===1,ahead:new T.Vector3().subVectors(args[1],camera.position).dot(axis),bore:shotDirection.dot(axis)});
      };
      audio.sample=(...args)=>{
        if (/^house-(rifle|sidearm)-/.test(args[0]) && args[6]==="shot") samples.push(args[0]);
        if (${Boolean(audioReport)} && mode === "play" && args[0].startsWith("cc0-foley/") && audio.samples.has(args[0]))
          m2Audio.cues.push({ name: args[0], gain: args[1], delay: args[3] });
        return sample(...args);
      };
      audio.houseImpact=(...args)=>{bodyContact(...args);contacts++;};
      flash.fire=(...args)=>{muzzleFlash(...args);if(mode==="play")flashes++;};
      window.impactSurfaces=()=>({sceneMarks,wallMarks});
      window.stressScale=()=>{
        const water=scene.getObjectByName("Quarters · water below return pipe");
        const wasMirror=water.material.isMeshBasicNodeMaterial;
        for(let i=0;i<45;i++)resolution.sample(.036);
        return {wasMirror,sheen:water.material.isMeshStandardNodeMaterial,scales:window.attachmentScales()};
      };
      window.cleanQuarters=()=>combat.debugState().every(u=>u.hp===1 && !u.landed)
        && !combat.units.some(u=>u.meshes.some(m=>m.geometry.attributes.color?.array.some(c=>c<.99)))
        && !scene.children.some(m=>m.name==="Infected impacts · stain" && m.visible && (m.count??1)>0);
      window.phantomSteps=()=>phantomSteps;
      window.checkHouseSolids=()=>{
        if(!world.solidSurfaces)return;
        const cast=new T.Raycaster(),dir=new T.Vector3(),a=new T.Vector3(),b=new T.Vector3();
        const seeds=[[-1.1,1.43,5.75],[1.54,1.51,-1.06],[3.81,2.56,-.53],[-3.05,4.60,4.70]];
        for(const pt of seeds)for(let i=0;i<20;i++){
          const angle=i*2.39996;
          cast.set(a.fromArray(pt),dir.set(Math.sin(angle),Math.sin(i*1.7)*.56,Math.cos(angle)).normalize());
          cast.near=.015;cast.far=i%2?3.6:30;
          const direct=cast.intersectObjects(world.colliders,false)[0], fast=cast.intersectObjects(world.solidSurfaces(cast),false)[0];
          if(Boolean(direct)!==Boolean(fast) || (fast && (b.copy(fast.point).distanceTo(direct.point)>.0001 ||
            fast.object.userData.surface!==direct.object.userData.surface))) throw Error("Solid surface mismatch "+pt+" "+i);
        }
      };
      window.checkCrackedWindow=()=>{
        if(!world.ruin.addSolidPanes)return;
        const pane=scene.children.find(m=>m.userData.surface==="glass" && m.material.isMeshBasicMaterial);
        const w=pane.geometry.parameters.width, start=new T.Vector3(), end=new T.Vector3(), cast=new T.Raycaster();
        const point=offset=>{start.copy(pane.position);start.x+=.4;start.z+=w*offset;
          end.copy(start);end.x-=.8;cast.set(start,new T.Vector3(-1,0,0));cast.far=.8;};
        const blocked=offset=>{point(offset);return world.nearbyWalls(cast).includes(pane);};
        const shoot=offset=>{point(offset);world.ruin.trace(start,end,null);};
        if(!blocked(0))throw Error("Intact window does not obstruct muzzle");
        shoot(0);
        if(blocked(0) || !blocked(.44) || !blocked(-.44))throw Error("Cracked window does not match the visible opening");
        shoot(.44);
        if(blocked(.44) || !blocked(-.44))throw Error("Remaining glass does not match the missing shard");
        world.ruin.reset();
      };
      window.takeEvents=takeEvents;
      window.checkRecordedFoley=async()=>{
        const { recordedFiles }=await import("./acoustics-foley.js");
        const failures=await audio.prepareIndoorFoley();
        const decoded=recordedFiles.filter(name=>audio.samples.get(name)?.length>0);
        return { failures, decoded:decoded.length };
      };
      window.readHouse=()=>({mode,reports,flashes,kicks,contacts,headKills,torsoKills,contactsFromLunges,
        samples:samples.slice(),automatic:trigger.automatic,rounds,refill,x:player.x,z:player.z,y:player.y,
        height,armor,doorOpen,doorOpening:world.doorOpening,hits,shots,eliminated,elapsed,grounded,slot,prompt:actionTarget(),loaded:audio.samples.size,
        soundRunning:audio.ctx?.state==="running",backend:$("#backend").textContent,actors:combat?.debugState()});
      window.readPower=()=>{
        const lever=world.breakerLever.quaternion.toArray();
        const fixtures=scene.children.filter(light=>light.name.startsWith("Quarters circuit")).map(light=>light.intensity);
        const feed = world.crtScreen.material.map;
        return {lever, fixtures, on:world.powerOn, frames:world.monitorFrames,
          leverX:world.breakerLever.rotation.x, modular:!!world.archRoot,
          feedIsCanvas:feed.isCanvasTexture, events:mainsEvents.slice()};
      };
      window.readActs=()=>({ ...acts.snapshot(), interference:world.monitorInterference,
        cart:world.physics.cart.position.toArray(), velocity:world.physics.cart.velocity.toArray() });
      window.aimFixture=(fixture,away=false)=>{
        const target=fixture==="door"?DOOR:fixture==="radio"?RADIO:world.breakerTarget;
        const targetY=target.aimY ?? target.y + (fixture==="radio"?1.05:1.35);
        yaw=Math.atan2(player.x-target.x,player.z-target.z)+(away?Math.PI:0);
        pitch=Math.atan2(targetY-(player.y+1.58),Math.hypot(player.x-target.x,player.z-target.z));
        freeAim.reset(yaw,pitch);
      };
      window.aimMonitor=()=>{
        const p=new T.Box3().setFromObject(world.crtScreen).getCenter(new T.Vector3());
        yaw=Math.atan2(player.x-p.x,player.z-p.z);
        pitch=Math.atan2(p.y-player.y-1.58,Math.hypot(player.x-p.x,player.z-p.z));
        freeAim.reset(yaw,pitch);
      };
      window.readyAtDoor=()=>actionTarget()==="door" && clearDoorSwing(false);
      window.goToBreaker=()=>window.go({x:-1.62, y:0, z:-.34},world.breakerTarget);
      window.goToCorridor=()=>window.go({x:1.02, y:0, z:2.56},DOOR);
      window.trackActors=()=>{
        const resolveShot=combat.resolveShot.bind(combat);
        combat.resolveShot=(shot,gun,contact)=>{
          if(shot!==acceptedShot || !Object.isFrozen(shot) ||
            ![shot.muzzle,shot.bore,shot.port].every(Object.isFrozen))
            throw Error("Ballistics diverged from the immutable displayed shot");
          resolveShot(shot,gun,contact);
        };
        const tick=combat.tick.bind(combat);
        combat.tick=(dt,time,eye,yaw,onHit,...rest)=>tick(dt,time,eye,yaw,(dead,name,impact)=>{
          if(dead && impact.part==="head")headKills++;
          if(dead && impact.part==="torso")torsoKills++;
          take(dead?"collapse":"wound",{name,region:impact.region,stage:impact.stage});
          onHit(dead,name,impact);
        },...rest);
      };
      const {houseNext,houseArea,houseFloor}=await import("./solo-layout.js");
      const {houseSoundRoute}=await import("./acoustics-indoor.js");
      const {houseActorGround}=await import("./solo-actor-ground.js");
      function groundClearance(actor) {
        const point=new T.Vector3();
        let clearance=Infinity;
        for(const mesh of actor.meshes){
          for(let i=0;i<mesh.geometry.attributes.position.count;i++){
            mesh.getVertexPosition(i,point).applyMatrix4(mesh.matrixWorld);
            const floor=houseActorGround.surfaceAt(point.x,point.z,actor.root.position.y);
            clearance=Math.min(clearance,point.y-floor);
          }
        }
        return clearance;
      }
      window.probeHeroes=()=>{
        const ground=new T.Vector3(1.35,0,1), view=ground.clone().add(new T.Vector3(0,1.55,0));
        const hitlog=[], dt=1/60, tick=(frames=1)=>{
          for(let i=0;i<frames;i++)combat.tick(dt,i*dt,view,0,(dead,name,event)=>hitlog.push({dead,name,...event}),()=>{},ground);
        };
        tick(540);
        const firstSteps=steps.length;
        const slabSteps=steps.filter(event=>houseSoundRoute({...view,floorY:0},
          {...event.position,floorY:event.floorY}).cutoff===355).length;
        combat.hear(view,20);
        tick(24);
        const quietSteps=steps.length-firstSteps;
        const [lower,upper]=combat.units;
        const aimAt=(actor,region)=>{
          const volume=actor.volumes.find(v=>v.region===region);
          const center=volume.a.clone().lerp(volume.b,.5);
          const from=center.clone().add(new T.Vector3(.51,0,0));
          combat.fire(from,center.clone().sub(from).normalize(),94);
          tick();
        };
        const inventory=combat.units.flatMap(actor=>actor.meshes.map(mesh=>[mesh.geometry,mesh.geometry.index?.count]));
        const prior=lower.head.quaternion.clone();
        aimAt(lower,"Head");
        const immediateFlinch=prior.angleTo(lower.head.quaternion);
        tick(100);
        upper.root.position.set(4.15,houseFloor(4.15,-.9),-.9);
        upper.update(0,{state:"idle_sway"});
        for(let i=0;i<4;i++)aimAt(upper,"Chest");
        tick(110);
        const afterFall=steps.length;
        tick(100);
        const whole=combat.units.flatMap(actor=>actor.meshes).every((mesh,i)=>
          mesh.visible && mesh.geometry===inventory[i][0] && mesh.geometry.index?.count===inventory[i][1]);
        const result={firstSteps,slabSteps,quietSteps,afterFallSteps:steps.length-afterFall,
          immediateFlinch,whole,hitlog,actors:combat.debugState(),support:combat.units.map(groundClearance),
          rest:combat.units.map(({ragdoll})=>ragdoll && ({
            age:ragdoll.age, quiet:ragdoll.quiet,
            speed:Math.max(...[...ragdoll.parts.values()].map(({body})=>new T.Vector3().copy(body.linvel()).length())),
            spin:Math.max(...[...ragdoll.parts.values()].map(({body})=>new T.Vector3().copy(body.angvel()).length())),
          }))};
        combat.reset();
        contacts=0;
        return result;
      };
      window.quartersFrames=[];
      window.enableProfile=()=>{
        perf.frameObserver=f=>window.quartersFrames.push([window.benchPhase || houseArea(player),
          f.deltaMs,f.submitMs,f.updateMs,f.drawCalls,f.triangles,f.width,f.height,f.shots,f.hits,f.weaponState]);
      };
      window.combatRead=()=>{
        const rear=new T.Vector3(), front=new T.Vector3();
        rig.sightPoints(camera,rear,front);
        return { state:trigger.state, ads:freeAim.ads, inputAim:aim, shots, hits, rounds, refill,
          cameraYaw:camera.rotation.y, rear:rear.project(camera).toArray(), front:front.project(camera).toArray(),
          frozenShot:acceptedShot && Object.isFrozen(acceptedShot) && Object.isFrozen(acceptedShot.bore),
          decals:scene.children.filter(m=>m.name==="Infected impacts · stain" && m.visible).length,
          wallDecals:scene.children.filter(m=>m.name==="Infected impacts · stain" && m.visible && m.userData.wall)
            .reduce((count,m)=>count+m.count,0),
          soaked:combat.units[0].meshes.some(m=>m.geometry.attributes.color?.array.some(c=>c<.99)),
          mist:scene.getObjectByName("Infected impacts · arterial mist")?.count ?? 0 };
      };
      window.stageView=(position,target,role,placement,stageYaw)=>{
        window.freezeCombatFrame=false;
        const actor=combat.units[role];
        if(actor && placement){
          actor.root.position.fromArray(placement);
          actor.root.rotation.y=stageYaw;
          actor.update(0,{state:"idle_sway"});
          actor.hold=30;
          actor.crossedDoor=true;
        }
        [player.x,player.y,player.z]=position;
        const view=new T.Vector3().fromArray(target).sub(new T.Vector3(player.x,player.y+1.55,player.z));
        yaw=Math.atan2(-view.x,-view.z);
        pitch=Math.atan2(view.y,Math.hypot(view.x,view.z));
        freeAim.reset(yaw,pitch);
        window.drive=()=>{
          if(actor?.hp && actor.behavior!=="recover") actor.hold=.55;
        };
      };
      window.stageDoor=async()=>{
        const { FIRE_DOOR_ANGLES }=await import("./solo-layout.js");
        world.physics.door.setTarget(FIRE_DOOR_ANGLES.ajar,true);
        combat.crackDoor();
      };
      window.stageClear=()=>{
        world.setDoor(true,true);
        combat.openDoor(player);
      };
      window.stagedAim=(region,freeze)=>{
        const actor=combat.units[0], volume=actor.volumes.find(v=>v.region===region);
        const muzzle=new T.Vector3(), bore=new T.Vector3(), wanted=new T.Vector3();
        window.aimSettled=false;
        window.drive=()=>{
          if(!actor.hp)return;
          if(actor.behavior!=="recover")actor.hold=.55;
          rig.projectShot(camera,muzzle,bore);
          wanted.lerpVectors(volume.a,volume.b,.5).sub(muzzle).normalize();
          yaw+=.85*difference(azimuth(bore),azimuth(wanted));
          pitch=T.MathUtils.clamp(pitch+.85*(elevation(wanted)-elevation(bore)),-1.30,1.30);
          window.aimSettled=wanted.dot(bore)>.9998;
        };
        if(!freeze)return;
        const callback=perf.frameObserver, previous=hits;
        let impactTime=0;
        perf.frameObserver=f=>{
          callback?.(f);
          if(hits===previous)return;
          impactTime+=Math.min(f.deltaMs,80);
          if(impactTime<68)return;
          window.freezeCombatFrame=true;
          perf.frameObserver=callback;
        };
      };
      window.heroViewQA=index=>{
        const actor=combat.units[index];
        const bounds=new T.Box3().setFromObject(actor.body,true);
        const face=actor.volumes[0].a.clone().lerp(actor.volumes[0].b,.5);
        const direction=face.clone().sub(camera.position);
        const range=direction.length();
        cameraCast.set(camera.position,direction.normalize());
        cameraCast.near=.01;
        cameraCast.far=range-.02;
        return {min:bounds.min.toArray(), max:bounds.max.toArray(), position:actor.root.position.toArray(),
          faceClear:!cameraCast.intersectObjects(world.solidSurfaces(cameraCast),false).length,
          forward:new T.Vector3(0,0,1).applyQuaternion(actor.root.quaternion).dot(direction.negate()),
          clip:actor.clip, landed:actor.landed,
          materials:actor.meshes.map(({material,frustumCulled})=>({name:material.name,roughness:material.roughness,
            environment:material.envMapIntensity,alphaTest:material.alphaTest,depthWrite:material.depthWrite,frustumCulled}))};
      };
      window.stageUpper=()=>stageView([1.43,RISE,-1.55],[1.49,RISE+1.44,-3.91],1,[1.49,RISE,-3.91],0);
      window.frameOfNextShot=()=>{
        const callback=perf.frameObserver;
        const previous=shots;
        perf.frameObserver=f=>{
          callback?.(f);
          if(shots===previous)return;
          window.freezeCombatFrame=true;
          perf.frameObserver=callback;
        };
      };
      window.aimAtLiveResident=()=>{
        const muzzle=new T.Vector3(), bore=new T.Vector3(), requested=new T.Vector3();
        const callback=perf.frameObserver;
        const previous=hits;
        perf.frameObserver=f=>{
          callback?.(f);
          if(hits===previous)return;
          window.freezeCombatFrame=true;
          perf.frameObserver=callback;
        };
        window.drive=()=>{
          const actor=combat.units.filter(u=>u.hp&&!u.sleeping)
            .sort((a,b)=>a.root.position.distanceToSquared(camera.position)-
              b.root.position.distanceToSquared(camera.position))[0];
          const torso=actor?.volumes.find(v=>v.part==="torso");
          if(!torso)return;
          rig.projectShot(camera,muzzle,bore);
          requested.subVectors(torso.a.clone().lerp(torso.b,.5),muzzle).normalize();
          const currentYaw=Math.atan2(-bore.x,-bore.z);
          const requestedYaw=Math.atan2(-requested.x,-requested.z);
          const error=Math.atan2(Math.sin(requestedYaw-currentYaw),Math.cos(requestedYaw-currentYaw));
          yaw+=T.MathUtils.clamp(error,-.30,.30);
          pitch=T.MathUtils.clamp(pitch+Math.asin(requested.y)-Math.asin(bore.y),-1.2,1.2);
        };
      };
      window.captureBloodFixture=async()=>{
        const { createSoloBloodV2 }=await import("./solo-blood-v2.js");
        const { seededRandom }=await import("./seeded-random.js");
        const muzzle=new T.Vector3(), side=new T.Vector3(), axis=new T.Vector3();
        const cast=new T.Raycaster();
        for(const angle of [Math.PI/2,-Math.PI/2]){
          const origin=camera.position.clone();
          setBeamDirection(axis,angle,-.10);
          cast.set(origin,axis);
          cast.far=3;
          const receiver=cast.intersectObjects(world.nearbyWalls(cast),false)
            .find(hit=>hit.face && hit.distance>.55 && hit.distance<2.5);
          if(!receiver)continue;
          yaw=angle;pitch=-.10;freeAim.reset(yaw,pitch);
          cameraPose(0);
          lamp.update(lampPose.position,lampPose.yaw,lampPose.pitch,true,simTime);
          side.set(0,0,1);
          const point=receiver.point.clone().addScaledVector(axis,-Math.min(.55,receiver.distance*.64))
            .addScaledVector(side,.16);
          const testFx=createSoloBloodV2(scene,world,seededRandom(687));
          const exit=point.clone().addScaledVector(axis,.16);
          const incoming=muzzle.subVectors(receiver.point,exit).normalize();
          testFx.emit(point,incoming,null,"torso",true,null,{exitPoint:exit});
          testFx.update(.067,camera.position);
          pipeline.render();
          const decals=scene.children.filter(m=>m.name==="Infected impacts · stain" && m.visible).length;
          if(decals)return {surface:receiver.object.userData.surface,decals,
            mist:scene.children.findLast(m=>m.name==="Infected impacts · arterial mist").count};
        }
        return {mist:0,decals:0};
      };
      window.DOOR_POINT=DOOR;window.RADIO_POINT=RADIO;
      window.showDefeatForLanguageCheck=()=>hurt(armor,0);
      // The driver steers and presses normal movement/trigger keys. No teleport or damage override.
      const cameraCast=new T.Raycaster(), toActor=new T.Vector3();
      const driveMuzzle=new T.Vector3(), driveBore=new T.Vector3(), requestedBore=new T.Vector3();
      const difference=(from,to)=>Math.atan2(Math.sin(to-from),Math.cos(to-from));
      const azimuth=v=>Math.atan2(-v.x,-v.z);
      const elevation=v=>Math.atan2(v.y,Math.hypot(v.x,v.z));
      const turn=(angle,dt,rate)=>yaw+=T.MathUtils.clamp(difference(yaw,angle),-dt*rate,dt*rate);
      let fingerDown=false, nextPull=0, holdTo=0, stairStart=-1, stairDone=false;
      let baitId, baitExpires=0;
      const keyEvent=(type,code)=>dispatchEvent(new KeyboardEvent(type,{code}));
      function finger(down) {
        if(down===fingerDown)return;
        fingerDown=down; keyEvent(down?"keydown":"keyup","KeyF");
      }
      function raiseSights(on) {
        if(aim===on)return;
        canvas.dispatchEvent(new MouseEvent(on?"mousedown":"mouseup",{button:2,bubbles:true}));
      }
      function clearFrom(origin, target) {
        toActor.subVectors(target,origin);
        const range=toActor.length();
        cameraCast.set(origin,toActor.normalize());
        cameraCast.near=.025;
        cameraCast.far=range-.045;
        return cameraCast.far>cameraCast.near && !cameraCast.intersectObjects(world.solidSurfaces(cameraCast),false).length;
      }
      window.staffOnStairs=()=>{
        const staff=combat.units[1], p=staff.root.position;
        if (!staff.hp || player.y < .60 || p.z < -3.60 || p.x < 3.25) return false;
        const head=staff.head.getWorldPosition(new T.Vector3());
        const frame=head.clone().project(camera);
        return Math.abs(frame.x)<.64 && Math.abs(frame.y)<.66 && clearFrom(camera.position,head);
      };
      window.frameStairs=()=>{
        stopDriver();
        yaw=-.035;
        pitch=.27;
        freeAim.reset(yaw,pitch);
      };
      window.frameWound=()=>{
        stopDriver();
        pitch-=.17;
        yaw+=.075;
        freeAim.reset(yaw,pitch);
      };
      function setAuto(on) {
        if(trigger.automatic===on)return;
        finger(false);keyEvent("keydown","KeyB");keyEvent("keyup","KeyB");
      }
      function evadeActor(actor) {
        if (!grounded || stance.dodge || stance.stamina<.39) return;
        const options={...moveOptions,units:combat.units};
        const left={...player}, right={...player};
        const x=Math.cos(yaw)*.73, z=-Math.sin(yaw)*.73;
        moveHouse(left,-x,-z,options);
        moveHouse(right,x,z,options);
        const p=actor.root.position;
        const separation=point=>Math.hypot(point.x-p.x,point.z-p.z);
        const safest=separation(left)>separation(right)?left:right;
        if(separation(safest)<=separation(player)+.14)return;
        if(safest===left) keys.add("KeyA");
        else keys.delete("KeyA");
        keyEvent("keydown","KeyZ");keyEvent("keyup","KeyZ");
      }
      window.receiverOperating=()=>radioHeld;
      window.go=(goal,face,hold=false,evadeOnly=false)=>{
        let threatId=null, reaction=0, quietAtDesk=0, clearedDoor=player.z<DOOR.z-.60;
        window.receiverClear=false;
        window.drive=(dt)=>{
          const decals=scene.children.filter(m=>m.name==="Infected impacts · stain" && m.visible);
          sceneMarks=Math.max(sceneMarks,decals.reduce((a,m)=>a+(m.count??1),0));
          wallMarks=Math.max(wallMarks,decals.filter(m=>m.userData.wall).reduce((a,m)=>a+m.count,0));
          for(const k of ["KeyW","KeyA","KeyD","KeyS","ShiftLeft"]) keys.delete(k);
          if(mode!=="play")return;
          for(const u of combat.activeActors()){
            if(u.lunge?.age>.32 && !trackedLunges.has(u.lunge)){
              trackedLunges.add(u.lunge);take("pounce",{id:u.id});
            }
          }
          clearedDoor ||= player.z<DOOR.z-.60;
          const throughDoor=face===RADIO && !clearedDoor && player.y<.25 && player.z<DOOR.z+.85;
          let next=houseNext(player,throughDoor?{x:1.20,y:0,z:DOOR.z-.92}:goal,world.doorPassable);
          if(!next && onHurdle(player)) next={x:player.x,z:player.z-.6};
          const arrived=Math.hypot(goal.x-player.x,goal.z-player.z)<.22 && Math.abs(player.y-goal.y)<.16;
          const walking=next && !arrived && !hold && Math.hypot(next.x-player.x,next.z-player.z)>.04;
          const route=walking?Math.atan2(player.x-next.x,player.z-next.z):yaw;
          let look=walking?route:face?Math.atan2(player.x-face.x,player.z-face.z):yaw;
          let tiltTarget=player.y>1.1&&player.y<2.95?.12:-.055;
          if (!walking && face) {
            const targetY=face.aimY ?? face.y + (face===RADIO?1.05:1.35);
            tiltTarget=Math.atan2(targetY-camera.position.y,
              Math.hypot(face.x-camera.position.x,face.z-camera.position.z));
          }
          const guarding=face===RADIO && nearHouse(player,RADIO,3.8);
          const candidates=(evadeOnly ? [] : combat.units.filter(u=>u.hp && !u.sleeping))
            .sort((a,b)=>a.root.position.distanceTo(camera.position)-b.root.position.distanceTo(camera.position));
          const threat=candidates.find(u=>{
            const p=u.volumes[2].a;
            toActor.subVectors(p,camera.position);
            const range=toActor.length();
            // At the receiver, turn toward approaching footsteps behind the player.
            // Solid walls still prevent the driver from acquiring or firing at a hidden resident.
            const closeFootsteps=(range<1.85 || u.id===threatId || guarding && range<4.2) && Math.abs(u.root.position.y-player.y)<.65;
            if(range>5.6 || (!closeFootsteps && Math.abs(difference(yaw,Math.atan2(-toActor.x,-toActor.z)))>1.16))return false;
            cameraCast.set(camera.position,toActor.normalize());
            cameraCast.near=.06;cameraCast.far=Math.max(.08,range-.09);
            return !cameraCast.intersectObjects(world.colliders,false).length;
          });
          if(guarding){
            quietAtDesk=arrived && !threat ? quietAtDesk+dt : 0;
            window.receiverClear=quietAtDesk>.8;
          }
          if(threat?.id!==threatId){threatId=threat?.id;reaction=0;holdTo=0;}
          let wantsFire=false, keepDistance=false, canAim=false, trapped=false;
          raiseSights(!!threat && !refill);
          if(threat) {
            reaction+=dt;
            if(reaction>.18){
              const range=Math.hypot(threat.root.position.x-player.x, threat.root.position.z-player.z);
              // Once the timed climb ends, keep the test driver out of the
              // landing corner if the resident survives the first exchange.
              const protectRoute=${m3Audit} && upperReached;
              keepDistance=range<(protectRoute?1.45:1.15);
              const firstCorridorWound=${Boolean(actCapture)} && threat.spec.role==="hero_downstairs" && !threat.trauma.torso;
              const region=threat.spec.role==="hero_downstairs" && !firstCorridorWound?"Head":"Chest";
              const volume=threat.volumes.find(v=>v.region===region);
              rig.projectShot(camera,driveMuzzle,driveBore);
              const p=volume.a.clone().lerp(volume.b,.5);
              // Aim off the rendered bore, accounting for recoil and the sight
              // offset at close range. The center of the frame is the recorder.
              requestedBore.subVectors(p,driveMuzzle).normalize();
              const horizontal=difference(azimuth(driveBore),azimuth(requestedBore));
              const vertical=elevation(requestedBore)-elevation(driveBore);
              const bearing=Math.atan2(player.x-p.x,player.z-p.z);
              const cantReach=requestedBore.dot(driveBore)<.35;
              look=cantReach ? bearing : yaw+T.MathUtils.clamp(horizontal,-.45,.45);
              tiltTarget=T.MathUtils.clamp(pitch+vertical,-1.30,1.30);
              canAim=clearFrom(driveMuzzle,p) && !cantReach;
              trapped=keepDistance && (cantReach || protectRoute && !canAim);
              if(!rounds&&!refill){finger(false);keyEvent("keydown","KeyR");keyEvent("keyup","KeyR");}
              if(doorOpen && !contactsFromLunges && baitId===undefined){
                baitId=threat.id;baitExpires=elapsed+1.8;
              }
              const wait=${Boolean(film)} && !contactsFromLunges && threat.id===baitId && elapsed<baitExpires;
              if(canAim && reaction>.21 && Math.abs(horizontal)<.078 && Math.abs(vertical)<.074 &&
                elapsed>=nextPull && !refill && !wait) {
                setAuto(doorOpen && range<1.4 && (!stairDone || protectRoute));
                wantsFire=true;
                holdTo=trigger.automatic?elapsed+.29:0;
                nextPull=elapsed+(firstCorridorWound ? 1.2 : trigger.automatic?.43:.34);
              }
            }
          }
          turn(look,dt,threat?7:3.8);
          pitch+=T.MathUtils.clamp(tiltTarget-pitch,-3.8*dt,3.8*dt);
          let listen=false;
          if(!evadeOnly && !stairDone && houseArea(player)==="东侧楼梯" && player.y>=.5 && player.y<=2.25) {
            listen=true;
            if(stairStart<0){stairStart=elapsed;setAuto(false);holdTo=0;}
            const at=elapsed-stairStart;
            if(at<.36){setAuto(false);wantsFire=at>.24;}
            else if(at<.91){setAuto(false);wantsFire=false;}
            else if(at<1.27){setAuto(true);wantsFire=true;}
            else{wantsFire=false;holdTo=0;}
            if(at>=1.64){stairDone=true;nextPull=elapsed+.2;}
          }
          finger(listen?wantsFire:wantsFire || elapsed<holdTo);
          if(keepDistance && !listen && Math.abs(difference(yaw,look))<.55) {
            keys.add("KeyS");
            if(trapped && grounded && !stance.dodge && stance.stamina>=.39) {
              const left={...player}, right={...player};
              const x=.69*Math.cos(yaw), z=-.69*Math.sin(yaw);
              moveHouse(left,-x,-z,moveOptions);
              moveHouse(right,x,z,moveOptions);
              const p=threat.root.position;
              const separation=point=>Math.hypot(point.x-p.x,point.z-p.z);
              const safest=separation(left)>separation(right)?left:right;
              if(separation(safest)>separation(player)+.12){
                if(safest===left)keys.add("KeyA");
                keyEvent("keydown","KeyZ");keyEvent("keyup","KeyZ");
              }
            }
          }
          if(walking && !listen && !keepDistance && (!canAim || reaction<.18 || refill)) {
            const diff=difference(yaw,route);
            if(Math.abs(diff)<.86) keys.add("KeyW");
            if(Math.sin(diff)>.53)keys.add("KeyA");
            if(Math.sin(diff)<-.53)keys.add("KeyD");
            if(evadeOnly){
              const near=combat.units.find(actor=>actor.hp && Math.abs(actor.root.position.y-player.y)<.7 &&
                Math.hypot(actor.root.position.x-player.x,actor.root.position.z-player.z)<1.45);
              if(near)evadeActor(near);
              if(stance.stamina>.52)keys.add("ShiftLeft");
            }
          }
        };
      };
      window.evadeGallery=()=>{
        window.go({x:4.07,y:0,z:3.8},null,false,true);
      };
      window.stopDriver=()=>{window.drive=null;finger(false);raiseSights(false);holdTo=0;keys.clear();};
    `+(film?captureAudio:"")+(audioReport?measureGameplayAudio:"")+(m3Audit?`
      const {heroWoundUniforms}=await import("./character-shaders.js");
      window.seedReplayGesture=()=>rig.triggerInteraction("radio");
      window.readM3ReplayState=()=>({
        gesture:window.activeWeaponGesture(),
        radioHeld,
        radioContacted,
        wounds:combat.units.map(actor=>actor.meshes.reduce((count,mesh)=>{
          const wound=heroWoundUniforms(mesh);
          return count+(wound?.enabled.value ? wound.normals.array.filter(slot=>slot.w>0).length : 0);
        },0)),
        ragdolls:combat.units.filter(actor=>actor.ragdoll).length,
        decals:scene.children.filter(node=>node.name.endsWith(" · stain")).reduce((total,node)=>total+node.count,0),
        particles:scene.children.filter(node=>/ · (arterial mist|ballistic spray)$/.test(node.name))
          .reduce((total,node)=>total+node.count,0),
      });
    `:"")});
  });
  const captureTape=async name=>{
    if(tapeCapture) await page.screenshot({path:join(tapeCapture,name+".png")});
  };
  const captureAct=async name=>{
    if(actCapture) await page.screenshot({path:join(actCapture,name+".png")});
  };
  await page.goto(url+"/?quality="+(profile&&!combatCapture?1:0)+"&lang="+language+
    (compat?"&solo=1&compat=1&webgl=1":"")+(uncapped?"&renderStats=1":""));
  await page.waitForFunction(()=>["ready","error"].includes(document.body.dataset.mode),{},{timeout:90000});
  assert.equal(await page.locator("body").getAttribute("data-mode"),"ready",await page.locator("#description").innerText());
  const opposite=language==="en"?"zh":"en";
  assert.equal(await page.locator("html").getAttribute("lang"),language==="en"?"en":"zh-CN");
  assert.equal(await page.locator("#title").innerText(),language==="en"?"NIGHT QUARTERS":"夜班宿舍");
  assert.equal(await page.locator("#mast, #foyer").count(),0);
  assert.equal(await page.locator("#pause").isVisible(),false);
  assert.equal(await page.locator("#subtitle").textContent(),"AXON-CLASS BWC // UNIT 01");
  await captureTape("01-bodycam-boot");
  const heroes=await page.evaluate(()=>probeHeroes());
  assert.deepEqual([...roleAssets].sort(), [
    ["/assets/infected/hero_downstairs.glb",200], ["/assets/infected/hero_upstairs.glb",200],
  ]);
  assert.ok(heroes.actors.every(actor=>!actor.fallback));
  console.log("hero-runtime",JSON.stringify(heroes));
  assert.deepEqual(heroes.actors.map(({id})=>id),["downstairs_custodian","upstairs_staff"]);
  assert.ok(heroes.firstSteps>0 && heroes.slabSteps>0);
  assert.equal(heroes.quietSteps,0);
  assert.equal(heroes.afterFallSteps,0);
  assert.ok(heroes.whole && heroes.immediateFlinch>.12);
  assert.ok(heroes.hitlog.some(hit=>hit.part==="head" && hit.dead));
  assert.ok(heroes.hitlog.some(hit=>hit.part==="torso" && hit.dead));
  assert.ok(heroes.actors.every(actor=>actor.landed && actor.hp===0));
  assert.ok(heroes.support.every(gap=>Math.abs(gap)<.035),JSON.stringify(heroes.support));
  await page.keyboard.press("Enter");
  await page.waitForFunction(()=>window.readHouse?.().mode==="play");
  if (audioReport) {
    await page.waitForFunction(() => m2AudioStatus().running);
    await page.evaluate(() => startGameplayAudioMeter());
  }
  const foley=await page.evaluate(()=>checkRecordedFoley());
  assert.deepEqual(foley,{failures:[],decoded:24});
  console.log("recorded-foley",foley);
  assert.ok(await page.evaluate(()=>cleanQuarters()));
  await page.evaluate(()=>checkHouseSolids());
  await page.evaluate(()=>trackActors());
  if(profile) await page.evaluate(()=>enableProfile());
  if(language==="en"){
    await page.waitForFunction(()=>document.querySelector("#rounds").textContent.includes("SEMI"));
    for(const selector of ["#rounds","#mission","#channels","#place"]){
      const text=await page.locator(selector).textContent();
      assert.ok(text && !/\p{Script=Han}/u.test(text),selector+" "+text);
    }
  }
  const read=()=>page.evaluate(()=>readHouse());
  const hudCards=page.locator("#rounds, .site, #channels, .cross, #hitmark");
  const hudVisibility=()=>hudCards.evaluateAll(nodes=>nodes.map(node=>getComputedStyle(node).visibility));
  assert.deepEqual(await hudVisibility(),Array(5).fill("hidden"));
  assert.ok(await page.locator(".bodycam-stamp").isVisible());
  const initialPower=await page.evaluate(()=>readPower());
  const initialAct=await page.evaluate(()=>readActs());
  assert.equal(initialAct.act,1);
  assert.equal(initialPower.on,false);
  assert.equal(initialPower.frames,0);
  assert.ok(initialPower.feedIsCanvas);
  assert.deepEqual(initialPower.fixtures.slice(0,4),[0,0,0,0]);
  assert.ok(initialPower.fixtures[4]>0 && initialPower.fixtures[5]>0);
  assert.match(await page.locator(".bodycam-stamp").textContent(),/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\dZ$/);
  await captureTape("02-corridor-emergency-power");
  await captureAct("act1-poweroff-coldstart");
  console.log("entry",await read());
  const stopFilm=film?await recordQuarters(page):null;
  if(visualCapture) {
    const capture=name=>page.screenshot({path:join(visualCapture,name+".png")});
    await page.waitForFunction(()=>combatRead().state==="ready");
    const results={};
    if(compat) {
      await page.waitForFunction(()=>!document.querySelector("#transition").textContent);
      await page.evaluate(()=>stageUpper());
      await delay(430);
      results.upper=await page.evaluate(()=>heroViewQA(1));
      assert.ok(results.upper.faceClear && results.upper.forward>.8,JSON.stringify(results.upper));
      await capture("08-webgl2-parity");
    } else {
      await capture("01-corridor-raw-bodycam");
      await page.evaluate(async()=>{
        await stageDoor();
        stageView([1.10,0,-.91],[.99,1.61,-2.35],0,[.98,0,-2.48],.11);
      });
      await delay(480);
      results.crack=await page.evaluate(()=>heroViewQA(0));
      assert.ok(results.crack.faceClear && results.crack.forward>.8,JSON.stringify(results.crack));
      await capture("02-door-crack-hero1-closeup");
      await page.evaluate(()=>{
        stageClear();
        stageView([1.38,0,-3.65],[1.35,1.31,-5.42],0,[1.35,0,-5.42],0);
      });
      await page.mouse.down({button:"right"});
      await page.waitForFunction(()=>combatRead().ads>.995);
      results.ads=await page.evaluate(()=>combatRead());
      assert.ok(Math.hypot(...results.ads.front.slice(0,2))<.035 && Math.hypot(...results.ads.rear.slice(0,2))<.035);
      await capture("03-ads-sight-alignment");
      await page.mouse.up({button:"right"});
      await page.evaluate(()=>stagedAim("Chest",true));
      await page.waitForFunction(()=>aimSettled && combatRead().ads<.12);
      await page.keyboard.press("KeyF");
      await page.waitForFunction(()=>freezeCombatFrame && combatRead().hits===1,{},{timeout:8000});
      results.live=await page.evaluate(()=>combatRead());
      assert.ok(results.live.mist>=5 && results.live.wallDecals>0 && results.live.soaked && results.live.frozenShot,
        JSON.stringify(results.live));
      await capture("04-live-shot-arterial-mist");
      await page.evaluate(()=>stageView([2.68,0,-4.28],[1.26,1.24,-5.55],0,[1.35,0,-5.42],.72));
      await delay(470);
      await capture("05-wall-blood-spatter-and-soak");
      await page.evaluate(()=>stagedAim("Head",false));
      await page.waitForFunction(()=>aimSettled && combatRead().state==="ready");
      await page.keyboard.press("KeyF");
      await page.waitForFunction(()=>heroViewQA(0).landed,{},{timeout:9000});
      results.collapse=await page.evaluate(()=>heroViewQA(0));
      assert.ok(Math.abs(results.collapse.min[1])<.025,JSON.stringify(results.collapse));
      await page.evaluate(()=>stageView([2.7,0,-4.05],[1.6,.14,-5.2]));
      await delay(450);
      await capture("06-hero1-grounded-collapse");
      await page.evaluate(()=>stageUpper());
      await delay(430);
      results.upper=await page.evaluate(()=>heroViewQA(1));
      assert.ok(results.upper.faceClear && results.upper.forward>.8,JSON.stringify(results.upper));
      await capture("07-upstairs-hero2-sightline");
    }
    const result=await read();
    assert.match(result.backend,compat ? /^WebGL 2\b/ : /^WebGPU\b/);
    assert.deepEqual([...errors,...await page.evaluate(()=>gpuValidationErrors)],[]);
    console.log("visual capture",JSON.stringify({backend:result.backend,...results}));
  } else if(combatCapture) {
    const capture=name=>page.screenshot({path:join(combatCapture,(compat?"webgl2":"webgpu")+"-"+name+".png")});
    await page.waitForFunction(()=>combatRead().state==="ready");
    await capture("hip");
    await page.mouse.down({button:"right"});
    await page.waitForFunction(()=>combatRead().ads>.995);
    const aim=await page.evaluate(()=>combatRead());
    const lock=await page.evaluate(()=>document.pointerLockElement===document.querySelector("canvas"));
    assert.equal(lock,!compat);
    assert.ok(Math.hypot(...aim.front.slice(0,2))<.035,JSON.stringify(aim));
    assert.ok(Math.hypot(...aim.rear.slice(0,2))<.035,JSON.stringify(aim));
    await capture("ads");
    await page.evaluate(()=>frameOfNextShot());
    await page.keyboard.press("KeyF");
    await page.waitForFunction(()=>window.freezeCombatFrame);
    await capture("discharge");
    const shot=await page.evaluate(()=>combatRead());
    assert.equal(shot.shots,1);
    assert.ok(shot.frozenShot);
    await page.evaluate(()=>{window.freezeCombatFrame=false;});
    await page.keyboard.press("KeyR");
    await page.waitForFunction(()=>combatRead().state==="reload");
    await page.waitForFunction(()=>combatRead().ads<.25);
    await capture("reload");
    await page.keyboard.press("KeyF");
    assert.equal((await page.evaluate(()=>combatRead())).shots,1);
    await page.waitForFunction(()=>combatRead().state==="ready" && !combatRead().refill);
    await page.evaluate(()=>{
      stageClear();
      stageView([1.38,0,-3.65],[1.35,1.31,-5.42],0,[1.35,0,-5.42],0);
    });
    await page.evaluate(()=>aimAtLiveResident());
    await page.keyboard.press("KeyB");
    await page.keyboard.down("KeyF");
    await page.waitForFunction(()=>window.freezeCombatFrame && combatRead().hits>0,{},{timeout:5000});
    await page.keyboard.up("KeyF");
    const liveWound=await page.evaluate(()=>combatRead());
    assert.ok(liveWound.mist>0,JSON.stringify(liveWound));
    await capture("live-wound");
    await page.mouse.up({button:"right"});
    const blood=await page.evaluate(()=>captureBloodFixture());
    assert.ok(blood.mist>=5 && blood.decals>=1,JSON.stringify(blood));
    await capture("validated-spatter-fixture");
    const result=await read();
    assert.match(result.backend,compat ? /^WebGL 2\b/ : /^WebGPU\b/);
    const gpuErrors=await page.evaluate(()=>gpuValidationErrors);
    assert.deepEqual([...errors,...gpuErrors],[]);
    if(profile)writeFileSync(profile,JSON.stringify({backend:result.backend,
      frames:await page.evaluate(()=>window.quartersFrames)}));
    console.log("combat capture",JSON.stringify({aim,shot,liveWound,blood,result}));
  } else {
  if(profile){
    await delay(1700);
    if(process.env.LATCHLIGHT_HOUSE_ENTRY)await page.screenshot({path:process.env.LATCHLIGHT_HOUSE_ENTRY});
    await delay(400);
    await page.evaluate(()=>{window.quartersFrames.length=0;window.benchPhase="foyer-idle";});
    await delay(3200);
  }
  if (film) await delay(650);
  if(!profile && process.env.LATCHLIGHT_HOUSE_ENTRY)await page.screenshot({path:process.env.LATCHLIGHT_HOUSE_ENTRY});
  assert.equal((await read()).automatic,false);
  if(film || profile) {
    if(profile)await page.evaluate(()=>window.benchPhase="foyer-fire");
    await page.keyboard.down("KeyF");await delay(470);await page.keyboard.up("KeyF");
    assert.equal((await read()).shots,1);
    await delay(300);await page.keyboard.press("KeyB");
    await page.keyboard.down("KeyF");await delay(365);await page.keyboard.up("KeyF");
    assert.ok((await read()).shots>=3);
    await delay(420);await page.keyboard.press("KeyB");
    if(profile)await page.evaluate(()=>window.benchPhase="");
  }
  const atEntry=(await read()).shots;
  if(atEntry)console.log("first-report",JSON.stringify(await page.evaluate(()=>takeEvents.find(e=>e.event==="shot"))));
  await page.keyboard.down("KeyW");
  await page.waitForFunction(()=>readHouse().z<4.25,null,{timeout:18000});
  await page.keyboard.press("Space");
  await page.waitForFunction(()=>readHouse().height>.39,null,{timeout:5000});
  await page.waitForFunction(()=>readHouse().z<3.35,null,{timeout:6000});
  await page.keyboard.up("KeyW");
  assert.equal((await read()).shots,atEntry);
  if(!film && !profile && !zeroKill){
    await page.keyboard.press("KeyF");
    await page.waitForFunction(()=>readHouse().shots===1);
  }
  if(process.env.LATCHLIGHT_HOUSE_STILL)await page.waitForTimeout(215);
  if(process.env.LATCHLIGHT_HOUSE_STILL)await page.screenshot({path:process.env.LATCHLIGHT_HOUSE_STILL});
  async function arrive(goal,target,evadeOnly=false) {
    await page.evaluate(({goal,target,evadeOnly})=>window.go(goal,target==="radio"?RADIO_POINT:DOOR_POINT,false,evadeOnly),
      {goal,target,evadeOnly});
    for(let i=0;i<230;i++){
      await delay(380);
      const s=await read();
      if(i%15===0)console.log("route",target,s);
      if(s.prompt===target && (target!=="radio" || await page.evaluate(()=>window.receiverClear))){
        await page.evaluate(()=>stopDriver());
        return;
      }
      assert.equal(s.mode,"play",JSON.stringify(s));
    }
    throw Error("Route stalled "+JSON.stringify(await read()));
  }
  await page.evaluate(()=>goToBreaker());
  await page.waitForFunction(()=>readHouse().prompt==="breaker",null,{timeout:18000});
  await page.evaluate(()=>{stopDriver();aimFixture("breaker",true);});
  await page.waitForFunction(()=>readHouse().prompt==="");
  await page.keyboard.press("KeyE");
  assert.equal((await page.evaluate(()=>readPower())).on,false,"looking away cannot throw the breaker");
  await page.evaluate(()=>aimFixture("breaker"));
  await page.waitForFunction(()=>readHouse().prompt==="breaker");
  await page.waitForFunction(()=>document.querySelector("#prompt").textContent.includes("[E]"));
  await page.keyboard.press("KeyE");
  await page.evaluate(()=>aimMonitor());
  await page.waitForFunction(()=>readActs().interference && readPower().frames>0);
  const scare=await page.evaluate(()=>({state:readActs(),actor:readHouse().actors[0],events:actEvents.slice()}));
  assert.equal(scare.state.act,2);
  assert.equal(scare.actor.state,"cctv-pass");
  assert(scare.state.scareAge>=.55 && scare.state.scareAge<=.90);
  assert(Math.hypot(...scare.state.velocity)>1);
  assert(scare.events.some(event=>event.type==="crt"));
  await captureAct("act1-breaker-crt-scare");
  await page.waitForFunction(()=>readPower().frames>1 && readPower().fixtures.slice(0,4).every(n=>n>1),
    null,{timeout:15000});
  const mainsOnline=await page.evaluate(()=>readPower());
  assert.equal(mainsOnline.on,true);
  assert.notDeepEqual(mainsOnline.lever,initialPower.lever);
  if(mainsOnline.modular) assert.ok(Math.abs(mainsOnline.leverX-1.65)<.001);
  assert.deepEqual(mainsOnline.events.slice(0,2),["door-slam","ballast-arc"]);
  await page.waitForFunction(()=>actEvents.some(event=>event.type==="cart-roll" && event.actor==="downstairs_custodian"));
  await page.waitForFunction(()=>actEvents.some(event=>event.type==="cart-scrape" && event.actor==="downstairs_custodian"));
  console.log("m4-breaker",JSON.stringify(scare));
  await captureTape("03-breaker-and-live-crt");
  await page.evaluate(()=>aimFixture("breaker"));
  await page.waitForFunction(()=>readHouse().prompt==="breaker");
  await page.keyboard.press("KeyE");
  await page.waitForFunction(()=>!readPower().on && !readPower().frames && readPower().fixtures[0]===0);
  assert.deepEqual((await page.evaluate(()=>readPower())).lever,initialPower.lever);
  await page.keyboard.press("KeyE");
  await page.waitForFunction(()=>readPower().fixtures[0]>1);
  assert.equal(await page.evaluate(()=>actEvents.filter(event=>event.type==="crt").length),1);
  if (tapeCapture) {
    await page.evaluate(()=>goToCorridor());
    await page.waitForFunction(()=>Math.hypot(readHouse().x-1.02,readHouse().z-2.56)<.24);
    await page.evaluate(()=>{stopDriver();aimFixture("door");});
    await delay(210);
    await captureTape("04-corridor-mains-power");
  }
  await arrive({x:1.50,z:-1.10,y:0},"door");
  await page.evaluate(()=>aimFixture("door"));
  await page.waitForFunction(()=>readyAtDoor());
  if(film)await delay(530);
  await page.keyboard.press("KeyE");
  try {
    await page.waitForFunction(()=>readHouse().doorOpen && readHouse().doorOpening>.85,{},{timeout:15000});
  } catch (error) {
    throw Error("Fire door did not clear the route: "+JSON.stringify(await read()),{cause:error});
  }
  if(film) {
    await page.evaluate(()=>window.go(readHouse(),DOOR_POINT,true));
    await delay(2200);
    await page.evaluate(()=>stopDriver());
  }
  const receiver=await page.evaluate(()=>({...RADIO_POINT,x:RADIO_POINT.x+.55}));
  if (zeroKill) {
    await page.evaluate(goal=>window.go(goal,RADIO_POINT,false,true),receiver);
    try {
      await page.waitForFunction(()=>(readHouse().prompt==="radio" && window.receiverClear) || readHouse().mode!=="play",null,{timeout:45000});
    } catch (error) {
      throw Error("Zero-shot route to the radio stalled: "+JSON.stringify(await read()),{cause:error});
    }
    await page.evaluate(()=>stopDriver());
  } else {
    if (actCapture) {
      await page.evaluate(()=>window.go({x:1.04,y:0,z:1.92},DOOR_POINT,false,true));
      await page.waitForFunction(()=>readHouse().z>1.62 && readHouse().actors[0].position[2]>-.68,null,{timeout:12000});
      await page.evaluate(()=>window.go(readHouse(),DOOR_POINT,true));
      await page.waitForFunction(()=>takeEvents.some(e=>e.event==="wound"),null,{timeout:18000});
      await page.evaluate(()=>frameWound());
      await delay(145);
      await captureAct("act2-corridor-combat");
      await page.evaluate(()=>window.go(readHouse(),DOOR_POINT,true));
      await page.waitForFunction(()=>readHouse().actors[0].hp===0 || readHouse().mode!=="play",null,{timeout:12000});
      assert.equal((await read()).actors[0].hp,0,JSON.stringify(await read()));
      await page.evaluate(goal=>window.go(goal,RADIO_POINT,false,true),receiver);
      try {
        await page.waitForFunction(()=>readHouse().y>1 && readHouse().y<2.2,null,{timeout:18000});
        await page.evaluate(()=>frameStairs());
        await page.waitForFunction(()=>staffOnStairs(),null,{timeout:14000});
      } catch (error) {
        throw Error("Stair encounter capture stalled: "+JSON.stringify(await page.evaluate(()=>({house:readHouse(),acts:readActs(),events:actEvents}))),{cause:error});
      }
      await captureAct("act2-stairwell-encounter");
    }
    await arrive(receiver,"radio");
  }
  if(process.env.LATCHLIGHT_HOUSE_RADIO)await page.screenshot({path:process.env.LATCHLIGHT_HOUSE_RADIO});
  if(film)await delay(480);
  let lock;
  for(let attempt=0;attempt<3;attempt++){
    if(attempt)await arrive(receiver,"radio",zeroKill);
    await page.keyboard.down("KeyE");
    try {
      if(actCapture){
        await page.waitForFunction(()=>readActs().tuning>.14,null,{timeout:4000});
        await captureAct("act3-radio-tune-contact");
      }
      await page.waitForFunction(()=>readActs().radio==="transmitting" || readActs().radio==="blocked" ||
        readHouse().mode!=="play" || !receiverOperating(),null,{timeout:8000});
    } catch (error) {
      if (attempt===2) throw Error("Radio hold stalled: "+JSON.stringify(await page.evaluate(()=>({house:readHouse(),acts:readActs()}))),{cause:error});
    } finally {
      await page.keyboard.up("KeyE");
    }
    lock=await page.evaluate(()=>({state:readActs(),house:readHouse(),stamp:actEvents.find(event=>event.type==="lock")?.elapsed}));
    if(lock.stamp!==undefined)break;
    assert.equal(lock.house.mode,"play",JSON.stringify(lock));
    console.log("radio interrupted; returning to the desk",lock.house.x,lock.house.z,lock.house.armor);
  }
  assert.equal(lock.state.act,3,"Receiver never tuned: "+JSON.stringify(lock));
  assert.equal(lock.house.mode,"play");
  if (zeroKill) {
    assert.equal(lock.house.shots,0);
    assert.equal(lock.house.eliminated,0);
    assert.equal(lock.state.radio,"blocked");
    assert(lock.house.actors.every(actor=>actor.hp>0 && actor.calledToGallery),JSON.stringify(lock));
    await page.evaluate(()=>evadeGallery());
    await page.waitForFunction(start=>readHouse().elapsed-start>15.25 || readHouse().mode!=="play",lock.stamp,{timeout:24000});
    const blocked=await page.evaluate(()=>({state:readActs(),house:readHouse(),events:actEvents}));
    console.log("m4-zero-kill",JSON.stringify({lock,blocked}));
    assert.equal(blocked.house.mode,"play");
    assert.equal(blocked.house.shots,0);
    assert.equal(blocked.house.eliminated,0);
    assert.equal(blocked.state.radio,"blocked");
    assert.equal(blocked.state.remaining,12);
    assert(blocked.house.actors.every(actor=>actor.reachedGallery),JSON.stringify(blocked));
    assert(blocked.events.some(event=>event.type==="interference"));
    assert.equal(await page.locator("#archive-time").isVisible(),false);
  } else {
  if (actCapture) {
    await page.evaluate(()=>document.body.dataset.bodycamHud="1");
    await page.waitForFunction(()=>document.querySelector("#radio-status").textContent);
    await captureAct("act3-radio-tune-holdout");
    await page.evaluate(()=>document.body.dataset.bodycamHud="0");
  }
  if (lock.state.radio==="blocked") {
    await page.evaluate(()=>window.go(readHouse(),RADIO_POINT,true));
    await page.waitForFunction(()=>readActs().radio==="transmitting" || readHouse().mode!=="play",null,{timeout:45000});
    await page.evaluate(()=>stopDriver());
  }
  await page.waitForFunction(()=>readActs().radio==="transmitting");
  await page.evaluate(()=>document.querySelector("#world").dispatchEvent(new MouseEvent("mousedown",{button:2,bubbles:true})));
  await page.waitForFunction(()=>combatRead().ads>.5);
  assert.equal((await page.evaluate(()=>readActs())).radio,"transmitting");
  await page.evaluate(()=>document.querySelector("#world").dispatchEvent(new MouseEvent("mouseup",{button:2,bubbles:true})));
  await page.keyboard.down("KeyW");
  await delay(280);
  await page.keyboard.up("KeyW");
  await page.waitForFunction(()=>readHouse().mode!=="play",null,{timeout:16000});
  const win=await read();
  const radioEvents=await page.evaluate(()=>actEvents.filter(event=>["lock","resume","carrier","end"].includes(event.type)));
  const transmission=radioEvents.at(-1).elapsed-(radioEvents.find(event=>event.type==="resume")?.elapsed ?? lock.stamp);
  assert(transmission>=11.98 && transmission<12.15,JSON.stringify(radioEvents));
  assert.equal(win.mode,"win","Receiver never completed: "+JSON.stringify(win));
  assert(Math.hypot(win.x-lock.house.x,win.z-lock.house.z)>.04,"player can move during automated transmission");
  console.log("m4-transmission",JSON.stringify({lock:lock.state,transmission,events:radioEvents}));
  await page.waitForFunction(()=>document.querySelector("#archive-time").dateTime.length>0);
  await delay(380);
  assert.equal(await page.locator("#pause").isVisible(),false);
  await captureTape("06-footage-archived");
  await captureAct("act3-footage-archived");
  console.log("win",win);
  const upperFrames=await page.evaluate(()=>window.upperFrameSummary());
  console.log("first-upper-floor",JSON.stringify(upperFrames));
  if(uncapped) {
    const frames=await page.evaluate(()=>routeFrameSummary());
    console.log("native-route-frames",JSON.stringify(frames));
    assert.deepEqual(frames.canvas,[1920,1080]);
    assert.equal(frames.worldScale,1);
    assert.ok(frames.fps>=60,JSON.stringify(frames));
  }
  assert.ok(upperFrames.reached && upperFrames.samples>0);
  if(m3Audit) {
    const projection=await page.evaluate(()=>window.m3WoundTimings);
    assert(projection?.length>0);
    assert(Math.max(...projection)<.5,JSON.stringify(projection));
    console.log("m3-wound-projection-ms",JSON.stringify({max:Math.max(...projection),samples:projection}));
    assert.equal(upperFrames.threeSlotHitches,0,JSON.stringify(upperFrames));
    assert(upperFrames.worst.ms<=1000/30+.2,JSON.stringify(upperFrames));
    const combat=await page.evaluate(()=>window.upperCombatSummary());
    assert(combat.samples>0);
    console.log("m3-upper-combat-ms",JSON.stringify(combat));
    if(climbBudget){
      assert(combat.worst.ms<4,JSON.stringify(combat));
      assert.equal(upperFrames.meanFps.toFixed(2),"60.00",JSON.stringify(upperFrames));
      assert.equal(upperFrames.missedSlots,0,JSON.stringify(upperFrames));
      assert(upperFrames.p95Ms<=16.85,JSON.stringify(upperFrames));
    }
  }
  if(upperFrameLimit)assert.ok(upperFrames.worst.ms<upperFrameLimit,
    "Upper-floor frame budget exceeded: "+JSON.stringify(upperFrames.worst));
  const blood=await page.evaluate(()=>impactSurfaces());
  console.log("scene-blood",JSON.stringify(blood));
  assert.ok(blood.sceneMarks>0);
  await page.evaluate(()=>checkHouseSolids());
  if(profile)writeFileSync(profile,JSON.stringify({
    backend:win.backend,frames:await page.evaluate(()=>window.quartersFrames),
  }));
  const events=await page.evaluate(()=>takeEvents);
  const firstRifle=events.find(e=>e.event==="shot" && e.rifle);
  assert.ok(firstRifle && firstRifle.ahead>.4 && firstRifle.bore>.8,"the on-screen muzzle and its flash point forward");
  console.log("contact-frames",JSON.stringify(events.filter(e=>e.event==="frame-delay"||e.artMs!==undefined).map(e=>[e.event,Math.round((e.t-events[0].t)*1000),e.ms??e.artMs,e.id,e.region,e.stage])));
  assert.match(win.backend,compat ? /^WebGL 2\b/ : /^WebGPU\b/);
  assert.equal(win.reports,win.shots);
  assert.equal(win.flashes,win.shots);
  assert.equal(win.kicks,win.shots);
  assert.equal(win.samples.length,win.shots);
  assert.ok(win.samples.every((take,i)=>!i || take!==win.samples[i-1]));
  assert.equal(win.contacts,win.hits);
  assert.equal(win.eliminated,2);
  assert.equal(win.headKills+win.torsoKills,win.eliminated);
  assert.ok(win.hits>0);
  assert.equal(await page.evaluate(()=>phantomSteps()),0);
  await page.keyboard.up("KeyE");
  if(stopFilm){
    console.log("events",JSON.stringify(await page.evaluate(()=>takeEvents.map(e=>({...e,t:+(e.t-window.takeStart).toFixed(3)})))));
    await delay(1600); renderFilm=await stopFilm(film);
  }
  assert.equal(await page.locator("#title").textContent(),language==="en"
    ?"● REC STOPPED // FOOTAGE ARCHIVED — UNIT 01":"● 记录停止 // 录像已归档 - 01 号");
  let firstTakeAudio;
  if (audioReport) firstTakeAudio = await page.evaluate(async () => ({
    ...m2Audio, ...m2AudioStatus(), acts: actEvents, meter: await readGameplayAudioMeter(),
  }));
  let preReplay;
  if(m3Audit){
    preReplay=await page.evaluate(()=>{
      seedReplayGesture();
      return readM3ReplayState();
    });
    assert.equal(preReplay.gesture,"radio");
    assert(preReplay.wounds.some(count=>count>0),JSON.stringify(preReplay));
    assert.equal(preReplay.ragdolls,2);
    assert(preReplay.decals>0,JSON.stringify(preReplay));
  }
  await page.locator("#start").click();
  assert.equal((await read()).doorOpen,false);
  assert.equal((await page.evaluate(()=>readPower())).on,false);
  assert.deepEqual(await page.evaluate(()=>readActs()),initialAct);
  assert.ok(await page.evaluate(()=>cleanQuarters()));
  if(m3Audit){
    const replay=await page.evaluate(()=>readM3ReplayState());
    assert.deepEqual(replay,{gesture:null,radioHeld:false,radioContacted:false,wounds:[0,0],ragdolls:0,decals:0,particles:0});
    console.log("m3-replay",JSON.stringify({before:preReplay,after:replay}));
  }
  if (audioReport) {
    await delay(450);
    const replay = await page.evaluate(() => ({
      impacts: m2Audio.impacts.length, ...m2AudioStatus(),
    }));
    writeFileSync(audioReport, JSON.stringify({ ...firstTakeAudio, replay }, null, 2));
    assert.deepEqual(firstTakeAudio.failed, []);
    assert.ok(firstTakeAudio.meter.samples > 0 && firstTakeAudio.meter.peak > 0);
    assert.equal(firstTakeAudio.meter.clipped, 0);
    assert(firstTakeAudio.meter.truePeakDb<=-1.5,JSON.stringify(firstTakeAudio.meter));
    for (const cue of [/boot-/, /flesh-/, /body-drop-/])
      assert(firstTakeAudio.cues.some(({ name, gain }) => cue.test(name) && gain > 0), cue.toString());
    assert.equal(replay.impacts, firstTakeAudio.impacts.length);
    assert(replay.running);
  }
  await page.evaluate(()=>checkCrackedWindow());
  assert.equal((await read()).shots,0);
  assert.equal((await read()).automatic,false);
  assert.equal(await page.locator(".bodycam-mag").getAttribute("data-show"),null);
  await page.keyboard.press("KeyR");
  assert.equal(await page.locator(".bodycam-mag").getAttribute("data-show"),"");
  assert.equal((await read()).rounds,24);
  await page.keyboard.press("Escape");
  await page.waitForFunction(()=>readHouse().mode==="pause");
  await captureTape("05-recorder-pause");
  await page.locator("#camera-hud").check();
  assert.equal(await page.locator("body").getAttribute("data-bodycam-hud"),"1");
  await page.selectOption("#language",opposite);
  assert.ok(opposite==="en" ? !/\p{Script=Han}/u.test(await page.locator("#description").innerText()) :
    /\p{Script=Han}/u.test(await page.locator("#description").innerText()));
  await page.selectOption("#language",language);
  await page.keyboard.press("Escape");
  await page.waitForFunction(()=>readHouse().mode==="play");
  assert.deepEqual(await hudVisibility(),Array(5).fill("visible"));
  await page.waitForFunction(()=>combatRead().state==="ready");
  if(process.env.LATCHLIGHT_HOUSE_COMPAT)await page.mouse.move(360,260);
  await page.mouse.down();await page.keyboard.down("KeyF");await delay(420);
  assert.equal((await read()).shots,1,"one pull while both controls are held");
  await page.keyboard.press("KeyB");await delay(350);await page.mouse.up();
  assert.equal((await read()).shots,1,"the selector requires a release");
  await page.keyboard.up("KeyF");
  await page.mouse.down();await delay(680);await page.mouse.up();
  const burst=(await read()).shots;
  assert.ok(burst>=4);
  await delay(350);assert.equal((await read()).shots,burst,"release stops automatic fire");
  await page.keyboard.down("KeyF");
  await page.keyboard.press("KeyR");
  const atReload=(await read()).shots;
  await page.waitForFunction(()=>!readHouse().refill);
  await delay(300);assert.equal((await read()).shots,atReload,"refill cannot resume held fire");
  await page.keyboard.up("KeyF");
  await page.keyboard.press("Digit1");
  await page.waitForFunction(()=>readHouse().slot===0 && combatRead().state==="ready");
  for(let index=0;index<2;index++){
    const before=(await read()).shots;
    await page.keyboard.down("KeyF");await delay(420);await page.keyboard.up("KeyF");
    assert.equal((await read()).shots,before+1);
    if(!index)await delay(360);
  }
  const pistol=(await read()).samples.slice(-2);
  assert.ok(pistol.every(take=>take.startsWith("house-sidearm-")));
  assert.notEqual(pistol[0],pistol[1]);
  // Independent menu fixture, after the complete run and its recording.
  await page.evaluate(()=>showDefeatForLanguageCheck());
  await page.waitForFunction(()=>readHouse().mode==="fail");
  assert.equal(await page.locator("#title").textContent(),language==="en"?"● SIGNAL LOST — UNIT 01":"● 信号中断 - 01 号");
  if(process.env.LATCHLIGHT_HOUSE_CHECK_SCALE){
    await page.locator("#start").click();
    await page.keyboard.press("KeyP");
    const quality=await page.locator("#quality").inputValue();
    await page.selectOption("#quality","2");
    assert.deepEqual(await page.evaluate(()=>stressScale()),{wasMirror:true,sheen:true,scales:[.9,1]});
    await page.selectOption("#quality",quality);
    assert.deepEqual(await page.evaluate(()=>attachmentScales()),[1,1]);
  }
  assert.deepEqual(await page.evaluate(()=>window.gpuValidationErrors),[]);
  assert.deepEqual(errors,[]);
  console.log("Replay, classic HUD toggle, trigger handling, and error checks passed.");
  }
  }
  const bindings=await page.evaluate(()=>gpuFragmentTextures);
  if(!compat) assert.ok(bindings.peak>0 && bindings.peak<=(m3Audit?15:16) && bindings.pipelines>0,JSON.stringify(bindings));
  if(m3Audit) {
    assert.deepEqual(warnings,[]);
    assert.deepEqual(errors,[]);
    assert.deepEqual(await page.locator("#world").evaluate(canvas=>[canvas.width,canvas.height]),[1920,1080]);
    console.log("m3-browser-audit", JSON.stringify({warnings,errors,gpu:await page.evaluate(()=>gpuValidationErrors)}));
  }
  console.log("fragment-textures",JSON.stringify(bindings));
} finally {
  if(browser)await browser.close();
  if(host.exitCode===null)host.kill();
  await exited;
}

await renderFilm?.();
