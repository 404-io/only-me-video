// Safari may expose metadata before decoding a first frame. Observe both,
 // explicitly load the source, and start muted playback during the file gesture.
export function mediaError(video, phase = '読み込み') {
  const code = video.error?.code;
  if (code === 4) return new Error('この動画形式を再生できません。H.264のMP4をお試しください。');
  if (code === 3) return new Error('動画をデコードできません。H.264のMP4に変換してお試しください。');
  if (code === 2) return new Error('動画データを取得できません。端末に保存してから選び直してください。');
  return new Error('動画の' + phase + 'が完了しませんでした。端末に保存した短いMP4をお試しください。');
}

export function waitForFrame(video, {timeout = 30000, signal} = {}) {
  return new Promise((resolve, reject) => {
    let timer;
    const events = ['loadedmetadata', 'loadeddata', 'canplay', 'seeked', 'playing', 'timeupdate'];
    const cleanup = () => {
      clearTimeout(timer);
      for (const event of events) video.removeEventListener(event, ready);
      video.removeEventListener('error', fail);
      signal?.removeEventListener('abort', abort);
    };
    const fail = () => { cleanup(); reject(mediaError(video)); };
    const abort = () => { cleanup(); reject(new Error('キャンセルしました')); };
    const ready = () => {
      if (video.error) return fail();
      if (video.readyState >= 2 && video.videoWidth > 0 && Number.isFinite(video.duration) && video.duration > 0) {
        cleanup(); resolve();
      }
    };
    for (const event of events) video.addEventListener(event, ready);
    video.addEventListener('error', fail);
    signal?.addEventListener('abort', abort, {once:true});
    timer = setTimeout(fail, timeout);
    if (signal?.aborted) abort(); else ready();
  });
}

export async function loadVideo(video, url, {signal} = {}) {
  video.playsInline = true;
  video.muted = true;
  video.defaultMuted = true;
  video.preload = 'auto';
  video.src = url;
  video.load();
  const ready = waitForFrame(video, {signal});
  // A muted, inline play attempt is intentionally made before the first await.
  // Some browsers deny autoplay but still decode via preload.
  try { Promise.resolve(video.play()).catch(() => {}); } catch {}
  try { await ready; } finally { video.pause(); }
}
