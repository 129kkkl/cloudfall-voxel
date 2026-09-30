import * as THREE from 'three';
import { clamp, fbm, hash, noise, random, smooth } from './math.js';

export const CELL = 1.8;
export const STEP = 1.6;
export const WATER = {
  upper: 60,
  middle: 26.1,
  lake: 9.05,
  falls: [
    { x: 5.4, z: 13.65, top: 60, bottom: 26.1, width: 10.5 },
    { x: 8.5, z: 33.5, top: 26.1, bottom: 9.05, width: 8.2 },
  ],
};

export function lakeDistance(x, z) {
  return Math.hypot((x - 13) / 30, (z - 55) / 24);
}

export function inWater(x, z) {
  return lakeDistance(x, z) < 1.05
    || (z > -9 && z < 13.7 && Math.abs(x - 5.4) < 6)
    || (z >= 13.7 && z < 34.3 && Math.abs(x - 7) < 6.5);
}

function peak(x, z, cx, cz, height, radius, stretch = 1) {
  const dx = x - cx, dz = (z - cz) * stretch;
  const angle = Math.atan2(dz, dx);
  const ridge = 1 + Math.sin(angle * 5 + cx) * .085 + Math.cos(angle * 3 - cz) * .06;
  const distance = Math.hypot(dx, dz) / ridge;
  return height * Math.pow(clamp(1 - distance / radius), 1.22);
}

function elevation(x, z) {
  const edge = Math.hypot(x / 103, (z + 4) / 89);
  const irregularEdge = edge + (noise(x * .04 + 2, z * .04) - .5) * .13;
  if (irregularEdge > 1) return -5;

  const mountains = Math.max(
    peak(x, z, -26, -25, 103, 68, 1.04),
    peak(x, z, 35, -32, 78, 56, 1.08),
    peak(x, z, -2, -63, 73, 40, .91),
    peak(x, z, -69, -19, 46, 37, 1.2),
    peak(x, z, 68, -3, 40, 35, 1.1),
  );
  const detail = (fbm(x * .047, z * .047) - .46) * (8 + mountains * .12);
  let h = 7.6 + mountains + detail;
  h += Math.max(0, 1 - edge) * 4;
  h *= 1 - smooth(.91, 1.03, irregularEdge);

  // Carve an upper catchment, a ledge and a lower gorge into the same heightfield.
  // The water never floats above unrelated terrain: both outlets terminate at cliffs.
  const ledgeZ = Math.abs(x-5.4)<5.5 ? 13 : 13-Math.max(0,Math.abs(x-5.4)-5.5)*.36+(noise(x*.19,2)-.5)*3;
  if (z > -12 && z <= ledgeZ && x > -12 && x < 24) {
    const bank = Math.min(1, Math.min(x + 12, 24 - x) / 5) * smooth(-12, -5, z);
    const shoulder = 61.3-Math.max(0,Math.abs(x-5.4)-5.5)*.8+(noise(x*.18,z*.13)-.5)*3;
    h = Math.max(h, shoulder * bank);
    if ((z > -8 && Math.abs(x - 5.4) < 6.3) || Math.hypot((x-5.4)/10, (z+2)/9) < 1) h = 59.2;
  }
  if (z > 13 && z <= 33.8 && Math.abs(x - 7) < 15) {
    const distance = Math.abs(x-7);
    const bank = distance > 8 ? 27.2+(distance-8)*1.6+(noise(x*.17,z*.2)-.5)*3 : 25.6;
    const blend = 1-smooth(10,15,distance);
    h = h*(1-blend)+bank*blend;
  }
  if (z > 33.8 && z < 54 && Math.abs(x - 9) < 16) h = Math.min(h, 8);
  const lake = lakeDistance(x, z);
  if (z > 33.8 && lake < .98) h = Math.min(h, 6.4);
  else if (z > 33.8 && lake < 1.2) h = Math.min(h, 8 + (lake - .98) * 18);

  return Math.max(0, Math.floor(h / STEP) - 1);
}

function terrainColor(x, y, z, top, ao, distant = false) {
  const variation = hash(Math.round(x * 3), Math.round(z * 2) + Math.round(y)) - .5;
  let hex;
  if (distant) hex = top ? 0x8daea1 : 0x91a59c;
  else if (y > 77 + (noise(x * .08, z * .08) - .5) * 15) hex = top ? 0xfffce9 : 0xe5ece1;
  else if (top && y < 43 && !inWater(x, z)) hex = y < 16 ? 0x78986b : 0x8b9a73;
  else if (top && y < 65 && noise(x * .095, z * .095) > .49) hex = 0x95a38c;
  else hex = [0x9ca99b, 0x91a299, 0xb3b9a3, 0x879991, 0xa3ad9e][Math.abs(Math.floor(y / 7)) % 5];
  const color = new THREE.Color(hex);
  color.multiplyScalar((top ? 1 : .87) * (1 + variation * .12) * ao);
  return color;
}

