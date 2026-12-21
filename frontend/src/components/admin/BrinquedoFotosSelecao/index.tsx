"use client";

import Image from "next/image";
import { useId } from "react";

import { useObjectUrl } from "@/hooks/useObjectUrl";
import type { FotoPendente } from "@/hooks/useSelecaoFotosBrinquedo";

type PreviewFotoPendenteProps = {
  foto: FotoPendente;
  indice: number;
  principal: boolean;
  disabled?: boolean;
  onRemover: (chave: string) => void;
  onDefinirPrincipal: (chave: string) => void;
};

function PreviewFotoPendente({
  foto,
  indice,
  principal,
  disabled,
  onRemover,
  onDefinirPrincipal,
}: PreviewFotoPendenteProps) {
  const url = useObjectUrl(foto.arquivo);

  return (
    <div
      role="listitem"
      aria-label={`Foto ${indice + 1}: ${foto.arquivo.name}${principal ? " (principal)" : ""}`}
      className="relative max-w-[160px] overflow-hidden rounded-lg border border-teal-200 bg-white p-1.5 shadow-sm"
    >
      <div className="relative aspect-square overflow-hidden rounded-md bg-zinc-50">
        {url ? (
          <Image
            src={url}
            alt={`Previa de ${foto.arquivo.name}`}
            fill
            className="object-contain"
          />
        ) : null}
        {principal ? (
          <span className="absolute left-1.5 top-1.5 rounded-full bg-[#803233] px-2 py-0.5 text-[10px] font-bold text-white">
            Principal
          </span>
        ) : (
          <span className="absolute left-1.5 top-1.5 rounded-full bg-teal-700 px-2 py-0.5 text-[10px] font-bold text-white">
            Nova
          </span>
        )}
      </div>
      <div className="mt-1.5 flex items-center justify-between gap-2">
        <span className="inline-flex rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-bold text-zinc-600">
          Ordem {indice + 1}
        </span>
        <span className="max-w-[90px] truncate text-[10px] font-semibold text-zinc-400">
          {foto.arquivo.name}
        </span>
      </div>
      <div className="mt-1.5 flex flex-col gap-1">
        {!principal ? (
          <button
            type="button"
            disabled={disabled}
            onClick={() => onDefinirPrincipal(foto.chave)}
            className="rounded-md px-2 py-1.5 text-xs font-semibold text-teal-700 hover:bg-teal-50 disabled:opacity-50"
          >
            Tornar principal
          </button>
        ) : null}
        <button
          type="button"
          disabled={disabled}
          onClick={() => onRemover(foto.chave)}
          aria-label={`Remover ${foto.arquivo.name}`}
          className="rounded-md px-2 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50 disabled:opacity-50"
        >
          Remover da selecao
        </button>
      </div>
    </div>
  );
}

type BrinquedoFotosSelecaoProps = {
  inputId: string;
  fotos: FotoPendente[];
  principalChave: string | null;
  onAdicionar: (arquivos: FileList | null) => void;
  onRemover: (chave: string) => void;
  onDefinirPrincipal: (chave: string) => void;
  disabled?: boolean;
  vazioTexto?: string;
};

export function BrinquedoFotosSelecao({
  inputId,
  fotos,
  principalChave,
  onAdicionar,
  onRemover,
  onDefinirPrincipal,
  disabled = false,
  vazioTexto = "Nenhuma foto selecionada.",
}: BrinquedoFotosSelecaoProps) {
  const idFallback = useId();
  const idEntrada = inputId || `fotos-${idFallback}`;

  return (
    <div>
      <div className="flex flex-wrap items-center gap-3">
        <label
          htmlFor={idEntrada}
          className="inline-flex min-h-10 cursor-pointer items-center justify-center rounded-lg bg-teal-700 px-4 text-sm font-semibold text-white shadow-sm hover:bg-teal-800 aria-disabled:opacity-50"
        >
          Adicionar fotos
        </label>
        <input
          id={idEntrada}
          type="file"
          className="sr-only"
          accept="image/jpeg,image/png,image/webp"
          multiple
          disabled={disabled}
          onChange={(event) => {
            onAdicionar(event.target.files);
            event.currentTarget.value = "";
          }}
        />
        <span className="text-xs text-zinc-500">
          {fotos.length > 0
            ? `${fotos.length} foto(s) selecionada(s)`
            : "Selecione uma ou mais imagens"}
        </span>
      </div>

      {fotos.length > 0 ? (
        <ul
          role="list"
          aria-label="Fotos selecionadas"
          className="mt-4 grid list-none grid-cols-2 gap-3 p-0 sm:grid-cols-3 md:grid-cols-4"
        >
          {fotos.map((foto, indice) => (
            <PreviewFotoPendente
              key={foto.chave}
              foto={foto}
              indice={indice}
              principal={principalChave === foto.chave}
              disabled={disabled}
              onRemover={onRemover}
              onDefinirPrincipal={onDefinirPrincipal}
            />
          ))}
        </ul>
      ) : (
        <div className="mt-4 rounded-lg border border-dashed border-zinc-200 bg-zinc-50 px-4 py-5 text-center text-xs text-zinc-400">
          {vazioTexto}
        </div>
      )}
    </div>
  );
}
