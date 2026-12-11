# Linha do tempo de marcadores da OS: plano de implementação

> **Para agentes:** use superpowers:executing-plans (execução inline). Os passos usam checkbox (`- [ ]`).

**Objetivo:** substituir a régua da tela da OS (Operação) por uma linha do tempo de marcadores, com cor de prazo, ícone de estado e texto adaptado, e pelo quadro "Apontando: etapa".

**Arquitetura:**
- A regra do marcador é uma função pura em `lib/step-marker.ts`, com testes unitários.
- A tela usa um componente novo, `app/step-timeline.tsx`.
- `app/execution.tsx` troca a régua e os stepchips pela linha do tempo, move os botões de ação do painel lateral para o quadro "Apontando" e deixa a régua atrás de um botão.

**Stack:** Next.js 16, React 19, TypeScript, testes com `node --test` + tsx.

**Spec:** `docs/superpowers/specs/2026-12-04-linha-do-tempo-os-design.md`

## Restrições globais
- Textos exatamente como na tabela da spec, em português.
- Durações: "menos de 1 min", "N min" (abaixo de 60), "XhYY" (abaixo de 24 h), "Nd Xh" (a partir de 24 h).
- "No prazo" quando a diferença em módulo for menor que 60 000 ms.
- A cor nunca aparece sozinha: sempre vem com ícone e texto.

## Pontos de atenção na revisão
1. Etapa sem `planned_start` ou `planned_end` (OS sem fluxo ou dado faltando): o marcador não pode quebrar. Mostra a cor neutra e o texto do estado, sem prazo. Teste: `marker sem prazo planejado`.
2. Etapa concluída sem `actual_end`: trata como "Concluída", sem desvio. Coberto pelo mesmo teste.
3. Exatamente no fim planejado (`now === planned_end`) em execução: ainda é amarelo, "faltam menos de 1 min". Teste: `limite exato do fim planejado`.
4. Pausada sem intervalo aberto: "Pausada" sem "há X", sem quebrar. Teste: `pausada sem intervalo aberto`.
5. OS com 1 etapa ou com 15 etapas: o layout não pode estourar a largura. A linha rola na horizontal no desktop e fica vertical no celular. Verificação visual com Playwright.

---

### Tarefa 1: regra do marcador (`lib/step-marker.ts`)

**Arquivos:** Criar `lib/step-marker.ts`. Teste `tests/step-marker.test.ts`.

**Interfaces (o que produz):**
```ts
export type MarkerTone='gray'|'yellow'|'red'|'green'|'void';
export type MarkerIcon='clock'|'play'|'pause'|'lock'|'check'|'dash';
export type Marker={tone:MarkerTone,icon:MarkerIcon,state:string,text:string,textTone:'muted'|'ok'|'late'|'run'};
export type MarkerStep={status:string,planned_start?:string|null,planned_end?:string|null,actual_end?:string|null,openSince?:string|null};
export function span(ms:number):string;           // menos de 1 min | 40 min | 2h10 | 1d 3h
export function markerOf(s:MarkerStep,now:number):Marker;
```
`state` é o nome curto do estado ("Não iniciada", "Em andamento", "Pausada", "Bloqueada", "Concluída", "Dispensada", "Cancelada").

- [ ] **Passo 1:** escrever os testes, um para cada linha da tabela da spec e para os itens 1 a 4 dos pontos de atenção. Asserções principais:
  - `span(30_000)` → `'menos de 1 min'`;
  - `span(40*60e3)` → `'40 min'`;
  - `span(130*60e3)` → `'2h10'`;
  - `span(27*3600e3)` → `'1d 3h'`;
  - não iniciada antes do início → `{tone:'gray',icon:'clock',text:'Começa em 2h10'}`;
  - não iniciada depois do início → `{tone:'red',text:'Deveria ter começado há 40 min'}`;
  - em execução dentro do prazo → `{tone:'yellow',icon:'play',text:'Em andamento · faltam 40 min para atrasar'}`;
  - em execução depois do fim → `{tone:'red',text:'Em andamento · atrasada há 15 min'}`;
  - bloqueada → `{icon:'lock',text:'Bloqueada há 25 min · faltam 15 min para atrasar'}`;
  - concluída com atraso → `{tone:'green',textTone:'late',text:'Concluída com 1h20 de atraso'}`;
  - concluída adiantada → `{tone:'green',textTone:'ok',text:'Concluída 35 min adiantada'}`;
  - diferença de 30 s → `'Concluída no prazo'`;
  - dispensada → `{tone:'void',icon:'dash',text:'Dispensada'}`.
- [ ] **Passo 2:** `node --import tsx --test tests/step-marker.test.ts` → FALHA (módulo inexistente).
- [ ] **Passo 3:** implementar.
- [ ] **Passo 4:** o mesmo comando → PASSA.

### Tarefa 2: componente e tela

**Arquivos:** Criar `app/step-timeline.tsx`. Modificar `app/execution.tsx` (régua, stepchips, painel lateral) e `app/sonar.css` (estilos `.stl-*`).

**Interfaces:** consome `markerOf` e `Marker` da Tarefa 1.
`export default function StepTimeline({steps,now,selected,onSelect}:{steps:{id:string,name:string,marker:Marker}[],now:number,selected:string|null,onSelect:(id:string|null)=>void})`

- [ ] **Passo 1:** `StepTimeline`:
  - uma lista `ol` de botões `aria-pressed`;
  - setas movem o foco e a seleção;
  - clicar no marcador já escolhido manda `null`;
  - a trilha é preenchida até a última etapa concluída na sequência;
  - abaixo de 760 px fica vertical; no desktop rola na horizontal quando não cabe.
- [ ] **Passo 2:** `execution.tsx`:
  - montar os passos com `markerOf`, usando `openSince` = início do intervalo aberto;
  - trocar `<OsRuler>` e `.stepchips` por `<StepTimeline>`;
  - colocar a régua dentro de um `details`/botão "Ver régua detalhada", com o estado aberto guardado em localStorage `nautilus.os.ruler` (dentro de try/catch);
  - o quadro "Apontando: <etapa> · <estado>" recebe os botões de ação que hoje estão no `.helm .stepbox`; o painel lateral fica só com os dados;
  - seleção inicial automática conforme a spec, só na primeira carga.
- [ ] **Passo 3:** `npm run typecheck && npm run lint && npm test` → tudo verde.
- [ ] **Passo 4:** verificação visual com Playwright no banco de demonstração, em desktop e celular, numa OS com etapas em todos os estados.
- [ ] **Passo 5:** commit e publicação no teste: merge no `p1-teste`, depois `git push origin HEAD:teste`.
