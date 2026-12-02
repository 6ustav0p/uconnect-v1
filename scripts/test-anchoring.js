const BASE_URL = "http://localhost:3000/api";
let failures = 0;

function report(label, passed) {
  console.log(`${passed ? "✅" : "❌"} ${label}: ${passed}`);
  if (!passed) failures += 1;
}

async function postJson(path, body) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
async function newSession() {
  const r = await postJson("/chat/session", {});
  return r.data.sessionId;
}

async function runScenario(label, turns, checks) {
  console.log(`\n\n=== ${label} ===`);
  const s = await newSession();
  const responses = [];
  for (const msg of turns) {
    const r = await postJson("/gpt/chat", { sessionId: s, message: msg });
    console.log(`\nYo: ${msg}\nBot: ${r.data?.response}`);
    responses.push(r.data?.response || "");
    await sleep(2200);
  }
  checks(responses);
}

async function main() {
  await runScenario(
    "CASO 1 (de la captura): afro/palenqueras -> requisitos -> corrección",
    [
      "hay algun beneficio para comunidades afro o palenqueras?",
      "si porfavor, que requisitos piden",
      "me refiero a los beneficios de afro",
    ],
    (r) => {
      const mixedDiscapacidad = /discapacidad|movilidad reducida/i.test(r[0]);
      const reqAreDiscapacidad = /diagnóstico|concepto médico/i.test(r[1]);
      const reqAreEtnico = /aval|autoridad|representante/i.test(r[1]);
      const wrongAfroSupport = /cabildo|certificado.{0,50}Ministerio del Interior/i.test(r[1]);
      const falseNegative = /(no se menciona|no se especifica|no se establece).*exoneraci[oó]n|exoneraci[oó]n.*(no se menciona|no se especifica)/i.test(r[2]);
      const wrongAfroSupportInBenefits =
        /cabildo|certificado.{0,50}Ministerio del Interior/i.test(r[0]) ||
        /cabildo|certificado.{0,50}Ministerio del Interior/i.test(r[2]);
      const benefitsExplained = /cupo semestral/i.test(r[0]) && /exoneraci[oó]n/i.test(r[0]);
      report("Turno 1 no mezcló discapacidad", !mixedDiscapacidad);
      report("Turno 2 no dio requisitos de discapacidad", !reqAreDiscapacidad);
      report("Turno 2 menciona aval/autoridad/representante", reqAreEtnico);
      report("Requisitos afro/palenqueros no se atribuyen a Cabildo ni al Ministerio", !wrongAfroSupport);
      report("Beneficios afro/palenqueros no arrastran un Cabildo ni un certificado ministerial", !wrongAfroSupportInBenefits);
      report("Beneficios mencionan cupo semestral y exoneración", benefitsExplained);
      report("Turno 3 no niega falsamente la exoneración", !falseNegative);
    },
  );

  await runScenario(
    "CASO 2 (par de temas distinto, para probar generalidad): deportistas -> requisitos",
    [
      "que beneficios hay para los mejores bachilleres deportistas?",
      "que requisitos piden",
    ],
    (r) => {
      const mixedArtista = /artist[ae]|talento art[íi]stico/i.test(r[0]);
      const reqAreArtista = /talento art[íi]stico|80%|ochenta por ciento/i.test(r[1]);
      const reqAreDeportista = /prueba de aptitud f[íi]sica|comité de evaluaci[oó]n deportiva|85%/i.test(r[1]);
      const wrongAgreementLink = /\[.{0,30}acuerdo.{0,10}062[^\]]*\]\(https:\/\/unicordoba\.edu\.co\/admisiones-y-registro\/\)/i.test(r[0]);
      const wrongAgreementRepositoryLink = /\[.{0,40}(?:ficha|repositorio).{0,40}acuerdo.{0,10}062[^\]]*\]\(https:\/\/repositorio\.unicordoba\.edu\.co\/bitstreams\/[^)]+\/download\)/i.test(r[0]);
      report("Turno 1 no mezcló artistas", !mixedArtista);
      report("Turno 2 no dio requisitos de artista", !reqAreArtista);
      report("Turno 2 dio requisitos de deportista", reqAreDeportista);
      report("El Acuerdo 062 no apunta al portal de Admisiones", !wrongAgreementLink);
      report("La ficha del Acuerdo 062 apunta al repositorio, no al PDF de descarga", !wrongAgreementRepositoryLink);
    },
  );

  if (failures > 0) {
    process.exitCode = 1;
  }
}

main().catch((e) => {
  console.error("ERROR", e);
  process.exit(1);
});
