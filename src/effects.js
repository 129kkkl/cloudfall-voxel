import * as THREE from 'three';
import { CELL, WATER, instanceBoxes, lakeDistance } from './terrain.js';
import { clamp, random } from './math.js';

export const MOODS = {
  dawn: { top:0xc9dbd2, horizon:0xf6dbb9, bottom:0xe7e9d6, fog:0xe4e4ce, sunlight:0xffe2ab, sun:0xffedbf, cloud:0xf7f2dd, hemisphere:0xe1ece0, ground:0x74866a, intensity:2.75, exposure:1.24, direction:[-115,160,40], time:'05:42 · 晨曦', label:'晨曦' },
  sunset: { top:0xbebac7, horizon:0xf3bc98, bottom:0xe5cdb3, fog:0xe8cdb6, sunlight:0xffbe82, sun:0xffd898, cloud:0xffe2ce, hemisphere:0xe1d5d3, ground:0x756c65, intensity:2.9, exposure:1.17, direction:[-130,100,25], time:'18:36 · 日落', label:'日落' },
  blue: { top:0x597b99, horizon:0xadc2cf, bottom:0xb7c9cf, fog:0xa4bdca, sunlight:0xcde6f6, sun:0xebf1df, cloud:0xdde8ef, hemisphere:0xafc9e0, ground:0x536c79, intensity:1.65, exposure:1.1, direction:[-85,160,-35], time:'19:08 · 蓝调', label:'蓝调' },
};

export function createSky(scene) {
  const uniforms = {
    top:{value:new THREE.Color()}, horizon:{value:new THREE.Color()}, bottom:{value:new THREE.Color()},
    sunColor:{value:new THREE.Color()}, sunDirection:{value:new THREE.Vector3(-.4,.4,-.8).normalize()},
  };
  const material = new THREE.ShaderMaterial({
    uniforms, side:THREE.BackSide, depthWrite:false,
    vertexShader:`varying vec3 vDirection;
      void main(){vDirection=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,
    fragmentShader:`uniform vec3 top;uniform vec3 horizon;uniform vec3 bottom;uniform vec3 sunColor;uniform vec3 sunDirection;varying vec3 vDirection;
      void main(){vec3 d=normalize(vDirection);float h=d.y;vec3 sky=mix(horizon,top,smoothstep(-.27,.13,h));sky=mix(sky,bottom,1.0-smoothstep(-.68,-.3,h));float glow=pow(max(0.0,dot(d,sunDirection)),18.0)*.32;sky=mix(sky,sunColor,glow);gl_FragColor=vec4(sky,1.0);
      #include <colorspace_fragment>
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1500,32,16), material);
  sky.frustumCulled=false;sky.renderOrder=-100;scene.add(sky);

  const sunMaterial = new THREE.ShaderMaterial({
    uniforms:{color:{value:new THREE.Color(0xffedbf)}},transparent:true,depthWrite:false,
    vertexShader:`varying vec2 vUv;void main(){vUv=uv;vec4 mvPosition=modelViewMatrix*vec4(0.0,0.0,0.0,1.0);mvPosition.xy+=position.xy*90.0;gl_Position=projectionMatrix*mvPosition;}`,
    fragmentShader:`uniform vec3 color;varying vec2 vUv;void main(){float d=length(vUv-.5);float disk=1.0-smoothstep(.142,.15,d);float halo=exp(-d*d*28.0)*.19;float alpha=clamp(disk+halo,0.0,1.0);gl_FragColor=vec4(color,alpha);
      #include <colorspace_fragment>
      }`,
  });
  const sun = new THREE.Mesh(new THREE.PlaneGeometry(1,1),sunMaterial);
  sun.position.set(-175,90,-212);sun.renderOrder=-90;sun.frustumCulled=false;scene.add(sun);
  const rng = random(981), starPositions=[];
  for(let i=0;i<140;i++) starPositions.push((rng()-.5)*950,200+rng()*350,-400-rng()*150);
  const starsGeometry = new THREE.BufferGeometry();starsGeometry.setAttribute('position',new THREE.Float32BufferAttribute(starPositions,3));
  const stars = new THREE.Points(starsGeometry,new THREE.PointsMaterial({color:0xf1f5eb,size:1.4,transparent:true,opacity:.45,sizeAttenuation:true,depthWrite:false}));
  scene.add(stars);
  return {sky, setMood(name){const mood=MOODS[name];for(const key of ['top','horizon','bottom']) uniforms[key].value.set(mood[key]);uniforms.sunColor.value.set(mood.sun);sunMaterial.uniforms.color.value.set(mood.sun);stars.visible=name==='blue';}};
}

function movingWaterMaterial(time, fall = false) {
  const material = new THREE.MeshPhongMaterial({color:0xffffff,shininess:90,specular:0xb6e3d9,transparent:!fall,opacity:fall?1:.84,depthWrite:fall});
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime=time;
    shader.vertexShader='varying vec3 vFlowPosition;\n'+shader.vertexShader;
    shader.vertexShader=shader.vertexShader.replace('#include <begin_vertex>',`#include <begin_vertex>
      vFlowPosition=(modelMatrix*instanceMatrix*vec4(transformed,1.0)).xyz;`);
    shader.fragmentShader='uniform float uTime;varying vec3 vFlowPosition;\n'+shader.fragmentShader;
    const shimmer = fall
      ? `float foam=smoothstep(.45,1.0,sin(vFlowPosition.y*.87+uTime*7.5+vFlowPosition.x*1.23));diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.77,.91,.83),foam*.62);`
      : `float glint=sin(vFlowPosition.x*1.8+vFlowPosition.z*2.6+uTime*1.2)*sin(vFlowPosition.z*.73-uTime*.8);diffuseColor.rgb*=.95+glint*.085;diffuseColor.rgb+=vec3(.025,.048,.04)*smoothstep(.8,1.0,glint);`;
    shader.fragmentShader=shader.fragmentShader.replace('#include <color_fragment>','#include <color_fragment>\n'+shimmer);
  };
  material.customProgramCacheKey=()=>fall?'voxel-fall-v1':'voxel-lake-v1';
  return material;
}

