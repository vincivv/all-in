// Low-resolution render with a grimy finish: tone mapping, slight lens bend,
// colour fringing, ordered dither to a limited palette, film grain and a vignette.
// The canvas itself is tiny and the browser scales it up with nearest-neighbour.
import * as THREE from 'three';

const VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tScene;
uniform vec2 uRes;
uniform float uTime;
uniform float uExposure;
uniform float uGrain;
uniform float uLevels;
uniform float uVignette;
uniform float uBarrel;
uniform float uFringe;
uniform float uFlash;
varying vec2 vUv;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float bayer4(vec2 p) {
  vec2 q = mod(floor(p), 4.0);
  float i = q.x + q.y * 4.0;
  float v = 0.0;
  if (i < 0.5) v = 0.0; else if (i < 1.5) v = 8.0; else if (i < 2.5) v = 2.0; else if (i < 3.5) v = 10.0;
  else if (i < 4.5) v = 12.0; else if (i < 5.5) v = 4.0; else if (i < 6.5) v = 14.0; else if (i < 7.5) v = 6.0;
  else if (i < 8.5) v = 3.0; else if (i < 9.5) v = 11.0; else if (i < 10.5) v = 1.0; else if (i < 11.5) v = 9.0;
  else if (i < 12.5) v = 15.0; else if (i < 13.5) v = 7.0; else if (i < 14.5) v = 13.0; else v = 5.0;
  return v / 16.0;
}

vec3 aces(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  vec2 c = vUv - 0.5;
  float r2 = dot(c, c);
  // gentle barrel bend that breathes a little
  float bend = uBarrel * (1.0 + 0.15 * sin(uTime * 0.7));
  vec2 uv = 0.5 + c * (1.0 + bend * r2) / (1.0 + bend * 0.25);
  vec2 fr = c * uFringe * (0.4 + r2 * 3.0) / uRes * 2.0;
  vec3 col;
  col.r = texture2D(tScene, uv + fr).r;
  col.g = texture2D(tScene, uv).g;
  col.b = texture2D(tScene, uv - fr).b;

  col = aces(col * uExposure);
  // a cold-shadow, warm-highlight grade
  float l = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(col * vec3(0.92, 1.0, 1.1), col * vec3(1.06, 1.0, 0.9), smoothstep(0.05, 0.6, l));
  col = pow(col, vec3(1.0 / 2.2));

  vec2 px = floor(vUv * uRes);
  float n = hash(px + floor(uTime * 14.0) * 7.31);
  col += (n - 0.5) * uGrain * (0.6 + 0.4 * (1.0 - l));

  float v = smoothstep(0.92, 0.25, length(c * vec2(1.0, 1.18)));
  col *= mix(1.0, v, uVignette);

  col = floor(col * uLevels + bayer4(px)) / uLevels;
  col += uFlash;
  gl_FragColor = vec4(col, 1.0);
}`;

export function createPost(renderer) {
  const target = new THREE.WebGLRenderTarget(16, 16, {
    type: THREE.HalfFloatType,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    depthBuffer: true,
    stencilBuffer: false,
  });
  target.texture.generateMipmaps = false;

  const uniforms = {
    tScene: { value: target.texture },
    uRes: { value: new THREE.Vector2(16, 16) },
    uTime: { value: 0 },
    uExposure: { value: 1.15 },
    uGrain: { value: 0.07 },
    uLevels: { value: 28 },
    uVignette: { value: 0.85 },
    uBarrel: { value: 0.07 },
    uFringe: { value: 0.9 },
    uFlash: { value: 0 },
  };
  const material = new THREE.ShaderMaterial({
    vertexShader: VERT, fragmentShader: FRAG, uniforms, depthTest: false, depthWrite: false,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  const quadScene = new THREE.Scene();
  quadScene.add(quad);
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  return {
    uniforms,
    setSize(w, h) {
      target.setSize(w, h);
      uniforms.uRes.value.set(w, h);
    },
    render(scene, camera, time) {
      uniforms.uTime.value = time;
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
      renderer.setRenderTarget(null);
      renderer.render(quadScene, quadCam);
    },
    dispose() {
      target.dispose();
      material.dispose();
      quad.geometry.dispose();
    },
  };
}
