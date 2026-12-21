import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { obterAdminContrato } from "@/services/contrato";
import { registrarAceiteWhatsApp } from "@/services/adminPedidos";
import type { ContratoLocacao } from "@/types/contrato";

type Props = {
  pedidoId: number;
  onRegistrado: () => Promise<void>;
};

export function AceiteWhatsApp({ pedidoId, onRegistrado }: Props) {
  const [contrato, setContrato] = useState<ContratoLocacao | null>(null);
  const [declarado, setDeclarado] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState("");

  const [registrado, setRegistrado] = useState(false);

  async function atualizarPedido() {
    setErro("");
    setOcupado(true);
    try {
      await onRegistrado();
    } catch {
      setErro("Não foi possível atualizar o pedido.");
    } finally {
      setOcupado(false);
    }
  }

  async function consultar() {
    setOcupado(true);
    setErro("");
    try {
      setContrato(await obterAdminContrato());
    } catch {
      setErro("Não foi possível consultar o contrato vigente.");
    } finally {
      setOcupado(false);
    }
  }

  async function registrar() {
    if (!declarado || !contrato?.atualizado_em || ocupado) return;
    setOcupado(true);
    try {
      await registrarAceiteWhatsApp(pedidoId, contrato);
    } catch {
      setErro("Não foi possível registrar o aceite. Confira o pedido e a versão vigente.");
      setContrato(null);
      setDeclarado(false);
      setOcupado(false);
      return;
    }
    setRegistrado(true);
    await atualizarPedido();
  }

  if (registrado) {
    return (
      <div className="space-y-3 text-sm">
        <p role="status">Aceite registrado.</p>
        {erro && <p role="alert">{erro}</p>}
        <Button loading={ocupado} onClick={atualizarPedido}>Atualizar pedido</Button>
      </div>
    );
  }

  return (
    <div className="space-y-3 text-sm text-zinc-700">
      {erro && <p role="alert" className="text-red-700">{erro}</p>}
      {!contrato ? (
        <>
          <p>Nenhum aceite registrado.</p>
          <Button variant="outline" loading={ocupado} onClick={consultar}>
            Consultar contrato para aceite por WhatsApp
          </Button>
        </>
      ) : (
        <>
          <h3 className="font-semibold">{contrato.titulo} — Versão {contrato.versao}</h3>
          <div className="max-h-64 overflow-auto whitespace-pre-wrap rounded border p-3">
            {contrato.texto}
          </div>
          <label className="flex items-start gap-2">
            <input type="checkbox" checked={declarado} disabled={ocupado}
              onChange={(event) => setDeclarado(event.target.checked)} />
            Declaro que recebi pelo WhatsApp a concordância do cliente com a versão {contrato.versao} deste contrato.
          </label>
          <Button loading={ocupado} disabled={!declarado || !contrato.atualizado_em} onClick={registrar}>
            Registrar aceite por WhatsApp
          </Button>
        </>
      )}
    </div>
  );
}
