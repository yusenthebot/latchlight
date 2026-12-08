import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import {
  closeSync,
  constants,
  copyFileSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { readSavedHistory } from "./action-history.mjs";
import { LOADOUT } from "../src/loadout.js";
import { YARD_ENTRY } from "../src/yard.js";
import { canStep, nearTerminal } from "../src/route.js";

const require = createRequire(import.meta.url);
const checkpointLock = ".checkpoint-lock.sqlite";

function saveDirectory() {
  if (process.env.LATCHLIGHT_SAVE_DIR) return process.env.LATCHLIGHT_SAVE_DIR;
  const home = homedir();
  if (process.platform === "darwin") return join(home, "Library", "Application Support", "Latchlight");
  if (process.platform === "win32") return join(process.env.LOCALAPPDATA || join(home, "AppData", "Local"), "Latchlight");
  return join(process.env.XDG_DATA_HOME || join(home, ".local", "share"), "latchlight");
}

// An OS-backed SQLite write lock is released even if the host crashes.
// The JSON slots stay independently readable during a save.
function withCheckpointLock(directory, write) {
  const { DatabaseSync } = require("node:sqlite");
  const lock = new DatabaseSync(join(directory, checkpointLock));
  try {
    try {
      lock.exec("BEGIN IMMEDIATE");
    } catch (error) {
      if (error.errcode === 5 || error.errcode === 6)
        throw Object.assign(Error("另一个房间正在保存"), { code: "CHECKPOINT_BUSY", cause: error });
      throw error;
    }
    write();
  } finally {
    lock.close();
  }
}

const whole = (n, min = 0, max = Number.MAX_SAFE_INTEGER) =>
  Number.isSafeInteger(n) && n >= min && n <= max;
function parseRecord(data) {
  function check(ok) {
    if (!ok) throw Error("无法识别安全屋存档");
  }
  const yard = data?.version === 2 && data.map === "night-yard";
  check(
    (yard || (data?.version === 1 && data.map === "blackout-east")) &&
      Number.isSafeInteger(data.savedAt) &&
      data.savedAt > 0 &&
      Number.isFinite(new Date(data.savedAt).getTime()),
  );
  check(
    Number.isFinite(data.clock) &&
      data.clock >= 0 &&
      Array.isArray(data.crew) &&
      data.crew.length === 2,
  );
  const crew = data.crew.map((p) => {
    check(
      p &&
        [p.x, p.z, p.yaw].every(Number.isFinite) &&
        (p.pitch === undefined || (Number.isFinite(p.pitch) && Math.abs(p.pitch) <= 1.36)) &&
        (p.lamp === undefined || typeof p.lamp === "boolean") &&
        (yard ? Math.hypot(p.x - YARD_ENTRY.x, p.z - YARD_ENTRY.z) <= 1.4 : nearTerminal(p)) &&
        canStep(p, p.x, p.z) &&
        whole(p.hp, 1, 100) &&
        whole(p.slot, 0, 1),
    );
    check(
      Array.isArray(p.ammo) &&
        p.ammo.length === 2 &&
        p.ammo.every((n, i) => whole(n, 0, LOADOUT[i].capacity)),
    );
    check(
      Array.isArray(p.reserve) &&
        p.reserve.length === 2 &&
        p.reserve.every((n) => whole(n, 0, 1000)),
    );
    check(
      typeof p.collected === "boolean" &&
        whole(p.patches) &&
        whole(p.kills) &&
        whole(p.deaths),
    );
    const {
      x,
      z,
      yaw,
      hp,
      slot,
      ammo,
      reserve,
      collected,
      patches,
      kills,
      deaths,
    } = p;
    return {
      x,
      z,
      yaw,
      pitch: p.pitch ?? 0,
      lamp: p.lamp ?? false,
      hp,
      slot,
      ammo: [...ammo],
      reserve: [...reserve],
      collected,
      patches,
      kills,
      deaths,
    };
  });
  check(
    canStep(crew[0], crew[0].x, crew[0].z, [
      { hp: crew[1].hp, root: { position: crew[1] } },
    ]),
  );
  check(Array.isArray(data.damage) && data.damage.length <= (yard ? 0 : 1024));
  let previous = 0;
  const damage = data.damage.map((e) => {
    check(
      e &&
        whole(e.eid, previous + 1) &&
        Number.isFinite(e.at) &&
        e.at >= 0 &&
        e.at <= data.clock &&
        [null, "stone", "metal", "wood", "infected"].includes(e.surface),
    );
    check(
      [e.origin, e.point, e.normal].every(
        (v) =>
          Array.isArray(v) &&
          v.length === 3 &&
          v.every((n) => Number.isFinite(n) && Math.abs(n) <= 256),
      ),
    );
    previous = e.eid;
    return {
      eid: e.eid,
      at: e.at,
      origin: [...e.origin],
      point: [...e.point],
      normal: [...e.normal],
      surface: e.surface,
    };
  });
  return {
    version: data.version,
    map: data.map,
    ...(data.history === undefined ? {} : {history:readSavedHistory(data.history, yard ? 3 : 2)}),
    savedAt: data.savedAt,
    clock: data.clock,
    crew,
    damage,
  };
}

function readSlot(path) {
  try {
    const info = statSync(path);
    if (!info.isFile() || info.size > 524288)
      throw Error("安全屋存档格式异常");
    const bytes = readFileSync(path);
    return { record: parseRecord(JSON.parse(bytes)), bytes };
  } catch (error) {
    return error.code === "ENOENT" ? {} : { error };
  }
}

export function checkpointStore(directory = saveDirectory()) {
  const primary = join(directory, "厂区安全屋.json");
  const backup = join(directory, "厂区安全屋备用.json");

  function replace(path, bytes, slot, beforeCommit) {
    const temp = join(directory, "." + randomUUID() + ".tmp");
    const fd = openSync(temp, "wx", 0o600);
    try {
      try {
        writeFileSync(fd, bytes);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      beforeCommit?.();
      let archive;
      if (slot.error) {
        if (!statSync(path).isFile()) throw Error("存档位置不是普通文件");
        archive = join(directory, "原存档-" + randomUUID() + ".bak");
        copyFileSync(path, archive, constants.COPYFILE_EXCL);
      }
      try {
        renameSync(temp, path);
      } catch (error) {
        // The original is still in place. A retry must not create duplicate archives.
        if (archive) unlinkSync(archive);
        throw error;
      }
      if (process.platform !== "win32") {
        const dirfd = openSync(directory, "r");
        try {
          fsyncSync(dirfd);
        } finally {
          closeSync(dirfd);
        }
      }
    } finally {
      try {
        unlinkSync(temp);
      } catch (err) {
        if (err.code !== "ENOENT") throw err;
      }
    }
  }

  return {
    read() {
      const latest = readSlot(primary);
      if (latest.record) return { record: latest.record, warning: null };
      const previous = readSlot(backup);
      if (previous.record)
        return { record: previous.record, recovered: true, warning: null };
      const error = latest.error || previous.error;
      if (error) console.warn("安全屋读取失败", error.message);
      return {
        record: null,
        warning: error ? "房主未能读取安全屋存档。可以从第一章开始。" : null,
      };
    },
    write(value) {
      const record = parseRecord(value);
      const bytes = Buffer.from(JSON.stringify(record));
      // Match the reader's byte limit before either generation is touched.
      if (bytes.length > 524288) throw Error("安全屋存档过大");
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      withCheckpointLock(directory, () => {
        const latest = readSlot(primary);
        const previous = readSlot(backup);
        // Stage the new primary before rotating the previous completed generation.
        replace(primary, bytes, latest, () => {
          if (latest.record || !previous.record)
            replace(backup, latest.bytes ?? bytes, previous);
        });
      });
      return record;
    },
  };
}
