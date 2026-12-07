/**
 * How a point cloud's points are drawn: one material per cloud, shared by all
 * its nodes.
 *
 * A RawShaderMaterial, because the position is a vec4 of raw u16 (x, y, z and
 * the intensity in w) straight from the file: three's ShaderMaterial declares
 * `position` as a vec3 itself. The node object's matrix puts the u16 cube where
 * the node is (position = its corner, scale = its size / 65536), so the
 * modelView three composes in doubles carries the large coordinates and the GPU
 * only ever sees small ones.
 *
 * POINT SIZE, ADAPTIVE: a point of a coarse node whose children are drawn too
 * would be too big among theirs, and one whose children are not would leave
 * holes if it were small. So each point looks up, in a small texture of the
 * nodes drawn this frame (`visibleTexture`), the deepest drawn node it lies in,
 * and takes that node's spacing as its size on screen (the way Potree does it).
 *
 * CLIPPING is the viewer's own, not three's: three discards per fragment, keys
 * the program on the plane count (a new program for the first cut, compiled
 * mid-drag) and, for a raw material, does not even do that, so a cut drawn with
 * an old program is silently wrong. Here up to MAX_PLANES planes in view space
 * come as uniforms and a point behind any of them is moved outside the clip
 * volume in the vertex shader: never rasterised at all.
 */

import * as THREE from "three";

/** A section box is 6; several face cuts beside one another add one each. */
export const MAX_PLANES = 16;
/** Width of the visible-node texture: the most nodes one cloud draws in a frame. */
export const VISIBLE_MAX = 4096;

export const MODES = { auto: 0, rgb: 1, intensity: 2, height: 3 };

const vertexShader = /* glsl */ `
precision highp float;
precision highp int;
precision highp usampler2D;

in vec4 position;
in vec4 colour;

uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
/** x: this node's index in the visible texture; y: its spacing (world units); z: its corner's height; w: its size. */
uniform vec4 node;
uniform usampler2D visible;
uniform float projection;    // pixels per world unit at distance 1
uniform float sizeFactor;    // the user's point size, 1 = the spacing
uniform float minSize;
uniform float maxSize;
uniform int mode;
uniform bool hasColour;
uniform vec2 intensityRange; // 0..1 of the u16 range, stretched to black..white
uniform vec2 heightRange;
uniform vec4 planes[${MAX_PLANES}];
uniform int planeCount;

out vec3 vColour;

/** The number of set bits of the 8-bit mask below bit 'octant'. */
int below(uint mask, int octant) {
  int n = 0;
  for (int i = 0; i < 8; i++) {
    if (i >= octant) break;
    if ((mask & (1u << uint(i))) != 0u) n++;
  }
  return n;
}

/** How many levels below this node the deepest drawn node holding the point is. */
float depthBelow(vec3 local) {
  int at = int(node.x);
  float depth = 0.0;
  vec3 p = local;
  for (int i = 0; i < 20; i++) {
    uvec4 texel = texelFetch(visible, ivec2(at, 0), 0);
    uint mask = texel.r;
    int octant = (p.x >= 0.5 ? 1 : 0) + (p.y >= 0.5 ? 2 : 0) + (p.z >= 0.5 ? 4 : 0);
    if ((mask & (1u << uint(octant))) == 0u) break;
    int offset = int(texel.g) * 256 + int(texel.b);
    at = at + offset + below(mask, octant);
    p = p * 2.0 - vec3(octant & 1, (octant >> 1) & 1, (octant >> 2) & 1);
    depth += 1.0;
  }
  return depth;
}

vec3 ramp(float t) {
  t = clamp(t, 0.0, 1.0);
  // Blue, cyan, green, yellow, red.
  vec3 c = vec3(0.0);
  c.r = clamp(min(4.0 * t - 1.5, -4.0 * t + 4.5), 0.0, 1.0);
  c.g = clamp(min(4.0 * t - 0.5, -4.0 * t + 3.5), 0.0, 1.0);
  c.b = clamp(min(4.0 * t + 0.5, -4.0 * t + 2.5), 0.0, 1.0);
  return c;
}

void main() {
  vec4 mv = modelViewMatrix * vec4(position.xyz + 0.5, 1.0);
  for (int i = 0; i < ${MAX_PLANES}; i++) {
    if (i >= planeCount) break;
    if (dot(planes[i].xyz, mv.xyz) + planes[i].w < 0.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      gl_PointSize = 0.0;
      return;
    }
  }
  gl_Position = projectionMatrix * mv;

  vec3 local = position.xyz / 65536.0;
  float spacing = node.y / exp2(depthBelow(local));
  float pixels = spacing * projection / max(-mv.z, 1e-3) * sizeFactor;
  gl_PointSize = clamp(pixels, minSize, maxSize);

  float value = (position.w / 65535.0 - intensityRange.x) / max(intensityRange.y - intensityRange.x, 1e-6);
  // A little gamma: scanners' intensities crowd the dark end.
  vec3 grey = vec3(pow(clamp(value, 0.0, 1.0), 0.7));
  bool own = hasColour && colour.a > 0.5;
  if (mode == 3) {
    float z = node.z + local.z * node.w;
    vColour = ramp((z - heightRange.x) / max(heightRange.y - heightRange.x, 1e-6));
  } else if (mode == 2 || (mode == 0 && !own)) {
    vColour = grey;
  } else {
    vColour = own ? colour.rgb : grey;
  }
}`;

const fragmentShader = /* glsl */ `
precision highp float;
in vec3 vColour;
out vec4 outColour;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  if (dot(d, d) > 0.25) discard;
  outColour = vec4(vColour, 1.0);
}`;

/** The material for one cloud, and the texture of its nodes drawn this frame. */
export function createCloudMaterial(header) {
  const data = new Uint8Array(VISIBLE_MAX * 4);
  const texture = new THREE.DataTexture(data, VISIBLE_MAX, 1, THREE.RGBAIntegerFormat, THREE.UnsignedByteType);
  texture.internalFormat = "RGBA8UI";
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  const planes = Array.from({ length: MAX_PLANES }, () => new THREE.Vector4());
  const material = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader,
    fragmentShader,
    uniforms: {
      node: { value: new THREE.Vector4() },
      visible: { value: texture },
      projection: { value: 1000 },
      sizeFactor: { value: 1.25 },
      minSize: { value: 1.5 },
      maxSize: { value: 24 },
      mode: { value: MODES.auto },
      hasColour: { value: header.colour },
      intensityRange: { value: new THREE.Vector2(header.intensityLow ?? 0, header.intensityHigh ?? 1) },
      heightRange: { value: new THREE.Vector2(header.bounds.min[2], header.bounds.max[2]) },
      planes: { value: planes },
      planeCount: { value: 0 },
    },
    depthTest: true,
    depthWrite: true,
    transparent: false,
  });
  return { material, texture, data, planes };
}