function buildSurface(data, nx, nz, cell, step, originX, originZ, distant = false) {
  const positions = [], normals = [], colors = [], indices = [];
  let visibleVoxels = 0;
  const height = (i, j) => i < 0 || j < 0 || i >= nx || j >= nz ? -5 : data[j * nx + i];
  const quad = (vertices, normal, color) => {
    const start = positions.length / 3;
    for (const vertex of vertices) {
      positions.push(...vertex);
      normals.push(...normal);
      colors.push(color.r, color.g, color.b);
    }
    indices.push(start, start + 1, start + 2, start, start + 2, start + 3);
  };

  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const h = height(i, j);
    if (h < 0) continue;
    const x = originX + i * cell, z = originZ + j * cell;
    const x0 = x - cell / 2, x1 = x + cell / 2, z0 = z - cell / 2, z1 = z + cell / 2;
    const y = (h + 1) * step;
    const neighbors = [height(i + 1, j), height(i - 1, j), height(i, j + 1), height(i, j - 1)];
    const ao = 1 - neighbors.filter(n => n > h).length * .045;
    quad([[x0, y, z0], [x0, y, z1], [x1, y, z1], [x1, y, z0]], [0, 1, 0], terrainColor(x, y, z, true, ao, distant));
    visibleVoxels += Math.max(1, h - Math.min(...neighbors));

    neighbors.forEach((neighbor, face) => {
      for (let k = Math.max(-5, neighbor + 1); k <= h; k++) {
        const y0 = k * step, y1 = (k + 1) * step;
        const color = terrainColor(x, y1, z, false, k < h - 2 ? .92 : 1, distant);
        if (face === 0) quad([[x1,y0,z0],[x1,y1,z0],[x1,y1,z1],[x1,y0,z1]], [1,0,0], color);
        else if (face === 1) quad([[x0,y0,z1],[x0,y1,z1],[x0,y1,z0],[x0,y0,z0]], [-1,0,0], color);
        else if (face === 2) quad([[x1,y0,z1],[x1,y1,z1],[x0,y1,z1],[x0,y0,z1]], [0,0,1], color);
        else quad([[x0,y0,z0],[x0,y1,z0],[x1,y1,z0],[x1,y0,z0]], [0,0,-1], color);
      }
    });
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  const mesh = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ vertexColors: true }));
  mesh.castShadow = !distant;
  mesh.receiveShadow = !distant;
  mesh.name = distant ? 'distant-voxel-ridges' : 'exposed-voxel-terrain';
  return { mesh, visibleVoxels };
}

export function createTerrain(scene) {
  const nx = 119, nz = 105, ox = -(nx - 1) * CELL / 2, oz = -(nz - 1) * CELL / 2;
  const data = new Int16Array(nx * nz);
  for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) data[z * nx + x] = elevation(ox + x * CELL, oz + z * CELL);
  const surface = buildSurface(data, nx, nz, CELL, STEP, ox, oz);
  scene.add(surface.mesh);
  const heightAt = (x, z) => {
    const i = Math.round((x - ox) / CELL), j = Math.round((z - oz) / CELL);
    return i >= 0 && j >= 0 && i < nx && j < nz ? (data[j * nx + i] + 1) * STEP : -6.4;
  };

  const farX = 77, farZ = 34, farCell = 3.6, far = new Int16Array(farX * farZ);
  for (let j = 0; j < farZ; j++) for (let i = 0; i < farX; i++) {
    const x = (i - farX / 2) * farCell, z = (j - farZ / 2) * farCell;
    let h = Math.max(peak(x,z,-85,8,58,64,.9), peak(x,z,-6,-13,69,51,.85), peak(x,z,61,3,54,56,.94), peak(x,z,112,-11,43,37,1));
    h += (fbm(x * .05, z * .05) - .5) * 8;
    far[j * farX + i] = h > 1 ? Math.floor(h / 3) : -5;
  }
  const ridges = buildSurface(far, farX, farZ, farCell, 3, -farX / 2 * farCell, -farZ / 2 * farCell, true);
  ridges.mesh.position.set(-20, 4, -142);
  ridges.mesh.material.transparent = true;
  ridges.mesh.material.opacity = .47;
  ridges.mesh.material.depthWrite = false;
  // Let the distant ridge bases dissolve into the atmosphere instead of exposing a slab edge.
  ridges.mesh.material.onBeforeCompile = shader => {
    shader.vertexShader = 'varying float vRidgeHeight;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvRidgeHeight=(modelMatrix*vec4(transformed,1.0)).y;');
    shader.fragmentShader = 'varying float vRidgeHeight;\n' + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a*=smoothstep(4.0,28.0,vRidgeHeight);');
  };
  ridges.mesh.material.customProgramCacheKey = () => 'atmospheric-ridge-v1';
  scene.add(ridges.mesh);
  return { heightAt, surface, ridges, visibleVoxels: surface.visibleVoxels + ridges.visibleVoxels };
}

