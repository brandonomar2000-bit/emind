// Matemática real del paper (Ecuaciones 5, 6, 7, 2). Nunca se le pide a un LLM
// que "calcule" estas cantidades: se calculan aquí sobre frecuencias observadas.

export function shannonEntropyNats(frecuencias: number[]): number {
  // H = -sum(p_k * ln p_k), en nats. Ignora clases con p=0.
  let h = 0;
  for (const p of frecuencias) {
    if (p > 0) h += -p * Math.log(p);
  }
  return h;
}

export function millerMadowCorrection(h: number, numClases: number, n: number): number {
  // Ê_r = H + (C - 1) / (2N) — corrige el sesgo de subestimación en muestras pequeñas.
  if (n <= 0) return h;
  return h + (numClases - 1) / (2 * n);
}

function binaryEntropyNats(eps: number): number {
  if (eps <= 0 || eps >= 1) return 0;
  return -eps * Math.log(eps) - (1 - eps) * Math.log(1 - eps);
}

export function fanoMinQuestions(erCorregida: number, epsilon: number, m: number): number {
  // Ecuación 7: n_min = max(0, ceil([Ê_r - h(eps) - eps*ln(m-1)] / ln2))
  // Solo tiene sentido si hay al menos 2 clases observadas y eps en (0, 1-1/m).
  if (m < 2) return 0;
  const epsValido = Math.min(Math.max(epsilon, 1e-6), 1 - 1 / m - 1e-6);
  const termino = erCorregida - binaryEntropyNats(epsValido) - epsValido * Math.log(m - 1);
  if (termino <= 0) return 0;
  return Math.ceil(termino / Math.log(2));
}

export function frecuenciasPorGrupo(grupos: number[]): { frecuencias: number[]; numClases: number } {
  const conteo = new Map<number, number>();
  for (const g of grupos) conteo.set(g, (conteo.get(g) ?? 0) + 1);
  const n = grupos.length;
  const frecuencias = [...conteo.values()].map((c) => c / n);
  return { frecuencias, numClases: conteo.size };
}

export function diagnosticar(grupos: number[], epsilonZ: number) {
  const { frecuencias, numClases } = frecuenciasPorGrupo(grupos);
  const er = shannonEntropyNats(frecuencias);
  const erCorregida = millerMadowCorrection(er, numClases, grupos.length);
  const pMax = Math.max(...frecuencias);
  const requierePregunta = numClases >= 2 && pMax < 1 - epsilonZ;
  const nMin = requierePregunta ? fanoMinQuestions(erCorregida, epsilonZ, numClases) : 0;
  return { er, erCorregida, pMax, requierePregunta, nMin, numClases };
}

export function diversidad(pesos: number[]): { d: number; alternativasEfectivas: number; dentroDeBanda: boolean } {
  const suma = pesos.reduce((a, b) => a + b, 0) || 1;
  const normalizados = pesos.map((p) => p / suma);
  const d = shannonEntropyNats(normalizados);
  const alternativasEfectivas = Math.exp(d);
  const ln2 = Math.log(2);
  const dentroDeBanda = d >= ln2 - 1e-9 && d <= 2 * ln2 + 1e-9;
  return { d, alternativasEfectivas, dentroDeBanda };
}

export function qRhoGeometrico(valores: number[]): number {
  // Media geométrica normalizada a [0,1] (rúbrica 1-5 / 5), pesos uniformes (rho -> 0).
  const normalizados = valores.map((v) => v / 5);
  const producto = normalizados.reduce((a, b) => a * b, 1);
  return Math.pow(producto, 1 / normalizados.length);
}

export function certezaNoAutorizada(erOriginalNats: number, numAclaracionesRespondidas: number): number {
  // Ecuación 9 simplificada: H(Π|y) se asume 0 (el problema operacionalizado no deja
  // ambigüedad abierta). U > 0 indica que el sistema decidió más de lo que el humano autorizó.
  const ln2 = Math.log(2);
  return erOriginalNats - numAclaracionesRespondidas * ln2;
}
