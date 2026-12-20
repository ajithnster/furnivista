import * as THREE from 'three';

/** Light fittings (ceiling lights, pendants, lamps) each bring a real point or spot light, and the catalogue gives
 *  some of them shadows. Every shadow needs its own GPU texture, so a plan with many fittings ran past the GPU's
 *  texture units (16 on many laptops, 32 here) and three.js could no longer draw walls, floors or the ground.
 *  Keep shadows on the first `maxShadows` fittings and switch on at most `maxLights` of them; the fittings
 *  themselves always show. The sun, sky and fill lights (directional, hemisphere, ambient) are not touched. */
export function budgetFittingLights(root: THREE.Object3D, maxShadows = 3, maxLights = 16): { lights: number; shadows: number } {
  let lights = 0, shadows = 0;
  root.traverse((object) => {
    if (!(object instanceof THREE.PointLight || object instanceof THREE.SpotLight)) return;
    // Remember what the fitting asked for, so a later pass (more or fewer fittings) can give shadows back.
    if (object.userData.wantsShadow === undefined) object.userData.wantsShadow = object.castShadow;
    if (object.userData.wantsVisible === undefined) object.userData.wantsVisible = object.visible;
    const on = object.userData.wantsVisible && lights < maxLights;
    object.visible = on;
    if (on) lights++;
    const shadow = on && object.userData.wantsShadow && shadows < maxShadows;
    object.castShadow = shadow;
    if (shadow) shadows++;
  });
  return { lights, shadows };
}