function particleMaterial(time, splash=false) {
  return new THREE.ShaderMaterial({
    uniforms:THREE.UniformsUtils.merge([THREE.UniformsLib.fog,{uTime:time,color:{value:new THREE.Color(0xd8f4e9)}}]),
    transparent:true,depthWrite:false,fog:true,
    vertexShader:`attribute vec4 aMotion;uniform float uTime;varying float vAlpha;
      #include <fog_pars_vertex>
      void main(){vec4 world=modelMatrix*instanceMatrix*vec4(position,1.0);
      ${splash
        ? 'float t=fract(uTime*.65+aMotion.x);world.xz+=vec2(cos(aMotion.y),sin(aMotion.y))*t*aMotion.z;world.y+=sin(t*3.14159)*aMotion.w;vAlpha=pow(1.0-t,.65);'
        : 'float t=mod(uTime*aMotion.x+aMotion.y,aMotion.z);world.y-=t;world.z+=sin(t*.11+aMotion.y)*.16;vAlpha=.75;'}
      vec4 mvPosition=viewMatrix*world;gl_Position=projectionMatrix*mvPosition;
      #include <fog_vertex>
      }`,
    fragmentShader:`uniform vec3 color;varying float vAlpha;
      #include <fog_pars_fragment>
      void main(){gl_FragColor=vec4(color,vAlpha);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      #include <fog_fragment>
      }`,
  });
}

