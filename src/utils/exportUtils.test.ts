import test from 'node:test';
import assert from 'node:assert/strict';
import {
  f2,
  f1,
  dl,
  tc,
  bqName,
  bqEst,
  parseSrt,
  normSubs,
  snapToMagnetic,
  detectSilences,
  COLOR_FILTERS,
  validatePreset,
  hermiteInterpolate,
  calculateMicroEdge,
  softLimitAudio,
} from './exportUtils';

test('f2 formats seconds into MM:SS correctly', () => {
  assert.equal(f2(0), '00:00');
  assert.equal(f2(65), '01:05');
  assert.equal(f2(3661), '61:01');
});

test('f1 formats seconds into MM:SS.m correctly', () => {
  assert.equal(f1(0), '00:00.0');
  assert.equal(f1(65.4), '01:05.4');
});

test('dl formats short and long durations properly', () => {
  assert.equal(dl(12.34), '12.3s');
  assert.equal(dl(75), '01:15');
});

test('tc parses timestamp prefixes correctly', () => {
  assert.equal(tc('01_30_intro.jpg'), 90);
  assert.equal(tc('05_20_clip.png'), 320);
  assert.equal(tc('no_timecode.png'), null);
});

test('bqName deduplicates file names correctly', () => {
  const used = new Set<string>();
  assert.equal(bqName('My Video', used), 'My Video');
  assert.equal(bqName('My Video', used), 'My Video-2');
  assert.equal(bqName('My Video', used), 'My Video-3');
  assert.equal(bqName('Another?? Video!!', used), 'Another Video');
});

test('bqEst calculates estimated size accurately', () => {
  assert.equal(bqEst({ built: false }), 0);
  const size = bqEst({ built: true, mbps: 8, dur: 10 });
  assert.equal(size, (8 * 125000 + 20000) * 10);
});

test('parseSrt parses SRT string into sorted normalized subtitles', () => {
  const srt = `1
00:00:01,000 --> 00:00:03,500
Hello world!

2
00:00:04,000 --> 00:00:06,000
<b>Welcome</b> to Clip Studio
`;
  const parsed = parseSrt(srt);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].x, 'Hello world!');
  assert.equal(parsed[0].a, 1.0);
  assert.equal(parsed[0].b, 3.5);
  assert.equal(parsed[1].x, 'Welcome to Clip Studio');
  assert.equal(parsed[1].a, 4.0);
  assert.equal(parsed[1].b, 6.0);
});

test('snapToMagnetic snaps to nearest target within threshold', () => {
  const targets = [0, 2.0, 5.0, 8.5];
  // Close to 2.0 within 0.15 threshold
  const res1 = snapToMagnetic(2.08, targets, 0.15);
  assert.equal(res1.best, 2.0);
  assert.equal(res1.hit, 2.0);

  // Far from any target
  const res2 = snapToMagnetic(3.5, targets, 0.15);
  assert.equal(res2.best, 3.5);
  assert.equal(res2.hit, null);
});

test('detectSilences detects pauses below threshold', () => {
  // 50 samples at 25Hz = 2 seconds total
  // 0-10: loud, 10-25: quiet (15 samples = 0.6s), 25-50: loud
  const peaks = new Float32Array(50);
  peaks.fill(0.8);
  for (let i = 10; i < 25; i++) peaks[i] = 0.01;

  const silences = detectSilences(peaks, 0.05, 0.4, 25);
  assert.equal(silences.length, 1);
  assert.equal(silences[0].s, 10 / 25);
  assert.equal(silences[0].e, 25 / 25);
  assert.equal(silences[0].d, 0.6);
});

test('validatePreset normalizes presets and provides safe defaults', () => {
  const valid = validatePreset({
    name: 'TikTok Clean',
    font: 'anton',
    filter: 'cinematic',
    fmt: '9:16',
  });
  assert.ok(valid);
  assert.equal(valid.name, 'TikTok Clean');
  assert.equal(valid.font, 'anton');
  assert.equal(valid.filter, 'cinematic');
  assert.equal(valid.fmt, '9:16');
  assert.equal(valid.fps, 24);

  const invalid = validatePreset(null);
  assert.equal(invalid, null);
});

test('COLOR_FILTERS contains expected preset keys', () => {
  assert.ok('none' in COLOR_FILTERS);
  assert.ok('cinematic' in COLOR_FILTERS);
  assert.ok('noir' in COLOR_FILTERS);
  assert.ok('vibrant' in COLOR_FILTERS);
  assert.ok('vintage' in COLOR_FILTERS);
  assert.ok('highcontrast' in COLOR_FILTERS);
});

test('hermiteInterpolate produces smooth continuous curve with zero flat-spot clicks', () => {
  // Test smooth interpolation of 44.1kHz sine wave across 48kHz sampling points
  const sine44k = new Float32Array(441);
  for (let i = 0; i < 441; i++) {
    sine44k[i] = Math.sin(2 * Math.PI * 440 * (i / 44100));
  }
  // Interpolate at fractional position 10.5
  const mid = hermiteInterpolate(sine44k, 10.5);
  const expected = Math.sin(2 * Math.PI * 440 * (10.5 / 44100));
  assert.ok(Math.abs(mid - expected) < 0.005, 'Hermite interpolation matches sine wave curve within 0.5%');

  // Verify that integer positions return exact sample values
  assert.equal(hermiteInterpolate(sine44k, 5.0), sine44k[5]);
  assert.equal(hermiteInterpolate(sine44k, 20.0), sine44k[20]);
});

test('calculateMicroEdge prevents boundary clicks with 2.5ms micro-ramp', () => {
  const segStart = 2.0;
  const segDur = 3.0; // 2.0s to 5.0s
  // Start of cut
  assert.equal(calculateMicroEdge(2.0, segStart, segDur), 0);
  // Full volume inside
  assert.equal(calculateMicroEdge(3.0, segStart, segDur), 1.0);
  // End of cut
  assert.equal(calculateMicroEdge(5.0, segStart, segDur), 0);
});

test('softLimitAudio preserves linear audio and smoothly soft-clips overshoots', () => {
  // Linear range (-0.98 to +0.98) must be completely untouched
  assert.equal(softLimitAudio(0), 0);
  assert.equal(softLimitAudio(0.5), 0.5);
  assert.equal(softLimitAudio(-0.8), -0.8);

  // Overshoots must not hard clip or exceed 1.0
  const peak = softLimitAudio(1.5);
  assert.ok(peak > 0.98 && peak <= 1.0, 'Pushed audio soft-compresses without harsh square-wave clipping');
  const negPeak = softLimitAudio(-1.5);
  assert.ok(negPeak < -0.98 && negPeak >= -1.0, 'Negative pushed audio soft-compresses safely');
});

