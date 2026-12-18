// Pure image-processing and tracking functions. No network or AI service.
export const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
export const center=b=>({x:b.x+b.w/2,y:b.y+b.h/2});
export const mix=(a,b,t)=>({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,w:a.w+(b.w-a.w)*t,h:a.h+(b.h-a.h)*t});
export function fitBox(b,W,H){
 const w=clamp(b.w,4,W),h=clamp(b.h,4,H);
 return {x:clamp(b.x,0,W-w),y:clamp(b.y,0,H-h),w,h};
}
export function scaleBox(b,sx,sy=sx){return {x:b.x*sx,y:b.y*sy,w:b.w*sx,h:b.h*sy};}
export function intersection(a,b){return Math.max(0,Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x))*Math.max(0,Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y));}
function nth(a,k){let l=0,r=a.length-1;while(l<r){const p=a[(l+r)>>1];let i=l,j=r;while(i<=j){while(a[i]<p)i++;while(a[j]>p)j--;if(i<=j){const tmp=a[i];a[i]=a[j];a[j]=tmp;i++;j--;}}if(k<=j)r=j;else if(k>=i)l=i;else break;}return a[k];}
export async function medianFrames(samples,w,h,progress=()=>{},abort=()=>false){
 if(!samples.length)throw Error('背景用のフレームがありません');
 const result=new Uint8ClampedArray(w*h*4),values=new Uint8Array(samples.length),mid=samples.length>>1;
 for(let y=0;y<h;y++){
  if(abort()) throw Error('キャンセルしました');
  for(let x=0;x<w;x++){const i=(y*w+x)*4;for(let c=0;c<3;c++){for(let n=0;n<samples.length;n++)values[n]=samples[n][i+c];result[i+c]=nth(values,mid);}result[i+3]=255;}
  if(y%16===0){progress(y/h);await new Promise(r=>setTimeout(r,0));}
 }return result;
}
function histogram(data,W,H,b,fg){
 const hist=new Float32Array(64);let total=0;
 const x0=clamp(Math.floor(b.x),0,W-1),y0=clamp(Math.floor(b.y),0,H-1),x1=clamp(Math.ceil(b.x+b.w),0,W),y1=clamp(Math.ceil(b.y+b.h),0,H);
 for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){let k=y*W+x;if(fg&&!fg[k])continue;let p=k*4;let bin=(data[p]>>6)*16+(data[p+1]>>6)*4+(data[p+2]>>6);hist[bin]++;total++;}
 if(total)for(let i=0;i<64;i++)hist[i]/=total;return hist;
}
function sim(a,b){if(!a||!b)return .5;let n=0;for(let j=0;j<64;j++)n+=Math.min(a[j],b[j]);return n;}
export function detectComponents(data,bg,W,H,threshold=28){
 const len=W*H,raw=new Uint8Array(len),mask=new Uint8Array(len);
 for(let k=0,i=0;k<len;k++,i+=4){
  const dr=Math.abs(data[i]-bg[i]),dg=Math.abs(data[i+1]-bg[i+1]),db=Math.abs(data[i+2]-bg[i+2]);
  // Averages reduce codec noise; a strong contrast in any channel also counts.
  raw[k]=(dr+dg+db)/3>threshold||Math.max(dr,dg,db)>threshold*1.7?1:0;
 }
 // Remove isolated speckle, then connect nearby fragments of limbs.
 for(let y=1;y<H-1;y++)for(let x=1;x<W-1;x++){
  const k=y*W+x;
  if(raw[k]&&(raw[k-1]+raw[k+1]+raw[k-W]+raw[k+W]+raw[k-W-1]+raw[k-W+1]+raw[k+W-1]+raw[k+W+1])>=2){
   for(let dy=-2;dy<=2;dy++){let yy=y+dy;if(yy<0||yy>=H)continue;for(let dx=-2;dx<=2;dx++){let xx=x+dx;if(xx>=0&&xx<W)mask[yy*W+xx]=1;}}
  }
 }
 const components=[],queue=new Int32Array(len);
 for(let k=0;k<len;k++){
  if(!mask[k])continue;let front=0,end=1,minX=W,minY=H,maxX=0,maxY=0,count=0;queue[0]=k;mask[k]=0;
  while(front<end){const p=queue[front++],y=(p/W)|0,x=p-y*W;minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);if(raw[p])count++;
   if(x>0&&mask[p-1]){mask[p-1]=0;queue[end++]=p-1;}if(x<W-1&&mask[p+1]){mask[p+1]=0;queue[end++]=p+1;}if(y>0&&mask[p-W]){mask[p-W]=0;queue[end++]=p-W;}if(y<H-1&&mask[p+W]){mask[p+W]=0;queue[end++]=p+W;}
  }
  const b={x:minX,y:minY,w:maxX-minX+1,h:maxY-minY+1};
  if(count>=8&&b.h>=5&&b.w>=4&&b.w<W*.6&&b.h<H*.85){b.count=count;b.hist=histogram(data,W,H,b,raw);components.push(b);}
 }
 return {components,raw};
}
export function anchorHistogram(data,W,H,box,bg,threshold){const {raw}=detectComponents(data,bg,W,H,threshold);return histogram(data,W,H,box,raw);}
function candidateScore(c,prev,pred,hist){
 const p=center(pred),q=center(c),dist=Math.hypot(p.x-q.x,p.y-q.y),r=Math.max(prev.h,prev.w,12);
 const ratio=Math.max(c.h,6)/Math.max(prev.h,6),widthRatio=Math.max(c.w,5)/Math.max(prev.w,5);
 if(dist>r*1.8+14||ratio<.22||ratio>2.65||widthRatio>4||c.count<8)return -Infinity;
 const i=intersection(c,pred),un=Math.max(1,c.w*c.h+pred.w*pred.h-i);
 return 2.3*Math.exp(-dist/(r*.62+7))+1.1*i/un+1.0*sim(hist,c.hist)-.58*Math.abs(Math.log(ratio))-.25*Math.abs(Math.log(widthRatio));
}
export function chooseCandidate(components,prev,pred,hist){
 let best=null,bestScore=-Infinity;
 for(const c of components){const score=candidateScore(c,prev,pred,hist);if(score>bestScore){bestScore=score;best=c;}}
 if(!best||bestScore<.57)return null;return {box:best,score:bestScore};
}
function trackDirection(frames,start,end,anchor,W,H){
 const results=new Map();let prev={...anchor.box},vel={x:0,y:0},hist=anchor.hist,missing=0;
 results.set(start,{box:prev,quality:1});const step=start<=end?1:-1;
 for(let i=start+step;step>0?i<=end:i>=end;i+=step){
  const pred=fitBox({x:prev.x+vel.x,y:prev.y+vel.y,w:prev.w,h:prev.h},W,H);
  const match=chooseCandidate(frames[i].components,prev,pred,hist);let next;
  if(match){
   let b=match.box;
   // Never shrink too abruptly: disjoint body parts can be absent from foreground.
   let h=clamp(b.h,prev.h*.76,prev.h*1.34),w=clamp(b.w,prev.w*.68,prev.w*1.5);
   // Keep a margin above a potentially ice-colored torso when only dark legs are visible.
   const cx=b.x+b.w/2,cy=b.y+b.h/2;
   let adjusted=fitBox({x:cx-w/2,y:cy-h/2,w,h},W,H);
   next=fitBox(mix(pred,adjusted,.79),W,H);
   const p=center(prev),q=center(next);vel={x:vel.x*.2+(q.x-p.x)*.8,y:vel.y*.2+(q.y-p.y)*.8};
   if(match.score>2&&b.hist){for(let j=0;j<hist.length;j++)hist[j]=hist[j]*.96+b.hist[j]*.04;}
   missing=0;
  }else{
   missing++;vel={x:vel.x*.65,y:vel.y*.65};next=fitBox({x:pred.x,y:pred.y,w:Math.min(W,pred.w*1.04),h:Math.min(H,pred.h*1.04)},W,H);
  }
  results.set(i,{box:next,quality:match?clamp(match.score/3.8,.05,1):0});prev=next;
 }
 return results;
}
// Each manual anchor constrains tracking in both directions. Between anchors, blend forward
// and backward tracks according to confidence and distance to the manual correction.
export function buildTracks(frames,anchors,W,H){
 if(!anchors.length||!frames.length)return [];
 const indexed=anchors.map(a=>({...a,index:frames.reduce((best,f,i)=>Math.abs(f.t-a.t)<Math.abs(frames[best].t-a.t)?i:best,0)})).sort((a,b)=>a.index-b.index);
 const unique=indexed.filter((a,i)=>i===indexed.length-1||a.index!==indexed[i+1].index);
 const result=Array(frames.length);
 const put=(i,r)=>result[i]={t:frames[i].t,box:r.box,quality:r.quality};
 for(let j=0;j<unique.length;j++){
  const a=unique[j],before=j?unique[j-1].index:0,after=j<unique.length-1?unique[j+1].index:frames.length-1;
  a.hist=new Float32Array(a.hist||64);
  const left=trackDirection(frames,a.index,before,{...a,hist:new Float32Array(a.hist)},W,H);
  const right=trackDirection(frames,a.index,after,{...a,hist:new Float32Array(a.hist)},W,H);
  for(const [i,r] of [...left,...right]){
   if(!result[i])put(i,r);
   else if(i===a.index)put(i,r);
   else if(j&&i>before&&i<a.index){
    const t=(i-before)/(a.index-before),old=result[i],wa=(1-t)*(.2+old.quality),wb=t*(.2+r.quality);
    // Avoid interpolating between mismatched people away from anchors.
    const d=Math.hypot(center(old.box).x-center(r.box).x,center(old.box).y-center(r.box).y);
    const b=d>Math.max(old.box.h,r.box.h)*1.1?(wa>wb?old.box:r.box):mix(old.box,r.box,wb/(wa+wb));
    put(i,{box:b,quality:Math.max(old.quality,r.quality)*(d>Math.max(old.box.h,r.box.h)*1.1?.6:1)});
   }
  }
 }
 for(const a of unique)put(a.index,{box:a.box,quality:1});
 return result;
}
export function boxAt(track,t){
 if(!track.length)return null;if(t<=track[0].t)return track[0];if(t>=track.at(-1).t)return track.at(-1);
 let lo=0,hi=track.length-1;while(hi-lo>1){const m=(lo+hi)>>1;if(track[m].t<t)lo=m;else hi=m;}
 const a=track[lo],b=track[hi],f=(t-a.t)/(b.t-a.t);
 return {t,box:mix(a.box,b.box,f),quality:a.quality+(b.quality-a.quality)*f};
}
