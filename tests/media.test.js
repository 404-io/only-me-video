import {test} from 'node:test';
import assert from 'node:assert/strict';
import {loadVideo,waitForFrame} from '../media.js';

class FakeVideo extends EventTarget {
  readyState=0; videoWidth=0; duration=NaN;
  load(){this.loaded=true;}
  play(){this.played=true;return Promise.resolve();}
  pause(){this.paused=true;}
  frame(event='loadeddata'){this.readyState=2;this.videoWidth=908;this.duration=7.46;this.dispatchEvent(new Event(event));}
}
test('starts decoding during the input gesture and waits for a first frame',async()=>{
  const v=new FakeVideo();
  const pending=loadVideo(v,'blob:test');
  assert.equal(v.src,'blob:test');assert.equal(v.loaded,true);assert.equal(v.played,true);assert.equal(v.muted,true);assert.equal(v.playsInline,true);
  v.dispatchEvent(new Event('loadedmetadata'));
  v.frame('canplay');
  await pending;
  assert.equal(v.paused,true);
});
test('autoplay rejection does not prevent preload decoding',async()=>{
  const v=new FakeVideo();v.play=()=>Promise.reject(new Error('NotAllowedError'));
  const pending=loadVideo(v,'blob:test');v.frame();await pending;assert.equal(v.paused,true);
});
test('already decoded video resolves immediately',async()=>{const v=new FakeVideo();v.frame();await waitForFrame(v);});
test('unsupported codec produces a useful error',async()=>{
  const v=new FakeVideo();const pending=waitForFrame(v);v.error={code:4};v.dispatchEvent(new Event('error'));
  await assert.rejects(pending,/H.264/);
});
test('cancel immediately ends the load',async()=>{
  const v=new FakeVideo(),controller=new AbortController();
  const pending=loadVideo(v,'blob:test',{signal:controller.signal});controller.abort();
  await assert.rejects(pending,/キャンセル/);assert.equal(v.paused,true);
});
test('a stalled video times out',async()=>{await assert.rejects(waitForFrame(new FakeVideo(),{timeout:5}),/完了しません/);});
