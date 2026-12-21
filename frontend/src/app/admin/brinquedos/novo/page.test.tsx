import { StrictMode } from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import NovoBrinquedo from "./page";
import { instalarFetchControlado } from "@/test-utils/http";

const routerPush = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: routerPush }),
}));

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

function configurarFetch() {
  return instalarFetchControlado((requisicao) => {
    const url = new URL(requisicao.url);
    if (requisicao.method === "GET" && url.pathname === "/api/categorias/") {
      return { body: [] };
    }
    return undefined;
  });
}

describe("Novo brinquedo - selecao de fotos", () => {
  beforeEach(() => {
    routerPush.mockReset();
  });

  it("compartilha selecao cumulativa, ordem, principal e URLs em StrictMode", async () => {
    configurarFetch();
    const usuario = userEvent.setup();
    const { unmount } = render(
      <StrictMode>
        <NovoBrinquedo />
      </StrictMode>,
    );

    const entrada = await screen.findByLabelText("Adicionar fotos");
    const fotoA = arquivo("A.jpg", 1);
    const fotoB = arquivo("B.jpg", 2);
    const fotoC = arquivo("C.jpg", 3);

    await usuario.upload(entrada, [fotoA, fotoB]);
    await usuario.upload(entrada, [fotoB, fotoC]);

    const lista = screen.getByRole("list", { name: "Fotos selecionadas" });
    const itens = within(lista).getAllByRole("listitem");
    expect(itens).toHaveLength(3);
    expect(itens[0]).toHaveAccessibleName(/A\.jpg/);
    expect(itens[1]).toHaveAccessibleName(/B\.jpg/);
    expect(itens[2]).toHaveAccessibleName(/C\.jpg/);
    expect(within(itens[0]).getByText("Principal")).toBeInTheDocument();

    await usuario.click(within(itens[1]).getByRole("button", { name: /Remover/ }));

    const itensDepoisDeRemover = within(
      screen.getByRole("list", { name: "Fotos selecionadas" }),
    ).getAllByRole("listitem");
    expect(itensDepoisDeRemover).toHaveLength(2);
    expect(itensDepoisDeRemover[0]).toHaveAccessibleName(/A\.jpg/);
    expect(itensDepoisDeRemover[1]).toHaveAccessibleName(/C\.jpg/);

    await usuario.click(
      within(itensDepoisDeRemover[1]).getByRole("button", { name: "Tornar principal" }),
    );

    const itensFinais = within(
      screen.getByRole("list", { name: "Fotos selecionadas" }),
    ).getAllByRole("listitem");
    expect(within(itensFinais[1]).getByText("Principal")).toBeInTheDocument();
    expect(within(itensFinais[0]).queryByText("Principal")).not.toBeInTheDocument();

    const criarUrl = vi.mocked(URL.createObjectURL);
    const revogarUrl = vi.mocked(URL.revokeObjectURL);
    const urlsCriadas = criarUrl.mock.results.map((resultado) => resultado.value);
    const urlsRevogadas = revogarUrl.mock.calls.map(([url]) => url);
    const urlsAtivas = urlsCriadas.filter((url) => !urlsRevogadas.includes(url));

    await waitFor(() => {
      const imagens = screen.getAllByRole("img");
      expect(imagens).toHaveLength(2);
      expect(new Set(imagens.map((imagem) => imagem.getAttribute("src")))).toEqual(
        new Set(urlsAtivas),
      );
    });

    unmount();

    await waitFor(() => {
      const todasRevogadas = vi.mocked(URL.revokeObjectURL).mock.calls.map(([url]) => url);
      expect(new Set(todasRevogadas)).toEqual(new Set(urlsCriadas));
    });
  });
});
