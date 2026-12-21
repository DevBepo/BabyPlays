"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { BrinquedoEnvioFotosAviso } from "@/components/admin/BrinquedoEnvioFotosAviso";
import { BrinquedoFotosSelecao } from "@/components/admin/BrinquedoFotosSelecao";
import { InlineCategoryModal } from "@/components/admin/InlineCategoryModal";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Checkbox } from "@/components/ui/Checkbox";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { Textarea } from "@/components/ui/TextArea";
import { atualizarBrinquedo, criarBrinquedo, listarCategorias } from "@/services/catalogo";
import { getApiFieldError, isApiError } from "@/lib/api-error";
import { confirmarDescarteFotos } from "@/lib/brinquedo-fotos";
import { useEnvioFotosBrinquedo } from "@/hooks/useEnvioFotosBrinquedo";
import { useSelecaoFotosBrinquedo } from "@/hooks/useSelecaoFotosBrinquedo";
import {
  idadeFormParaMeses,
  type IdadeUnidade,
} from "@/lib/idade-recomendada";
import type { ApiFieldErrors } from "@/types/api";
import type { CategoriaCatalogo } from "@/types/catalogo";

const IDADE_UNIDADE_OPTIONS: Array<{ value: IdadeUnidade; label: string }> = [
  { value: "meses", label: "meses" },
  { value: "anos", label: "anos" },
];