export function instanceBoxes(boxes, material, name, castShadow = true) {
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1,1,1), material, boxes.length);
  const matrix = new THREE.Matrix4(), position = new THREE.Vector3(), scale = new THREE.Vector3(), quaternion = new THREE.Quaternion(), color = new THREE.Color();
  boxes.forEach((box, i) => {
    position.set(box.x, box.y, box.z);
    scale.set(box.sx ?? box.s ?? 1, box.sy ?? box.s ?? 1, box.sz ?? box.s ?? 1);
    matrix.compose(position, quaternion, scale);
    mesh.setMatrixAt(i, matrix);
    if (box.color !== undefined) mesh.setColorAt(i, color.set(box.color).multiplyScalar(box.shade ?? 1));
  });
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingSphere();
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  mesh.name = name;
  return mesh;
}

export function createVegetation(scene, heightAt) {
  const rng = random(421002), trunks = [], leaves = [], grasses = [], ends = [];
  for (let attempt = 0; attempt < 9000 && trunks.length < 610; attempt++) {
    const x = (rng() - .5) * 192, z = (rng() - .5) * 158;
    const y = heightAt(x,z);
    if (y < 4 || y > 49 || inWater(x,z)) continue;
    if (Math.max(Math.abs(heightAt(x + CELL,z) - y), Math.abs(heightAt(x,z + CELL) - y)) > 4.8) continue;
    if (noise(x * .09,z * .09) < .26 || (z > -12 && z < 40 && Math.abs(x - 6) < 10)) continue;
    const treeHeight = 5.7 + rng() * 5.5;
    const amber = rng() < .065;
    const color = amber ? [0xb7a06e,0xc3b17c,0x9da379][Math.floor(rng()*3)] : [0x426d5a,0x557b60,0x6b8761,0x3a6355,0x77916c][Math.floor(rng()*5)];
    trunks.push({x,y:y+treeHeight*.27,z,sx:.52,sy:treeHeight*.54,sz:.52,color:0x74684c});
    const width = treeHeight * .49;
    for (let layer = 0; layer < 5; layer++) {
      const layerWidth = width * (1 - layer * .175), ly = y + 2 + layer * treeHeight * .16;
      leaves.push({x,y:ly,z,sx:layerWidth,sy:treeHeight*.19,sz:layerWidth,color,shade: .84 + layer*.04 + rng()*.05});
      if (layer < 2) {
        const s = layerWidth*.38;
        for (const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]) leaves.push({x:x+dx*layerWidth*.44,y:ly-.2,z:z+dz*layerWidth*.44,sx:s,sy:treeHeight*.13,sz:s,color,shade:.88});
      }
    }
    ends.push(leaves.length);
  }
  for (let i = 0; i < 2100; i++) {
    const x = (rng()-.5)*188,z = (rng()-.5)*158,y = heightAt(x,z);
    if (y < 4 || y > 40 || inWater(x,z)) continue;
    const s = .5+rng()*.8;
    grasses.push({x,y:y+s*.35,z,sx:s,sy:s*.7,sz:s,color:rng()>.94 ? 0xd4c891 : 0x7a9567,shade:.9+rng()*.2});
  }
  const bark = instanceBoxes(trunks, new THREE.MeshLambertMaterial(), 'pine-trunks');
  const canopy = instanceBoxes(leaves, new THREE.MeshLambertMaterial(), 'voxel-pine-canopies');
  const shrubs = instanceBoxes(grasses, new THREE.MeshLambertMaterial(), 'alpine-meadow', false);
  scene.add(bark, canopy, shrubs);
  let count = 0;
  const setDensity = (density) => {
    const trees = Math.round(trunks.length * clamp(density));
    bark.count = trees;
    canopy.count = ends[trees-1] ?? 0;
    shrubs.count = Math.round(grasses.length * clamp(density));
    count = bark.count + canopy.count + shrubs.count;
  };
  setDensity(.8);
  return {setDensity, get count(){return count;}, maxTrees:trunks.length};
}
