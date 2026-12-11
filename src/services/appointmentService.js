import fs from "node:fs";
import path from "node:path";
import { kschema } from "@keshavsoft/kschema";

const TABLE_NAME = "appointments";
const VALID_STATUSES = ["Waiting", "Called", "Completed"];

export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "ValidationError";
    this.statusCode = 400;
  }
}

export class NotFoundError extends Error {
  constructor(message) {
    super(message);
    this.name = "NotFoundError";
    this.statusCode = 404;
  }
}

function getNextAppointmentNumber(rows) {
  let maxNumber = 0;

  for (const row of rows) {
    const match = String(row.appointmentNumber || "").match(/(\d+)$/);
    if (match) {
      const parsed = Number(match[1]);
      if (parsed > maxNumber) maxNumber = parsed;
    }
    const pkNum = Number(row.pk) || 0;
    if (pkNum > maxNumber) maxNumber = pkNum;
  }

  return `APT-${String(maxNumber + 1).padStart(3, "0")}`;
}

function pickMostRecentByField(rows, field) {
  if (!rows.length) return null;
  return [...rows].sort((a, b) => {
    const tA = Date.parse(a[field] || a.updatedAt || a.createdAt || "") || 0;
    const tB = Date.parse(b[field] || b.updatedAt || b.createdAt || "") || 0;
    if (tB !== tA) return tB - tA;
    return Number(b.pk) - Number(a.pk);
  })[0];
}

export function createAppointmentService({ dataPath, schemaPath }) {
  fs.mkdirSync(dataPath, { recursive: true });
  const dataFile = path.join(dataPath, `${TABLE_NAME}.json`);
  if (!fs.existsSync(dataFile)) {
    fs.writeFileSync(dataFile, "[]\n", "utf-8");
  }

  kschema.loadConfig({
    DataPath: dataPath,
    SchemaPath: schemaPath
  });

  const table = () => kschema.table(TABLE_NAME);

  function nextMonotonicIso(rows) {
    let maxMs = 0;
    for (const row of rows) {
      const t = Date.parse(row.updatedAt || row.calledAt || row.createdAt || "") || 0;
      if (t > maxMs) maxMs = t;
    }
    const nowMs = Date.now();
    return new Date(nowMs > maxMs ? nowMs : maxMs + 1).toISOString();
  }

  function listAppointments() {
    return table().query.findAll();
  }

  function getAppointmentByPk(pk) {
    const numericPk = Number(pk);
    if (!Number.isInteger(numericPk) || numericPk <= 0) {
      throw new ValidationError("Invalid appointment id.");
    }
    const record = table().query.findByPk(numericPk);
    if (!record) {
      throw new NotFoundError(`Appointment #${numericPk} not found.`);
    }
    return record;
  }

  function createAppointment({ patientName, mobileNumber }) {
    const cleanName = String(patientName ?? "").trim();
    const cleanMobile = String(mobileNumber ?? "").trim();

    if (cleanName.length < 2 || cleanName.length > 80) {
      throw new ValidationError("Patient name must be between 2 and 80 characters.");
    }

    const digitsOnly = cleanMobile.replace(/\D/g, "");
    if (digitsOnly.length < 7 || digitsOnly.length > 15) {
      throw new ValidationError("Mobile number must contain 7 to 15 digits.");
    }

    const existing = listAppointments();
    const appointmentNumber = getNextAppointmentNumber(existing);
    const now = nextMonotonicIso(existing);

    try {
      return table().mutate.insertWithChecks({
        appointmentNumber,
        patientName: cleanName,
        mobileNumber: cleanMobile,
        status: "Waiting",
        createdAt: now,
        calledAt: "",
        completedAt: "",
        updatedAt: now
      });
    } catch (err) {
      throw new ValidationError(err.message);
    }
  }

  function updateStatus(pk, status) {
    if (!VALID_STATUSES.includes(status)) {
      throw new ValidationError(`Status must be one of: ${VALID_STATUSES.join(", ")}.`);
    }

    const existing = getAppointmentByPk(pk);
    const now = nextMonotonicIso(listAppointments());

    const updatedPayload = {
      appointmentNumber: existing.appointmentNumber,
      patientName: existing.patientName,
      mobileNumber: existing.mobileNumber,
      status,
      createdAt: existing.createdAt || now,
      calledAt: status === "Called" ? now : (existing.calledAt || ""),
      completedAt: status === "Completed" ? now : (status === "Waiting" ? "" : (existing.completedAt || "")),
      updatedAt: now
    };

    try {
      return table().mutate.updateWithChecks(Number(existing.pk), updatedPayload);
    } catch (err) {
      throw new ValidationError(err.message);
    }
  }

  function callAppointment(pk) {
    return updateStatus(pk, "Called");
  }

  function callNextWaiting() {
    const waiting = table().query.filterByColumns({ status: "Waiting" });
    if (!waiting.length) {
      throw new NotFoundError("No waiting appointments in queue.");
    }
    const next = [...waiting].sort((a, b) => Number(a.pk) - Number(b.pk))[0];
    return callAppointment(next.pk);
  }

  function deleteAppointment(pk) {
    const existing = getAppointmentByPk(pk);
    return table().mutate.deleteWithChecks(Number(existing.pk));
  }

  function getSnapshot() {
    const appointments = listAppointments();
    const waitingQueue = appointments.filter((row) => row.status === "Waiting");
    const calledList = appointments.filter((row) => row.status === "Called");
    const completedList = appointments.filter((row) => row.status === "Completed");

    const currentCalled = pickMostRecentByField(calledList, "calledAt");
    const latestAppointment = pickMostRecentByField(appointments, "updatedAt");
    const nextWaiting = waitingQueue.length
      ? [...waitingQueue].sort((a, b) => Number(a.pk) - Number(b.pk))[0]
      : null;

    const recentHistory = [...appointments]
      .filter((row) => row.calledAt || row.status !== "Waiting")
      .sort((a, b) => {
        const tA = Date.parse(a.updatedAt || a.calledAt || a.createdAt || "") || 0;
        const tB = Date.parse(b.updatedAt || b.calledAt || b.createdAt || "") || 0;
        return tB - tA;
      })
      .slice(0, 6);

    return {
      appointments,
      currentCalled,
      latestAppointment,
      nextWaiting,
      recentHistory,
      counts: {
        total: appointments.length,
        waiting: waitingQueue.length,
        called: calledList.length,
        completed: completedList.length
      },
      serverTime: new Date().toISOString()
    };
  }

  return {
    listAppointments,
    getAppointmentByPk,
    createAppointment,
    updateStatus,
    callAppointment,
    callNextWaiting,
    deleteAppointment,
    getSnapshot
  };
}
