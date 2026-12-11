export type EstadoSesion =
  | "contexto"
  | "diagnostico"
  | "divergencia_poda"
  | "operacionalizacion"
  | "confirmacion"
  | "cerrado";

export interface ResearchSession {
  id: string;
  created_at: string;
  objetivo: string;
  audiencia: string | null;
  dominio: string | null;
  restricciones: string | null;
  status: EstadoSesion;
}

export interface Intencion {
  id: string;
  session_id: string;
  version: number;
  texto: string;
  parent_version_id: string | null;
  motivo_cambio: string | null;
  created_at: string;
}

export interface Interpretacion {
  id: string;
  session_id: string;
  intencion_version_id: string;
  agente: string;
  texto: string;
  grupo_semantico: number;
  created_at: string;
}

export interface MetricaDiagnostico {
  id: string;
  session_id: string;
  intencion_version_id: string;
  er: number;
  er_corregida: number;
  p_max: number;
  umbral_epsilon: number;
  requiere_pregunta: boolean;
  n_min: number | null;
  created_at: string;
}

export interface Aclaracion {
  id: string;
  metrica_diagnostico_id: string;
  pregunta: string;
  respuesta: string | null;
  created_at: string;
}

export type DecisionAlternativa =
  | "pendiente"
  | "pasa_recomendada"
  | "pasa_archivada"
  | "rechazada";

export interface Alternativa {
  id: string;
  session_id: string;
  intencion_version_id: string;
  agente: string;
  texto: string;
  n_valor: number;
  p_valor: number;
  c_valor: number;
  f_valor: number;
  t_valor: number;
  q_rho: number | null;
  compuerta_factual: boolean;
  compuerta_intencion: boolean;
  compuerta_consentimiento: boolean;
  decision: DecisionAlternativa;
  motivo_rechazo: string | null;
  created_at: string;
}

export interface MetricaDivergencia {
  id: string;
  session_id: string;
  diversidad_d: number;
  alternativas_efectivas: number;
  dentro_de_banda: boolean;
  created_at: string;
}

export interface ProblemaOperacionalizado {
  id: string;
  alternativa_id: string;
  pregunta_investigacion: string;
  variables: string;
  mecanismo: string;
  evidencia_esperada: string;
  condicion_refutacion: string;
  created_at: string;
}

export interface Confirmacion {
  id: string;
  problema_operacionalizado_id: string;
  u_valor: number;
  cambio_intencion: boolean;
  nueva_intencion_version_id: string | null;
  decision_humana: "aceptado" | "corregido" | "rechazado";
  created_at: string;
}
