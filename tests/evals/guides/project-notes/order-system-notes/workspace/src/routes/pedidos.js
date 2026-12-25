import { lista } from '../db.js';

export function pedidos(req, res) {
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify(lista()));
}
