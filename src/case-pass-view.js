import {Object3D,Vector3} from "three/webgpu";
import {caseHandPose} from "./case-roller.js";

const clamp = x => Math.min(1,Math.max(0,x));
const ease = x => { const t=clamp(x); return t*t*(3-2*t); };
const lerp = (a,b,t) => a+(b-a)*t;
const turn = (a,b,t) => a+Math.atan2(Math.sin(b-a),Math.cos(b-a))*t;
const blankPose = () => ({x:0,y:0,z:0,yaw:0});
function blend(out,a,b,t) {
  out.x=lerp(a.x,b.x,t); out.y=lerp(a.y,b.y,t); out.z=lerp(a.z,b.z,t);
  out.yaw=turn(a.yaw,b.yaw,t);
}

// Close the original hinge and lift its real bail in its original bearings. The
// two contact sockets are on the scanned crossbar, 92 mm apart before scaling.
export function prepareCaseHandle(model) {
  const lid=model.getObjectByName("metal_toolbox_lid");
  const handle=model.getObjectByName("metal_toolbox_handle");
  lid.rotation.x=0;
  handle.rotation.x=Math.PI/2;
  model.updateMatrixWorld(true);
  return [-1,1].map((sign,i) => {
    const local=new Vector3(sign*.046,.0067,-.0392);
    // A plain transform records the actual contact without duplicating a mesh.
    const marker=new Object3D();
    marker.name=i ? "Case receiving grip" : "Case offering grip";
    marker.position.copy(local);
    handle.add(marker);
    return handle.localToWorld(local);
  });
}

export function casePassView(grips) {
  const box=blankPose(), exchange=blankPose(), staged=blankPose(), released=blankPose();
  const gripCenter=grips[0].clone().lerp(grips[1],.5);
  const hands=[0,1].map(()=>({point:new Vector3(),weight:0,heading:0,lean:0}));
  const previous=hands.map(()=>({point:new Vector3(),weight:0,heading:0,lean:0}));
  let epoch, giver, taker, settling=-1, presenting=0, reach=0;
  function clear() {
    giver=taker=undefined; settling=-1; presenting=0; reach=0;
    for(const hand of hands) hand.weight=0;
  }
  function aim(hand, point, yaw) {
    const c=Math.cos(yaw),s=Math.sin(yaw);
    hand.point.set(box.x+c*point.x+s*point.z,box.y+point.y,box.z-s*point.x+c*point.z);
  }
  function update(state,one,two,dt) {
    const cargo=state?.cargo;
    if (state?.epoch!==epoch) {clear(); epoch=state?.epoch;}
    if (state?.stage!=="deliver" || !one || !two || !one.hp || !two.hp ||
        cargo?.carrier==null || cargo.roller || cargo.docking || cargo.finalCourier!=null) {
      clear(); return null;
    }
    const pass=cargo.pass, active=pass && (pass.offering || pass.accepting);
    if (active && (pass.from!==giver || pass.to!==taker)) clear();
    if (!active && giver===undefined) return null;
    const fromId=active ? pass.from : giver, toId=active ? pass.to : taker;
    const from=one.id===fromId ? one : two, to=one.id===toId ? one : two;
    const start=caseHandPose(from), finish=caseHandPose(to);
    const dx=to.x-from.x,dz=to.z-from.z,length=Math.max(.001,Math.hypot(dx,dz));
    const fx=dx/length,fz=dz/length;
    const giverHand=hands[fromId],takerHand=hands[toId];
    if (active) {
      const newEntry=giver===undefined;
      giver=pass.from; taker=pass.to; settling=-1;
      // Turn the bar across the two palms. Their near hands reach opposite
      // ends without striking each other's fingers at the top of the bail.
      exchange.yaw=Math.atan2(-(.78*fz+.625*fx),.78*fx-.625*fz);
      const c=Math.cos(exchange.yaw), s=Math.sin(exchange.yaw);
      exchange.x=(from.x+to.x)/2-c*gripCenter.x-s*gripCenter.z;
      exchange.z=(from.z+to.z)/2+s*gripCenter.x-c*gripCenter.z;
      exchange.y=lerp(start.y,finish.y,.5)+.19+(!!from.crouch!==!!to.crouch ? .07 : 0);
      const requested=ease(pass.progress/.58);
      reach=requested>=reach ? requested : lerp(reach,requested,1-Math.exp(-13*dt));
      const charge=reach;
      const hold=pass.offering ? 1 : 0;
      presenting=lerp(presenting,hold,1-Math.exp(-13*dt));
      if(newEntry && pass.progress>0) presenting=Math.max(presenting,charge);
      // A lone courier raises the box in front of their own chest. A lone
      // receiver only opens their hand: cargo does not move under that input.
      const advance=Math.min(.31,length*.31);
      staged.x=from.x+fx*advance+.09*fz;
      staged.z=from.z+fz*advance-.09*fx;
      staged.y=start.y+.13;
      staged.yaw=turn(start.yaw,exchange.yaw,.62);
      blend(box,start,staged,presenting);
      blend(box,box,exchange,charge);
      aim(giverHand,grips[0],box.yaw);
      aim(takerHand,grips[1],box.yaw);
      const receiveTarget=pass.accepting ? 1 : 0;
      giverHand.weight=Math.max(charge,presenting);
      takerHand.weight=lerp(takerHand.weight,receiveTarget,1-Math.exp(-15*dt));
      if (pass.progress>0) takerHand.weight=Math.max(takerHand.weight,charge);
      // While waiting, the receiver extends an empty palm towards their own
      // side of the gap. Both probes coincide with the real rail by mid stroke.
      const wait=1-charge;
      takerHand.point.x=lerp(takerHand.point.x,to.x-fx*Math.min(.32,length*.36)-.11*fz,wait);
      takerHand.point.z=lerp(takerHand.point.z,to.z-fz*Math.min(.32,length*.36)+.11*fx,wait);
      takerHand.point.y=lerp(takerHand.point.y,finish.y+grips[1].y+.11,wait);
      giverHand.lean=takerHand.lean=lerp(.18,.46,ease((length-.78)/.54));
      giverHand.heading=Math.atan2(fx,fz);
      takerHand.heading=Math.atan2(-fx,-fz);
      return box;
    }
    const received=cargo.carrier===taker;
    if (settling<0) {
      settling=0;
      Object.assign(released,box);
      hands.forEach((h,i)=>{previous[i].point.copy(h.point); previous[i].weight=h.weight;});
    }
    settling+=Math.max(0,dt);
    const t=ease(settling/.29);
    blend(box,released,received ? finish : start,t);
    box.y+=.025*Math.sin(Math.PI*t);
    const holding=received ? taker : giver;
    for(const id of [giver,taker]) {
      const h=hands[id];
      if(id===holding) aim(h,grips[id===giver ? 0 : 1],box.yaw);
      else h.point.copy(previous[id].point);
      h.weight=previous[id].weight*(1-ease((settling-(id===holding ? .075 : 0))/.20));
    }
    if(t>=1) {clear(); return null;}
    return box;
  }
  return {update,hand:id=>hands[id]?.weight>.002 ? hands[id] : null};
}
