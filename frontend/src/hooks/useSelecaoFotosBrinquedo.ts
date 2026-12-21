import { useCallback, useMemo, useState } from "react";

export type FotoPendente = {
  chave: string;
  arquivo: File;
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

export function useSelecaoFotosBrinquedo({
  principalPadrao = true,
}: OpcoesSelecaoFotos = {}) {
  const [estado, setEstado] = useState<EstadoSelecao>({
    fotos: [],
    principalChave: null,
  });

  const adicionarArquivos = useCallback(
    (arquivos: FileList | File[] | null) => {
      const lista = Array.from(arquivos ?? []);
      if (lista.length === 0) return;

      setEstado((atual) => {
        const chavesExistentes = new Set(atual.fotos.map((foto) => foto.chave));
        const novasFotos: FotoPendente[] = [];

        lista.forEach((arquivo) => {
          const chave = chaveFotoBrinquedo(arquivo);
          if (chavesExistentes.has(chave)) return;
          chavesExistentes.add(chave);
          novasFotos.push({ chave, arquivo });
        });

        if (novasFotos.length === 0) return atual;

        const fotos = [...atual.fotos, ...novasFotos];
        let principalChave = atual.principalChave;

        if (principalChave && !fotos.some((foto) => foto.chave === principalChave)) {
          principalChave = null;
        }

        if (!principalChave && principalPadrao) {
          principalChave = fotos[0]?.chave ?? null;
        }

        return { fotos, principalChave };
      });
    },
    [principalPadrao],
  );

  const removerFoto = useCallback(
    (chave: string) => {
      setEstado((atual) => {
        const fotos = atual.fotos.filter((foto) => foto.chave !== chave);
        if (fotos.length === atual.fotos.length) return atual;

        let principalChave = atual.principalChave;
        if (principalChave === chave) {
          principalChave = principalPadrao ? (fotos[0]?.chave ?? null) : null;
        }

        return { fotos, principalChave };
      });
    },
    [principalPadrao],
  );

  const definirPrincipal = useCallback((chave: string) => {
    setEstado((atual) => {
      if (!atual.fotos.some((foto) => foto.chave === chave)) return atual;
      if (atual.principalChave === chave) return atual;
      return { ...atual, principalChave: chave };
    });
  }, []);

  const limparSelecao = useCallback(() => {
    setEstado({ fotos: [], principalChave: null });
  }, []);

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
