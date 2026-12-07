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
- **Framework próprio:** `engine/` será um framework de desenvolvimento de jogos criado por nós,
  inspirado no Angular (componentes, ciclo de vida, injeção de dependência, inputs/outputs,
  reatividade). Não usamos o Angular em si dentro dos jogos.

## Framework (engine) — ideias de design

Conceitos do Angular e como se traduzem para jogos:

| Angular | No framework |
|---|---|
| Componentes (`@Component`) | Objetos de jogo: `Player`, `Inimigo`, `Moeda`, `HUD` |
| Ciclo de vida (`ngOnInit`, `ngOnDestroy`) | `onInit`, `onUpdate(dt)` a cada quadro, `onDestroy` |
| Injeção de dependência | Serviços (`Input`, `Audio`, `Assets`, `Save`) injetados nos componentes |
| `@Input` / `@Output` | Propriedades configuráveis e eventos |
| Templates | Descrição da árvore da cena |
| Rotas | Cenas (menu → fase → game over) |
| Signals | Estado reativo (vida, pontos, HUD) |

Cuidados conhecidos:

- **Desempenho:** o jogo roda ~60 quadros/s; o framework tem loop próprio e reatividade leve
  (signals), sem detecção de mudanças estilo Angular varrendo tudo a cada quadro.
- **Muitos objetos** (balas, partículas): pode ser preciso um modo mais leve (ex.: ECS) além
  dos componentes completos.
- **Escopo:** o framework deve crescer junto com jogos reais. Implementar primeiro o núcleo
  (componentes, ciclo de vida, loop, DI) e deixar templates/compilador para depois.

### Proposto (ainda a confirmar com o dono do projeto)

Não trate os itens abaixo como definitivos; confirme antes de implementar algo que dependa deles.

| Tema | Proposta |
|---|---|
| Tecnologia | TypeScript + Vite (o framework usa decorators e DI) |
| Plataforma | Navegador (HTML5 + Canvas) |
| Uso da engine | Opcional para os jogos |
| Renderização inicial | Canvas 2D (WebGL/3D fica para depois) |
| Nome do framework | A definir |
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
