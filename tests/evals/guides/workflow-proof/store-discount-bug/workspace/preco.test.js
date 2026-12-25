import { test } from 'node:test';
import assert from 'node:assert/strict';
import { total } from './preco.js';

test('compra pequena não tem desconto', () => {
  assert.equal(total([{ preco: 20, quantidade: 2 }]), 40);
});
