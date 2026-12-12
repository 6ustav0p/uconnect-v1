/* eslint-disable no-console */
const assert = require("assert");
const { EventEmitter } = require("events");
const { Readable, PassThrough } = require("stream");
const express = require("express");

process.env.OPENAI_AGENTS_DISABLE_TRACING = "1";

const {
  USABILITY_DIMENSIONS,
  interpretUsabilityScore,
  calculateUsabilityIndex,
  computeUsabilityMetrics,
} = require("../dist/services/usability-survey.service");
const { UsabilitySurvey } = require("../dist/models/usability-survey.model");
const { createUsabilityRouter } = require("../dist/api/usability.routes");

function invokeExpress(app, method, url, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? JSON.stringify(body) : "";
    const req = new Readable({
      read() {
        if (payload) {
          this.push(Buffer.from(payload, "utf8"));
        }
        this.push(null);
      },
    });
    req.url = url;
    req.method = method;
    req.headers = {
      accept: "application/json",
      ...(payload
        ? {
            "content-type": "application/json",
            "content-length": String(Buffer.byteLength(payload)),
          }
        : {}),
      ...Object.fromEntries(
        Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]),
      ),
    };
    const mockSocket = new PassThrough();
    mockSocket.remoteAddress = "127.0.0.1";
    mockSocket.encrypted = false;
    req.connection = mockSocket;
    req.socket = mockSocket;
    req.ip = "127.0.0.1";

    const res = new EventEmitter();
    res.statusCode = 200;
    res.headers = {};
    res.locals = {};
    const chunks = [];

    res.setHeader = (name, value) => {
      res.headers[name.toLowerCase()] = value;
    };
    res.getHeader = (name) => res.headers[name.toLowerCase()];
    res.removeHeader = (name) => {
      delete res.headers[name.toLowerCase()];
    };
    res.writeHead = (statusCode, hdrs = {}) => {
      res.statusCode = statusCode;
      for (const [k, v] of Object.entries(hdrs)) {
        res.setHeader(k, v);
      }
      return res;
    };
    res.write = (chunk) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      return true;
    };
    res.end = (chunk) => {
      if (chunk) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      }
      const raw = Buffer.concat(chunks).toString("utf8");
      let parsed = null;
      try {
        parsed = raw ? JSON.parse(raw) : null;
      } catch {
        parsed = raw;
      }
      res.writableEnded = true;
      res.emit("finish");
      resolve({ status: res.statusCode, headers: res.headers, body: parsed });
    };

    app.handle(req, res, (err) => {
      if (err) reject(err);
      else resolve({ status: 404, headers: res.headers, body: null });
    });
  });
}

function testPureMetrics() {
  console.log("1. Probando funciones puras de métricas ISO/IEC 25010...");

  assert.strictEqual(USABILITY_DIMENSIONS.length, 5);

  // Fórmula: ((media - 1) / 4) * 100
  assert.strictEqual(calculateUsabilityIndex(1), 0);
  assert.strictEqual(calculateUsabilityIndex(3), 50);
  assert.strictEqual(calculateUsabilityIndex(4.2), 80);
  assert.strictEqual(calculateUsabilityIndex(5), 100);
  assert.strictEqual(calculateUsabilityIndex(0), 0);

  // Rangos de interpretación
  assert.strictEqual(interpretUsabilityScore(null), "Sin datos");
  assert.strictEqual(interpretUsabilityScore(0), "Sin datos");
  assert.strictEqual(interpretUsabilityScore(1.0), "Muy baja");
  assert.strictEqual(interpretUsabilityScore(1.8), "Muy baja");
  assert.strictEqual(interpretUsabilityScore(1.81), "Baja");
  assert.strictEqual(interpretUsabilityScore(2.6), "Baja");
  assert.strictEqual(interpretUsabilityScore(2.61), "Media");
  assert.strictEqual(interpretUsabilityScore(3.4), "Media");
  assert.strictEqual(interpretUsabilityScore(3.41), "Alta");
  assert.strictEqual(interpretUsabilityScore(4.2), "Alta");
  assert.strictEqual(interpretUsabilityScore(4.21), "Muy alta");
  assert.strictEqual(interpretUsabilityScore(5.0), "Muy alta");

  // Reporte vacío
  const emptyReport = computeUsabilityMetrics([]);
  assert.strictEqual(emptyReport.summary.totalResponses, 0);
  assert.strictEqual(emptyReport.summary.overallAverage, 0);
  assert.strictEqual(emptyReport.summary.standardDeviation, 0);
  assert.strictEqual(emptyReport.summary.usabilityIndexPercent, 0);
  assert.strictEqual(emptyReport.summary.interpretation, "Sin datos");

  // Reporte con 2 respuestas conocidas:
  // Respuesta 1: [5, 5, 4, 4, 5] => avg 4.6
  // Respuesta 2: [3, 4, 3, 2, 4] => avg 3.2
  // Media general = (4.6 + 3.2) / 2 = 3.90
  // SD muestral = sqrt(((4.6-3.9)^2 + (3.2-3.9)^2) / 1) = sqrt(0.98) = 0.99
  // Índice = ((3.90 - 1) / 4) * 100 = 72.5%
  const report = computeUsabilityMetrics([
    {
      id: "r1",
      session_id: "sess-1",
      user_profile: "Aspirante",
      campus: "Montería",
      q1_suitability: 5,
      q2_learnability: 5,
      q3_operability: 4,
      q4_error_protection: 4,
      q5_interface_accessibility: 5,
      comments: "Excelente atención, muy rápido.",
      created_at: new Date("2026-12-10T15:00:00.000Z"),
    },
    {
      id: "r2",
      session_id: "sess-2",
      user_profile: "Estudiante activo",
      campus: "Lorica",
      q1_suitability: 3,
      q2_learnability: 4,
      q3_operability: 3,
      q4_error_protection: 2,
      q5_interface_accessibility: 4,
      comments: "Podría mejorar en consultas ambiguas.",
      created_at: new Date("2026-12-11T10:00:00.000Z"),
    },
  ]);

  assert.strictEqual(report.summary.totalResponses, 2);
  assert.strictEqual(report.summary.overallAverage, 3.9);
  assert.strictEqual(report.summary.standardDeviation, 0.99);
  assert.strictEqual(report.summary.usabilityIndexPercent, 72.5);
  assert.strictEqual(report.summary.interpretation, "Alta");

  const q1 = report.dimensions.find((d) => d.key === "q1_suitability");
  assert.strictEqual(q1.average, 4);
  assert.strictEqual(q1.interpretation, "Alta");
  assert.deepStrictEqual(q1.distribution, {
    "1": 0,
    "2": 0,
    "3": 1,
    "4": 0,
    "5": 1,
  });

  const q4 = report.dimensions.find((d) => d.key === "q4_error_protection");
  assert.strictEqual(q4.average, 3);
  assert.strictEqual(q4.interpretation, "Media");
  assert.deepStrictEqual(q4.distribution, {
    "1": 0,
    "2": 1,
    "3": 0,
    "4": 1,
    "5": 0,
  });

  console.log("   OK: cálculos de promedio, desviación estándar, índice y frecuencias verificados.");
}

