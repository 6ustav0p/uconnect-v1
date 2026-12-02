export type AdmissionPeriod =
  | "2014-II_EN_ADELANTE"
  | "2006-I_A_2014-I";

export type AdmissionArea =
  | "lectura_critica"
  | "ciencias_naturales"
  | "sociales_y_ciudadanas"
  | "matematicas"
  | "ingles"
  | "quimica"
  | "fisica"
  | "biologia"
  | "lenguaje"
  | "filosofia"
  | "ciencias_sociales";

type ModernAdmissionWeights = readonly [number, number, number, number, number];
type LegacyAdmissionWeights = readonly [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];

export interface AdmissionProgramWeights {
  name: string;
  aliases: string[];
  modern: ModernAdmissionWeights;
  legacy: LegacyAdmissionWeights;
}

export interface AdmissionReferenceScore {
  program: string;
  campus: string;
  shift: string;
  minimum: number;
  maximum: number;
}

export const MODERN_ADMISSION_AREAS: readonly AdmissionArea[] = [
  "lectura_critica",
  "ciencias_naturales",
  "sociales_y_ciudadanas",
  "matematicas",
  "ingles",
] as const;

export const LEGACY_ADMISSION_AREAS: readonly AdmissionArea[] = [
  "quimica",
  "fisica",
  "biologia",
  "lenguaje",
  "filosofia",
  "matematicas",
  "ciencias_sociales",
  "ingles",
] as const;

export const ADMISSION_PROGRAM_WEIGHTS: AdmissionProgramWeights[] = [
  {
    name: "Medicina Veterinaria y Zootecnia",
    aliases: ["Medicina Veterinaria"],
    modern: [25, 30, 15, 20, 10],
    legacy: [7.69, 7.69, 11.54, 11.54, 11.54, 19.24, 23.08, 7.68],
  },
  {
    name: "Acuicultura",
    aliases: [],
    modern: [15, 40, 15, 23, 7],
    legacy: [7.69, 7.69, 11.54, 11.54, 11.54, 19.24, 23.08, 7.68],
  },
  {
    name: "Ingeniería Agronómica",
    aliases: [],
    modern: [15, 40, 15, 20, 10],
    legacy: [13, 13, 14, 10, 5, 20, 15, 10],
  },
  {
    name: "Estadística",
    aliases: [],
    modern: [30, 0, 0, 70, 0],
    legacy: [3.33, 3.34, 3.33, 30, 5, 45, 0, 10],
  },
  {
    name: "Matemáticas",
    aliases: [],
    modern: [30, 0, 0, 70, 0],
    legacy: [3.33, 3.34, 3.33, 30, 5, 45, 0, 10],
  },
  {
    name: "Geografía",
    aliases: [],
    modern: [45, 15, 15, 20, 5],
    legacy: [7.69, 7.69, 7.7, 11.54, 11.54, 23.08, 23.08, 7.68],
  },
  {
    name: "Física",
    aliases: [],
    modern: [30, 35, 0, 35, 0],
    legacy: [16.6, 16.8, 16.6, 20, 0, 30, 0, 0],
  },
  {
    name: "Química",
    aliases: [],
    modern: [20, 50, 0, 20, 10],
    legacy: [20, 20, 20, 20, 0, 20, 0, 0],
  },
  {
    name: "Biología",
    aliases: [],
    modern: [30, 30, 15, 15, 10],
    legacy: [15, 10, 40, 7, 5, 15, 3, 5],
  },
  {
    name: "Bacteriología",
    aliases: [],
    modern: [20, 40, 20, 10, 10],
    legacy: [15, 10, 25, 15, 5, 10, 10, 10],
  },
  {
    name: "Enfermería",
    aliases: [],
    modern: [30, 35, 15, 10, 10],
    legacy: [10, 5, 30, 10, 5, 10, 20, 10],
  },
  {
    name: "Tecnología en Regencia y Farmacia",
    aliases: ["Tecnología en Regencia de Farmacia"],
    modern: [30, 25, 15, 15, 15],
    legacy: [20, 10, 25, 15, 5, 10, 5, 10],
  },
  {
    name: "Administración en Salud",
    aliases: [],
    modern: [30, 10, 30, 20, 10],
    legacy: [5, 5, 10, 20, 10, 20, 20, 10],
  },
  {
    name: "Licenciatura en Ciencias Sociales",
    aliases: [],
    modern: [20, 10, 50, 10, 10],
    legacy: [3.3, 3.3, 3.4, 10, 10, 10, 50, 10],
  },
  {
    name: "Licenciatura Educación Física, Recreación y Deporte",
    aliases: ["Licenciatura en Educación Física, Recreación y Deporte"],
    modern: [30, 25, 15, 15, 15],
    legacy: [5, 5, 15, 30, 5, 15, 10, 15],
  },
  {
    name: "Licenciatura en Literatura y Lengua Castellana",
    aliases: ["Licenciatura en Lengua Castellana"],
    modern: [60, 5, 15, 10, 10],
    legacy: [5, 5, 5, 35, 20, 5, 20, 5],
  },
  {
    name: "Licenciatura en Informática",
    aliases: [],
    modern: [30, 5, 15, 35, 15],
    legacy: [2, 25, 2, 30, 2, 22, 2, 15],
  },
  {
    name: "Licenciatura en Lengua Extranjera con Énfasis en Inglés",
    aliases: ["Licenciatura en Lenguas Extranjeras con Énfasis en Inglés"],
    modern: [25, 10, 20, 10, 35],
    legacy: [6.6, 10, 6.6, 15, 6.8, 15, 15, 25],
  },
  {
    name: "Licenciatura en Ciencias Naturales y Educación Ambiental",
    aliases: [],
    modern: [20, 35, 10, 20, 15],
    legacy: [20, 20, 20, 10, 5, 10, 5, 10],
  },
  {
    name: "Licenciatura en Educación Infantil",
    aliases: [],
    modern: [30, 10, 22, 23, 15],
    legacy: [7.69, 7.69, 7.7, 23.08, 7.68, 23.08, 11.54, 11.54],
  },
  {
    name: "Licenciatura en Educación Artística",
    aliases: [],
    modern: [40, 10, 20, 10, 20],
    legacy: [3.5, 3.5, 7, 30, 10, 6, 30, 10],
  },
  {
    name: "Ingeniería Mecánica",
    aliases: [],
    modern: [20, 15, 15, 40, 10],
    legacy: [15, 30, 0, 10, 5, 30, 5, 5],
  },
  {
    name: "Ingeniería Ambiental",
    aliases: [],
    modern: [19, 25, 10, 30, 16],
    legacy: [12, 12, 12, 14, 1, 36, 6, 7],
  },
  {
    name: "Ingeniería Industrial",
    aliases: [],
    modern: [15, 20, 10, 40, 15],
    legacy: [10, 20, 0, 10, 10, 30, 10, 10],
  },
  {
    name: "Ingeniería de Alimentos",
    aliases: [],
    modern: [17.5, 30, 5, 30, 17.5],
    legacy: [20, 15, 15, 10, 5, 20, 5, 10],
  },
  {
    name: "Ingeniería de Sistemas",
    aliases: [],
    modern: [20, 10, 15, 35, 20],
    legacy: [0, 30, 0, 10, 10, 30, 5, 15],
  },
  {
    name: "Derecho",
    aliases: [],
    modern: [45, 10, 15, 20, 10],
    legacy: [5, 5, 5, 25, 20, 20, 10, 10],
  },
  {
    name: "Administración en Finanzas y Negocios Internacionales",
    aliases: [],
    modern: [25, 2, 23, 25, 25],
    legacy: [5, 5, 5, 10, 10, 25, 10, 30],
  },
];

