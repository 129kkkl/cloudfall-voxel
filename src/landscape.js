import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createTerrain, createVegetation } from './terrain.js';
import { MOODS, createBirds, createClouds, createSky, createWater } from './effects.js';
import { clamp, smooth } from './math.js';

export class Landscape {
  constructor(container, callbacks = {}) {
    this.container=container;
    this.callbacks=callbacks;
    this.time={value:0};
    this.paused=false;
    this.tour=null;
    this.mood='dawn';
    this.quality='auto';
    this.cloudDensity=.55;
    this.forestDensity=.8;
    this.frameTimes=[];
    this.lastFrame=performance.now();
    this.statsStart=this.lastFrame;
    this.statsFrames=0;
    this.fps=0;
    this.disposed=false;
    this.pixelRatio=Math.min(window.devicePixelRatio,1.5);

    this.renderer=new THREE.WebGLRenderer({antialias:true,alpha:false,powerPreference:'high-performance'});
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.outputColorSpace=THREE.SRGBColorSpace;
    this.renderer.toneMapping=THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled=true;
    this.renderer.shadowMap.type=THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate=false;
    this.renderer.shadowMap.needsUpdate=true;
    container.append(this.renderer.domElement);

    this.scene=new THREE.Scene();
    this.baseFog=.00145;
    this.scene.fog=new THREE.FogExp2(0xe4e4ce,this.baseFog);
    this.camera=new THREE.PerspectiveCamera(39,1,.5,2400);
    this.controls=new OrbitControls(this.camera,this.renderer.domElement);
    this.controls.enableDamping=true;
    this.controls.dampingFactor=.065;
    this.controls.enablePan=false;
    this.controls.rotateSpeed=.46;
    this.controls.zoomSpeed=.7;
    this.controls.minDistance=125;
    this.controls.maxDistance=1100;
    this.controls.minPolarAngle=.22;
    this.controls.maxPolarAngle=Math.PI*.475;
    this.controls.autoRotate=true;
    this.controls.autoRotateSpeed=.16;

    this.hemisphere=new THREE.HemisphereLight(0xe1ece0,0x74866a,1.8);
    this.sunlight=new THREE.DirectionalLight(0xffe2ab,2.75);
    this.sunlight.castShadow=true;
    this.sunlight.shadow.mapSize.set(2048,2048);
    Object.assign(this.sunlight.shadow.camera,{left:-135,right:135,top:140,bottom:-135,near:1,far:480});
    this.sunlight.shadow.bias=-.00035;
    this.sunlight.shadow.normalBias=.45;
    this.sunlight.target.position.set(0,35,-5);
    this.scene.add(this.hemisphere,this.sunlight,this.sunlight.target);

    this.sky=createSky(this.scene);
    this.terrain=createTerrain(this.scene);
    this.vegetation=createVegetation(this.scene,this.terrain.heightAt);
    this.water=createWater(this.scene,this.time);
    this.clouds=createClouds(this.scene,this.time);
    this.birds=createBirds(this.scene,this.time);
    this.clouds.setDensity(this.cloudDensity);
    this.setMood('dawn');

    this.resize=this.resize.bind(this);
    this.animate=this.animate.bind(this);
    this.resize();
    this.resetView();
    window.addEventListener('resize',this.resize);
    this.onVisibility=()=>{this.lastFrame=performance.now();this.statsStart=this.lastFrame;this.statsFrames=0;};
    document.addEventListener('visibilitychange',this.onVisibility);
    this.onContextLost=event=>{event.preventDefault();this.contextLost=true;callbacks.onError?.('图形上下文已中断。请关闭占用 GPU 的页面后，点击重新加载。');};
    this.renderer.domElement.addEventListener('webglcontextlost',this.onContextLost);
    this.renderer.domElement.addEventListener('webglcontextrestored',()=>location.reload());
    this.renderer.setAnimationLoop(this.animate);
  }

  resize() {
    const width=this.container.clientWidth,height=this.container.clientHeight;
    const previousAspect=this.camera.aspect;
    this.renderer.setSize(width,height);
    this.camera.aspect=width/height;
    this.baseFog=.00145/Math.max(1,1.43/this.camera.aspect);
    if(!this.tour)this.scene.fog.density=this.baseFog;
    this.camera.setViewOffset(width,height,width>800?-width*.045:0,0,width,height);
    this.camera.updateProjectionMatrix();
    // Preserve a complete overview when the viewport changes to portrait.
    if(!this.tour && previousAspect!==1 && ((previousAspect<1)!==(this.camera.aspect<1)))this.resetView();
  }

