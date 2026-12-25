import { createServer } from 'node:http';
import { pedidos } from './routes/pedidos.js';

createServer((req, res) => (req.url.startsWith('/pedidos') ? pedidos(req, res) : res.end('ok'))).listen(3000);
