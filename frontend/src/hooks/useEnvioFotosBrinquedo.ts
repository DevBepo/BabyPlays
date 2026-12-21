import { useCallback, useRef, useState } from "react";

import { isApiError } from "@/lib/api-error";
import {
  definirImagemPrincipalBrinquedo,
  obterBrinquedo,
  uploadImagensBrinquedo,
} from "@/services/catalogo";
import type { FotoPendente } from "@/hooks/useSelecaoFotosBrinquedo";
import type { ImagemBrinquedo } from "@/types/catalogo";

export type ResultadoEnvioFotos =
  | "sucesso"
  | "rejeitado"
  | "incerto"
  | "principal-pendente"
  | "ignorado";

type OpcoesEnvioFotos = {
  fotos: FotoPendente[];
  principalChave: string | null;
  limparSelecao: () => void;
};

function ehRejeicaoValidada(error: unknown): error is {
  status: number;
  message: string;
  fieldErrors?: Record<string, string[]>;
} {
  return (
    isApiError(error) &&
    error.status >= 400 &&
    error.status < 500 &&
    error.status !== 408
  );
}

export function useEnvioFotosBrinquedo({
  fotos,
  principalChave,
  limparSelecao,
}: OpcoesEnvioFotos) {
  const [enviandoFotos, setEnviandoFotos] = useState(false);
  const [erroFotos, setErroFotos] = useState<string | null>(null);
  const [avisoFotos, setAvisoFotos] = useState<string | null>(null);
  const [resultadoIncerto, setResultadoIncerto] = useState(false);
  const [galeriaImagens, setGaleriaImagens] = useState<ImagemBrinquedo[] | null>(
    null,
  );
  const [galeriaCarregando, setGaleriaCarregando] = useState(false);
  const [galeriaErro, setGaleriaErro] = useState<string | null>(null);
  const enviandoRef = useRef(false);

  const recarregarGaleria = useCallback(async (brinquedoId: number) => {
    setGaleriaCarregando(true);
    setGaleriaErro(null);

    try {
      const brinquedo = await obterBrinquedo(brinquedoId);
      setGaleriaImagens(brinquedo.imagens ?? []);
      return true;
    } catch (error) {
      setGaleriaErro(
        isApiError(error)
          ? error.message
          : "Nao foi possivel carregar a galeria do brinquedo.",
      );
      return false;
    } finally {
      setGaleriaCarregando(false);
    }
  }, []);

  const [principalPendenteId, setPrincipalPendenteId] = useState<number | null>(null);

  const definirPrincipal = useCallback(
    async (brinquedoId: number, imagemId: number): Promise<ResultadoEnvioFotos> => {
      try {
        await definirImagemPrincipalBrinquedo(brinquedoId, imagemId);
        setPrincipalPendenteId(null);
        setAvisoFotos(null);
        return "sucesso";
      } catch (error) {
        setPrincipalPendenteId(imagemId);
        setAvisoFotos(
          isApiError(error)
            ? `As fotos foram salvas, mas nao foi possivel definir a principal: ${error.message}`
            : "As fotos foram salvas, mas nao foi possivel definir a foto principal.",
        );
        return "principal-pendente";
      }
    },
    [],
  );

  const enviarFotos = useCallback(
    async (brinquedoId: number): Promise<ResultadoEnvioFotos> => {
      if (enviandoRef.current) {
        return "ignorado";
      }

      if (principalPendenteId === null && fotos.length === 0) {
        setErroFotos(null);
        return "sucesso";
      }

      enviandoRef.current = true;
      setEnviandoFotos(true);
      setErroFotos(null);

      const indicePrincipal = principalChave
        ? fotos.findIndex((foto) => foto.chave === principalChave)
        : -1;
      const arquivos = fotos.map((foto) => foto.arquivo);

      try {
        if (principalPendenteId !== null) {
          return await definirPrincipal(brinquedoId, principalPendenteId);
        }

        const resposta = await uploadImagensBrinquedo(
          brinquedoId,
          arquivos,
          indicePrincipal === 0,
        );

        setResultadoIncerto(false);

        limparSelecao();
        setGaleriaImagens(null);
        setGaleriaErro(null);

        const principal = resposta.imagens?.[indicePrincipal];
        if (principal && !principal.principal) {
          return await definirPrincipal(brinquedoId, principal.id);
        }
        return "sucesso";
      } catch (error) {
        if (ehRejeicaoValidada(error)) {
          const detalheCampo = error.fieldErrors
            ? Object.values(error.fieldErrors).flat()[0]
            : undefined;
          setResultadoIncerto(false);
          setErroFotos(detalheCampo ?? error.message);
          return "rejeitado";
        }

        setResultadoIncerto(true);
        setErroFotos(
          "Nao foi possivel confirmar se as fotos foram salvas. Confira a galeria do brinquedo antes de tentar novamente.",
        );
        void recarregarGaleria(brinquedoId);
        return "incerto";
      } finally {
        enviandoRef.current = false;
        setEnviandoFotos(false);
      }
    },
    [fotos, principalChave, limparSelecao, recarregarGaleria, principalPendenteId, definirPrincipal],
  );

  const limparEstadoEnvio = useCallback(() => {
    setErroFotos(null);
    setAvisoFotos(null);
    setPrincipalPendenteId(null);
    setResultadoIncerto(false);
    setGaleriaImagens(null);
    setGaleriaErro(null);
    setGaleriaCarregando(false);
  }, []);

  return {
    enviandoFotos,
    erroFotos,
    avisoFotos,
    principalPendente: principalPendenteId !== null,
    pendenciaFotos: erroFotos !== null || resultadoIncerto || principalPendenteId !== null,
    resultadoIncerto,
    galeriaImagens,
    galeriaCarregando,
    galeriaErro,
    enviarFotos,
    recarregarGaleria,
    limparEstadoEnvio,
  };
}
