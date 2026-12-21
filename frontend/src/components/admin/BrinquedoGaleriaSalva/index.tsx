"use client";

import Image from "next/image";

import { resolveMediaUrl } from "@/lib/media-url";
import type { ImagemBrinquedo } from "@/types/catalogo";

type BrinquedoGaleriaSalvaProps = {
  imagens: ImagemBrinquedo[];
  nomeBrinquedo?: string;
};

export function BrinquedoGaleriaSalva({
  imagens,
  nomeBrinquedo = "Brinquedo",
}: BrinquedoGaleriaSalvaProps) {
  if (imagens.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-zinc-200 bg-zinc-50 px-4 py-4 text-center text-xs text-zinc-500">
        Nenhuma foto salva na galeria deste brinquedo.
      </p>
    );
  }

  return (
    <ul
      role="list"
      aria-label="Galeria salva do brinquedo"
      className="grid list-none grid-cols-2 gap-3 p-0 sm:grid-cols-3 md:grid-cols-4"
    >
      {imagens.map((imagem, indice) => {
        const url = resolveMediaUrl(imagem.url);
        return (
          <li
            key={imagem.id}
            aria-label={`Foto salva ${indice + 1}${imagem.principal ? " (principal)" : ""}`}
            className="max-w-[160px] overflow-hidden rounded-lg border border-zinc-200 bg-white p-1.5 shadow-sm"
          >
            <div className="relative aspect-square overflow-hidden rounded-md bg-zinc-50">
              {url ? (
                <Image
                  src={url}
                  alt={imagem.alt_text || nomeBrinquedo}
                  fill
                  className="object-contain"
                />
              ) : null}
              {imagem.principal ? (
                <span className="absolute left-1.5 top-1.5 rounded-full bg-[#803233] px-2 py-0.5 text-[10px] font-bold text-white">
                  Principal
                </span>
              ) : null}
            </div>
            <span className="mt-1.5 inline-flex rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-bold text-zinc-600">
              {imagem.principal ? "Principal" : `Adicional ${indice + 1}`}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
