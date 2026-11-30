import {MathUtils, Quaternion, Vector3} from "three/webgpu";

const positions = ["Index","Middle","Ring","Pinky"];
const spreadByFinger = [.19,.04,-.10,-.25];

function localAxis(joint,axis) {
  return axis.clone().applyQuaternion(joint.getWorldQuaternion(new Quaternion()).invert()).normalize();
}
function position(joint) {
  return joint.getWorldPosition(new Vector3());
}
function fitHand(bones,side,index) {
  const prefix = side === 1 ? "Left" : "Right";
  const legacy = "Base_Human"+(side === 1 ? "L" : "R")+"Arm";
  const bone = (a,b) => bones.get(index === 0 ? prefix+"Hand"+a : legacy+b);
  const palm = bone("","Palm");
  const fingers = positions.map((name,i)=>[1,2,3].map(n=>bone(name+n,"Digit"+(i+2)+n)));
  if (!palm || fingers.some(chain=>chain.some(j=>!j))) return null;
  const digit = fingers[1].map(position);
  const along = digit[0].clone().sub(position(palm)).normalize();
  const across = position(fingers[0][0]).sub(position(fingers[3][0])).normalize();
  const inward = new Vector3().crossVectors(along,across).normalize();
  // The two rigs use different bone-local axes. The bend already present in
  // the middle finger disambiguates the palm side on each mirrored hand.
  const tilt = digit[2].clone().sub(digit[1]).normalize()
    .sub(digit[1].clone().sub(digit[0]).normalize());
  if(inward.dot(tilt)<0) inward.negate();
  const rows = fingers.map(([mcp,pip,dip])=>{
    const first=position(pip).sub(position(mcp)).normalize();
    const end=position(dip).sub(position(pip)).normalize();
    const flex = first.clone().cross(inward).normalize();
    return {
      mcp,pip,curl:localAxis(mcp,flex),knuckle:localAxis(pip,end.clone().cross(inward)),
      spread:localAxis(mcp,first.clone().cross(across)),straighten:Math.min(.35,first.angleTo(end)*.82),
      mcpBase:new Quaternion(),pipBase:new Quaternion(),
    };
  });
  const thumb=bone("Thumb1","Digit11"),thumbNext=bone("Thumb2","Digit12");
  const thumbAxis=thumb && thumbNext ? localAxis(thumb,position(thumbNext).sub(position(thumb)).cross(across)) : null;
  return {side,rows,thumb,thumbAxis,thumbBase:new Quaternion()};
}

export function infectedFingers(bones,index) {
  const byName=new Map(bones.map(b=>[b.name,b]));
  const hands=[fitHand(byName,1,index),fitHand(byName,-1,index)].filter(Boolean);
  const lead = index===0 ? 1 : -1;
  let applied=false;
  function restore() {
    if (!applied) return;
    for(const h of hands) {
      for(const f of h.rows) {f.mcp.quaternion.copy(f.mcpBase); f.pip.quaternion.copy(f.pipBase);}
      if(h.thumbAxis) h.thumb.quaternion.copy(h.thumbBase);
    }
    applied=false;
  }
  function pose(clip,phase,weight) {
    if (weight<.0001 || (clip!=="walk" && clip!=="run" && clip!=="attack")) return;
    for(const h of hands) {
      const leadHand=h.side===lead;
      let thumbOpening=0;
      for(let i=0;i<h.rows.length;i++) {
        const f=h.rows[i];
        if(!applied) {f.mcpBase.copy(f.mcp.quaternion);f.pipBase.copy(f.pip.quaternion);}
        let flexion,bend,spread;
        if(clip==="attack") {
          // The index uncurls first. The last two fingers catch up during
          // extension and close around the empty space after the hand passes.
          const offset=.022*i;
          const opening=MathUtils.smootherstep(phase,.06+offset,.34+offset)
            *(1-MathUtils.smootherstep(phase,.47+offset,.62+offset));
          const closing=MathUtils.smootherstep(phase,.445+offset,.67+offset)
            *(1-MathUtils.smootherstep(phase,.78,.995));
          const drive=leadHand ? 1 : .34;
          flexion=drive*(-.17*opening+(.52+.065*i)*closing);
          bend=drive*(-f.straighten*opening+(.54+.07*i)*closing);
          spread=drive*spreadByFinger[i]*(opening-.18*closing);
          if(i===0) thumbOpening=drive*(.19*opening-.15*closing);
        } else {
          const swing=.5+.5*Math.cos(phase*Math.PI*2+(h.side===1 ? 0 : Math.PI)-.22*i);
          const load=clip==="run" ? 1 : .65;
          flexion=load*(.055+.14*swing)*(1+.11*i);
          bend=load*(.045+.18*swing)*(1+.12*i);
          spread=spreadByFinger[i]*.12*(1-swing);
        }
        f.mcp.rotateOnAxis(f.curl,flexion*weight);
        f.mcp.rotateOnAxis(f.spread,spread*weight);
        f.pip.rotateOnAxis(f.knuckle,bend*weight);
      }
      if(h.thumbAxis) {
        if(!applied) h.thumbBase.copy(h.thumb.quaternion);
        h.thumb.rotateOnAxis(h.thumbAxis,thumbOpening*weight);
      }
    }
    applied=true;
  }
  return {pose,restore};
}
