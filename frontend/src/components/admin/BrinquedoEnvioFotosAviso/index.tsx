"use client";

import { BrinquedoGaleriaSalva } from "@/components/admin/BrinquedoGaleriaSalva";
import { Button } from "@/components/ui/Button";
import type { ImagemBrinquedo } from "@/types/catalogo";

type BrinquedoEnvioFotosAvisoProps = {
  titulo: string;
  erroFotos: string | null;
  avisoFotos?: string | null;
  resultadoIncerto: boolean;
  galeriaImagens: ImagemBrinquedo[] | null;
  galeriaCarregando: boolean;
  galeriaErro: string | null;
  enviandoFotos: boolean;
  podeReenviar: boolean;
  onReenviar: () => void;
  onRecarregarGaleria: () => void;
  onConcluirSemReenviar?: () => void;
};

export function BrinquedoEnvioFotosAviso({
  titulo,
  erroFotos,
  avisoFotos,
  resultadoIncerto,
  galeriaImagens,
  galeriaCarregando,
  galeriaErro,
  enviandoFotos,
  podeReenviar,
  onReenviar,
  onRecarregarGaleria,
  onConcluirSemReenviar,
}: BrinquedoEnvioFotosAvisoProps) {
  if (!erroFotos && !avisoFotos && !resultadoIncerto) {
    return null;
  }

  return (
    <div
      role="status"
      className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"
    >
      {titulo ? <p className="font-semibold text-zinc-900">{titulo}</p> : null}

      {erroFotos ? <p className="mt-1">{erroFotos}</p> : null}

      {!resultadoIncerto && (podeReenviar || avisoFotos) ? (
        <div className="mt-3">
          <Button
            type="button"
            size="sm"
            variant="primary"
            loading={enviandoFotos}
            disabled={enviandoFotos}
            onClick={onReenviar}
          >
            {avisoFotos ? "Tentar definir principal novamente" : "Reenviar fotos"}
          </Button>
        </div>
      ) : null}

      {resultadoIncerto ? (
        <div className="mt-3 flex flex-col gap-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-amber-900">
            Galeria atual do brinquedo
          </p>
          {galeriaCarregando ? (
            <p className="text-sm text-zinc-600">Carregando galeria...</p>
          ) : galeriaErro ? (
            <div className="flex flex-col gap-2">
              <p className="text-sm text-red-700">{galeriaErro}</p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={onRecarregarGaleria}
              >
                Tentar carregar galeria novamente
              </Button>
            </div>
          ) : (
            <BrinquedoGaleriaSalva imagens={galeriaImagens ?? []} />
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="primary"
              loading={enviandoFotos}
              disabled={
                enviandoFotos ||
                galeriaCarregando ||
                Boolean(galeriaErro) ||
                !podeReenviar
              }
              onClick={onReenviar}
            >
              Conferi a galeria e reenviar fotos
            </Button>
            {onConcluirSemReenviar ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={onConcluirSemReenviar}
              >
                Concluir sem reenviar
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      {avisoFotos ? <p className="mt-3 text-xs text-amber-800">{avisoFotos}</p> : null}
    </div>
  );
}
