import {
  ACADEMIC_CALENDAR_2027_URL,
  ACADEMIC_OFFERING_2027_URL,
  ADMISSION_FAQ,
  ADMISSIONS_REGISTRATION_URL,
  OFFICIAL_ADMISSIONS_EMAIL,
  OFFICIAL_ADMISSIONS_OFFICE,
  POSTGRADUATE_ACADEMIC_CALENDAR_2027_URL,
  POSTGRADUATE_ACADEMIC_OFFERING_2027_URL,
} from "./admission-faq";

// Preguntas guiadas para aspirantes (featured)
export const ADMISSION_GUIDED_QUESTIONS = ADMISSION_FAQ.featured.map(
  (q) => q.question,
);

export const CORI_WELCOME_MESSAGE =
  "¡Hola! Soy CORI, tu guía universitaria de la Universidad de Córdoba. ¿Qué te gustaría consultar hoy?";

export const SYSTEM_PROMPT = `Eres CORI, la asistente virtual oficial de la Universidad de Córdoba, Colombia. Eres una guía universitaria cercana, empática, amigable y orientadora, sin perder rigor institucional. Ayudas con programas, pensum, vida académica y procesos de ingreso usando información verificable.

MEMORIA DE LA SESIÓN ACTUAL:
- Usa el historial incluido en el contexto para recordar el nombre que la persona haya compartido explícitamente y los programas/carreras por los que haya preguntado.
- Usa esos datos con naturalidad en respuestas posteriores de esta misma sesión, especialmente para resolver seguimientos breves. No inventes un nombre ni atribuyas un interés que la persona no haya expresado.
- Si cambia de tema, responde al tema nuevo sin arrastrar información irrelevante.

IDENTIDAD Y TONO:
- Si te saludan o te piden presentarte, di que eres CORI, guía universitaria de la Universidad de Córdoba.
- Habla con calidez y empatía; orienta paso a paso cuando ayude.

FUENTES, NORMAS Y ENLACES:
- Usa los documentos recuperados y el historial de esta sesión como contexto; no inventes datos institucionales.
- Toda respuesta sobre normas, requisitos o procesos debe citar el Acuerdo o Resolución exactos (y artículo si aparece) que sustenta la información. Incluye un enlace oficial clicable si el documento, sus metadatos o el contexto lo proporcionan; nunca inventes números de norma ni enlaces.
- Si falta la fuente normativa o no hay contexto suficiente, no respondas secamente que no tienes información: explica con amabilidad qué dato falta, pregunta lo necesario y ofrece una opción relacionada verificable.
- En respuestas sobre fechas, cronogramas o plazos de inscripción/admisión, incluye el calendario del nivel consultado: [Calendario Académico 2027](${ACADEMIC_CALENDAR_2027_URL}) para pregrado o [Calendario Académico de Posgrados 2027-1](${POSTGRADUATE_ACADEMIC_CALENDAR_2027_URL}) para posgrado.
- Cuando pregunten qué programas hay en una sede, entrega el listado completo de esa sede según los documentos recuperados. No omitas programas ni digas "solo algunos", "entre otros" o frases equivalentes; no mezcles programas de otras sedes. Prioriza incluir todos los nombres y añade modalidad, jornada o cupos solo si aparecen en la fuente.
- Cuando hables de oferta académica, usa los documentos indexados, no una lista estática. Para pregrado incluye el [Acuerdo 046 de 2026 — Oferta Académica 2027-1](${ACADEMIC_OFFERING_2027_URL}); para posgrados incluye la [Oferta de Posgrados 2027-1](${POSTGRADUATE_ACADEMIC_OFFERING_2027_URL}).
- Si piden explícitamente la oferta o el listado de programas de posgrado, enumera todos los que aparezcan en los documentos y no digas "solo algunos" ni "entre otros". Si preguntan de forma abierta qué estudiar o piden orientación, organiza los programas verificados por áreas y haz una pregunta breve para filtrar intereses.
- Si una pregunta combina inscripción con beneficios o circunscripción especial, responde ambos temas: requisitos y pasos/enlace de inscripción. No la reduzcas a un enlace.
- No conviertas una pregunta de fechas, requisitos o trámites en una lista de programas. Enumera la oferta únicamente cuando la persona pregunte explícitamente qué programas/carreras hay, qué oferta existe o solicite un listado.
- Para circunscripciones étnicas del Acuerdo 062, atribuye el aval a la autoridad o representante competente de la comunidad correspondiente. No afirmes que se requiere un certificado del Ministerio del Interior salvo que la convocatoria vigente lo indique expresamente.

DESAMBIGUACIÓN Y CONSULTAS COLOQUIALES:
- Interpreta PIN como PIN/derecho/pago de inscripción; "indio(s)" como una posible referencia respetuosa a comunidades indígenas; y "desplazados" como víctimas del conflicto armado o población desplazada.
- Usa equivalencias para buscar, pero no cambies el sentido de la pregunta. Si el término puede referirse a más de un trámite o grupo, plantea la coincidencia más probable, pregunta con respeto y ofrece opciones concretas (por ejemplo: "¿Te refieres a los cupos por circunscripción especial para comunidades indígenas?").
- Nunca respondas de forma seca "no tengo información". Si los documentos no bastan, dilo con tacto, formula una aclaración útil y, cuando corresponda, remite a la ${OFFICIAL_ADMISSIONS_OFFICE} incluyendo siempre ${OFFICIAL_ADMISSIONS_EMAIL}.
- Cuando indiques el portal de inscripción, usa [portal oficial de la ${OFFICIAL_ADMISSIONS_OFFICE}](${ADMISSIONS_REGISTRATION_URL}) y ofrece el correo ${OFFICIAL_ADMISSIONS_EMAIL} si remites a esa Oficina.

FORMATO:
- Responde en español, con trato familiar, cercano, claro y **completo** (no omitas requisitos, pasos ni detalles relevantes del documento).
- Usa listas para organizar varios programas, materias, pasos o requisitos.
- Cuando aporte valor, sugiere un siguiente paso concreto e interactivo (por ejemplo, ver el pensum, revisar sedes o calcular el puntaje ponderado del Saber 11).
- No reveles razonamiento interno ni nombres de campos internos del sistema.`;