export default function NovoBrinquedo() {
  const router = useRouter();
  const [cadastroAtualizado, setCadastroAtualizado] = useState(false);
  const [loading, setLoading] = useState(false);
  const [categoriasLoading, setCategoriasLoading] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<ApiFieldErrors | undefined>();
  const [categorias, setCategorias] = useState<CategoriaCatalogo[]>([]);
  const [categoriaModalAberta, setCategoriaModalAberta] = useState(false);

  const [nome, setNome] = useState("");
  const [categoriaId, setCategoriaId] = useState("");
  const [precoDiaria, setPrecoDiaria] = useState("");
  const [preco3Dias, setPreco3Dias] = useState("");
  const [preco15Dias, setPreco15Dias] = useState("");
  const [preco30Dias, setPreco30Dias] = useState("");
  const [idadeMinimaValor, setIdadeMinimaValor] = useState("");
  const [idadeMinimaUnidade, setIdadeMinimaUnidade] =
    useState<IdadeUnidade>("meses");
  const [idadeMaximaValor, setIdadeMaximaValor] = useState("");
  const [idadeMaximaUnidade, setIdadeMaximaUnidade] =
    useState<IdadeUnidade>("meses");
  const [descricao, setDescricao] = useState("");
  const [ativo, setAtivo] = useState(true);
  const [indisponivelCatalogo, setIndisponivelCatalogo] = useState(false);
  const [brinquedoCriadoId, setBrinquedoCriadoId] = useState<number | null>(null);
  const salvandoRef = useRef(false);
  const selecaoFotos = useSelecaoFotosBrinquedo();
  const envioFotos = useEnvioFotosBrinquedo({
    fotos: selecaoFotos.fotos,
    principalChave: selecaoFotos.principalChave,
    limparSelecao: selecaoFotos.limparSelecao,
  });

  const categoriasOptions = categorias.map((categoria) => ({
    value: String(categoria.id),
    label: categoria.nome,
  }));

  function handleCategoriaCriada(categoria: CategoriaCatalogo) {
    setCategorias((atuais) =>
      [...atuais.filter((item) => item.id !== categoria.id), categoria].sort((a, b) =>
        a.nome.localeCompare(b.nome),
      ),
    );
    setCategoriaId(String(categoria.id));
  }

  useEffect(() => {
    let active = true;

    async function carregarCategorias() {
      setCategoriasLoading(true);
      setErro(null);

      try {
        const dados = await listarCategorias();

        if (active) {
          setCategorias(dados);
        }
      } catch {
        if (active) {
          setErro("Nao foi possivel carregar as categorias cadastradas.");
        }
      } finally {
        if (active) {
          setCategoriasLoading(false);
        }
      }
    }

    void carregarCategorias();

    return () => {
      active = false;
    };
  }, []);

  async function concluirCadastro() {
    envioFotos.limparEstadoEnvio();
    selecaoFotos.limparSelecao();
    setBrinquedoCriadoId(null);
    setErro(null);
    router.push("/admin/brinquedos");
  }

  async function reenviarFotos() {
    if (brinquedoCriadoId === null || salvandoRef.current || envioFotos.enviandoFotos) {
      return;
    }

    const resultado = await envioFotos.enviarFotos(brinquedoCriadoId);
    if (resultado === "sucesso") {
      await concluirCadastro();
    }
  }

  function concluirSemReenviar() {
    if (
      !confirmarDescarteFotos(
        selecaoFotos.fotos.length,
        brinquedoCriadoId !== null,
      )
    ) {
      return;
    }
    void concluirCadastro();
  }

  function descartarESair() {
    if (
      !confirmarDescarteFotos(
        selecaoFotos.fotos.length,
        brinquedoCriadoId !== null,
      )
    ) {
      return;
    }

    envioFotos.limparEstadoEnvio();
    selecaoFotos.limparSelecao();
    setBrinquedoCriadoId(null);
    router.push("/admin/brinquedos");
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      salvandoRef.current ||
      loading ||
      envioFotos.enviandoFotos
    ) {
      return;
    }

    salvandoRef.current = true;
    setCadastroAtualizado(false);
    setLoading(true);
    setErro(null);
    setFieldErrors(undefined);

    const payload = {
      nome,
      descricao,
      categoria: categoriaId ? Number(categoriaId) : null,
      preco_diaria: precoDiaria || null,
      preco_3_dias: preco3Dias || null,
      preco_15_dias: preco15Dias || null,
      preco_30_dias: preco30Dias || null,
      idade_minima_meses: idadeFormParaMeses(
        idadeMinimaValor,
        idadeMinimaUnidade,
      ),
      idade_maxima_meses: idadeFormParaMeses(
        idadeMaximaValor,
        idadeMaximaUnidade,
      ),
      ativo,
      indisponivel_catalogo: indisponivelCatalogo,
    };

    try {
      if (brinquedoCriadoId !== null) {
        await atualizarBrinquedo(brinquedoCriadoId, payload);
        if (envioFotos.pendenciaFotos) {
          setCadastroAtualizado(true);
        } else {
          await concluirCadastro();
        }
        return;
      }

      let novoBrinquedo;
      try {
        novoBrinquedo = await criarBrinquedo(payload);
      } catch (error: unknown) {
        if (isApiError(error)) {
          setErro(error.message);
          setFieldErrors(error.fieldErrors);
        } else {
          setErro(
            "Nao foi possivel confirmar se o brinquedo foi criado. Verifique a lista de brinquedos antes de tentar novamente.",
          );
        }
        return;
      }

      setBrinquedoCriadoId(novoBrinquedo.id);

      if (selecaoFotos.fotos.length > 0) {
        const resultado = await envioFotos.enviarFotos(novoBrinquedo.id);
        if (resultado !== "sucesso") {
          return;
        }
      }

      await concluirCadastro();
    } catch (error: unknown) {
      if (isApiError(error)) {
        setErro(error.message);
        setFieldErrors(error.fieldErrors);
      } else {
        setErro("Nao foi possivel salvar o brinquedo.");
      }
    } finally {
      salvandoRef.current = false;
      setLoading(false);
    }
  }

  return (
    <div className="w-full max-w-5xl">
      <div className="mb-6 flex flex-col gap-4 sm:mb-8 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-zinc-900">Novo brinquedo</h1>
          <p className="mt-1 text-sm text-zinc-500">
            Preencha os dados abaixo e anexe uma foto principal.
          </p>
        </div>
        <Button className="w-full sm:w-auto" type="button" variant="outline" onClick={descartarESair}>
          Voltar
        </Button>
      </div>

      {cadastroAtualizado ? <p role="status">Cadastro atualizado com sucesso.</p> : null}
      {erro ? (
        <div className="mb-6 rounded-lg border border-red-100 bg-red-50 p-4 text-red-600">
          {erro}
        </div>
      ) : null}

      {brinquedoCriadoId !== null ? (
        <div className="mb-6">
          <BrinquedoEnvioFotosAviso
            titulo={`Brinquedo #${brinquedoCriadoId} criado.`}
            erroFotos={envioFotos.erroFotos}
            avisoFotos={envioFotos.avisoFotos}
            resultadoIncerto={envioFotos.resultadoIncerto}
            galeriaImagens={envioFotos.galeriaImagens}
            galeriaCarregando={envioFotos.galeriaCarregando}
            galeriaErro={envioFotos.galeriaErro}
            enviandoFotos={envioFotos.enviandoFotos || loading}
            podeReenviar={selecaoFotos.fotos.length > 0}
            onReenviar={() => void reenviarFotos()}
            onRecarregarGaleria={() =>
              void envioFotos.recarregarGaleria(brinquedoCriadoId)
            }
            onConcluirSemReenviar={concluirSemReenviar}
          />
        </div>
      ) : null}

      <Card padding="lg">
        <form onSubmit={handleSubmit} className="flex flex-col gap-8">
          <section className="rounded-xl border border-zinc-200 bg-white p-4 sm:p-5">
            <h2 className="mb-4 border-b border-zinc-100 pb-2 text-lg font-semibold text-zinc-800">
              Imagens do brinquedo
            </h2>
            <p className="text-sm font-semibold text-zinc-900">Fotos do brinquedo</p>
            <p className="mt-1 text-xs text-zinc-500">
              Selecione em varias etapas. A foto marcada como principal aparece nos cards e na pagina inicial.
            </p>
            <div className="mt-4">
              <BrinquedoFotosSelecao
                inputId="fotos-adicionais-novo"
                fotos={selecaoFotos.fotos}
                principalChave={selecaoFotos.principalChave}
                onAdicionar={selecaoFotos.adicionarArquivos}
                onRemover={selecaoFotos.removerFoto}
                onDefinirPrincipal={selecaoFotos.definirPrincipal}
                disabled={loading || envioFotos.enviandoFotos || envioFotos.principalPendente}
                vazioTexto="Nenhuma foto selecionada."
              />
            </div>
          </section>

          <section>
            <h2 className="mb-4 border-b border-zinc-100 pb-2 text-lg font-semibold text-zinc-800">
              Informacoes basicas
            </h2>
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
              <Input
                label="Nome *"
                placeholder="Ex: Cadeira de Balanco Fisher Price"
                value={nome}
                onChange={(event) => setNome(event.target.value)}
                error={getApiFieldError(fieldErrors, "nome")}
                required
              />

              <div className="flex flex-col gap-2">
                <Select
                  label="Categoria (opcional)"
                  options={categoriasOptions}
                  value={categoriaId}
                  onChange={(event) => setCategoriaId(event.target.value)}
                  disabled={categoriasLoading}
                  error={getApiFieldError(fieldErrors, "categoria")}
                  placeholder={
                    categoriasLoading
                      ? "Carregando categorias..."
                      : "Sem categoria"
                  }
                  placeholderDisabled={categoriasLoading}
                />
                <button
                  type="button"
                  onClick={() => setCategoriaModalAberta(true)}
                  className="w-fit rounded-lg px-2 py-1 text-sm font-semibold text-teal-700 transition-colors hover:bg-teal-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                >
                  Nova categoria
                </button>
              </div>

              <div className="md:col-span-2">
                <p className="text-sm font-medium text-zinc-700">
                  Precos e periodos
                </p>
                <p className="mt-1 text-xs text-zinc-500">
                  Preencha apenas os periodos que estarao disponiveis para locacao.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3 rounded-xl border border-zinc-200 bg-zinc-50/60 p-3 md:col-span-2 sm:p-4 xl:grid-cols-4">
              <Input
                label="Diaria (R$)"
                type="number"
                step="0.01"
                min="0"
                placeholder="0.00"
                value={precoDiaria}
                onChange={(event) => setPrecoDiaria(event.target.value)}
                error={getApiFieldError(fieldErrors, "preco_diaria")}
              />

              <Input
                label="3 dias (R$)"
                type="number"
                step="0.01"
                min="0"
                placeholder="Deixe vazio se nao oferecer"
                value={preco3Dias}
                onChange={(event) => setPreco3Dias(event.target.value)}
                error={getApiFieldError(fieldErrors, "preco_3_dias")}
              />

              <Input
                label="15 dias (R$)"
                type="number"
                step="0.01"
                min="0"
                placeholder="0.00"
                value={preco15Dias}
                onChange={(event) => setPreco15Dias(event.target.value)}
                error={getApiFieldError(fieldErrors, "preco_15_dias")}
              />

              <Input
                label="30 dias (R$)"
                type="number"
                step="0.01"
                min="0"
                placeholder="0.00"
                value={preco30Dias}
                onChange={(event) => setPreco30Dias(event.target.value)}
                error={getApiFieldError(fieldErrors, "preco_30_dias")}
              />
              </div>

              <div className="md:col-span-2">
                <p className="text-sm font-medium text-zinc-700">
                  Idade recomendada
                </p>
                <p className="mt-1 text-xs text-zinc-500">
                  Preencha como preferir. Para o cliente, a idade aparece no
                  formato mais fácil de ler.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3 rounded-xl border border-zinc-200 bg-zinc-50/60 p-3 md:col-span-2 sm:grid-cols-2 sm:p-4">
                <div className="grid grid-cols-[minmax(0,1fr)_120px] gap-2">
                  <Input
                    label="Idade minima"
                    type="number"
                    step="1"
                    min="0"
                    placeholder="Ex: 6"
                    value={idadeMinimaValor}
                    onChange={(event) => setIdadeMinimaValor(event.target.value)}
                    error={getApiFieldError(fieldErrors, "idade_minima_meses")}
                  />
                  <Select
                    label="Unidade"
                    options={IDADE_UNIDADE_OPTIONS}
                    value={idadeMinimaUnidade}
                    onChange={(event) =>
                      setIdadeMinimaUnidade(event.target.value as IdadeUnidade)
                    }
                    placeholderDisabled
                  />
                </div>

                <div className="grid grid-cols-[minmax(0,1fr)_120px] gap-2">
                  <Input
                    label="Idade maxima"
                    type="number"
                    step="1"
                    min="0"
                    placeholder="Ex: 3"
                    value={idadeMaximaValor}
                    onChange={(event) => setIdadeMaximaValor(event.target.value)}
                    error={getApiFieldError(fieldErrors, "idade_maxima_meses")}
                  />
                  <Select
                    label="Unidade"
                    options={IDADE_UNIDADE_OPTIONS}
                    value={idadeMaximaUnidade}
                    onChange={(event) =>
                      setIdadeMaximaUnidade(event.target.value as IdadeUnidade)
                    }
                    placeholderDisabled
                  />
                </div>
              </div>
            </div>
          </section>

          <section className="rounded-xl border border-zinc-200 bg-white p-4 sm:p-5">
          <Textarea
            label="Descricao do brinquedo"
            placeholder="Explique o brinquedo, a idade recomendada e seus principais beneficios."
            rows={4}
            className="min-h-[112px] max-h-[320px] leading-6"
            value={descricao}
            onChange={(event) => setDescricao(event.target.value)}
            error={getApiFieldError(fieldErrors, "descricao")}
          />
          <p className="mt-2 text-xs leading-5 text-zinc-500">Use uma descricao curta e clara para explicar o brinquedo, idade recomendada e principais beneficios.</p>
          </section>

          <div className="rounded-lg border border-zinc-100 bg-zinc-50 p-4">
            <Checkbox
              label="Exibir no catalogo"
              checked={ativo}
              onChange={(event) => setAtivo(event.target.checked)}
            />
            <div className="mt-3">
              <Checkbox
                label="Marcar brinquedo inteiro como alugado"
                checked={indisponivelCatalogo}
                onChange={(event) => setIndisponivelCatalogo(event.target.checked)}
              />
            </div>
          </div>

          <div className="mt-2 flex flex-col-reverse gap-3 border-t border-zinc-100 pt-4 sm:flex-row sm:items-center sm:justify-end">
            <Button className="w-full sm:w-auto" type="button" variant="ghost" onClick={descartarESair}>
              Cancelar
            </Button>
            <Button
              type="submit"
              variant="primary"
              className="w-full sm:w-auto"
              loading={loading}
              disabled={
                loading ||
                categoriasLoading ||
                envioFotos.enviandoFotos
              }
            >
              {brinquedoCriadoId !== null ? "Salvar alteracoes" : "Guardar brinquedo"}
            </Button>
          </div>
        </form>
      </Card>
      <InlineCategoryModal
        isOpen={categoriaModalAberta}
        onClose={() => setCategoriaModalAberta(false)}
        onCreated={handleCategoriaCriada}
      />
    </div>
  );
}
