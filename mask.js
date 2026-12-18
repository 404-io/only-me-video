// Local foreground segmentation for a fixed camera, then Euclidean dilation.
// Tracking rectangles are only a spatial hint, never the compositing mask.
const clamp = (v,a,b) => Math.min(b,Math.max(a,v));

// Squared Euclidean distance transform: one separable lower envelope per axis.
export function squaredDistance(mask,w,h) {
  const temp=new Float32Array(w*h), out=new Float32Array(w*h);
  const n=Math.max(w,h), f=new Float64Array(n), d=new Float64Array(n), v=new Int32Array(n), z=new Float64Array(n+1);
  function line(len) {
    let k=0;v[0]=0;z[0]=-Infinity;z[1]=Infinity;
    for(let q=1;q<len;q++){
      let s;
      do {
        const p=v[k];s=((f[q]+q*q)-(f[p]+p*p))/(2*(q-p));
        if(s>z[k])break;
        k--;
      }while(k>=0);
      if(k<0){k=0;v[0]=q;z[0]=-Infinity;z[1]=Infinity;}
      else{k++;v[k]=q;z[k]=s;z[k+1]=Infinity;}
    }
    k=0;
    for(let q=0;q<len;q++){while(z[k+1]<q)k++;const p=v[k];d[q]=(q-p)**2+f[p];}
  }
  const far=1e12;
  for(let y=0;y<h;y++){
    for(let x=0;x<w;x++)f[x]=mask[y*w+x]?0:far;
    line(w);for(let x=0;x<w;x++)temp[y*w+x]=d[x];
  }
  for(let x=0;x<w;x++){
    for(let y=0;y<h;y++)f[y]=temp[y*w+x];
    line(h);for(let y=0;y<h;y++)out[y*w+x]=d[y];
  }
  return out;
}

// Feather starts outside the opaque, dilated region; never erodes the body.
export function dilateAlpha(mask,w,h,radius=0,feather=0){
  const distance=squaredDistance(mask,w,h), alpha=new Uint8ClampedArray(w*h);
  for(let i=0;i<alpha.length;i++){
    const d=Math.sqrt(distance[i]);
    if(d<=radius)alpha[i]=255;
    else if(feather>0&&d<radius+feather){
      const t=1-(d-radius)/feather;alpha[i]=Math.round(255*t*t*(3-2*t));
    }
  }
  return alpha;
}

function fillHoles(mask,w,h){
  const seen=new Uint8Array(mask.length),q=new Int32Array(mask.length);let head=0,tail=0;
  function push(i){if(!mask[i]&&!seen[i]){seen[i]=1;q[tail++]=i;}}
  for(let x=0;x<w;x++){push(x);push((h-1)*w+x);}
  for(let y=0;y<h;y++){push(y*w);push(y*w+w-1);}
  while(head<tail){const p=q[head++],x=p%w,y=(p/w)|0;if(x>0)push(p-1);if(x<w-1)push(p+1);if(y>0)push(p-w);if(y<h-1)push(p+w);}
  for(let i=0;i<mask.length;i++)if(!seen[i])mask[i]=1;
}

export function personMask(frame,bg,W,H,box,{threshold=28,radius=0,feather=0}={}){
  // Relax the tracking box slightly to accommodate limbs and inter-frame motion.
  const slack=Math.max(3,Math.min(30,Math.max(box.w,box.h)*.22));
  const pad=Math.ceil(slack+radius+feather+2);
  const x0=clamp(Math.floor(box.x-pad),0,W-1),y0=clamp(Math.floor(box.y-pad),0,H-1);
  const x1=clamp(Math.ceil(box.x+box.w+pad),x0+1,W),y1=clamp(Math.ceil(box.y+box.h+pad),y0+1,H);
  const w=x1-x0,h=y1-y0,len=w*h;
  const weak=new Uint8Array(len),strong=new Uint8Array(len),labels=new Int32Array(len);
  const cx=box.x+box.w/2,cy=box.y+box.h/2;
  const sx0=Math.max(x0,Math.floor(box.x-slack)),sy0=Math.max(y0,Math.floor(box.y-slack));
  const sx1=Math.min(x1,Math.ceil(box.x+box.w+slack)),sy1=Math.min(y1,Math.ceil(box.y+box.h+slack));
  for(let y=sy0;y<sy1;y++)for(let x=sx0;x<sx1;x++){
    const p=(y*W+x)*4,i=(y-y0)*w+x-x0;
    const dr=Math.abs(frame[p]-bg[p]),dg=Math.abs(frame[p+1]-bg[p+1]),db=Math.abs(frame[p+2]-bg[p+2]);
    const score=Math.max((dr+dg+db)/3,Math.max(dr,dg,db)/1.7);
    weak[i]=score>=threshold*.55?1:0;strong[i]=score>=threshold?1:0;
  }

  // Hysteresis: retain weak edges only when attached to a strong foreground
  // fragment. Score fragments by overlap with the tracked person and center.
  const components=[],queue=new Int32Array(len);let id=0;
  for(let i=0;i<len;i++){
    if(!weak[i]||labels[i])continue;
    id++;let head=0,tail=1,solid=0,inside=0,minDistance=Infinity;
    let minX=w,minY=h,maxX=0,maxY=0;
    labels[i]=id;queue[0]=i;
    while(head<tail){
      const p=queue[head++],x=p%w,y=(p/w)|0,xx=x+x0,yy=y+y0;
      solid+=strong[p];if(xx>=box.x&&xx<box.x+box.w&&yy>=box.y&&yy<box.y+box.h)inside++;
      minDistance=Math.min(minDistance,((xx-cx)/Math.max(box.w*.5,2))**2+((yy-cy)/Math.max(box.h*.5,2))**2);
      minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);
      for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
        if(!dx&&!dy)continue;const nx=x+dx,ny=y+dy;
        if(nx<0||ny<0||nx>=w||ny>=h)continue;
        const q=ny*w+nx;if(weak[q]&&!labels[q]){labels[q]=id;queue[tail++]=q;}
      }
    }
    if(solid>=2&&tail>=3&&inside>0){
      const score=inside*(inside/tail)**.55/(1+2*minDistance);
      components.push({id,area:tail,inside,score,minX,minY,maxX,maxY});
    }
  }
  components.sort((a,b)=>b.score-a.score);
  const core=new Uint8Array(len),main=components[0];
  let fallback=false;
  if(main){
    const keep=new Set([main.id]);
    // Detached skates/hands may be small. Accept nearby small fragments in
    // the original tracking box, not a second large foreground person.
    const gap=Math.max(3,Math.min(14,Math.max(box.w,box.h)*.15));
    for(const c of components.slice(1)){
      const dx=Math.max(0,main.minX-c.maxX,c.minX-main.maxX),dy=Math.max(0,main.minY-c.maxY,c.minY-main.maxY);
      if(c.area<=main.area*.55&&c.inside/c.area>=.55&&Math.hypot(dx,dy)<=gap)keep.add(c.id);
    }
    for(let i=0;i<len;i++)if(keep.has(labels[i]))core[i]=1;
    fillHoles(core,w,h);
  }else{
    // No usable contrast: preserve a conservative rounded region instead of
    // erasing the selected skater. The UI explicitly flags this fallback.
    fallback=true;
    const rx=Math.max(1,box.w*.71),ry=Math.max(1,box.h*.71);
    for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(((x+x0-cx)/rx)**2+((y+y0-cy)/ry)**2<=1)core[y*w+x]=1;
  }
  return {x:x0,y:y0,width:w,height:h,alpha:dilateAlpha(core,w,h,radius,feather),fallback};
}
