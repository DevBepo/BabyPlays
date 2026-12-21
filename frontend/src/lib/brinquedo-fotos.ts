export function confirmarDescarteFotos(
  quantidadeFotos: number,
  brinquedoExiste: boolean,
): boolean {
  if (quantidadeFotos <= 0) {
    return true;
  }

  const mensagem = brinquedoExiste
    ? "Este brinquedo ja existe. As fotos pendentes serao descartadas. Deseja continuar?"
    : "As fotos selecionadas serao descartadas. Deseja continuar?";

  return window.confirm(mensagem);
}