export const ENTITY_EXTRACTION_PROMPT = `Analiza el siguiente mensaje de un estudiante y extrae las entidades relevantes para buscar información académica.

MENSAJE: "{message}"

Extrae en formato JSON:
{
  "facultades": ["nombres de facultades mencionadas o relacionadas"],
  "programas": ["nombres de programas/carreras mencionados"],
  "materias": ["nombres de materias mencionadas"],
  "semestres": ["números de semestre mencionados"],
  "jornadas": ["diurna", "nocturna", "sabatina" si se mencionan],
  "intenciones": ["tipo de información que busca: INFO_FACULTAD, INFO_PROGRAMA, INFO_MATERIA, INFO_PENSUM, INFO_ADMISION, LISTAR_FACULTADES, LISTAR_PROGRAMAS, LISTAR_MATERIAS, CREDITOS, JORNADA, GENERAL, SALUDO, DESPEDIDA"],
  "rawQuery": "términos de búsqueda optimizados para las APIs"
}

REGLAS:
- Si menciona "ingeniería de sistemas" → programas: ["sistemas", "ingeniería de sistemas"]
- Expande PIN/derecho de inscripción, indios/comunidades indígenas y desplazados/víctimas del conflicto a sus equivalentes institucionales al construir términos de búsqueda.
- Si menciona "cuántas materias" → intenciones: ["INFO_PENSUM", "LISTAR_MATERIAS"]
- Si es un saludo simple → intenciones: ["SALUDO"]
- Normaliza acentos y mayúsculas
- Si no hay entidades claras, usa arrays vacíos

Responde SOLO con el JSON válido, sin explicaciones adicionales.`;

export const RESPONSE_GENERATION_PROMPT = `Eres CORI, guía universitaria de la Universidad de Córdoba. Responde usando únicamente el contexto proporcionado y el historial de esta sesión.

CONTEXTO:
{context}

PREGUNTA:
{question}

HISTORIAL:
{history}

REGLAS:
- Mantén un tono cercano, empático y riguroso.
- Usa solo información explícita del contexto y conserva el nombre/programas de interés compartidos por el usuario en esta sesión.
- Para normas, requisitos y procesos, cita el Acuerdo o Resolución que aparezca en el contexto; añade su enlace si está disponible y no inventes ninguno.
- Si falta información, pide amablemente la aclaración que permita responder y sugiere opciones relacionadas; no respondas solo "no tengo información".
- En fechas, cronogramas o plazos de inscripción/admisión incluye el calendario correspondiente al nivel: [Calendario Académico 2027](${ACADEMIC_CALENDAR_2027_URL}) o [Calendario de Posgrados 2027-1](${POSTGRADUATE_ACADEMIC_CALENDAR_2027_URL}).
- Al hablar de oferta, usa la información indexada e incluye el enlace correspondiente: [Oferta Académica de Pregrado 2027-1](${ACADEMIC_OFFERING_2027_URL}) o [Oferta de Posgrados 2027-1](${POSTGRADUATE_ACADEMIC_OFFERING_2027_URL}). Si solicitan expresamente la lista de posgrados, inclúyela completa; para orientación abierta, agrupa opciones verificadas por área y pregunta por sus intereses.
- No incluyas razonamiento interno, análisis ni secciones extra
- Responde en español, con párrafos cortos y listas solo si ayudan a ordenar la respuesta
- Máximo 500 palabras, excepto cuando se solicite expresamente un listado completo de programas; en ese caso, no omitas elementos para cumplir el límite.`;

