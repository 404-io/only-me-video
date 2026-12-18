import test from 'node:test';
import assert from 'node:assert/strict';
import { medianFrames, detectComponents, anchorHistogram, buildTracks, boxAt } from '../engine.js';

const width = 80, height = 60;
const size = width * height * 4;

function image(box) {
  const rgba = new Uint8ClampedArray(size);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = (y * width + x) * 4;
      const inside = box && x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h;
      rgba[index] = rgba[index + 1] = rgba[index + 2] = inside ? 32 : 210;
      rgba[index + 3] = 255;
    }
  }
  return rgba;
}

test('temporal median removes a moving dark object', async () => {
  const frames = [10, 35, 60].map(x => image({ x, y: 18, w: 9, h: 16 }));
  const background = await medianFrames(frames, width, height);
  assert.deepEqual(background, image());
});

test('background subtraction detects foreground components', () => {
  const data = image({ x: 20, y: 12, w: 10, h: 24 });
  const { components } = detectComponents(data, image(), width, height, 28);
  assert.equal(components.length, 1);
  const box = components[0];
  assert.ok(box.x <= 20 && box.y <= 12);
  assert.ok(box.x + box.w >= 30 && box.y + box.h >= 36);
});

test('tracking moves the selected region and interpolates time', () => {
  const background = image();
  const initial = { x: 8, y: 16, w: 10, h: 24 };
  const frames = Array.from({ length: 12 }, (_, i) => {
    const frame = image({ ...initial, x: initial.x + 3 * i });
    return { t: i / 15, components: detectComponents(frame, background, width, height, 28).components };
  });
  const hist = anchorHistogram(image(initial), width, height, initial, background, 28);
  const track = buildTracks(frames, [{ t: 0, box: initial, hist }], width, height);
  assert.deepEqual(track[0].box, initial);
  assert.ok(track.at(-1).box.x > 30);
  const mid = boxAt(track, 0.355);
  assert.ok(mid.box.x > initial.x && mid.box.x < track.at(-1).box.x);
  assert.ok(Number.isFinite(mid.quality));
});
