/* Street sets use the centre of the charging lane as Z=0. The riders occupy
   Z=-2.52 and the reserve bays extend back to -4.1 on the right. */
(function (global) {
  'use strict';
  const T = global.THREE;
  const M = global.EBikeModels3D;
  const day = {
    ground: 0xffffff, grass: true, road: 0x505e70, walk: 0xfffaf3,
    base: 0xcdbfae, tile: 0xffffff, line: 0xe8ad41, curb: 0xffbc29,
    sky: 0xf0f9ff, sun: 0xfff4dc, intensity: 1.15, fill: 0xbae6fd,
  };
  const sunset = {
    ...day, grass: false, ground: 0x723f56, road: 0x494058, walk: 0xe7a287,
    base: 0xbd8167, tile: 0xffe8d7, line: 0xffb352, curb: 0xff8b41,
    sky: 0xbcd1ff, sun: 0xffc392, intensity: 0.93, fill: 0xc9acff,
  };
  const night = {
    ...day, grass: false, ground: 0x171b3d, road: 0x252942, walk: 0x656089,
    base: 0x353651, tile: 0x999ec0, line: 0xffb150, curb: 0xff6966,
    sky: 0xb3caff, sun: 0xc5dbff, intensity: 0.76, fill: 0xc4a6ff,
  };
  const themes = {
    residence: day,
    breakfast: { ...day, grass: false, ground: 0xc69168, walk: 0xffd8a9, road: 0x745957, sun: 0xffe6bd },
    market: { ...day, walk: 0xebffc6, road: 0x39655d, line: 0x5da742, tile: 0xf4ffd9 },
    metro: { ...day, grass: false, ground: 0x839cb0, walk: 0xc6e4ff, road: 0x3e546b, tile: 0xd8f0ff, line: 0x1a8dd4 },
    park: { ...day, grass: false, ground: 0x3dbcc4, road: 0x607974, walk: 0xd9f7c3, tile: 0xfff4df, line: 0x55a48d },
    delivery: { ...day, grass: false, ground: 0xe5aa64, road: 0x56515a, walk: 0xffdcaf, line: 0xff8317 },
    shops: { ...day, grass: false, ground: 0xceabc9, road: 0x655779, walk: 0xffdbed, tile: 0xffeff7, line: 0xd76a99 },
    village: sunset,
    nightMarket: night,
    charging: { ...night, ground: 0x10293e, road: 0x183748, walk: 0x436387, base: 0x1a485b, tile: 0x8aaeca, line: 0x49ffe5, curb: 0x2fd4da },
    garage: { ...night, ground: 0x343647, road: 0x343a49, walk: 0x858e9d, tile: 0xbfc8d7, line: 0xffc14a },
    campus: { ...sunset, road: 0x383f58, tile: 0xd8e2f3, walk: 0x889dbc, line: 0x7dedff },
    photo: { ...day, grass: false, ground: 0xffb5a7, road: 0x58678d, tile: 0xfcecfb, walk: 0xffdbd6, line: 0xff6c91 },
    river: { ...night, ground: 0x124167, road: 0x203c59, walk: 0x58869d, tile: 0x9fbbdd, line: 0x58c6f2 },
    rail: { ...day, grass: false, ground: 0x65778c, walk: 0xdde5e8, road: 0x494e5f, line: 0xbd5641 },
    food: { ...sunset, ground: 0x6b3a32, walk: 0xeab07c, road: 0x60404a, tile: 0xffddbf },
  };

  const ink = 0x25334a, milk = 0xfff2cd, timber = 0x975337, gold = 0xffbc28;
  const blossom = [0xef769f, 0xffb8c4, 0xe4578b, 0xffcedb];
  const autumn = [0xcb502a, 0xff9442, 0xeb6b2e, 0xffc044];

  // Shared luminous falloff; use tinted surfaces instead of a light per bulb.
  let haloMap;
  function haloTexture() {
    if (haloMap) return haloMap;
    const c = document.createElement('canvas');
    c.width = c.height = 96;
    const ctx = c.getContext('2d');
    const grad = ctx.createRadialGradient(48, 48, 0, 48, 48, 48);
    grad.addColorStop(0, '#ffffffcc');
    grad.addColorStop(0.38, '#ffffff44');
    grad.addColorStop(1, '#ffffff00');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 96, 96);
    haloMap = new T.CanvasTexture(c);
    return haloMap;
  }

  function create(cfg, geom, lights) {
    const palette = themes[cfg.scene];
    const { sky, sun, intensity, fill } = palette;
    lights.hemi.color.setHex(sky);
    lights.sun.color.setHex(sun);
    lights.sun.intensity = intensity;
    lights.fill.color.setHex(fill);

    const group = new T.Group();
    group.name = cfg.scene;
    group.position.z = geom.dockZ;
    const gateX = geom.entrance.x;
    const edge = geom.outerW / 2;
    const front = geom.lotCenterZ + geom.outerD / 2 - geom.dockZ;
    const paint = new T.Group(), lit = new T.Group();
    // These material swatches are baked into the two static meshes before rendering.
    const materials = new Map();

    function place(obj, x, y, z, yaw = 0) {
      obj.position.set(x, y, z);
      obj.rotation.y = yaw;
      group.add(obj);
      return obj;
    }

    function part(geo, color, x, y, z, bright = false) {
      if (!materials.has(color)) materials.set(color, M.toyMat(color));
      const mesh = new T.Mesh(geo, materials.get(color));
      mesh.position.set(x, y, z);
      (bright ? lit : paint).add(mesh);
      return mesh;
    }

    function box(x, y, z, w, h, d, color, radius = 0, bright = false) {
      const geo = radius ? M.roundedBox(w, h, d, radius) : new T.BoxGeometry(w, h, d);
      return part(geo, color, x, y, z, bright);
    }

    function bulb(x, y, z, r, color, bright = false) {
      return part(new T.SphereGeometry(r, 10, 7), color, x, y, z, bright);
    }

    function drum(x, y, z, r, h, color, top = r, bright = false) {
      return part(new T.CylinderGeometry(top, r, h, 16), color, x, y, z, bright);
    }

    function rod(a, b, r, color, bright = false) {
      const start = new T.Vector3(...a), end = new T.Vector3(...b);
      const mid = start.clone().lerp(end, 0.5);
      const bar = part(new T.CylinderGeometry(r, r, start.distanceTo(end), 8),
        color, mid.x, mid.y, mid.z, bright);
      bar.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), end.sub(start).normalize());
    }

    function halo(x, y, z, size, color) {
      const sprite = new T.Sprite(new T.SpriteMaterial({
        map: haloTexture(), color: M.srgbColor(color), opacity: 0.62,
        depthWrite: false, transparent: true, blending: T.AdditiveBlending, toneMapped: false,
      }));
      sprite.scale.setScalar(size);
      place(sprite, x, y, z);
    }

    function sign(text, x, y, z, w, color, rim = '#fff4c8') {
      const map = M.createSignTexture(text, color, '#ffffff', rim);
      const panel = new T.Mesh(new T.PlaneGeometry(w, w * 0.282),
        new T.MeshBasicMaterial({ map, toneMapped: false }));
      place(panel, x, y, z).rotation.x = -0.97;
      const frame = box(x, y - 0.085, z - 0.058, w + 0.14, w * 0.282 + 0.14, 0.17, ink, 0.07);
      frame.rotation.x = -0.97;
    }

    function trees(points, leaves) {
      for (const [x, z, size] of points) place(M.createToyTree(size, leaves), x, 0, z);
    }

    function flowerBed(x, z, length, flower = 0xff6589) {
      box(x, 0.21, z, length, 0.48, 0.84, 0xc0774f, 0.11);
      for (let i = 0; i < length - 0.3; i += 0.58) {
        const bx = x - length / 2 + 0.36 + i;
        bulb(bx, 0.52, z, 0.4, 0x368755).scale.y = 0.76;
        bulb(bx - 0.1, 0.84, z, 0.115, flower);
        bulb(bx + 0.1, 0.77, z + 0.13, 0.095, 0xffec82);
      }
    }

    function railing(x, z, length, color, neon = false) {
      const count = Math.ceil(length / 1.4);
      for (let i = 0; i <= count; i++) {
        const px = x - length / 2 + length * i / count;
        box(px, 0.47, z, 0.15, 1.02, 0.15, color);
        if (neon) bulb(px, 1, z, 0.11, 0xffc965, true);
      }
      for (const y of [0.46, 0.93]) box(x, y, z, length, 0.105, 0.13, color);
    }

    function roof(x, y, z, w, d, color) {
      for (const side of [-1, 1]) {
        const slab = box(x, y, z + side * d / 4, w, 0.18, d * 0.55, color, 0.06);
        slab.rotation.x = side * 0.35;
        for (let i = -w / 2 + 0.1; i < w / 2; i += 0.35) {
          rod([x + i, y + 0.1 + d * 0.09, z], [x + i, y + 0.1 - d * 0.09, z + side * d / 2], 0.043, color);
        }
      }
      box(x, y + 0.11 + d * 0.09, z, w + 0.14, 0.14, 0.14, color);
    }

    function arch(label, color, post, cap) {
      for (const side of [-1, 1]) {
        const x = gateX + side * 1.48;
        box(x, 1.07, -3.95, 0.32, 2, 0.45, post, 0.055);
        box(x, 0.42, -3.95, 0.51, 0.58, 0.62, ink, 0.06);
      }
      box(gateX, 2.12, -4.12, 3.72, 0.32, 1.07, cap, 0.09);
      sign(label, gateX, 2.04, -3.27, 3.51, color);
    }

    function awning(x, z, w, accent, light = milk) {
      const n = Math.round(w / 0.56);
      for (let i = 0; i < n; i++) {
        const sx = x - w / 2 + (i + 0.5) * w / n;
        const c = i % 2 ? accent : light;
        box(sx, 2.11, z, w / n + 0.005, 0.14, 1.88, c).rotation.x = 0.34;
        box(sx, 1.73, z + 0.88, w / n, 0.32, 0.16, c, 0.07);
      }
      for (const side of [-1, 1]) box(x + side * (w / 2 - 0.12), 1.12, z, 0.09, 2.2, 0.09, timber);
    }

    function parasol(x, z, r, color) {
      drum(x, 0.9, z, 0.07, 1.8, timber);
      for (let i = 0; i < 10; i++) {
        const geo = new T.CylinderGeometry(0.06, r, r * 0.46, 1, 1, true, i * Math.PI / 5, Math.PI / 5);
        part(geo, i % 2 ? color : milk, x, 1.94, z);
      }
      bulb(x, 1.97 + r * 0.23, z, 0.11, timber);
    }

    function crate(x, z, color, fruit, y = 0.18) {
      box(x, y + 0.24, z, 1.32, 0.5, 1.05, color, 0.065);
      box(x, y + 0.49, z, 1.39, 0.105, 1.12, color, 0.035);
      box(x, y + 0.51, z, 1.24, 0.085, 0.96, 0x54362a);
      for (let i = 0; i < 3; i++) for (const side of [-1, 1]) {
        const px = x + (i - 1) * 0.39;
        const pz = z + side * 0.21;
        bulb(px, y + 0.62, pz, 0.214, fruit);
        bulb(px + 0.045, y + 0.83, pz, 0.073, 0x68a32a).scale.x = 1.6;
      }
    }

    function lantern(x, y, z) {
      drum(x, y, z, 0.1, 1.05, gold, 0.08);
      bulb(x, y, z, 0.35, 0xff4827, true).scale.y = 1.16;
      for (const dy of [-0.38, 0.38]) drum(x, y + dy, z, 0.19, 0.09, 0xffb332, 0.19, true);
      drum(x, y - 0.55, z, 0.048, 0.25, gold);
      halo(x, y, z + 0.24, 1.9, 0xff6524);
    }

    function fairyLights(x1, x2, z, y, count) {
      let prev;
      for (let i = 0; i <= count; i++) {
        const u = i / count;
        const pos = [x1 + (x2 - x1) * u, y - 0.62 * Math.sin(u * Math.PI), z];
        if (prev) rod(prev, pos, 0.022, ink);
        const c = [0xffcd5b, 0xff6b80, 0xfff6b3, 0x49ffed][i % 4];
        bulb(...pos, 0.115, c, true);
        if (!(i % 2)) halo(...pos, 0.95, c);
        prev = pos;
      }
    }

    function residence() {
      arch('幸福小区', '#8b3c29', milk, 0x306477);
      roof(gateX, 2.54, -4.22, 4.16, 1.66, 0x27536a);
      // Guard booth with wraparound glass, ceramic tiles and a raised barrier.
      box(4.1, 1.28, -6.1, 3.12, 2.4, 2.9, 0xffdb9b, 0.1);
      box(4.1, 1.53, -4.64, 2.65, 1.13, 0.08, 0x246583);
      for (const x of [3.64, 4.56]) box(x, 1.53, -4.56, 0.08, 1.14, 0.08, milk);
      roof(4.1, 2.73, -6.1, 3.6, 3.42, 0x2b697c);
      box(2.02, 0.77, -5.85, 0.44, 1.25, 0.48, 0xed5b3b, 0.08);
      for (let i = 0; i < 10; i++) {
        box(1.86 - i * 0.42, 1.12 + i * 0.087, -5.85, 0.45, 0.23, 0.13, i % 2 ? milk : 0xdc4637).rotation.z = -0.204;
      }
      railing(-0.05, -7.8, 6, 0xf7ead0);
      trees([[-6.12, -7.37, 1.36], [-3.3, -7.7, 1.32], [0, -9.3, 1.55], [6.6, -6.9, 1.02]]);
      flowerBed(-0.04, -7.35, 3.85);
      railing(0, front + 0.74, edge * 2, 0xffecd0);
      for (const side of [-1, 1]) {
        place(M.createBush(true), side * 2.9, 0, front + 1.68);
        flowerBed(side * 3.63, front + 1.32, 3.75);
      }
    }

    function breakfast() {
      awning(-4.35, -5.68, 5.45, 0xe4512e);
      box(-4.35, 0.62, -4.02, 5.3, 0.92, 1.31, 0xbd5b32, 0.09);
      sign('早点铺', gateX, 1.44, -3.35, 3.24, '#b52b1b');
      for (const x of [-6.22, -2.55]) {
        drum(x, 1.22, -4.15, 0.51, 0.35, timber);
        drum(x, 1.37, -4.15, 0.45, 0.08, 0x473027);
        for (let k = 0; k < 4; k++)
          bulb(x + Math.sin(k * 1.57) * 0.25, 1.5, -4.15 + Math.cos(k * 1.57) * 0.25, 0.17, milk);
      }
      box(3.85, 0.71, -6.1, 6.9, 1.15, 3.42, 0xf29a3f, 0.13);
      box(3.85, 1.29, -6.1, 6.98, 0.16, 3.46, 0xffda99);
      for (const [x, z] of [[2.58, -5.73], [4.51, -6.79]]) {
        for (let i = 0; i < 3; i++) drum(x, 1.5 + i * 0.23, z, 1.03, 0.2, 0xde8d40, 1.01);
        drum(x, 2.05, z, 0.91, 0.04, 0x925129);
        for (let i = 0; i < 6; i++) {
          const a = i * Math.PI / 3;
          const px = x + 0.6 * Math.cos(a), pz = z + 0.6 * Math.sin(a);
          bulb(px, 2.14, pz, 0.29, milk).scale.y = 0.81;
          drum(px, 2.36, pz, 0.13, 0.105, 0xffdeb0, 0.056);
        }
        bulb(x, 2.17, z, 0.3, milk);
      }
      rod([5.56, 1.43, -5.68], [4.94, 1.43, -5.98], 0.092, ink);
      drum(6.24, 1.45, -5.59, 0.91, 0.15, ink);
      for (const dx of [-0.38, 0.36]) {
        drum(6.24 + dx, 1.56, -5.59, 0.34, 0.07, milk);
        bulb(6.24 + dx, 1.62, -5.59, 0.18, gold).scale.y = 0.61;
      }
      parasol(-0.95, -7.5, 1.6, 0xf88435);
      for (const x of [-4.2, 0, 4.2]) {
        drum(x, 0.48, front + 1.52, 0.24, 0.98, timber);
        drum(x, 1.01, front + 1.52, 0.97, 0.16, 0xe29b53);
        for (const side of [-1, 1]) {
          drum(x + side * 1.34, 0.31, front + 1.4, 0.41, 0.64, 0xd33128, 0.31);
          drum(x + side * 0.38, 1.23, front + 1.52, 0.12, 0.28, milk, 0.24);
          drum(x + side * 0.38, 1.38, front + 1.52, 0.19, 0.02, 0xb76332);
        }
      }
    }

    function market() {
      arch('菜场北门', '#096348', 0x095743, 0x198452);
      awning(gateX, -5.47, 4.56, 0x22ad64);
      awning(3.4, -7.3, 8.8, 0x169965);
      const fruits = [0xfe492f, 0xffae21, 0x93d829, 0x763ba8, 0xff5333];
      for (let i = 0; i < 5; i++) {
        crate(0.98 + 1.48 * i, -4.92, 0xc28948, fruits[i]);
        crate(0.98 + 1.48 * i, -6.08, 0xe7ab62, fruits[(i + 1) % 5], 0.59);
      }
      parasol(-0.84, -6.6, 1.56, 0xf78223);
      trees([[-6.8, -6.4, 1.26], [6.5, -9, 1.44]]);
      for (let i = 0; i < 9; i++) crate((i - 4) * 1.49, front + 1.1, 0xb97b37, fruits[i % 5], 0);
    }

    function transit(train) {
      if (train) {
        arch('火车站西口', '#83371e', milk, 0xcd6542);
        box(gateX, 1.47, -6.64, 4.62, 2.55, 3.04, 0xebbc85);
        roof(gateX, 2.96, -6.61, 5.1, 3.36, 0x965041);
        drum(gateX, 3.41, -6.31, 1.22, 1.02, 0x187573, 0.36);
        drum(gateX, 4, -6.31, 0.51, 0.17, gold);
        drum(gateX, 4.06, -6.31, 0.44, 0.12, milk);
        box(gateX, 4.14, -6.45, 0.065, 0.028, 0.32, ink);
        box(gateX + 0.12, 4.14, -6.31, 0.25, 0.028, 0.065, ink);
        for (const dz of [1.25, 2.33]) box(0, 0.27, front + dz, 2 * edge, 0.15, 0.12, ink);
        for (let x = -edge; x < edge; x += 0.69) box(x, 0.03, front + 1.79, 0.22, 0.25, 1.85, timber);
      } else {
        place(M.createSubwayCanopy(cfg.name), gateX, 0.15, -3.85, 0.13);
        railing(0, front + 0.91, 2 * edge, 0x2d689a);
        for (const x of [-4.6, 4.6]) place(M.createParkBench(), x, 0, front + 1.65, Math.PI);
        trees([[-6.7, -7.35, 1.48], [-4.1, -8.54, 1.31]]);
      }
      // Side windows, roof vents and the line stripe stay visible at the high camera angle.
      const x = train ? 4.6 : 3.36;
      const accent = train ? 0xcd3a25 : 0x007dc5;
      box(1.6, 0.05, -7, 26, 0.32, 4.68, 0x4a586b);
      for (let i = -5; i <= 5; i++) box(i * 2, 0.22, -8.91, 1, 0.02, 0.09, milk);
      box(x, 1.38, -6.94, 9.6, 1.98, 2.66, accent, 0.4);
      box(x, 1.7, -6.94, 9.66, 1.09, 2.71, 0x123750, 0.21);
      box(x, 2.32, -6.94, 9.47, 0.43, 2.65, 0xf2f9fa, 0.2);
      box(x, 2.55, -6.94, 9.1, 0.032, 0.57, accent);
      for (const dx of [-3.62, -1.75, 0, 1.75, 3.6]) {
        box(x + dx, 1.64, -5.56, 0.11, 1.03, 0.08, milk);
      }
      for (const dx of [-2.92, 2.92]) {
        drum(x + dx, 0.65, -5.65, 0.52, 0.24, ink).rotation.x = Math.PI / 2;
        box(x + dx, 2.63, -6.94, 1.44, 0.22, 1.57, 0xb6c9d3, 0.09);
        for (let i = -2; i <= 2; i++) box(x + dx + i * 0.21, 2.75, -6.94, 0.09, 0.05, 1.07, ink);
      }
      sign(train ? '西站快线' : 'A  地铁接驳', x + 1.04, 2.62, -5.74, 3.07, train ? '#ae3426' : '#004675');
    }

    function waterside(nightRide) {
      const rail = nightRide ? 0x346587 : 0xae5636;
      arch(nightRide ? '滨江骑行' : '社区公园', nightRide ? '#124570' : '#185e48', timber, rail);
      box(0, 0.19, -8.2, 23, 0.07, 7.92, palette.ground);
      // The far bank receives the footbridge. Keep the passenger side of the railing open.
      box(gateX, 0.32, -11.87, 7.63, 0.46, 3.55, nightRide ? 0x43597c : 0x56af69, 0.14);
      // A shallow arched footbridge over the water, continuing behind the entrance.
      for (let i = -5; i <= 5; i++) {
        const y = 0.29 + 0.62 * (1 - i * i / 25);
        const z = -7.31 + i * 0.55;
        box(gateX, y, z, 2.45, 0.22, 0.52, 0xe2a460);
        for (const side of [-1, 1]) {
          const x = gateX + side * 1.19;
          box(x, y + 0.44, z, 0.1, 0.87, 0.11, rail);
          box(x, y + 0.9, z, 0.14, 0.12, 0.62, rail).rotation.x = Math.atan(i * 0.09);
        }
      }
      for (let i = 0; i < 25; i++) {
        const x = Math.sin(i * 3.71) * 7;
        const z = i % 2 ? front + 0.8 + i % 5 : -5.3 - i % 6;
        box(x, z > 0 ? 0 : 0.24, z, 0.44 + i % 3 * 0.29, 0.02, 0.055, nightRide ? 0x69cef2 : 0x92e8ef, 0, true);
      }
      if (nightRide) {
        for (let i = 0; i < 8; i++) {
          const x = -1.65 + i * 1.53, h = 1.6 + (i * 7 % 5) * 0.64;
          box(x, h / 2, -8.84, 1.42, h, 2.4, 0x1e3050);
          for (let y = 0.61; y < h; y += 0.66)
            box(x, y, -7.62, 1.04, 0.22, 0.035, i % 2 ? 0x4acff8 : 0xffb961, 0, true);
        }
        const start = gateX + 1.3;
        railing((start + edge) / 2, -4.55, edge - start, rail, true);
        railing(0, front + 0.62, 2 * edge, rail, true);
        fairyLights(-edge, edge, -5.22, 2.46, 18);
      } else {
        for (const [x, z, r] of [
                 [gateX - 2.18, -5.69, 1.25], [gateX + 2.09, -6.5, 1.05], [6.91, -5.85, 1.42],
                 [-5.06, front + 2.41, 1.78], [5.06, front + 2.41, 1.78]]) {
          drum(x, 0.14, z, r, 0.38, 0xb2a37e);
          drum(x, 0.31, z, r * 0.96, 0.18, 0x7cbc56);
          place(M.createToyTree(z > 0 ? 0.96 : 1.24, blossom), x, 0.39, z);
        }
        for (const [x, z] of [[-1, -6.44], [5.51, -6.7], [1.25, -5.62], [-2.1, front + 1.82], [2.6, front + 1.22]]) {
          const y = z > 0 ? 0 : 0.25;
          drum(x, y, z, 0.56, 0.04, 0x3d9449);
          for (let i = 0; i < 6; i++)
            bulb(x + 0.18 * Math.sin(i * 1.047), y + 0.08, z + 0.18 * Math.cos(i * 1.047), 0.14, 0xff90bc);
          bulb(x, y + 0.18, z, 0.12, gold);
        }
        drum(3.34, 0.4, -7.21, 2.09, 0.32, 0xf4ddbe);
        for (const x of [2.38, 4.3])
          for (const z of [-6.42, -8]) drum(x, 1.46, z, 0.12, 2.01, 0xab3e21);
        part(new T.CylinderGeometry(0.44, 2.15, 1.06, 6), 0x155d66, 3.34, 2.92, -7.21);
        bulb(3.34, 3.59, -7.21, 0.23, gold);
        for (let i = 0; i < 6; i++) {
          const a = Math.PI * i / 3;
          rod([3.34, 3.52, -7.21], [3.34 + 2.15 * Math.sin(a), 2.39, -7.21 + 2.15 * Math.cos(a)], 0.052, 0x528c82);
        }
        for (let i = 0; i < 4; i++) box(3.34, 0.5 - i * 0.08, -5.32 + i * 0.34, 1.5, 0.16, 0.32, 0xe5bb8e);
        for (const side of [-1, 1])
          rod([3.34 + side * 0.74, 0.99, -5.47], [3.34 + side * 0.74, 0.68, -4.24], 0.046, timber);
        for (const x of [-1.8, 0, 1.8, 3.6, 5.4]) {
          box(x, 0.016, front + 1.5 + Math.sin(x) * 0.34, 1.05, 0.025, 0.047, 0x95f9f2);
        }
      }
    }

    function delivery() {
      arch('外卖广场', '#803819', ink, gold);
      for (const x of [-5.72, -4.08, -2.44]) {
        box(x, 1.38, -6.34, 1.62, 2.48, 1.4, gold, 0.09);
        for (let i = 0; i < 3; i++) {
          box(x, 0.63 + 0.72 * i, -5.6, 1.48, 0.62, 0.09, 0xffdd68);
          box(x + 0.46, 0.62 + 0.72 * i, -5.52, 0.27, 0.09, 0.05, ink);
        }
      }
      place(M.createShopFacade(0xf85327), 3.17, 0.16, -6.97);
      // Giant burger and a lidded paper cup on the takeout counter.
      const x = 3.67, z = -6.73;
      for (const [dy, r, c] of [
               [0, 1.24, 0xe79537], [0.23, 1.32, 0x64aa23], [0.44, 1.27, 0x723022], [0.66, 1.28, 0xe92e21]]) {
        drum(x, 3.44 + dy, z, r, 0.26, c);
      }
      box(x, 3.94, z, 2.32, 0.14, 2.32, gold).rotation.y = 0.64;
      bulb(x, 4.29, z, 1.31, 0xff9c25).scale.y = 0.49;
      for (let i = 0; i < 9; i++) {
        const a = 2.4 * i, r = 0.32 + 0.069 * i;
        bulb(x + Math.sin(a) * r, 4.29 + 0.64 * Math.sqrt(1 - r * r / 1.716), z + Math.cos(a) * r, 0.067, milk)
            .scale.x = 1.65;
      }
      drum(5.91, 4.11, -6.46, 0.49, 1.62, 0xe83630, 0.68);
      drum(5.91, 4.98, -6.46, 0.78, 0.17, milk);
      rod([5.91, 5, -6.46], [6.28, 5.86, -6.36], 0.08, 0xf83730);
      for (const side of [-1, 1]) {
        for (const x of [2.53, 4.18, 5.83]) {
          box(side * x, 0.51, front + 1.29, 1.46, 1.09, 1.23, 0xdc944a, 0.07);
          box(side * x, 1.07, front + 1.29, 0.28, 0.04, 1.22, milk);
          box(side * x + 0.36, 1.07, front + 1.54, 0.35, 0.04, 0.35, milk);
        }
      }
    }

    function boutique(photo) {
      arch(photo ? '打卡路口' : '步行街', '#94376c', milk, 0xf985ab);
      trees([[-6.27, -6.73, 1.23], [-2.81, -7.26, 1.5]], blossom);
      place(M.createShopFacade(0x9153c5), 3.43, 0.16, -6.87);
      if (photo) {
        box(4.2, 4.27, -6.84, 4.2, 2.23, 1.4, 0xff629a, 0.24);
        box(5.42, 5.42, -6.84, 0.67, 0.34, 0.75, gold);
        for (const [r, z, c] of [[1.22, -6.12, milk], [1, -5.84, ink], [0.69, -5.6, 0x3584ae]]) {
          drum(4.2, 4.49, z, r, 0.32, c).rotation.x = 0.68;
        }
        bulb(4, 5.12, -5.14, 0.21, milk);
      } else {
        for (const [x, y, z, c] of [
                 [3.1, 4.44, -7, 0xff498c], [5.23, 4.09, -6.25, 0x3adcd8], [1.08, 3.94, -6.36, 0xffce44]]) {
          box(x, y, z, 1.72, (y - 3.31) * 2, 1.19, c, 0.12);
          part(new T.TorusGeometry(0.48, 0.092, 7, 18, Math.PI), milk, x, 2 * y - 3.33, z).rotation.x = -0.42;
        }
      }
      for (const side of [-1, 1]) {
        flowerBed(3.12 * side, front + 0.7, 5.9, 0xff5ba1);
        place(M.createToyTree(0.96, blossom), 5 * side, 0, front + 1.81);
      }
    }

    function village() {
      arch('城中村', '#673244', 0xeeb693, 0x9b4338);
      for (const [x, h, w, c] of [
               [-5.6, 3.7, 5.1, 0xe6a07a], [-0.99, 2.64, 3.86, 0xc1755c], [3.34, 3.41, 4.22, 0xf0ab62],
               [7.37, 4.24, 3.44, 0xa76e64]]) {
        box(x, h / 2, -8, w, h, 4.07, c);
        box(x, h, -8, w + 0.24, 0.24, 4.26, 0x91433d);
        box(x, h + 0.13, -8, w - 0.3, 0.1, 3.77, 0x715660);
        for (let i = 0; i < 3; i++) {
          const px = x + (i - 1) * w * 0.29;
          box(px, h - 0.94, -5.94, 0.79, 1.06, 0.14, ink);
          box(px, h - 0.94, -5.84, 0.65, 0.83, 0.07, (i === 1 ? 0xffc46c : 0x523c57), 0, true);
        }
        drum(x + 0.59, h + 0.89, -7.5, 0.73, 1.53, 0xa4c2cc);
        for (const dy of [0.44, 1.22, 1.68]) drum(x + 0.59, h + dy, -7.5, 0.763, 0.10, 0x3f4b64);
        rod([x - 1, h, -7], [x - 1, h + 1.63, -7], 0.05, ink);
        rod([x - 1.64, h + 1.53, -7], [x - 0.32, h + 1.53, -7], 0.05, ink);
      }
      for (const x of [-1.95, 6.31]) box(x, 1.61, -4.92, 0.121, 3.2, 0.12, timber);
      rod([-1.95, 3.16, -4.92], [6.31, 3.16, -4.92], 0.036, ink);
      [0xffe9a4, 0xff6b49, 0x68b7cc, 0xfde2cf, 0xd55c85, 0x489aa3].forEach((c, i) => {
        const x = -1.1 + 1.25 * i;
        box(x, 2.67, -4.75, 0.79, 1.06, 0.086, c).rotation.x = -0.42;
        box(x, 2.98, -4.87, 1.12, 0.36, 0.09, c).rotation.x = -0.42;
      });
      trees([[-4, front + 1.8, 1.05], [4.26, front + 1.82, 1.08]], autumn);
      railing(0, front + 0.55, edge * 2, 0x854938, true);
    }

    function stalls(oldTown) {
      const color = oldTown ? 0xd84e21 : 0xd52863;
      arch(oldTown ? '老城食街' : '大学城夜市', '#942543', timber, color);
      roof(gateX, 2.57, -4.39, 4.28, 1.66, 0x383452);
      for (const side of [-1, 1]) lantern(gateX + side * 1.87, 1.72, -3.8);
      // Back row of shops, between the street stalls and the skyline.
      for (const x of [-7, -3.5, 0, 3.5, 7]) {
        const h = 2.52 + Math.sin(x * 2.33) * 0.75;
        box(x, h / 2, -10.55, 3.43, h, 2.74, oldTown ? 0x99413a : 0x23214b);
        for (const dx of [-1.14, -0.38, 0.38, 1.14]) {
          box(x + dx, h - 0.69, -9.16, 0.49, 0.77, 0.05, oldTown ? 0xffbc55 : (dx < 0 ? 0xff7854 : 0xb79cfc), 0, true);
        }
        if (oldTown)
          roof(x, h + 0.09, -10.51, 3.52, 2.88, 0x58313d);
        else
          box(x, h + 0.07, -9.32, 3.1, 0.085, 0.08, x < 0 ? 0x5adced : 0xff528b, 0, true);
      }
      for (const [x, c] of [[-5.16, 0xc62442], [-0.16, 0x403e92], [4.88, color]]) {
        box(x, 0.68, -5.48, 4.87, 1.04, 1.38, oldTown ? timber : 0x803550, 0.09);
        box(x, 1.24, -5.48, 4.8, 0.1, 1.35, ink);
        box(x, 1.15, -4.8, 4.78, 0.09, 0.05, 0xff965d, 0, true);
        if (oldTown) {
          roof(x, 2.38, -7.57, 5.06, 2.36, 0x403640);
          box(x, 1.74, -6.54, 4.96, 0.58, 0.14, 0xb62318);
          for (const dx of [-1.54, 0, 1.54]) {
            const px = x + dx;
            drum(px, 1.45, -5.38, 0.55, 0.38, 0xab4c2c, 0.62);
            drum(px, 1.69, -5.38, 0.68, 0.23, 0xe29043, 0.17);
            bulb(px, 1.86, -5.38, 0.12, 0x703927);
          }
          continue;
        }
        awning(x, -7.62, 4.9, c, 0xffb08a);
        for (let i = -3; i <= 3; i++) {
          const px = x + i * 0.58;
          rod([px, 1.32, -6.08], [px, 1.32, -4.68], 0.033, milk);
          for (const z of [-5.87, -5.49, -5.11]) bulb(px, 1.42, z, 0.167, i % 2 ? 0xff9a23 : 0xc0411e);
        }
      }
      if (!oldTown) fairyLights(-7.74, 7.74, -6.91, 3.69, 20);
      for (const x of [-7.36, -2.7, 2.54, 7.34]) {
        box(x, 1.87, -6.38, 0.12, 3.7, 0.12, timber);
        lantern(x, 2.64, -6.24);
      }
      for (const side of [-1, 1]) {
        const x = side * (edge - 2.08);
        if (oldTown)
          flowerBed(x, front + 0.91, 3.52, 0xff6532);
        else
          parasol(x, front + 2.72, 1.64, color);
        lantern(x - side * 1.65, 1.54, front + 1.66);
      }
      if (oldTown)
        railing(0, front + 0.6, edge * 2, timber, true);
      else
        fairyLights(-edge, edge, front + 1.2, 1.38, 16);
    }

    function power() {
      const garage = cfg.scene === 'garage';
      const campus = cfg.scene === 'campus';
      const cyan = garage ? 0xffaf1e : 0x1ef3ef;
      arch(garage ? '地库 B2' : campus ? '科技园' : '超级充电站', garage ? '#644105' : '#03495f', ink, 0x31839c);
      for (const x of [-7.08, -1.86, 3.11, 7.48]) {
        box(x, 1.57, -6.72, 0.92, 3.01, 1.38, 0x36536a, 0.11);
        box(x, 1.57, -6.01, 0.19, 2.72, 0.07, cyan, 0, true);
        box(x, 0.47, -6.72, 1.23, 0.61, 1.52, ink, 0.07);
      }
      if (garage) {
        box(1, 1.52, -4.87, 11.7, 0.18, 0.21, 0xffb11a);
        for (const x of [-4.84, 6.84]) box(x, 0.86, -4.87, 0.48, 1.49, 0.57, ink);
        for (let i = -4; i <= 4; i++) {
          box(0, 1.69 + i * 0.29, -7.19, 13.21, 0.26, 0.49, 0x64718b);
          box(1 + i * 1.29, 1.52, -4.87, 0.64, 0.20, 0.23, ink).rotation.y = -0.05;
        }
        for (const x of [-4.64, 0, 4.64]) box(x, 3.31, -6.78, 2.38, 0.14, 0.39, 0xfff8d3, 0, true);
      } else {
        box(0, 3.06, -7.28, 16.88, 0.52, 3.65, 0x26455f, 0.16);
        box(0, 3.09, -5.42, 16.32, 0.13, 0.07, cyan, 0, true);
        for (let i = -5; i <= 5; i++) {
          const x = i * 1.48;
          box(x, 3.35, -7.27, 1.38, 0.13, 3.36, 0x214679);
          for (let k = -1; k <= 1; k++) box(x, 3.423, -7.27 + k * 0.84, 1.39, 0.02, 0.029, 0x90d8ed);
          box(x, 3.423, -7.27, 0.03, 0.02, 3.37, 0x90d8ed);
        }
        if (campus) {
          trees([[-6.6, -4.9, 1.01], [6.62, -5.12, 1.08]], autumn);
          for (let i = 0; i < 8; i++) box(-6.6 + i * 1.9, 1.54, -5.54, 1.75, 2.64, 0.16, 0x277196);
        } else {
          box(3.22, 3.76, -6.8, 5.4, 0.68, 2.66, 0xb1e4ed, 0.18);
          box(6.11, 3.78, -6.8, 0.46, 0.41, 1.27, 0x8fbadf, 0.09);
          box(3.22, 4.12, -6.8, 4.96, 0.12, 2.19, ink);
          for (let i = 0; i < 5; i++)
            box(1.32 + i * 0.95, 4.21, -6.8, 0.76, 0.1, 1.86, i === 4 ? 0x376279 : cyan, 0.04, i < 4);
          halo(2.73, 4.37, -6.76, 5, cyan);
        }
      }
      for (const x of [-6.15, -3.7, 3.7, 6.15]) {
        box(x, 0.31, front + 1.42, 2.21, 0.72, 1.88, ink, 0.11);
        for (let i = 0; i < 5; i++)
          box(x - 0.72 + i * 0.36, 0.7, front + 1.42, 0.15, 0.04, 1.28, cyan, 0, true).rotation.y = 0.31;
      }
      for (const side of [-1, 1]) {
        box(side * (geom.maxX + 0.42), 0.178, geom.lotCenterZ - geom.dockZ, 0.078, 0.03, geom.gridD, cyan, 0, true);
      }
    }

    switch (cfg.scene) {
      case 'residence': residence(); break;
      case 'breakfast': breakfast(); break;
      case 'market': market(); break;
      case 'metro': transit(false); break;
      case 'park': waterside(false); break;
      case 'delivery': delivery(); break;
      case 'shops': boutique(false); break;
      case 'village': village(); break;
      case 'nightMarket': stalls(false); break;
      case 'charging':
      case 'garage':
      case 'campus': power(); break;
      case 'photo': boutique(true); break;
      case 'river': waterside(true); break;
      case 'rail': transit(true); break;
      case 'food': stalls(true); break;
    }

    if (palette.grass) {
      for (const side of [-1,1]) {
        trees([[side*(edge+1.26), front-4, 1.2],[side*(edge+1.44),4.9,1.36]]);
        place(M.createStreetLamp(),side*(edge-0.3),0.16,-2.94);
      }
    }
    const buildings = M.batchPaint(paint);
    buildings.castShadow = true;
    buildings.receiveShadow = true;
    group.add(paint);
    if (lit.children.length) {
      M.batchPaint(lit, true);
      group.add(lit);
    }
    return { group, palette };
  }

  global.EBikeStreets = { create };
})(window);
