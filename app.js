import {personMask} from './mask.js';
import {loadVideo,waitForFrame} from './media.js';
import {clamp,fitBox,scaleBox,medianFrames,detectComponents,anchorHistogram,buildTracks,boxAt} from './engine.js';
const $=id=>document.getElementById(id);
const video=$('video'),canvas=$('preview'),ctx=canvas.getContext('2d'),bgCanvas=document.createElement('canvas'),bgCtx=bgCanvas.getContext('2d',{willReadFrequently:true}),sampleCanvas=document.createElement('canvas'),sampleCtx=sampleCanvas.getContext('2d',{willReadFrequently:true}),layer=document.createElement('canvas'),layerCtx=layer.getContext('2d');
const maskFrame=document.createElement('canvas'),maskFrameCtx=maskFrame.getContext('2d',{willReadFrequently:true}),maskCanvas=document.createElement('canvas'),maskCtx=maskCanvas.getContext('2d');
let maskBackground=null,maskCache=null,maskFallback=false;
const fileInput=$('fileInput'),bgInput=$('bgInput'),stage=$('stage'),scrub=$('scrubber');
let loadController=null;
let file=null,url=null,loaded=false,view='original',mode='',busy=false,cancelled=false,background=false,anchors=[],track=[],scan=[],trackW=0,trackH=0,drag=null,clonePoint=null,cloneStroke=null,undo=[],downloadUrl=null,toastTimer,raf=0;
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const fmt=t=>{t=Math.max(0,t||0);return String(Math.floor(t/60)).padStart(2,'0')+':'+(t%60).toFixed(2).padStart(5,'0');};
const paused=()=>{video.pause();$('play').textContent='▶';};
const trimTime=(t,v=video)=>Math.max(0,Math.min(Math.max(0,v.duration-.025),t));
function toast(msg,error=false){clearTimeout(toastTimer);$('toast').textContent=msg;$('toast').className='toast'+(error?' error':'');toastTimer=setTimeout(()=>$('toast').classList.add('hidden'),4200)}
function status(id,msg,ok=false){$(id).textContent=msg;$(id).classList.toggle('ready',ok)}
function progress(title,desc,p){$('progressOverlay').classList.remove('hidden');$('progressTitle').textContent=title;$('progressText').textContent=desc;$('progressBar').style.width=Math.round(clamp(p,0,1)*100)+'%';}
function lock(on){busy=on;if(on){paused();cancelled=false;}else{$('progressOverlay').classList.add('hidden');}refresh();}
function revealStage(){} // Preview remains visible in the mobile workspace.
function showPanel(name){for(const panel of document.querySelectorAll('[data-tool]'))panel.classList.toggle('tool-active',panel.dataset.tool===name);for(const btn of document.querySelectorAll('[data-panel]'))btn.setAttribute('aria-pressed',String(btn.dataset.panel===name));}
function checkCancel(){if(cancelled)throw Error('キャンセルしました');}
function discardOutput(){if(downloadUrl)URL.revokeObjectURL(downloadUrl);downloadUrl=null;$('downloadArea').replaceChildren();}
function refresh(){
 const ids=['prev','play','next','fullscreen','scrubber','generateBg','importBg','selectPerson'];
 for(const id of ids)$(id).disabled=!loaded||busy;
 for(const id of ['margin','feather','sensitivity','format','fps','audio'])$(id).disabled=busy;
 $('editBg').disabled=!background||busy;$('trackPerson').disabled=!loaded||!background||!anchors.length||busy;
 $('removeAnchor').disabled=!anchors.some(a=>Math.abs(a.t-video.currentTime)<.12)||busy;
 $('exportBtn').disabled=$('exportTop').disabled=!background||!track.length||busy||!formatOptions.length;
 $('openFile').disabled=$('choose').disabled=busy;
 for(const btn of $('views').querySelectorAll('button')){btn.disabled=!loaded||busy||(btn.dataset.view==='background'&&!background)||(btn.dataset.view==='clean'&&(!background||!track.length));btn.classList.toggle('active',btn.dataset.view===view);}
 $('anchorCount').textContent=anchors.length?anchors.length+'箇所の指定ポイント':'指定ポイントなし';
 status('personStatus',track.length?'追跡済み':anchors.length?'指定済み':'未指定',!!anchors.length);
 status('bgStatus',background?'復元済み':'未処理',background);
}
function seek(v,t){
 return new Promise((resolve,reject)=>{
  const target=trimTime(t,v);if(Math.abs(v.currentTime-target)<.003&&v.readyState>=2){resolve();return;}
  const cleanup=()=>{v.removeEventListener('seeked',done);v.removeEventListener('error',fail);clearTimeout(timer);};
  const done=()=>{cleanup();resolve();};const fail=()=>{cleanup();reject(Error('フレームを読み込めませんでした'));};
  const timer=setTimeout(fail,8000);v.addEventListener('seeked',done,{once:true});v.addEventListener('error',fail,{once:true});v.currentTime=target;
 });
}
function meta(v){return waitForFrame(v);}
function clearProject(){
 paused();video.removeAttribute('src');video.load();if(url)URL.revokeObjectURL(url);stage.style.removeProperty('aspect-ratio');maskBackground=null;maskCache=null;maskFallback=false;url=null;file=null;loaded=false;view='original';mode='';background=false;anchors=[];track=[];scan=[];undo=[];clonePoint=null;drag=null;cloneStroke=null;discardOutput();$('clonePanel').classList.add('hidden');$('bgThumb').replaceChildren(Object.assign(document.createElement('span'),{textContent:'背景プレビュー'}));$('empty').classList.remove('hidden');$('canvasWrap').classList.add('hidden');$('videoTrack').classList.remove('loaded');$('fileName').textContent='新規プロジェクト';$('fileMeta').textContent='動画未選択';$('clipName').textContent='読み込み待ち';$('duration').textContent='00:00.00';$('time').textContent='00:00.00';$('playhead').style.left='0%';$('trackStatus').textContent='未選択';updateAnchors();refresh();
}
async function openFile(f){
 if(!f||busy)return;clearProject();$('loadError').hidden=true;showPanel('background');file=f;url=URL.createObjectURL(f);lock(true);progress('動画を読み込み中','動画情報を確認しています…',.2);loadController=new AbortController();
 try{await loadVideo(video,url,{signal:loadController.signal});checkCancel();if(!Number.isFinite(video.duration)||video.duration<=0||!video.videoWidth)throw Error('動画の長さ・解像度を取得できません');
  loaded=true;canvas.width=video.videoWidth;canvas.height=video.videoHeight;layer.width=canvas.width;layer.height=canvas.height;stage.style.aspectRatio=String(canvas.width/canvas.height);$('fileName').textContent=f.name;$('fileMeta').textContent=canvas.width+' × '+canvas.height+' · '+fmt(video.duration);$('duration').textContent=fmt(video.duration);$('clipName').textContent=f.name;$('videoTrack').classList.add('loaded');scrub.max=video.duration;scrub.value=0;
  const ruler=$('ruler');[...ruler.children].forEach((el,i)=>el.textContent=fmt(video.duration*i/4).slice(0,5));$('empty').classList.add('hidden');$('canvasWrap').classList.remove('hidden');await seek(video,0);render();toast('動画を読み込みました。背景を生成してください。');
 }catch(e){clearProject();$('loadError').textContent=e.message;$('loadError').hidden=false;toast(e.message,true);}finally{loadController=null;lock(false);render();}
}
function setView(v){if(!loaded)return;view=v;mode='';$('clonePanel').classList.add('hidden');render();refresh();}
function updateAnchors(){
 const el=$('anchors');el.replaceChildren();
 if(!anchors.length){const span=document.createElement('span');span.textContent='人物の位置を指定すると表示されます';el.append(span);}
 for(const a of anchors){const b=document.createElement('button');b.className='anchor-marker';b.style.left=(.8+98.4*(a.t/(video.duration||1)))+'%';b.title='人物指定 '+fmt(a.t);b.setAttribute('aria-label',b.title);b.addEventListener('click',async()=>{if(busy)return;paused();await seek(video,a.t);view='original';render();refresh();});el.append(b);}refresh();
}
function activeBox(t){
 if(track.length)return boxAt(track,t);
 const a=anchors.find(a=>Math.abs(a.t-t)<.11);
 return a?{box:a.box,quality:1}:null;
}
function scaledBackground(){
 if(!background)return;ctx.drawImage(bgCanvas,0,0,canvas.width,canvas.height);
}
// Generate a fresh pixel mask from the current decoded frame. Limit analysis
// resolution for mobile memory/CPU; compositing still uses original resolution.
function prepareMask(v,box){
 const scale=Math.min(1,640/Math.max(v.videoWidth,v.videoHeight),Math.sqrt(240000/(v.videoWidth*v.videoHeight)));
 const W=Math.max(1,Math.round(v.videoWidth*scale)),H=Math.max(1,Math.round(v.videoHeight*scale));
 const sx=W/v.videoWidth,sy=H/v.videoHeight;
 const radius=Number($('margin').value)*W/1000,feather=Number($('feather').value)*W/1000,threshold=Number($('sensitivity').value);
 const key=[v.currentTime,box.x,box.y,box.w,box.h,radius,feather,threshold].join('|');
 if(maskCache?.v===v&&maskCache.key===key){maskFallback=maskCache.fallback;return;}
 if(maskFrame.width!==W||maskFrame.height!==H){maskFrame.width=W;maskFrame.height=H;maskCanvas.width=W;maskCanvas.height=H;maskBackground=null;}
 if(!maskBackground){maskFrameCtx.drawImage(bgCanvas,0,0,W,H);maskBackground=maskFrameCtx.getImageData(0,0,W,H).data;}
 maskFrameCtx.drawImage(v,0,0,W,H);
 const frame=maskFrameCtx.getImageData(0,0,W,H).data;
 const result=personMask(frame,maskBackground,W,H,scaleBox(box,sx,sy),{threshold,radius,feather});
 const image=maskCtx.createImageData(result.width,result.height);
 for(let i=0;i<result.alpha.length;i++){const p=i*4;image.data[p]=0;image.data[p+1]=200;image.data[p+2]=255;image.data[p+3]=result.alpha[i];}
 maskCtx.clearRect(0,0,W,H);maskCtx.putImageData(image,result.x,result.y);
 maskFallback=result.fallback;maskCache={v,key,fallback:result.fallback};
}
function compose(out,outctx,v,box){
 const W=out.width,H=out.height;outctx.drawImage(bgCanvas,0,0,W,H);if(!box)return;
 prepareMask(v,box);
 layerCtx.globalCompositeOperation='source-over';layerCtx.clearRect(0,0,W,H);layerCtx.drawImage(v,0,0,W,H);
 layerCtx.globalCompositeOperation='destination-in';layerCtx.drawImage(maskCanvas,0,0,W,H);
 layerCtx.globalCompositeOperation='source-over';outctx.drawImage(layer,0,0,W,H);
}
function overlay(b,mask=false){
 if(!b)return;
 const W=canvas.width,H=canvas.height;
 if(mask&&background){
  prepareMask(video,b);
  // Darken only the removed area; the cyan tint shows the actual retained alpha.
  layerCtx.globalCompositeOperation='source-over';layerCtx.clearRect(0,0,W,H);layerCtx.fillStyle='rgba(10,18,27,.65)';layerCtx.fillRect(0,0,W,H);
  layerCtx.globalCompositeOperation='destination-out';layerCtx.drawImage(maskCanvas,0,0,W,H);layerCtx.globalCompositeOperation='source-over';
  ctx.drawImage(layer,0,0);ctx.save();ctx.globalAlpha=.28;ctx.drawImage(maskCanvas,0,0,W,H);ctx.restore();
 }else if(mode==='select'){
  // Rectangle is only the manual tracking hint, not the final mask.
  ctx.save();ctx.strokeStyle='#ff63c6';ctx.lineWidth=2*Math.max(1,W/650);ctx.strokeRect(b.x,b.y,b.w,b.h);ctx.restore();
 }
}
function render(){
 if(!loaded||video.readyState<2)return;maskFallback=false;const a=activeBox(video.currentTime),b=a?.box;
 if(view==='background')scaledBackground();else if(view==='clean'&&background&&track.length)compose(canvas,ctx,video,b);else{ctx.drawImage(video,0,0,canvas.width,canvas.height);if(view==='mask'||mode==='select')overlay(b,view==='mask');}
 if(drag&&mode==='select'&&drag.box){ctx.save();ctx.strokeStyle='#00c8ff';ctx.fillStyle='rgba(0,200,255,.15)';ctx.lineWidth=Math.max(2,canvas.width/450);ctx.fillRect(drag.box.x,drag.box.y,drag.box.w,drag.box.h);ctx.strokeRect(drag.box.x,drag.box.y,drag.box.w,drag.box.h);ctx.restore();}
 if(view==='background'&&clonePoint){ctx.save();ctx.strokeStyle='#00c8ff';ctx.lineWidth=2;let s=8*canvas.width/1000;ctx.beginPath();ctx.moveTo(clonePoint.x-s,clonePoint.y);ctx.lineTo(clonePoint.x+s,clonePoint.y);ctx.moveTo(clonePoint.x,clonePoint.y-s);ctx.lineTo(clonePoint.x,clonePoint.y+s);ctx.stroke();ctx.restore();}
 $('canvasLabel').textContent={original:'元動画',clean:'除去後',mask:'保持領域',background:'復元背景'}[view];
 $('canvasHelp').textContent=mode==='select'?'残したい人物の全身をドラッグで囲む':mode==='cloneSource'?'コピーしたい背景の位置をタップ':mode==='clonePaint'?'消したい部分をなぞる':(view==='mask'||view==='clean')&&maskFallback?'輪郭検出が不十分：保持範囲を要確認':view==='mask'?(background?'青い部分を残します':'先に背景を生成してください'):'';
 $('time').textContent=fmt(video.currentTime);scrub.value=video.currentTime;$('playhead').style.left=(video.currentTime/video.duration*100)+'%';$('trackStatus').textContent=track.length?(a?.quality<.28?'追跡要確認':'追跡済み'):anchors.length?'人物指定済み':'未指定';$('removeAnchor').disabled=busy||!anchors.some(a=>Math.abs(a.t-video.currentTime)<.12);
}
function updateLoop(){if(!video.paused&&!video.ended){render();raf=requestAnimationFrame(updateLoop);}}
video.addEventListener('play',()=>{cancelAnimationFrame(raf);$('play').textContent='Ⅱ';updateLoop();});video.addEventListener('pause',()=>{cancelAnimationFrame(raf);$('play').textContent='▶';render();});video.addEventListener('ended',()=>{paused();render();});video.addEventListener('seeked',()=>{if(!busy)render();});
async function generateBackground(){
 if(!loaded||busy)return;const current=video.currentTime;lock(true);progress('背景を復元中','フレームを抽出しています…',0);
 try{
  const size=Math.min(1,Math.sqrt((matchMedia('(max-width: 740px)').matches?480000:900000)/(canvas.width*canvas.height)));const w=Math.round(canvas.width*size),h=Math.round(canvas.height*size);
  sampleCanvas.width=w;sampleCanvas.height=h;
  const N=Math.min(matchMedia('(max-width: 740px)').matches?23:39,Math.max(15,Math.ceil(video.duration*4)))|1,samples=[];
  for(let i=0;i<N;i++){checkCancel();await seek(video,video.duration*i/(N-1));sampleCtx.drawImage(video,0,0,w,h);samples.push(sampleCtx.getImageData(0,0,w,h).data);progress('背景を復元中','フレームを抽出 '+(i+1)+' / '+N,(i+1)/N*.48);}
  const pixels=await medianFrames(samples,w,h,p=>progress('背景を復元中','画素の中央値を計算しています…',.48+p*.52),()=>cancelled);checkCancel();
  bgCanvas.width=w;bgCanvas.height=h;bgCtx.putImageData(new ImageData(pixels,w,h),0,0);background=true;undo=[];track=[];scan=[];discardOutput();updateBgThumb();view='background';showPanel('person');toast('背景を生成しました');
 }catch(e){toast(e.message,true);}finally{await seek(video,current).catch(()=>{});lock(false);render();}
}
function updateBgThumb(){maskBackground=null;maskCache=null;const img=document.createElement('img');img.alt='復元した背景';img.src=bgCanvas.toDataURL('image/jpeg',.8);$('bgThumb').replaceChildren(img);}
async function importBackground(f){
 if(!loaded||busy||!f)return;const uri=URL.createObjectURL(f),im=new Image();im.src=uri;
 try{await im.decode();if(Math.abs(im.width/im.height-canvas.width/canvas.height)>.025)throw Error('元動画と縦横比が一致する背景画像を使ってください');bgCanvas.width=im.width;bgCanvas.height=im.height;bgCtx.drawImage(im,0,0);background=true;track=[];scan=[];undo=[];discardOutput();updateBgThumb();setView('background');showPanel('person');toast('背景画像を読み込みました');}
 catch(e){toast(e.message,true);}finally{URL.revokeObjectURL(uri);refresh();render();}
}
function point(e){const rect=canvas.getBoundingClientRect(),ratio=Math.min(rect.width/canvas.width,rect.height/canvas.height),w=canvas.width*ratio,h=canvas.height*ratio;return {x:clamp((e.clientX-rect.left-(rect.width-w)/2)/ratio,0,canvas.width),y:clamp((e.clientY-rect.top-(rect.height-h)/2)/ratio,0,canvas.height)};}
function makeBox(a,b){return {x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),w:Math.abs(a.x-b.x),h:Math.abs(a.y-b.y)};}
function clonePaint(p){
 if(!cloneStroke)return;
 const sx=bgCanvas.width/canvas.width,sy=bgCanvas.height/canvas.height,r=Number($('brush').value)*canvas.width/1000/2*sx;
 const src=cloneStroke.snapshot,dx=(cloneStroke.source.x+p.x-cloneStroke.dest.x)*sx,dy=(cloneStroke.source.y+p.y-cloneStroke.dest.y)*sy;
 if(dx-r<0||dy-r<0||dx+r>bgCanvas.width||dy+r>bgCanvas.height)return;
 const x=p.x*sx,y=p.y*sy;bgCtx.save();bgCtx.beginPath();bgCtx.arc(x,y,r,0,Math.PI*2);bgCtx.clip();bgCtx.drawImage(src,dx-r,dy-r,r*2,r*2,x-r,y-r,r*2,r*2);bgCtx.restore();render();
}
function saveAnchor(b){
 const t=video.currentTime;const existing=anchors.findIndex(a=>Math.abs(a.t-t)<.1);const anchor={t,box:fitBox(b,canvas.width,canvas.height)};
 if(existing>=0)anchors[existing]=anchor;else anchors.push(anchor);anchors.sort((a,b)=>a.t-b.t);track=[];scan=[];discardOutput();mode='';view='mask';updateAnchors();render();toast('人物の位置を指定しました。追跡を実行してください。');
}
canvas.addEventListener('pointerdown',e=>{
 if(!loaded||busy||!mode)return;paused();const p=point(e);canvas.setPointerCapture(e.pointerId);
 if(mode==='select'){drag={start:p,box:null};}
 if(mode==='cloneSource'){clonePoint=p;mode='clonePaint';render();toast('コピー元を指定しました。消したい箇所をなぞってください。');}
 else if(mode==='clonePaint'){
  if(!clonePoint){mode='cloneSource';render();return;}
  undo.push(bgCtx.getImageData(0,0,bgCanvas.width,bgCanvas.height));if(undo.length>6)undo.shift();
  const snapshot=document.createElement('canvas');snapshot.width=bgCanvas.width;snapshot.height=bgCanvas.height;snapshot.getContext('2d').drawImage(bgCanvas,0,0);
  cloneStroke={snapshot,source:clonePoint,dest:p,last:p};clonePaint(p);
 }
});
canvas.addEventListener('pointermove',e=>{
 if(busy)return;const p=point(e);
 if(drag&&mode==='select'){drag.box=makeBox(drag.start,p);render();}
 if(cloneStroke){const l=cloneStroke.last,d=Math.hypot(p.x-l.x,p.y-l.y),step=Math.max(1,Number($('brush').value)*canvas.width/1000*.23),n=Math.max(1,Math.ceil(d/step));for(let i=1;i<=n;i++)clonePaint({x:l.x+(p.x-l.x)*i/n,y:l.y+(p.y-l.y)*i/n});cloneStroke.last=p;}
});
canvas.addEventListener('pointerup',e=>{
 if(drag&&mode==='select'){let b=drag.box;const p=point(e);drag=null;
  if(!b||b.w<4||b.h<4){const w=canvas.width*.095,h=canvas.height*.22;b={x:p.x-w/2,y:p.y-h/2,w,h};}saveAnchor(b);}
 if(cloneStroke){cloneStroke=null;updateBgThumb();track=[];scan=[];discardOutput();refresh();}
});canvas.addEventListener('pointercancel',()=>{drag=null;if(cloneStroke){cloneStroke=null;updateBgThumb();track=[];scan=[];refresh();}render();});
async function runTracking(){
 if(busy||!anchors.length||!background)return;const current=video.currentTime;lock(true);progress('人物を追跡中','背景差分を計算しています…',0);
 try{
  trackW=Math.min(canvas.width,640);trackH=Math.round(canvas.height*trackW/canvas.width);
  sampleCanvas.width=trackW;sampleCanvas.height=trackH;sampleCtx.drawImage(bgCanvas,0,0,trackW,trackH);const bg=sampleCtx.getImageData(0,0,trackW,trackH).data;
  const frameCount=Math.max(2,Math.ceil(video.duration*15));const times=Array.from({length:frameCount},(_,i)=>Math.min(i/15,video.duration-.025));times.push(...anchors.map(a=>trimTime(a.t)));times.sort((a,b)=>a-b);
  const ts=times.filter((t,i)=>!i||t-times[i-1]>.005);const threshold=Number($('sensitivity').value),frames=[],aSmall=[];
  const sx=trackW/canvas.width,sy=trackH/canvas.height;
  for(const a of anchors){checkCancel();await seek(video,a.t);sampleCtx.drawImage(video,0,0,trackW,trackH);const data=sampleCtx.getImageData(0,0,trackW,trackH).data,box=scaleBox(a.box,sx,sy);aSmall.push({...a,box,hist:anchorHistogram(data,trackW,trackH,box,bg,threshold)});}
  for(let i=0;i<ts.length;i++){checkCancel();await seek(video,ts[i]);sampleCtx.drawImage(video,0,0,trackW,trackH);const data=sampleCtx.getImageData(0,0,trackW,trackH).data;const {components}=detectComponents(data,bg,trackW,trackH,threshold);frames.push({t:ts[i],components});progress('人物を追跡中','フレームを解析 '+(i+1)+' / '+ts.length,(i+1)/ts.length*.93);if(i%4===0)await wait(0);}
  checkCancel();progress('人物を追跡中','追跡経路を計算しています…',.97);const result=buildTracks(frames,aSmall,trackW,trackH);track=result.map(r=>({...r,box:scaleBox(r.box,1/sx,1/sy)}));scan=frames;view='clean';mode='';discardOutput();showPanel('mask');revealStage();const poor=track.filter(r=>r.quality<.28).length;toast(poor>track.length*.08?'追跡完了。ずれた箇所は人物の再指定で修正してください。':'追跡完了。除去後の映像を確認してください。');
 }catch(e){toast(e.message,true);}finally{await seek(video,current).catch(()=>{});lock(false);render();}
}
const formatOptions=[];
if(typeof MediaRecorder!=='undefined'){
 const mp4=['video/mp4;codecs=avc1.42E01E,mp4a.40.2','video/mp4;codecs=avc1','video/mp4'].find(x=>MediaRecorder.isTypeSupported(x));
 const webm=['video/webm;codecs=vp8,opus','video/webm;codecs=vp9,opus','video/webm'].find(x=>MediaRecorder.isTypeSupported(x));
 if(mp4)formatOptions.push({mime:mp4,ext:'mp4',label:'MP4'});if(webm)formatOptions.push({mime:webm,ext:'webm',label:'WebM'});
 for(const f of formatOptions){const o=document.createElement('option');o.value=f.ext;o.textContent=f.label;$('format').append(o);}
}
async function exportVideo(){
 if(busy||!track.length||!background)return;
 const selected=formatOptions.find(x=>x.ext===$('format').value)||formatOptions[0];
 if(!selected||!canvas.captureStream){toast('このブラウザでは動画の書き出しに対応していません。Chromeなどをお試しください。',true);return;}
 const out=document.createElement('canvas');out.width=canvas.width;out.height=canvas.height;const outCtx=out.getContext('2d'),v=document.createElement('video');v.playsInline=true;v.preload='auto';v.muted=true;v.src=url;v.load();
 let audioCtx=null,stream=null,recorder=null,animation=0;
 // Resume audio context in the click handler before asynchronous decoding.
 try{if($('audio').checked){const AC=window.AudioContext||window.webkitAudioContext;if(AC){audioCtx=new AC();await audioCtx.resume();}else throw Error('音声付き書き出しはこのブラウザで利用できません。音声保持をオフにしてください。');}}
 catch(e){audioCtx?.close();toast(e.message,true);return;}
 lock(true);discardOutput();progress('動画を書き出し中','エンコードを準備しています…',0);
 try{
  await meta(v);checkCancel();await seek(v,0);compose(out,outCtx,v,boxAt(track,0).box);
  stream=out.captureStream(Number($('fps').value));
  if(audioCtx){v.muted=false;const src=audioCtx.createMediaElementSource(v),dest=audioCtx.createMediaStreamDestination();src.connect(dest);for(const a of dest.stream.getAudioTracks())stream.addTrack(a);}else v.muted=true;
  recorder=new MediaRecorder(stream,{mimeType:selected.mime,videoBitsPerSecond:Math.max(2000000,Math.round(out.width*out.height*7))});
  const chunks=[];recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)};
  const stopped=new Promise((resolve,reject)=>{recorder.onstop=()=>resolve(new Blob(chunks,{type:recorder.mimeType||selected.mime}));recorder.onerror=()=>reject(Error('動画のエンコードに失敗しました'));});
  recorder.start(250);
  await v.play();
  await new Promise((resolve,reject)=>{
   const step=()=>{if(cancelled){v.pause();reject(Error('キャンセルしました'));return;}if(v.error){reject(Error('動画の再生に失敗しました'));return;}
    const b=boxAt(track,v.currentTime)?.box;compose(out,outCtx,v,b);progress('動画を書き出し中',fmt(v.currentTime)+' / '+fmt(v.duration),v.currentTime/v.duration);
    if(v.ended||v.currentTime>=v.duration-.008){resolve();return;}animation=requestAnimationFrame(step);};
   step();
  });
  v.pause();if(recorder.state!=='inactive')recorder.stop();const blob=await stopped;checkCancel();if(!blob.size)throw Error('書き出しデータが空でした');
  downloadUrl=URL.createObjectURL(blob);const a=document.createElement('a');a.href=downloadUrl;a.download=file.name.replace(/\.[^.]+$/,'')+'_onlyme.'+selected.ext;a.textContent='保存する · '+selected.label+' ('+(blob.size/1024/1024).toFixed(1)+' MB)';a.className='download-link';$('downloadArea').append(a);showPanel('export');toast('書き出し完了。保存をタップしてください。');
 }catch(e){toast(e.message,true);}finally{cancelAnimationFrame(animation);v.pause();if(recorder&&recorder.state!=='inactive')recorder.stop();stream?.getTracks().forEach(t=>t.stop());if(audioCtx)await audioCtx.close().catch(()=>{});v.removeAttribute('src');v.load();lock(false);render();}
}
$('openFile').onclick=$('choose').onclick=()=>fileInput.click();fileInput.onchange=()=>{openFile(fileInput.files[0]);fileInput.value='';};
stage.addEventListener('dragover',e=>{e.preventDefault();if(!busy)stage.classList.add('dragover')});stage.addEventListener('dragleave',()=>stage.classList.remove('dragover'));stage.addEventListener('drop',e=>{e.preventDefault();stage.classList.remove('dragover');if(!busy&&e.dataTransfer.files[0])openFile(e.dataTransfer.files[0]);});
$('views').onclick=e=>{const btn=e.target.closest('button[data-view]');if(btn&&!btn.disabled)setView(btn.dataset.view);};
$('play').onclick=async()=>{if(video.paused){if(video.ended)await seek(video,0);if(mode){mode='';$('clonePanel').classList.add('hidden');}if(view==='background')view='original';video.play().catch(e=>toast(e.message,true));}else paused();};
$('prev').onclick=async()=>{paused();await seek(video,video.currentTime-.1);render();};$('next').onclick=async()=>{paused();await seek(video,video.currentTime+.1);render();};
scrub.oninput=()=>{paused();video.currentTime=trimTime(Number(scrub.value));};$('fullscreen').onclick=()=>{if(document.fullscreenElement)document.exitFullscreen();else if(stage.requestFullscreen)stage.requestFullscreen().catch(()=>toast('全画面表示は利用できません',true));else toast('全画面表示は利用できません',true);};
$('generateBg').onclick=generateBackground;$('importBg').onclick=()=>bgInput.click();bgInput.onchange=()=>{importBackground(bgInput.files[0]);bgInput.value='';};
$('editBg').onclick=()=>{paused();view='background';mode='cloneSource';$('clonePanel').classList.remove('hidden');render();refresh();revealStage();};$('cloneSource').onclick=()=>{mode='cloneSource';render();revealStage();};$('clonePaint').onclick=()=>{mode=clonePoint?'clonePaint':'cloneSource';render();revealStage();};$('finishBg').onclick=()=>{mode='';clonePoint=null;$('clonePanel').classList.add('hidden');updateBgThumb();render();};$('undoBg').onclick=()=>{if(undo.length){bgCtx.putImageData(undo.pop(),0,0);updateBgThumb();track=[];scan=[];discardOutput();refresh();render();}};
$('selectPerson').onclick=()=>{paused();mode='select';view='original';$('clonePanel').classList.add('hidden');render();refresh();revealStage();};$('trackPerson').onclick=runTracking;
$('removeAnchor').onclick=()=>{const index=anchors.findIndex(a=>Math.abs(a.t-video.currentTime)<.12);if(index>=0){anchors.splice(index,1);track=[];scan=[];discardOutput();view='original';updateAnchors();render();}};
for(const id of ['margin','feather','brush','sensitivity'])$(id).oninput=()=>{$(id+'Val').textContent=id==='sensitivity'?(Number($(id).value)<23?'高':Number($(id).value)>38?'低':'標準'):$(id).value+' px';if(id!=='brush'){discardOutput();if(background&&activeBox(video.currentTime)&&view!=='clean'&&mode===''){view='mask';refresh();}render();}};
for(const id of ['fps','format','audio'])$(id).onchange=discardOutput;
$('exportBtn').onclick=exportVideo;$('exportTop').onclick=()=>{showPanel('export');if(!matchMedia('(max-width: 740px)').matches)exportVideo();};$('cancel').onclick=()=>{cancelled=true;loadController?.abort();$('progressText').textContent='キャンセルしています…';};
document.addEventListener('keydown',e=>{if(e.target.matches('input,select,button')||!loaded||busy)return;if(e.code==='Space'){e.preventDefault();$('play').click();}if(e.key==='ArrowLeft')$('prev').click();if(e.key==='ArrowRight')$('next').click();if(e.key==='Escape'){mode='';drag=null;render();}});
refresh();


for(const btn of document.querySelectorAll('[data-panel]'))btn.onclick=()=>showPanel(btn.dataset.panel);
if('serviceWorker' in navigator)navigator.serviceWorker.register('./sw.js').catch(e=>console.warn('PWA cache:',e));
