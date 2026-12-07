import { inYard, YARD_OFFSET, YARD_BOUNDS, yardLayout } from "./yard.js";
import { CABLE_SHOP, BAYS, PARTITIONS, LIFT, PUMP_ROOM } from "./annex.js";
import { GALLERY, ROLLER } from "./transfer-gallery.js";
import { propBounds } from "./prop-bounds.js";
import { DOOR, PROPS, STAIRS } from "./route.js";
export function renderMap(
  canvas,
  player,
  yaw,
  units,
  destination,
  buddy,
  depot,
  guide,
  label = value => value,
  hazard = null,
  rover = null,
) {
  const ctx = canvas.getContext("2d"),
    w = canvas.width,
    h = canvas.height;
  const yard = inYard(player.x, player.z);
  const scale = yard ? Math.min((w-72)/28, (h-58)/36) :
    Math.min((w-65)/40, (h-66)/(LIFT.rear-GALLERY.north));
  const x = yard ? v => w/2 + (v-YARD_OFFSET)*scale : v => 30 + (v+2)*scale;
  const y = yard ? v => h/2 + v*scale : v => 38 + (v-GALLERY.north)*scale;
  ctx.fillStyle = "#23231f";
  ctx.fillRect(0, 0, w, h);
  const ink =
    guide?.focus === "radio"
      ? "#e9bcf4"
      : guide?.focus === "supplies" ? "#c6d8ad"
      : guide?.focus === "buddy"
        ? "#9de8e4"
        : "#ffe1a3";
  if (yard) drawYardGround(ctx, x, y, scale, label);
  else drawFactoryGround(ctx, x, y, scale, label, guide);
  for (const u of units) {
    if (u.hp <= 0) continue;
    ctx.beginPath();
    ctx.arc(x(u.root.position.x), y(u.root.position.z), 4, 0, Math.PI * 2);
    ctx.fillStyle = "#ed9865";
    ctx.fill();
  }
  if (guide?.trail?.length > 1) {
    ctx.save();
    ctx.lineJoin = ctx.lineCap = "round";
    ctx.beginPath();
    for (const [i, point] of guide.trail.entries()) {
      if (i) ctx.lineTo(x(point.x), y(point.z));
      else ctx.moveTo(x(point.x), y(point.z));
    }
    ctx.strokeStyle = "#302e29";
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = ink;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }
  if (guide?.next) {
    const a = x(guide.next.x),
      b = y(guide.next.z);
    ctx.save();
    ctx.strokeStyle = ink;
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.arc(a, b, 12, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
  if (destination) {
    ctx.strokeStyle = "#f8d787";
    ctx.lineWidth = 2;
    ctx.strokeRect(x(destination.x) - 6, y(destination.z) - 6, 12, 12);
  }
  if (depot) {
    const cx = x(depot.x),
      cy = y(depot.z);
    ctx.fillStyle = "#c6d8ad";
    ctx.fillRect(cx - 6, cy - 2, 12, 4);
    ctx.fillRect(cx - 2, cy - 6, 4, 12);
    ctx.textAlign = "left";
    ctx.fillText(label("补给"), cx + 10, cy + 4);
  }
  if (buddy) {
    ctx.fillStyle = buddy.hp ? "#80d5d4" : "#ff916f";
    ctx.beginPath();
    ctx.arc(x(buddy.x), y(buddy.z), 5, 0, 2 * Math.PI);
    ctx.fill();
    if (guide) {
      ctx.strokeStyle = "#192b2c";
      ctx.lineWidth = 2;
      ctx.stroke();
      const close =
        Math.hypot(buddy.x - player.x, buddy.z - player.z) * scale < 18;
      if (close || !buddy.hp || guide.focus === "buddy") {
        ctx.strokeStyle = buddy.hp ? "#90e1df" : "#ffab89";
        ctx.lineWidth = 2.3;
        ctx.beginPath();
        ctx.arc(x(buddy.x), y(buddy.z), 12, 0, 2 * Math.PI);
        ctx.stroke();
      }
      if (!buddy.hp) {
        ctx.strokeStyle = "#442a23";
        ctx.lineWidth = 2;
        const a = x(buddy.x),
          b = y(buddy.z);
        ctx.beginPath();
        ctx.moveTo(a - 3, b);
        ctx.lineTo(a + 3, b);
        ctx.moveTo(a, b - 3);
        ctx.lineTo(a, b + 3);
        ctx.stroke();
      }
    }
  }
  if (rover) {
    const cx = x(rover.x), cy = y(rover.z);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.fillStyle = "#b9def5";
    ctx.strokeStyle = "#19292d";
    ctx.lineWidth = 2;
    ctx.fillRect(-4, -4, 8, 8);
    ctx.font = "bold 10px system-ui";
    ctx.textAlign = "left";
    ctx.strokeText("ROVER", 7, 3);
    ctx.fillText("ROVER", 7, 3);
    ctx.restore();
  }
  if (hazard) {
    const cx = x(hazard.x), cy = y(hazard.z);
    ctx.save();
    ctx.fillStyle = "#361a13";
    ctx.strokeStyle = "#ffa275";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy - 10);
    ctx.lineTo(cx + 9, cy + 7);
    ctx.lineTo(cx - 9, cy + 7);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#ffe8d6";
    ctx.font = "bold 12px system-ui";
    ctx.textAlign = "center";
    ctx.fillText("!", cx, cy + 4);
    ctx.restore();
  }
  if (guide?.focus === "radio") {
    ctx.save();
    ctx.translate(x(guide.target.x), y(guide.target.z));
    ctx.rotate(Math.PI / 4);
    ctx.strokeStyle = "#e9bcf4";
    ctx.lineWidth = 2.5;
    ctx.strokeRect(-7, -7, 14, 14);
    ctx.restore();
  }
  ctx.save();
  ctx.translate(x(player.x), y(player.z));
  ctx.rotate(-yaw);
  ctx.fillStyle = "#e8faff";
  ctx.beginPath();
  ctx.moveTo(0, -9);
  ctx.lineTo(5, 7);
  ctx.lineTo(-5, 7);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawFactoryGround(ctx, x, y, scale, label, guide) {
  function rect(a, b, c, d) {
    ctx.fillStyle = "#555650";
    ctx.fillRect(x(a), y(c), (b - a) * scale, (d - c) * scale);
  }
  rect(-2, 2, -22, 6);
  rect(2, 6, -7.6, -1.4);
  rect(CABLE_SHOP.left, CABLE_SHOP.right, CABLE_SHOP.north, CABLE_SHOP.south);
  rect(-2, 12, 6, 10);
  rect(LIFT.left, LIFT.right, LIFT.front, LIFT.rear);
  rect(PUMP_ROOM.left, PUMP_ROOM.right, PUMP_ROOM.front, PUMP_ROOM.rear);
  rect(GALLERY.left, GALLERY.right, GALLERY.north, GALLERY.south);
  BAYS.forEach(([, l, r, n, s]) => rect(l, r, n, s));
  ctx.lineWidth = 2;
  ctx.strokeStyle = "#d2c7b1";
  for (const e of PARTITIONS) {
    if (e.lintel) continue;
    ctx.beginPath();
    ctx.moveTo(
      x(e.axis === "x" ? e.at : e.lo),
      y(e.axis === "x" ? e.lo : e.at),
    );
    ctx.lineTo(
      x(e.axis === "x" ? e.at : e.hi),
      y(e.axis === "x" ? e.hi : e.at),
    );
    ctx.stroke();
  }
  const pad = PUMP_ROOM.pad;
  ctx.fillStyle = "#343a35";
  ctx.fillRect(x(pad.left), y(pad.front), (pad.right-pad.left)*scale, (pad.rear-pad.front)*scale);
  ctx.textAlign = "center";
  ctx.font = "bold 12px system-ui";
  ctx.fillStyle = "#e4dfca";
  const bedDepth = ROLLER.width * scale;
  ctx.fillStyle = "#929582";
  ctx.fillRect(x(ROLLER.left), y(ROLLER.z) - bedDepth * .5, (ROLLER.right - ROLLER.left) * scale, bedDepth);
  ctx.fillStyle = "#e4dfca";
  ctx.fillText(label("北侧检修廊"), x((GALLERY.left + GALLERY.right) / 2), y(GALLERY.north + 1.35));
  ctx.fillText(label("循环水泵房"), x((pad.left+pad.right)/2), y(12.3));
  if (guide) {
    // Use the same oriented footprints as movement collision.
    for (const prop of PROPS) {
      if (!prop.radius) continue;
      const [halfWidth, halfDepth] = propBounds[prop.model];
      const w = halfWidth * prop.height * scale,
        d = halfDepth * prop.height * scale;
      ctx.save();
      ctx.translate(x(prop.x), y(prop.z));
      ctx.rotate(-prop.yaw);
      ctx.fillStyle = "#383a34";
      ctx.strokeStyle = "#858679";
      ctx.lineWidth = 1;
      ctx.fillRect(-w, -d, 2 * w, 2 * d);
      ctx.strokeRect(-w, -d, 2 * w, 2 * d);
      ctx.restore();
    }
  }
  ctx.font = "600 16px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillStyle = "#f1e8d4";
  for (const [name, l, r, n, s] of BAYS)
    ctx.fillText(label(name), x((l + r) / 2), y(n + 0.95));
  if (guide) {
    function segment(ax, az, bx, bz) {
      ctx.beginPath();
      ctx.moveTo(x(ax), y(az));
      ctx.lineTo(x(bx), y(bz));
      ctx.stroke();
    }
    ctx.strokeStyle = "#d2c7b1";
    ctx.lineWidth = 2;
    segment(-2, -22, -2, 6);
    segment(-2, -22, 2, -22);
    segment(2, -22, 2, DOOR.far);
    segment(2, DOOR.near, 2, CABLE_SHOP.hallDoor[0]);
    segment(2, CABLE_SHOP.hallDoor[1], 2, 6);
    segment(2, -7.6, 6, -7.6);
    segment(2, -1.4, 6, -1.4);
    segment(0.05, -14.2, 2, -14.2);
    ctx.strokeStyle = "#999686";
    ctx.lineWidth = 1;
    for (let i = 0; i <= STAIRS.steps; i++) {
      const z = STAIRS.near + ((STAIRS.far - STAIRS.near) * i) / STAIRS.steps;
      segment(-1.92, z, -0.14, z);
      segment(0.14, z, 1.92, z);
    }
    ctx.strokeStyle = "#d9d1b6";
    ctx.lineWidth = 2.4;
    segment(-1, -16, -1, -21.2);
    segment(-1, -21.2, 1, -21.2);
    segment(1, -21.2, 1, -15.4);
    segment(0.65, -15.9, 1, -15.4);
    segment(1.35, -15.9, 1, -15.4);
    ctx.fillStyle = "#efe6d0";
    ctx.textAlign = "left";
    ctx.font = "bold 16px system-ui";
    ctx.fillText(label("2F"), x(2.35), y(-15.35));
    ctx.textAlign = "center";
    ctx.fillText(label("值班室"), x(4.1), y(-2.05));
  } else ctx.fillText(label("ROVER"), x(0.2), y(-19));
  ctx.save();
  ctx.textAlign = "center";
  ctx.translate(x(4.22), y(2.3));
  ctx.rotate(-Math.PI / 2);
  ctx.font = "12px system-ui";
  ctx.fillText(label("电缆检修间"), 0, 0, 6.4 * scale);
  ctx.restore();
  ctx.fillText(label("联络廊"), x(4), y(9));
}

function drawYardGround(ctx, x, y, scale, label) {
  const xx = local => x(local + YARD_OFFSET);
  ctx.fillStyle = "#41443d";
  ctx.fillRect(x(YARD_BOUNDS.left), y(-18), 28*scale, 36*scale);
  ctx.strokeStyle = "#858679";
  for (const rail of [-.72,.72]) {
    ctx.beginPath();ctx.moveTo(xx(rail),y(-18));ctx.lineTo(xx(rail),y(18));ctx.stroke();
  }
  ctx.fillStyle = "#646756";
  ctx.fillRect(xx(3.3), y(-11.7), 9.4*scale, 24.9*scale);
  for (const deck of yardLayout.walk.slice(1)) {
    ctx.fillStyle = deck.name.includes("cross") ? "#827d68" : "#797866";
    ctx.beginPath();
    for (const [i,[px,pz]] of deck.xz.entries()) {
      if (i) ctx.lineTo(xx(px),y(pz)); else ctx.moveTo(xx(px),y(pz));
    }
    ctx.closePath();ctx.fill();
  }
  for (const solid of yardLayout.solids) {
    const [l,r,n,s] = solid.rect;
    ctx.fillStyle = solid.name.startsWith("Wagon socket") ? "#b69a7a" : "#989688";
    ctx.fillRect(xx(l),y(n),Math.max(1,(r-l)*scale),Math.max(1,(s-n)*scale));
  }
  ctx.textAlign="center";ctx.font="bold 12px system-ui";ctx.fillStyle="#f6eedb";
  for (const [text,px,pz] of [["西侧高台",-8.5,-3.3],["东装卸棚",8.3,-7],["北侧集合门",5.8,-18.6],["编组场货梯",-2.1,19.2]])
    ctx.fillText(label(text),xx(px),y(pz));
}
