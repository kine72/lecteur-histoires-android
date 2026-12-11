// Fiche « en cours de lecture » d'Android : titre et image sur l'écran verrouillé,
// et bouton pause d'un casque Bluetooth.
export function initMediaSession(audio, getInfo) {
  if (!("mediaSession" in navigator)) return;
  const session = navigator.mediaSession;
  audio.addEventListener("play", () => {
    const { title, album, artwork } = getInfo();
    try {
      session.metadata = new MediaMetadata({ title: title || "Histoire", album: album || "", artwork: artwork ? [{ src: artwork }] : [] });
    } catch (_) {}
    session.playbackState = "playing";
  });
  audio.addEventListener("pause", () => { session.playbackState = "paused"; });
  const handlers = {
    play: () => audio.play().catch(() => {}),
    pause: () => audio.pause(),
    stop: () => audio.pause()
  };
  for (const [action, handler] of Object.entries(handlers)) {
    try { session.setActionHandler(action, handler); } catch (_) {}
  }
}
