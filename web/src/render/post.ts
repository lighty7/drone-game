import * as THREE from 'three';
import {
  BloomEffect,
  ChromaticAberrationEffect,
  Effect,
  EffectComposer,
  EffectPass,
  KernelSize,
  RenderPass,
  SMAAEffect,
  SMAAPreset,
  ToneMappingEffect,
  ToneMappingMode,
  VignetteEffect,
} from 'postprocessing';

/** Multiplies linear HDR colour by an exposure value (stands in for renderer.toneMappingExposure). */
class ExposureEffect extends Effect {
  constructor() {
    super(
      'ExposureEffect',
      `uniform float uExposure;
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  outputColor = vec4(inputColor.rgb * uExposure, inputColor.a);
}`,
      { uniforms: new Map<string, THREE.Uniform>([['uExposure', new THREE.Uniform(1)]]) },
    );
  }
  set exposure(v: number) {
    (this.uniforms.get('uExposure') as THREE.Uniform).value = v;
  }
}

/**
 * HIGH-preset chain: exposure -> bloom (high threshold) -> AgX -> vignette, then mild chromatic
 * aberration, then SMAA. Rendering goes through a half-float buffer.
 */
export class PostFx {
  private readonly composer: EffectComposer;
  private readonly exposureEffect = new ExposureEffect();

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
  ) {
    this.composer = new EffectComposer(renderer, {
      frameBufferType: THREE.HalfFloatType,
      multisampling: 0,
    });
    this.composer.addPass(new RenderPass(scene, camera));

    const bloom = new BloomEffect({
      intensity: 0.45,
      luminanceThreshold: 0.9,
      luminanceSmoothing: 0.2,
      mipmapBlur: true,
      radius: 0.55,
      kernelSize: KernelSize.MEDIUM,
    });
    const tone = new ToneMappingEffect({ mode: ToneMappingMode.AGX });
    const vignette = new VignetteEffect({ offset: 0.3, darkness: 0.38 });
    this.composer.addPass(new EffectPass(camera, this.exposureEffect, bloom, tone, vignette));

    const chroma = new ChromaticAberrationEffect({
      offset: new THREE.Vector2(0.0006, 0.0006),
      radialModulation: true,
      modulationOffset: 0.2,
    });
    this.composer.addPass(new EffectPass(camera, chroma));

    this.composer.addPass(new EffectPass(camera, new SMAAEffect({ preset: SMAAPreset.MEDIUM })));
  }

  setCamera(camera: THREE.Camera): void {
    this.composer.setMainCamera(camera);
  }

  setExposure(v: number): void {
    this.exposureEffect.exposure = v;
  }

  setSize(w: number, h: number): void {
    this.composer.setSize(w, h, false);
  }

  render(dt: number): void {
    this.composer.render(dt);
  }

  dispose(): void {
    this.composer.dispose();
  }
}
