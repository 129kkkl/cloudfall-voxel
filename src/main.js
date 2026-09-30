import './style.css';
import { Landscape } from './landscape.js';
import { MOODS } from './effects.js';

const $=selector=>document.querySelector(selector);
const loading=$('#loading'),error=$('#error'),toast=$('#toast');
let app,toastTimeout;

function notify(message) {
  clearTimeout(toastTimeout);toast.textContent=message;toast.classList.add('show');
  toastTimeout=setTimeout(()=>toast.classList.remove('show'),2800);
}
function showError(message) {loading.hidden=true;error.hidden=false;$('#error-message').textContent=message;}
function pause(value) {
  app.setPaused(value);
  $('#pause-icon').innerHTML=value?'<path d="m6 3 8 6-8 6Z"/>':'<path d="M6 4v10M12 4v10"/>';
  $('#pause').setAttribute('aria-label',value?'继续场景动画':'暂停场景动画');
  $('#pause').title=value?'继续场景动画':'暂停场景动画';
}
function startTour() {
  if(app.tour){app.stopTour();return;}
  pause(false);app.startTour();
}
function updateRange(input,value,label) {input.style.setProperty('--value',value+'%');label.textContent=value+'%';}

$('#reload').addEventListener('click',()=>location.reload());
$('#settings-toggle').addEventListener('click',()=>{const collapsed=$('#settings').classList.toggle('collapsed');$('#settings-toggle').setAttribute('aria-expanded',String(!collapsed));});
const dialog=$('#about-dialog');
$('#nav-about').addEventListener('click',()=>dialog.showModal());
$('#close-about').addEventListener('click',()=>dialog.close());
dialog.addEventListener('click',event=>{if(event.target===dialog){const rect=dialog.getBoundingClientRect();if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)dialog.close();}});

async function boot() {
  await new Promise(requestAnimationFrame);
  try {
    app=new Landscape($('#scene'),{
      onReady(){loading.classList.add('hide');setTimeout(()=>loading.hidden=true,700);},
      onError:showError,
      onStats({fps,voxels,drawCalls,pixelRatio}){$('#fps').textContent=String(fps);$('#voxel-count').textContent=voxels.toLocaleString('zh-CN');$('#fps-dot').style.background=fps>=30?'#849c78':'#b39061';$('.render-stats').title=`${drawCalls} 次绘制 · 渲染倍率 ${pixelRatio.toFixed(2)}`;},
      onHeading(angle){$('#compass-needle').setAttribute('transform',`rotate(${-angle.toFixed(1)} 30 30)`);},
      onTourChange(active){document.body.classList.toggle('touring',active);$('#tour-hud').hidden=!active;$('#nav-tour').classList.toggle('active',active);$('#nav-overview').classList.toggle('active',!active);$('#interaction-hint').style.opacity=active?'.25':'1';$('#start-tour').setAttribute('aria-pressed',String(active));},
      onTourProgress(progress,stage){$('#tour-progress').style.width=`${progress*100}%`;$('#tour-stage').textContent=stage;},
      onCloudVeil(value){$('#cloud-veil').style.opacity=String(value);},
    });
    // Read-only runtime diagnostics for reproducible WebGL checks and real performance measurements.
    window.__CLOUDFALL__=Object.freeze({snapshot:()=>app.diagnostics()});
    if(window.matchMedia('(prefers-reduced-motion: reduce)').matches){$('#auto-orbit').checked=false;app.setAutoOrbit(false);}
    if(innerWidth<=800){$('#settings').classList.add('collapsed');$('#settings-toggle').setAttribute('aria-expanded','false');}

    $('#start-tour').addEventListener('click',startTour);
    $('#nav-tour').addEventListener('click',startTour);
    $('#nav-overview').addEventListener('click',()=>app.resetView());
    $('#reset-view').addEventListener('click',()=>{app.resetView();notify('已回到最初的山境');});
    $('#stop-tour').addEventListener('click',()=>app.stopTour());
    $('#pause').addEventListener('click',()=>pause(!app.paused));
    $('#auto-orbit').addEventListener('change',event=>app.setAutoOrbit(event.target.checked));
    $('#quality').addEventListener('change',event=>app.setQuality(event.target.value));
    $('#cloud-density').addEventListener('input',event=>{const value=Number(event.target.value);app.setCloudDensity(value/100);updateRange(event.target,value,$('#cloud-value'));});
    $('#forest-density').addEventListener('input',event=>{const value=Number(event.target.value);app.setForestDensity(value/100);updateRange(event.target,value,$('#forest-value'));});
    document.querySelectorAll('[data-mood]').forEach(button=>button.addEventListener('click',()=>{
      const name=button.dataset.mood;app.setMood(name);
      document.querySelectorAll('[data-mood]').forEach(b=>{b.classList.toggle('selected',b===button);b.setAttribute('aria-pressed',String(b===button));});
      $('#time-label').textContent=MOODS[name].time;
      document.documentElement.dataset.mood=name;
    }));
    document.addEventListener('keydown',event=>{
      if(event.key==='Escape'&&app.tour)app.stopTour();
      if(event.code==='Space'&&!dialog.open&&!/INPUT|SELECT|BUTTON/.test(event.target.tagName)){event.preventDefault();pause(!app.paused);}
    });
    $('#capture').addEventListener('click',async()=>{
      $('#capture').disabled=true;
      try {
        const blob=await app.capture(),url=URL.createObjectURL(blob),link=document.createElement('a');
        const date=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'}).format(new Date()).replace(/[: ]/g,'-');
        link.href=url;link.download=`cloudfall-${app.mood}-${date}.png`;link.click();setTimeout(()=>URL.revokeObjectURL(url),15000);notify('山河已保存为 PNG');
      }catch(err){notify(err.message);}finally{$('#capture').disabled=false;}
    });
    window.addEventListener('pagehide',()=>app.dispose(),{once:true});
  } catch(err) {console.error(err);showError(`场景初始化失败：${err.message}。请确认浏览器支持 WebGL 2，并启用硬件加速。`);}
}

boot();
