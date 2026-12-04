# Rodando como conector remoto (HTTP)

O mesmo servidor, com as mesmas 18 ferramentas, também roda via **Streamable HTTP**.
Assim ele pode ser adicionado como conector personalizado no claude.ai e funciona na web,
no celular e no desktop, sem processo local.

## Variáveis de ambiente

| Variável         | Obrigatória | Descrição                                                         |
| ---------------- | ----------- | ----------------------------------------------------------------- |
| `MCP_AUTH_TOKEN` | sim         | Segredo longo e aleatório (`openssl rand -hex 32`).               |
| `PORT`           | não         | Porta HTTP (padrão `8080`; a maioria das plataformas define).     |
| `ALLOW_NO_AUTH`  | não         | `1` libera sem token. Use só em teste local.                      |

## Endpoints

- `GET /healthz`: health check, sem autenticação.
- `POST /mcp/<MCP_AUTH_TOKEN>`: endpoint MCP com token no caminho (use esta URL no claude.ai).
- `POST /mcp` com `Authorization: Bearer <token>`: para clientes que aceitam cabeçalhos.

O servidor é stateless: cada requisição cria sua própria instância. Pode reiniciar ou
escalar à vontade.

## Rodar local

```bash
npm ci && npm run build
MCP_AUTH_TOKEN=$(openssl rand -hex 32) npm run start:http
```

## Docker

```bash
docker build -t licinexus-mcp .
docker run -p 8080:8080 -e MCP_AUTH_TOKEN=... licinexus-mcp
```

Qualquer plataforma que rode o `Dockerfile` serve (Render, Railway, Fly.io, Cloud Run).

## Conectar no Claude

Configurações → Conectores → **Adicionar conector personalizado** → URL
`https://SEU-HOST/mcp/SEU_TOKEN`.

> A URL completa funciona como senha. Não compartilhe e, se vazar, troque o `MCP_AUTH_TOKEN`.