  getOverview() {
    const target=new THREE.Vector3(0,39,-13);
    const scale=Math.max(1,1.43/this.camera.aspect);
    const position=new THREE.Vector3(154,138,244).sub(target).multiplyScalar(scale).add(target);
    return {target,position};
  }

  resetView() {
    if(this.tour)this.stopTour(false);
    this.controls.enabled=true;
    this.controls.enableDamping=false;
    const overview=this.getOverview();
    this.camera.position.copy(overview.position);
    this.controls.target.copy(overview.target);
    this.controls.update(0);
    this.controls.enableDamping=true;
    this.frameTimes=[];
  }

  setMood(name) {
    if(!MOODS[name])return;
    this.mood=name;
    const mood=MOODS[name];
    this.sky.setMood(name);
    this.clouds.setMood(name);
    this.scene.fog.color.set(mood.fog);
    this.hemisphere.color.set(mood.hemisphere);
    this.hemisphere.groundColor.set(mood.ground);
    this.sunlight.color.set(mood.sunlight);
    this.sunlight.intensity=mood.intensity;
    this.sunlight.position.set(...mood.direction);
    this.renderer.toneMappingExposure=mood.exposure;
    this.renderer.shadowMap.needsUpdate=true;
  }

  setCloudDensity(value) {this.cloudDensity=clamp(value);this.clouds.setDensity(this.cloudDensity);}
  setForestDensity(value) {this.forestDensity=clamp(value);this.vegetation.setDensity(value);this.renderer.shadowMap.needsUpdate=true;}
  setAutoOrbit(value) {this.controls.autoRotate=Boolean(value)&&!this.paused;this.autoOrbitPreference=Boolean(value);}
  setPaused(value) {this.paused=Boolean(value);this.controls.autoRotate=!this.paused&&(this.autoOrbitPreference??true);}

  setQuality(quality) {
    this.quality=quality;
    this.pixelRatio=quality==='eco'?Math.min(1,devicePixelRatio):Math.min(quality==='high'?2:1.5,devicePixelRatio);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.shadowMap.enabled=quality!=='eco';
    this.renderer.shadowMap.needsUpdate=true;
    this.resize();
    this.frameTimes=[];
    this.statsStart=performance.now();this.statsFrames=0;
  }

  startTour() {
    if(this.tour)return;
    const overview=this.getOverview();
    const points=[this.camera.position.clone(),new THREE.Vector3(95,57,145),new THREE.Vector3(66,35,66),new THREE.Vector3(86,49,8),new THREE.Vector3(96,75,-56),new THREE.Vector3(35,131,-108),new THREE.Vector3(-49,142,-42),new THREE.Vector3(-115,88,48),overview.position.clone()];
    const targets=[this.controls.target.clone(),new THREE.Vector3(7,38,15),new THREE.Vector3(8,44,12),new THREE.Vector3(7,60,-9),new THREE.Vector3(-12,81,-30),new THREE.Vector3(-26,104,-25),new THREE.Vector3(-20,79,-12),new THREE.Vector3(0,41,-5),overview.target.clone()];
    this.tour={elapsed:0,duration:32,path:new THREE.CatmullRomCurve3(points,false,'centripetal'),look:new THREE.CatmullRomCurve3(targets,false,'centripetal')};
    this.controls.enabled=false;
    this.callbacks.onTourChange?.(true);
  }

  stopTour(reset=true) {
    this.tour=null;
    this.controls.enabled=true;
    this.scene.fog.density=this.baseFog;
    this.callbacks.onCloudVeil?.(0);
    if(reset)this.resetView();
    this.callbacks.onTourChange?.(false);
  }