export function createWater(scene, time) {
  const rng=random(872), surfaces=[], curtain=[], droplets=[], dropletData=[], splashes=[], splashData=[], foam=[];
  for(let z=-10.8;z<=12.61;z+=CELL) for(let x=-6.3;x<=16.3;x+=CELL) {
    const pool=Math.hypot((x-5.4)/10,(z+2)/9);
    if(pool>1 && !(z>-8 && Math.abs(x-5.4)<5.3))continue;
    surfaces.push({x,y:WATER.upper-.17,z,sx:CELL+.015,sy:.34,sz:CELL+.015,color:0x70bfb5,shade:.91+rng()*.13});
  }
  for(let z=14.4;z<=32.41;z+=CELL) for(let x=-.5;x<=15.71;x+=CELL) {
    if(Math.abs(x-7)>(z<23?7.5:5.8))continue;
    surfaces.push({x,y:WATER.middle-.16,z,sx:CELL+.015,sy:.32,sz:CELL+.015,color:0x73c6bd,shade:.9+rng()*.12});
  }
  for(let z=32.4;z<=79.8;z+=CELL) for(let x=-18;x<=44;x+=CELL) {
    const d=lakeDistance(x,z);
    if(d>.975)continue;
    surfaces.push({x,y:WATER.lake-.2,z,sx:CELL+.015,sy:.4,sz:CELL+.015,color:d>.82?0x86ccba:d<.5?0x64b9b4:0x70c2b5,shade:.95+rng()*.07});
  }
  for(const fall of WATER.falls) {
    const height=fall.top-fall.bottom;
    const lanes=Math.ceil(fall.width/.9), levels=Math.ceil(height/1.4);
    for(let i=0;i<lanes;i++)for(let j=0;j<levels;j++) {
      const x=fall.x+(i/(lanes-1)-.5)*fall.width,y=fall.bottom+(j+.5)*height/levels;
      curtain.push({x,y,z:fall.z+.1+Math.sin(i*2.5)*.16,sx:.98,sy:height/levels+.06,sz:.64,color:i===0||i===lanes-1?0x69bbb9:i%3===0?0xb2e1d4:0x8ed9ce,shade:.98+rng()*.04});
    }
    for(let i=0;i<90;i++) {
      droplets.push({x:fall.x+(rng()-.5)*fall.width,y:fall.top,z:fall.z+.65+rng()*.35,sx:.15+rng()*.25,sy:.7+rng()*1.65,sz:.2});
      dropletData.push(10+rng()*7,rng()*height,height,0);
    }
    for(let i=0;i<85;i++) {
      splashes.push({x:fall.x+(rng()-.5)*fall.width,y:fall.bottom+.4,z:fall.z+.8+rng()*2,s:.15+rng()*.4});
      splashData.push(rng(),rng()*Math.PI*2,2+rng()*4,1+rng()*3.2);
    }
    for(let i=0;i<65;i++) foam.push({x:fall.x+(rng()-.5)*fall.width*1.3,y:fall.bottom+.26+rng()*.25,z:fall.z+.6+rng()*6.5,sx:.6+rng()*1.2,sy:.12,sz:.5+rng(),color:0xd0ead4});
  }
  const water=instanceBoxes(surfaces,movingWaterMaterial(time),'alpine-pools-and-lake',false);
  const falls=instanceBoxes(curtain,movingWaterMaterial(time,true),'two-tier-waterfall',false);
  const fallParticles=instanceBoxes(droplets,particleMaterial(time),'falling-water-streaks',false);
  fallParticles.geometry.setAttribute('aMotion',new THREE.InstancedBufferAttribute(new Float32Array(dropletData),4));
  fallParticles.material.uniforms.uTime=time;fallParticles.frustumCulled=false;
  const splashParticles=instanceBoxes(splashes,particleMaterial(time,true),'animated-splash',false);
  splashParticles.geometry.setAttribute('aMotion',new THREE.InstancedBufferAttribute(new Float32Array(splashData),4));
  splashParticles.material.uniforms.uTime=time;splashParticles.frustumCulled=false;
  const froth=instanceBoxes(foam,new THREE.MeshBasicMaterial({color:0xffffff,transparent:true,opacity:.75,depthWrite:false}),'whitewater-foam',false);
  scene.add(water,falls,fallParticles,splashParticles,froth);

  const ripples=[];
  for(const fall of WATER.falls)for(let i=0;i<3;i++){
    const mesh=new THREE.Mesh(new THREE.RingGeometry(.94,1,40),new THREE.MeshBasicMaterial({color:0xd2ecda,transparent:true,opacity:.3,side:THREE.DoubleSide,depthWrite:false}));
    mesh.rotation.x=-Math.PI/2;mesh.position.set(fall.x,fall.bottom+.3,fall.z+2);scene.add(mesh);ripples.push({mesh,phase:i/3});
  }
  return {count:surfaces.length+curtain.length+droplets.length+splashes.length+foam.length,update(t){for(const {mesh,phase}of ripples){const f=(t*.22+phase)%1;mesh.scale.setScalar(1+f*7);mesh.material.opacity=(1-f)*.25;}}};
}

export const CLOUD_CENTERS = [
  [-61,36,18,32,9], [-39,40,42,31,8], [45,44,-1,32,10],
  [66,34,60,33,10], [9,45,-79,35,10], [-97,27,-45,31,8],
  [92,28,-34,34,8], [12,16,92,34,7], [-58,5,80,45,9],
  [-40,54,2,43,10], [43,56,-8,35,9], [-50,32,66,43,9],
  [-24,28,-154,62,12], [102,24,-137,45,10],
  [-35,13,-145,120,23],
];

