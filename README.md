# CareQueue — Appointment Registration & Notification System

A real-time clinic Appointment Registration & Patient Call Display application built with **Node.js**, **vanilla HTML/CSS/JavaScript**, and **KeshavSoft** libraries.

---

## Features

### A. Registration / Doctor Interface (`/`)
- Register a patient using **Patient Name** and **Mobile Number**.
- Automatically generates sequential appointment numbers (`APT-001`, `APT-002`, ...).
- Persists all records to a local JSON file (`data/appointments.json`) using `@keshavsoft/kschema` schema validation and primary-key management.
- Displays live summary KPIs (`Total Registered`, `Waiting`, `Called`, `Completed`), status filters, and search.
- Allows calling any appointment with a **Call / Re-Call** button, quick **Call Next Waiting**, changing status (`Waiting`, `Called`, `Completed`), or deleting records.
- Shows connected WebSocket Display Screen count in real time.

### B. Waiting Room Display Interface (`/display`)
- Shows the **Currently Called** appointment number (`APT-xxx`) and patient name in an oversized, high-contrast layout.
- Updates instantaneously over **WebSocket (`/ws`)** whenever the doctor calls or updates an appointment.
- Displays the **Latest Appointment Status**, **Up Next (Waiting Queue)**, and **Recent Activity**.
- **Bonus Features Implemented:**
  - **WebSocket-based real-time updates** via a standard Node.js RFC 6455 WebSocket server (`src/ws/wsHub.js`).
  - **Audio chime & optional voice announcements** (`public/js/audio.js`) using the browser Web Audio API and Web Speech API (`speechSynthesis`).
  - **Multiple display screens** supported simultaneously (e.g. `/display?screen=Main+Lobby`, `/display?screen=Floor+2`).
  - **Browser refresh recovery**: refreshing `/display` or `/` re-hydrates the currently called appointment and latest status directly from persisted JSON state via `/api/appointments` and initial WebSocket sync.

---

## KeshavSoft Repositories, Libraries & Packages Used

| Package / Repository | Version | Role in This Project | Source |
|---|---|---|---|
| **`@keshavsoft/kschema`** | `^1.18.1` | Schema-driven flat JSON CRUD persistence (`loadConfig`, `table`, `query.findAll`, `query.findByPk`, `query.filterByColumns`, `mutate.insertWithChecks`, `mutate.updateWithChecks`, `mutate.deleteWithChecks`) | [github.com/keshavsoft/kschema](https://github.com/keshavsoft/kschema) · [npm](https://www.npmjs.com/package/@keshavsoft/kschema) |
| **`@keshavsoft/json-to-tag`** | `^1.13.1` | Declarative JSON-to-DOM compiler (`buildSpecElement`) used on both Doctor and Display frontends via native ES Module import maps | [github.com/keshavsoft/json-to-tag](https://github.com/keshavsoft/json-to-tag) · [npm](https://www.npmjs.com/package/@keshavsoft/json-to-tag) |
| **`json-traversal`** *(transitive KeshavSoft dependency of `json-to-tag`)* | `^1.20.1` | Traverses nested JSON UI specs during DOM compilation | [github.com/keshavsoft/json-traversal](https://github.com/keshavsoft/json-traversal) |
| **`json-to-tag-validate`** & **`spec-repo`** *(installed with `json-to-tag`)* | `^1.4.2` / `^1.19.2` | Tag catalog and spec validation packages in the KeshavSoft `json-to-tag` ecosystem | [github.com/keshavsoft/spec-repo](https://github.com/keshavsoft/spec-repo) |

> **No competing third-party frameworks were added.** Routing, static file serving, HTTP APIs, RFC 6455 WebSockets, and testing all use built-in **Node.js** modules (`node:http`, `node:crypto`, `node:fs`, `node:path`, `node:test`) and standard browser APIs (`WebSocket`, `fetch`, Web Audio API, Web Speech API).

---

## Installation & Execution

### Prerequisites
- **Node.js** v20+ (tested on Node.js v24.12.0)
- **npm**

### 1. Install Dependencies
```bash
npm install
```

### 2. Start the Application
```bash
npm start
```
The server starts on `http://localhost:3000` (configurable via `PORT` environment variable):
- **Doctor / Registration Console:** `http://localhost:3000/`
- **Waiting Room Display Interface:** `http://localhost:3000/display` (or `http://localhost:3000/display?screen=Lobby-1` for named multi-screen displays)

### 3. Run Automated Tests
```bash
npm test
```

---

## Application Architecture

```text
appointment-notifier/
├── server.js                      # Node.js HTTP server, REST API, static/importmap serving & WS upgrade
├── schemas/
│   └── appointments.json          # @keshavsoft/kschema table schema (pk, fields, enum, pattern, lengths)
├── data/
│   └── appointments.json          # Flat JSON file managed by @keshavsoft/kschema
├── src/
│   ├── services/
│   │   └── appointmentService.js  # Business logic wrapping @keshavsoft/kschema CRUD & snapshot recovery
│   └── ws/
│       └── wsHub.js               # RFC 6455 WebSocket server & multi-screen broadcast hub
├── public/
│   ├── index.html                 # Registration / Doctor Interface
│   ├── display.html               # Waiting Room Display Interface
│   ├── css/styles.css             # Responsive styling for Doctor Console & Display Kiosk
│   └── js/
│       ├── doctor.js              # Doctor UI rendered via @keshavsoft/json-to-tag + WS client
│       ├── display.js             # Display UI rendered via @keshavsoft/json-to-tag + WS client
│       └── audio.js               # Web Audio chime + SpeechSynthesis announcement helpers
├── tests/
│   └── appointmentService.test.js # Unit & HTTP/WebSocket integration tests (node --test)
└── screenshots/
    ├── doctor-interface.png
    └── display-interface.png
```

### Data & Real-Time Flow
1. **Persistence (`@keshavsoft/kschema`)**: `appointmentService.js` loads `schemas/appointments.json` and stores rows in `data/appointments.json`. Mutations (`insertWithChecks`, `updateWithChecks`, `deleteWithChecks`) enforce required fields, regex mobile validation, length constraints, and `Waiting | Called | Completed` enum validation.
2. **REST API (`server.js`)**:
   - `GET /api/appointments` — returns full snapshot (`appointments`, `currentCalled`, `latestAppointment`, `nextWaiting`, `counts`).
   - `POST /api/appointments` — registers a patient and generates `APT-xxx`.
   - `POST /api/appointments/:pk/call` & `POST /api/appointments/call-next` — sets status to `Called` with timestamp.
   - `PATCH /api/appointments/:pk/status` — transitions status (`Waiting`, `Called`, `Completed`).
   - `DELETE /api/appointments/:pk` — removes an appointment.
3. **Real-Time Broadcast (`wsHub.js`)**: Every state mutation broadcasts a full snapshot over `/ws` to all connected Doctor Consoles and Display Screens. Newly connected or refreshed clients immediately receive a `sync` snapshot.
4. **Declarative Frontend (`@keshavsoft/json-to-tag`)**: Both `doctor.js` and `display.js` declare UI structures as plain JSON specs and compile them to native DOM elements using `buildSpecElement`.

---

## Screenshots

### A. Registration / Doctor Interface
![Doctor & Registration Console](screenshots/doctor-interface.png)

### B. Waiting Room Display Interface
![Waiting Room Display Interface](screenshots/display-interface.png)
