/* =========================================================
   3D Toy-Style Procedural Builders (Three.js r147)
   Chubby Q-Chibi E-Bikes (80%+ pure vibrant color), Q-Riders,
   Subway Canopy (地铁A口), Fluffy Trees, Bollards & Props
   ========================================================= */
(function (global) {
  'use strict';

  const THREE = global.THREE;

  // Shared texture & static geometry caches so memory stays tiny & crisp
  const arrowTexCache = {};
  const signTexCache = {};
  const sharedCache = {};

  function markShared(resource) {
    resource.userData = resource.userData || {};
    resource.userData.shared = true;
    return resource;
  }

  function mergePositionedBoxes(specs) {
    const pos = [], normals = [], indices = [];
    const point = new THREE.Vector3();
    for (let s = 0; s < specs.length; s++) {
      const [w, h, d, ox, oy, oz] = specs[s];
      const box = new THREE.BoxGeometry(w, h, d);
      const p = box.attributes.position;
      const n = box.attributes.normal;
      const base = pos.length / 3;
      for (let i = 0; i < p.count; i++) {
        point.fromBufferAttribute(p, i);
        pos.push(point.x + ox, point.y + oy, point.z + oz);
        normals.push(n.getX(i), n.getY(i), n.getZ(i));
      }
      const idx = box.index;
      for (let i = 0; i < idx.count; i++) indices.push(base + idx.getX(i));
      box.dispose();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setIndex(indices);
    return geo;
  }

  function createBoxArrowTexture(bgHex, stripeHex) {
    const key = bgHex + '|' + (stripeHex || '');
    if (arrowTexCache[key]) return arrowTexCache[key];

    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d');

    // Transparent decal lets the painted lid keep its rounded highlight.
    if (stripeHex) {
      ctx.fillStyle = stripeHex;
      ctx.fillRect(6, 20, 12, 216);
      ctx.fillRect(238, 20, 12, 216);
    }

    // BIG BOLD CRISP WHITE DIRECTIONAL ARROW with dark outline for instant readability!
    ctx.save();
    ctx.translate(128, 128);
    ctx.beginPath();
    ctx.moveTo(0, -104);
    ctx.lineTo(87, -8);
    ctx.lineTo(30, -4);
    ctx.lineTo(30, 94);
    ctx.lineTo(-30, 94);
    ctx.lineTo(-30, -4);
    ctx.lineTo(-87, -8);
    ctx.closePath();
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#293c54';
    ctx.lineWidth = 21;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.restore();

    const tex = new THREE.CanvasTexture(c);
    tex.anisotropy = 4;
    tex.encoding = THREE.sRGBEncoding;
    arrowTexCache[key] = tex;
    return tex;
  }

  function createSignTexture(text, bgColor, textColor, borderColor) {
    const key = [text, bgColor, textColor, borderColor].join('|');
    if (signTexCache[key]) return signTexCache[key];

    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 144;
    const ctx = c.getContext('2d');

    ctx.fillStyle = bgColor || '#1e4e46';
    ctx.fillRect(0, 0, 512, 144);

    if (borderColor) {
      ctx.strokeStyle = borderColor;
      ctx.lineWidth = 10;
      ctx.strokeRect(8, 8, 496, 128);
    }

    ctx.fillStyle = textColor || '#ffffff';
    ctx.font = '900 72px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 256, 76, 475);

    const tex = new THREE.CanvasTexture(c);
    tex.anisotropy = 4;
    tex.encoding = THREE.sRGBEncoding;
    signTexCache[key] = tex;
    return tex;
  }

  function createLockBadgeTexture(count) {
    const key = 'LOCK_' + count;
    if (signTexCache[key]) return signTexCache[key];
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d');

    ctx.fillStyle = '#dc2626';
    ctx.beginPath();
    ctx.arc(64, 64, 56, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 10;
    ctx.stroke();

    // Cute lock icon + remaining matches count
    ctx.fillStyle = '#fef08a';
    ctx.font = '900 54px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 80px sans-serif';
    ctx.fillText(String(count), 64, 68);

    const tex = new THREE.CanvasTexture(c);
    tex.encoding = THREE.sRGBEncoding;
    signTexCache[key] = tex;
    return tex;
  }

  function createQuestionBadgeTexture() {
    if (signTexCache['Q_BADGE']) return signTexCache['Q_BADGE'];
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d');

    ctx.fillStyle = '#facc15';
    ctx.beginPath();
    ctx.arc(64, 64, 58, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 10;
    ctx.stroke();

    ctx.fillStyle = '#78350f';
    ctx.font = '900 76px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('?', 64, 68);

    const tex = new THREE.CanvasTexture(c);
    tex.encoding = THREE.sRGBEncoding;
    signTexCache['Q_BADGE'] = tex;
    return tex;
  }

  function createGrassTexture() {
    if (signTexCache['GRASS']) return signTexCache['GRASS'];
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 512;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#62be7b';
    ctx.fillRect(0, 0, 512, 512);
    // Warm sunlit mown stripes
    ctx.fillStyle = '#70ca7b';
    for (let i = 0; i < 512; i += 64) {
      ctx.fillRect(i, 0, 32, 512);
    }
    // Subtle speckle texture
    for (let i = 0; i < 600; i++) {
      ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.06)' : 'rgba(30,90,30,0.05)';
      ctx.fillRect(Math.random() * 512, Math.random() * 512, 4, 4);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(6, 6);
    tex.encoding = THREE.sRGBEncoding;
    signTexCache['GRASS'] = tex;
    return tex;
  }

  function createPlazaTileTexture(cols, rows) {
    const key = `PLAZA_${cols}_${rows}`;
    if (signTexCache[key]) return signTexCache[key];

    const tilePx = 64;
    const c = document.createElement('canvas');
    c.width = cols * tilePx;
    c.height = rows * tilePx;
    const ctx = c.getContext('2d');

    // Warm cream sunlit stone tiles (matches Bus Mania diorama warmth!)
    ctx.fillStyle = '#e7dfd1';
    ctx.fillRect(0, 0, c.width, c.height);

    for (let r = 0; r < rows; r++) {
      for (let col = 0; col < cols; col++) {
        const x = col * tilePx;
        const y = r * tilePx;
        // Subtle checkerboard warmth variation
        ctx.fillStyle = (r + col) % 2 === 0 ? '#ebe4d7' : '#e2d9c9';
        ctx.fillRect(x + 3, y + 3, tilePx - 6, tilePx - 6);

        // Soft bevel highlight
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
        ctx.lineWidth = 2;
        ctx.strokeRect(x + 4, y + 4, tilePx - 8, tilePx - 8);
      }
    }

    // Painted crisp white bay grid lines
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
    ctx.lineWidth = 4;
    for (let col = 1; col < cols; col++) {
      ctx.beginPath();
      ctx.moveTo(col * tilePx, 0);
      ctx.lineTo(col * tilePx, c.height);
      ctx.stroke();
    }
    for (let r = 1; r < rows; r++) {
      ctx.beginPath();
      ctx.moveTo(0, r * tilePx);
      ctx.lineTo(c.width, r * tilePx);
      ctx.stroke();
    }

    const tex = new THREE.CanvasTexture(c);
    tex.anisotropy = 4;
    tex.encoding = THREE.sRGBEncoding;
    signTexCache[key] = tex;
    return tex;
  }

  function enableShadow(obj) {
    obj.traverse((child) => {
      if (child.isMesh) {
        child.castShadow = true;
        child.receiveShadow = true;
      }
    });
    return obj;
  }

  // Glossy toy plastic material helper — converts sRGB hex to true Linear space for Three.js r147!
  function srgbColor(hexOrColor) {
    return new THREE.Color(hexOrColor).convertSRGBToLinear();
  }

  function toyMat(color, rough, metal) {
    return new THREE.MeshStandardMaterial({
      color: srgbColor(color),
      roughness: rough !== undefined ? rough : 0.28,
      metalness: metal !== undefined ? metal : 0.06,
    });
  }

  /* =========================================================
     1. CHUBBY Q-CHIBI 3D E-BIKE BUILDER (Facing -Z = UP)
     80%+ saturated main color + bold white arrow on rear box!
     ========================================================= */
  // Move the inner vertices to the bevel tangencies and round the outside corners.
  function roundedBox(w, h, d, radius) {
    const geo = new THREE.BoxGeometry(w, h, d, 3, 3, 3);
    const pos = geo.attributes.position;
    const n = geo.attributes.normal;
    const sizes = [w, h, d];
    const v = new THREE.Vector3();
    const normal = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      for (let j = 0; j < 3; j++) {
        const a = v.getComponent(j);
        const sign = Math.sign(a);
        normal.setComponent(j, Math.abs(a) > sizes[j] * 0.4 ? sign : 0);
        v.setComponent(j, (sizes[j] * 0.5 - radius) * sign);
      }
      normal.normalize();
      v.addScaledVector(normal, radius);
      pos.setXYZ(i, v.x, v.y, v.z);
      n.setXYZ(i, normal.x, normal.y, normal.z);
    }
    return geo;
  }

  // Rigid painted parts share one draw call. Keep lenses, decals and moving parts separate.
  function batchPaint(group, unlit = false) {
    const pos = [], normals = [], colors = [], indices = [];
    const point = new THREE.Vector3();
    const normalMatrix = new THREE.Matrix3();
    for (const mesh of group.children.slice()) {
      const mat = mesh.material;
      if (!mesh.isMesh || !mat.isMeshStandardMaterial || mat.transparent || mat.map ||
          mat.emissive.getHex() !== 0) continue;
      mesh.updateMatrix();
      normalMatrix.getNormalMatrix(mesh.matrix);
      const { position, normal } = mesh.geometry.attributes;
      const base = pos.length / 3;
      for (let i = 0; i < position.count; i++) {
        point.fromBufferAttribute(position, i).applyMatrix4(mesh.matrix).toArray(pos, pos.length);
        point.fromBufferAttribute(normal, i).applyNormalMatrix(normalMatrix).toArray(normals, normals.length);
        mat.color.toArray(colors, colors.length);
      }
      const index = mesh.geometry.index;
      if (index) {
        for (const i of index.array) indices.push(base + i);
      } else {
        for (let i = 0; i < position.count; i++) indices.push(base + i);
      }
      group.remove(mesh);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.setIndex(indices);
    const material = unlit
      ? new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false })
      : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.39 });
    const batch = new THREE.Mesh(geo, material);
    group.add(batch);
    return batch;
  }

  // 六种固定涂装各合批一次。克隆只复制场景节点，几何体和材质由模板持有。
  const scooterBodies = new Map();
  function scooterBody(theme) {
    const cached = scooterBodies.get(theme.id);
    if (cached) return cached.clone();
    const visual = new THREE.Group();

    const bodyCol = srgbColor(theme.body);
    const mainMat = new THREE.MeshStandardMaterial({ color: bodyCol, roughness: 0.26, metalness: 0.08 });
    const darkMat = toyMat(0x273244, 0.55, 0.1);
    const tireMat = toyMat(0x1f2937, 0.78, 0.05);
    const chromeMat = toyMat(0xe2e8f0, 0.18, 0.72);
    const headlightMat = new THREE.MeshStandardMaterial({
      color: srgbColor(0xfffbeb),
      emissive: srgbColor(0xfef08a),
      emissiveIntensity: 0.85,
      roughness: 0.15,
    });

    // Seat color varies by theme for charm
    const seatColor =
      theme.style === 'vespa' ? 0xfef3c7 : theme.style === 'retro' ? 0x92400e : 0x2a3342;
    const seatMat = toyMat(seatColor, 0.65, 0.04);

    // --- Wheels (Front at -Z, Rear at +Z) ---
    const wheelGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.33, 16);
    wheelGeo.rotateZ(Math.PI / 2);
    const hubGeo = new THREE.CylinderGeometry(0.16, 0.16, 0.31, 12);
    hubGeo.rotateZ(Math.PI / 2);

    const frontWheel = new THREE.Mesh(wheelGeo, tireMat);
    frontWheel.position.set(0, 0.34, -0.82);
    visual.add(frontWheel);
    const frontHub = new THREE.Mesh(hubGeo, chromeMat);
    frontHub.position.copy(frontWheel.position);
    visual.add(frontHub);

    const rearWheel = new THREE.Mesh(wheelGeo, tireMat);
    rearWheel.position.set(0, 0.34, 0.68);
    visual.add(rearWheel);
    const rearHub = new THREE.Mesh(hubGeo, chromeMat);
    rearHub.position.copy(rearWheel.position);
    visual.add(rearHub);

    // --- Front Curved Mudguard (Main Color) ---
    const fender = new THREE.Mesh(new THREE.SphereGeometry(0.36, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.55), mainMat);
    fender.scale.set(0.95, 0.85, 1.15);
    fender.position.set(0, 0.42, -0.84);
    visual.add(fender);

    // --- Chubby Vespa Lower Deck & Side Bulbs (Main Color = 80%+ visual fill!) ---
    const floorDeck = new THREE.Mesh(roundedBox(0.92, 0.24, 1.48, 0.095), mainMat);
    floorDeck.position.set(0, 0.38, -0.02);
    visual.add(floorDeck);

    // Small dark rubber center mat (compact so main color dominates!)
    const footMat = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.05, 0.62), darkMat);
    footMat.position.set(0, 0.50, -0.18);
    visual.add(footMat);

    // Plump rounded rear scooter hip/fender bulb (signature chubby Vespa silhouette!)
    const rearBulb = new THREE.Mesh(new THREE.SphereGeometry(0.56, 20, 16), mainMat);
    rearBulb.scale.set(1.06, 0.72, 1.24);
    rearBulb.position.set(0, 0.58, 0.44);
    visual.add(rearBulb);

    // Front sculpted leg-shield apron (tall & chubby, main color!)
    const apron = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.48, 0.86, 18), mainMat);
    apron.scale.set(1.12, 1, 0.74);
    apron.rotation.x = 0.22;
    apron.position.set(0, 0.78, -0.64);
    visual.add(apron);

    // Cute front tie/grille badge on nose
    const noseTie = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.38, 0.10), chromeMat);
    noseTie.rotation.x = 0.22;
    noseTie.position.set(0, 0.78, -0.92);
    visual.add(noseTie);

    // --- Headlight Cowl + Glowing Round Lamp + Handlebars ---
    const headCowl = new THREE.Mesh(new THREE.SphereGeometry(0.28, 16, 14), mainMat);
    headCowl.scale.set(1.45, 1.06, 1.15);
    headCowl.position.set(0, 1.24, -0.62);
    visual.add(headCowl);

    const lampRim = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.13, 18), chromeMat);
    lampRim.rotation.x = Math.PI / 2;
    lampRim.position.set(0, 1.31, -0.88);
    lampRim.rotation.x -= 0.42;
    visual.add(lampRim);

    const lampGlass = new THREE.Mesh(new THREE.SphereGeometry(0.195, 14, 12), headlightMat);
    lampGlass.scale.set(1, 1, 0.55);
    lampGlass.rotation.x = 0.42;
    lampGlass.position.set(0, 1.35, -0.95);
    visual.add(lampGlass);

    // Wide Chrome Handlebars + Grips
    const barGeo = new THREE.CylinderGeometry(0.055, 0.055, 1.18, 10);
    barGeo.rotateZ(Math.PI / 2);
    const handlebar = new THREE.Mesh(barGeo, chromeMat);
    handlebar.position.set(0, 1.25, -0.56);
    visual.add(handlebar);

    const gripGeo = new THREE.CylinderGeometry(0.075, 0.075, 0.26, 10);
    gripGeo.rotateZ(Math.PI / 2);
    const gripL = new THREE.Mesh(gripGeo, darkMat);
    gripL.position.set(-0.54, 1.25, -0.56);
    visual.add(gripL);
    const gripR = new THREE.Mesh(gripGeo, darkMat);
    gripR.position.set(0.54, 1.25, -0.56);
    visual.add(gripR);

    // Cute Round Wing Mirrors
    [-0.44, 0.44].forEach((mx) => {
      const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.24, 8), chromeMat);
      stalk.position.set(mx, 1.38, -0.58);
      stalk.rotation.z = mx < 0 ? 0.35 : -0.35;
      visual.add(stalk);

      const mirror = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.05, 14), chromeMat);
      mirror.rotation.x = Math.PI / 2;
      mirror.position.set(mx * 1.16, 1.48, -0.58);
      visual.add(mirror);
    });

    // --- Plump Rounded Saddle (at center) ---
    const saddle = new THREE.Mesh(new THREE.SphereGeometry(0.38, 16, 12), seatMat);
    saddle.scale.set(0.95, 0.45, 1.18);
    saddle.position.set(0, 0.92, 0.14);
    visual.add(saddle);

    // --- CHUNKY SATURATED REAR CARGO BOX + BIG BOLD WHITE ARROW ON TOP! ---
    const stripeHex = theme.id === 'blue' ? '#ffffff' : theme.id === 'red' ? '#fde047' : null;
    const arrowTex = createBoxArrowTexture(theme.body, stripeHex);
    const seam = toyMat(theme.bodyDark, 0.4);
    const cargoBox = new THREE.Mesh(roundedBox(1.06, 0.61, 0.92, 0.145), mainMat);
    cargoBox.position.set(0, 1.085, 0.79);
    const lidRim = new THREE.Mesh(roundedBox(1.07, 0.10, 0.93, 0.045), seam);
    lidRim.position.set(0, 1.306, 0.79);
    const lid = new THREE.Mesh(roundedBox(1.1, 0.22, 0.98, 0.094), mainMat);
    lid.position.set(0, 1.435, 0.79);
    const arrow = new THREE.Mesh(new THREE.PlaneGeometry(0.91, 0.82),
      new THREE.MeshBasicMaterial({ map: arrowTex, transparent: true, depthWrite: false, toneMapped: false }));
    arrow.rotation.x = -Math.PI / 2;
    arrow.position.set(0, 1.55, 0.79);
    visual.add(cargoBox, lidRim, lid, arrow);

    // --- Theme-Specific Signature Details! ---
    if (theme.id === 'yellow') {
      // Iconic Meituan-style adorable black kangaroo ears on top of the yellow delivery box!
      const earGeo = new THREE.SphereGeometry(0.10, 12, 10);
      [-0.46, 0.46].forEach((ex) => {
        const ear = new THREE.Mesh(earGeo, darkMat);
        ear.scale.set(0.66, 1.25, 0.6);
        ear.rotation.z = ex < 0 ? 0.18 : -0.18;
        ear.position.set(ex, 1.55, 0.46);
        visual.add(ear);
      });
    } else if (theme.id === 'pink') {
      // Cute woven front wicker basket with colorful veggies/flowers!
      const basketMat = toyMat(0xd99b52, 0.78, 0.02);
      const basket = new THREE.Mesh(roundedBox(0.72, 0.38, 0.39, 0.08), basketMat);
      basket.position.set(0, 0.98, -1.13);
      visual.add(basket);
      // Tiny colorful veggies & flower puffs peeking out
      const vegColors = [0x4ade80, 0xfb923c, 0xfef08a, 0xf43f5e];
      vegColors.forEach((vc, idx) => {
        const puff = new THREE.Mesh(new THREE.SphereGeometry(0.125, 10, 8), toyMat(vc, 0.4));
        puff.position.set(-0.25 + idx * 0.165, 1.2, -1.18 + (idx % 2) * 0.11);
        visual.add(puff);
      });
    } else if (theme.id === 'blue') {
      // Translucent cyan sport windshield
      const shieldMat = new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.65,
        roughness: 0.1,
      });
      const shield = new THREE.Mesh(roundedBox(0.78, 0.49, 0.09, 0.04), shieldMat);
      shield.rotation.x = -0.32;
      shield.position.set(0, 1.44, -0.72);
      visual.add(shield);
    } else if (theme.id === 'mint') {
      const rack = new THREE.Mesh(roundedBox(0.82, 0.24, 0.38, 0.1), toyMat(0x12624d));
      rack.position.set(0, 0.98, -1.1);
      visual.add(rack);
      const trim = new THREE.Mesh(roundedBox(0.85, 0.08, 0.4, 0.035), toyMat(0xffefac));
      trim.position.set(0, 1.1, -1.1);
      visual.add(trim);
    } else if (theme.id === 'red') {
      // Sporty gold racing stripe along front apron
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.62, 0.06), toyMat(0xfde047, 0.2));
      stripe.rotation.x = 0.22;
      stripe.position.set(0, 0.78, -0.94);
      visual.add(stripe);
    } else if (theme.id === 'purple') {
      // Neon cyan glowing side LED light strips
      const neonMat = new THREE.MeshStandardMaterial({
        color: 0x22d3ee,
        emissive: 0x06b6d4,
        emissiveIntensity: 1.2,
        roughness: 0.2,
      });
      [-0.46, 0.46].forEach((nx) => {
        const bar = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.10, 1.10), neonMat);
        bar.position.set(nx, 0.44, 0.05);
        visual.add(bar);
      });
    }

    batchPaint(visual);
    arrow.name = 'direction';
    enableShadow(visual);
    arrow.castShadow = false;
    for (const mesh of visual.children) mesh.userData.sharedScooterPart = true;
    scooterBodies.set(theme.id, visual);
    return visual.clone();
  }

  function createTarp() {
    const tarpGroup = new THREE.Group();
    const tarpArrowTex = createBoxArrowTexture('#94a3b8', null);
    const tarpShell = new THREE.Mesh(roundedBox(1.17, 1.32, 2.47, 0.41), toyMat(0x758ca7, 0.76));
    tarpShell.position.set(0, 0.79, 0.02);
    tarpGroup.add(tarpShell);
    const belt = new THREE.Mesh(roundedBox(1.2, 0.17, 2.49, 0.08), toyMat(0x425872));
    belt.position.set(0, 0.43, 0.02);
    tarpGroup.add(belt);
    const tarpArrow = new THREE.Mesh(new THREE.PlaneGeometry(0.94, 0.92),
      new THREE.MeshBasicMaterial({ map: tarpArrowTex, transparent: true, depthWrite: false }));
    tarpArrow.rotation.x = -Math.PI / 2;
    tarpArrow.position.set(0, 1.46, -0.49);
    tarpGroup.add(tarpArrow);

    // Floating golden '?' disc hovering above tarp
    const qSprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: createQuestionBadgeTexture(), toneMapped: false }));
    qSprite.scale.set(0.85, 0.85, 1);
    qSprite.position.set(0, 1.78, 0.53);
    tarpGroup.add(qSprite);
    enableShadow(tarpGroup);
    tarpArrow.castShadow = false;
    return { tarpGroup, qSprite };
  }

  function createChain(lockCount) {
    const lockGroup = new THREE.Group();
    const chainMat = toyMat(0x334155, 0.35, 0.65);
    const bar1 = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.14, 0.14), chainMat);
    bar1.rotation.y = 0.72;
    bar1.position.set(0, 1.54, 0.12);
    const bar2 = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.14, 0.14), chainMat);
    bar2.rotation.y = -0.72;
    bar2.position.set(0, 1.54, 0.12);
    const padBody = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.38, 0.22), toyMat(0xef4444, 0.28, 0.25));
    padBody.position.set(0, 1.72, 0.12);
    const padShackle = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.048, 8, 16, Math.PI), toyMat(0xe2e8f0, 0.2, 0.75));
    padShackle.position.set(0, 1.92, 0.12);
    const lockSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: createLockBadgeTexture(lockCount || 1), toneMapped: false })
    );
    lockSprite.scale.set(0.82, 0.82, 1);
    lockSprite.position.set(0, 2.34, -0.18);
    lockGroup.add(bar1, bar2, padBody, padShackle, lockSprite);
    enableShadow(lockGroup);
    return { lockGroup, lockSprite };
  }

  function createScooter(theme, hasTarp, lockCount) {
    const root = new THREE.Group();
    const visual = new THREE.Group();
    root.add(visual);
    const body = scooterBody(theme);
    body.visible = !hasTarp;
    visual.add(body);
    const { tarpGroup, qSprite } = hasTarp ? createTarp() : {};
    const { lockGroup, lockSprite } = lockCount > 0 ? createChain(lockCount) : {};
    if (tarpGroup) visual.add(tarpGroup);
    if (lockGroup) visual.add(lockGroup);

    // Tight accurate hitbox matching the physical scooter hull (shared geometry/material)
    if (!sharedCache.scooterHitGeo) {
      sharedCache.scooterHitGeo = markShared(new THREE.BoxGeometry(1.18, 1.25, 2.38));
      sharedCache.scooterHitMat = markShared(new THREE.MeshBasicMaterial({ visible: false }));
    }
    const hitbox = new THREE.Mesh(sharedCache.scooterHitGeo, sharedCache.scooterHitMat);
    hitbox.position.set(0, 0.64, 0.0);
    root.add(hitbox);

    // Rider mount anchor (where a Q-chibi rider hops onto the saddle during Match-3!)
    const riderAnchor = new THREE.Group();
    riderAnchor.position.set(0, 0.88, 0.06);
    visual.add(riderAnchor);

    // A soft contact shadow keeps the tyres visually connected to the ground (shared across scooters).
    if (!signTexCache.contact) {
      const c = document.createElement('canvas');
      c.width = c.height = 64;
      const ctx = c.getContext('2d');
      const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
      gradient.addColorStop(0, '#15203499');
      gradient.addColorStop(0.62, '#15203452');
      gradient.addColorStop(1, '#15203400');
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, 64, 64);
      signTexCache.contact = new THREE.CanvasTexture(c);
    }
    if (!sharedCache.contactGeo) {
      sharedCache.contactGeo = markShared(new THREE.PlaneGeometry(1.68, 2.86));
      sharedCache.contactMat = markShared(new THREE.MeshBasicMaterial({
        map: signTexCache.contact,
        transparent: true,
        depthWrite: false,
      }));
    }
    const contact = new THREE.Mesh(sharedCache.contactGeo, sharedCache.contactMat);
    contact.rotation.x = -Math.PI / 2;
    contact.position.y = 0.032;
    root.add(contact);

    return {
      root,
      visual,
      hitbox,
      tarpGroup,
      qSprite,
      lockGroup,
      lockSprite,
      riderAnchor,
      arrow: body.getObjectByName('direction'),
      updateLockCount(cnt) {
        lockGroup.visible = cnt > 0;
        if (cnt > 0) {
          lockSprite.material.map = createLockBadgeTexture(cnt);
          lockSprite.material.needsUpdate = true;
        }
      },
      revealVisual() {
        body.visible = true;
      },
    };
  }

  /* =========================================================
     2. ADORABLE Q-CHIBI 3D HELMETED COMMUTER (Bus Mania Style!)
     ========================================================= */
  function createRider(theme) {
    const group = new THREE.Group();
    const colMat = toyMat(theme.body, 0.30, 0.06);
    const skinMat = toyMat(0xffdfc4, 0.55, 0.02);
    const pantsMat = toyMat(0x334155, 0.65, 0.05);
    const visorMat = toyMat(0x0f172a, 0.15, 0.35);

    // Stubby animated legs (shared geometry)
    if (!sharedCache.riderLegGeo) {
      sharedCache.riderLegGeo = markShared(new THREE.CylinderGeometry(0.10, 0.09, 0.36, 10));
    }
    const legL = new THREE.Mesh(sharedCache.riderLegGeo, pantsMat);
    legL.position.set(-0.13, 0.18, 0);
    group.add(legL);
    const legR = new THREE.Mesh(sharedCache.riderLegGeo, pantsMat);
    legR.position.set(0.13, 0.18, 0);
    group.add(legR);

    // Chubby hoodie torso + tiny backpack batched into one draw call
    const torsoGroup = new THREE.Group();
    const torso = new THREE.Mesh(new THREE.SphereGeometry(0.28, 14, 12), colMat);
    torso.scale.set(1.0, 1.15, 0.88);
    torso.position.set(0, 0.54, 0);
    torsoGroup.add(torso);

    const pack = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.34, 0.18), toyMat(theme.bodyDark, 0.45));
    pack.position.set(0, 0.55, 0.24);
    torsoGroup.add(pack);
    batchPaint(torsoGroup);
    group.add(torsoGroup);

    // Tilt the helmet and face together so the waiting riders can look up.
    const head = new THREE.Group();
    head.position.set(0, 1.03, 0);
    group.add(head);
    const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.37, 18, 12), colMat);
    helmet.scale.set(1.05, 1, 1);
    head.add(helmet);
    const face = new THREE.Mesh(new THREE.SphereGeometry(0.30, 16, 10), skinMat);
    face.scale.set(1.02, 0.87, 0.58);
    face.position.set(0, -0.046, -0.23);
    head.add(face);
    const rim = new THREE.Mesh(roundedBox(0.64, 0.10, 0.28, 0.048), toyMat(theme.bodyDark));
    rim.position.set(0, 0.162, -0.27);
    head.add(rim);
    const stripe = new THREE.Mesh(new THREE.SphereGeometry(0.38, 14, 10), toyMat(0xfff6dc));
    stripe.scale.set(0.24, 1, 0.90);
    head.add(stripe);
    for (const sign of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.047, 8, 6), visorMat);
      eye.position.set(sign * 0.115, -0.036, -0.392);
      eye.scale.y = 1.35;
      head.add(eye);
      const cheek = new THREE.Mesh(new THREE.SphereGeometry(0.042, 8, 6), toyMat(0xff7e73));
      cheek.position.set(sign * 0.187, -0.11, -0.354);
      head.add(cheek);
    }
    batchPaint(head);
    const arms = [-1, 1].map((side) => {
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.25, 0.68, 0);
      const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.085, 0.27, 9), colMat);
      sleeve.position.y = -0.09;
      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.097, 10, 8), skinMat);
      hand.position.y = -0.245;
      pivot.add(sleeve, hand);
      batchPaint(pivot);
      pivot.rotation.z = side * 0.22;
      group.add(pivot);
      return pivot;
    });

    enableShadow(group);
    return { group, legL, legR, head, arm: arms[1], otherArm: arms[0] };
  }

  /* =========================================================
     3. 3D SUBWAY EXIT CANOPY ("地铁A口"), TREES, BOLLARDS, PROPS
     ========================================================= */
  function createSubwayCanopy(location) {
    const g = new THREE.Group();
    const frameMat = toyMat(0x2a6b60, 0.35, 0.25);
    const glassMat = new THREE.MeshStandardMaterial({
      color: srgbColor(0x2cbebe),
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.72,
      roughness: 0.12,
      metalness: 0.15,
    });
    const concreteMat = toyMat(0xd6d3d1, 0.78, 0.02);
    const stairMat = toyMat(0x94a3b8, 0.8, 0.05);

    // Concrete U-shaped stairwell base walls
    const wallL = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.72, 3.2), concreteMat);
    wallL.position.set(-1.35, 0.36, 0);
    g.add(wallL);
    const wallR = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.72, 3.2), concreteMat);
    wallR.position.set(1.35, 0.36, 0);
    g.add(wallR);
    const wallBack = new THREE.Mesh(new THREE.BoxGeometry(2.92, 0.9, 0.24), concreteMat);
    wallBack.position.set(0, 0.45, -1.55);
    g.add(wallBack);

    // Dark stairwell pit & steps inside
    const pit = new THREE.Mesh(new THREE.BoxGeometry(2.48, 0.06, 2.9), toyMat(0x1e293b, 0.9));
    pit.position.set(0, 0.03, -0.1);
    g.add(pit);
    for (let s = 0; s < 5; s++) {
      const step = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.1, 0.32), stairMat);
      step.position.set(0, 0.08 + s * 0.02, 1.0 - s * 0.45);
      g.add(step);
    }

    // Arched translucent teal-glass canopy roof!
    const archGeo = new THREE.CylinderGeometry(1.42, 1.42, 3.3, 18, 1, true, 0, Math.PI);
    archGeo.rotateZ(Math.PI / 2);
    archGeo.rotateY(Math.PI / 2);
    const glassRoof = new THREE.Mesh(archGeo, glassMat);
    glassRoof.position.set(0, 1.15, 0);
    g.add(glassRoof);

    // Steel structural ribs along the glass arch
    for (let i = -1.55; i <= 1.56; i += 0.77) {
      const rib = new THREE.Mesh(new THREE.TorusGeometry(1.44, 0.055, 8, 20, Math.PI), frameMat);
      rib.position.set(0, 1.15, i);
      g.add(rib);
    }

    // Crisp Glowing "地铁A口" Signboard mounted on front arch!
    const signTex = createSignTexture(location.replace('早高峰', ''), '#17594a', '#ffffff', '#86efac');
    const signMat = new THREE.MeshBasicMaterial({ map: signTex, toneMapped: false });
    const signBox = new THREE.Mesh(
      new THREE.BoxGeometry(3.32, 0.91, 0.14),
      [frameMat, frameMat, frameMat, frameMat, signMat, frameMat]
    );
    signBox.position.set(0, 2.35, 1.56);
    signBox.rotation.x = -0.68;
    g.add(signBox);

    enableShadow(g);
    return g;
  }

  function createToyTree(scale, greens = [0x228561, 0x2ea668, 0x256d55, 0x64bd57]) {
    const g = new THREE.Group();
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.26, 1.2, 10), toyMat(0x8b5a2b, 0.8));
    trunk.position.y = 0.6;
    g.add(trunk);

    const puffs = [
      [0, 1.65, 0, 0.85],
      [-0.52, 1.38, 0.25, 0.62],
      [0.52, 1.42, -0.18, 0.64],
      [0.18, 1.40, 0.48, 0.58],
      [-0.22, 1.48, -0.45, 0.56],
      [0.05, 2.15, 0.04, 0.55],
    ];
    puffs.forEach(([x, y, z, r], i) => {
      const m = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 1), toyMat(greens[i % greens.length], 0.65));
      m.position.set(x, y, z);
      g.add(m);
    });

    const s = scale || 1;
    g.scale.set(s, s, s);
    batchPaint(g);
    enableShadow(g);
    return g;
  }

  function createBush(hasFlowers) {
    const g = new THREE.Group();
    const mat = toyMat(0x37b24d, 0.68);
    [
      [0, 0.34, 0, 0.42],
      [-0.32, 0.26, 0.1, 0.3],
      [0.32, 0.28, -0.08, 0.32],
    ].forEach(([x, y, z, r]) => {
      const s = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 1), mat);
      s.position.set(x, y, z);
      g.add(s);
    });
    if (hasFlowers) {
      [0xf43f5e, 0xfacc15, 0xffffff, 0xfb923c].forEach((fc, i) => {
        const fl = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 6), toyMat(fc, 0.4));
        fl.position.set(-0.22 + i * 0.15, 0.58 + (i % 2) * 0.08, 0.16 - (i % 2) * 0.18);
        g.add(fl);
      });
    }
    batchPaint(g);
    enableShadow(g);
    return g;
  }

  function createBollard() {
    const g = new THREE.Group();
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.52, 0.22, 18), toyMat(0x94a3b8, 0.6));
    base.position.y = 0.11;
    g.add(base);

    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.42, 0.72, 18), toyMat(0xfacc15, 0.3));
    body.position.y = 0.52;
    g.add(body);

    // Dark hazard stripe bands
    const band1 = new THREE.Mesh(new THREE.CylinderGeometry(0.39, 0.405, 0.18, 18), toyMat(0x1e293b, 0.4));
    band1.position.y = 0.48;
    g.add(band1);
    const band2 = new THREE.Mesh(new THREE.CylinderGeometry(0.37, 0.38, 0.14, 18), toyMat(0x1e293b, 0.4));
    band2.position.y = 0.74;
    g.add(band2);

    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.36, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.5), toyMat(0xfacc15, 0.24));
    dome.position.y = 0.88;
    g.add(dome);

    batchPaint(g);
    enableShadow(g);
    return g;
  }

  function createStreetLamp() {
    const g = new THREE.Group();
    const metal = toyMat(0x334155, 0.4, 0.5);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, 2.3, 10), metal);
    pole.position.y = 1.15;
    g.add(pole);
    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.18, 10), metal);
    cap.position.y = 2.48;
    g.add(cap);
    const bulb = new THREE.Mesh(
      new THREE.SphereGeometry(0.16, 12, 10),
      new THREE.MeshStandardMaterial({ color: 0xfffbeb, emissive: 0xfde68a, emissiveIntensity: 0.7 })
    );
    bulb.position.y = 2.32;
    g.add(bulb);
    enableShadow(g);
    return g;
  }

  function createParkBench() {
    const g = new THREE.Group();
    const wood = toyMat(0xb46936, 0.65);
    const iron = toyMat(0x334155, 0.45, 0.4);
    const seat = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.10, 0.52), wood);
    seat.position.y = 0.42;
    g.add(seat);
    const back = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.44, 0.09), wood);
    back.position.set(0, 0.72, -0.22);
    back.rotation.x = -0.15;
    g.add(back);
    [-0.6, 0.6].forEach((lx) => {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.44, 0.48), iron);
      leg.position.set(lx, 0.22, 0);
      g.add(leg);
    });
    batchPaint(g);
    enableShadow(g);
    return g;
  }

  // Cute glowing neon frame on the sunlit asphalt for Boarding/Charging Bays
  function createBoardingBay(locked) {
    const g = new THREE.Group();
    const w = 1.38;
    const d = 2.45;
    const baseColor = locked ? 0xf59e0b : 0x38bdf8;

    // Inner subtle glowing pad + shared bay geometries
    if (!sharedCache.bayPadGeo) {
      const t = 0.09;
      sharedCache.bayPadGeo = markShared(new THREE.PlaneGeometry(w - 0.12, d - 0.12));
      sharedCache.bayRimGeo = markShared(mergePositionedBoxes([
        [w, 0.04, t, 0, 0.04, -d / 2],
        [w, 0.04, t, 0, 0.04, d / 2],
        [t, 0.04, d, -w / 2, 0.04, 0],
        [t, 0.04, d, w / 2, 0.04, 0],
      ]));
      const bolt = new THREE.Shape();
      bolt.moveTo(0.10, 0.53);
      bolt.lineTo(-0.32, -0.045);
      bolt.lineTo(-0.055, -0.045);
      bolt.lineTo(-0.14, -0.53);
      bolt.lineTo(0.32, 0.09);
      bolt.lineTo(0.05, 0.09);
      bolt.closePath();
      sharedCache.bayBoltGeo = markShared(new THREE.ShapeGeometry(bolt));
      sharedCache.bayBoltMat = markShared(new THREE.MeshBasicMaterial({ color: 0xc7f6ff, toneMapped: false }));
      sharedCache.bayPostGeo = markShared(roundedBox(0.55, 0.65, 0.39, 0.09));
      sharedCache.bayPostMat = markShared(toyMat(0xf8fafc, 0.25));
      sharedCache.bayLedGeo = markShared(roundedBox(0.36, 0.08, 0.18, 0.03));
      sharedCache.bayLockBodyGeo = markShared(roundedBox(0.65, 0.51, 0.28, 0.085));
      sharedCache.bayLockBodyMat = markShared(toyMat(0xf59e0b, 0.22, 0.3));
      sharedCache.bayShackleGeo = markShared(new THREE.TorusGeometry(0.18, 0.055, 8, 16, Math.PI));
      sharedCache.bayShackleMat = markShared(toyMat(0xfef08a, 0.2, 0.6));
      sharedCache.bayHitGeo = markShared(new THREE.BoxGeometry(w + 0.1, 1.0, d + 0.2));
      sharedCache.bayHitMat = markShared(new THREE.MeshBasicMaterial({ visible: false }));
    }

    const padMat = new THREE.MeshBasicMaterial({
      color: locked ? 0xfef08a : 0xe0f2fe,
      transparent: true,
      opacity: locked ? 0.34 : 0.18,
    });
    const pad = new THREE.Mesh(sharedCache.bayPadGeo, padMat);
    pad.rotation.x = -Math.PI / 2;
    pad.position.y = 0.03;
    g.add(pad);

    // Crisp glowing neon rectangular border (merged 4 bars into 1 draw call)
    const rimMat = new THREE.MeshStandardMaterial({
      color: locked ? 0xfde047 : 0xffffff,
      emissive: baseColor,
      emissiveIntensity: 0.75,
      roughness: 0.2,
    });
    const rimMesh = new THREE.Mesh(sharedCache.bayRimGeo, rimMat);
    g.add(rimMesh);

    const charging = new THREE.Mesh(sharedCache.bayBoltGeo, sharedCache.bayBoltMat);
    charging.rotation.x = -Math.PI / 2;
    charging.position.y = 0.065;
    charging.visible = !locked;
    g.add(charging);

    // Compact cute white-and-mint 3D EV charging mini-post at top of bay!
    const post = new THREE.Mesh(sharedCache.bayPostGeo, sharedCache.bayPostMat);
    post.position.set(0, 0.33, -d / 2 - 0.26);
    g.add(post);
    const led = new THREE.Mesh(
      sharedCache.bayLedGeo,
      new THREE.MeshStandardMaterial({
        color: locked ? 0xfacc15 : 0x38bdf8,
        emissive: locked ? 0xf59e0b : 0x0ea5e9,
        emissiveIntensity: 0.9,
      })
    );
    led.position.set(0, 0.66, -d / 2 - 0.23);
    g.add(led);

    // Floating golden padlock group if locked VIP bay
    const lockGroup = new THREE.Group();
    const lockBody = new THREE.Mesh(sharedCache.bayLockBodyGeo, sharedCache.bayLockBodyMat);
    lockBody.position.set(0, 0.45, 0);
    const shackle = new THREE.Mesh(sharedCache.bayShackleGeo, sharedCache.bayShackleMat);
    shackle.position.set(0, 0.68, 0);
    lockGroup.rotation.x = -0.7;
    lockGroup.add(lockBody, shackle);
    lockGroup.visible = !!locked;
    g.add(lockGroup);

    // Hitbox for clicking VIP locked slot directly in 3D
    const hitbox = new THREE.Mesh(sharedCache.bayHitGeo, sharedCache.bayHitMat);
    hitbox.position.y = 0.5;
    g.add(hitbox);

    enableShadow(post);

    return {
      group: g,
      padMat,
      rimMat,
      ledMat: led.material,
      lockGroup,
      hitbox,
      setState(mode) {
        charging.visible = mode === 'open';
        if (mode === 'locked') {
          lockGroup.visible = true;
          rimMat.color.setHex(0xfde047);
          rimMat.emissive.setHex(0xf59e0b);
          padMat.color.setHex(0xfef08a);
          padMat.opacity = 0.36;
          led.material.color.setHex(0xfacc15);
          led.material.emissive.setHex(0xf59e0b);
        } else if (mode === 'occupied') {
          lockGroup.visible = false;
          rimMat.color.setHex(0x86efac);
          rimMat.emissive.setHex(0x22c55e);
          padMat.color.setHex(0x86efac);
          padMat.opacity = 0.34;
          led.material.color.setHex(0x4ade80);
          led.material.emissive.setHex(0x22c55e);
        } else {
          lockGroup.visible = false;
          rimMat.color.setHex(0xffffff);
          rimMat.emissive.setHex(0x38bdf8);
          padMat.color.setHex(0xe0f2fe);
          padMat.opacity = 0.22;
          led.material.color.setHex(0x38bdf8);
          led.material.emissive.setHex(0x0ea5e9);
        }
      },
    };
  }

  // Charming sunlit neighborhood storefront peeking at top edge of diorama
  function createShopFacade(accent) {
    const g = new THREE.Group();
    const wall = new THREE.Mesh(new THREE.BoxGeometry(7.2, 2.8, 2.2), toyMat(0xf5e6cf, 0.72));
    wall.position.set(0, 1.4, 0);
    g.add(wall);

    const roof = new THREE.Mesh(roundedBox(7.5, 0.42, 2.5, 0.15), toyMat(accent, 0.65));
    roof.position.set(0, 2.95, 0);
    g.add(roof);

    const roofInset = new THREE.Mesh(roundedBox(7.04, 0.1, 2.03, 0.04), toyMat(0xf7deae, 0.75));
    roofInset.position.set(0, 3.16, 0);
    g.add(roofInset);
    for (const x of [-2.65, -1.56]) {
      const vent = new THREE.Mesh(roundedBox(0.97, 0.4, 1.04, 0.08), toyMat(0xe9f4f5));
      vent.position.set(x, 3.35, -0.21);
      const fan = new THREE.Mesh(new THREE.CylinderGeometry(0.33, 0.33, 0.07, 16), toyMat(0x496679));
      fan.position.set(x, 3.55, -0.21);
      g.add(vent, fan);
    }
    // Striped café / convenience store awning
    for (let i = 0; i < 6; i++) {
      const aw = new THREE.Mesh(
        new THREE.BoxGeometry(0.95, 0.14, 0.95),
        toyMat(i % 2 === 0 ? accent : 0xffffff, 0.5)
      );
      aw.rotation.x = 0.35;
      aw.position.set(-2.38 + i * 0.95, 1.91, 1.47);
      g.add(aw);
    }

    // Warm sunlit shop windows
    [-1.8, 0, 1.8].forEach((wx) => {
      const win = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.95, 0.12), toyMat(0x7dd3fc, 0.15, 0.2));
      win.position.set(wx, 0.92, 1.12);
      g.add(win);
    });

    batchPaint(g);
    enableShadow(g);
    return g;
  }

    // Cute front boarding spot indicator ring + bouncing pointer arrow for #1 front commuter
    function createFrontRiderMarker() {
      const g = new THREE.Group();
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.42, 0.58, 28),
        new THREE.MeshBasicMaterial({ color: 0xfef08a, side: THREE.DoubleSide })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.04;
      g.add(ring);

      const arrow = new THREE.Mesh(
        new THREE.ConeGeometry(0.24, 0.42, 12),
        new THREE.MeshStandardMaterial({
          color: srgbColor(0xfacc15),
          emissive: srgbColor(0xf59e0b),
          emissiveIntensity: 0.55,
          roughness: 0.25,
        })
      );
      arrow.rotation.x = Math.PI; // point straight down at the front commuter's head!
      arrow.position.y = 1.92;
      g.add(arrow);

      return { group: g, ring, arrow };
    }

  global.EBikeModels3D = {
    srgbColor,
    batchPaint,
    roundedBox,
    createSignTexture,
    createScooter,
    createRider,
    createFrontRiderMarker,
    createSubwayCanopy,
    createToyTree,
    createBush,
    createBollard,
    createStreetLamp,
    createParkBench,
    createBoardingBay,
    createShopFacade,
    createGrassTexture,
    createPlazaTileTexture,
    toyMat,
  };
})(window);
