import { buildSpecElement } from "@keshavsoft/json-to-tag";
import { playNotificationChime, speakAnnouncement, unlockAudio } from "./audio.js";

const params = new URLSearchParams(window.location.search);
const screenName = params.get("screen") || "Main Lobby";

const state = {
  snapshot: {
    currentCalled: null,
    latestAppointment: null,
    appointments: [],
    recentHistory: [],
    counts: { total: 0, waiting: 0, called: 0, completed: 0 }
  },
  soundEnabled: true,
  voiceEnabled: false,
  lastAnnouncedCallStamp: null
};

const els = {
  screenLabel: document.getElementById("screen-label"),
  liveClock: document.getElementById("live-clock"),
  wsStatus: document.getElementById("ws-status"),
  wsStatusText: document.getElementById("ws-status-text"),
  audioToggleBtn: document.getElementById("audio-toggle-btn"),
  voiceToggleBtn: document.getElementById("voice-toggle-btn"),
  spotlightMount: document.getElementById("spotlight-mount"),
  latestStatusMount: document.getElementById("latest-status-mount"),
  waitingQueueMount: document.getElementById("waiting-queue-mount"),
  recentHistoryMount: document.getElementById("recent-history-mount")
};

els.screenLabel.textContent = `Screen: ${screenName}`;

function formatTime(iso) {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function updateClock() {
  els.liveClock.textContent = new Date().toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  });
}

function updateAudioButtons() {
  els.audioToggleBtn.textContent = state.soundEnabled ? "Sound Alert: On" : "Sound Alert: Off";
  els.audioToggleBtn.classList.toggle("enabled", state.soundEnabled);

  els.voiceToggleBtn.textContent = state.voiceEnabled ? "Voice: On" : "Voice: Off";
  els.voiceToggleBtn.classList.toggle("enabled", state.voiceEnabled);
}

function renderSpotlight(flash = false) {
  const { currentCalled, nextWaiting, counts } = state.snapshot;

  const cardSpec = currentCalled
    ? {
        tagName: "div",
        classList: flash ? "spotlight-card flash-call" : "spotlight-card",
        children: [
          {
            tagName: "div",
            classList: "spotlight-eyebrow",
            children: [
              { tagName: "span", classList: "now-calling-pill", textContent: "Now Calling" },
              {
                tagName: "span",
                classList: "badge badge-called",
                textContent: `Status: ${currentCalled.status}`
              }
            ]
          },
          {
            tagName: "div",
            children: [
              { tagName: "div", classList: "spotlight-token", textContent: currentCalled.appointmentNumber },
              { tagName: "p", classList: "spotlight-patient", textContent: currentCalled.patientName }
            ]
          },
          {
            tagName: "div",
            classList: "spotlight-footer",
            children: [
              { tagName: "span", textContent: `Called at ${formatTime(currentCalled.calledAt)}` },
              { tagName: "span", textContent: `Waiting in queue: ${counts?.waiting ?? 0}` }
            ]
          }
        ]
      }
    : {
        tagName: "div",
        classList: "spotlight-card",
        children: [
          {
            tagName: "div",
            classList: "spotlight-eyebrow",
            children: [
              { tagName: "span", classList: "now-calling-pill idle", textContent: "Standby" },
              { tagName: "span", classList: "badge badge-waiting", textContent: "Awaiting Next Call" }
            ]
          },
          {
            tagName: "div",
            children: [
              { tagName: "div", classList: "spotlight-token", textContent: "—" },
              { tagName: "p", classList: "spotlight-patient", textContent: "Please wait for your token" }
            ]
          },
          {
            tagName: "div",
            classList: "spotlight-footer",
            children: [
              {
                tagName: "span",
                textContent: nextWaiting
                  ? `Next up: ${nextWaiting.appointmentNumber} (${nextWaiting.patientName})`
                  : "No patients waiting"
              },
              { tagName: "span", textContent: `Total today: ${counts?.total ?? 0}` }
            ]
          }
        ]
      };

  els.spotlightMount.replaceChildren(buildSpecElement({ inSpec: cardSpec }));
}

function renderLatestStatus() {
  const latest = state.snapshot.latestAppointment;
  if (!latest) {
    els.latestStatusMount.replaceChildren(
      buildSpecElement({
        inSpec: {
          tagName: "div",
          classList: "queue-item",
          children: [{ tagName: "span", textContent: "No appointments recorded yet." }]
        }
      })
    );
    return;
  }

  const badgeCls =
    latest.status === "Called"
      ? "badge badge-called"
      : latest.status === "Completed"
      ? "badge badge-completed"
      : "badge badge-waiting";

  els.latestStatusMount.replaceChildren(
    buildSpecElement({
      inSpec: {
        tagName: "div",
        classList: "queue-item",
        children: [
          {
            tagName: "div",
            classList: "queue-item-left",
            children: [
              { tagName: "span", classList: "dark-token", textContent: latest.appointmentNumber },
              { tagName: "strong", textContent: latest.patientName }
            ]
          },
          { tagName: "span", classList: badgeCls, textContent: latest.status }
        ]
      }
    })
  );
}