export const ADMISSION_REFERENCE_SCORES: AdmissionReferenceScore[] = [
  {
    program: "Ingeniería de Alimentos",
    campus: "Berástegui",
    shift: "Diurna",
    maximum: 369,
    minimum: 294,
  },
  {
    program: "Administración en Finanzas y Negocios Internacionales",
    campus: "Berástegui",
    shift: "Sábados",
    maximum: 352.1,
    minimum: 303.25,
  },
  {
    program: "Medicina Veterinaria y Zootecnia",
    campus: "Berástegui",
    shift: "Diurna",
    maximum: 414.75,
    minimum: 331.75,
  },
  {
    program: "Licenciatura en Educación Infantil",
    campus: "Lorica",
    shift: "Tarde - Noche",
    maximum: 326.45,
    minimum: 256.3,
  },
  {
    program: "Tecnología en Desarrollo de Software",
    campus: "Lorica",
    shift: "Viernes",
    maximum: 315,
    minimum: 178,
  },
  {
    program: "Ingeniería de Sistemas",
    campus: "Lorica",
    shift: "Tarde - Noche",
    maximum: 374.25,
    minimum: 310.25,
  },
  {
    program: "Acuicultura",
    campus: "Montería",
    shift: "Diurna",
    maximum: 309.85,
    minimum: 231.1,
  },
  {
    program: "Bacteriología",
    campus: "Montería",
    shift: "Diurna",
    maximum: 431,
    minimum: 356,
  },
  {
    program: "Administración en Salud",
    campus: "Montería",
    shift: "Sábados",
    maximum: 335,
    minimum: 300,
  },
  {
    program: "Tecnología en Regencia y Farmacia",
    campus: "Montería",
    shift: "Nocturna",
    maximum: 328.75,
    minimum: 285.5,
  },
  {
    program: "Tecnología en Desarrollo de Software",
    campus: "Montería",
    shift: "Viernes - sábados",
    maximum: 351,
    minimum: 258,
  },
  {
    program: "Biología",
    campus: "Montería",
    shift: "Diurna",
    maximum: 385.5,
    minimum: 326,
  },
  {
    program: "Derecho",
    campus: "Montería",
    shift: "Tarde - Noche",
    maximum: 414,
    minimum: 351.25,
  },
  {
    program: "Estadística",
    campus: "Montería",
    shift: "Diurna",
    maximum: 396,
    minimum: 271,
  },
  {
    program: "Física",
    campus: "Montería",
    shift: "Diurna",
    maximum: 394.25,
    minimum: 233.25,
  },
  {
    program: "Geografía",
    campus: "Montería",
    shift: "Diurna",
    maximum: 355.5,
    minimum: 297,
  },
  {
    program: "Ingeniería Agronómica",
    campus: "Montería",
    shift: "Diurna",
    maximum: 385.25,
    minimum: 305,
  },
  {
    program: "Ingeniería Ambiental",
    campus: "Montería",
    shift: "Diurna",
    maximum: 418.8,
    minimum: 341,
  },
  {
    program: "Ingeniería de Sistemas",
    campus: "Montería",
    shift: "Tarde - Noche",
    maximum: 450.25,
    minimum: 374.75,
  },
  {
    program: "Ingeniería Industrial",
    campus: "Montería",
    shift: "Tarde - Noche",
    maximum: 444,
    minimum: 377.25,
  },
  {
    program: "Ingeniería Mecánica",
    campus: "Montería",
    shift: "Diurna",
    maximum: 434.75,
    minimum: 356,
  },
  {
    program: "Licenciatura en Ciencias Naturales y Educación Ambiental",
    campus: "Montería",
    shift: "Diurna",
    maximum: 360,
    minimum: 304.75,
  },
  {
    program: "Licenciatura en Ciencias Sociales",
    campus: "Montería",
    shift: "Diurna",
    maximum: 382,
    minimum: 320,
  },
  {
    program: "Licenciatura en Lengua Extranjera con Énfasis en Inglés",
    campus: "Montería",
    shift: "Diurna",
    maximum: 444.75,
    minimum: 367.25,
  },
  {
    program: "Licenciatura en Literatura y Lengua Castellana",
    campus: "Montería",
    shift: "Diurna",
    maximum: 387.25,
    minimum: 321.25,
  },
  {
    program: "Licenciatura en Educación Artística",
    campus: "Montería",
    shift: "Diurna",
    maximum: 734,
    minimum: 579.2,
  },
  {
    program: "Licenciatura Educación Física, Recreación y Deporte",
    campus: "Montería",
    shift: "Diurna",
    maximum: 355,
    minimum: 297,
  },
  {
    program: "Licenciatura en Educación Infantil",
    campus: "Montería",
    shift: "Tarde - Noche",
    maximum: 359.65,
    minimum: 299.55,
  },
  {
    program: "Licenciatura en Informática",
    campus: "Montería",
    shift: "Diurna",
    maximum: 350,
    minimum: 275.25,
  },
  {
    program: "Matemáticas",
    campus: "Montería",
    shift: "Diurna",
    maximum: 458,
    minimum: 315,
  },
  {
    program: "Enfermería",
    campus: "Montería",
    shift: "Diurna",
    maximum: 422.25,
    minimum: 353.75,
  },
  {
    program: "Administración en Finanzas y Negocios Internacionales",
    campus: "Montería",
    shift: "Tarde - Noche",
    maximum: 377,
    minimum: 272.1,
  },
  {
    program: "Química",
    campus: "Montería",
    shift: "Diurna",
    maximum: 388.5,
    minimum: 312,
  },
  {
    program: "Ingeniería de Sistemas",
    campus: "Sahagún",
    shift: "Tarde - Noche",
    maximum: 398.5,
    minimum: 269.5,
  },
  {
    program: "Tecnología en Desarrollo de Software",
    campus: "Sahagún",
    shift: "Viernes - sábados",
    maximum: 305,
    minimum: 152,
  },
  {
    program: "Licenciatura en Educación Infantil",
    campus: "Sahagún",
    shift: "Diurna",
    maximum: 341.4,
    minimum: 239.5,
  },
  {
    program: "Tecnología en Desarrollo de Software",
    campus: "Montelíbano",
    shift: "Viernes - sábados",
    maximum: 363,
    minimum: 156.25,
  },
];

export function normalizeAdmissionProgram(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function getAdmissionAreas(period: AdmissionPeriod): readonly AdmissionArea[] {
  return period === "2014-II_EN_ADELANTE"
    ? MODERN_ADMISSION_AREAS
    : LEGACY_ADMISSION_AREAS;
}

export function getAdmissionWeights(
  program: AdmissionProgramWeights,
  period: AdmissionPeriod,
): Readonly<Record<string, number>> {
  const areas = getAdmissionAreas(period);
  const values = period === "2014-II_EN_ADELANTE" ? program.modern : program.legacy;
  return Object.fromEntries(
    areas.map((area, index) => [area, values[index]]),
  );
}

export function calculateWeightedAdmissionScore(
  scores: Readonly<Record<string, number>>,
  weights: Readonly<Record<string, number>>,
  areas: readonly string[],
): number {
  const weightedSum = areas.reduce(
    (total, area) => total + scores[area] * weights[area],
    0,
  );
  return (weightedSum / 100) * 5;
}
