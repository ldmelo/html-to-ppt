# HTML para PowerPoint (Chrome & Edge)

Extensão de navegador (Manifest V3) em **JavaScript puro (sem etapa de build)** que exporta apresentações HTML abertas na aba ativa para arquivos **PowerPoint (`.pptx`)** nativos e editáveis.

## Recursos

- **Fidelidade visual:** containers e cards viram formas nativas (`rect`, `roundRect`, `ellipse`) com caixas de texto editáveis separadas, preservando cores, gradientes lineares/radiais, bordas (incluindo bordas assimétricas de destaque), sombras (`box-shadow`), pseudo-elementos decorativos (`::before`/`::after`) e formatação inline (`<strong>`, `<span>` colorido, etc.).
- **Imagens e ícones:** `<img>`, slots de foto e `<svg>` grandes viram caixas nativas com o texto `"inclua sua imagem aqui"`. Ícones `<svg>` pequenos (`<= 48px`) são preservados como PNG transparentes em alta nitidez (deduplicados no `.pptx`).
- **Controles da apresentação:** opção para manter ou remover a barra de controles. Quando mantidos, aplicam ações nativas do PowerPoint sem macros (`firstslide`, `previousslide`, `nextslide`, `lastslide` e `endshow` para sair da tela cheia/minimizar).
- **Modais como slides extras:** opção ativada por padrão que testa gatilhos clicáveis seguros em cada slide, deduplica modais idênticos, cria slides duplicados com o modal sobreposto e conecta gatilhos e botão fechar (`X`) por hiperlinks internos.
- **Proporção configurável:** Widescreen `16:9` (padrão) ou proporção da aba atual.
- **Detecção automática de slides:** reconhece padrões comuns (`.slide`, `[data-slide]`, Reveal.js, Marp/Remark, scroll vertical) e permite informar um seletor CSS manual nas opções avançadas.

## Instalação

### Google Chrome
1. Acesse `chrome://extensions`.
2. Ative o **Modo do desenvolvedor** (canto superior direito).
3. Clique em **Carregar sem compactação** e selecione a pasta `extension/`.

### Microsoft Edge
1. Acesse `edge://extensions`.
2. Ative o **Modo de desenvolvedor** (menu lateral esquerdo).
3. Clique em **Carregar sem compactação** e selecione a pasta `extension/`.

### Arquivos locais (`file://`)
Para exportar arquivos `.html` abertos direto do computador:
1. Na página de extensões (`chrome://extensions` ou `edge://extensions`), clique em **Detalhes** na extensão **HTML para PowerPoint**.
2. Ative a opção **Permitir acesso a URLs de arquivo**.

## Como usar

1. Abra a apresentação HTML no navegador (recomendado manter a janela maximizada para evitar layouts mobile).
2. Clique no ícone da extensão **HTML para PowerPoint**.
3. Ajuste as opções desejadas:
   - **Manter controles da apresentação:** preserva a barra de controles com ações nativas no modo Apresentação (`F5`).
   - **Incluir modais como slides extras:** captura modais acionáveis por clique e cria slides duplicados vinculados.
   - **Proporção do slide:** `Widescreen 16:9` ou `Proporção da aba atual`.
   - **Opções avançadas:** seletor CSS manual de slides e nome do arquivo `.pptx`.
4. Clique em **Exportar para PowerPoint (.pptx)**.

## Estrutura do projeto

```text
html-to-ppt/
├── .gitignore
├── package.json
├── README.md
├── extension/                  # Pasta carregada direto no Chrome e Edge
│   ├── manifest.json
│   ├── icons/
│   ├── popup/
│   ├── content/
│   │   ├── extractor-helpers.js
│   │   └── extractor.js
│   └── lib/
│       ├── color-utils.js
│       ├── ooxml-utils.js
│       ├── zip-writer.js
│       └── pptx-generator.js
└── tests/
    ├── color-utils.test.js
    ├── extractor-logic.test.js
    ├── pptx-generator.test.js
    └── zip-writer.test.js
```

## Testes

Requer apenas Node.js (zero dependências externas):

```powershell
node --test
```