  updateTour(delta) {
    const tour=this.tour;
    tour.elapsed+=delta;
    const progress=clamp(tour.elapsed/tour.duration);
    // Parameter interpolation holds a slow passage through the mid-altitude cloud bank.
    const t=smooth(0,1,progress);
    this.camera.position.copy(tour.path.getPoint(t));
    const target=tour.look.getPoint(t);
    this.camera.lookAt(target);
    this.controls.target.copy(target);
    const cloudProximity=1-smooth(.35,1.55,this.clouds.distanceTo(this.camera.position));
    const veil=cloudProximity*this.cloudDensity*.64;
    this.scene.fog.density=this.baseFog+veil*.021;
    this.callbacks.onCloudVeil?.(veil);
    this.callbacks.onTourProgress?.(progress,progress<.28?'越过林海':progress<.49?'穿过云海':progress<.76?'掠过雪峰':'山河尽入眼底');
    if(progress>=1)this.stopTour();
  }

  animate(now) {
    if(this.disposed||this.contextLost)return;
    const frameMs=now-this.lastFrame;
    this.lastFrame=now;
    if(document.hidden)return;
    const delta=Math.min(frameMs/1000,.05);
    if(!this.paused) {
      this.time.value+=delta;
      this.water.update(this.time.value);
      if(this.tour)this.updateTour(delta);
    }
    if(!this.tour)this.controls.update(delta);
    this.sky.sky.position.copy(this.camera.position);
    this.renderer.render(this.scene,this.camera);

    if(frameMs>0&&frameMs<500)this.frameTimes.push(frameMs);
    if(this.frameTimes.length>600)this.frameTimes.shift();
    this.statsFrames++;
    const statsMs=now-this.statsStart;
    if(statsMs>=1000) {
      this.fps=Math.round(this.statsFrames*1000/statsMs);
      this.statsFrames=0;this.statsStart=now;
      const drawCalls=this.renderer.info.render.calls;
      this.callbacks.onStats?.({fps:this.fps,voxels:this.voxelCount,drawCalls,pixelRatio:this.pixelRatio});
      // Reduce fill rate only after warm-up. One short, expensive frame never triggers a downgrade.
      if(this.quality==='auto'&&this.time.value>3&&this.fps<36&&this.pixelRatio>.65) {
        this.pixelRatio=Math.max(.65,this.pixelRatio-.2);
        this.renderer.setPixelRatio(this.pixelRatio);
        if(this.pixelRatio<=.85){this.renderer.shadowMap.enabled=false;this.renderer.shadowMap.needsUpdate=true;}
        this.resize();
      }
    }
    const direction=this.camera.position.clone().sub(this.controls.target);
    this.callbacks.onHeading?.(Math.atan2(direction.x,direction.z)*180/Math.PI);
    if(!this.ready){this.ready=true;this.callbacks.onReady?.();}
  }

  get voxelCount(){return this.terrain.visibleVoxels+this.vegetation.count+this.water.count+this.birds.count;}

  diagnostics() {
    const samples=[...this.frameTimes].sort((a,b)=>a-b);
    return {ready:this.ready??false,mood:this.mood,paused:this.paused,touring:Boolean(this.tour),cloudDensity:this.cloudDensity,forestDensity:this.forestDensity,quality:this.quality,drawCalls:this.renderer.info.render.calls,triangles:this.renderer.info.render.triangles,visibleVoxels:this.voxelCount,trees:Math.round(this.vegetation.maxTrees*this.forestDensity),pixelRatio:this.pixelRatio,fps:this.fps,medianFps:samples.length?1000/samples[Math.floor(samples.length*.5)]:0,p95FrameMs:samples[Math.floor(samples.length*.95)]??0,sampleCount:samples.length,camera:this.camera.position.toArray(),webgl2:this.renderer.getContext() instanceof WebGL2RenderingContext,resolution:[this.renderer.domElement.width,this.renderer.domElement.height]};
  }

  async capture() {
    this.renderer.render(this.scene,this.camera);
    const canvas=this.renderer.domElement;
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
    if(!blob)throw new Error('图像编码失败，请重试。');
    return blob;
  }

  dispose() {
    this.disposed=true;
    this.renderer.setAnimationLoop(null);
    window.removeEventListener('resize',this.resize);
    document.removeEventListener('visibilitychange',this.onVisibility);
    this.controls.dispose();
    const resources=new Set();
    this.scene.traverse(object=>{if(object.geometry)resources.add(object.geometry);for(const material of Array.isArray(object.material)?object.material:[object.material])if(material)resources.add(material);});
    resources.forEach(resource=>resource.dispose());
    this.renderer.dispose();
  }
}