export function createClouds(scene,time) {
  const rng=random(342),positions=[], scales=[], phases=[];
  for(const [cx,cy,cz,sx,sy]of CLOUD_CENTERS)for(let i=0;i<7;i++) {
    positions.push(new THREE.Vector3(cx+(rng()-.5)*sx*1.3,cy+(rng()-.5)*sy*.6,cz+(rng()-.5)*16));
    scales.push(new THREE.Vector3(sx*(.5+rng()*.5),sy*(.7+rng()*.6),1));phases.push(rng()*10);
  }
  for(const fall of WATER.falls)for(let i=0;i<8;i++){
    positions.push(new THREE.Vector3(fall.x+(rng()-.5)*9,fall.bottom+2+rng()*3,fall.z+1+rng()*4));
    scales.push(new THREE.Vector3(6+rng()*7,3+rng()*3,1));phases.push(rng()*10);
  }
  const material=new THREE.ShaderMaterial({
    uniforms:THREE.UniformsUtils.merge([THREE.UniformsLib.fog,{uTime:time,uDensity:{value:.55},uColor:{value:new THREE.Color(0xf7f2dd)}}]),
    transparent:true,depthWrite:false,depthTest:true,fog:true,
    vertexShader:`attribute float aPhase;uniform float uTime;varying vec2 vUv;varying float vPhase;
      #include <fog_pars_vertex>
      void main(){vUv=uv;vPhase=aPhase;vec4 center=modelMatrix*instanceMatrix*vec4(0.0,0.0,0.0,1.0);center.x+=sin(uTime*.045+aPhase)*3.5;center.y+=sin(uTime*.07+aPhase)*.6;vec4 mvPosition=viewMatrix*center;
      mvPosition.xy+=position.xy*vec2(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz));gl_Position=projectionMatrix*mvPosition;
      #include <fog_vertex>
      }`,
    fragmentShader:`uniform float uTime;uniform float uDensity;uniform vec3 uColor;varying vec2 vUv;varying float vPhase;
      #include <fog_pars_fragment>
      float lobe(vec2 p,vec2 center,vec2 stretch){vec2 d=(p-center)*stretch;return exp(-dot(d,d)*9.0);}
      void main(){vec2 p=vUv-.5;float a=lobe(p,vec2(-.16,-.01),vec2(1.7,2.5));a+=lobe(p,vec2(.08,.075),vec2(2.3,2.0))*.85;a+=lobe(p,vec2(.27,-.04),vec2(2.8,3.0))*.65;float grain=sin(floor(vUv.x*28.0)*1.37+vPhase)*sin(floor(vUv.y*14.0)*2.8-vPhase);a*=.9+grain*.09;float alpha=clamp(a*.49*uDensity,0.0,.78);if(alpha<.003)discard;gl_FragColor=vec4(uColor,alpha);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      #include <fog_fragment>
      }`,
  });
  material.uniforms.uTime=time;
  const puffs=new THREE.InstancedMesh(new THREE.PlaneGeometry(1,1),material,positions.length);
  const matrix=new THREE.Matrix4(),quaternion=new THREE.Quaternion();
  positions.forEach((pos,i)=>{matrix.compose(pos,quaternion,scales[i]);puffs.setMatrixAt(i,matrix);});
  puffs.geometry.setAttribute('aPhase',new THREE.InstancedBufferAttribute(new Float32Array(phases),1));
  puffs.instanceMatrix.needsUpdate=true;puffs.frustumCulled=false;puffs.name='drifting-depth-tested-cloud-sea';puffs.renderOrder=5;scene.add(puffs);
  return {count:positions.length,setDensity(d){material.uniforms.uDensity.value=clamp(d)*1.45;puffs.visible=d>0;},setMood(name){material.uniforms.uColor.value.set(MOODS[name].cloud);},distanceTo(position){let d=Infinity;for(const [x,y,z,sx]of CLOUD_CENTERS){const p=Math.hypot((position.x-x)/(.65*sx),(position.y-y)/8,(position.z-z)/16);d=Math.min(d,p);}return d;}};
}

export function createBirds(scene,time) {
  const rng=random(810),boxes=[],phases=[];
  for(let i=0;i<9;i++){
    const x=34+rng()*25,y=80+rng()*18,z=12+rng()*25;
    for(const dx of [-1,0,1]){boxes.push({x:x+dx*.75,y:y+Math.abs(dx)*.35,z,sx:.85,sy:.13,sz:.28});phases.push(i*.7);}
  }
  const material=new THREE.MeshBasicMaterial({color:0x5c7061,fog:true});
  material.onBeforeCompile=shader=>{
    shader.uniforms.uTime=time;shader.vertexShader='uniform float uTime;attribute float aPhase;\n'+shader.vertexShader;
    shader.vertexShader=shader.vertexShader.replace('#include <project_vertex>',`vec4 birdWorld=modelMatrix*instanceMatrix*vec4(transformed,1.0);birdWorld.x+=sin(uTime*.14+aPhase)*10.0;birdWorld.z+=cos(uTime*.14+aPhase)*8.0;birdWorld.y+=sin(uTime*1.8+aPhase)*.32;vec4 mvPosition=viewMatrix*birdWorld;gl_Position=projectionMatrix*mvPosition;`);
  };
  material.customProgramCacheKey=()=> 'cloudfall-birds-v1';
  const birds=instanceBoxes(boxes,material,'distant-birds',false);birds.frustumCulled=false;
  birds.geometry.setAttribute('aPhase',new THREE.InstancedBufferAttribute(new Float32Array(phases),1));scene.add(birds);
  return {count:boxes.length};
}
