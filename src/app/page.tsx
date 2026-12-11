"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import type { ResearchSession, EstadoSesion } from "@/lib/types";

const ETIQUETA_ESTADO: Record<EstadoSesion, string> = {
  contexto: "Contexto registrado",
  diagnostico: "En diagnóstico",
  divergencia_poda: "Alternativas generadas",
  operacionalizacion: "Operacionalizado",
  confirmacion: "En confirmación",
  cerrado: "Cerrado",
};

export default function Home() {
  const router = useRouter();
  const [sesiones, setSesiones] = useState<ResearchSession[] | null>(null);
  const [mostrarFormulario, setMostrarFormulario] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [objetivo, setObjetivo] = useState("");
  const [audiencia, setAudiencia] = useState("");
  const [dominio, setDominio] = useState("");
  const [restricciones, setRestricciones] = useState("");

  const cargarSesiones = useCallback(async () => {
    const { data, error } = await supabase
      .from("research_sessions")
      .select("*")
      .order("created_at", { ascending: false });
    if (error) {
      setError(error.message);
      return;
    }
    setSesiones(data as ResearchSession[]);
  }, []);

  useEffect(() => {
    cargarSesiones();
  }, [cargarSesiones]);

  async function crearSesion(e: React.FormEvent) {
    e.preventDefault();
    if (!objetivo.trim()) return;
    setEnviando(true);
    setError(null);
    const { data, error } = await supabase.functions.invoke("crear_sesion", {
      body: { objetivo, audiencia, dominio, restricciones },
    });
    setEnviando(false);
    if (error) {
      setError(error.message);
      return;
    }
    router.push(`/session/${data.sesion.id}`);
  }

  return (
    <main className="flex-1 w-full max-w-3xl mx-auto px-6 py-14">
      <header className="mb-12">
        <p className="text-xs tracking-[0.18em] uppercase text-[var(--color-muted)] mb-3">
          Prototipo — capa de coherencia humano–IA
        </p>
        <h1 className="text-3xl md:text-4xl font-semibold mb-4">EMind</h1>
        <p className="text-[var(--color-muted)] leading-relaxed max-w-xl">
          Registra una intención de investigación. El sistema la diagnostica, genera
          alternativas con un panel de dos familias de modelos, las filtra con
          compuertas que no se compensan entre sí, y produce un problema
          operacionalizado — todo versionado, nada se descarta sin registro.
        </p>
      </header>

      <div className="mb-10">
        {!mostrarFormulario ? (
          <button className="btn-primary" onClick={() => setMostrarFormulario(true)}>
            Nueva investigación
          </button>
        ) : (
          <form onSubmit={crearSesion} className="card p-6 space-y-4">
            <div>
              <label className="block text-sm font-medium mb-1">
                Objetivo de la investigación <span className="text-[var(--color-fail)]">*</span>
              </label>
              <textarea
                className="input min-h-24"
                required
                value={objetivo}
                onChange={(e) => setObjetivo(e.target.value)}
                placeholder="Qué quieres averiguar, en tus propias palabras"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-sm font-medium mb-1">Audiencia</label>
                <input
                  className="input"
                  value={audiencia}
                  onChange={(e) => setAudiencia(e.target.value)}
                  placeholder="Para quién"
                />
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">Dominio</label>
                <input
                  className="input"
                  value={dominio}
                  onChange={(e) => setDominio(e.target.value)}
                  placeholder="Área o disciplina"
                />
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">Restricciones</label>
                <input
                  className="input"
                  value={restricciones}
                  onChange={(e) => setRestricciones(e.target.value)}
                  placeholder="Tiempo, datos, alcance"
                />
              </div>
            </div>
            {error && <p className="text-sm text-[var(--color-fail)]">{error}</p>}
            <div className="flex gap-3">
              <button className="btn-primary" disabled={enviando}>
                {enviando ? "Registrando…" : "Registrar y continuar"}
              </button>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setMostrarFormulario(false)}
              >
                Cancelar
              </button>
            </div>
          </form>
        )}
      </div>

      <section>
        <h2 className="text-sm uppercase tracking-wide text-[var(--color-muted)] mb-4">
          Sesiones
        </h2>
        {sesiones === null && <p className="text-sm text-[var(--color-muted)]">Cargando…</p>}
        {sesiones?.length === 0 && (
          <p className="text-sm text-[var(--color-muted)]">Aún no hay sesiones registradas.</p>
        )}
        <ul className="space-y-3">
          {sesiones?.map((s) => (
            <li key={s.id}>
              <Link
                href={`/session/${s.id}`}
                className="card p-4 flex items-center justify-between gap-4 hover:border-[var(--color-brand)] transition-colors"
              >
                <span className="text-sm line-clamp-1">{s.objetivo}</span>
                <span className="badge badge-muted shrink-0">{ETIQUETA_ESTADO[s.status]}</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
