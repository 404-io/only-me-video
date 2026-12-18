import {test} from 'node:test';
import assert from 'node:assert/strict';
import {squaredDistance,dilateAlpha,personMask} from '../mask.js';

test('Euclidean distance agrees with a brute force reference, including image edges',()=>{
 const w=19,h=13,m=new Uint8Array(w*h),points=[[0,0],[7,9],[18,12],[3,8]];
 for(const [x,y] of points)m[y*w+x]=1;
 const dist=squaredDistance(m,w,h);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++)assert.equal(dist[y*w+x],Math.min(...points.map(([a,b])=>(a-x)**2+(b-y)**2)));
});
test('dilation is circular, not a larger square; feather is outward only',()=>{
 const w=11,h=11,m=new Uint8Array(w*h);m[5*w+5]=1;
 const a=dilateAlpha(m,w,h,2,2);
 assert.equal(a[5*w+5],255);
 assert.equal(a[5*w+7],255);
 assert.ok(a[7*w+7]>0&&a[7*w+7]<255);
 assert.equal(a[8*w+8],0);
 assert.equal(a[5*w+9],0);
 const raw=dilateAlpha(m,w,h,0,0);
 assert.equal(raw.filter(x=>x===255).length,1);
});
const W=80,H=60;
function image(rectangles=[]){
 const data=new Uint8ClampedArray(W*H*4);
 for(let y=0;y<H;y++)for(let x=0;x<W;x++){
  const val=rectangles.find(r=>x>=r[0]&&x<r[0]+r[2]&&y>=r[1]&&y<r[1]+r[3])?.[4]??210;
  data.set([val,val,val,255],(y*W+x)*4);
 }
 return data;
}
const skater=[[27,12,6,7,25],[24,19,12,14,25],[16,21,9,4,25],[35,21,9,4,25],[24,33,5,10,25],[32,33,5,10,25]];
const box={x:15,y:10,w:30,h:35};
const alphaAt=(m,x,y)=>x<m.x||y<m.y||x>=m.x+m.width||y>=m.y+m.height?0:m.alpha[(y-m.y)*m.width+x-m.x];
test('person contour retains arms and legs but not rectangular corners or nearby unrelated person',()=>{
 const m=personMask(image([...skater,[49,12,8,30,25]]),image(),W,H,box,{radius:0,feather:0});
 assert.equal(m.fallback,false);
 for(const [x,y] of [[29,15],[19,22],[41,22],[26,40],[34,40]])assert.equal(alphaAt(m,x,y),255);
 for(const [x,y] of [[16,11],[43,42],[30,40],[52,25]])assert.equal(alphaAt(m,x,y),0);
});
test('mask thickness expands from contour, with no changes to original opaque pixels',()=>{
 const frame=image(skater), bg=image();
 const raw=personMask(frame,bg,W,H,box,{radius:0,feather:0});
 const wide=personMask(frame,bg,W,H,box,{radius:3,feather:2});
 assert.equal(alphaAt(raw,29,9),0);assert.equal(alphaAt(wide,29,9),255);
 assert.ok(alphaAt(wide,29,8)>0&&alphaAt(wide,29,8)<255);
 for(let y=0;y<H;y++)for(let x=0;x<W;x++)if(alphaAt(raw,x,y)===255)assert.equal(alphaAt(wide,x,y),255);
});
test('no contrast triggers explicit rounded fallback, not a rectangular mask',()=>{
 const m=personMask(image(),image(),W,H,box,{radius:0,feather:0});
 assert.equal(m.fallback,true);
 assert.equal(alphaAt(m,30,28),255);
 assert.equal(alphaAt(m,12,8),0);
});
test('a silhouette touching the video boundary is preserved',()=>{
 const m=personMask(image([[0,15,8,20,20]]),image(),W,H,{x:0,y:14,w:9,h:22},{radius:5,feather:2});
 assert.equal(m.x,0);assert.equal(alphaAt(m,0,25),255);assert.equal(alphaAt(m,11,25),255);
});
