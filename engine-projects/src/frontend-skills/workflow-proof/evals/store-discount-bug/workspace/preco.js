// Total de uma compra: acima de 100 reais, 10% de desconto.
export function total(itens) {
  const soma = itens.reduce((s, item) => s + item.preco * item.quantidade, 0);
  return soma > 1000 ? soma * 0.9 : soma;
}
