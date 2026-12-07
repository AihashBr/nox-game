# CLAUDE.md — Contexto do projeto nox-game

Este arquivo dá contexto para assistentes de IA (Claude Code e similares) que trabalham neste repositório.
Mantenha-o atualizado sempre que uma decisão de arquitetura mudar.

## Visão geral

`nox-game` é um **repositório de jogos de código aberto** organizado como **monorepo**:
um único repositório com vários projetos independentes, cada um em sua própria pasta.

O projeto tem três partes:

- **hub** — site/vitrine que lista todos os jogos e permite escolher e jogar.
- **engine** — código compartilhado que os jogos podem usar.
- **games** — os jogos em si, um por pasta.

## Estrutura

```
nox-game/
├── CLAUDE.md     ← este arquivo (contexto para IA)
├── README.md     ← apresentação do projeto para pessoas
├── hub/          ← o site: vitrine com todos os jogos, onde a pessoa escolhe e joga
├── engine/       ← código compartilhado que os jogos usam
└── games/
    ├── jogo-1/
    ├── jogo-2/
    └── ...
```

### Como as partes se relacionam

```
engine  ──usada por──►  games/*  ──listados no──►  hub
```

- A **engine** fornece o básico reutilizável: loop do jogo, desenho na tela, entrada
  (teclado/mouse/toque), sons, colisão, troca de cenas.
- Cada **jogo** cuida só da parte específica dele: regras, fases, personagens, arte.
- O **hub** descobre os jogos e monta a vitrine; adicionar um jogo não deve exigir mudar o hub.

## Status das decisões

### Decidido

- Monorepo com a estrutura acima (`hub/`, `engine/`, `games/`).
- Cada jogo fica em sua própria pasta dentro de `games/`.
- O `hub` é um site que reúne todos os jogos.

### Proposto (ainda a confirmar com o dono do projeto)

Não trate os itens abaixo como definitivos; confirme antes de implementar algo que dependa deles.

| Tema | Proposta |
|---|---|
| Tecnologia | JavaScript puro, sem etapa de build |
| Plataforma | Navegador (HTML5 + Canvas) |
| Uso da engine | Opcional para os jogos |
| Descoberta de jogos | Ficha `game.json` em cada pasta de jogo, lida pelo hub |
| Escopo inicial do hub | Vitrine simples: capa, nome, descrição, botão "Jogar" |
| Publicação | GitHub Pages |
| Licença | MIT para código; CC-BY para arte e sons |
| Idioma | Português |

Exemplo de `game.json` proposto:

```json
{
  "nome": "Nox",
  "descricao": "Explore a escuridão com sua luz.",
  "capa": "capa.png",
  "tags": ["ação", "exploração"],
  "autor": "Fulano"
}
```

## Convenções para quem for contribuir (incluindo IA)

- Cada pasta (`hub/`, `engine/`, cada jogo em `games/`) deve ter seu próprio `README.md`
  explicando o que é e como rodar.
- Um jogo não deve depender de arquivos de outro jogo; código compartilhado vai para `engine/`.
- Ao tomar ou mudar uma decisão de arquitetura, atualize a seção "Status das decisões" acima.
- Jogos devem ser originais: não recriar jogos existentes (nome, personagens, arte, fases).
