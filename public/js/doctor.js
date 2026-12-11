import { buildSpecElement } from "@keshavsoft/json-to-tag";

const state = {
  snapshot: {
    appointments: [],
    currentCalled: null,
    latestAppointment: null,
    nextWaiting: null,
    counts: { total: 0, waiting: 0, called: 0, completed: 0 },
    clients: { displayCount: 0 }
  },
  filter: "All",
  search: ""
};

const els = {
  form: document.getElementById("register-form"),
  patientName: document.getElementById("patient-name"),
  mobileNumber: document.getElementById("mobile-number"),
  registerBtn: document.getElementById("register-btn"),
  feedback: document.getElementById("register-feedback"),
  callNextBtn: document.getElementById("call-next-btn"),
  nowServingMount: document.getElementById("now-serving-mount"),
  kpiMount: document.getElementById("kpi-mount"),
  queueTableMount: document.getElementById("queue-table-mount"),
  statusFilters: document.getElementById("status-filters"),
  searchInput: document.getElementById("search-input"),
  wsStatus: document.getElementById("ws-status"),
  wsStatusText: document.getElementById("ws-status-text"),
  displayCountPill: document.getElementById("display-count-pill")
};

function formatTime(iso) {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function badgeClass(status) {
  if (status === "Called") return "badge badge-called";
  if (status === "Completed") return "badge badge-completed";
  return "badge badge-waiting";
}

function showFeedback(message, kind = "success") {
  els.feedback.textContent = message;
  els.feedback.className = `feedback show ${kind}`;
}

async function apiRequest(url, options = {}) {
  const response = await fetch(url, {
    headers: { "Content-Type": "application/json" },
    ...options
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.error || `Request failed (${response.status})`);
  }
  return payload;
}

function renderKpis() {
  const { counts } = state.snapshot;
  const items = [
    { label: "Total Registered", value: counts.total ?? 0 },
    { label: "Waiting", value: counts.waiting ?? 0 },
    { label: "Called", value: counts.called ?? 0 },
    { label: "Completed", value: counts.completed ?? 0 }
  ];

  els.kpiMount.replaceChildren(
    ...items.map((item) =>
      buildSpecElement({
        inSpec: {
          tagName: "div",
          classList: "kpi-card",
          children: [
            { tagName: "div", classList: "kpi-label", textContent: item.label },
            { tagName: "div", classList: "kpi-value", textContent: String(item.value) }
          ]
        }
      })
    )
  );
}

function renderNowServing() {
  const { currentCalled, nextWaiting, counts } = state.snapshot;
  els.callNextBtn.disabled = !counts.waiting;

  const boxSpec = currentCalled
    ? {
        tagName: "div",
        classList: "serving-box",
        children: [
          { tagName: "div", classList: "serving-label", textContent: "Now Calling" },
          { tagName: "div", classList: "serving-token", textContent: currentCalled.appointmentNumber },
          { tagName: "div", classList: "serving-name", textContent: currentCalled.patientName },
          {
            tagName: "div",
            classList: "serving-meta",
            textContent: `Mobile: ${currentCalled.mobileNumber} · Called at ${formatTime(currentCalled.calledAt)}`
          }
        ]
      }
    : {
        tagName: "div",
        classList: "serving-box",
        children: [
          { tagName: "div", classList: "serving-label", textContent: "Standby" },
          { tagName: "div", classList: "serving-token", textContent: "—" },
          { tagName: "div", classList: "serving-name", textContent: "No appointment currently called" },
          {
            tagName: "div",
            classList: "serving-meta",
            textContent: nextWaiting
              ? `Next in queue: ${nextWaiting.appointmentNumber} (${nextWaiting.patientName})`
              : "Waiting queue is currently empty."
          }
        ]
      };

  els.nowServingMount.replaceChildren(buildSpecElement({ inSpec: boxSpec }));
}

function getFilteredAppointments() {
  const query = state.search.trim().toLowerCase();
  const rows = [...(state.snapshot.appointments || [])].sort((a, b) => Number(b.pk) - Number(a.pk));

  return rows.filter((row) => {
    if (state.filter !== "All" && row.status !== state.filter) return false;
    if (!query) return true;
    return (
      String(row.appointmentNumber).toLowerCase().includes(query) ||
      String(row.patientName).toLowerCase().includes(query) ||
      String(row.mobileNumber).toLowerCase().includes(query)
    );
  });
}

async function handleCall(pk) {
  try {
    const data = await apiRequest(`/api/appointments/${pk}/call`, { method: "POST" });
    applySnapshot(data);
    showFeedback(`Called ${data.appointment.appointmentNumber} (${data.appointment.patientName}).`, "success");
  } catch (err) {
    showFeedback(err.message, "error");
  }
}

async function handleStatusChange(pk, status) {
  try {
    const data = await apiRequest(`/api/appointments/${pk}/status`, {
      method: "PATCH",
      body: JSON.stringify({ status })
    });
    applySnapshot(data);
    showFeedback(`Updated ${data.appointment.appointmentNumber} status to ${status}.`, "success");
  } catch (err) {
    showFeedback(err.message, "error");
  }
}

async function handleDelete(pk, appointmentNumber) {
  try {
    const data = await apiRequest(`/api/appointments/${pk}`, { method: "DELETE" });
    applySnapshot(data);
    showFeedback(`Removed ${appointmentNumber}.`, "success");
  } catch (err) {
    showFeedback(err.message, "error");
  }
}

function renderQueueTable() {
  const rows = getFilteredAppointments();

  if (!rows.length) {
    els.queueTableMount.replaceChildren(
      buildSpecElement({
        inSpec: {
          tagName: "div",
          classList: "empty-state",
          textContent: "No appointments match the current filter."
        }
      })
    );
    return;
  }

  const tableSpec = {
    tagName: "table",
    classList: "queue-table",
    children: [
      {
        tagName: "thead",
        children: [
          {
            tagName: "tr",
            children: [
              { tagName: "th", textContent: "Token" },
              { tagName: "th", textContent: "Patient" },
              { tagName: "th", textContent: "Mobile" },
              { tagName: "th", textContent: "Status" },
              { tagName: "th", textContent: "Registered" },
              { tagName: "th", textContent: "Actions" }
            ]
          }
        ]
      },
      {
        tagName: "tbody",
        children: rows.map((row) => ({
          tagName: "tr",
          classList: row.status === "Called" ? "row-called" : "",
          children: [
            {
              tagName: "td",
              children: [{ tagName: "span", classList: "token-chip", textContent: row.appointmentNumber }]
            },
            { tagName: "td", textContent: row.patientName },
            { tagName: "td", textContent: row.mobileNumber },
            {
              tagName: "td",
              children: [{ tagName: "span", classList: badgeClass(row.status), textContent: row.status }]
            },
            { tagName: "td", textContent: formatTime(row.createdAt) },
            {
              tagName: "td",
              children: [
                {
                  tagName: "div",
                  classList: "action-row",
                  children: [
                    {
                      tagName: "button",
                      classList: "btn btn-info btn-sm",
                      textContent: row.status === "Called" ? "Re-Call" : "Call",
                      attributes: { type: "button" },
                      properties: { onclick: () => handleCall(row.pk) }
                    },
                    {
                      tagName: "button",
                      classList: "btn btn-success btn-sm",
                      textContent: "Complete",
                      attributes: {
                        type: "button",
                        disabled: row.status === "Completed"
                      },
                      properties: { onclick: () => handleStatusChange(row.pk, "Completed") }
                    },
                    {
                      tagName: "select",
                      classList: "select status-select",
                      attributes: { "aria-label": `Status for ${row.appointmentNumber}` },
                      properties: {
                        onchange: (e) => handleStatusChange(row.pk, e.target.value)
                      },
                      children: ["Waiting", "Called", "Completed"].map((st) => ({
                        tagName: "option",
                        textContent: st,
                        attributes: st === row.status ? { value: st, selected: true } : { value: st }
                      }))
                    },
                    {
                      tagName: "button",
                      classList: "btn btn-danger-soft btn-sm",
                      textContent: "Delete",
                      attributes: { type: "button" },
                      properties: { onclick: () => handleDelete(row.pk, row.appointmentNumber) }
                    }
                  ]
                }
              ]
            }
          ]
        }))
      }
    ]
  };

  els.queueTableMount.replaceChildren(buildSpecElement({ inSpec: tableSpec }));
}

function renderClientStats(clients) {
  if (!clients) return;
  const n = clients.displayCount ?? 0;
  els.displayCountPill.textContent = `${n} Display ${n === 1 ? "Screen" : "Screens"}`;
}

function applySnapshot(data) {
  state.snapshot = {
    ...state.snapshot,
    ...data
  };
  renderKpis();
  renderNowServing();
  renderQueueTable();
  renderClientStats(data.clients);
}

async function loadInitialSnapshot() {
  try {
    const data = await apiRequest("/api/appointments");
    applySnapshot(data);
  } catch (err) {
    showFeedback(err.message, "error");
  }
}

function connectWebSocket() {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  const wsUrl = `${protocol}//${window.location.host}/ws?role=doctor`;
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
      } else if (msg.type === "clients") {
        renderClientStats(msg.clients);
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

els.form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const patientName = els.patientName.value.trim();
  const mobileNumber = els.mobileNumber.value.trim();

  els.registerBtn.disabled = true;
  try {
    const data = await apiRequest("/api/appointments", {
      method: "POST",
      body: JSON.stringify({ patientName, mobileNumber })
    });
    applySnapshot(data);
    els.form.reset();
    els.patientName.focus();
    showFeedback(
      `Registered ${data.appointment.patientName} · Token ${data.appointment.appointmentNumber}`,
      "success"
    );
  } catch (err) {
    showFeedback(err.message, "error");
  } finally {
    els.registerBtn.disabled = false;
  }
});

els.callNextBtn.addEventListener("click", async () => {
  try {
    const data = await apiRequest("/api/appointments/call-next", { method: "POST" });
    applySnapshot(data);
    showFeedback(`Called next patient: ${data.appointment.appointmentNumber} (${data.appointment.patientName})`, "success");
  } catch (err) {
    showFeedback(err.message, "error");
  }
});

els.statusFilters.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-filter]");
  if (!btn) return;
  state.filter = btn.dataset.filter;
  for (const tab of els.statusFilters.querySelectorAll(".filter-tab")) {
    tab.classList.toggle("active", tab === btn);
  }
  renderQueueTable();
});

els.searchInput.addEventListener("input", (e) => {
  state.search = e.target.value;
  renderQueueTable();
});

loadInitialSnapshot();
connectWebSocket();
