// What a long message from a Bosch GLM / PLR means (command 0x55, "MT protocol LRF command set 2.5.0", section 4.2.4).
// Returns {metres, edge} for a reading, plus {tilt, length} in the indirect modes: metres is along the beam, length is horizontal.
// Otherwise {error} for something to tell the user, or null for a message without a reading.
const MODES = { 3: 'area', 4: 'area', 5: 'volume', 6: 'volume', 7: 'volume', 8: 'angle', 9: 'angle', 12: 'double indirect height', 13: 'double indirect height', 14: 'wall area', 15: 'wall area', 16: 'addition', 17: 'subtraction', 18: 'addition', 19: 'subtraction', 20: 'addition', 21: 'subtraction', 22: 'spirit level', 23: 'spirit level' };
const RAD = Math.PI / 180;

export function readContainer(dv) {
  const mode = dv.getUint8(3) >> 2, edge = dv.getUint8(3) & 3, laserOn = dv.getUint8(4) & 1, result = dv.getFloat32(7, true);
  if (mode === 63) return { error: 'The laser could not measure. Aim again.' };
  if (MODES[mode]) return { error: `The laser is set to ${MODES[mode]}, so this value is not a distance and was not stored. Choose length, or indirect length for distance with tilt.` };
  if (mode === 1 || mode === 2) return laserOn && !result ? null : { metres: result, edge };
  if (mode !== 10 && mode !== 11) return null;
  if (dv.byteLength < 19) return { error: 'The laser sent an incomplete reading. Measure again.' };
  if (laserOn && !result) return null;
  const tilt = dv.getFloat32(15, true), flat = Math.cos(tilt * RAD), up = Math.sin(tilt * RAD);
  let beam = dv.getFloat32(11, true);
  // The three numbers must agree. The angle is good to 0.2 degrees, so allow a little more with distance.
  const close = (a, b) => Math.abs(Math.abs(a) - Math.abs(b)) < Math.max(.01, .01 * Math.abs(beam));
  const [side, other] = mode === 11 ? [flat, up] : [up, flat];
  if (!close(beam * side, result)) {
    const hyp = Math.hypot(result, beam);   // Bosch's document also describes the middle number as the other side of the triangle
    if (!close(hyp * side, result) || !close(hyp * other, beam)) beam = NaN; else beam = hyp;
  }
  if (!(beam > 0) || !(Math.abs(tilt) <= 90)) return { error: 'The distance and tilt from the laser do not agree. Measure again.' };
  return { metres: beam, tilt, edge, length: mode === 11 ? Math.abs(result) : beam * flat };
}
