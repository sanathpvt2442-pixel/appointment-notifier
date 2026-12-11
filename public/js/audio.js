let audioCtx = null;

function getAudioContext() {
  if (typeof window === "undefined") return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    audioCtx = new Ctx();
  }
  return audioCtx;
}

export async function unlockAudio() {
  const ctx = getAudioContext();
  if (!ctx) return false;
  if (ctx.state === "suspended") {
    try {
      await ctx.resume();
    } catch {
      return false;
    }
  }
  return ctx.state === "running";
}

/**
 * Plays a pleasant two-tone clinical chime using the browser Web Audio API.
 */
export async function playNotificationChime() {
  const ctx = getAudioContext();
  if (!ctx) return false;

  if (ctx.state === "suspended") {
    try {
      await ctx.resume();
    } catch {
      return false;
    }
  }

  const now = ctx.currentTime;
  const notes = [
    { freq: 659.25, start: 0, duration: 0.22 },     // E5
    { freq: 880.0, start: 0.18, duration: 0.42 }    // A5
  ];

  for (const note of notes) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(note.freq, now + note.start);

    gain.gain.setValueAtTime(0.001, now + note.start);
    gain.gain.exponentialRampToValueAtTime(0.22, now + note.start + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + note.start + note.duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + note.start);
    osc.stop(now + note.start + note.duration + 0.02);
  }

  return true;
}

/**
 * Announces the called appointment via Web Speech API when enabled.
 */
export function speakAnnouncement(appointment) {
  if (typeof window === "undefined" || !("speechSynthesis" in window) || !appointment) {
    return;
  }
  try {
    window.speechSynthesis.cancel();
    const spokenToken = String(appointment.appointmentNumber || "").replace(/-/g, " ");
    const utterance = new SpeechSynthesisUtterance(
      `Appointment ${spokenToken}, ${appointment.patientName}, please proceed to the consultation room.`
    );
    utterance.rate = 0.95;
    utterance.pitch = 1.0;
    window.speechSynthesis.speak(utterance);
  } catch {
    // Ignore speech synthesis errors on unsupported environments.
  }
}
