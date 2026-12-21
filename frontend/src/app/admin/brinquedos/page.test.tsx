import { StrictMode } from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import ListaBrinquedosAdmin from "./page";
import {
  instalarFetchControlado,
  requisicoesPorCaminho,
} from "@/test-utils/http";

vi.mock("next/image", () => ({
  default: ({
    src,
    alt,
    fill: _fill,
    ...props
  }: {
    src: string;
    alt: string;
    fill?: boolean;
  }) => <img src={src} alt={alt} {...props} />,
}));

function arquivo(nome: string, ultimaModificacao = 1000) {
  return new File(["conteudo"], nome, {
    type: "image/jpeg",
    lastModified: ultimaModificacao,
  });
}

function configurarFetchInicial() {
  return instalarFetchControlado((requisicao) => {
    const url = new URL(requisicao.url);
    if (requisicao.method === "GET" && url.pathname === "/api/categorias/") {
      return { body: [] };
    }
    if (requisicao.method === "GET" && url.pathname === "/api/brinquedos/") {
      return { body: [] };
    }
    return undefined;
  });
}

describe("Admin de brinquedos - cadastro rapido", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it("compartilha selecao cumulativa, ordem, principal e URLs em StrictMode", async () => {
    configurarFetchInicial();
    const usuario = userEvent.setup();
    const { unmount } = render(
      <StrictMode>
        <ListaBrinquedosAdmin />
      </StrictMode>,
    );

    await screen.findByText("Nenhum brinquedo cadastrado");
    await usuario.click(screen.getAllByRole("button", { name: "Novo Brinquedo" })[0]);

    const entrada = await screen.findByLabelText("Adicionar fotos");
    await usuario.upload(entrada, [arquivo("A.jpg", 1), arquivo("B.jpg", 2)]);
    await usuario.upload(entrada, [arquivo("B.jpg", 2), arquivo("C.jpg", 3)]);

    const lista = screen.getByRole("list", { name: "Fotos selecionadas" });
    const itens = within(lista).getAllByRole("listitem");
    expect(itens).toHaveLength(3);
    expect(itens[0]).toHaveAccessibleName(/A\.jpg/);
    expect(itens[1]).toHaveAccessibleName(/B\.jpg/);
    expect(itens[2]).toHaveAccessibleName(/C\.jpg/);
    expect(within(itens[0]).getByText("Principal")).toBeInTheDocument();

    await usuario.click(within(itens[1]).getByRole("button", { name: /Remover/ }));
    const restantes = within(
      screen.getByRole("list", { name: "Fotos selecionadas" }),
    ).getAllByRole("listitem");
    expect(restantes).toHaveLength(2);
    expect(restantes[0]).toHaveAccessibleName(/A\.jpg/);
    expect(restantes[1]).toHaveAccessibleName(/C\.jpg/);

    await usuario.click(
      within(restantes[1]).getByRole("button", { name: "Tornar principal" }),
    );
    const finais = within(
      screen.getByRole("list", { name: "Fotos selecionadas" }),
    ).getAllByRole("listitem");
    expect(within(finais[1]).getByText("Principal")).toBeInTheDocument();
    expect(within(finais[0]).queryByText("Principal")).not.toBeInTheDocument();

    const urlsCriadas = vi
      .mocked(URL.createObjectURL)
      .mock.results.map((resultado) => resultado.value);
    const urlsRevogadas = vi.mocked(URL.revokeObjectURL).mock.calls.map(([url]) => url);

    unmount();

    await waitFor(() => {
      const todasRevogadas = vi
        .mocked(URL.revokeObjectURL)
        .mock.calls.map(([url]) => url);
      expect(new Set(todasRevogadas)).toEqual(new Set(urlsCriadas));
      expect(urlsRevogadas.length).toBeGreaterThan(0);
    });
  });

  it("mantem as imagens salvas ao editar e inicia novo cadastro limpo", async () => {
    const fetchControlado = instalarFetchControlado((requisicao) => {
      const url = new URL(requisicao.url);
      if (requisicao.method === "GET" && url.pathname === "/api/categorias/") {
        return { body: [] };
      }
      if (requisicao.method === "GET" && url.pathname === "/api/brinquedos/") {
        return {
          body: [
            {
              id: 7,
              nome: "Cadeira",
              descricao: "Cadeira infantil",
              idade_minima_meses: null,
              idade_maxima_meses: null,
              preco_aluguel: "10.00",
              preco_diaria: "10.00",
              preco_3_dias: null,
              preco_15_dias: null,
              preco_30_dias: null,
              permite_diaria: true,
              periodos_disponiveis: [],
              ativo: true,
              categoria: null,
              imagem_principal: {
                id: 21,
                url: "http://127.0.0.1:8000/media/principal.jpg",
                alt_text: "Principal salva",
                principal: true,
                ordem: 1,
              },
              imagens: [
                {
                  id: 21,
                  url: "http://127.0.0.1:8000/media/principal.jpg",
                  alt_text: "Principal salva",
                  principal: true,
                  ordem: 1,
                },
              ],
            },
          ],
        };
      }
      return undefined;
    });

    const usuario = userEvent.setup();
    render(<ListaBrinquedosAdmin />);

    await screen.findByText("Cadeira");
    await usuario.click(screen.getByRole("button", { name: "Editar" }));

    expect(await screen.findByAltText("Imagem atual do brinquedo")).toBeInTheDocument();

    const entrada = screen.getByLabelText("Adicionar fotos");
    await usuario.upload(entrada, [arquivo("Nova.jpg", 5)]);

    const lista = screen.getByRole("list", { name: "Fotos selecionadas" });
    expect(within(lista).getByRole("listitem")).toHaveAccessibleName(/Nova\.jpg/);
    expect(screen.getByAltText("Imagem atual do brinquedo")).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Galeria salva do brinquedo" })).toBeInTheDocument();

    await usuario.click(screen.getByRole("button", { name: "Cancelar" }));
    await usuario.click(screen.getAllByRole("button", { name: "Novo Brinquedo" })[0]);
    await waitFor(() => {
      expect(screen.getByLabelText("Adicionar fotos")).toBeInTheDocument();
    });
    expect(screen.queryByRole("list", { name: "Fotos selecionadas" })).not.toBeInTheDocument();
    expect(fetchControlado.registros.length).toBeGreaterThan(0);
    expect(requisicoesPorCaminho(fetchControlado.registros, "POST", "/api/brinquedos/")).toHaveLength(0);

    expect(screen.getByLabelText("Adicionar fotos")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Fotos selecionadas" })).not.toBeInTheDocument();
    expect(fetchControlado.registros.length).toBeGreaterThan(0);
    expect(requisicoesPorCaminho(fetchControlado.registros, "POST", "/api/brinquedos/")).toHaveLength(0);
  });
});
