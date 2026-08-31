/** Local, bundled assets. Keeping the map in one module makes the renderer
 * independent from network URLs and gives Vite a concrete import graph. */
export const iconAssets: Readonly<Record<string, string>> = {
  "spirit-box": new URL("../../../assets/icons/caja-espectral.png", import.meta.url).href,
  "dots-projector": new URL("../../../assets/icons/dots.png", import.meta.url).href,
  "emf-level-5": new URL("../../../assets/icons/emf-5.png", import.meta.url).href,
  "ghost-writing": new URL("../../../assets/icons/escritura-fantasma.png", import.meta.url).href,
  "ghost-orbs": new URL("../../../assets/icons/orbes-espectrales.png", import.meta.url).href,
  "freezing-temperatures": new URL(
    "../../../assets/icons/temperaturas-heladas.png",
    import.meta.url,
  ).href,
  ultraviolet: new URL("../../../assets/icons/ultravioleta.png", import.meta.url).href,
  sanity: new URL("../../../assets/icons/cordura.png", import.meta.url).href,
  footsteps: new URL("../../../assets/icons/pasos.png", import.meta.url).href,
  vision: new URL("../../../assets/icons/vision.png", import.meta.url).href,
  audio: new URL("../../../assets/icons/audio.png", import.meta.url).href,
  ghost: new URL("../../../assets/icons/fantasma.png", import.meta.url).href,
};

export const footstepAudioUrl = new URL("../../../assets/audio/footstep.mp3", import.meta.url).href;