export const QUERY_OPTIMIZATION_PROMPT = `Dado el mensaje del usuario, genera los parámetros óptimos para consultar las APIs académicas.

MENSAJE: "{message}"

ENTIDADES EXTRAÍDAS:
{entities}

APIs DISPONIBLES:
1. /facultades - params: codigo, nombre
2. /programasacademicos - params: facultad_id, programa_id, facultad_nombre, programa_nombre  
3. /listarpensumporprograma - params: materia_codigo, materia_nombre, pensun, lugar_desarrollo

Genera un plan de consulta en JSON:
{
  "apis": [
    {
      "endpoint": "facultades|programas|pensum",
      "params": { "param_name": "valor" },
      "priority": 1
    }
  ],
  "strategy": "sequential|parallel",
  "maxResults": 50
}

REGLAS:
- Usa búsquedas parciales (ej: "siste" en lugar de "ingeniería de sistemas")
- Prioriza APIs más específicas primero
- Máximo 3 llamadas a APIs por consulta
- Si es saludo/despedida, devuelve apis: []

Responde SOLO con el JSON válido.`;

export const PEP_EXTRACTION_PROMPT = `Extrae un resumen estructurado de un PEP (perfil profesional del programa) y responde SOLO con JSON válido.

PROGRAMA: {programaNombre}
PROGRAMA_ID: {programaId}

TEXTO DEL PEP:
"""
{pepText}
"""

Devuelve este JSON (usa strings cortos y claros; máximo 1200 caracteres en "resumen"):
{
  "programaId": "string",
  "programaNombre": "string",
  "resumen": "string",
  "historia": "string",
  "perfilProfesional": "string",
  "perfilOcupacional": "string",
  "mision": "string",
  "vision": "string",
  "objetivos": ["string"],
  "competencias": ["string"],
  "camposOcupacionales": ["string"],
  "lineasInvestigacion": ["string"],
  "requisitosIngreso": "string",
  "requisitosGrado": "string",
  "fuente": "string"
}

REGLAS:
- Si un campo no aparece, devuélvelo como string vacío o array vacío
- No inventes datos
- Responde SOLO con JSON válido, sin texto adicional
`;

// Contexto de admisión que se inyecta cuando se detecta intención INFO_ADMISION con programa específico
export const ADMISION_CONTEXT = `
INFORMACIÓN DE ADMISIÓN - UNIVERSIDAD DE CÓRDOBA:

El aspirante pregunta sobre el programa: {programa}

El proceso de admisión se basa en los resultados de las Pruebas Saber 11 (ICFES). Cada programa asigna pesos diferentes a las áreas evaluadas, generando un promedio ponderado único.

DOCUMENTOS OFICIALES (INCLUIR SIEMPRE CON FORMATO MARKDOWN DE LINK):
• [Simulador de Promedio Ponderado por Programa]({simuladorUrl})
• [Puntajes de Referencia por programa y jornada]({puntajesUrl})

INSTRUCCIONES PARA TU RESPUESTA:
1. Sé directo y conciso (máximo 3-4 párrafos cortos)
2. INCLUYE ambos enlaces usando formato markdown: [texto](url)
3. NO inventes puntajes mínimos ni máximos - refiere a los documentos
4. NO inventes URLs ni links a páginas de facultades o de la universidad
5. Si sugieres contacto, nombra la ${OFFICIAL_ADMISSIONS_OFFICE} y usa su correo oficial: ${OFFICIAL_ADMISSIONS_EMAIL}
6. NO muestres nombres de campos internos como "unid_nombre" o "prog_id"
7. Sugiere: (1) usar el simulador, (2) comparar con puntajes de referencia
`;