async function testHttpEndpoints() {
  console.log("2. Probando endpoints HTTP (/api/usability/survey y /api/usability/metrics)...");

  const store = [];
  const originalCreate = UsabilitySurvey.create;
  const originalFind = UsabilitySurvey.find;

  UsabilitySurvey.create = async (doc) => {
    const saved = { ...doc };
    store.push(saved);
    return saved;
  };

  UsabilitySurvey.find = (query = {}) => {
    const filtered = store.filter((item) => {
      if (query.user_profile && item.user_profile !== query.user_profile) {
        return false;
      }
      if (query.campus && item.campus !== query.campus) {
        return false;
      }
      if (query.created_at) {
        const ts = new Date(item.created_at).getTime();
        if (query.created_at.$gte && ts < query.created_at.$gte.getTime()) {
          return false;
        }
        if (query.created_at.$lte && ts > query.created_at.$lte.getTime()) {
          return false;
        }
      }
      return true;
    });

    const sorted = [...filtered].sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
    );

    return {
      sort: () => ({
        lean: async () => sorted,
      }),
    };
  };

  const prevAuthMode = process.env.ADMIN_AUTH_MODE;

  try {
    // Caso A: verificar que GET /metrics requiere auth cuando ADMIN_AUTH_MODE=firebase
    process.env.ADMIN_AUTH_MODE = "firebase";
    const authApp = express();
    authApp.use(express.json());
    authApp.use("/api/usability", createUsabilityRouter());

    const unauthRes = await invokeExpress(
      authApp,
      "GET",
      "/api/usability/metrics",
    );
    assert.strictEqual(
      unauthRes.status,
      401,
      `Expected 401 without admin token, got ${unauthRes.status}`,
    );
    console.log("   OK: GET /api/usability/metrics protegido devuelve 401 sin token.");

    // Caso B: probar POST (válidos e inválidos) y GET con filtros usando ADMIN_AUTH_MODE=none
    process.env.ADMIN_AUTH_MODE = "none";
    const app = express();
    app.use(express.json());
    app.use("/api/usability", createUsabilityRouter());

    // Payload válido 1
    const valid1 = await invokeExpress(app, "POST", "/api/usability/survey", {
      session_id: "chat-session-abc",
      user_profile: "Aspirante",
      campus: "Montería",
      q1_suitability: 5,
      q2_learnability: 5,
      q3_operability: 5,
      q4_error_protection: 4,
      q5_interface_accessibility: 5,
      comments: 'Muy útil, respondió todo sobre "Ingeniería de Sistemas".',
    });
    assert.strictEqual(valid1.status, 201);
    assert.strictEqual(valid1.body.success, true);
    assert.strictEqual(valid1.body.data.average_score, 4.8);
    assert.ok(valid1.body.data.id);

    // Payload válido 2 (sin sede y sin comentario)
    const valid2 = await invokeExpress(app, "POST", "/api/usability/survey", {
      user_profile: "Egresado",
      campus: "",
      q1_suitability: 4,
      q2_learnability: 4,
      q3_operability: 3,
      q4_error_protection: 3,
      q5_interface_accessibility: 4,
      comments: "   ",
    });
    assert.strictEqual(valid2.status, 201);
    assert.strictEqual(valid2.body.data.campus, null);
    assert.strictEqual(valid2.body.data.comments, null);
    assert.strictEqual(valid2.body.data.average_score, 3.6);

    // Ajustar fecha del registro 2 para probar filtro por rango de fechas
    store[1].created_at = new Date("2026-11-01T12:00:00.000Z");

    // Payloads inválidos
    const invalidCases = [
      {
        label: "score 0",
        payload: {
          user_profile: "Aspirante",
          q1_suitability: 0,
          q2_learnability: 4,
          q3_operability: 4,
          q4_error_protection: 4,
          q5_interface_accessibility: 4,
        },
      },
      {
        label: "score 6",
        payload: {
          user_profile: "Aspirante",
          q1_suitability: 4,
          q2_learnability: 6,
          q3_operability: 4,
          q4_error_protection: 4,
          q5_interface_accessibility: 4,
        },
      },
      {
        label: "score decimal",
        payload: {
          user_profile: "Aspirante",
          q1_suitability: 4,
          q2_learnability: 4,
          q3_operability: 3.5,
          q4_error_protection: 4,
          q5_interface_accessibility: 4,
        },
      },
      {
        label: "perfil inválido",
        payload: {
          user_profile: "Invitado",
          q1_suitability: 4,
          q2_learnability: 4,
          q3_operability: 4,
          q4_error_protection: 4,
          q5_interface_accessibility: 4,
        },
      },
      {
        label: "comentario > 500 caracteres",
        payload: {
          user_profile: "Aspirante",
          q1_suitability: 4,
          q2_learnability: 4,
          q3_operability: 4,
          q4_error_protection: 4,
          q5_interface_accessibility: 4,
          comments: "a".repeat(501),
        },
      },
    ];

    for (const c of invalidCases) {
      const res = await invokeExpress(app, "POST", "/api/usability/survey", c.payload);
      assert.strictEqual(
        res.status,
        400,
        `Expected 400 for ${c.label}, got ${res.status}`,
      );
      assert.strictEqual(res.body.code, "VALIDATION_ERROR");
    }

    // GET /metrics sin filtros
    const allMetrics = await invokeExpress(app, "GET", "/api/usability/metrics");
    assert.strictEqual(allMetrics.status, 200);
    assert.strictEqual(allMetrics.body.summary.totalResponses, 2);
    assert.strictEqual(allMetrics.body.summary.overallAverage, 4.2);
    assert.strictEqual(allMetrics.body.summary.usabilityIndexPercent, 80);
    assert.strictEqual(allMetrics.body.summary.interpretation, "Alta");
    assert.strictEqual(allMetrics.body.responses.length, 2);

    // GET /metrics con filtro por perfil y sede
    const filteredProfile = await invokeExpress(
      app,
      "GET",
      `/api/usability/metrics?user_profile=Aspirante&campus=${encodeURIComponent("Montería")}`,
    );
    assert.strictEqual(filteredProfile.status, 200);
    assert.strictEqual(filteredProfile.body.summary.totalResponses, 1);
    assert.strictEqual(filteredProfile.body.summary.overallAverage, 4.8);
    assert.strictEqual(filteredProfile.body.summary.usabilityIndexPercent, 95);
    assert.strictEqual(filteredProfile.body.summary.interpretation, "Muy alta");

    // GET /metrics con filtro de fecha (solo noviembre 2026)
    const filteredDates = await invokeExpress(
      app,
      "GET",
      "/api/usability/metrics?from=2026-11-01&to=2026-11-01",
    );
    assert.strictEqual(filteredDates.status, 200);
    assert.strictEqual(filteredDates.body.summary.totalResponses, 1);
    assert.strictEqual(filteredDates.body.responses[0].user_profile, "Egresado");

    console.log("   OK: POST /survey (válidos e inválidos) y GET /metrics (con filtros) verificados.");
  } finally {
    UsabilitySurvey.create = originalCreate;
    UsabilitySurvey.find = originalFind;
    if (prevAuthMode === undefined) {
      delete process.env.ADMIN_AUTH_MODE;
    } else {
      process.env.ADMIN_AUTH_MODE = prevAuthMode;
    }
  }
}

async function main() {
  testPureMetrics();
  await testHttpEndpoints();
  console.log("TODAS LAS PRUEBAS DEL MÓDULO DE USABILIDAD PASARON CORRECTAMENTE.");
}

main().catch((err) => {
  console.error("Error en pruebas de usabilidad:", err);
  process.exit(1);
});
