import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export type FotoPendente = {
  chave: string;
  arquivo: File;
  url: string;
};

type EstadoSelecao = {
  fotos: FotoPendente[];
  principalChave: string | null;
};

type OpcoesSelecaoFotos = {
  principalPadrao?: boolean;
};

export function chaveFotoBrinquedo(arquivo: File): string {
  return `${arquivo.name}::${arquivo.size}::${arquivo.lastModified}`;
}

const ESTADO_INICIAL: EstadoSelecao = {
  fotos: [],
  principalChave: null,
};

export function useSelecaoFotosBrinquedo({
  principalPadrao = true,
}: OpcoesSelecaoFotos = {}) {
  const estadoRef = useRef<EstadoSelecao>(ESTADO_INICIAL);
  const [estado, setEstado] = useState<EstadoSelecao>(ESTADO_INICIAL);
  const montagemRef = useRef(0);

  const aplicarEstado = useCallback((proximo: EstadoSelecao) => {
    estadoRef.current = proximo;
    setEstado(proximo);
  }, []);

  useEffect(() => {
    const montagem = ++montagemRef.current;
    return () => {
      const fotosParaRevogar = estadoRef.current.fotos;
      queueMicrotask(() => {
        if (montagemRef.current !== montagem) return;
        fotosParaRevogar.forEach((foto) => URL.revokeObjectURL(foto.url));
      });
    };
  }, []);

  const adicionarArquivos = useCallback(
    (arquivos: FileList | File[] | null) => {
      const lista = Array.from(arquivos ?? []);
      if (lista.length === 0) return;

      const atual = estadoRef.current;
      const chavesExistentes = new Set(atual.fotos.map((foto) => foto.chave));
      const novasFotos: FotoPendente[] = [];

      lista.forEach((arquivo) => {
        const chave = chaveFotoBrinquedo(arquivo);
        if (chavesExistentes.has(chave)) return;
        chavesExistentes.add(chave);
        novasFotos.push({
          chave,
          arquivo,
          url: URL.createObjectURL(arquivo),
        });
      });

      if (novasFotos.length === 0) return;

      const fotos = [...atual.fotos, ...novasFotos];
      let principalChave = atual.principalChave;

      if (principalChave && !fotos.some((foto) => foto.chave === principalChave)) {
        principalChave = null;
      }

      if (!principalChave && principalPadrao) {
        principalChave = fotos[0]?.chave ?? null;
      }

      aplicarEstado({ fotos, principalChave });
    },
    [aplicarEstado, principalPadrao],
  );

  const removerFoto = useCallback(
    (chave: string) => {
      const atual = estadoRef.current;
      const fotoRemovida = atual.fotos.find((foto) => foto.chave === chave);
      if (!fotoRemovida) return;

      URL.revokeObjectURL(fotoRemovida.url);
      const fotos = atual.fotos.filter((foto) => foto.chave !== chave);
      let principalChave = atual.principalChave;

      if (principalChave === chave) {
        principalChave = principalPadrao ? (fotos[0]?.chave ?? null) : null;
      }

      aplicarEstado({ fotos, principalChave });
    },
    [aplicarEstado, principalPadrao],
  );

  const definirPrincipal = useCallback(
    (chave: string) => {
      const atual = estadoRef.current;
      if (!atual.fotos.some((foto) => foto.chave === chave)) return;
      if (atual.principalChave === chave) return;
      aplicarEstado({ ...atual, principalChave: chave });
    },
    [aplicarEstado],
  );

  const limparSelecao = useCallback(() => {
    estadoRef.current.fotos.forEach((foto) => URL.revokeObjectURL(foto.url));
    aplicarEstado({ fotos: [], principalChave: null });
  }, [aplicarEstado]);

  const valor = useMemo(
    () => ({
      fotos: estado.fotos,
      principalChave: estado.principalChave,
      adicionarArquivos,
      removerFoto,
      definirPrincipal,
      limparSelecao,
    }),
    [
      estado.fotos,
      estado.principalChave,
      adicionarArquivos,
      removerFoto,
      definirPrincipal,
      limparSelecao,
    ],
  );

  return valor;
}