function renderWaitingQueue() {
  const waiting = (state.snapshot.appointments || [])
    .filter((row) => row.status === "Waiting")
    .sort((a, b) => Number(a.pk) - Number(b.pk))
    .slice(0, 4);

  if (!waiting.length) {
    els.waitingQueueMount.replaceChildren(
      buildSpecElement({
        inSpec: {
          tagName: "div",
          classList: "queue-item",
          children: [{ tagName: "span", textContent: "No patients currently waiting." }]
        }
      })
    );
    return;
  }

  els.waitingQueueMount.replaceChildren(
    ...waiting.map((row) =>
      buildSpecElement({
        inSpec: {
          tagName: "div",
          classList: "queue-item",
          children: [
            {
              tagName: "div",
              classList: "queue-item-left",
              children: [
                { tagName: "span", classList: "dark-token", textContent: row.appointmentNumber },
                { tagName: "span", textContent: row.patientName }
              ]
            },
            { tagName: "span", classList: "badge badge-waiting", textContent: "Waiting" }
          ]
        }
      })
    )
  );
}

function renderRecentHistory() {
  const history = (state.snapshot.recentHistory || []).slice(0, 4);

  if (!history.length) {
    els.recentHistoryMount.replaceChildren(
      buildSpecElement({
        inSpec: {
          tagName: "div",
          classList: "queue-item",
          children: [{ tagName: "span", textContent: "No calls or completions yet." }]
        }
      })
    );
    return;
  }

  els.recentHistoryMount.replaceChildren(
    ...history.map((row) => {
      const badgeCls =
        row.status === "Called"
          ? "badge badge-called"
          : row.status === "Completed"
          ? "badge badge-completed"
          : "badge badge-waiting";

      return buildSpecElement({
        inSpec: {
          tagName: "div",
          classList: "queue-item",
          children: [
            {
              tagName: "div",
              classList: "queue-item-left",
              children: [
                { tagName: "span", classList: "dark-token", textContent: row.appointmentNumber },
                { tagName: "span", textContent: row.patientName }
              ]
            },
            { tagName: "span", classList: badgeCls, textContent: row.status }
          ]
        }
      });
    })
  );
}

async function maybeNotify(data) {
  const isCallEvent = data.event === "called" && data.appointment;
  if (!isCallEvent) return;

  const stamp = `${data.appointment.pk}:${data.appointment.calledAt}`;
  if (stamp === state.lastAnnouncedCallStamp) return;
  state.lastAnnouncedCallStamp = stamp;

  if (state.soundEnabled) {
    await playNotificationChime();
  }
  if (state.voiceEnabled) {
    speakAnnouncement(data.appointment);
  }
}

function applySnapshot(data) {
  const isNewCall = data.event === "called";
  state.snapshot = {
    ...state.snapshot,
    ...data
  };

  // Keep track of latest call stamp on initial sync so a browser refresh does not falsely re-chime.
  if (data.event === "sync" && data.currentCalled) {
    state.lastAnnouncedCallStamp = `${data.currentCalled.pk}:${data.currentCalled.calledAt}`;
  }

  renderSpotlight(isNewCall);
  renderLatestStatus();
  renderWaitingQueue();
  renderRecentHistory();
  maybeNotify(data);
}

async function loadInitialSnapshot() {
  try {
    const response = await fetch("/api/appointments");
    if (!response.ok) return;
    const data = await response.json();
    applySnapshot({ ...data, event: "sync" });
  } catch {
    // WebSocket will still hydrate once connected.
  }
}

function connectWebSocket() {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  const wsUrl = `${protocol}//${window.location.host}/ws?role=display&screen=${encodeURIComponent(screenName)}`;
  const socket = new WebSocket(wsUrl);

  socket.addEventListener("open", () => {
    els.wsStatus.className = "conn-pill live";
    els.wsStatusText.textContent = "Live (WebSocket)";
  });

  socket.addEventListener("message", (event) => {
    try {
      const msg = JSON.parse(event.data);
      if (msg.type === "snapshot") {
        applySnapshot(msg);
      }
    } catch {
      // Ignore malformed payloads.
    }
  });

  socket.addEventListener("close", () => {
    els.wsStatus.className = "conn-pill offline";
    els.wsStatusText.textContent = "Reconnecting...";
    setTimeout(connectWebSocket, 2000);
  });

  socket.addEventListener("error", () => {
    socket.close();
  });
}

els.audioToggleBtn.addEventListener("click", async () => {
  state.soundEnabled = !state.soundEnabled;
  if (state.soundEnabled) {
    await unlockAudio();
    await playNotificationChime();
  }
  updateAudioButtons();
});

els.voiceToggleBtn.addEventListener("click", () => {
  state.voiceEnabled = !state.voiceEnabled;
  if (state.voiceEnabled && state.snapshot.currentCalled) {
    speakAnnouncement(state.snapshot.currentCalled);
  }
  updateAudioButtons();
});

updateClock();
setInterval(updateClock, 1000);
updateAudioButtons();
loadInitialSnapshot();
connectWebSocket();
