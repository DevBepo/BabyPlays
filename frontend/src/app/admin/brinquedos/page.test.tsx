import { StrictMode } from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import ListaBrinquedosAdmin from "./page";
import {
  arquivosDoFormData,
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

function brinquedoCriadoResposta(id: number) {
  return {
    id,
    nome: "Brinquedo rapido",
    descricao: "",
    categoria: null,
    preco_aluguel: "10.00",
    preco_diaria: null,
    preco_3_dias: null,
    preco_15_dias: null,
    preco_30_dias: null,
    ativo: true,
    indisponivel_catalogo: false,
    data_cadastro: "2026-12-21T00:00:00Z",
    quantidade_disponivel: 0,
  };
}

function uploadResposta(ids: number[]) {
  return {
    mensagem: "Imagens salvas com sucesso!",
    id: ids[0],
    url: `http://127.0.0.1:8000/media/${ids[0]}.jpg`,
    imagens: ids.map((id, indice) => ({
      id,
      url: `http://127.0.0.1:8000/media/${id}.jpg`,
      alt_text: "",
      principal: indice === 0,
      ordem: indice + 1,
    })),
  };
}

function brinquedoComGaleria(id: number) {
  return {
    ...brinquedoCriadoResposta(id),
    idade_minima_meses: null,
    idade_maxima_meses: null,
    permite_diaria: false,
    periodos_disponiveis: [],
    imagem_principal: {
      id: 501,
      url: "http://127.0.0.1:8000/media/501.jpg",
      alt_text: "Foto salva",
      principal: true,
      ordem: 1,
    },
    imagens: [
      {
        id: 501,
        url: "http://127.0.0.1:8000/media/501.jpg",
        alt_text: "Foto salva",
        principal: true,
        ordem: 1,
      },
    ],
  };
}

async function abrirFormularioNovo(
  usuario: ReturnType<typeof userEvent.setup>,
) {
  render(<ListaBrinquedosAdmin />);
  await screen.findByText("Nenhum brinquedo cadastrado");
  await usuario.click(screen.getAllByRole("button", { name: "Novo Brinquedo" })[0]);
  await usuario.type(await screen.findByLabelText("Nome *"), "Brinquedo rapido");
  return screen.getByLabelText("Adicionar fotos");
}

describe("Admin de brinquedos - cadastro rapido", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it("retoma apenas a definicao da principal pelo ID persistido", async () => {
    let tentativas = 0;
    const fetchControlado = instalarFetchControlado((requisicao) => {
      const { pathname } = new URL(requisicao.url);
      if (requisicao.method === "GET") return { body: [] };
      if (pathname === "/api/brinquedos/") {
        return { status: 201, body: brinquedoCriadoResposta(10) };
      }
      if (pathname === "/api/brinquedos/10/imagens/") {
        return { status: 201, body: uploadResposta([101, 102]) };
      }
      if (pathname === "/api/brinquedos/10/imagens/102/principal/") {
        tentativas += 1;
        if (tentativas === 1) return { status: 500, body: {} };
        return { body: { id: 102, principal: true } };
      }
      return undefined;
    });

    const usuario = userEvent.setup();
    const entrada = await abrirFormularioNovo(usuario);
    await usuario.upload(entrada, [arquivo("A.jpg", 1), arquivo("B.jpg", 2)]);
    const itens = within(screen.getByRole("list", { name: "Fotos selecionadas" })).getAllByRole("listitem");
    await usuario.click(within(itens[1]).getByRole("button", { name: "Tornar principal" }));
    await usuario.click(screen.getByRole("button", { name: "Criar brinquedo" }));

    expect(await screen.findByText(/As fotos foram salvas/)).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Fotos selecionadas" })).toBeNull();
    await usuario.click(screen.getByRole("button", { name: "Tentar definir principal novamente" }));
    await waitFor(() => expect(screen.queryByLabelText("Adicionar fotos")).toBeNull());
    expect(tentativas).toBe(2);
    expect(requisicoesPorCaminho(fetchControlado.registros, "POST", "/api/brinquedos/")).toHaveLength(1);
    expect(requisicoesPorCaminho(fetchControlado.registros, "POST", "/api/brinquedos/10/imagens/")).toHaveLength(1);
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

    vi.spyOn(window, "confirm").mockReturnValue(true);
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

  it("rejeita lote e reenvia fotos para o mesmo brinquedo", async () => {
    let envios = 0;
    let concluir!: () => void;
    const pendente = new Promise<void>((resolve) => { concluir = resolve; });
    const fetchControlado = instalarFetchControlado((requisicao) => {
      const url = new URL(requisicao.url);
      if (requisicao.method === "GET" && url.pathname === "/api/categorias/") {
        return { body: [] };
      }
      if (requisicao.method === "GET" && url.pathname === "/api/brinquedos/") {
        return { body: [] };
      }
      if (requisicao.method === "POST" && url.pathname === "/api/brinquedos/") {
        return { status: 201, body: brinquedoCriadoResposta(10) };
      }
      if (requisicao.method === "POST" && url.pathname === "/api/brinquedos/10/imagens/") {
        envios += 1;
        if (envios === 1) {
          return {
            status: 400,
            body: { imagem: ["Arquivo invalido. Envie uma imagem real."] },
          };
        }
        return pendente.then(() => ({ status: 201, body: uploadResposta([101]) }));
      }
      if (requisicao.method === "PATCH" && url.pathname === "/api/brinquedos/10/") {
        return { body: brinquedoCriadoResposta(10) };
      }
      return undefined;
    });

    const usuario = userEvent.setup();
    const entrada = await abrirFormularioNovo(usuario);
    await usuario.upload(entrada, [arquivo("A.jpg", 1)]);
    await usuario.click(screen.getByRole("button", { name: "Criar brinquedo" }));

    expect(
      await screen.findByText(/Arquivo invalido\. Envie uma imagem real\./),
    ).toBeInTheDocument();
    expect(screen.getByText(/Brinquedo #10 criado/)).toBeInTheDocument();
    const nome = screen.getByLabelText("Nome *");
    await usuario.clear(nome);
    await usuario.type(nome, "Nome corrigido");
    const salvar = screen.getByRole("button", { name: "Salvar alteracoes" });
    await usuario.click(salvar);
    await waitFor(() => expect(salvar).toBeEnabled());
    const patches = requisicoesPorCaminho(fetchControlado.registros, "PATCH", "/api/brinquedos/10/");
    expect(patches).toHaveLength(1);
    expect(JSON.stringify(patches[0].body)).toContain("Nome corrigido");
    expect(envios).toBe(1);
    await usuario.click(screen.getByRole("button", { name: "Reenviar fotos" }));
    expect(entrada).toBeDisabled();
    expect(salvar).toBeDisabled();
    concluir();

    await waitFor(() => {
      expect(screen.queryByLabelText("Adicionar fotos")).not.toBeInTheDocument();
    });
    expect(
      requisicoesPorCaminho(fetchControlado.registros, "POST", "/api/brinquedos/"),
    ).toHaveLength(1);
    const enviosFeitos = requisicoesPorCaminho(
      fetchControlado.registros,
      "POST",
      "/api/brinquedos/10/imagens/",
    );
    expect(enviosFeitos).toHaveLength(2);
    expect(arquivosDoFormData(enviosFeitos[0].body)).toEqual(["A.jpg"]);
    expect(arquivosDoFormData(enviosFeitos[1].body)).toEqual(["A.jpg"]);
  });

  it("recarrega a galeria e aguarda conferencia quando a resposta do upload se perde", async () => {
    let envios = 0;
    const fetchControlado = instalarFetchControlado((requisicao) => {
      const url = new URL(requisicao.url);
      if (requisicao.method === "GET" && url.pathname === "/api/categorias/") {
        return { body: [] };
      }
      if (requisicao.method === "GET" && url.pathname === "/api/brinquedos/") {
        return { body: [] };
      }
      if (requisicao.method === "POST" && url.pathname === "/api/brinquedos/") {
        return { status: 201, body: brinquedoCriadoResposta(10) };
      }
      if (requisicao.method === "POST" && url.pathname === "/api/brinquedos/10/imagens/") {
        envios += 1;
        if (envios === 1) {
          return { networkError: true };
        }
        return { status: 201, body: uploadResposta([101]) };
      }
      if (requisicao.method === "GET" && url.pathname === "/api/brinquedos/10/") {
        return { body: brinquedoComGaleria(10) };
      }
      return undefined;
    });

    const usuario = userEvent.setup();
    const entrada = await abrirFormularioNovo(usuario);
    await usuario.upload(entrada, [arquivo("A.jpg", 1)]);
    await usuario.click(screen.getByRole("button", { name: "Criar brinquedo" }));

    expect(
      await screen.findByText(/Nao foi possivel confirmar se as fotos foram salvas/),
    ).toBeInTheDocument();
    const galeria = await screen.findByRole("list", { name: "Galeria salva do brinquedo" });
    expect(within(galeria).getByRole("listitem")).toHaveAccessibleName(/Foto salva 1/);
    expect(
      requisicoesPorCaminho(fetchControlado.registros, "POST", "/api/brinquedos/10/imagens/"),
    ).toHaveLength(1);
    expect(
      requisicoesPorCaminho(fetchControlado.registros, "GET", "/api/brinquedos/10/"),
    ).toHaveLength(1);

    await usuario.click(
      screen.getByRole("button", { name: "Conferi a galeria e reenviar fotos" }),
    );

    await waitFor(() => {
      expect(screen.queryByLabelText("Adicionar fotos")).not.toBeInTheDocument();
    });
    expect(
      requisicoesPorCaminho(fetchControlado.registros, "POST", "/api/brinquedos/10/imagens/"),
    ).toHaveLength(2);
  });

  it("repete somente a leitura quando a listagem fica indisponivel apos salvar", async () => {
    let leiturasLista = 0;
    const fetchControlado = instalarFetchControlado((requisicao) => {
      const url = new URL(requisicao.url);
      if (requisicao.method === "GET" && url.pathname === "/api/categorias/") {
        return { body: [] };
      }
      if (requisicao.method === "GET" && url.pathname === "/api/brinquedos/") {
        leiturasLista += 1;
        if (leiturasLista === 2) {
          return { status: 500, body: { detail: "Servico indisponivel." } };
        }
        return { body: [] };
      }
      if (requisicao.method === "POST" && url.pathname === "/api/brinquedos/") {
        return { status: 201, body: brinquedoCriadoResposta(10) };
      }
      if (requisicao.method === "POST" && url.pathname === "/api/brinquedos/10/imagens/") {
        return { status: 201, body: uploadResposta([101]) };
      }
      return undefined;
    });

    const usuario = userEvent.setup();
    const entrada = await abrirFormularioNovo(usuario);
    await usuario.upload(entrada, [arquivo("A.jpg", 1)]);
    await usuario.click(screen.getByRole("button", { name: "Criar brinquedo" }));

    expect(
      await screen.findByText(/Nao foi possivel atualizar a listagem|nao foi possivel atualizar a listagem/i),
    ).toBeInTheDocument();
    await usuario.click(screen.getByRole("button", { name: "Atualizar listagem" }));

    await waitFor(() => {
      expect(screen.queryByLabelText("Adicionar fotos")).not.toBeInTheDocument();
    });
    expect(
      requisicoesPorCaminho(fetchControlado.registros, "POST", "/api/brinquedos/"),
    ).toHaveLength(1);
    expect(
      requisicoesPorCaminho(fetchControlado.registros, "POST", "/api/brinquedos/10/imagens/"),
    ).toHaveLength(1);
    expect(
      requisicoesPorCaminho(fetchControlado.registros, "GET", "/api/brinquedos/"),
    ).toHaveLength(3);
  });

  it("avisa ao descartar fotos de brinquedo criado e limpa o estado ao iniciar outro", async () => {
    let criacoes = 0;
    const fetchControlado = instalarFetchControlado((requisicao) => {
      const url = new URL(requisicao.url);
      if (requisicao.method === "GET" && url.pathname === "/api/categorias/") {
        return { body: [] };
      }
      if (requisicao.method === "GET" && url.pathname === "/api/brinquedos/") {
        return { body: [] };
      }
      if (requisicao.method === "POST" && url.pathname === "/api/brinquedos/") {
        criacoes += 1;
        return { status: 201, body: brinquedoCriadoResposta(criacoes === 1 ? 10 : 11) };
      }
      if (requisicao.method === "POST" && url.pathname === "/api/brinquedos/10/imagens/") {
        return { status: 400, body: { imagem: ["Imagem rejeitada."] } };
      }
      if (requisicao.method === "POST" && url.pathname === "/api/brinquedos/11/imagens/") {
        return { status: 201, body: uploadResposta([201]) };
      }
      return undefined;
    });
    const confirmar = vi.spyOn(window, "confirm");

    const usuario = userEvent.setup();
    const entrada = await abrirFormularioNovo(usuario);
    await usuario.upload(entrada, [arquivo("A.jpg", 1)]);
    await usuario.click(screen.getByRole("button", { name: "Criar brinquedo" }));
    await screen.findByText(/Imagem rejeitada\./);

    confirmar.mockReturnValueOnce(false);
    await usuario.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(confirmar).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Brinquedo #10 criado/)).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Fotos selecionadas" })).toBeInTheDocument();

    confirmar.mockReturnValueOnce(true);
    await usuario.click(screen.getByRole("button", { name: "Cancelar" }));
    await usuario.click(screen.getAllByRole("button", { name: "Novo Brinquedo" })[0]);
    expect(await screen.findByLabelText("Nome *")).toHaveValue("");
    expect(screen.queryByRole("list", { name: "Fotos selecionadas" })).not.toBeInTheDocument();
    expect(screen.queryByText(/Brinquedo #10 criado/)).not.toBeInTheDocument();

    await usuario.type(screen.getByLabelText("Nome *"), "Outro brinquedo");
    await usuario.upload(screen.getByLabelText("Adicionar fotos"), [arquivo("Nova.jpg", 9)]);
    await usuario.click(screen.getByRole("button", { name: "Criar brinquedo" }));

    await waitFor(() => {
      expect(screen.queryByLabelText("Adicionar fotos")).not.toBeInTheDocument();
    });
    expect(
      requisicoesPorCaminho(fetchControlado.registros, "POST", "/api/brinquedos/"),
    ).toHaveLength(2);
    expect(
      requisicoesPorCaminho(fetchControlado.registros, "POST", "/api/brinquedos/11/imagens/"),
    ).toHaveLength(1);
    expect(
      requisicoesPorCaminho(fetchControlado.registros, "POST", "/api/brinquedos/10/imagens/"),
    ).toHaveLength(1);
  });
});
