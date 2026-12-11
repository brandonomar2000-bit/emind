"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import type {
  ResearchSession,
  Intencion,
  Interpretacion,
  MetricaDiagnostico,
  Aclaracion,
  Alternativa,
  MetricaDivergencia,
  ProblemaOperacionalizado,
  Confirmacion,
} from "@/lib/types";
import { Check, X, Loader2, CircleAlert } from "lucide-react";

const PALETA_GRUPOS = ["#163a35", "#8a5a2b", "#5a3b82", "#1e5a8a", "#8a2b4a"];
function colorGrupo(g: number) {
  return PALETA_GRUPOS[g % PALETA_GRUPOS.length];
}

interface Datos {
  sesion: ResearchSession;
  intenciones: Intencion[];
  interpretaciones: Interpretacion[];
  metricaDiagnostico: MetricaDiagnostico | null;
  aclaracion: Aclaracion | null;
  alternativas: Alternativa[];
  metricaDivergencia: MetricaDivergencia | null;
  problema: ProblemaOperacionalizado | null;
  confirmacion: Confirmacion | null;
}

export default function SessionClient({ id }: { id: string }) {
  const [datos, setDatos] = useState<Datos | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [cargandoDiagnostico, setCargandoDiagnostico] = useState(false);
  const [cargandoAlternativas, setCargandoAlternativas] = useState(false);
  const [cargandoOperacionalizar, setCargandoOperacionalizar] = useState(false);
  const [cargandoConfirmar, setCargandoConfirmar] = useState(false);

  const [respuestaAclaracion, setRespuestaAclaracion] = useState("");
  const [alternativaElegida, setAlternativaElegida] = useState<string | null>(null);
  const [decisionHumana, setDecisionHumana] = useState<"aceptado" | "corregido" | "rechazado">(
    "aceptado",
  );
  const [cambioIntencion, setCambioIntencion] = useState(false);
  const [nuevoTextoIntencion, setNuevoTextoIntencion] = useState("");

  const cargarTodo = useCallback(async () => {
    const { data: sesion, error: errSesion } = await supabase
      .from("research_sessions")
      .select("*")
      .eq("id", id)
      .single();
    if (errSesion || !sesion) {
      setError("No se encontró la sesión.");
      return;
    }

    const { data: intenciones } = await supabase
      .from("intenciones")
      .select("*")
      .eq("session_id", id)
      .order("version", { ascending: true });

    const { data: metricas } = await supabase
      .from("metricas_diagnostico")
      .select("*")
      .eq("session_id", id)
      .order("created_at", { ascending: false })
      .limit(1);
    const metricaDiagnostico = metricas?.[0] ?? null;

    let interpretaciones: Interpretacion[] = [];
    let aclaracion: Aclaracion | null = null;
    if (metricaDiagnostico) {
      const { data: interps } = await supabase
        .from("interpretaciones")
        .select("*")
        .eq("intencion_version_id", metricaDiagnostico.intencion_version_id);
      interpretaciones = interps ?? [];

      const { data: aclaraciones } = await supabase
        .from("aclaraciones")
        .select("*")
        .eq("metrica_diagnostico_id", metricaDiagnostico.id)
        .limit(1);
      aclaracion = aclaraciones?.[0] ?? null;
    }

    const { data: alternativas } = await supabase
      .from("alternativas")
      .select("*")
      .eq("session_id", id)
      .order("created_at", { ascending: true });

    const { data: metricasDiv } = await supabase
      .from("metricas_divergencia")
      .select("*")
      .eq("session_id", id)
      .order("created_at", { ascending: false })
      .limit(1);
    const metricaDivergencia = metricasDiv?.[0] ?? null;

    let problema: ProblemaOperacionalizado | null = null;
    let confirmacion: Confirmacion | null = null;
    if (alternativas && alternativas.length > 0) {
      const idsAlt = alternativas.map((a) => a.id);
      const { data: problemas } = await supabase
        .from("problemas_operacionalizados")
        .select("*")
        .in("alternativa_id", idsAlt)
        .order("created_at", { ascending: false })
        .limit(1);
      problema = problemas?.[0] ?? null;

      if (problema) {
        const { data: confirmaciones } = await supabase
          .from("confirmaciones")
          .select("*")
          .eq("problema_operacionalizado_id", problema.id)
          .limit(1);
        confirmacion = confirmaciones?.[0] ?? null;
      }
    }

    setDatos({
      sesion,
      intenciones: intenciones ?? [],
      interpretaciones,
      metricaDiagnostico,
      aclaracion,
      alternativas: alternativas ?? [],
      metricaDivergencia,
      problema,
      confirmacion,
    });
  }, [id]);

  useEffect(() => {
    cargarTodo();
    const canal = supabase
      .channel(`sesion-${id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "research_sessions", filter: `id=eq.${id}` },
        cargarTodo,
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "alternativas", filter: `session_id=eq.${id}` },
        cargarTodo,
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "metricas_diagnostico",
          filter: `session_id=eq.${id}`,
        },
        cargarTodo,
      )
      .subscribe();
    return () => {
      supabase.removeChannel(canal);
    };
  }, [id, cargarTodo]);

  const intencionVigente = datos?.intenciones[datos.intenciones.length - 1];

  useEffect(() => {
    if (!alternativaElegida && datos?.alternativas.length) {
      const recomendada = datos.alternativas.find((a) => a.decision === "pasa_recomendada");
      if (recomendada) setAlternativaElegida(recomendada.id);
    }
  }, [datos?.alternativas, alternativaElegida]);

  async function ejecutarDiagnostico() {
    if (!intencionVigente) return;
    setCargandoDiagnostico(true);
    setError(null);
    const { error } = await supabase.functions.invoke("diagnosticar", {
      body: { session_id: id, intencion_version_id: intencionVigente.id },
    });
    setCargandoDiagnostico(false);
    if (error) setError(error.message);
    else cargarTodo();
  }

  async function generarAlternativas(respuesta?: string) {
    if (!intencionVigente) return;
    setCargandoAlternativas(true);
    setError(null);
    const { error } = await supabase.functions.invoke("generar_alternativas", {
      body: {
        session_id: id,
        intencion_version_id: intencionVigente.id,
        metrica_diagnostico_id: datos?.metricaDiagnostico?.id,
        aclaracion_respuesta: respuesta,
      },
    });
    setCargandoAlternativas(false);
    if (error) setError(error.message);
    else cargarTodo();
  }

  async function operacionalizar() {
    if (!alternativaElegida) return;
    setCargandoOperacionalizar(true);
    setError(null);
    const { error } = await supabase.functions.invoke("operacionalizar", {
      body: { alternativa_id: alternativaElegida },
    });
    setCargandoOperacionalizar(false);
    if (error) setError(error.message);
    else cargarTodo();
  }

  async function confirmar(e: React.FormEvent) {
    e.preventDefault();
    if (!datos?.problema) return;
    setCargandoConfirmar(true);
    setError(null);
    const { error } = await supabase.functions.invoke("confirmar", {
      body: {
        problema_operacionalizado_id: datos.problema.id,
        decision_humana: decisionHumana,
        cambio_intencion: cambioIntencion,
        nuevo_texto_intencion: cambioIntencion ? nuevoTextoIntencion : undefined,
      },
    });
    setCargandoConfirmar(false);
    if (error) setError(error.message);
    else cargarTodo();
  }

  const interpretacionesPorGrupo = useMemo(() => {
    const mapa = new Map<number, Interpretacion[]>();
    for (const i of datos?.interpretaciones ?? []) {
      const lista = mapa.get(i.grupo_semantico) ?? [];
      lista.push(i);
      mapa.set(i.grupo_semantico, lista);
    }
    return [...mapa.entries()].sort((a, b) => a[0] - b[0]);
  }, [datos?.interpretaciones]);

  if (!datos) {
    return (
      <main className="flex-1 w-full max-w-3xl mx-auto px-6 py-14">
        {error ? (
          <p className="text-sm text-[var(--color-fail)]">{error}</p>
        ) : (
          <p className="text-sm text-[var(--color-muted)]">Cargando sesión…</p>
        )}
      </main>
    );
  }

  const { sesion, metricaDiagnostico, aclaracion, alternativas, metricaDivergencia, problema, confirmacion } =
    datos;

  const alternativasPasables = alternativas.filter((a) => a.decision.startsWith("pasa"));
  const faltaResponderAclaracion = Boolean(aclaracion && !aclaracion.respuesta);

  return (
    <main className="flex-1 w-full max-w-3xl mx-auto px-6 py-14 space-y-10">
      <Link href="/" className="text-sm text-[var(--color-muted)] hover:text-[var(--color-ink)]">
        ← Todas las sesiones
      </Link>

      {error && (
        <div className="card p-4 flex items-start gap-2 border-[var(--color-fail)]">
          <CircleAlert size={16} className="text-[var(--color-fail)] mt-0.5 shrink-0" />
          <p className="text-sm text-[var(--color-fail)]">{error}</p>
        </div>
      )}

      {/* Fase 1 — Contexto */}
      <section className="card p-6">
        <h2 className="text-xs uppercase tracking-wide text-[var(--color-muted)] mb-3">
          Fase 1 · Contexto
        </h2>
        <p className="mb-3">{sesion.objetivo}</p>
        <div className="flex flex-wrap gap-2 text-xs text-[var(--color-muted)]">
          {sesion.audiencia && <span className="badge">Audiencia: {sesion.audiencia}</span>}
          {sesion.dominio && <span className="badge">Dominio: {sesion.dominio}</span>}
          {sesion.restricciones && <span className="badge">Restricciones: {sesion.restricciones}</span>}
        </div>
        {datos.intenciones.length > 1 && (
          <p className="mt-3 text-xs text-[var(--color-muted)]">
            Intención versionada: I*{intencionVigente?.version} vigente de{" "}
            {datos.intenciones.length} registradas.
          </p>
        )}
      </section>

      {/* Fase 2 — Diagnóstico */}
      <section className="card p-6">
        <h2 className="text-xs uppercase tracking-wide text-[var(--color-muted)] mb-3">
          Fase 2 · Diagnóstico
        </h2>

        {!metricaDiagnostico && (
          <button className="btn-primary" onClick={ejecutarDiagnostico} disabled={cargandoDiagnostico}>
            {cargandoDiagnostico ? (
              <span className="flex items-center gap-2">
                <Loader2 size={14} className="animate-spin" /> Consultando al panel…
              </span>
            ) : (
              "Ejecutar diagnóstico"
            )}
          </button>
        )}

        {metricaDiagnostico && (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2 text-xs">
              <span className="badge">E_r = {metricaDiagnostico.er.toFixed(3)} nats</span>
              <span className="badge">
                Ê_r (Miller–Madow) = {metricaDiagnostico.er_corregida.toFixed(3)} nats
              </span>
              <span className="badge">p_max = {(metricaDiagnostico.p_max * 100).toFixed(0)}%</span>
              <span className="badge">
                umbral ε = {metricaDiagnostico.umbral_epsilon}
              </span>
              {metricaDiagnostico.requiere_pregunta ? (
                <span className="badge badge-fail">
                  Requiere aclaración · n_min = {metricaDiagnostico.n_min}
                </span>
              ) : (
                <span className="badge badge-ok">Lectura modal confirmada sin preguntar</span>
              )}
            </div>

            <div className="grid gap-2">
              {interpretacionesPorGrupo.map(([grupo, items]) => (
                <div
                  key={grupo}
                  className="flex items-start gap-3 text-sm p-2 rounded-sm"
                  style={{ borderLeft: `3px solid ${colorGrupo(grupo)}` }}
                >
                  <span className="text-xs text-[var(--color-muted)] shrink-0 w-16">
                    grupo {grupo + 1}
                  </span>
                  <div className="space-y-1">
                    {items.map((it) => (
                      <p key={it.id}>
                        <span className="text-[var(--color-muted)]">{it.agente}: </span>
                        {it.texto}
                      </p>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            {aclaracion && faltaResponderAclaracion && (
              <form
                className="space-y-3 pt-2 border-t border-[var(--color-line)]"
                onSubmit={(e) => {
                  e.preventDefault();
                  generarAlternativas(respuestaAclaracion);
                }}
              >
                <p className="text-sm whitespace-pre-line">{aclaracion.pregunta}</p>
                <textarea
                  className="input min-h-20"
                  required
                  value={respuestaAclaracion}
                  onChange={(e) => setRespuestaAclaracion(e.target.value)}
                  placeholder="Tu aclaración"
                />
                <button className="btn-primary" disabled={cargandoAlternativas}>
                  {cargandoAlternativas ? "Generando alternativas…" : "Responder y continuar"}
                </button>
              </form>
            )}

            {!metricaDiagnostico.requiere_pregunta && alternativas.length === 0 && (
              <button
                className="btn-primary"
                onClick={() => generarAlternativas()}
                disabled={cargandoAlternativas}
              >
                {cargandoAlternativas ? (
                  <span className="flex items-center gap-2">
                    <Loader2 size={14} className="animate-spin" /> Generando alternativas…
                  </span>
                ) : (
                  "Generar alternativas"
                )}
              </button>
            )}
          </div>
        )}
      </section>

      {/* Fase 3+4 — Divergencia y poda */}
      {alternativas.length > 0 && (
        <section className="card p-6 space-y-4">
          <h2 className="text-xs uppercase tracking-wide text-[var(--color-muted)]">
            Fase 3-4 · Divergencia y poda
          </h2>

          {metricaDivergencia && (
            <div className="flex flex-wrap gap-2 text-xs">
              <span className="badge">D = {metricaDivergencia.diversidad_d.toFixed(3)} nats</span>
              <span className="badge">
                alternativas efectivas ≈ {metricaDivergencia.alternativas_efectivas.toFixed(2)}
              </span>
              <span className={`badge ${metricaDivergencia.dentro_de_banda ? "badge-ok" : "badge-fail"}`}>
                {metricaDivergencia.dentro_de_banda ? "dentro de la banda [ln2, 2ln2]" : "fuera de banda"}
              </span>
            </div>
          )}

          <div className="space-y-3">
            {alternativas.map((a) => (
              <label
                key={a.id}
                className={`card p-4 block cursor-pointer ${
                  alternativaElegida === a.id ? "border-[var(--color-brand)]" : ""
                } ${a.decision === "rechazada" ? "opacity-70" : ""}`}
              >
                <div className="flex items-start justify-between gap-3 mb-2">
                  <p className="text-sm">{a.texto}</p>
                  {a.decision !== "rechazada" && (
                    <input
                      type="radio"
                      name="alternativa"
                      className="mt-1 shrink-0"
                      checked={alternativaElegida === a.id}
                      onChange={() => setAlternativaElegida(a.id)}
                      disabled={Boolean(problema)}
                    />
                  )}
                </div>
                <div className="flex flex-wrap gap-2 text-xs items-center">
                  <span className="badge badge-muted">{a.agente}</span>
                  <CompuertaBadge ok={a.compuerta_factual} label="factual" />
                  <CompuertaBadge ok={a.compuerta_intencion} label="fidelidad de intención" />
                  <CompuertaBadge ok={a.compuerta_consentimiento} label="consentimiento" />
                  {a.q_rho !== null && <span className="badge">Qρ = {a.q_rho.toFixed(3)}</span>}
                  <span
                    className={`badge ${
                      a.decision === "pasa_recomendada"
                        ? "badge-ok"
                        : a.decision === "rechazada"
                        ? "badge-fail"
                        : "badge-muted"
                    }`}
                  >
                    {a.decision === "pasa_recomendada" && "recomendada"}
                    {a.decision === "pasa_archivada" && "pasa, archivada"}
                    {a.decision === "rechazada" && "rechazada"}
                  </span>
                </div>
                {a.motivo_rechazo && (
                  <p className="mt-2 text-xs text-[var(--color-fail)]">{a.motivo_rechazo}</p>
                )}
              </label>
            ))}
          </div>

          {!problema && alternativasPasables.length > 0 && (
            <button
              className="btn-primary"
              onClick={operacionalizar}
              disabled={cargandoOperacionalizar || !alternativaElegida}
            >
              {cargandoOperacionalizar ? "Operacionalizando…" : "Operacionalizar esta alternativa"}
            </button>
          )}
        </section>
      )}

      {/* Fase 5 — Operacionalización */}
      {problema && (
        <section className="card p-6 space-y-3">
          <h2 className="text-xs uppercase tracking-wide text-[var(--color-muted)]">
            Fase 5 · Problema operacionalizado
          </h2>
          <Campo etiqueta="Pregunta de investigación" valor={problema.pregunta_investigacion} />
          <Campo etiqueta="Variables" valor={problema.variables} />
          <Campo etiqueta="Mecanismo" valor={problema.mecanismo} />
          <Campo etiqueta="Evidencia esperada" valor={problema.evidencia_esperada} />
          <Campo etiqueta="Condición de refutación" valor={problema.condicion_refutacion} />
        </section>
      )}

      {/* Fase 6 — Confirmación */}
      {problema && !confirmacion && (
        <section className="card p-6">
          <h2 className="text-xs uppercase tracking-wide text-[var(--color-muted)] mb-4">
            Fase 6 · Confirmación
          </h2>
          <form onSubmit={confirmar} className="space-y-4">
            <div className="flex gap-4 text-sm">
              {(["aceptado", "corregido", "rechazado"] as const).map((opcion) => (
                <label key={opcion} className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="decision"
                    checked={decisionHumana === opcion}
                    onChange={() => setDecisionHumana(opcion)}
                  />
                  {opcion}
                </label>
              ))}
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={cambioIntencion}
                onChange={(e) => setCambioIntencion(e.target.checked)}
              />
              Esto cambió mi intención original respecto a la registrada en la fase 1
            </label>
            {cambioIntencion && (
              <textarea
                className="input min-h-20"
                required
                value={nuevoTextoIntencion}
                onChange={(e) => setNuevoTextoIntencion(e.target.value)}
                placeholder="Nueva intención (se versiona como I*1, la original se conserva)"
              />
            )}
            <button className="btn-primary" disabled={cargandoConfirmar}>
              {cargandoConfirmar ? "Confirmando…" : "Confirmar"}
            </button>
          </form>
        </section>
      )}

      {confirmacion && (
        <section className="card p-6 space-y-3">
          <h2 className="text-xs uppercase tracking-wide text-[var(--color-muted)]">
            Fase 6 · Confirmado
          </h2>
          <div className="flex flex-wrap gap-2 text-xs">
            <span className="badge badge-muted">decisión: {confirmacion.decision_humana}</span>
            <span className={`badge ${confirmacion.u_valor > 0 ? "badge-fail" : "badge-ok"}`}>
              U = {confirmacion.u_valor.toFixed(3)} nats ·{" "}
              {confirmacion.u_valor > 0
                ? "el sistema decidió más de lo autorizado"
                : "dentro de lo autorizado por el investigador"}
            </span>
            {confirmacion.cambio_intencion && (
              <span className="badge">intención versionada a I*{intencionVigente?.version}</span>
            )}
          </div>
        </section>
      )}
    </main>
  );
}

function CompuertaBadge({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span className={`badge ${ok ? "badge-ok" : "badge-fail"}`}>
      {ok ? <Check size={12} /> : <X size={12} />}
      {label}
    </span>
  );
}

function Campo({ etiqueta, valor }: { etiqueta: string; valor: string }) {
  return (
    <div>
      <p className="text-xs text-[var(--color-muted)] mb-1">{etiqueta}</p>
      <p className="text-sm whitespace-pre-line">{valor}</p>
    </div>
  );
}
