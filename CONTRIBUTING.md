# Contribuindo com o Palacio Docs

Contribuições são muito bem-vindas! Este projeto é aberto para que qualquer pessoa ou equipe possa criar e manter sua própria base de conhecimento com Obsidian, Quartz e Node.js.

## Como contribuir

1. Faça um **fork** deste repositório.
2. Crie uma branch descritiva para sua alteração (`git checkout -b feat/minha-melhoria` ou `fix/correcao-x`).
3. Implemente sua alteração mantendo o estilo e a simplicidade do código existente.
4. Valide antes de abrir o Pull Request:

```bash
npm test
npm run build
npm run docs:auditar
```

5. Nunca inclua dados sensíveis, credenciais, `.env`, bancos de dados locais (`server/data/`) ou informações privadas no seu commit.
6. Abra um **Pull Request** explicando de forma clara o problema resolvido ou a melhoria proposta.

## Reportando bugs ou sugerindo ideias

Abra uma [Issue no GitHub](https://github.com/dataPalacio/palacio-docs/issues) descrevendo:
- O comportamento esperado e o comportamento atual (se for bug).
- Passos para reproduzir, sistema operacional e versão do Node.js.
